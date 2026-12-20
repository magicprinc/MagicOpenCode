import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const CONTRACT_ID = "opencode-a-la-carte";

function load(relativePath, fakePlugin) {
    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === "@opencode/plugin") return fakePlugin;
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        const target = fileURLToPath(new URL(relativePath, import.meta.url));
        delete require.cache[target];
        return require(target);
    } finally {
        Module._load = originalLoad;
    }
}

function createSignal() {
    const handlers = [];
    return {
        Connect(handler) {
            handlers.push(handler);
        },
        fire(value) {
            for (const handler of handlers.slice()) handler(value);
        },
    };
}

function setupApp() {
    const items = [];
    const provided = [];
    let factory;
    const exported = load(
        "../gui/app.js",
        {
            defineApp(fn) {
                factory = fn;
                return { half: "app" };
            },
        },
    );
    const contracts = {
        State: () => "active",
        Provide(id, value) {
            assert.equal(id, CONTRACT_ID);
            provided.push(value);
        },
    };
    factory({
        AddMenubarItem(spec) {
            items.push(spec);
        },
        GetService(name) {
            assert.equal(name, "Contracts");
            return contracts;
        },
    });
    return { exported, items, provided };
}

function setupWindow(options = {}) {
    let factory;
    const exported = load(
        "../gui/init.js",
        {
            defineWindow(fn) {
                factory = fn;
                return { half: "window" };
            },
        },
    );
    const calls = {
        settings: [],
        commands: [],
        toasts: [],
        spawns: [],
    };
    const state = {
        active: true,
        seq: 0,
        action: null,
        platform: options.platform ?? "windows",
        commandHandler: options.commandHandler ?? (() => true),
        spawnError: options.spawnError ?? null,
    };
    const menuHandlers = [];
    const menu = {
        State: () => (state.active ? "active" : "loading"),
        Get: () => ({ seq: state.seq, action: state.action }),
        Changed: {
            Connect(handler) {
                menuHandlers.push(handler);
            },
        },
    };
    const focus = createSignal();
    const services = {
        Layout: {
            OpenSettings(...args) {
                calls.settings.push(args);
            },
        },
        Commands: {
            Run(id) {
                calls.commands.push(id);
                return state.commandHandler(id);
            },
        },
        Contracts: {
            Use(id) {
                assert.equal(id, CONTRACT_ID);
                return menu;
            },
        },
        Toast: {
            Error(title, message) {
                calls.toasts.push({ kind: "error", title, message });
            },
            Info(title, message) {
                calls.toasts.push({ kind: "info", title, message });
            },
        },
        App: { Platform: state.platform },
        Process: {
            Spawn(spec) {
                calls.spawns.push(spec);
                if (state.spawnError) throw state.spawnError;
                return { id: "fake" };
            },
        },
    };
    factory({
        FocusChanged: focus,
        GetService(name) {
            return services[name];
        },
    });
    function dispatch(action, seq) {
        state.seq = seq;
        state.action = action;
        for (const handler of menuHandlers.slice()) handler();
    }
    return { exported, calls, state, focus, dispatch };
}

test("app half registers the nine menu items and provides the initial contract", () => {
    const { exported, items, provided } = setupApp();
    assert.deepEqual(exported, { half: "app" });
    assert.deepEqual(provided[0], { seq: 0, action: null });
    assert.deepEqual(
        items.map((item) => [item.menu, item.id, item.label, item.bind ?? null]),
        [
            ["edit", "settings", "Settings…", "mod+,"],
            ["edit", "find-session", "Find in Session…", "mod+f"],
            ["edit", "command-palette", "Command Palette…", "mod+k"],
            ["view", "search-sessions", "Search Sessions…", "mod+shift+f"],
            ["view", "automations", "Automations", null],
            ["view", "experimental-settings", "Experimental Settings…", null],
            ["view", "experimental-knobs", "Experimental Tuning Panel…", "mod+alt+shift+k"],
            ["go", "home", "Home", null],
            ["go", "quick-open", "Quick Open…", "mod+o"],
        ],
    );
    assert.ok(items.every((item) => typeof item.run === "function"));
});

test("app menu clicks fire increasing contract sequence numbers", () => {
    const { items, provided } = setupApp();
    for (let i = 0; i < items.length; i++) items[i].run();
    assert.equal(provided.length, 10); // initial + 9 clicks
    assert.deepEqual(
        provided.slice(1).map((value) => value.seq),
        [1, 2, 3, 4, 5, 6, 7, 8, 9],
    );
    assert.deepEqual(
        provided.slice(1).map((value) => value.action),
        [
            "settings",
            "find-session",
            "command-palette",
            "search-sessions",
            "automations",
            "experimental-settings",
            "experimental-knobs",
            "home",
            "quick-open",
        ],
    );
});

test("window half routes each menu action to the documented service call", () => {
    const { calls, dispatch } = setupWindow();
    const expected = [
        ["settings", null, null],
        ["find-session", "find", null],
        ["command-palette", "commands", null],
        ["search-sessions", "sessions", null],
        ["automations", "automations.open", null],
        ["experimental-settings", null, ["experimental"]],
        ["home", "home", null],
        ["quick-open", "quick.open", null],
    ];
    let seq = 1;
    for (const [action, command, settings] of expected) {
        dispatch(action, seq++);
        if (command) assert.equal(calls.commands.at(-1), command);
        if (settings) assert.deepEqual(calls.settings.at(-1), settings);
    }
    assert.deepEqual(calls.settings, [[], ["experimental"]]);
    assert.deepEqual(calls.commands, ["find", "commands", "sessions", "automations.open", "home", "quick.open"]);
    assert.deepEqual(calls.toasts, []);
});

test("window half ignores inactive windows, unfocused windows, unknown actions and stale sequence numbers", () => {
    const { calls, state, focus, dispatch } = setupWindow();
    state.active = false;
    dispatch("settings", 1);
    state.active = true;
    focus.fire(false);
    dispatch("settings", 2);
    focus.fire(true);
    dispatch("unknown-action", 3);
    dispatch("settings", 3);
    assert.deepEqual(calls.settings, []);
    dispatch("settings", 4);
    assert.deepEqual(calls.settings, [[]]);
});

test("initial contract sequence number suppresses an already-delivered click", () => {
    const options = { commandHandler: () => true };
    let factory;
    load("../gui/init.js", {
        defineWindow(fn) {
            factory = fn;
            return {};
        },
    });
    const settings = [];
    const handlers = [];
    let value = { seq: 7, action: "settings" };
    factory({
        FocusChanged: createSignal(),
        GetService(name) {
            if (name === "Layout") return { OpenSettings: (...args) => settings.push(args) };
            if (name === "Commands") return { Run: options.commandHandler };
            if (name === "Contracts")
                return {
                    Use: () => ({
                        State: () => "active",
                        Get: () => value,
                        Changed: { Connect: (handler) => handlers.push(handler) },
                    }),
                };
            if (name === "Toast") return { Error() {}, Info() {} };
            if (name === "App") return { Platform: "windows" };
            if (name === "Process") return { Spawn() {} };
            throw new Error(`unexpected service ${name}`);
        },
    });
    for (const handler of handlers) handler();
    assert.deepEqual(settings, []);
    value = { seq: 8, action: "settings" };
    for (const handler of handlers) handler();
    assert.deepEqual(settings, [[]]);
});

test("missing or throwing commands produce visible toast errors", () => {
    const { calls, state, dispatch } = setupWindow({
        commandHandler(id) {
            if (id === "find") return false;
            throw new Error("boom");
        },
    });
    dispatch("find-session", 1);
    dispatch("command-palette", 2);
    assert.equal(calls.toasts.length, 2);
    assert.match(calls.toasts[0].message, /command "find" is not available/);
    assert.equal(calls.toasts[1].kind, "error");
    assert.match(calls.toasts[1].message, /Command Palette: boom/);
    assert.equal(state.platform, "windows");
});

test("experimental tuning uses dev.knobs when available and spawns no process", () => {
    const { calls, dispatch } = setupWindow({ commandHandler: () => true });
    dispatch("experimental-knobs", 1);
    assert.deepEqual(calls.commands, ["dev.knobs"]);
    assert.deepEqual(calls.spawns, []);
    assert.deepEqual(calls.toasts, []);
});

test("experimental tuning falls back to a hidden pwsh SendKeys on Windows", () => {
    const { calls, dispatch } = setupWindow({
        platform: "windows",
        commandHandler(id) {
            if (id === "dev.knobs") return false;
            return true;
        },
    });
    dispatch("experimental-knobs", 1);
    assert.equal(calls.spawns.length, 1);
    assert.equal(calls.spawns[0].program, "pwsh");
    assert.equal(calls.spawns[0].timeout, 5);
    assert.ok(calls.spawns[0].args.includes("Hidden"));
    assert.ok(calls.spawns[0].args.some((arg) => arg.includes("SendKeys") && arg.includes("^%+k")));
    assert.deepEqual(calls.toasts, []);
});

test("experimental tuning falls back to osascript on macOS and a toast on other platforms", () => {
    const mac = setupWindow({
        platform: "macos",
        commandHandler(id) {
            if (id === "dev.knobs") throw new Error("unavailable");
            return true;
        },
    });
    mac.dispatch("experimental-knobs", 1);
    assert.equal(mac.calls.spawns.length, 1);
    assert.equal(mac.calls.spawns[0].program, "osascript");
    assert.ok(mac.calls.spawns[0].args.some((arg) => arg.includes("keystroke")));

    const linux = setupWindow({
        platform: "linux",
        commandHandler(id) {
            if (id === "dev.knobs") return false;
            return true;
        },
    });
    linux.dispatch("experimental-knobs", 1);
    assert.deepEqual(linux.calls.spawns, []);
    assert.equal(linux.calls.toasts.length, 1);
    assert.equal(linux.calls.toasts[0].kind, "info");
    assert.match(linux.calls.toasts[0].message, /Ctrl\+Alt\+Shift\+K/);
});

test("spawn failures are reported instead of escaping the menu handler", () => {
    const { calls, dispatch } = setupWindow({
        platform: "windows",
        commandHandler(id) {
            if (id === "dev.knobs") return false;
            return true;
        },
        spawnError: new Error("pwsh not found"),
    });
    dispatch("experimental-knobs", 1);
    assert.equal(calls.toasts.length, 1);
    assert.equal(calls.toasts[0].kind, "error");
    assert.match(calls.toasts[0].message, /pwsh not found/);
});
