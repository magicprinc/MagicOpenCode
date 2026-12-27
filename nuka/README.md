# Nuka

**A local-first voice assistant for [Hex](https://github.com/anomalyco/hex) and [OpenCode](https://opencode.ai/).**

Hold a key, speak naturally, and get clean text or useful actions back in the focused field. Speech recognition stays local (GigaAM in Hex); Nuka adds one careful pipeline for cleaning dictation, translating and explaining text, summarizing, formatting and rephrasing, choosing an emoji sequence or Unicode symbol, turning a short story into an emoji sequence, answering questions with web search, finding a fitting anecdote, and adding tasks to an Obsidian inbox.

<p>
  <img alt="Node.js 26" src="https://img.shields.io/badge/Node.js-26.15-339933?logo=node.js&logoColor=white">
  <img alt="OpenCode 2.6.7" src="https://img.shields.io/badge/OpenCode-2.6.7-111111">
  <img alt="Hex 3.9.1" src="https://img.shields.io/badge/Hex-3.9.1-5B5BD6">
  <img alt="Tests 147 passing" src="https://img.shields.io/badge/tests-147%20passing-2EA043">
</p>

## Highlights

- **Local speech recognition.** Audio stays on this machine. Text reaches a cloud model when you dictate in normal mode (Right Shift cleanup), run a model-backed command, or explicitly use `буфер` with text or a fetched page. For `отвечай`, `анекдот` and `план`, a search query derived from your text also goes to the web-search provider configured in OpenCode; `сохрани` reads the clipboard automatically for that note. Use the raw hotkey when text must stay completely local.
- **Fast cleanup.** DeepSeek Flash runs with thinking disabled (`#none`) and a prompt for Java 25, SQL, Python, highload System Architect and Senior Developer dictation: never translate English phrases, preserve mixed Russian-English technical speech, spell phonetic English IT borrowings in English, and keep distinct Russian words in Russian.
- **Inline corrections stay inline.** A single dictated word, or a 2–3 word fragment, is returned without sentence capitalization or trailing punctuation, so fixing one word inside a sentence does not paste «Слово.» into the middle of it. Explicit questions/exclamations (`?`/`!`), longer dictation and clipboard cleanup keep normal formatting; Latin terms and acronyms such as GitHub, Kafka and SMS keep their casing.
- **Clipboard and URLs for any command.** Say `буфер` after any command to use clipboard text; if the clipboard is one HTTP(S) URL, Nuka safely fetches the page and converts it to Markdown first (except `as is`, `сохрани` and agent-draft commands, which keep the URL as text). `сохрани` is the explicit exception that reads the clipboard automatically together with speech.
- **Grounded answer and anecdote commands.** `отвечай` enriches one Sol High call with bounded web-search sources; `анекдот` searches well-known Russian joke sites and asks Sol High for strict JSON: either a verbatim joke excerpt from the supplied candidates or a wise thought. An invented joke is rejected locally instead of pasted, and inline source links are stripped before candidates reach the model and again from the returned excerpt.
- **Inbox tasks with stable anchors and tags.** `Ну-ка, дело …` formats a task, adds `#todo` plus auto/spoken tags and emoji, appends it to `INBOX.md` under a unique label like `md_cleanup_1`, and returns that label as proof and reference.
- **Raw inbox capture and assets.** `Ну-ка, сохрани …` minimally cleans speech, captures clipboard context automatically, assigns tags and appends a timestamped note to `INBOX_RAW.md` with links on separate lines. Clipboard bitmaps and links returning image/PDF/video are saved under `C:\DOC_APR\ya\PLAN\assets\` with content-hash filenames and a local Markdown link in `INBOX.md` or `INBOX_RAW.md`.
- **Safe by construction.** Frontend-only dictations are eligible, SSRF is blocked with DNS pinning, redirects are revalidated, clipboard is read only on explicit request, and task fields are escaped before writing to Markdown.

## Commands

Hold **Right Shift**, speak, release. Hex pastes the result into the field that is focused when processing finishes — Nuka never presses Enter.

| Command | What it does | Primary model |
|---|---|---|
| `Right Shift` + dictation | Clean spelling, endings, punctuation, casing, IT terminology; write spoken numbers as digits | `deepseek/deepseek-flash#none` |
| `Ну-ка, почисти` / `почистить` / `очисти <text>` | Explicit cleanup command alias (all commands are listed in `Ну-ка, команда`) | `deepseek/deepseek-flash#none` |
| `Ну-ка, переведи <text>` / `перевод` / `перевести` | Natural English translation for engineers | `openai/gpt-6.2-sol#high` |
| `Ну-ка, по-русски` / `объясни` / `объяснить` / `объясняй <text>` | Explain what it is, how it works and why it matters; translate into Russian, including LinkedIn Jargon/HR buzzwords and technical terms | `openai/gpt-6.2-sol#high` |
| `Ну-ка, перефразируй` / `перефразировать` / `переформулируй <text>` | Remove rudeness, fix grammar, dress the phrase in polite, expert-level wording | `openai/gpt-6.2-sol#high` |
| `Ну-ка, кратко` / `коротко` / `саммари` / `суммари` / `summary <text>` | Short, structured summary of text or a fetched page | `openai/gpt-6.2-sol#high` |
| `Ну-ка, подробнее <тезис>` | Expand a short thesis into a clear explanation with reasoning and examples for colleagues | `openai/gpt-6.2-sol#high` |
| `Ну-ка, as is` / `asys` / `asis` / `асыз <text>` | Minimal spelling/grammar cleanup: words as heard, no translation, proper names capitalized, no final punctuation | `deepseek/deepseek-flash#none` |
| `Ну-ка, отформатируй` / `отформатировать` / `форматируй <text>` | Clean and format text with paragraphs, lists, light Markdown where useful and a few fitting emojis for informal text; ready to paste into chat or documents | `deepseek/deepseek-flash#low` |
| `Ну-ка, смайл <description>` / `смайлик` / `эмоджи` / `эмодзи` | 1–8 standard RGI emoji, one or a short sequence | `deepseek/deepseek-flash#low` |
| `Ну-ка, смайл история <story>` | Creatively render a short story as 1–8 concatenated RGI emoji (for example `🙏🤝💖`) | `deepseek/deepseek-flash#low` |
| `Ну-ка, Unicode <description>` | Exactly one Unicode symbol (`×`, `→`, `№`, …); `юникод` is accepted too | `deepseek/deepseek-flash#none` |
| `Ну-ка, дело` / `задача <description>` | Append a cleaned task with `#todo`, auto/spoken tags and emoji to `INBOX.md`; return its unique anchor | `deepseek/deepseek-flash#none` |
| `Ну-ка, сохрани <text>` | Save minimally cleaned speech plus current clipboard context, tags, links and clipboard/URL media assets to `INBOX_RAW.md` | `deepseek/deepseek-flash#low` |
| `Ну-ка, LinkedIn <phrase>` | Turn a plain phrase into a credible, sendable LinkedIn/HR post with pompous corporate phrasing, English buzzwords and emojis | `openai/gpt-6.2-sol#high` |
| `Ну-ка, отвечай` / `ответь` / `ответить <question>` | Concise answer with one best-effort web search and source links when used | `openai/gpt-6.2-sol#high` |
| `Ну-ка, что от меня хотят? <text>` | Extract required actions, deadlines and open questions from a long message | `openai/gpt-6.2-sol#high` |
| `Ну-ка, анекдот <situation>` | Find a fitting joke on popular Russian joke sites, or a wise thought if none fits | `openai/gpt-6.2-sol#high` |
| `Ну-ка, действуй <task>` | Formulate a clear task command for the focused voice agent (Nuka itself does not execute it) | `openai/gpt-6.2-sol#high` |
| `Ну-ка, стоп` | Paste a local instruction asking the agent to pause safely (does not cancel processes) | none (local) |
| `Ну-ка, план <draft>` | Enrich the draft with best-effort web search and produce an assignment for another planning agent | `openai/gpt-6.2-sol#high` |
| `Ну-ка, build` / `билд` / `спланируй сам` / `сделай <draft>` | Produce an execution plan/brief for an agent: steps, boundaries, checks, DRY/KISS/YAGNI | `openai/gpt-6.2-sol#high` |
| `Ну-ка, review` / `ревью <draft>` | Produce an independent fresh-eyes review assignment; extra words/clipboard are included | `openai/gpt-6.2-sol#high` |
| `Ну-ка, взбодрись` / `сильно взбодрись` | Paste a local short or strong directive telling the agent to refocus and continue | none (local) |
| `Ну-ка, команда` / `Ну-ка, команды` | Local command help (works without OpenCode) | none |
| `Ctrl+NumPad 1` (configurable raw hotkey) | Raw local transcript: no cleanup, no replacements, no OpenCode | none |

The built-in `Ну-ка, команда` / `Ну-ка, команды` help is the full command list: it includes cleanup aliases, all accepted speech variants and local templates with descriptions. Plain «что от меня хотят?» without the `Ну-ка` prefix is ordinary dictation. Recognized LinkedIn speech variants are `Линкидын`, `Линкедин`, `Линкидин` and `линкдин`; `по-русски` also accepts `по русски` and `порусски`. `ревью` is normalized to `review` by Hex's global replacements; both forms route to `review_brief`.

Primary and optional fallback model references live in `app/nuka/models.json`, inside the deployed helper tree. On a verified provider/model error (for example an exhausted OpenAI account quota), strong commands fall back once to `openapi-gpt/gpt-6.2-sol#high`, fast commands to `openapi-gpt/gpt-6-luna#medium`, and `none` commands (cleanup, task formatting and Unicode) to `openapi-gpt/gpt-6-luna#none`. On eligible fallback, the same prompt/input — including clipboard text or fetched page Markdown when `буфер` was used — is resent to the `openapi-gpt` endpoint. Timeouts, unavailable OpenCode, redirects, local authorization errors and local invalid requests never trigger fallback; an upstream provider `ProviderRequestError` with reason `invalid_request` is fallback-eligible and resends the same prompt. Discovery reads the running service registration, probes `/api/info` to verify the process identity, and then uses loopback HTTP only; no OpenCode agent session, tools or shell are created.

### Inline corrections and short fragments

Right Shift dictation is also used to fix one or a few words inside an already typed sentence. Cleanup post-processing in `app/nuka/routing/cleanup.mjs` keeps those short inline inputs from becoming standalone sentences:

- **One word** — model-added terminal punctuation is removed; ordinary words are lowercase for inline insertion, while proper names, acronyms and product names keep the model's capitalization (`Москва`, `Андрей`, `GitHub`, `Kafka`, `SMS`). Explicit source punctuation suffixes (`?`/`!` and command/code `:`/`;`, including sequences such as `?!`) are preserved, so `Да?` → `да?`, `git show HEAD:` and `./run.sh;` stay unchanged.
- **2–3 words** — trailing sentence punctuation is removed and the model's casing is preserved unless it returned an explicit question or exclamation (`?`/`!`); for example, `Да.` → `да`, `Я согласен.` → `я согласен`, `проверь смс` → `проверь SMS`, while `как дела` may stay `Как дела?`.
- **4+ words or clipboard cleanup** — normal sentence formatting is preserved; clipboard cleanup receives a normal-formatting prompt rather than the short-fragment insertion rule.

Hex's local ASR can already add capitalization and a period before Nuka sees the text, so short-input detection uses word count rather than trusting ASR-added period/comma. The cleanup prompt classifies ordinary short words versus proper names, and the local step deterministically removes ordinary trailing punctuation for 1–3-word fragments while preserving source-significant punctuation and proper-name capitalization.

### Language policy and minimal `as is`

Cleanup edits without translating: English phrases and terms stay English, mixed Russian-English technical speech stays mixed, phonetic English IT borrowings are written in English (`билд → build`, `фикс → fix`, `миграция → migration`, `индекс → index` when it is the technical term), while distinct Russian words stay Russian (`сводка`, `отчёт`, `исправление`, `хранилище`; `почтовый индекс` is not replaced with `index`).

`Ну-ка, as is` / `asys` / `asis` / `асыз` is a separate minimal mode: only obvious ASR errors, spelling and grammar; words stay as heard, no translation or IT-term substitution, proper names keep capitals, internal punctuation stays, and any final sentence punctuation is removed from prose while standalone URLs stay verbatim. Its clipboard input is literal text (a URL is not fetched). `as is` is still model-backed: the literal clipboard text is sent to the configured model, so “literal” means no page fetch, not offline processing; use the raw hotkey for fully local text.

### Using the clipboard

Use the literal word **`буфер`** in place of inline text with **any** command:

```text
Ну-ка, переведи буфер
Ну-ка, по-русски буфер
Ну-ка, перефразируй буфер
Ну-ка, кратко буфер
Ну-ка, подробнее буфер
Ну-ка, as is буфер
Ну-ка, отформатируй буфер
Ну-ка, смайл буфер
Ну-ка, смайл история буфер
Ну-ка, Unicode буфер
Ну-ка, дело буфер
Ну-ка, LinkedIn буфер
Ну-ка, отвечай буфер
Ну-ка, что от меня хотят? буфер
Ну-ка, анекдот буфер
Ну-ка, действуй буфер
Ну-ка, план буфер
Ну-ка, build буфер
Ну-ка, review буфер
```

- If the trimmed clipboard is exactly one `http://` or `https://` URL, the page is fetched securely and converted to Markdown before the command runs — except `as is`, `сохрани` and agent draft commands (`действуй`, `план`, `build`, `review`), where the URL remains literal text.
- Otherwise the clipboard text itself becomes the command input.
- `буфер обмена`, `из буфера` and ordinary dictation containing the word `буфер` do **not** read the clipboard. The explicit exception is `Ну-ка, сохрани …`, which always captures the current text clipboard together with speech without requiring the word `буфер`.
- Ordinary dictation is never changed by clipboard content, and the clipboard is never logged.

### Adding tasks

`Ну-ка, дело …` sends the task description — dictated inline, or clipboard text / fetched page Markdown when `буфер` is used — to the model. Existing `INBOX.md` content is never sent to the model. The model returns structured task data including tags; the local helper validates them and always adds `#todo` only to tasks, chooses a unique anchor across the entire `INBOX.md`, escapes Markdown, acquires a short-lived lock, and appends:

```md
##☐ 2026-12-20T13:45 ┼ obsidian_setup_1 ┼ Изучить и настроить Obsidian как базу знаний и инбокс

Изучить Obsidian и помочь человеку его освоить. Найти нужные живые плагины, всё настроить и начать пользоваться, импортировав всё из Notion.
Теги: #todo #blood #lib 🔥
```

Tags use Latin lowercase letters and/or digits, `_`, `-`, `+`; up to 6 tags and up to 3 optional emojis are kept, deduplicated. The model infers tags from meaning, and explicitly spoken tags (for example «теги docs release» or `#lib`) are extracted locally and merged ahead of inferred tags. `#todo` is reserved for tasks and is always first there; raw notes filter it out. Tags sit immediately after the task message/description and are never Markdown-escaped.

The pasted confirmation is `☑️ 2026-12-20T13:45 ┼ obsidian_setup_1 ┼ <title>`. The timestamp is the local creation minute. New tasks start with `☐`; to change state later, replace only the marker in `INBOX.md`: `✅` done, `⏳` delayed, `❌` failed. The anchor is returned only after the append succeeds, so it can be used as a reference in later messages.

If another helper holds the inbox lease, the writer retries every ~40 ms until the shared command budget is nearly exhausted instead of corrupting or abandoning the file. The lease is a Windows named pipe (`\\.\pipe\nuka-inbox-<hash>`; an abstract Unix socket on POSIX) held open by the writer. The kernel closes it automatically when the process exits or crashes, so there are no stale lock files to recover and another process can never steal a live lease.

### Saving raw notes to INBOX_RAW.md

`Ну-ка, сохрани <text>` minimally cleans the speech, analyzes speech and clipboard together, assigns tags (without forcing `#todo`), extracts HTTP(S) links onto separate lines, and appends one block to `C:\DOC_APR\ya\PLAN\INBOX_RAW.md` under a kernel lease. `Ну-ка, сохрани` with clipboard text, a clipboard bitmap, or a media URL only works too. Non-media URLs remain literal links; if a URL returns an allowed image/PDF/video content type (or clipboard contains a bitmap), the bytes are saved under `C:\DOC_APR\ya\PLAN\assets\` and the note receives a local `[filename](assets/filename)` link. The block has a local `YYYY-MM-DD HH:MM:SS` timestamp, cleaned speech, clipboard content, a `Ссылки:` section and tags; `Теги: ...` comes after the message. Speech plus clipboard is limited to 20,000 characters after routing (the outer request limit leaves room for the command envelope); oversized or empty input is refused, never silently truncated. Confirmation contains only the timestamp, not note content.

### Media assets (`assets`)

`assets` is kept as the folder name: it is the conventional relative folder for local Markdown/Obsidian attachments. The fixed location is `C:\DOC_APR\ya\PLAN\assets\`; links written into `INBOX.md`/`INBOX_RAW.md` are relative like `[image-<hash>.png](assets/image-<hash>.png)`.

- `сохрани` reads clipboard text and bitmap automatically; `дело буфер` also accepts a clipboard bitmap and media URL.
- Allowed media: raster images except SVG (PNG/JPEG/GIF/WebP/BMP/AVIF/TIFF), PDF, and common video types (MP4/WebM/MOV/MKV/AVI/MPEG/OGG). Limits: image 15 MiB, PDF 25 MiB, video 50 MiB, 15 s media fetch budget.
- Media URLs use the same SSRF-safe path as page fetching: HTTPS/HTTP only, public DNS answers only, pinned IP, manual redirect revalidation and no HTTPS→HTTP downgrade.
- Filenames are sanitized URL basename (or `image`/`document`/`video`, with no leading underscore) plus a 12-hex content hash; completed writes are atomically published by hard link under the fixed assets directory, so concurrent saves deduplicate without exposing partial files and paths are never user-controlled.
- The `Content-Type` header is only a claim: downloaded and clipboard bytes must match the format signature (PNG/JPEG/GIF/WebP/PDF/video magic bytes; PDF requires `%PDF-` at byte 0 with a plausible version header), and incomplete HTTP responses are rejected (`Content-Length` mismatch, incomplete stream or HTTP 206). A mismatched/SVG body served as `image/png`, HTML served as PDF, or an existing colliding file with different bytes, is refused.
- `дело` with inline media URLs or `дело буфер` saves assets and adds `Вложения: [filename](assets/filename)` to the task block before the tags line. Original task URLs that were not saved as assets — including failed downloads and `дело буфер` fallback when both media and page fetching fail — are written deterministically to a `Ссылки:` line as Markdown autolinks with URL-parser encoding (`<https://…>`); malformed, credentialed or non-HTTP(S) candidates are skipped so an unfinished dictated `https://` never blocks saving a task.
- `дело буфер` rejects credentialed URLs (`user:pass@host`) before any fetch or model call. If media and page fetching both fail for a valid single clipboard URL, the model receives a neutral description rather than the URL, while the original URL is retained locally on the `Ссылки:` line.
- Download failures/non-media responses keep the original URL as a link. Media probes for `сохрани`/inline tasks share a 5 s budget and reserve INBOX append time; single-URL `дело буфер` probes share a 5 s budget and reserve 8 s for generation and append. A stalled probe therefore still saves the note/task with the original URL. Assets are never logged or echoed in command confirmations.
- URL download targets come only from the user's original speech and clipboard, never from model-rewritten text.

### Agent prompt commands

These commands only return ready-to-paste text for the focused chat; Nuka does not start, control or cancel an agent process.

- `Ну-ка, объясняй` and `объясни` explain what it is, how it works and why it matters.
- `Ну-ка, коротко` is an alias of `кратко/summary`.
- `Ну-ка, подробнее <тезис>` expands a short thesis into a reasoned text with examples for colleagues.
- `Ну-ка, действуй <задача>` formulates a clear task command for the focused voice agent; bare `действуй` returns a generic continuation directive and works without OpenCode.
- `Ну-ка, стоп` pastes a safe pause request; it never cancels processes itself and works without OpenCode.
- `Ну-ка, план <черновик>` uses one best-effort web search for inline drafts (clipboard drafts skip search) and returns an assignment for another planning agent.
- `Ну-ка, build` / `билд` / `спланируй сам` / `сделай <черновик>` returns an execution plan/brief for an agent.
- `Ну-ка, review` / `ревью <черновик>` returns an independent reviewer assignment; extra words or literal clipboard context are included.
- `Ну-ка, взбодрись` and `сильно взбодрись` return local short or strong refocus directives; both work without OpenCode. Built-in help separates these local commands from commands that need OpenCode.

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
    F --> K["OpenCode: optional websearch\n(answer, joke, plan) → generate.text"]
    K --> L{"Action"}
    L -->|text commands| M["Validated result"]
    L -->|дело| N["JSON task → lease → append INBOX.md\n→ return anchor"]
    M --> O["Hex pastes into focused field"]
    N --> O
```

- **Hex** runs the QuickJS launcher in [`../hex/hex.config.js`](../hex/hex.config.js), which starts Node with JSON on stdin (fixed executable and arguments, no shell, no dictated text in process arguments). See the [Hex integration README](../hex/README.md) for launcher, settings template and restore details.
- **OpenCode** is never launched or restarted by Nuka. `opencode.mjs` reads the running service registration, probes `/api/info` for process identity, then shares one end-to-end deadline across discovery, optional `POST /api/websearch` calls, and the stateless `POST /api/experimental/generate/text` call (plus one fallback attempt only for a verified provider/model failure). No agent session or shell/file tool is created; `действуй/стоп` only return text for the focused chat, and local templates (`стоп`, `взбодрись`, `сильно взбодрись`, bare `действуй`) make no model call at all.
- **Web-grounded commands.** `отвечай` normalizes the dictated question into a search query in local code, sends up to 5 bounded sources and the local date/weekday/time/timezone as JSON data to Sol High, and filters citations afterwards so only supplied source URLs remain; if search fails or finds nothing, the model answers from its own knowledge. `план` uses the same best-effort search/source selection to enrich an inline draft into an assignment for another planning agent; clipboard drafts are never sent to the search provider automatically (they stay in the generation prompt only); sources and the draft are JSON data in the prompt. `анекдот` runs two searches in parallel (a `site:anekdot.ru` query and a broad «анекдот …» query), filters results to a curated allowlist of popular Russian joke sites, deduplicates mirror pages by canonical source ID, strips link markup (Markdown inline/image/reference links with nested labels or relative destinations, HTML anchors/images, URL and email autolinks, bare URLs and email addresses) from candidate text and from both joke and thought replies, interleaves and bounds candidates, and asks Sol High for `{"kind":"joke"|"thought","text":"…"}`. A `joke` reply is accepted only when it matches candidate text verbatim (ignoring punctuation and case) with a meaningful length; the returned text is the matched source excerpt, never the model's Markdown wrapper or a link. Otherwise the command fails closed. A `thought` reply is accepted as the fallback after link stripping and a final link-markup guard. `что от меня хотят?` also receives the local date/weekday/time/timezone for relative deadlines.
- **Budgets:** the Node helper gets 27 s, its parent `execFile` 29 s, and the Hex transform 30 s. Each web search is capped at 6 s and reserves up to 10 s of the remaining shared deadline for generation, so one stalled search cannot starve the other candidate or the fallback answer.
- **Lazy URL dependencies:** `ipaddr.js` is imported only on the URL branch, and Turndown/LinkeDOM only inside the conversion worker, so ordinary dictation and plain-text fetches do not load HTML conversion dependencies in the parent process.

## Security model

| Boundary | Control |
|---|---|
| Eligibility | Only `context.source === "dictation"` with a non-empty foreground `context.application`; API text, typed text and raw hotkey bypass the pipeline. |
| Clipboard | Read only for the exact argument `буфер` (literal text for `as is`/agent drafts), via fixed PowerShell 7 `Get-Clipboard -Raw`, 1.5 s timeout, buffered stdout capped, content never logged. `сохрани` reads current clipboard text/bitmap automatically for that note; `дело буфер` also accepts a clipboard bitmap. Bitmap extraction uses fixed STA PowerShell writing a private temp PNG, removed immediately after reading. |
| URL shape | HTTP(S) only, no username/password, standard ports 80/443, single trimmed URL, max 4,096 characters. |
| SSRF | Every DNS answer must be public unicast IPv4/IPv6 (IPv4-mapped IPv6 checked); connection is pinned to the validated IP through a custom `lookup`. |
| Redirects | Handled manually, max 3, each hop revalidated, HTTPS → HTTP downgrade rejected. |
| Response | Page fetch: 2 MiB body cap (declared and streamed), 5 s total fetch budget including DNS, only HTML/XHTML/plain text/Markdown, no JavaScript execution. Media fetch: allowlisted raster image/PDF/video types, 15/25/50 MiB caps, 15 s budget, SVG rejected, same DNS pinning and redirect checks; only fixed `assets` directory writes with sanitized content-hash names. |
| Conversion | Inert Linkedom DOM cleanup + Turndown in a worker that is terminated when the deadline expires; final Markdown capped at 20,000 characters. |
| Prompt boundary | Page, clipboard, web-search snippets and candidate jokes are JSON-encoded data; re-routing page text is impossible; task fields are stripped of HTML/links and Markdown-escaped before append. |
| Web search | Only `отвечай`, `анекдот` and inline `план` call OpenCode's configured search provider (clipboard `план` drafts skip search); queries strip URLs/emails/token-like strings and are bounded, raw joke snippets over 8,000 chars are skipped before link parsing, retained snippets are capped at complete-word boundaries when possible (≤1,500 chars ×10 for jokes, ≤1,200 chars ×5 for answers) with mid-word cutoffs rejected during grounding, joke candidates must belong to the curated Russian joke-site allowlist, malformed residual link markup is rejected before deduplication, link markup is stripped (labels kept) from candidates and both joke/thought replies before a fail-closed link guard, joke grounding requires word boundaries, citation URLs are kept intact up to 2,048 chars and longer ones are omitted, and each search is capped at 6 s with a generation reserve. |
| Output | Model output is validated (1–8 concatenated RGI emoji graphemes for both `смайл` and `смайл история` after trimming surrounding whitespace; standalone RGI emoji and joined sequences pass through locally without a model call; single visible non-whitespace grapheme for Unicode, rejecting zero-width, default-ignorable and combining-only characters; task JSON with sanitized tags; save-raw JSON with minimal text/tags; strict JSON grounded in candidate text for jokes, returning the plain verbatim source excerpt without model Markdown or links; non-empty text); `as is` removes all final punctuation; answer citations are limited to supplied source URLs and reference/unknown links collapse to plain labels; accepted text up to `MAX_INPUT_CHARS` is sent in full, without silent 4,000-character truncation; provider error bodies are never shown — failures are classified as timeout, unavailable service, model error or invalid reply. |
| Inbox | Kernel-managed exclusive named-pipe/abstract-socket lease held by the writer and released on process death, append-only write, unique anchor selection inside the critical section; `INBOX_RAW.md` uses the same lease and appends after validation, never logging note content. |

### LinkedIn/HR style

`Ну-ка, LinkedIn …` produces a plausible corporate post you could genuinely send to a manager, colleagues or other people: serious, polished and pompous, with short dramatic lines, emojis, hashtags, and English business words even where Russian equivalents exist — not only IT terms, but marketing, HR and startup buzzwords (`alignment`, `stakeholders`, `impactful`, `ownership`, `deliverables`, `roadmap`, `branding`, `storytelling`, `engagement`, `value proposition`, `seamless`). It is not satire or mockery; it preserves the original fact and does not invent concrete achievements or numbers. The reverse command `Ну-ка, по-русски …` translates foreign text into Russian, explains what the jargon and fresh anglicisms actually mean in plain Russian, and flags empty promises or missing substance. Speech variants `по русски` and `порусски` are accepted too; `объясни` remains an undocumented alias for previously learned phrases.

## Repository layout

```text
../hex/                       Hex-side launcher, settings template, deploy/restore scripts and tests
app/
  nuka/
    bridge.mjs               stdin JSON → command → stdout JSON entrypoint
    models.json              Primary and optional fallback model references per profile
    tags.mjs                 Tag/emoji sanitizer shared by INBOX tasks and raw notes
    routing/
      route.mjs              Prefix/action parser, aliases, multiword and local routes
      emoji.mjs              Shared 1–8 RGI emoji sequence validator
      cleanup.mjs            Short inline/as-is cleanup post-processing
      prompts.mjs            Prompts, local directive templates and exact model references
    opencode/
      opencode.mjs           Service discovery, one generation, optional websearch
    inputs/
      argument.mjs           PowerShell clipboard text/bitmap reader
      http-url.mjs           Pure HTTP(S) URL classification shared by cleanup/raw notes
      media-types.mjs        Pure media-type allowlist, extensions and size caps
      assets.mjs             Fixed assets folder writer with safe content-hash names
      web.mjs                SSRF-safe page and media fetch, DNS pinning, redirects, limits
      convert.mjs            Inert HTML cleanup and Markdown conversion
      html-worker.mjs        Deadline-cancellable conversion worker
    commands/
      joke.mjs               Joke-site allowlist, queries, candidate filtering
      research.mjs           Answer query and source selection for web-grounded answers
      save-raw.mjs           INBOX_RAW timestamp, URL/description formatting and JSON parsing
    inbox/
      inbox.mjs              Task JSON validation, kernel lease, unique anchor, INBOX append
config/
  README.md                  Safe configuration assets overview
  opencode/
    README.md                How to merge without losing personal OpenCode config
    opencode.template.json   DeepSeek reasoning variants + websearch selection
eval/
  README.md                  Synthetic-only prompt evaluation rules
  synthetic-cases.mjs        Observable invariants for the main commands
  injection-cases.mjs        Inert synthetic prompt-injection corpus for tests
  run-live-eval.mjs          Manual runner (--offline routing check or live OpenCode smoke eval)
tests/
  bridge.test.mjs            Commands, routing, buffer, failures, Unicode/emoji, task lease, transport
  argument-web.test.mjs      Clipboard, URL rules, SSRF, redirects, limits, worker, IP pinning
  joke.test.mjs              Joke queries, site allowlist, candidate bounds, search/fallback flow
  research.test.mjs          Answer query, source bounds, citation filtering and buffer flows
  save-raw.test.mjs          Tags, timestamps, URL extraction, raw note format and append lease
  assets.test.mjs            Media types, safe asset names/writes and task attachment escaping
  integration.test.mjs       Real temp INBOX/INBOX_RAW/assets flows for images, media URLs and tasks
  config.test.mjs            OpenCode template and secret-key checks
  eval.test.mjs              Synthetic eval fixture integrity and offline runner checks
  prompt-injection.test.mjs  JSON prompt boundaries, no re-routing, citation/link guards, no secret leaks
eslint.config.mjs            Dependency-free ESLint rules
package.json                 Test/lint/check scripts
```

## Requirements

- Windows with current stable **Hex** (verified with `3.9.1`, no version pin) using local `GigaAM-Dev Q8_0`, `Verbatim`, Spoken Symbols/Formatting and local API processing enabled.
- A running current **OpenCode** service (`2.6.7` verified; Nuka uses the loopback HTTP API, not a version-specific client).
- **Node.js** 26.15.1 and **PowerShell 7** available in `PATH` (`node`, `pwsh`; verified with Node.js 26.15.1 and PowerShell 7.7.1).
- **pnpm** available for dependency installation. The URL/`буфер` dependencies are declared in `nuka/package.json` and pinned in `nuka/pnpm-lock.yaml`: `turndown@7.2.5`, `linkedom@0.18.15`, `ipaddr.js@2.5.0`.

`app/nuka/inputs/web.mjs` imports `ipaddr.js` for address validation, while `app/nuka/inputs/convert.mjs` imports `turndown` and `linkedom` only inside the conversion worker, so plain-text fetches do not load HTML dependencies in the parent process. `nuka/package.json` and `pnpm-lock.yaml` are deployed with the helper and production dependencies are installed in a staging directory before publishing. The OpenCode transport no longer imports `@opencode/client`; `app/nuka/models.json` holds primary and optional fallback model references.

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

`none` maps to `thinking: disabled` and is required by cleanup, task formatting and Unicode-symbol lookup.

## Setup

1. Make sure **pnpm** is installed (`pnpm --version`). No global packages are required: the deploy script installs the pinned production dependencies in staging via `pnpm install --prod --frozen-lockfile --ignore-scripts`.

2. Deploy the launcher and helper modules. From the repository root (`C:\opt\zi_infra\MagicOpenCode`), let the script copy the Hex QuickJS launcher (`hex/hex.config.js`), the `nuka/app/nuka/` helper tree, `nuka/package.json` and `nuka/pnpm-lock.yaml` into `%USERPROFILE%\.config\hex\`, install dependencies in a temporary staging directory, and publish only after verification:

   ```powershell
   node hex/scripts/deploy-hex.mjs --dry-run   # preview paths and file count
   node hex/scripts/deploy-hex.mjs             # stage/install/verify, then backup and publish
   ```

   The script rewrites `NODE` and `HELPER` for your machine. `NODE` defaults to `node` from `PATH`; pass `--node <path>` to pin a specific executable. If you prefer to keep code only in this clone, point `HELPER` in `%USERPROFILE%\.config\hex\hex.config.js` at `nuka\app\nuka\bridge.mjs` inside the clone instead of copying the helper tree (this is what the checked-in launcher template does); then run `pnpm install --prod --frozen-lockfile --ignore-scripts` in `nuka/` once.

3. Restore Hex settings:

   ```powershell
   node hex/scripts/restore-hex-settings.mjs --dry-run   # validate the 124-rule template only
   node hex/scripts/restore-hex-settings.mjs             # backup settings.json, apply, verify readback
   ```

   The template in `hex/settings.template.json` enables `nuka-voice` for Global, disables `labs.voice_prompt`, keeps `Verbatim` + spoken formatting/symbols, sets Right Shift and Ctrl+NumPad 1, and restores the global replacements. It does not contain API keys or overwrite unrelated settings. See the [Hex integration README](../hex/README.md).

4. Merge OpenCode settings: merge `providers.deepseek` and `websearch` from [config/opencode/opencode.template.json](config/opencode/opencode.template.json) into `%USERPROFILE%\.config\opencode\opencode.json` (back it up first; keep your personal agents, plugins, permissions, MCP servers and credentials). Configure the OpenAI/Sol provider and a web-search provider key in OpenCode — credentials are never stored in this repository. See [config/opencode/README.md](config/opencode/README.md).

5. Finish in Hex:
   1. Click **Allow** in Hex → Output the first time a new config hash asks for permission to run programs.
   2. Select the locally installed model (`GigaAM-Dev Q8_0`) in Hex.
   3. Verify: `hex commands check` → `1 transformation`.

The default task file is `C:\DOC_APR\ya\PLAN\INBOX.md`; change `INBOX_PATH` in `app/nuka/inbox/inbox.mjs` for another vault.

### Restoring from Git on a clean machine

Everything needed to restore Nuka is either installed separately (Hex, OpenCode, Node.js, PowerShell 7, pnpm), kept in this repository (`nuka/app/`, `nuka/package.json`, `nuka/pnpm-lock.yaml`, `nuka/config/`, `hex/`), or supplied by you as local credentials/data. API keys, OAuth tokens, OpenCode MCP `Authorization` headers, Hex's generated `local-api.json` and the `INBOX.md` contents are intentionally not in Git.

## Development

Run from `C:\opt\zi_infra\MagicOpenCode\nuka`:

```powershell
pnpm test
pnpm lint
node --check app/nuka/bridge.mjs
```

Or directly:

```powershell
node --test tests/bridge.test.mjs tests/argument-web.test.mjs tests/joke.test.mjs tests/research.test.mjs tests/save-raw.test.mjs tests/assets.test.mjs tests/integration.test.mjs tests/config.test.mjs tests/eval.test.mjs tests/prompt-injection.test.mjs
node eval/run-live-eval.mjs --offline   # routing/model checks without model calls
biome lint app tests scripts eval
eslint app tests scripts eval
```

For a manual live prompt evaluation against running OpenCode (synthetic phrases only): `node eval/run-live-eval.mjs [--only <case-id>]`.

Current verification: **147/147 tests passing**, Biome and ESLint clean, syntax checks pass. Strict TypeScript checks pass for pure routing/prompt/tag/save-raw/joke/research/search-query/temporal/media-type modules; check command: `tsc --noEmit --allowJs --checkJs --strict --target esnext --module nodenext --moduleResolution nodenext --resolveJsonModule --skipLibCheck app/nuka/routing/prompts.mjs app/nuka/routing/route.mjs app/nuka/routing/emoji.mjs app/nuka/routing/cleanup.mjs app/nuka/routing/temporal.mjs app/nuka/tags.mjs app/nuka/commands/save-raw.mjs app/nuka/inputs/http-url.mjs app/nuka/inputs/media-types.mjs app/nuka/commands/joke.mjs app/nuka/commands/research.mjs app/nuka/commands/search-query.mjs` (exit 0; not part of `pnpm check`).

## Current scope and limitations

- Implemented commands are exactly those listed above and in built-in help. `почисти`/`почистить`/`очисти`, `объясни`/`объяснить`/`объясняй` and all accepted speech variants are listed in `Ну-ка, команда`; `юникод` is accepted as a speech-friendly spelling of `Unicode`.
- Translation is Russian → English; `по-русски` handles the reverse direction and explanations.
- Nuka does not run OpenCode agent sessions or shell/file tools. Text commands use stateless `generate.text`; `отвечай`, `анекдот` and `план` additionally use OpenCode's configured `/api/websearch` endpoint; URL fetching, clipboard reading and `INBOX.md`/`INBOX_RAW.md` writing are local, audited code. `действуй` and `стоп` return chat text only and cannot start or cancel an agent; local directives make no model call, while `as is` is model-backed (its “literal” clipboard policy only disables page fetching).
- `отвечай`, `анекдот` and `план` depend on the search provider configured in OpenCode (Exa in the verified setup) and its quota; without search results they gracefully fall back to model knowledge, a wise thought or an unenriched planning brief. Web sources are never fetched directly by these commands — they see only bounded snippets returned by the search provider.
- `смайл` and `смайл история` share one validator for 1–8 concatenated RGI emoji graphemes (for example `🐈‍⬛`); both trim surrounding whitespace consistently and reject prose, inner separators, non-RGI ZWJ sequences, standalone modifiers and out-of-range counts. Standalone complete emoji, including joined sequences, remain local without a model call. Unicode validation accepts exactly one non-whitespace grapheme cluster with a visible base and rejects plain ASCII letters/digits plus invisible format, default-ignorable and combining-only characters (including U+200B and U+3164).
- For `анекдот`, a joke that cannot be grounded verbatim in the fetched search snippets is rejected with the standard command-failure message; the model is not asked to retry. The fallback wise thought is model-generated and its attribution is not independently verified.
- Provider latency varies (typically ~0.5–2 s for thinking-disabled cleanup); `отвечай`, `анекдот` and `план` add a search round trip. OpenCode may internally retry a provider request during overload, which Nuka does not control.
- `сохрани` analyzes and minimally cleans speech through the fast model, reads the clipboard automatically as an explicit exception, keeps non-media links literal, and fetches only to detect/save allowlisted media into `assets`; automatic link descriptions are not generated. `дело` reads clipboard media only with explicit `буфер` (or scans inline media URLs).
- Prompt quality audit and further prompt experiments are intentionally postponed until the core feature set is complete.
