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
- **Verified.** 66 deterministic tests, Biome and ESLint clean, strict TypeScript checks for pure modules, and live integration tested with Hex + OpenCode.

**Status:** shipped and actively evolving

👉 **[Nuka — full description, installation, usage and security model](nuka/README.md)**

---

## More projects coming

MagicOpenCode is my workshop for tools that make working with OpenCode faster, safer and more enjoyable. Each project lives in its own folder and ships with its own README: what it does, how to install it, how to use it, and how it is tested.

| Project | What it does                 | Documentation                                                  |
| ------- | ---------------------------- | -------------------------------------------------------------- |
| **Nuka* | Voice assistant for Hex +    | [nuka/README.md](nuka/README.md)                               |
| *       | OpenCode                     |                                                                |
| **Brows | Headless Chrome/Camoucat     | [browser/README.md](browser/README.md)                         |
| erKit** | capture, layout audit and    |                                                                |
|         | stealth tools for agents     |                                                                |
| **Sideb | Restores a persistent        | [plugin_settings/README.md](plugin_settings/README.md)         |
| ar      | Settings entry in the        |                                                                |
| Setting | OpenCode Desktop left        |                                                                |
| s**     | sidebar                      |                                                                |
| **openc | Adds missing actions to      | [opencode-a-la-carte/README.md](opencode-a-la-carte/README.md) |
| ode-a-l | OpenCode Desktop's native    |                                                                |
| a-carte | menu bar (Settings, search,  |                                                                |
| **      | palette, Automations,        |                                                                |
|         | tuning, Home, Quick Open)    |                                                                |
| **Timel | Compact colored chat outline | [plugin_MiniMap/README.md](plugin_MiniMap/README.md)           |
| ine     | with hover previews and      |                                                                |
| Minimap | click/keyboard jumps         |                                                                |
| **      | (OpenCode 2.6.6)             |                                                                |
| **Hack  | Local binary workaround to   | [hack_width/README.md](hack_width/README.md)                   |
| Width** | widen the OpenCode Desktop   |                                                                |
|         | chat column                  |                                                                |

---

## Philosophy

- **Local-first when it matters** — privacy, latency and cost.
- **Explicit boundaries** — untrusted text stays data, unsafe targets are rejected, failures are visible.
- **Small dependencies, clear code** — no local `node_modules` in Nuka, audited paths and documented assumptions.
- **Tests before confidence** — every verified step comes with deterministic tests and a clean commit.

## License

MIT — see [LICENSE](LICENSE).
