# Nuka

**A local-first voice assistant for [Hex](https://github.com/anomalyco/hex) and [OpenCode](https://opencode.ai/).**

Hold a key, speak naturally, and get clean text or useful actions back in the focused field. Speech recognition stays local (GigaAM in Hex); Nuka adds one careful pipeline for cleaning dictation, translating, choosing a single emoji, and adding tasks to an Obsidian inbox.

<p>
  <img alt="Node.js 26" src="https://img.shields.io/badge/Node.js-26.15-339933?logo=node.js&logoColor=white">
  <img alt="OpenCode 2.6.5" src="https://img.shields.io/badge/OpenCode-2.6.5-111111">
  <img alt="Hex dev 2311" src="https://img.shields.io/badge/Hex-dev--2311-5B5BD6">
  <img alt="Tests 39 passing" src="https://img.shields.io/badge/tests-39%20passing-2EA043">
</p>

## Highlights

- **Local speech recognition.** Audio stays on this machine. Text reaches a cloud model when you dictate in normal mode (Right Shift cleanup), run a model-backed command, or explicitly use `буфер` with text or a fetched page. Use the raw hotkey when text must stay completely local.
- **Fast cleanup.** DeepSeek Flash runs with thinking disabled (`#none`) and an anti-deliberation prompt for short, predictable rewrites.
- **Clipboard and URLs.** Say `буфер` after a command to use clipboard text; if the clipboard is one HTTP(S) URL, Nuka safely fetches the page and converts it to Markdown first.
- **Inbox tasks with stable anchors.** `Ну-ка, дело …` formats a task, appends it to `INBOX.md` under a unique label like `md_cleanup_1`, and returns that label as proof and reference.
- **Safe by construction.** Frontend-only dictations are eligible, SSRF is blocked with DNS pinning, redirects are revalidated, clipboard is read only on explicit request, and task fields are escaped before writing to Markdown.

## Commands

Hold **Right Shift**, speak, release. Hex pastes the result into the field that is focused when processing finishes — Nuka never presses Enter.

| Command | What it does | Model |
|---|---|---|
| `Right Shift` + dictation | Clean spelling, endings, punctuation, casing and IT terminology | `deepseek/deepseek-flash#none` |
| `Ну-ка, почисти <text>` | Explicit cleanup | `deepseek/deepseek-flash#none` |
| `Ну-ка, переведи <text>` | Natural English translation for engineers | `openai/gpt-6.2-sol#high` |
| `Ну-ка, смайл <description>` | Exactly one Unicode emoji | `deepseek/deepseek-flash#low` |
| `Ну-ка, дело <description>` | Append a cleaned task to `INBOX.md` and return its unique anchor | `deepseek/deepseek-flash#none` |
| `Ну-ка, команда` / `Ну-ка, команды` | Local command help (works without OpenCode) | none |
| `Ctrl+NumPad 1` (configurable raw hotkey) | Raw local transcript: no cleanup, no replacements, no OpenCode | none |

### Using the clipboard

Use the literal word **`буфер`** in place of inline text:

```text
Ну-ка, переведи буфер
Ну-ка, почисти буфер
Ну-ка, смайл буфер
Ну-ка, дело буфер
```

- If the trimmed clipboard is exactly one `http://` or `https://` URL, the page is fetched securely and converted to Markdown before the command runs.
- Otherwise the clipboard text itself becomes the command input.
- `буфер обмена`, `из буфера` and ordinary dictation containing the word `буфер` do **not** read the clipboard.
- Ordinary dictation is never changed by clipboard content, and the clipboard is never logged.

### Adding tasks

`Ну-ка, дело …` sends the task description — dictated inline, or clipboard text / fetched page Markdown when `буфер` is used — to the model. Existing `INBOX.md` content is never sent to the model. The model returns structured task data; the local helper validates it, chooses a unique anchor across the entire `INBOX.md`, escapes Markdown, acquires a short-lived lock, and appends:

```md
## obsidian_setup_1 — Изучить и настроить Obsidian как базу знаний и инбокс

Изучить Obsidian и помочь человеку его освоить. Найти нужные живые плагины, всё настроить и начать пользоваться, импортировав всё из Notion.
```

The pasted confirmation is `Дело добавлено: obsidian_setup_1 — <title>`. The anchor is returned only after the append succeeds, so it can be used as a reference in later messages.

If another helper holds the inbox lease, the writer retries every ~40 ms until the shared command budget is nearly exhausted instead of corrupting or abandoning the file. The lease is a Windows named pipe (`\\.\pipe\nuka-inbox-<hash>`; an abstract Unix socket on POSIX) held open by the writer. The kernel closes it automatically when the process exits or crashes, so there are no stale lock files to recover and another process can never steal a live lease.

## Architecture

```mermaid
flowchart LR
    A["Right Shift\n(or raw hotkey)"] --> B["Hex: local GigaAM ASR\n+ optional replacements"]
    B --> C{"QuickJS transform\nnuka-voice"}
    C -->|dictation with app context| D["Node helper\nbridge.mjs"]
    C -->|raw / API / no app / failure| H["Original local text"]
    D --> E{"Argument source"}
    E -->|inline| F["Build prompt"]
    E -->|буфер| G["PowerShell Get-Clipboard\n≤ 1.5 s"]
    G -->|plain text| F
    G -->|single http(s) URL| I["SSRF-safe fetch\nDNS pin + limits"]
    I --> J["Worker: HTML → Markdown\ncancellable by deadline"]
    J --> F
    F --> K["One stateless POST\nOpenCode generate.text"]
    K --> L{"Action"}
    L -->|cleanup / translate / emoji| M["Validated result"]
    L -->|дело| N["JSON task → lock → append INBOX.md\n→ return anchor"]
    M --> O["Hex pastes into focused field"]
    N --> O
```

- **Hex** runs the QuickJS launcher in `app/hex.config.js`, which starts Node with JSON on stdin (fixed executable and arguments, no shell, no dictated text in process arguments).
- **OpenCode** is never launched or restarted by Nuka. `opencode.mjs` calls `Service.discover()` and sends one `POST /api/experimental/generate/text` to the already-running loopback service, with a single deadline for discovery + generation.
- **Budgets:** the Node helper gets 27 s, its parent `execFile` 29 s, and the Hex transform 30 s.
- **Lazy URL dependencies:** Turndown, LinkeDOM and ipaddr.js are imported only on the URL branch, so ordinary dictation pays no startup cost for them.

## Security model

| Boundary | Control |
|---|---|
| Eligibility | Only `context.source === "dictation"` with a non-empty foreground `context.application`; API text, typed text and raw hotkey bypass the pipeline. |
| Clipboard | Read only for the exact argument `буфер`, via fixed PowerShell 7 `Get-Clipboard -Raw`, 1.5 s timeout, buffered stdout capped, content never logged. |
| URL shape | HTTP(S) only, no username/password, standard ports 80/443, single trimmed URL, max 4,096 characters. |
| SSRF | Every DNS answer must be public unicast IPv4/IPv6 (IPv4-mapped IPv6 checked); connection is pinned to the validated IP through a custom `lookup`. |
| Redirects | Handled manually, max 3, each hop revalidated, HTTPS → HTTP downgrade rejected. |
| Response | 2 MiB body cap (declared and streamed), 5 s total fetch budget including DNS, only HTML/XHTML/plain text/Markdown, no JavaScript execution. |
| Conversion | Inert Linkedom DOM cleanup + Turndown in a worker that is terminated when the deadline expires; final Markdown capped at 20,000 characters. |
| Prompt boundary | Page and clipboard content are JSON-encoded data; re-routing page text is impossible; task fields are stripped of HTML/links and Markdown-escaped before append. |
| Output | Model output is validated (single emoji, task JSON, non-empty text); provider error bodies are never pasted. |
| Inbox | Kernel-managed exclusive named-pipe/abstract-socket lease held by the writer and released on process death, append-only write, unique anchor selection inside the critical section. |

## Repository layout

```text
app/
  hex.config.js            Hex QuickJS launcher (copy to ~/.config/hex/hex.config.js)
  nuka/
    bridge.mjs             stdin JSON → command → stdout JSON
    route.mjs              Prefix/action parser and inline-vs-clipboard source
    prompts.mjs            Prompts and exact model/variant references
    opencode.mjs           Service discovery + one stateless generation
    argument.mjs           PowerShell clipboard reader and URL classification
    web.mjs                SSRF-safe fetch, DNS pinning, redirects, body limits
    convert.mjs            Inert HTML cleanup and Markdown conversion
    html-worker.mjs        Deadline-cancellable conversion worker
    inbox.mjs              Task JSON validation, kernel lease, unique anchor, INBOX append
    deps.mjs               Absolute ESM paths for globally installed pnpm libraries
tests/
  bridge.test.mjs          Commands, buffer routing, errors, task lock and Model transport
  argument-web.test.mjs    Clipboard, URL rules, SSRF, redirects, limits, worker, IP pinning
eslint.config.mjs          Dependency-free ESLint rules
package.json               Test/lint/check scripts
```

## Requirements

- Windows with **Hex** (developed on `0.0.0-dev-2311`) using local `GigaAM-Dev Q8_0`, `Verbatim`, Spoken Symbols/Formatting and local API processing enabled.
- A running **OpenCode** service (`2.6.5` verified).
- **Node.js** 26.15.1 and **PowerShell 7** at `C:\Program Files\PowerShell\pwsh.exe`.
- Global pnpm packages: `turndown@7.2.5`, `linkedom@0.18.15`, `ipaddr.js@2.5.0`, `@opencode/client@2.6.5`, `@opencode/cli@2.6.5`.

Nuka has **no local `node_modules`**. `deps.mjs` and `opencode.mjs` contain absolute paths to pnpm's isolated global-store directories; update them if those packages are reinstalled or updated.

For DeepSeek, the local OpenCode config should expose all four reasoning variants:

```json
{
  "providers": {
    "deepseek": {
      "models": {
        "deepseek-flash": {
          "capabilities": {
            "reasoning": {
              "supported": true,
              "effort": ["none", "low", "high", "max"]
            }
          }
        }
      }
    }
  }
}
```

`none` maps to `thinking: disabled` and is required by cleanup and task formatting.

## Setup

1. Install global libraries:
   ```powershell
   pnpm add -g --save-exact --ignore-scripts turndown@7.2.5 linkedom@0.18.15 ipaddr.js@2.5.0
   ```
2. Copy `app/hex.config.js` to `%USERPROFILE%\.config\hex\hex.config.js` and every `app\nuka\*.mjs` file to `%USERPROFILE%\.config\hex\nuka\`. Adjust `NODE` / `HELPER` in `hex.config.js` if your username or Node path differs.
3. In Hex, enable the `nuka-voice` transformation for Global (`dictation_processing.default_mode.transformations = ["nuka-voice"]`) and disable the built-in `labs.voice_prompt` so it does not intercept `Ну-ка`.
4. Click **Allow** in Hex → Output the first time a new config hash asks for permission to run programs.
5. Keep the raw hotkey, for example `raw_dictation_hotkey = "control+num1"` and normal dictation on `right-shift`.
6. Verify: `hex commands check` → `1 transformation`.

The default task file is `C:\DOC_APR\ya\PLAN\INBOX.md`; change `INBOX_PATH` in `app/nuka/inbox.mjs` for another vault.

## Development

Run from `C:\opt\node\MagicOpenCode\nuka`:

```powershell
pnpm test
pnpm lint
node --check app/nuka/bridge.mjs
```

Or directly:

```powershell
node --test tests/bridge.test.mjs tests/argument-web.test.mjs
biome lint app tests
eslint app tests
```

Current verification: **39/39 tests passing**, Biome and ESLint clean, syntax checks pass, strict TypeScript checks pass for pure routing/prompt modules, and independent static review passed for the buffer/URL path.

## Current scope and limitations

- Implemented commands are exactly those listed above; formatting from clipboard, summary/explain/answer/rephrase/Unicode commands are not part of this runtime yet.
- Translation is Russian → English; the reverse direction is a future command.
- Nuka uses stateless text generation, not agent sessions or model tools. Fetching and `INBOX.md` writing are local, audited code.
- Emoji validation accepts standard single-glyph sequences and human-based ZWJ sequences; some exotic non-human ZWJ combinations are intentionally rejected rather than guessed.
- Provider latency varies (typically ~0.5–2 s for thinking-disabled cleanup); OpenCode may internally retry a provider request during overload, which Nuka does not control.
- Prompt quality audit and further prompt experiments are intentionally postponed until the core feature set is complete.
