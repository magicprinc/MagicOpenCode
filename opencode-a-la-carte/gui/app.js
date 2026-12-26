/**
 * opencode-a-la-carte — app half (native application menu bar).
 *
 * WHAT THIS FILE IS
 * An OpenCode plugin has two halves. This "app" half is created once when the whole
 * application starts. It owns the native menu-bar entries in the Edit, View and Go menus.
 * The "window" half in gui/init.js runs once per window and carries out the chosen action.
 *
 * WHY IT EXISTS
 * OpenCode Desktop 2.6.6 does not expose every useful action in its native menu bar.
 * This file adds the requested entries without modifying OpenCode itself, and it turns the
 * user's `utilities` option into Go-menu launchers for external applications.
 *
 * HOW A CLICK REACHES THE RIGHT WINDOW
 * A menu click calls fire(action), which publishes { epoch, seq, action, utilityIndex? } through
 * the shared contract "opencode-a-la-carte". OpenCode's menu callback is shared by all windows
 * and cannot read a particular window's page from the app half. Window halves therefore wait
 * until the end of the host's event batch (after pending focus notifications have been
 * delivered) and only the focused window performs the action; a shared in-memory claim makes
 * sure it runs at most once. `epoch` changes whenever the app half reloads, and `seq` counts
 * clicks within that epoch so old clicks are never replayed.
 *
 * IMPORTANT DETAILS
 * - "bind" is a keyboard shortcut; "mod" means Ctrl on Windows/Linux and Cmd on macOS.
 *   Only shortcuts that do not steal an existing native action are registered here.
 * - OpenCode 2.6.6 has no icon field for application-menu entries, so built-in labels start
 *   with one restrained emoji. User-defined utility labels appear exactly as configured.
 * - This half reads plugin options, publishes menu actions, and registers contributions.
 *   It does not launch processes or touch files.
 */
const plugin = require("@opencode/plugin");
const { readUtilityConfig, utilityKey } = require("./shared");

// Shared contract name used by both halves to exchange the latest chosen action.
const CONTRACT_ID = "opencode-a-la-carte";

// defineApp registers this callback once per application process.
module.exports = plugin.defineApp((ctx) => {
    // Contracts is the in-process channel shared with every window half.
    const Contracts = ctx.GetService("Contracts");
    // App supplies this plugin's user options (the utilities map).
    const App = ctx.GetService("App");
    // System supplies a random identifier so a reload starts a fresh click sequence.
    const System = ctx.GetService("System");

    // A new random epoch on every app-half load lets window halves accept a fresh sequence
    // after the provider reloads, while ignoring a repeated old notification.
    const epoch = String(System.RandomId());
    let seq = 0;

    // Publish a menu selection. `extra` is used only for user-defined utility entries, which
    // carry the index of the configured utility rather than a fixed action name per item.
    function fire(action, extra) {
        seq += 1;
        const message = { epoch, seq, action };
        if (extra && typeof extra === "object") {
            for (const key of Object.keys(extra)) message[key] = extra[key];
        }
        Contracts.Provide(CONTRACT_ID, message);
    }

    // Neutral initial value: no window should execute anything when it first opens.
    Contracts.Provide(CONTRACT_ID, { epoch, seq: 0, action: null });

    // ---------------------------------------------------------------------------------
    // File menu. OpenCode appends plugin items after its built-in rows. This action opens a
    // new session draft in the current project or Home/draft folder on the active server.
    // ---------------------------------------------------------------------------------
    ctx.AddMenubarItem({
        menu: "file",
        id: "new-session-in-folder",
        label: "🆕 New Session in Folder",
        run: () => fire("new-session-in-folder"),
    });

    // ---------------------------------------------------------------------------------
    // Edit menu. OpenCode appends plugin items after its built-in rows, so registering
    // Copy Project Path first makes it lead the plugin's Edit entries, followed by Mark
    // Session, Settings, Extensions, Find, Search Sessions and Experimental Settings.
    // Settings and Extensions have no trailing ellipsis. Settings has no shortcut because
    // the native File → Settings already owns that keybinding. Settings and Extensions open
    // OpenCode's own pages.
    // ---------------------------------------------------------------------------------
    ctx.AddMenubarItem({
        menu: "edit",
        id: "copy-project-path",
        label: "📋 Copy Project Path",
        run: () => fire("copy-project-path"),
    });
    ctx.AddMenubarItem({
        menu: "edit",
        id: "mark-session",
        label: "🔖 Mark Session",
        run: () => fire("mark-session"),
    });
    ctx.AddMenubarItem({
        menu: "edit",
        id: "settings",
        label: "⚙️ Settings",
        run: () => fire("settings"),
    });
    ctx.AddMenubarItem({
        menu: "edit",
        id: "extensions",
        label: "🧩 Extensions",
        run: () => fire("extensions"),
    });
    ctx.AddMenubarItem({
        menu: "edit",
        id: "find-session",
        label: "🔎 Find in Session",
        bind: "mod+f",
        run: () => fire("find-session"),
    });
    ctx.AddMenubarItem({
        menu: "edit",
        id: "search-sessions",
        label: "🔍 Search Sessions",
        bind: "mod+shift+f",
        run: () => fire("search-sessions"),
    });
    ctx.AddMenubarItem({
        menu: "edit",
        id: "experimental-settings",
        label: "🧪 Experimental Settings",
        run: () => fire("experimental-settings"),
    });

    // ---------------------------------------------------------------------------------
    // View menu. Browse Google/Gemini/DeepSeek/ChatGPT, Command Palette, Automations and Experimental
    // Tuning Panel keep their positions. Open File and Review Changes expose session actions
    // that otherwise live only in the side panel's + menu, command palette or shortcuts. The
    // tuning-panel item has no `bind`: OpenCode's own View → Developer Tools already owns
    // the Knobs shortcut, and a second accelerator would shadow it.
    // ---------------------------------------------------------------------------------
    ctx.AddMenubarItem({
        menu: "view",
        id: "browse-google",
        label: "🌐 Browse Google",
        run: () => fire("browse-google"),
    });
    ctx.AddMenubarItem({
        menu: "view",
        id: "browse-gemini",
        label: "✨ Browse Gemini",
        run: () => fire("browse-gemini"),
    });
    ctx.AddMenubarItem({
        menu: "view",
        id: "browse-deepseek",
        label: "🐋 Browse DeepSeek",
        run: () => fire("browse-deepseek"),
    });
    ctx.AddMenubarItem({
        menu: "view",
        id: "browse-chatgpt",
        label: "💬 Browse ChatGPT",
        run: () => fire("browse-chatgpt"),
    });
    ctx.AddMenubarItem({
        menu: "view",
        id: "browse-opencode",
        label: "🌐 Browse OpenCode",
        run: () => fire("browse-opencode"),
    });
    ctx.AddMenubarItem({
        menu: "view",
        id: "command-palette",
        label: "⌨️ Command Palette",
        bind: "mod+k",
        run: () => fire("command-palette"),
    });
    ctx.AddMenubarItem({
        menu: "view",
        id: "automations",
        label: "⏱️ Automations",
        run: () => fire("automations"),
    });
    ctx.AddMenubarItem({
        menu: "view",
        id: "experimental-knobs",
        label: "🎛️ Experimental Tuning Panel",
        run: () => fire("experimental-knobs"),
    });
    ctx.AddMenubarItem({
        menu: "view",
        id: "open-file",
        label: "📄 Open File",
        run: () => fire("open-file"),
    });
    ctx.AddMenubarItem({
        menu: "view",
        id: "review-changes",
        label: "🧾 Review Changes",
        run: () => fire("review-changes"),
    });
    ctx.AddMenubarItem({
        menu: "view",
        id: "context-and-cost",
        label: "📊 Context & Cost",
        run: () => fire("context-and-cost"),
    });

    // ---------------------------------------------------------------------------------
    // Go menu: navigation first, then user-configurable external utilities, then Reveal
    // Project Folder. Without a `utilities` option the four built-in launchers appear in
    // their original order (IDEA, Code, Rebased, Windows Terminal).
    // ---------------------------------------------------------------------------------
    ctx.AddMenubarItem({
        menu: "go",
        id: "home",
        label: "🏠 Home",
        run: () => fire("home"),
    });
    ctx.AddMenubarItem({
        menu: "go",
        id: "quick-open",
        label: "⚡ Quick Open",
        bind: "mod+o",
        run: () => fire("quick-open"),
    });

    // Read options once for menu registration. External utilities are Windows-only in this
    // release, so other platforms do not show unusable entries at all. Invalid entries are
    // skipped here; the window half reads them again for execution and reports config errors.
    const utilities = App.Platform === "windows" ? readUtilityConfig(App.PluginOptions()).entries : [];
    for (let index = 0; index < utilities.length; index += 1) {
        const entry = utilities[index];
        ctx.AddMenubarItem({
            menu: "go",
            id: `utility-${index}`,
            label: entry.label,
            // The click carries the complete definition fingerprint, not just its position.
            run: () => fire("utility", { utilityKey: utilityKey(entry) }),
        });
    }
    if (App.Platform === "macos" || App.Platform === "linux") {
        ctx.AddMenubarItem({
            menu: "go",
            id: "system-terminal",
            label: "🖥️ Terminal",
            run: () => fire("system-terminal"),
        });
    }

    ctx.AddMenubarItem({
        menu: "go",
        id: "reveal-project-folder",
        label: "📂 Reveal Project Folder",
        run: () => fire("reveal-project-folder"),
    });

    // ---------------------------------------------------------------------------------
    // Help menu: quick access to OpenCode's own logs folder for troubleshooting.
    // ---------------------------------------------------------------------------------
    ctx.AddMenubarItem({
        menu: "help",
        id: "copy-logs-path",
        label: "📋 Copy Logs Path",
        run: () => fire("copy-logs-path"),
    });
    ctx.AddMenubarItem({
        menu: "help",
        id: "reveal-logs-folder",
        label: "📂 Reveal OpenCode Logs",
        run: () => fire("reveal-logs-folder"),
    });
});
