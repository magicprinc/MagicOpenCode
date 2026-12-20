// Adds the Settings entry back to the main sidebar navigation, right under
// "Automations", matching the built-in action rows. It toggles Settings through the
// app's own `settings` command (the same command bound to Ctrl+,).
const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

module.exports = plugin.defineWindow((ctx) => {
    const Layout = ctx.GetService("Layout");

    ctx.AddSlot({
        id: "settings",
        at: "sidebar.section",
        render: (view) =>
            view.Memo("sidebar-settings", "static", () =>
                ui.row(
                    {
                        key: "sidebar-settings",
                        role: "button",
                        label: "Settings",
                        w: "full",
                        h: 28,
                        px: 8,
                        gap: 8,
                        align: "center",
                        radius: 6,
                        hover: "surface-hover",
                        press: "surface-press",
                        hoverTransition: "instant",
                        onPress: () => {
                            Layout.OpenSettings();
                        },
                    },
                    [
                        ui.icon("settings-gear", { size: 16, color: "icon-weak" }),
                        ui.text("Settings", {
                            size: 13,
                            weight: "regular",
                            lineHeight: 16,
                            color: "text-weak",
                            noWrap: true,
                        }),
                    ],
                ),
            ),
    });
});
