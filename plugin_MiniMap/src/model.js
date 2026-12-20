// Pure timeline-outline model for the MiniMap plugin.
// It intentionally uses only Timeline.Turns data (role + text + messageId);
// it never infers tool activity from `steps` or errors from `completed`.

const MAX_SEGMENTS = 256;
const MAX_PREVIEW_LINES = 3;
const MAX_PREVIEW_CHARS = 64;

const KIND_PRIORITY = { assistant: 1, user: 2, tool: 3, error: 4 };

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function safeString(value) {
    if (typeof value === "string") return value;
    if (value === null || value === undefined) return "";
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    return "";
}

/** Convert ordered Timeline.Turns into user/assistant rows. Other turn data is not guessed. */
function rowsFromTurns(turns) {
    const rows = [];
    if (!Array.isArray(turns)) return rows;
    for (const turn of turns) {
        if (!turn || typeof turn !== "object") continue;
        const id = typeof turn.messageId === "string" ? turn.messageId : "";
        const text = typeof turn.text === "string" ? turn.text.trim() : "";
        if (!id || !text) continue;
        const user = turn.role === "user";
        rows.push({
            id,
            kind: user ? "user" : "assistant",
            title: user ? "You" : "Assistant",
            text,
        });
    }
    return rows;
}

/**
 * Merge adjacent rows into at most maxSegments contiguous buckets.
 * Every bucket keeps all source message ids so the active anchor can still be matched.
 */
function aggregateRows(rows, maxSegments = MAX_SEGMENTS) {
    const source = Array.isArray(rows) ? rows.filter((row) => row && row.id && row.kind) : [];
    if (source.length === 0 || maxSegments < 1) return [];
    if (source.length <= maxSegments) return source.map((row) => ({ ...row, count: 1, ids: [row.id] }));

    const bucketSize = Math.ceil(source.length / maxSegments);
    const merged = [];
    for (let start = 0; start < source.length; start += bucketSize) {
        const group = source.slice(start, start + bucketSize);
        if (group.length === 0) continue;
        let best = group[0];
        let userCount = 0;
        for (const row of group) {
            if (row.kind === "user") userCount += 1;
            if ((KIND_PRIORITY[row.kind] || 0) > (KIND_PRIORITY[best.kind] || 0)) best = row;
        }
        // Mixed buckets are tinted by their majority role; tool/error marks from future
        // verified sources keep their higher priority through `best`.
        let kind = best.kind;
        if (best.kind === "user" || best.kind === "assistant") {
            kind = userCount * 2 >= group.length ? "user" : "assistant";
        }
        merged.push({
            id: group[0].id,
            kind,
            title: `${group.length} turns · ${best.title}`,
            text: best.text,
            count: group.length,
            ids: group.map((row) => row.id),
        });
    }
    return merged;
}

/** Lay out rows as equal-height slices (turn order, not rendered pixel height). */
function layoutSegments(rows, options = {}) {
    const maxSegments = options.maxSegments ?? MAX_SEGMENTS;
    const aggregated = aggregateRows(rows, maxSegments);
    const count = aggregated.length;
    if (count === 0) return [];

    const gap = count > 120 ? 0 : count > 32 ? 1 : 2;
    const height = (1000 - gap * (count - 1)) / count;
    return aggregated.map((row, index) => {
        const y0 = (index * (height + gap)) / 1000;
        const y1 = (index * (height + gap) + height) / 1000;
        return {
            index,
            id: row.id,
            kind: row.kind,
            title: row.title,
            text: row.text,
            count: row.count,
            ids: row.ids,
            y0,
            y1,
        };
    });
}

/** Find the segment at normalized y, or the nearest one when y falls in a gap or outside. */
function hitTest(segments, ny) {
    if (!Array.isArray(segments) || segments.length === 0) return null;
    const y = clamp(Number.isFinite(ny) ? ny : 0, 0, 1);
    let nearest = segments[0];
    let nearestDistance = Infinity;
    for (const segment of segments) {
        if (y >= segment.y0 && y <= segment.y1) return segment;
        const distance = y < segment.y0 ? segment.y0 - y : y > segment.y1 ? y - segment.y1 : 0;
        if (distance < nearestDistance) {
            nearest = segment;
            nearestDistance = distance;
        }
    }
    return nearest;
}

/** Index of the slice containing the host's active message anchor, or -1 when unmapped. */
function activeSegmentIndex(segments, activeMessageId) {
    if (!Array.isArray(segments) || typeof activeMessageId !== "string" || !activeMessageId) return -1;
    return segments.findIndex((segment) => segment.id === activeMessageId || segment.ids.includes(activeMessageId));
}

/** Convert arbitrary text into a compact, readable multi-line preview. */
function previewLines(value, options = {}) {
    const maxLines = options.maxLines ?? MAX_PREVIEW_LINES;
    const maxChars = options.maxChars ?? MAX_PREVIEW_CHARS;
    const clean = safeString(value)
        .replace(/\r\n?/g, "\n")
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
        .replace(/\t/g, "  ")
        .replace(/[ \u00A0]+/g, " ")
        .trim();
    if (!clean) return [];

    const lines = [];
    let truncated = false;
    for (const raw of clean.split("\n")) {
        const paragraph = raw.trim();
        if (!paragraph) {
            if (lines.length > 0 && lines.at(-1) !== "") lines.push("");
            continue;
        }
        let rest = paragraph;
        while (rest.length > 0) {
            if (lines.length >= maxLines) {
                truncated = true;
                break;
            }
            if (rest.length <= maxChars) {
                lines.push(rest);
                rest = "";
                break;
            }
            let cut = rest.lastIndexOf(" ", maxChars);
            if (cut < Math.floor(maxChars * 0.45)) cut = maxChars;
            lines.push(rest.slice(0, cut).trimEnd());
            rest = rest.slice(cut).trimStart();
        }
        if (truncated) break;
    }

    while (lines.length > 0 && lines.at(-1) === "") lines.pop();
    if (truncated && lines.length > 0) {
        const last = lines.at(-1);
        lines[lines.length - 1] = last.length >= maxChars ? `${last.slice(0, maxChars - 1).trimEnd()}…` : `${last}…`;
    }
    return lines;
}

function previewForSegment(segment) {
    if (!segment) return { title: "", lines: [] };
    const lines = previewLines(segment.text);
    if (segment.count > 1) lines.push(`+${segment.count - 1} earlier in this section`);
    return { title: segment.title, lines };
}

module.exports = {
    MAX_SEGMENTS,
    MAX_PREVIEW_LINES,
    MAX_PREVIEW_CHARS,
    activeSegmentIndex,
    aggregateRows,
    hitTest,
    layoutSegments,
    previewForSegment,
    previewLines,
    rowsFromTurns,
};
