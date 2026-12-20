// A compact timeline outline for OpenCode Desktop 2.6.6 (Rune / Psychoscript).
// It is intentionally a chat outline, not a fake scrollbar: OpenCode's plugin API
// exposes turns, the active message anchor and ScrollToMessage, but not scroll
// offset/viewport geometry. True viewport drag belongs in a native Rune change.
const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const {
    activeSegmentIndex,
    hitTest,
    layoutSegments,
    previewForSegment,
    rowsFromTurns,
} = require("./model.js");

const STRIP_WIDTH = 16;
const RAIL_RIGHT = 20;
const RAIL_TOP = 92;
const RAIL_BOTTOM = 132;
const RAIL_MAX_HEIGHT = 620;
const CARD_WIDTH = 232;
const CARD_GAP = 12;

function normalizeY(event) {
    if (Number.isFinite(event?.ny)) return event.ny;
    return 0;
}

function themeColor(Theme, token, fallback) {
    try {
        const value = Theme.Resolve(token);
        if (typeof value === "string" && value.length > 0) return value;
    } catch {
        // Old or mocked host: use the static fallback.
    }
    return fallback;
}

function palette(Theme) {
    const dark = Theme.IsDark() === true;
    return {
        user: themeColor(Theme, "status-info", "#3B82F6"),
        assistant: themeColor(Theme, "text-weaker", "#94A3B8"),
        tool: themeColor(Theme, "status-success", "#2DD4BF"),
        error: themeColor(Theme, "status-danger", "#F87171"),
        track: dark ? "#FFFFFF14" : "#00000010",
        tick: themeColor(Theme, "text-strong", dark ? "#F8FAFC" : "#0F172A"),
    };
}

module.exports = plugin.defineWindow((ctx) => {
    const Timeline = ctx.GetService("Timeline");
    const Sessions = ctx.GetService("Sessions");
    const Theme = ctx.GetService("Theme");

    const changed = ctx.CreateSignal();
    let sessionKey = "";
    let dataVersion = 0;
    let segments = [];
    let activeId = null;
    let hoverIndex = -1;
    let pressedIndex = -1;
    let pressedKey = null;
    let pressSessionKey = "";
    let keyboardMode = false;

    function refresh() {
        const session = Sessions.Routed();
        const nextKey = session ? `${session.serverId ?? ""}\n${session.id}` : "";
        const switched = nextKey !== sessionKey;
        if (switched) {
            sessionKey = nextKey;
            hoverIndex = -1;
            pressedIndex = -1;
            pressedKey = null;
            pressSessionKey = "";
            keyboardMode = false;
            activeId = session ? Timeline.ActiveMessage() || null : null;
        }

        let rows = [];
        if (session) {
            try {
                rows = rowsFromTurns(Timeline.Turns(session.id));
            } catch {
                rows = [];
            }
        }
        segments = layoutSegments(rows);
        if (hoverIndex >= segments.length) hoverIndex = -1;
        if (pressedIndex >= segments.length) pressedIndex = -1;
        dataVersion += 1;
        changed.Fire();
    }

    function jumpTo(segment, session) {
        if (!segment || !session) return;
        Timeline.ScrollToMessage(session.id, segment.id, { highlight: false });
    }

    function updateHover(index) {
        const next = Number.isInteger(index) ? index : -1;
        if (next === hoverIndex) return;
        hoverIndex = next;
        changed.Fire();
    }

    function handleKey(event, session) {
        keyboardMode = true;
        const count = segments.length;
        if (count === 0) return;
        const current = hoverIndex >= 0 ? hoverIndex : activeSegmentIndex(segments, activeId);
        const fallback = current >= 0 ? current : 0;
        let next = hoverIndex;
        switch (event.keyName) {
            case "ArrowDown":
                next = hoverIndex < 0 ? fallback : (hoverIndex + 1) % count;
                break;
            case "ArrowUp":
                next = hoverIndex < 0 ? fallback : (hoverIndex - 1 + count) % count;
                break;
            case "Home":
                next = 0;
                break;
            case "End":
                next = count - 1;
                break;
            case "Enter":
                if (hoverIndex >= 0) jumpTo(segments[hoverIndex], session);
                return;
            case "Escape":
                updateHover(-1);
                return;
            default:
                return;
        }
        updateHover(next);
    }

    Timeline.Changed.Connect(refresh);
    Timeline.ActiveMessageChanged.Connect((messageId) => {
        activeId = typeof messageId === "string" && messageId ? messageId : Timeline.ActiveMessage() || null;
        changed.Fire();
    });
    Sessions.RoutedChanged.Connect(refresh);
    Theme.Changed.Connect(() => changed.Fire());

    ctx.AddSlot({
        id: "timeline-minimap",
        at: "window.overlay",
        render: (view, props) => {
            const session = Sessions.Routed();
            if (!session || segments.length === 0) return null;

            const width = Number(props.width);
            const height = Number(props.height);
            if (!Number.isFinite(width) || !Number.isFinite(height) || width < 720 || height < 420) return null;

            const available = height - RAIL_TOP - RAIL_BOTTOM;
            if (available < 120) return null;
            const railHeight = Math.min(available, RAIL_MAX_HEIGHT);
            const railTop = Math.round(RAIL_TOP + (available - railHeight) / 2);
            const activeIndex = activeSegmentIndex(segments, activeId);
            const hovered = hoverIndex >= 0 && hoverIndex < segments.length ? segments[hoverIndex] : null;
            const pressed = pressedIndex >= 0 && pressedIndex < segments.length ? segments[pressedIndex] : null;
            const colors = palette(Theme);
            const signalVersion = changed.Version();
            const version = [
                sessionKey,
                dataVersion,
                signalVersion,
                hoverIndex,
                pressedIndex,
                activeIndex,
                Theme.IsDark() ? "dark" : "light",
                Math.round(width),
                Math.round(height),
            ].join(":");

            return view.Memo("timeline-minimap", version, () => {
                const shapes = [
                    { kind: "rect", rect: [3, 0, 10, 1000], radius: 5, fill: colors.track },
                ];
                for (const segment of segments) {
                    const y0 = segment.y0 * 1000;
                    const y1 = segment.y1 * 1000;
                    const isHovered = hoverIndex === segment.index;
                    const isActive = activeIndex === segment.index;
                    const isPressed = pressedIndex === segment.index;
                    const barWidth = isHovered || isActive || isPressed ? 11 : 7;
                    const barHeight = Math.max(1.2, y1 - y0 - 0.8);
                    shapes.push({
                        kind: "rect",
                        rect: [(STRIP_WIDTH - barWidth) / 2, y0 + 0.4, barWidth, barHeight],
                        radius: Math.min(2.5, barHeight / 2),
                        fill: colors[segment.kind] || colors.assistant,
                    });
                    if (isPressed) {
                        shapes.push({
                            kind: "rect",
                            rect: [0.75, y0 + 0.25, STRIP_WIDTH - 1.5, Math.max(3, y1 - y0 - 0.5)],
                            radius: 3,
                            stroke: colors.tick,
                            strokeWidth: 1,
                        });
                    }
                }
                if (activeIndex >= 0) {
                    const active = segments[activeIndex];
                    const y0 = active.y0 * 1000;
                    const y1 = active.y1 * 1000;
                    shapes.push({
                        kind: "rect",
                        rect: [0, y0 + 0.5, 1.5, Math.max(2, y1 - y0 - 1)],
                        radius: 0.75,
                        fill: colors.tick,
                    });
                }

                const canvas = ui.canvas({
                    key: "timeline-minimap-canvas",
                    w: STRIP_WIDTH,
                    h: railHeight,
                    viewBox: [0, 0, STRIP_WIDTH, 1000],
                    shapes,
                    cursor: "pointer",
                    onHover: (event) => {
                        if (event?.entered === false) {
                            if (pressedIndex >= 0) {
                                pressedIndex = -1;
                                pressedKey = null;
                            }
                            if (!keyboardMode) {
                                hoverIndex = -1;
                                changed.Fire();
                            }
                        } else if (event?.entered === true) {
                            keyboardMode = false;
                        }
                    },
                    onPointerMove: (event) => {
                        keyboardMode = false;
                        const segment = hitTest(segments, normalizeY(event));
                        updateHover(segment ? segment.index : -1);
                    },
                    onPointerDown: (event) => {
                        keyboardMode = false;
                        if (event?.button && event.button !== "left") return;
                        const segment = hitTest(segments, normalizeY(event));
                        if (!segment) return;
                        pressedIndex = segment.index;
                        pressedKey = segment.id;
                        pressSessionKey = sessionKey;
                        updateHover(segment.index);
                        changed.Fire();
                    },
                    onPointerUp: (event) => {
                        const expected = pressedIndex;
                        const expectedKey = pressedKey;
                        const expectedSession = pressSessionKey;
                        pressedIndex = -1;
                        pressedKey = null;
                        pressSessionKey = "";
                        if (expected < 0) return;
                        const segment = hitTest(segments, normalizeY(event));
                        const current = Sessions.Routed();
                        const currentKey = current ? `${current.serverId ?? ""}\n${current.id}` : "";
                        if (
                            segment &&
                            current &&
                            segment.index === expected &&
                            segment.id === expectedKey &&
                            currentKey === expectedSession
                        ) {
                            jumpTo(segment, current);
                        }
                        changed.Fire();
                    },
                });

                const rail = ui.frame(
                    {
                        key: "timeline-minimap-rail",
                        pin: { right: RAIL_RIGHT, top: railTop },
                        w: STRIP_WIDTH,
                        h: railHeight,
                        radius: 8,
                        focusable: true,
                        role: "listbox",
                        label: "Chat timeline minimap",
                        help: "Arrow keys preview turns; Enter jumps; click a colored turn to jump",
                        keys: ["ArrowUp", "ArrowDown", "Home", "End", "Enter", "Escape"],
                        onKey: (event) => handleKey(event, session),
                    },
                    [canvas],
                );

                let card = null;
                if (hovered) {
                    const preview = previewForSegment(hovered);
                    const estimatedHeight = 36 + preview.lines.length * 18 + 22;
                    const center = railTop + ((hovered.y0 + hovered.y1) / 2) * railHeight;
                    const cardTop = Math.max(56, Math.min(Math.round(center - estimatedHeight / 2), height - estimatedHeight - 16));
                    card = ui.frame(
                        {
                            key: "timeline-minimap-card",
                            pin: { right: RAIL_RIGHT + STRIP_WIDTH + CARD_GAP, top: cardTop },
                            w: CARD_WIDTH,
                            fill: "surface-1",
                            border: "border-weak",
                            borderWidth: 1,
                            radius: 8,
                            pad: 10,
                            gap: 4,
                        },
                        [
                            ui.text(preview.title, {
                                size: 12,
                                weight: "medium",
                                color: "text-strong",
                                noWrap: true,
                                truncate: true,
                                maxW: CARD_WIDTH - 20,
                            }),
                            ...preview.lines.map((line, index) =>
                                ui.text(line, {
                                    size: 12,
                                    lineHeight: 16,
                                    color: index === 0 ? "text-base" : "text-weak",
                                    wrap: true,
                                    maxW: CARD_WIDTH - 20,
                                }),
                            ),
                            ui.text(hovered.count > 1 ? "Click to jump to section · ↑/↓ + Enter" : "Click to jump · ↑/↓ + Enter", {
                                size: 11,
                                color: "text-weaker",
                                noWrap: true,
                            }),
                        ],
                    );
                }

                return ui.box({ key: "timeline-minimap-root", w: "full", h: "full" }, card ? [rail, card] : [rail]);
            });
        },
    });

    refresh();
});
