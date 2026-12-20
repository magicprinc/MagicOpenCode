import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const pluginPath = resolve(dirname(fileURLToPath(import.meta.url)), "../src/init.js");

function loadPlugin() {
    const calls = {
        services: [],
        slots: [],
        memos: [],
        rows: [],
        icons: [],
        texts: [],
        settingsOpened: 0,
    };
    let windowFactory;
    let exported;
    const fakePlugin = {
        defineWindow(factory) {
            windowFactory = factory;
            return { kind: "fake-window" };
        },
    };
    const fakeUi = {
        row(props, children) {
            calls.rows.push({ props, children });
            return { kind: "row", props, children };
        },
        icon(name, props) {
            calls.icons.push({ name, props });
            return { kind: "icon", name, props };
        },
        text(value, props) {
            calls.texts.push({ value, props });
            return { kind: "text", value, props };
        },
    };
    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === "@opencode/plugin") {
            return fakePlugin;
        }
        if (request === "@opencode/ui") {
            return fakeUi;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        delete require.cache[pluginPath];
        exported = require(pluginPath);
    } finally {
        Module._load = originalLoad;
    }
    return { calls, windowFactory, exported };
}

function setupSlot(calls, windowFactory) {
    const layout = {
        OpenSettings() {
            calls.settingsOpened += 1;
        },
    };
    const ctx = {
        GetService(name) {
            calls.services.push(name);
            return layout;
        },
        AddSlot(slot) {
            calls.slots.push(slot);
        },
    };
    windowFactory(ctx);
    return calls.slots[0];
}

function renderSlot(calls, slot) {
    const view = {
        Memo(key, version, factory) {
            calls.memos.push({ key, version });
            return factory();
        },
    };
    return slot.render(view);
}

test("defineWindow registers one sidebar.section slot and resolves Layout", () => {
    const { calls, windowFactory, exported } = loadPlugin();
    assert.deepEqual(exported, { kind: "fake-window" });
    assert.equal(typeof windowFactory, "function");

    const slot = setupSlot(calls, windowFactory);
    assert.deepEqual(calls.services, ["Layout"]);
    assert.equal(calls.slots.length, 1);
    assert.equal(slot.id, "settings");
    assert.equal(slot.at, "sidebar.section");
    assert.equal(typeof slot.render, "function");
});

test("render memoizes a built-in-style Settings row with gear icon and label", () => {
    const { calls, windowFactory } = loadPlugin();
    const slot = setupSlot(calls, windowFactory);
    const result = renderSlot(calls, slot);

    assert.deepEqual(calls.memos, [{ key: "sidebar-settings", version: "static" }]);
    assert.equal(calls.rows.length, 1);
    assert.equal(calls.rows[0].props.key, "sidebar-settings");
    assert.equal(calls.rows[0].props.role, "button");
    assert.equal(calls.rows[0].props.label, "Settings");
    assert.equal(calls.rows[0].props.w, "full");
    assert.equal(calls.rows[0].props.h, 28);
    assert.equal(calls.rows[0].props.px, 8);
    assert.equal(calls.rows[0].props.gap, 8);
    assert.equal(calls.rows[0].props.align, "center");
    assert.equal(calls.rows[0].props.radius, 6);
    assert.equal(calls.rows[0].props.hover, "surface-hover");
    assert.equal(calls.rows[0].props.press, "surface-press");
    assert.equal(calls.rows[0].props.hoverTransition, "instant");
    assert.equal(typeof calls.rows[0].props.onPress, "function");

    assert.deepEqual(calls.icons, [{ name: "settings-gear", props: { size: 16, color: "icon-weak" } }]);
    assert.deepEqual(calls.texts, [
        {
            value: "Settings",
            props: { size: 13, weight: "regular", lineHeight: 16, color: "text-weak", noWrap: true },
        },
    ]);
    assert.deepEqual(result, {
        kind: "row",
        props: calls.rows[0].props,
        children: calls.rows[0].children,
    });
    assert.equal(calls.rows[0].children.length, 2);
});

test("pressing the row opens Settings through the Layout service", () => {
    const { calls, windowFactory } = loadPlugin();
    const slot = setupSlot(calls, windowFactory);
    renderSlot(calls, slot);

    assert.equal(calls.settingsOpened, 0);
    calls.rows[0].props.onPress();
    assert.equal(calls.settingsOpened, 1);
    calls.rows[0].props.onPress();
    assert.equal(calls.settingsOpened, 2);
    assert.deepEqual(calls.services, ["Layout"]);
});

test("repeated renders reuse the static memo key and build a fresh row", () => {
    const { calls, windowFactory } = loadPlugin();
    const slot = setupSlot(calls, windowFactory);
    const first = renderSlot(calls, slot);
    const second = renderSlot(calls, slot);

    assert.deepEqual(calls.memos, [
        { key: "sidebar-settings", version: "static" },
        { key: "sidebar-settings", version: "static" },
    ]);
    assert.equal(calls.rows.length, 2);
    assert.notEqual(first, second);
    assert.equal(calls.slots.length, 1);
});
