<div align="center">

# MagicOpenCode

**My heroic efforts to improve OpenCode! 🚀🌕**

Practical tools and experiments that make OpenCode more useful every day — local-first, carefully engineered, and properly tested.

</div>

---

## Projects

### 🎙️ Nuka — voice assistant for Hex + OpenCode

Nuka turns Hex dictation into a calm, reliable daily driver. Hold **Right Shift**, speak naturally in any app, and get clean text or a useful result pasted into the focused field — Nuka never presses Enter.

- **Local speech recognition.** GigaAM runs in Hex on your machine; cloud models are called only for cleanup and commands that need them.
- **One simple command grammar.** `Ну-ка, <action> <text>` covers translation and explanations, rephrasing, summaries, formatting, emoji and Unicode symbols, LinkedIn posts, web-grounded answers, action items, inbox tasks and even a fitting anecdote.
- **Clipboard and URLs everywhere.** Say `буфер` with any command; a single copied URL is fetched safely and converted to Markdown.
- **Safe by design.** SSRF-safe fetching with DNS pinning, explicit-only clipboard reads, prompts that treat page and search content as JSON data, grounded answers, validated output and a kernel-managed inbox lease.
- **Verified.** 83 deterministic tests, Biome and ESLint clean, strict TypeScript checks for pure modules, and live integration tested with Hex + OpenCode.

**Status:** shipped and actively evolving

👉 **[Nuka — full description, installation, usage and security model](nuka/README.md)**

### 🎛️ Hex integration — launcher, settings template and restore scripts

Everything Hex-side for Nuka: the QuickJS launcher, the sanitized settings template (124 global replacements, `nuka-voice`, hotkeys and style flags), and backup-first deployment/restore scripts. It grew out of the mixed Russian-English dictation setup described in [Hex issue #4230](https://github.com/anomalyco/hex/issues/4230).

👉 **[Hex integration — why it exists, what lives where, and how to restore it](hex/README.md)**

---

## More projects coming

MagicOpenCode is my workshop for tools that make working with OpenCode faster, safer and more enjoyable. Each project lives in its own folder and ships with its own README: what it does, how to install it, how to use it, and how it is tested.

| Project | What it does | Documentation |
| ------- | ------------ | ------------- |
| **Nuka** | Voice assistant for Hex + OpenCode | [nuka/README.md](nuka/README.md) |
| **Hex integration** | Hex launcher, settings template and restore scripts for Nuka | [hex/README.md](hex/README.md) |
| **BrowserKit** | Headless Chrome/Camoucat capture, layout audit and stealth tools for agents | [browser/README.md](browser/README.md) |
| **Sidebar Settings** | Restores a persistent Settings entry in the OpenCode Desktop left sidebar | [plugin_settings/README.md](plugin_settings/README.md) |
| **opencode-a-la-carte** | Adds missing actions to OpenCode Desktop's native menu bar (Settings, search, palette, Automations, tuning, Home, Quick Open) | [opencode-a-la-carte/README.md](opencode-a-la-carte/README.md) |
| **Timeline Minimap** | Compact colored chat outline with hover previews and click/keyboard jumps (OpenCode 2.6.6) | [plugin_MiniMap/README.md](plugin_MiniMap/README.md) |
| **Hack Width** | Local binary workaround to widen the OpenCode Desktop chat column | [hack_width/README.md](hack_width/README.md) |

---

## Philosophy

- **Local-first when it matters** — privacy, latency and cost.
- **Explicit boundaries** — untrusted text stays data, unsafe targets are rejected, failures are visible.
- **Small dependencies, clear code** — no local `node_modules` in Nuka, audited paths and documented assumptions.
- **Tests before confidence** — every verified step comes with deterministic tests and a clean commit.

## License

MIT — see [LICENSE](LICENSE).
