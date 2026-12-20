import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const {
    MAX_SEGMENTS,
    activeSegmentIndex,
    aggregateRows,
    hitTest,
    layoutSegments,
    previewForSegment,
    previewLines,
    rowsFromTurns,
} = require("../src/model.js");

function turns(count) {
    return Array.from({ length: count }, (_, index) => ({
        messageId: `m${index}`,
        role: index % 2 === 0 ? "user" : "assistant",
        text: `message ${index}`,
        steps: 5,
        completed: false,
    }));
}

test("rowsFromTurns keeps role colors and does not infer tools or errors from steps/completed", () => {
    const rows = rowsFromTurns([
        { messageId: "u1", role: "user", text: "Question", steps: 1, completed: true },
        { messageId: "a1", role: "assistant", text: "Answer", steps: 9, completed: false },
        { messageId: "", role: "user", text: "ignored" },
        { messageId: "a2", role: "assistant", text: "   " },
    ]);
    assert.deepEqual(
        rows.map((row) => [row.id, row.kind, row.title]),
        [
            ["u1", "user", "You"],
            ["a1", "assistant", "Assistant"],
        ],
    );
    assert.ok(rows.every((row) => row.kind === "user" || row.kind === "assistant"));
});

test("aggregateRows merges overflow into contiguous buckets and keeps all ids", () => {
    const rows = rowsFromTurns(turns(1000));
    const merged = aggregateRows(rows, MAX_SEGMENTS);
    assert.ok(merged.length <= MAX_SEGMENTS);
    assert.equal(merged.reduce((sum, row) => sum + row.count, 0), rows.length);
    assert.deepEqual(merged.flatMap((row) => row.ids), rows.map((row) => row.id));
    assert.equal(merged[0].id, rows[0].id);
    assert.ok(merged[0].count > 1);
});

test("aggregateRows leaves short timelines untouched", () => {
    const rows = rowsFromTurns(turns(4));
    const merged = aggregateRows(rows, MAX_SEGMENTS);
    assert.equal(merged.length, 4);
    assert.ok(merged.every((row) => row.count === 1 && row.ids.length === 1));
});

test("layoutSegments uses equal slices in turn order and fills the track", () => {
    const segments = layoutSegments(rowsFromTurns(turns(4)));
    assert.equal(segments.length, 4);
    const heights = segments.map((segment) => segment.y1 - segment.y0);
    for (const height of heights) assert.ok(Math.abs(height - heights[0]) < 1e-12);
    assert.equal(segments[0].y0, 0);
    assert.ok(Math.abs(segments.at(-1).y1 - 1) < 1e-12);
    for (let i = 1; i < segments.length; i++) assert.ok(segments[i].y0 > segments[i - 1].y1);
    assert.deepEqual(layoutSegments([]), []);
});

test("layoutSegments handles 10,000 turns within the segment cap", () => {
    const rows = rowsFromTurns(turns(10000));
    const segments = layoutSegments(rows);
    assert.ok(segments.length <= MAX_SEGMENTS);
    assert.equal(segments.reduce((sum, segment) => sum + segment.count, 0), rows.length);
    assert.ok(segments.every((segment) => segment.y1 > segment.y0));
    assert.ok(Math.abs(segments.at(-1).y1 - 1) < 1e-12);
    // 256 rects + track + active tick stays far below ui.canvas's 2,048-op cap.
    assert.ok(segments.length + 2 < 2048);
});

test("hitTest resolves inside slices, gaps, edges and out-of-range positions", () => {
    const segments = layoutSegments(rowsFromTurns(turns(2)));
    const gap = (segments[0].y1 + segments[1].y0) / 2;
    assert.equal(hitTest(segments, 0).index, 0);
    assert.equal(hitTest(segments, 1).index, 1);
    assert.equal(hitTest(segments, gap).index, 0);
    assert.equal(hitTest(segments, -5).index, 0);
    assert.equal(hitTest(segments, 5).index, 1);
    assert.equal(hitTest([], 0.5), null);
});

test("activeSegmentIndex matches exact anchors, aggregated buckets and unmapped ids", () => {
    const segments = layoutSegments(rowsFromTurns(turns(1000)));
    assert.equal(activeSegmentIndex(segments, "m0"), 0);
    assert.equal(activeSegmentIndex(segments, "m999"), segments.length - 1);
    assert.equal(activeSegmentIndex(segments, "missing"), -1);
    assert.equal(activeSegmentIndex(segments, null), -1);
});

test("previewLines trims, wraps, strips controls and bounds output", () => {
    assert.deepEqual(previewLines("  hello\tworld  "), ["hello world"]);
    assert.deepEqual(previewLines(""), []);
    assert.deepEqual(previewLines("a\u0000b\u0007c"), ["abc"]);
    const lines = previewLines("word ".repeat(100), { maxLines: 3, maxChars: 20 });
    assert.equal(lines.length, 3);
    assert.ok(lines.every((line) => line.length <= 20));
    assert.ok(lines.at(-1).endsWith("…"));
    assert.deepEqual(previewLines("one\n\n\ntwo"), ["one", "", "two"]);
});

test("previewForSegment reports merged sections", () => {
    const preview = previewForSegment({
        title: "5 turns · Assistant",
        text: "hello world",
        count: 5,
    });
    assert.equal(preview.title, "5 turns · Assistant");
    assert.deepEqual(preview.lines, ["hello world", "+4 earlier in this section"]);
});
