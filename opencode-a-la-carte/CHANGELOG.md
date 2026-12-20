# Changelog

## 1.0.0 — 2026-12-21

- Initial public project under `MagicOpenCode/opencode-a-la-carte` (formerly local plugin `menu-extras`).
- Adds nine menu-bar actions to OpenCode Desktop 2.6.x: Settings, Find in Session, Command Palette, Search Sessions, Automations, Experimental Settings, Experimental Tuning Panel, Home and Quick Open.
- App half contributes native menu items and shares state through the `opencode-a-la-carte` contract; window half dispatches only in the focused, active window with sequence deduplication and error toasts.
- Tuning-panel fallback supports Windows (`pwsh` + SendKeys), macOS (`osascript`), and a shortcut toast on other platforms; spawn failures are reported as toasts.
- Added deterministic build ZIP, project/plugin tests, manifest/package/README install checks, MIT license and publishing checklist.
