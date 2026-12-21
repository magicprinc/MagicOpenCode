/**
 * opencode-a-la-carte — window half (executes menu actions in one OpenCode window).
 *
 * WHAT THIS FILE IS
 * The window half of the plugin. OpenCode creates it once for every application window.
 * It receives menu selections from gui/app.js and performs them with OpenCode's public
 * services in this window.
 *
 * WHY IT EXISTS
 * The application menu bar is shared by every window, while actions such as opening Settings,
 * choosing a project folder or launching an editor belong to one window. OpenCode's menu
 * callback runs in the shared app half and cannot read which window's page it came from.
 * Each window half therefore waits until the end of the host's event batch, after pending
 * focus notifications have been delivered, and only the focused window performs the action.
 * A shared in-memory claim makes each click run at most once even if two focus flags briefly
 * agree. OS focus is the only origin signal the public menu API exposes.
 *
 * HOW IT WORKS
 * - The app half publishes { epoch, seq, action, utilityIndex? } through the shared
 *   contract "opencode-a-la-carte". Each window ignores old clicks and clicks in old epochs.
 * - The focused window runs the action after `task.defer`; unfocused windows do nothing.
 * - Actions call OpenCode services: Layout (Settings pages), Commands (built-in commands),
 *   Browser (opens https://google.com), Sessions/Server/Servers (sessions, project folders and
 *   local-machine checks), System (clipboard and file manager), Composer (prompt insertion),
 *   Dialog (utility approval and Mark Session picker), and Process (hidden helpers for Windows
 *   external utilities).
 * - External utilities come from the `utilities` option in OpenCode's own opencode.json(c).
 *   The same list feeds the Go menu and session right-click menus. Project folders are passed
 *   to a fixed PowerShell helper as environment data, never pasted into script source.
 * - If a helper or command fails, the action shows an error toast instead of failing silently.
 */
const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const { readUtilityConfig, utilityArguments, utilityKey, UTILITY_LAUNCH_SCRIPT } = require("./shared");

// Shared contract name and display name used in toasts.
const CONTRACT_ID = "opencode-a-la-carte";
const PRODUCT = "opencode-a-la-carte";
// Display-only sidebar badges for the current session and sessions visited in this run.
const ACTIVE_SESSION_MARK = "💡";
const LEFT_SESSION_MARK = "◾";
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// Emoji choices offered by Edit → Mark Session. A marked session keeps its emoji when left
// until the user returns to it, which clears the special mark and restores the normal badge.
const SESSION_MARK_OPTIONS = [
    { group: "Priority", value: "⭐", label: "⭐ Star", description: "Important session" },
    { group: "Priority", value: "🎯", label: "🎯 Target", description: "Focus session" },
    { group: "Priority", value: "🔖", label: "🔖 Bookmark", description: "Come back later" },
    { group: "Priority", value: "📌", label: "📌 Pin", description: "Keep in mind" },
    { group: "Priority", value: "❗", label: "❗ Important", description: "Needs attention" },
    { group: "Priority", value: "🔥", label: "🔥 Hot", description: "Active work" },
    { group: "Status", value: "✅", label: "✅ Done", description: "Finished" },
    { group: "Status", value: "🏁", label: "🏁 Finished line", description: "Completed or wrapped up" },
    { group: "Status", value: "⏳", label: "⏳ Waiting", description: "Blocked or waiting" },
    { group: "Status", value: "⚠️", label: "⚠️ Warning", description: "Risky or needs care" },
    { group: "Work", value: "🚀", label: "🚀 Launch", description: "Ship or release" },
    { group: "Work", value: "🧠", label: "🧠 Thinking", description: "Design or reasoning" },
    { group: "Work", value: "🛠️", label: "🛠️ Building", description: "Implementation work" },
    { group: "Work", value: "🐞", label: "🐞 Bug", description: "Debugging or bug fix" },
    { group: "Work", value: "🧪", label: "🧪 Experiment", description: "Experimental branch" },
    { group: "Work", value: "📚", label: "📚 Docs", description: "Documentation" },
    { group: "Work", value: "🔍", label: "🔍 Research", description: "Investigation" },
    { group: "Work", value: "🎨", label: "🎨 Design", description: "UI or design work" },
    { group: "Work", value: "💰", label: "💰 Money", description: "Billing or business" },
    { group: "Work", value: "💬", label: "💬 Discuss", description: "Discussion" },
    { group: "Work", value: "📝", label: "📝 Notes", description: "Notes or draft" },
    { group: "Work", value: "🧩", label: "🧩 Feature", description: "Feature work" },
    { group: "Personal", value: "❤️", label: "❤️ Favorite", description: "Personal favorite" },
    { group: "Personal", value: "🗓️", label: "🗓️ Planned", description: "Planned for later" },
];
// The native browser's contract only accepts http(s) URLs; open a small, predictable page.
const BROWSER_URL = "https://google.com";
// Prompt inserted into the active composer when dev.knobs is not allowlisted on 2.6.x.
const EXPERIMENTAL_OPTIONS_PROMPT =
    "Show all OpenCode experimental options in English as a table: option name, what it does, " +
    "possible values/default, and how to change it. Explain how they relate to the Experimental " +
    "Tuning Panel. Suggest what I can change and how. If opening the panel is needed, tell me " +
    "how or ask me to open it; do not change anything without asking.";

// In-memory name shared by all windows. It is never saved to disk.
const CLAIM_KEY = "windowClaims";

// defineWindow registers this callback once for every OpenCode window.
module.exports = plugin.defineWindow((ctx) => {
    // Ordinary, non-privileged services. Browser and Process are capability-gated, so they are
    // looked up only inside the actions that need them (a denied lookup must not break the whole
    // window or unrelated menu entries).
    const Layout = ctx.GetService("Layout");
    const Commands = ctx.GetService("Commands");
    const Contracts = ctx.GetService("Contracts");
    const Toast = ctx.GetService("Toast");
    const App = ctx.GetService("App");
    const Sessions = ctx.GetService("Sessions");
    const Server = ctx.GetService("Server");
    const Servers = ctx.GetService("Servers");
    const System = ctx.GetService("System");
    const Store = ctx.GetService("Store");
    const Composer = ctx.GetService("Composer");
    // Shared value published by the app half, plus a Changed notification.
    const menu = Contracts.Use(CONTRACT_ID);

    // Translate any thrown value into a short message for a toast.
    function errorText(error) {
        return error instanceof Error ? error.message : String(error);
    }

    // Format a badge time as "d MMM HH:mm:ss" in local time, for example "21 Dec 18:01:05".
    function formatBadgeTime(ms) {
        const date = new Date(ms);
        const pad = (value) => String(value).padStart(2, "0");
        return `${date.getDate()} ${MONTH_NAMES[date.getMonth()]} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
    }

    // OpenCode has no separate enter/exit session events; each route change is one transition.
    // The routed session gets "💡 <time became active>"; when left it changes to
    // "◾ <time left>" and stays marked for this plugin run. A session marked with a chosen
    // emoji keeps that emoji when left; entering it again clears the mark and shows 💡.
    // Sessions never visited get no badge. The mark is display-only (OpenCode appends it after
    // the sidebar title) and never changes the saved session title. Settings, Home, Drafts and
    // Automations have no active session.
    let activeSessionId = "";
    const markedSessions = new Map();

    function setSessionBadge(sessionId, badge) {
        try {
            Sessions.SetOwner(sessionId, { badge });
            return true;
        } catch (error) {
            Toast.Error(PRODUCT, `Session badge: ${errorText(error)}`);
            return false;
        }
    }

    function syncCurrentSessionBadge() {
        let nextId = "";
        let stamp = "";
        try {
            const route = App.Route();
            if (route && route.kind === "session" && typeof route.sessionId === "string") {
                nextId = route.sessionId;
            }
            if (nextId === activeSessionId) return;
            stamp = formatBadgeTime(System.Now());
        } catch (error) {
            Toast.Error(PRODUCT, `Session badge: ${errorText(error)}`);
            return;
        }
        const previousId = activeSessionId;
        let ok = true;
        if (previousId) {
            const mark = markedSessions.get(previousId) || LEFT_SESSION_MARK;
            ok = setSessionBadge(previousId, `${mark} ${stamp}`) && ok;
        }
        if (nextId) {
            // Entering a marked session consumes its special mark and restores the active bulb.
            markedSessions.delete(nextId);
            ok = setSessionBadge(nextId, `${ACTIVE_SESSION_MARK} ${stamp}`) && ok;
        }
        // Keep the previous active id when an update fails so a later route change retries it.
        if (ok) activeSessionId = nextId;
    }

    // Edit → Mark Session: choose a special emoji for the routed session, or clear it.
    async function markCurrentSession() {
        let sessionId = "";
        try {
            const route = App.Route();
            if (route?.kind !== "session" || typeof route.sessionId !== "string" || !route.sessionId) {
                Toast.Error(PRODUCT, "Mark Session: no active session");
                return;
            }
            sessionId = route.sessionId;
            let dialog;
            try {
                dialog = ctx.GetService("Dialog");
            } catch (error) {
                throw new Error(`could not open the mark picker: ${errorText(error)}`);
            }
            const options = [
                ...SESSION_MARK_OPTIONS,
                { value: "", label: "Clear mark", description: "Remove the special emoji and use the normal badge" },
            ];
            const picked = await dialog.SelectAsync({
                title: "Mark Session",
                body: "Choose an emoji for the current session. It stays on the session when you leave and clears when you return.",
                options,
                value: markedSessions.get(sessionId) || SESSION_MARK_OPTIONS[0].value,
            });
            if (picked === null || picked === undefined) return;
            const stamp = formatBadgeTime(System.Now());
            if (picked === "") {
                markedSessions.delete(sessionId);
                setSessionBadge(sessionId, sessionId === activeSessionId ? `${ACTIVE_SESSION_MARK} ${stamp}` : `${LEFT_SESSION_MARK} ${stamp}`);
            } else {
                markedSessions.set(sessionId, picked);
                setSessionBadge(sessionId, `${picked} ${stamp}`);
            }
        } catch (error) {
            Toast.Error(PRODUCT, `Mark Session: ${errorText(error)}`);
        }
    }

    App.RouteChanged.Connect(syncCurrentSessionBadge);
    syncCurrentSessionBadge();

    // Read external utilities from OpenCode's plugin options. External utilities are Windows-only
    // here, so other platforms neither show them nor report config errors about them. On Windows,
    // an error in one entry skips only that entry; a clear toast tells the user what to fix.
    const utilityConfig =
        App.Platform === "windows" ? readUtilityConfig(App.PluginOptions()) : { entries: [], errors: [] };
    const utilities = utilityConfig.entries;
    if (utilityConfig.errors.length > 0) {
        Toast.Error(PRODUCT, `Utilities configuration: ${utilityConfig.errors[0]}`);
    }

    // ---------------------------------------------------------------------------------
    // Focus and single-execution claim
    // ---------------------------------------------------------------------------------
    // OpenCode reports focus changes through a watch signal whose first value is only a baseline:
    // it does not fire for the state a window already had when this plugin started. Therefore
    // focus starts as UNKNOWN, not as focused. Only a single-window instance may act while focus
    // is unknown; with several windows, a window must have received an explicit focus value.
    let focusKnown = false;
    let focused = false;
    ctx.FocusChanged.Connect((value) => {
        focusKnown = true;
        focused = Boolean(value);
    });
    // A plain in-memory flag shared by all windows. It stores the last click id that ran, so a
    // duplicate notification or a transient double-focus cannot run the same click twice.
    const claims = Store.Memory(CLAIM_KEY, { executed: "" });
    // Exact custom utility definitions the user has explicitly allowed on this computer.
    // Kept in OpenCode's local plugin store, not in server config: a definition changed by a
    // reload or merged from server options has a different fingerprint and asks again.
    const approvedUtilities = Store.Value("approvedUtilities", {});
    // Only the four exact built-in default definitions (original labels, aliases and arguments)
    // are pre-approved. Any configured entry (a literal executable, a custom label, or an alias
    // with extra arguments) must be explicitly confirmed once before it can reach Process.
    const defaultUtilityKeys = readUtilityConfig({}).entries.map(utilityKey);

    // ---------------------------------------------------------------------------------
    // Error reporting and process helpers
    // ---------------------------------------------------------------------------------
    // Run an OpenCode command safely. A missing command returns false; thrown errors are caught.
    // Both cases show a toast with enough detail to diagnose a changed command id.
    function runCommand(id, label) {
        try {
            const ok = Commands.Run(id);
            if (!ok) Toast.Error(PRODUCT, `${label}: command "${id}" is not available`);
        } catch (error) {
            Toast.Error(PRODUCT, `${label}: ${errorText(error)}`);
        }
    }

    // Run a short-lived helper program and report failures as one toast. The helper itself
    // launches the long-lived app and exits; it is never left waiting for that app.
    function runProgram(label, spec, timeoutSeconds) {
        const request = {
            program: spec.program,
            args: spec.args,
            timeout: timeoutSeconds,
            ...(spec.env ? { env: spec.env } : {}),
        };
        try {
            // "process" is an optional capability. Resolve it here, inside the same error boundary
            // as the launch, so a denied lookup becomes one toast and cannot break other actions.
            const Process = ctx.GetService("Process");
            Promise.resolve(Process.RunAsync(request)).then(
                (result) => {
                    if (result?.ok) return;
                    const raw = result?.error || result?.stderr || result?.stdout;
                    const firstLine = raw ? String(raw).trim().split(/\r?\n/)[0] : "";
                    const detail = firstLine || (result?.timedOut ? "helper timed out" : "helper failed");
                    Toast.Error(PRODUCT, `${label}: ${detail}`);
                },
                (error) => Toast.Error(PRODUCT, `${label}: ${errorText(error)}`),
            );
        } catch (error) {
            Toast.Error(PRODUCT, `${label}: ${errorText(error)}`);
        }
    }

    // Run a hidden PowerShell 7 helper. `env` carries values as environment variables, not source.
    function runPowerShell(label, script, env, timeoutSeconds = 15) {
        const spec = {
            program: "pwsh",
            args: ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script],
        };
        if (env) spec.env = env;
        runProgram(label, spec, timeoutSeconds);
    }

    // ---------------------------------------------------------------------------------
    // Folder and session checks
    // ---------------------------------------------------------------------------------
    // Return an absolute local folder path or throw a readable error. Paths containing a line
    // break or NUL cannot be valid local folder arguments, so they are rejected before launch.
    function checkedDirectory(raw, missingMessage) {
        const text = typeof raw === "string" ? raw.trim() : "";
        if (!text) throw new Error(missingMessage);
        if (/[\r\n\0]/.test(text)) throw new Error("the folder path contains a control character");
        // On Windows a leading slash is a drive-relative path, not an absolute one. Require a
        // drive letter or UNC share there; POSIX-style systems require a leading slash.
        const absolute =
            App.Platform === "windows"
                ? /^[A-Za-z]:[\\/]/.test(text) || /^\\\\[^\\]/.test(text)
                : text.startsWith("/");
        if (!absolute) throw new Error("the folder path is not absolute");
        return text;
    }

    // Ask OpenCode whether a server shares this computer's filesystem. Endpoint() returns null
    // when a server is not live; unknown means not local, so we never launch on a remote path.
    function isLocalServer(serverKey) {
        if (!serverKey) return false;
        try {
            const endpoint = Servers.Endpoint(serverKey);
            return Boolean(endpoint && endpoint.sameMachine === true);
        } catch {
            return false;
        }
    }

    // Resolve a session-row click by id across every connected server. OpenCode's row hook gives
    // only an id, so the same id on two servers is ambiguous and must not silently pick local.
    function findClickedSession(sessionId) {
        const id = typeof sessionId === "string" ? sessionId.trim() : "";
        if (!id) throw new Error("no session was selected");
        const matches = Sessions.List({ server: "*" }).filter((session) => session && session.id === id);
        if (matches.length === 0) throw new Error("this session is not available on a connected server");
        if (matches.length > 1) {
            throw new Error("this session id exists on more than one server; open it from its server to choose it");
        }
        return matches[0];
    }

    // The folder of a clicked session row (its workspace folder, not the project's canonical root).
    function clickedSessionFolder(sessionId) {
        const session = findClickedSession(sessionId);
        if (!isLocalServer(session.serverId)) throw new Error("the session is on a server that does not share this computer's folders");
        return checkedDirectory(session.directory, "this session has no workspace folder");
    }

    // Resolve the current project's folder for Go-menu actions. A session belongs to a project by
    // projectId; GET /api/project gives that project's canonical folder. Home and draft routes
    // already carry their current folder. Remote projects are rejected before any local action.
    async function resolveProjectDirectory() {
        const route = App.Route() || {};
        if (!isLocalServer(route.server)) throw new Error("the current project is not on this computer");
        if (route.kind === "session") {
            const session = Sessions.Get(route.sessionId, route.server);
            if (!session) throw new Error("the current session is not available");
            if (!session.projectId) throw new Error("the current session does not belong to a project folder");
            const response = await Server.RequestAsync("GET", "/api/project", undefined, { server: route.server });
            if (!response?.ok) {
                const detail = response?.error || response?.text;
                throw new Error(`could not read the project list${detail ? `: ${String(detail).split(/\r?\n/)[0]}` : ""}`);
            }
            const projects = Array.isArray(response.json) ? response.json : [];
            const project = projects.find((item) => item && item.id === session.projectId);
            if (!project) throw new Error("the current project folder could not be found");
            return checkedDirectory(project.canonical, "the current project has no folder");
        }
        return checkedDirectory(route.directory, "there is no current project folder on this page");
    }

    // Start an asynchronous folder lookup and run `callback` only if it succeeds. Every success
    // and failure path is caught so a failed lookup never escapes the menu handler.
    function withDirectory(label, lookup, callback) {
        try {
            Promise.resolve(lookup).then(
                (directory) => {
                    try {
                        callback(directory);
                    } catch (error) {
                        Toast.Error(PRODUCT, `${label}: ${errorText(error)}`);
                    }
                },
                (error) => Toast.Error(PRODUCT, `${label}: ${errorText(error)}`),
            );
        } catch (error) {
            Toast.Error(PRODUCT, `${label}: ${errorText(error)}`);
        }
    }

    // ---------------------------------------------------------------------------------
    // External utilities (configured in OpenCode's plugin options)
    // ---------------------------------------------------------------------------------
    // Launch one configured utility on a local folder. Aliases and literal executables are
    // resolved by the fixed PowerShell helper; arguments have already been expanded in JS.
    // Options come from the window's active server config merged with local options, so a
    // remote server could describe an executable. Refuse to run any utility unless the active
    // server is on this computer and shares its filesystem (sameMachine).
    function runUtility(entry, directory) {
        if (!entry) throw new Error("this utility is no longer configured; reload the plugin");
        if (App.Platform !== "windows") throw new Error("external utilities are currently supported on Windows only");
        let activeServer = null;
        try {
            activeServer = Servers.Current();
        } catch {
            activeServer = null;
        }
        if (!isLocalServer(activeServer)) {
            throw new Error("external utilities require the active OpenCode server to run on this computer");
        }

        const key = utilityKey(entry);
        const start = () => {
            // Re-check after any asynchronous approval dialog: the active server may have changed
            // to a remote one while the dialog was open. Rechecking here fails closed at launch.
            let currentServer = null;
            try {
                currentServer = Servers.Current();
            } catch {
                currentServer = null;
            }
            if (!isLocalServer(currentServer)) {
                Toast.Error(PRODUCT, `${entry.label}: external utilities require the active OpenCode server to run on this computer`);
                return;
            }
            const env = {
                OPENCODE_A_LA_CARTE_DIR: directory,
                OPENCODE_A_LA_CARTE_PRESET: entry.preset,
                OPENCODE_A_LA_CARTE_COMMAND: entry.command,
                OPENCODE_A_LA_CARTE_ARGS: JSON.stringify(utilityArguments(entry, directory)),
            };
            runPowerShell(entry.label, UTILITY_LAUNCH_SCRIPT, env);
        };

        // Exact built-in defaults are pre-approved. Every configured definition — a literal
        // executable, a renamed preset, or a preset with extra arguments — must be allowed once.
        if (defaultUtilityKeys.includes(key)) {
            start();
            return;
        }
        try {
            const approved = approvedUtilities.Get() || {};
            if (approved[key] === true) {
                start();
                return;
            }
        } catch {
            // A missing/unavailable local store simply means the definition is not yet approved.
        }
        let dialog;
        try {
            dialog = ctx.GetService("Dialog");
        } catch (error) {
            throw new Error(`could not ask for launch approval: ${errorText(error)}`);
        }
        // Show what will actually run. A built-in alias has no literal command string, so name
        // both the alias and its known application instead of printing a blank Command line.
        const presetNames = {
            vscode: "Microsoft Visual Studio Code",
            idea: "IntelliJ IDEA",
            rebased: "Rebased",
            wt: "Windows Terminal",
        };
        const target = entry.preset
            ? `Built-in alias "${entry.preset}" (${presetNames[entry.preset] || entry.preset})`
            : entry.command;
        const preview = `${entry.label}\nApplication: ${target}\nArguments: ${JSON.stringify(entry.args)}`;
        try {
            Promise.resolve(
                dialog.ConfirmAsync({
                    title: "Allow external utility?",
                    body: `${preview}\n\nOpenCode will start this executable on a folder you choose. Allow only a command you configured yourself.`,
                    confirmLabel: "Allow",
                    cancelLabel: "Cancel",
                }),
            ).then(
                (allowed) => {
                    if (!allowed) {
                        Toast.Info(PRODUCT, `${entry.label}: the utility was not allowed`);
                        return;
                    }
                    try {
                        const current = approvedUtilities.Get() || {};
                        const next = {};
                        for (const saved of Object.keys(current)) next[saved] = current[saved];
                        next[key] = true;
                        approvedUtilities.Set(next);
                    } catch {
                        // Approval still applies to this click if the local store cannot be written.
                    }
                    start();
                },
                (error) => Toast.Error(PRODUCT, `${entry.label}: ${errorText(error)}`),
            );
        } catch (error) {
            Toast.Error(PRODUCT, `${entry.label}: ${errorText(error)}`);
        }
    }

    // Go-menu utility: find the exact definition carried by the click. A reload that changed
    // the options invalidates old menu clicks instead of launching whatever now occupies the slot.
    function openProjectUtility(key) {
        const entry = utilities.find((item) => utilityKey(item) === key);
        if (!entry) {
            Toast.Error(PRODUCT, "This utility is no longer configured; reload the plugin");
            return;
        }
        withDirectory(entry.label, resolveProjectDirectory(), (directory) => runUtility(entry, directory));
    }

    // Session-row utility: the clicked session's workspace folder.
    function openSessionUtility(entry, sessionId) {
        try {
            runUtility(entry, clickedSessionFolder(sessionId));
        } catch (error) {
            Toast.Error(PRODUCT, `${entry.label}: ${errorText(error)}`);
        }
    }

    // Copy or reveal project folder actions, using the same authoritative lookup as Go utilities.
    function copyProjectPath() {
        withDirectory("Copy Project Path", resolveProjectDirectory(), (directory) => {
            System.CopyText(directory);
        });
    }

    function revealProjectFolder() {
        withDirectory("Reveal Project Folder", resolveProjectDirectory(), (directory) => {
            System.Reveal(directory);
        });
    }

    // Copy the clicked row's session id. The id itself is enough; no server lookup is needed.
    function copySessionId(sessionId) {
        try {
            const id = typeof sessionId === "string" ? sessionId.trim() : "";
            if (!id) throw new Error("no session was selected");
            System.CopyText(id);
        } catch (error) {
            Toast.Error(PRODUCT, `Copy Session ID: ${errorText(error)}`);
        }
    }

    // Copy a timeline message id from OpenCode's session.message menu.
    function copyMessageId(messageId, context) {
        try {
            const direct = typeof messageId === "string" ? messageId.trim() : "";
            const contextual = context && typeof context.messageId === "string" ? context.messageId.trim() : "";
            const id = direct || contextual;
            if (!id) throw new Error("no message was selected");
            System.CopyText(id);
        } catch (error) {
            Toast.Error(PRODUCT, `Copy Message ID: ${errorText(error)}`);
        }
    }

    // Reveal the clicked session's workspace folder in the system file manager.
    function revealSessionFolder(sessionId) {
        try {
            System.Reveal(clickedSessionFolder(sessionId));
        } catch (error) {
            Toast.Error(PRODUCT, `Reveal Session Folder: ${errorText(error)}`);
        }
    }

    // Help-menu log actions. App.LogsDir() returns OpenCode's current logs folder or null.
    function logsDirectory() {
        const directory = App.LogsDir();
        if (typeof directory !== "string" || !directory.trim()) {
            throw new Error("OpenCode log folder is not available");
        }
        return directory.trim();
    }

    function copyLogsPath() {
        try {
            System.CopyText(logsDirectory());
        } catch (error) {
            Toast.Error(PRODUCT, `Copy Logs Path: ${errorText(error)}`);
        }
    }

    function revealLogsFolder() {
        try {
            System.Reveal(logsDirectory());
        } catch (error) {
            Toast.Error(PRODUCT, `Reveal OpenCode Logs: ${errorText(error)}`);
        }
    }

    // ---------------------------------------------------------------------------------
    // Browser, Knobs and built-in commands
    // ---------------------------------------------------------------------------------
    // Open the browser page in the routed session's browser panel. The public BrowserContract is
    // the third-party path and works even when the legacy Browser.OpenAsync call is suppressed
    // for an attached session. Its URL policy accepts http(s), not about:blank, so the plugin
    // opens BROWSER_URL through it. If the contract is pending, fall back to Browser.OpenAsync;
    // no operating-system keys are synthesized when both paths are unavailable.
    function openBrowser() {
        const session = Sessions.Routed();
        if (!session) {
            Toast.Error(PRODUCT, "Browser: no active session");
            return;
        }
        try {
            const browserContract = Contracts.Use("browser");
            const browser = browserContract && typeof browserContract.Get === "function" ? browserContract.Get() : null;
            if (browser && typeof browser.open === "function") {
                browser.open(session.id, BROWSER_URL);
                return;
            }
            const Browser = ctx.GetService("Browser");
            if (!Browser.Available()) {
                Toast.Error(PRODUCT, "Browser: not available in this window");
                return;
            }
            Browser.OpenAsync({ url: BROWSER_URL, sessionId: session.id }).then(
                (tab) => {
                    if (tab) return;
                    Toast.Info(PRODUCT, "Browser: use + → Browser in the side panel");
                },
                (error) => Toast.Error(PRODUCT, `Browser: ${errorText(error)}`),
            );
        } catch (error) {
            Toast.Error(PRODUCT, `Browser: ${errorText(error)}`);
        }
    }

    // Open the native Experimental Tuning Panel (Knobs) when OpenCode allowlists dev.knobs.
    // On 2.6.6 that command is denied to ordinary plugins, so instead put an English prompt in
    // the active composer for the agent to explain the experimental options; no keys are sent.
    function openTuningPanel() {
        try {
            if (Commands.Run("dev.knobs")) return;
        } catch {
            // Not allowlisted on 2.6.x; use the composer prompt below.
        }
        try {
            if (!Composer.Active()) return;
            const current = Composer.Text();
            const existing = typeof current === "string" ? current : "";
            const next = existing.trim() === "" ? EXPERIMENTAL_OPTIONS_PROMPT : `${existing}\n\n${EXPERIMENTAL_OPTIONS_PROMPT}`;
            Composer.SetText(next);
            Composer.Focus();
        } catch (error) {
            Toast.Error(PRODUCT, `Experimental Tuning Panel: ${errorText(error)}`);
        }
    }

    // Session-specific built-in commands (Open File and Review Changes). Explain a missing
    // session rather than running a command that would silently do nothing.
    function runSessionCommand(id, label) {
        if (!Sessions.Routed()) {
            Toast.Error(PRODUCT, `${label}: no active session`);
            return;
        }
        runCommand(id, label);
    }

    // ---------------------------------------------------------------------------------
    // Contributions and action dispatch
    // ---------------------------------------------------------------------------------
    // Temporary UI demo in the left sidebar footer. Remove this block and the `ui` require
    // when the experiment is over.
    let uiDemoClicks = 0;
    const uiDemoChanged = ctx.CreateSignal();
    const UI_DEMO_COLORS = ["status-info", "status-success", "status-warning", "status-danger"];
    ctx.AddSlot({
        id: "ui-demo",
        at: "sidebar.footer",
        order: 0,
        render: (view) => {
            const phase = uiDemoClicks % UI_DEMO_COLORS.length;
            const color = UI_DEMO_COLORS[phase];
            const shapes = [
                { kind: "rect", rect: [1, 1, 258, 94], radius: 14, fill: "surface-2", stroke: "border-weak", strokeWidth: 1 },
            ];
            for (let i = 0; i < 3; i += 1) {
                shapes.push({
                    kind: "circle",
                    center: [64, 48],
                    radius: 16 + i * 10,
                    stroke: i === phase ? color : "border-weak",
                    strokeWidth: i === phase ? 3 : 1.5,
                });
            }
            const angle = phase * (Math.PI / 2) + uiDemoClicks * 0.35;
            for (let i = 0; i < 3; i += 1) {
                const a = angle + i * 2.1;
                shapes.push({
                    kind: "circle",
                    center: [64 + Math.cos(a) * 26, 48 + Math.sin(a) * 26],
                    radius: 4,
                    fill: UI_DEMO_COLORS[(phase + i) % UI_DEMO_COLORS.length],
                });
            }
            shapes.push({ kind: "path", d: "M 136 48 L 156 36 L 176 58 L 198 30 L 226 52", stroke: color, strokeWidth: 2.5, cap: "round", join: "round" });
            for (let i = 0; i < 8; i += 1) {
                const h = 8 + ((uiDemoClicks + i * 3) % 5) * 5;
                shapes.push({ kind: "rect", rect: [140 + i * 11, 84 - h, 6, h], radius: 2, fill: i === phase ? "accent" : "surface-3" });
            }
            return view.Memo("ui-demo-card", uiDemoChanged.Version(), () =>
                ui.col(
                    { key: "ui-demo-card", w: "full", pad: 12, gap: 8, radius: 12, fill: "surface-1", border: "border-weak", borderWidth: 1 },
                    [
                        ui.row({ w: "full", gap: 8, align: "center" }, [
                            ui.icon("globe", { size: 16, color }),
                            ui.text("Plugin UI Lab", { size: 13, weight: "semibold", color: "text-strong", grow: 1 }),
                            ui.badge({ text: `#${uiDemoClicks}`, variant: "accent" }),
                        ]),
                        ui.canvas({
                            key: "ui-demo-canvas",
                            w: "full",
                            h: 96,
                            viewBox: [260, 96],
                            shapes,
                            onPointerDown: view.Handler(() => {
                                uiDemoClicks += 1;
                                uiDemoChanged.Fire();
                            }),
                        }),
                        ui.progressBar({ value: (uiDemoClicks % 5) * 25, max: 100, height: 6, tone: "accent" }),
                        ui.row({ w: "full", gap: 6, align: "center" }, [
                            ui.button({
                                key: "ui-demo-pulse",
                                text: "Pulse",
                                variant: "primary",
                                size: "small",
                                onPress: view.Handler(() => {
                                    uiDemoClicks += 1;
                                    uiDemoChanged.Fire();
                                }),
                            }),
                            ui.button({
                                key: "ui-demo-prompt",
                                text: "Explain options",
                                variant: "outline",
                                size: "small",
                                onPress: view.Handler(() => openTuningPanel()),
                            }),
                            ui.spacer(),
                            ui.text("temporary", { size: 11, color: "text-weaker" }),
                        ]),
                    ],
                ),
            );
        },
    });

    // Temporary UI markers in every other shell slot, so the possible placements can be seen.
    function uiLabChip(id, label, color) {
        return ui.row(
            { key: `ui-demo-${id}`, pad: 6, gap: 6, align: "center", radius: 8, fill: "surface-2", border: "border-weak", borderWidth: 1 },
            [ui.icon("globe", { size: 14, color }), ui.text(label, { size: 11, color: "text-weak", noWrap: true }), ui.badge({ text: "UI", variant: "accent" })],
        );
    }
    function addUiDemoSlot(id, at, build) {
        ctx.AddSlot({
            id: `ui-demo-${id}`,
            at,
            order: 0,
            render: (view) => view.Memo(`ui-demo-${id}`, uiDemoChanged.Version(), () => build(view)),
        });
    }
    addUiDemoSlot("titlebar", "titlebar.end", () => ui.badge({ key: "ui-demo-titlebar", text: `UI Lab #${uiDemoClicks}`, icon: "globe", variant: "accent" }));
    addUiDemoSlot("sidebar-header", "sidebar.header", () =>
        ui.button({
            key: "ui-demo-sidebar-header",
            text: "UI",
            help: "Temporary UI Lab demo",
            variant: "outline",
            size: "small",
            onPress: () => {
                uiDemoClicks += 1;
                uiDemoChanged.Fire();
            },
        }),
    );
    addUiDemoSlot("sidebar-section", "sidebar.section", () =>
        ui.col({ key: "ui-demo-sidebar-section", w: "full", pad: 8, gap: 6, radius: 10, fill: "surface-2", border: "border-weak", borderWidth: 1 }, [
            ui.row({ w: "full", gap: 6, align: "center" }, [
                ui.icon("globe", { size: 14, color: "status-info" }),
                ui.text("UI Lab · sidebar.section", { size: 11, color: "text-weak", grow: 1 }),
                ui.badge({ text: `#${uiDemoClicks}`, variant: "accent" }),
            ]),
            ui.progressBar({ value: (uiDemoClicks % 4) * 25, max: 100, height: 4, tone: "success" }),
        ]),
    );
    addUiDemoSlot("window-top", "window.top", () =>
        ui.row({ key: "ui-demo-window-top", w: "full", h: 26, px: 10, gap: 8, align: "center", fill: "surface-2" }, [
            ui.icon("globe", { size: 14, color: "status-info" }),
            ui.text("UI Lab · window.top", { size: 11, color: "text-weak" }),
            ui.spacer(),
            ui.badge({ text: `#${uiDemoClicks}`, variant: "accent" }),
        ]),
    );
    addUiDemoSlot("window-bottom", "window.bottom", () =>
        ui.row({ key: "ui-demo-window-bottom", w: "full", h: 26, px: 10, gap: 8, align: "center", fill: "surface-2" }, [
            ui.icon("globe", { size: 14, color: "status-warning" }),
            ui.text("UI Lab · window.bottom", { size: 11, color: "text-weak" }),
            ui.spacer(),
            ui.badge({ text: `#${uiDemoClicks}`, variant: "accent" }),
        ]),
    );
    addUiDemoSlot("window-right", "window.right", () =>
        ui.col({ key: "ui-demo-window-right", w: 40, h: "full", pad: 6, gap: 6, align: "center", justify: "center", fill: "surface-2" }, [
            ui.icon("globe", { size: 16, color: "status-info" }),
            ui.badge({ text: "UI", variant: "accent" }),
            ui.text("Lab", { size: 10, color: "text-weaker" }),
        ]),
    );
    addUiDemoSlot("window-overlay", "window.overlay", () =>
        ui.row({ key: "ui-demo-window-overlay", pin: { left: 12, bottom: 12 }, pad: 6, gap: 6, align: "center", radius: 8, fill: "surface-2", border: "border-weak", borderWidth: 1 }, [
            ui.icon("globe", { size: 14, color: "status-warning" }),
            ui.text("UI Lab · window.overlay", { size: 11, color: "text-weak" }),
        ]),
    );
    addUiDemoSlot("home", "home.main", () => uiLabChip("home", "UI Lab · home.main", "status-success"));
    addUiDemoSlot("new-session", "new-session.composer.after", () => uiLabChip("new-session", "UI Lab · new-session.composer.after", "status-info"));
    addUiDemoSlot("session-header", "session.header", () => uiLabChip("session-header", "UI Lab · session.header", "status-warning"));
    addUiDemoSlot("location-menu", "session.location.menu", () => uiLabChip("location-menu", "UI Lab · session.location.menu", "status-info"));
    addUiDemoSlot("panel-end", "session.panel.end", () => uiLabChip("panel-end", "UI Lab · session.panel.end", "status-success"));
    addUiDemoSlot("panel-new", "session.panel.new", () => uiLabChip("panel-new", "UI Lab · session.panel.new", "status-info"));
    addUiDemoSlot("panel-new-list", "session.panel.new.list", () => uiLabChip("panel-new-list", "UI Lab · session.panel.new.list", "status-success"));
    addUiDemoSlot("message-footer", "session.message.footer", () => uiLabChip("message-footer", "UI Lab · session.message.footer", "status-warning"));
    addUiDemoSlot("message-menu", "session.message.menu", () => uiLabChip("message-menu", "UI Lab · session.message.menu", "status-info"));
    addUiDemoSlot("composer-before", "composer.before", () => uiLabChip("composer-before", "UI Lab · composer.before", "status-success"));
    addUiDemoSlot("composer-toolbar", "composer.toolbar", () => ui.badge({ key: "ui-demo-composer-toolbar", text: `UI Lab #${uiDemoClicks}`, icon: "globe", variant: "accent" }));

    // Also expose Copy Project Path and Mark Session in OpenCode's command palette.
    ctx.AddCommand({
        id: "copy-project-path",
        title: "Copy Project Path",
        description: "Copy the current project folder to the clipboard",
        keywords: "copy project folder path clipboard go",
        group: "Go",
        order: 700,
        run: () => copyProjectPath(),
    });
    ctx.AddCommand({
        id: "mark-session",
        title: "Mark Session",
        description: "Choose an emoji mark for the current session",
        keywords: "mark session emoji bookmark tag label",
        group: "Session",
        order: 710,
        run: () => markCurrentSession(),
    });

    // Right-click menu entries for session rows. OpenCode calls `run` with the clicked session
    // id. The id-wide utilities are configured once and shared with the Go menu.
    ctx.AddMenuItem({
        id: "copy-session-id",
        menu: "session.row",
        title: "Copy Session ID",
        run: (sessionId) => copySessionId(sessionId),
    });
    ctx.AddMenuItem({
        id: "reveal-session-folder",
        menu: "session.row",
        title: "Reveal Session Folder",
        run: (sessionId) => revealSessionFolder(sessionId),
    });
    ctx.AddMenuItem({
        id: "copy-message-id",
        menu: "session.message",
        title: "Copy Message ID",
        run: (messageId, context) => copyMessageId(messageId, context),
    });
    for (let index = 0; index < utilities.length; index += 1) {
        const entry = utilities[index];
        ctx.AddMenuItem({
            id: `utility-${index}`,
            menu: "session.row",
            title: entry.label,
            run: (sessionId) => openSessionUtility(entry, sessionId),
        });
    }

    // Translate one verified, newer menu message into the matching OpenCode call.
    function dispatch(value) {
        const action = value.action;
        switch (action) {
            case "settings":
                Layout.OpenSettings();
                break;
            case "extensions":
                Layout.OpenSettings("extensions");
                break;
            case "find-session":
                runCommand("find", "Find in Session");
                break;
            case "search-sessions":
                runCommand("sessions", "Search Sessions");
                break;
            case "experimental-settings":
                Layout.OpenSettings("experimental");
                break;
            case "browser":
                openBrowser();
                break;
            case "mark-session":
                markCurrentSession();
                break;
            case "command-palette":
                runCommand("commands", "Command Palette");
                break;
            case "automations":
                runCommand("automations.open", "Automations");
                break;
            case "experimental-knobs":
                openTuningPanel();
                break;
            case "open-file":
                runSessionCommand("file.browse", "Open File");
                break;
            case "review-changes":
                runSessionCommand("review.open", "Review Changes");
                break;
            case "home":
                runCommand("home", "Home");
                break;
            case "quick-open":
                runCommand("quick.open", "Quick Open");
                break;
            case "copy-project-path":
                copyProjectPath();
                break;
            case "reveal-project-folder":
                revealProjectFolder();
                break;
            case "copy-logs-path":
                copyLogsPath();
                break;
            case "reveal-logs-folder":
                revealLogsFolder();
                break;
            case "utility":
                openProjectUtility(typeof value.utilityKey === "string" ? value.utilityKey : "");
                break;
            default:
                break;
        }
    }

    // Sequence fields of the last contract value this window has seen. `epoch` identifies one
    // app-half lifetime; `seq` grows within it. A provider reload starts a new epoch at seq 0.
    let lastEpoch = "";
    let lastSeq = 0;
    const initial = menu.Get();
    if (initial && typeof initial.epoch === "string") {
        lastEpoch = initial.epoch;
        lastSeq = typeof initial.seq === "number" ? initial.seq : 0;
    }

    // Pending value and a flag saying one deferred check is already scheduled for this window.
    let pending = null;
    let scheduled = false;

    // Decide after the host has finished delivering the current event batch. OpenCode delivers
    // contract and focus notifications from the same poll; task.defer runs after both, so the
    // `focused` flag checked here reflects the window that actually has focus. A duplicate
    // notification or a moment with two focused windows still runs the click at most once.
    function runPending() {
        scheduled = false;
        const value = pending;
        pending = null;
        if (!value || menu.State() !== "active") return;
        // With several windows, an unknown initial focus is never treated as focused: the host
        // only reports changes, so a background half that started blurred has not yet said false.
        if (focusKnown && !focused) return;
        if (!focusKnown && App.HostWindowCount() > 1) return;
        const latest = menu.Get();
        if (!latest || latest.epoch !== value.epoch || latest.seq < value.seq) return;
        const claimId = `${value.epoch}:${value.seq}`;
        try {
            const state = claims.Get() || { executed: "" };
            if (state.executed === claimId) return;
            claims.Set({ executed: claimId });
        } catch {
            return;
        }
        dispatch(value);
    }

    // Called whenever the shared contract changes. Ignore inactive values, malformed values,
    // repeats and old epochs; remember the newest click and schedule one deferred check.
    function handle() {
        if (menu.State() !== "active") return;
        const value = menu.Get();
        if (!value || typeof value.epoch !== "string") return;
        if (!Number.isInteger(value.seq) || value.seq < 0) return;
        if (value.epoch !== lastEpoch) {
            lastEpoch = value.epoch;
            lastSeq = 0;
        }
        if (value.seq <= lastSeq) return;
        lastSeq = value.seq;
        pending = value;
        if (scheduled) return;
        scheduled = true;
        task.defer(runPending);
    }

    // `Changed.Connect` fires without a payload; handle() reads the newest value through Get().
    menu.Changed.Connect(handle);
});
