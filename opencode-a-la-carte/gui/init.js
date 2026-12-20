// Window half: executes the action chosen in the application menu bar in the focused window.
const plugin = require("@opencode/plugin");

const CONTRACT_ID = "opencode-a-la-carte";
const PRODUCT = "opencode-a-la-carte";
const TUNING_SHORTCUT = "Ctrl+Alt+Shift+K";

module.exports = plugin.defineWindow((ctx) => {
    const Layout = ctx.GetService("Layout");
    const Commands = ctx.GetService("Commands");
    const Contracts = ctx.GetService("Contracts");
    const Toast = ctx.GetService("Toast");
    const App = ctx.GetService("App");
    const Process = ctx.GetService("Process");
    const menu = Contracts.Use(CONTRACT_ID);

    let focused = true;
    ctx.FocusChanged.Connect((value) => {
        focused = Boolean(value);
    });

    let last = 0;

    function runCommand(id, label) {
        try {
            const ok = Commands.Run(id);
            if (!ok) {
                Toast.Error(PRODUCT, `${label}: command "${id}" is not available`);
            }
        } catch (error) {
            const text = error instanceof Error ? error.message : String(error);
            Toast.Error(PRODUCT, `${label}: ${text}`);
        }
    }

    // The built-in tuning panel (Speed, Tables, Tiles, Media, Jump to latest, etc.) is bound to
    // Ctrl+Alt+Shift+K on Windows / Cmd+Alt+Shift+K on macOS, but is not exposed to unprivileged
    // plugin Commands.Run. Trigger its global shortcut in the focused window instead.
    function openTuningPanel() {
        try {
            if (Commands.Run("dev.knobs")) {
                return;
            }
        } catch {
            // Not an allowlisted plugin command on 2.6.x; fall back to the global shortcut.
        }
        const platform = App.Platform;
        try {
            if (platform === "windows") {
                Process.Spawn({
                    program: "pwsh",
                    args: [
                        "-NoProfile",
                        "-NonInteractive",
                        "-WindowStyle",
                        "Hidden",
                        "-Command",
                        "Start-Sleep -Milliseconds 180; Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('^%+k')",
                    ],
                    timeout: 5,
                });
                return;
            }
            if (platform === "macos") {
                Process.Spawn({
                    program: "osascript",
                    args: [
                        "-e",
                        "delay 0.18",
                        "-e",
                        'tell application "System Events" to keystroke "k" using {command down, option down, shift down}',
                    ],
                    timeout: 5,
                });
                return;
            }
        } catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            Toast.Error(PRODUCT, `Tuning panel shortcut fallback failed: ${detail}`);
            return;
        }
        Toast.Info("Experimental Tuning Panel", `Press ${TUNING_SHORTCUT} to open the tuning panel.`);
    }

    function handle() {
        if (menu.State() !== "active" || !focused) {
            return;
        }
        const value = menu.Get();
        if (!value || typeof value.seq !== "number" || value.seq <= last) {
            return;
        }
        last = value.seq;
        switch (value.action) {
            case "settings":
                Layout.OpenSettings();
                break;
            case "find-session":
                runCommand("find", "Find in Session");
                break;
            case "command-palette":
                runCommand("commands", "Command Palette");
                break;
            case "search-sessions":
                runCommand("sessions", "Search Sessions");
                break;
            case "automations":
                runCommand("automations.open", "Automations");
                break;
            case "experimental-settings":
                Layout.OpenSettings("experimental");
                break;
            case "experimental-knobs":
                openTuningPanel();
                break;
            case "home":
                runCommand("home", "Home");
                break;
            case "quick-open":
                runCommand("quick.open", "Quick Open");
                break;
        }
    }

    const initial = menu.Get();
    if (initial && typeof initial.seq === "number") {
        last = initial.seq;
    }
    menu.Changed.Connect(handle);
});
