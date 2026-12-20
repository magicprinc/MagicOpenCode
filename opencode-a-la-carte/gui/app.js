// App half: runs once per process and adds missing actions to the native application menu bar.
// Menu clicks are forwarded to the focused window half through the shared contract.
const plugin = require("@opencode/plugin");

const CONTRACT_ID = "opencode-a-la-carte";

module.exports = plugin.defineApp((ctx) => {
    const Contracts = ctx.GetService("Contracts");
    let seq = 0;
    let action = null;

    function fire(name) {
        seq += 1;
        action = name;
        Contracts.Provide(CONTRACT_ID, { seq, action });
    }

    Contracts.Provide(CONTRACT_ID, { seq: 0, action: null });

    // Edit menu: Settings, chat find and the command palette.
    ctx.AddMenubarItem({
        menu: "edit",
        id: "settings",
        label: "Settings…",
        bind: "mod+,",
        run: () => fire("settings"),
    });
    ctx.AddMenubarItem({
        menu: "edit",
        id: "find-session",
        label: "Find in Session…",
        bind: "mod+f",
        run: () => fire("find-session"),
    });
    ctx.AddMenubarItem({
        menu: "edit",
        id: "command-palette",
        label: "Command Palette…",
        bind: "mod+k",
        run: () => fire("command-palette"),
    });

    // View menu: session search, Automations and experimental entries.
    ctx.AddMenubarItem({
        menu: "view",
        id: "search-sessions",
        label: "Search Sessions…",
        bind: "mod+shift+f",
        run: () => fire("search-sessions"),
    });
    ctx.AddMenubarItem({
        menu: "view",
        id: "automations",
        label: "Automations",
        run: () => fire("automations"),
    });
    ctx.AddMenubarItem({
        menu: "view",
        id: "experimental-settings",
        label: "Experimental Settings…",
        run: () => fire("experimental-settings"),
    });
    ctx.AddMenubarItem({
        menu: "view",
        id: "experimental-knobs",
        label: "Experimental Tuning Panel…",
        bind: "mod+alt+shift+k",
        run: () => fire("experimental-knobs"),
    });

    // Go menu: Home and Quick Open.
    ctx.AddMenubarItem({
        menu: "go",
        id: "home",
        label: "Home",
        run: () => fire("home"),
    });
    ctx.AddMenubarItem({
        menu: "go",
        id: "quick-open",
        label: "Quick Open…",
        bind: "mod+o",
        run: () => fire("quick-open"),
    });
});
