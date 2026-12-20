# Timeline Minimap

A small, dependency-free **Chat Outline** for OpenCode Desktop 2.6.6 (Rune / Psychoscript).

It draws a slim colored rail at the right edge of the chat:
- **blue** slices for user turns, **gray** slices for assistant turns, in turn order;
- a **hover preview card** inward from the rail with the role and up to three plain-text lines of that turn;
- **click** (press and release on the same slice) to jump to that turn with `ScrollToMessage`;
- **keyboard**: focus the rail with Tab, use `↑`/`↓`/`Home`/`End` to preview, `Enter` to jump, `Esc` to clear;
- a thin **active-anchor tick** when OpenCode reports an anchor matching a slice.

The UI is intentionally minimal: no configuration, no network, no filesystem access, no capabilities.

## What this is not (important)

OpenCode 2.6.6's plugin API exposes `Timeline.Turns`, `Timeline.ActiveMessage`, `Timeline.ActiveMessageChanged`, `Timeline.ScrollToMessage` and `ui.canvas` with pointer events. It does **not** expose scroll offset, rendered row heights, viewport fraction, row classification, or a scrollbar replacement slot. The native scrollbar is drawn by Rune in Rust (`session-view/src/jump.rs`).

Therefore this MVP is a **turn-order outline**, not a pixel-accurate minimap or virtual scrollbar:
- each slice is an **equal turn-order slice**, not proportional to rendered height;
- the active marker is a **thin tick**, not a fake draggable viewport box;
- there is **no drag-to-scroll** in this version; a drag gesture would pretend to have viewport geometry the API does not provide;
- **tool (teal) and error (red)** colors are reserved in the palette/model for future verified host marks, but are **not inferred** from `steps` or `completed` because those fields do not identify tools or failures;
- only loaded/visible timeline turns are represented; unloaded history is not invented.

A true minimap (colored verified rows, proportional viewport window, click/drag scrubbing, hidden native scrollbar) needs a native Rune/OpenCode change. The standalone Rust crate below is a small rehearsal of that geometry, not a sidecar loaded by this plugin.

## Design references

- **VS Code minimap**: slim right-side overview with a translucent slider shown on hover/drag, click to jump.
- **Note-Minimap** (Obsidian, 0BSD): color-coded bars, hover preview, viewport indicator, drag/wheel navigation, accessibility of structure.
- **DSH `dsh-vscode-scrollbar`** (MIT): conversation minimap beside the scrollbar, hover slider, click/drag, hidden when the pane is narrow.
- **Visual Studio / VS Code issue #40048**: hover over the scrollbar/minimap shows a compact multi-line peek/preview.

## Install (manual, local plugin)

The plugin is just a folder with `plugin.toml`, `init.js` and `model.js`. It does not modify OpenCode binaries.

1. Copy `src/` into your OpenCode config plugin folder:
   - Windows: `%USERPROFILE%\.config\opencode\plugins\timeline-minimap\`
   - macOS/Linux: `~/.config/opencode/plugins/timeline-minimap/`
2. Add `"./plugins/timeline-minimap"` to the `plugins` array in your global `opencode.json(c)` (merge with existing entries; example in `config/opencode.example.json`).
3. Reload OpenCode or enable **Timeline Minimap** in **Settings → Extensions → Plugins**. No capabilities are requested.

Alternative local development: point `opencode.json` at this repository's `src` directory. `src/` is a valid local plugin folder.

## Controls

| Input | Action |
|---|---|
| Hover a slice | Show role + up to 3 preview lines (moves with pointer, hides on leave) |
| Primary click/release on same slice | Jump to that turn (`ScrollToMessage`, no highlight pulse) |
| `Tab` to rail, `↑` / `↓` / `Home` / `End` | Preview turns from the keyboard |
| `Enter` | Jump to the previewed turn |
| `Esc` | Clear preview |

Hover never scrolls. Pressing then releasing on a different slice, secondary click, or switching sessions between press and release cancels the jump. The rail hides itself when there is no session/rows, the window is narrower than 720 pt, shorter than 420 pt, or lacks vertical room. `window.overlay` empty areas pass pointer events through to the app; only the rail/canvas takes input.

## Project layout

```text
plugin_MiniMap/
├── src/
│   ├── plugin.toml       # manifest: id, name, version, contract 1.22, entry init.js (no capabilities)
│   ├── init.js           # OpenCode slot/controller (Timeline + ui.canvas + hover/keyboard)
│   └── model.js          # pure model: turns→rows, bounded aggregation, equal slices, hit test, preview
├── tests/
│   ├── model.test.mjs    # Node built-in tests for pure model
│   └── plugin.test.mjs   # UI contract tests with mocked OpenCode APIs
├── config/opencode.example.json
├── scripts/check.mjs     # manifest/syntax check
├── native/minimap-core/  # standalone Rust geometry exercise (not loaded by the plugin)
├── rust-toolchain.toml   # pins Rust 1.100.1 for the exercise
└── plugin.schema.json
```

## Development and verification

Requirements: Node.js 20+ (tested with Node 26), and Rust 1.100.1 for the optional native exercise.

```powershell
npm test
npm run check
```

Rust exercise (std-only, `#![forbid(unsafe_code)]`, no dependencies):

```powershell
cd native/minimap-core
cargo fmt --all -- --check
cargo check --locked -j 2
cargo clippy --locked --all-targets -j 2 -- -D warnings
cargo nextest run --locked --build-jobs 2 --test-threads 2
cargo deny --locked check
```

The Rust crate models what a native Rune patch would need: equal turn-order slices, bounded aggregation (≤256), hit testing, active-anchor lookup, and synthetic viewport/thumb bounds and drag mapping. It is a standalone exercise and deliberately has no executable integration with the JS plugin.

## Native next step (not in this MVP)

A real native minimap should be implemented in Rune/OpenCode `session-view`, beside the timeline scrollport, using the existing projection row data and scroll owner rather than a JS overlay. The smallest useful upstream slice is likely an opt-in native decoration/scrollbar enhancement (marked scrollbar) that reuses Rune's existing thumb and drag behavior, followed later by additive session-scoped viewport metrics/row marks if a plugin API is desired.

## License

MIT.
