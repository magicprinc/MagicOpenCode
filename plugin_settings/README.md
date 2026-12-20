# Sidebar Settings

A small, dependency-free GUI plugin for **OpenCode Desktop (Rune)** that puts a **Settings** row back at the top of the left sidebar tree, right under **Automations**.

The row uses the same `Layout.OpenSettings()` command as `Ctrl+,`, so it opens Settings directly from any conversation without leaving the current page.

> Tested on OpenCode Desktop **2.6.4–2.6.6** (Rune, Windows x64); the installed plugin files match this repository's `src/`. It uses the public GUI plugin API (`plugin.defineWindow`, the `sidebar.section` slot and the `Layout` service); if a future OpenCode release changes that API, the plugin may need a small update.

## Project layout

```text
plugin_settings/
├── src/
│   ├── plugin.toml          # plugin manifest: id, version, contract, entry
│   └── init.js              # plugin source (CommonJS "Psychoscript")
├── config/
│   └── opencode.example.json # example: how to register the local plugin folder
├── tests/
│   ├── plugin.test.mjs      # UI contract tests with mocked OpenCode APIs
│   └── project.test.mjs     # manifest/config/checker tests
├── scripts/
│   ├── check.mjs            # checker: manifest, example config and JS syntax
│   ├── build.mjs            # clean → check → lint → test → package
│   └── zip.mjs              # dependency-free deterministic ZIP writer
├── plugin.schema.json       # OpenCode plugin manifest schema for TOML editors
├── package.json             # npm scripts (no dependencies)
├── eslint.config.mjs        # ESLint config using the global ESLint CLI
└── README.md
```

## Install

The plugin consists of just two files: `plugin.toml` and `init.js` from [`src/`](src/). It does not modify OpenCode binaries and requires no npm install.

1. Download this repository (GitHub **Code → Download ZIP**, or `git clone https://github.com/magicprinc/MagicOpenCode.git`) and open the `MagicOpenCode/plugin_settings/src` folder.
2. Create a plugin folder in the OpenCode config directory:

   - **Windows:** `%USERPROFILE%\.config\opencode\plugins\sidebar-settings\`
   - **macOS/Linux:** `~/.config/opencode/plugins/sidebar-settings/`

3. Copy `plugin.toml` and `init.js` into that folder.
4. Register the folder in your `opencode.json` (or `opencode.jsonc`). Keep all your existing plugins; only add one entry:

   ```json
   {
     "plugins": [
       "./plugins/sidebar-settings"
     ]
   }
   ```

   See [`config/opencode.example.json`](config/opencode.example.json) for a complete example. If you already have a `plugins` array, merge just the new string into it.
5. Restart or reload OpenCode Desktop and approve the local plugin if the app asks you to trust it. A **Settings** row with a gear icon appears at the top of the left sidebar. Clicking it opens Settings.

No npm publish, network install or separate runtime dependency is needed.

## Replace or update the plugin

1. Keep a copy of your current `plugins/sidebar-settings/` folder if you want a quick rollback.
2. Copy the updated `src/plugin.toml` and `src/init.js` over the two files in `plugins/sidebar-settings/`.
3. Reload or restart OpenCode Desktop. The entry in `opencode.json` stays the same.

Alternatively run `npm run build` and copy `dist/sidebar-settings/` (or extract `dist/sidebar-settings.zip`) over the plugin folder.

## Uninstall

Remove `"./plugins/sidebar-settings"` from the `plugins` array in `opencode.json`, then delete the `plugins/sidebar-settings/` folder. Reload or restart OpenCode Desktop.

## How it works

- `plugin.defineWindow` registers the window-side half of the plugin.
- `ctx.GetService("Layout")` gets the built-in layout service.
- `ctx.AddSlot({ id: "settings", at: "sidebar.section", render })` adds a row to the sidebar navigation.
- `view.Memo("sidebar-settings", "static", ...)` builds the row once and reuses it across frames.
- The `ui.row` uses the same visual tokens as built-in action rows (`surface-hover`, `surface-press`, weak icon/text colors).
- `onPress` calls `Layout.OpenSettings()` — the same command bound to `Ctrl+,`.

## Development and verification

Requirements: Node.js 20+ (verified on Node.js 26), and the global `eslint` and `biome` CLIs for the lint step. There are no npm dependencies or local `node_modules`.

```sh
npm test          # unit tests (node:test), no OpenCode process required
npm run lint      # ESLint + Biome
npm run check     # manifest/config/syntax checker
npm run build     # clean → check → lint → test → dist/
npm run clean     # remove dist/
```

`npm run build` produces:

```text
dist/
├── sidebar-settings/
│   ├── plugin.toml
│   └── init.js
└── sidebar-settings.zip
```

`dist/` is generated and ignored by the repository; do not commit it. The build is deterministic (fixed ZIP timestamps and ordering), uses only Node.js standard-library modules, and never touches the OpenCode installation or user configuration.

### Tests

`tests/plugin.test.mjs` loads the real `src/init.js` with mocked `@opencode/plugin` and `@opencode/ui` modules and verifies:

- one `sidebar.section` slot is registered and `Layout` is requested;
- the memoized row has the expected built-in-style props, gear icon and label;
- pressing the row calls `Layout.OpenSettings()` and does nothing else;
- repeated renders reuse the static memo key and produce fresh rows.

`tests/project.test.mjs` verifies the manifest fields, example config, and the project checker.

These are unit tests with mocks; they do not launch the GUI. The row was verified in OpenCode Desktop 2.6.4–2.6.6; if a future version changes the `sidebar.section` slot or `Layout.OpenSettings()` service, update the plugin and re-check in the app.

## Limitations

- The label is English (`Settings`); the built-in sidebar is localized, while this small plugin uses a fixed label.
- This is a GUI plugin for the Rune desktop app; it is not a CLI/TUI plugin and does not work in the terminal interface.
- It adds one sidebar row and does not change OpenCode's built-in configuration or database.

## License

MIT — see the repository root [LICENSE](../LICENSE).
