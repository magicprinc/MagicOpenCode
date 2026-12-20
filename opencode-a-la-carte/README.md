# opencode-a-la-carte

**Add the actions you want to OpenCode's menus.**

A small, dependency-free **OpenCode Desktop** GUI plugin that adds the missing actions to the native menu bar: Settings, session search, the command palette, Automations, experimental settings/tuning, Home and Quick Open.

It targets OpenCode Desktop 2.6.x (Rune / Psychoscript, GUI contract 1.22). The plugin was load-checked on OpenCode Desktop 2.6.6 on Windows; menu dispatch is covered by the test suite. Legacy Electron 2.5 GUI bundles are not supported. This is a community plugin, not an official OpenCode product.

## Menu items

`mod` is **Cmd** on macOS and **Ctrl** on Windows/Linux.

| Menu | Item | Shortcut | What it does |
|---|---|---|---|
| Edit | Settings… | `mod+,` | Opens Settings (`Layout.OpenSettings()`) |
| Edit | Find in Session… | `mod+f` | Runs the app's Find command |
| Edit | Command Palette… | `mod+k` | Runs the app's Command Palette command |
| View | Search Sessions… | `mod+shift+f` | Runs the app's session search |
| View | Automations | — | Opens Automations |
| View | Experimental Settings… | — | Opens Settings on the experimental page |
| View | Experimental Tuning Panel… | `mod+alt+shift+k` | Runs `dev.knobs` when allowlisted; otherwise triggers the built-in tuning shortcut (see Permissions) |
| Go | Home | — | Opens Home |
| Go | Quick Open… | `mod+o` | Runs Quick Open |

If a command is unavailable, the plugin shows a clear error toast instead of silently doing nothing.

## Installation

### From npm (recommended after release)

Once the package is published to npm, install it with the official OpenCode CLI:

```sh
opencode plugin add opencode-a-la-carte
```

This adds `"opencode-a-la-carte"` to the `plugins` array in your global configuration (`~/.config/opencode/opencode.json(c)` on Windows; config applies live). You can also add it by hand (see `config/opencode.example.json`):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "opencode-a-la-carte"
  ]
}
```

On first run, OpenCode Desktop asks you to enable **opencode-a-la-carte** in **Settings → Extensions → Plugins** and lists its source and requested capability (`process`). Approve it once; the approval is tied to the plugin files' SHA-256, so a changed file asks again.

> The intended npm package name is `opencode-a-la-carte` (available as of 2026-12-21). Until the first public release, use the manual or source install below.

### Manual install (no npm publish needed)

1. Get the plugin files. Either download `opencode-a-la-carte-1.0.0.zip` from a GitHub release and extract it, or copy the three files from this repository's `gui/` folder: `plugin.toml`, `init.js`, `app.js`.
2. Copy them into the OpenCode Desktop plugin folder, with `plugin.toml` directly inside:
   - **Windows:** `%USERPROFILE%\.config\opencode\plugins\opencode-a-la-carte\`
   - **macOS/Linux:** `~/.config/opencode/plugins/opencode-a-la-carte/`
3. Add the local plugin folder to your global `opencode.json(c)` (merge with existing entries; keep `./plugins/...`):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "./plugins/opencode-a-la-carte"
  ]
}
```

4. Reload OpenCode or reopen the window, then enable **opencode-a-la-carte** in **Settings → Extensions → Plugins**.

You can also build the ZIP yourself: `npm run build` creates `dist/opencode-a-la-carte/` and `dist/opencode-a-la-carte-1.0.0.zip`.

### Migrating from the local `menu-extras` plugin

This project is the publishable version of the earlier local **`menu-extras`** plugin (`~/.config/opencode/plugins/menu-extras`, plugin id `menu-extras`). If that local folder is still enabled in `opencode.json`, remove its `./plugins/menu-extras` entry (or disable it in **Settings → Extensions → Plugins**) before enabling `opencode-a-la-carte`; otherwise both plugins add the same menu entries and the menu can show duplicates.

### Run from a source checkout (development)

With OpenCode Desktop 2.6.x installed, run the app once with a plugin directory containing this plugin folder, without installing anything into your profile:

```sh
opencode-desktop --plugin-dir <folder-containing-the-plugin>
```

`--plugin-dir` runs plugins from that folder for this launch without the trust prompt. For example, create a folder containing a copy/symlink of `gui/` named `opencode-a-la-carte` (so the folder has `opencode-a-la-carte/plugin.toml`), and pass the parent folder. Use `opencode-desktop --plugin-index` to verify the plugin and its menu items loaded.

## Permissions and safety

The manifest declares one capability:

- **`process`** — used **only** by **View → Experimental Tuning Panel…** as a fallback when the tuning command is not allowlisted. On Windows it starts a short-lived hidden `pwsh` process that sends `Ctrl+Alt+Shift+K`; on macOS it uses `osascript` to send `Cmd+Alt+Shift+K`; on other platforms it only shows a toast telling you the shortcut. Errors from the spawn are shown as a toast and never escape the menu handler. If the host allows `Commands.Run("dev.knobs")`, no process is started.
- No `network`, `workspace-write`, `server-write`, `secrets`, `terminal`, clipboard, window or shader capabilities are requested.
- The plugin does not read or write files, does not make network requests and does not collect telemetry. Menu clicks are forwarded from the app half to the focused window half through the in-process contract `opencode-a-la-carte`.

If you do not want to grant `process`, do not enable the plugin (or remove the Experimental Tuning Panel entry before publishing your own build). Everything else in the plugin uses only non-privileged `Layout` and `Commands` services.

## How it works

- `gui/app.js` (`plugin.defineApp`) runs once per process. It adds nine items to the native `edit`, `view` and `go` menu bar menus and publishes `{ seq, action }` through `Contracts.Provide("opencode-a-la-carte", …)`.
- `gui/init.js` (`plugin.defineWindow`) runs per window. It subscribes to the shared contract, ignores clicks while the window is unfocused or the contract is inactive, deduplicates by increasing `seq`, and dispatches each action to `Layout`, `Commands` or the tuning-panel fallback. User-facing errors go through `Toast`.
- Both halves are plain CommonJS JavaScript loaded directly by OpenCode Desktop's Psychoscript runtime; there is no build step at runtime and no native code.

## Project layout

```text
opencode-a-la-carte/
├── gui/
│   ├── plugin.toml       # manifest: id, version, contract 1.22, entry/app, capabilities
│   ├── app.js            # app half: native menu bar items + shared contract
│   └── init.js           # window half: dispatches actions in the focused window
├── tests/
│   ├── plugin.test.mjs   # menu contract + window dispatch tests with mocked services
│   └── project.test.mjs  # manifest/package/README/install consistency checks
├── scripts/
│   ├── check.mjs         # manifest, npm metadata, README install docs, syntax
│   ├── lint.mjs          # global ESLint + Biome lint wrapper
│   ├── build.mjs         # check → lint → test → dist folder + deterministic ZIP
│   └── zip.mjs           # dependency-free reproducible ZIP writer
├── config/opencode.example.json
├── docs/PUBLISHING.md    # maintainer release checklist
├── plugin.schema.json    # editor schema for plugin.toml (contract 1.22)
├── CHANGELOG.md
├── LICENSE
├── package.json
└── README.md
```

## Development and checks

Requirements: Node.js 20+ (tested with Node 26). Lint uses globally installed `eslint` and `biome` (same convention as the sibling `plugin_settings` project); tests and checks have no local npm dependencies and mock the host modules.

```sh
npm test        # node --test: plugin + project tests
npm run check   # manifest/package/README/syntax checks
npm run lint    # eslint + biome
npm run build   # dist/opencode-a-la-carte/ + zip
```

The test suite covers every menu item, all window dispatch mappings, focus/active/duplicate-event filtering, missing/throwing commands, and the Windows/macOS/Linux tuning-panel fallbacks.

## Uninstall

```sh
opencode plugin remove opencode-a-la-carte
```

Or remove the `opencode-a-la-carte` / `./plugins/opencode-a-la-carte` entry from your global `opencode.json(c)` and delete the local plugin folder if you installed it manually. Existing settings are not modified by this plugin.

## Publishing

See [`docs/PUBLISHING.md`](docs/PUBLISHING.md) for the maintainer checklist (npm pack check, publish, GitHub release ZIP, and post-publish install verification).

## License

MIT — see [LICENSE](LICENSE).
