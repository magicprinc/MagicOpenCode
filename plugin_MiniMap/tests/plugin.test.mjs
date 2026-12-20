import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);

function loadPlugin() {
    const calls = {
        slots: [],
        scrolled: [],
        services: [],
        memos: [],
    };
    let windowFactory;
    let exported;
    const fakePlugin = {
        defineWindow(factory) {
            windowFactory = factory;
            return { kind: "window" };
        },
    };
    function node(kind) {
        return (props, children) => ({ kind, props: props || {}, children: children || [] });
    }
    const fakeUi = {
        box: node("box"),
        canvas: node("canvas"),
        frame: node("frame"),
        text: (value, props) => ({ kind: "text", value, props: props || {} }),
    };
    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === "@opencode/plugin") return fakePlugin;
        if (request === "@opencode/ui") return fakeUi;
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        const pluginPath = fileURLToPath(new URL("../src/init.js", import.meta.url));
        delete require.cache[pluginPath];
        exported = require(pluginPath);
    } finally {
        Module._load = originalLoad;
    }
    return { calls, windowFactory, exported };
}

function makeSignal() {
    let version = 0;
    const handlers = [];
    return {
        Connect(handler) {
            handlers.push(handler);
        },
        Fire() {
            version += 1;
            for (const handler of handlers.slice()) handler();
        },
        Version() {
            return version;
        },
        fireWith(value) {
            version += 1;
            for (const handler of handlers.slice()) handler(value);
        },
    };
}

function setup({ dark = false } = {}) {
    const { calls, windowFactory, exported } = loadPlugin();
    const state = {
        session: { id: "session-1", serverId: "local" },
        turns: [
            { messageId: "m1", role: "user", text: "First question", steps: 1, completed: true },
            { messageId: "m2", role: "assistant", text: "First answer", steps: 3, completed: true },
            { messageId: "m3", role: "user", text: "Second question", steps: 1, completed: true },
        ],
        active: "m2",
        dark,
    };
    const timeline = {
        Changed: makeSignal(),
        ActiveMessageChanged: makeSignal(),
        Turns(sessionId) {
            assert.equal(sessionId, state.session.id);
            return state.turns;
        },
        ActiveMessage() {
            return state.active;
        },
        ScrollToMessage(sessionId, messageId, options) {
            calls.scrolled.push({ sessionId, messageId, options });
            return true;
        },
    };
    const sessions = {
        RoutedChanged: makeSignal(),
        Routed() {
            return state.session;
        },
    };
    const theme = {
        Changed: makeSignal(),
        IsDark() {
            return state.dark;
        },
        Resolve(token) {
            return {
                "status-info": "#3B82F6FF",
                "status-success": "#2DD4BF",
                "status-danger": "#F87171",
                "text-weaker": "#94A3B8",
                "text-strong": "#F8FAFC",
            }[token] ?? "#888888";
        },
    };
    const services = { Timeline: timeline, Sessions: sessions, Theme: theme };
    const ctx = {
        CreateSignal: makeSignal,
        GetService(name) {
            calls.services.push(name);
            return services[name];
        },
        AddSlot(slot) {
            calls.slots.push(slot);
        },
    };
    windowFactory(ctx);
    const view = {
        Memo(key, version, factory) {
            calls.memos.push({ key, version });
            return factory();
        },
    };
    function render(props = {}) {
        const slot = calls.slots[0];
        return slot.render(view, { width: 1200, height: 900, ...props });
    }
    function canvas(tree = render()) {
        if (!tree) return null;
        if (tree.kind === "canvas") return tree;
        for (const child of tree.children || []) {
            const found = canvas(child);
            if (found) return found;
        }
        return null;
    }
    function texts(tree = render(), out = []) {
        if (!tree) return out;
        if (tree.kind === "text") out.push(tree.value);
        for (const child of tree.children || []) texts(child, out);
        return out;
    }
    function frame(tree = render(), predicate = () => true) {
        if (!tree) return null;
        if (tree.kind === "frame" && predicate(tree)) return tree;
        for (const child of tree.children || []) {
            const found = frame(child, predicate);
            if (found) return found;
        }
        return null;
    }
    return { exported, calls, state, timeline, sessions, theme, view, render, canvas, texts, frame };
}

test("defines one window.overlay slot with no privileged capabilities needed", () => {
    const { exported, calls, render } = setup();
    assert.deepEqual(exported, { kind: "window" });
    assert.equal(calls.slots.length, 1);
    assert.equal(calls.slots[0].at, "window.overlay");
    assert.deepEqual(calls.services, ["Timeline", "Sessions", "Theme"]);
    assert.ok(render());
});

test("renders one equal slice per turn plus track and exact active tick", () => {
    const { render, canvas, state, timeline } = setup();
    const tree = render();
    const props = canvas(tree).props;
    const rects = props.shapes.filter((shape) => shape.kind === "rect");
    // 1 track + 3 turn bars + 1 active tick.
    assert.equal(rects.length, 5);
    assert.equal(props.viewBox[0], 0);
    assert.equal(props.viewBox[3], 1000);
    assert.equal(props.w, 16);

    state.active = "missing";
    timeline.ActiveMessageChanged.fireWith("missing");
    const withoutTick = canvas(render()).props.shapes;
    assert.equal(withoutTick.length, 4);
});

test("hides the outline without an active session, turns, or enough room", () => {
    const { render, state, sessions, timeline } = setup();
    assert.equal(render({ width: 600, height: 900 }), null);
    assert.equal(render({ width: 1200, height: 360 }), null);
    state.turns = [];
    timeline.Changed.Fire();
    assert.equal(render(), null);
    state.turns = [{ messageId: "m1", role: "user", text: "back" }];
    timeline.Changed.Fire();
    assert.ok(render());
    state.session = null;
    sessions.RoutedChanged.Fire();
    assert.equal(render(), null);
});

test("hover shows an inward preview card that switches with the pointer and hides on leave", () => {
    const { render, canvas, texts, frame } = setup();
    const pointer = canvas(render()).props;
    pointer.onPointerMove({ ny: 0.2 });
    const tree = render();
    assert.ok(frame(tree, (node) => node.props.key === "timeline-minimap-card"));
    assert.deepEqual(texts(tree).slice(0, 2), ["You", "First question"]);
    const moved = canvas(tree).props;
    moved.onPointerMove({ ny: 0.8 });
    const second = render();
    assert.deepEqual(texts(second).slice(0, 2), ["You", "Second question"]);
    canvas(second).props.onHover({ entered: false });
    assert.equal(frame(render(), (node) => node.props.key === "timeline-minimap-card"), null);
});

test("click-release jumps once; cancelled, secondary and session-switched presses do not", () => {
    const { render, canvas, calls, sessions, state } = setup();
    let pointer = canvas(render()).props;
    pointer.onPointerDown({ ny: 0.2, button: "left" });
    assert.equal(calls.scrolled.length, 0);
    pointer = canvas(render()).props;
    pointer.onPointerUp({ ny: 0.2, button: "left" });
    assert.deepEqual(calls.scrolled, [{ sessionId: "session-1", messageId: "m1", options: { highlight: false } }]);

    // Drag to another slice: press and release targets differ -> no jump.
    canvas(render()).props.onPointerDown({ ny: 0.2, button: "left" });
    canvas(render()).props.onPointerUp({ ny: 0.8, button: "left" });
    assert.equal(calls.scrolled.length, 1);

    // Secondary click is ignored.
    canvas(render()).props.onPointerDown({ ny: 0.2, button: "right" });
    canvas(render()).props.onPointerUp({ ny: 0.2, button: "right" });
    assert.equal(calls.scrolled.length, 1);

    // Session switch between press and release cancels the jump.
    canvas(render()).props.onPointerDown({ ny: 0.2, button: "left" });
    state.session = { id: "session-2", serverId: "local" };
    sessions.RoutedChanged.Fire();
    canvas(render()).props.onPointerUp({ ny: 0.2, button: "left" });
    assert.equal(calls.scrolled.length, 1);
});

test("keyboard navigation previews turns, jumps with Enter and clears with Escape", () => {
    const { render, frame, texts, calls, timeline } = setup();
    let rail = frame(render(), (node) => node.props.key === "timeline-minimap-rail");
    // With no hovered turn, ArrowDown starts at the active anchor (m2).
    rail.props.onKey({ keyName: "ArrowDown" });
    let tree = render();
    assert.deepEqual(texts(tree).slice(0, 2), ["Assistant", "First answer"]);

    rail = frame(tree, (node) => node.props.key === "timeline-minimap-rail");
    rail.props.onKey({ keyName: "ArrowDown" });
    tree = render();
    assert.deepEqual(texts(tree).slice(0, 2), ["You", "Second question"]);

    rail = frame(tree, (node) => node.props.key === "timeline-minimap-rail");
    rail.props.onKey({ keyName: "Enter" });
    assert.deepEqual(calls.scrolled, [{ sessionId: "session-1", messageId: "m3", options: { highlight: false } }]);

    rail = frame(render(), (node) => node.props.key === "timeline-minimap-rail");
    rail.props.onKey({ keyName: "Escape" });
    assert.equal(frame(render(), (node) => node.props.key === "timeline-minimap-card"), null);

    // Pointer movement and turn updates are reflected on the next render.
    timeline.Changed.Fire();
    assert.ok(render());
});
