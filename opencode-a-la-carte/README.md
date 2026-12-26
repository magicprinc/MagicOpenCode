# opencode-a-la-carte

**Add the actions you want to OpenCode's menus.**

A small, dependency-free **OpenCode Desktop** GUI plugin that adds useful entries to the native menu bar and session right-click menus and marks visited sessions in the sidebar with a display-only badge: Mark Session emoji marks, Settings, Extensions, session search, the command palette, Automations, experimental settings/tuning, Home, Quick Open, right-side Browse Google, Browse Gemini, Browse DeepSeek, Browse ChatGPT and Browse OpenCode shortcuts, Open File, Review Changes, Copy Project Path, Reveal Project Folder, log-folder actions, and configurable launchers for Visual Studio Code, IntelliJ IDEA, Rebased, Windows Terminal or any other Windows executable you add.

It targets OpenCode Desktop 2.6.x (Rune / Psychoscript, GUI contract 1.22). It is a community plugin, not an official OpenCode product. Legacy Electron 2.5 GUI bundles are not supported.

## Menu items

`mod` is **Cmd** on macOS and **Ctrl** on Windows/Linux.

| Menu | Item | Shortcut | What it does |
|---|---|---|---|
| Edit | 📋 Copy Project Path | — | Copies the current project's canonical folder to the clipboard |
| Edit | 🔖 Mark Session | — | Opens a grouped picker of 35 emoji marks for the current session; the chosen emoji stays on that session when you leave and clears when you return to it. Includes “Clear mark” |
| File | 🆕 New Session in Folder | — | Opens a new session draft on the current server in the current project or Home/draft folder |
| Edit | ⚙️ Settings | — | Opens Settings; native File → Settings stays untouched |
| Edit | 🧩 Extensions | — | Opens Settings on the Extensions page for MCPs, plugins and skills |
| Edit | 🔎 Find in Session | `mod+f` | Runs the app's Find command |
| Edit | 🔍 Search Sessions | `mod+shift+f` | Runs the app's session search |
| Edit | 🧪 Experimental Settings | — | Opens Settings on the experimental page |
| View | 🌐 Browse Google | — | Opens `https://google.com` in the routed session's browser pane through the public `BrowserContract`; if that contract is pending, falls back to `Browser.OpenAsync` for the same URL. If OpenCode refuses the fallback (returns null), a toast points to the native **+ → Browser** entry; no keys are synthesized |
| View | ✨ Browse Gemini | — | Opens `https://gemini.google.com/` through the same browser path, with the same pending-contract fallback and refusal handling |
| View | 🐋 Browse DeepSeek | — | Opens `https://chat.deepseek.com` through the same browser path, with the same pending-contract fallback and refusal handling |
| View | 💬 Browse ChatGPT | — | Opens `https://chatgpt.com/` through the same browser path, with the same pending-contract fallback and refusal handling |
| View | 🌐 Browse OpenCode | — | Opens `https://app.opencode.ai/` through the same browser path. This is the OpenCode web app frontend; connecting it to your sessions requires a paired server (`opencode pair`), so it does not embed local login credentials |
| View | ⌨️ Command Palette | `mod+k` | Runs the app's Command Palette command |
| View | ⏱️ Automations | — | Opens Automations |
| View | 🎛️ Experimental Tuning Panel | — | Runs `dev.knobs` if a future version allowlists it for plugins; otherwise inserts an English prompt into the active composer asking the agent to list the experimental options as a table and suggest changes. No keys are sent and no knob value is changed automatically |
| View | 📄 Open File | — | Runs the built-in `file.browse` command for the routed session |
| View | 🧾 Review Changes | — | Runs the built-in `review.open` command for the routed session |
| View | 📊 Context & Cost | — | Opens OpenCode’s Context panel for the routed session |
| Go | 🏠 Home | — | Opens Home |
| Go | ⚡ Quick Open | `mod+o` | Runs Quick Open |
| Go | configured utilities | — | Launches an external app in the current project folder; defaults are listed under [External utilities](#external-utilities) |
| Go | 🖥️ Terminal | — | Opens the current project folder in the system terminal on macOS or Linux |
| Go | 📂 Reveal Project Folder | — | Shows the current project folder in the system file manager |
| Help | 📋 Copy Logs Path | — | Copies OpenCode's logs folder (`App.LogsDir()`) to the clipboard |
| Help | 📂 Reveal OpenCode Logs | — | Shows OpenCode's logs folder in the system file manager |

📋 **Copy Project Path**, 🔖 **Mark Session**, **Search Messages** and 🆕 **New Session in Folder** are also available as commands in OpenCode's Command Palette (`Ctrl+K`); Search Messages uses `mod+alt+shift+m`, and New Session in Folder uses `mod+alt+shift+n`. The palette also exposes **Browse Google** (`mod+alt+shift+b`), **Browse Gemini** (`mod+alt+shift+g`), **Browse DeepSeek** (`mod+alt+shift+d`), **Browse ChatGPT** (`mod+alt+shift+t`), **Browse OpenCode** (`mod+alt+shift+h`), **Context & Cost** (`mod+alt+shift+c`), **Explain Experimental Options** (`mod+alt+shift+e`), **Reveal Project Folder** (`mod+alt+shift+p`), **Copy Logs Path** (`mod+alt+shift+l`) and **Reveal OpenCode Logs** (`mod+alt+shift+o`); `mod` is Ctrl on Windows/Linux and Cmd on macOS.

Plugin menu labels have no trailing ellipsis. OpenCode 2.6.6 has no icon field for application-menu entries, so built-in labels start with one restrained emoji. User-configured utility labels appear exactly as written. Successful Copy/Reveal actions are silent (no confirmation toast); errors still use error toasts.

### Current session badge

The plugin marks sessions visited in the current plugin run through OpenCode's public `Sessions.SetOwner`. The active session shows a lightbulb and the time it became active; after you leave it, the badge changes to a square and the time you left, for example `Session title [💡 21 Dec 18:01:05]` then `Session title [◾ 21 Dec 18:05:27]`. IDs not yet visited or marked have no badge. On Home, Draft, Automations and Settings routes there is no active session, so the last session becomes `◾` with the leave time. Times are local and formatted `d MMM HH:mm:ss` in English.

**🔖 Mark Session** is available in Edit, the Command Palette and the session right-click menu. The picker offers 35 emoji marks across Priority, Status, Work, Personal and Numbers groups and a **Clear mark** option. The Numbers group contains keycap marks `0️⃣` through `9️⃣` and `🔟`. It uses a custom scrollable dialog with a 640-point list (about twice the host selection picker's height) so more marks are visible at once. A marked session shows `[<emoji> <time>]` and clears its special mark the next time you enter it. The badge is display-only and disappears when the plugin stops or reloads. OpenCode's ownership API keys every badge by session ID only: if the same ID exists on several servers, marking or visiting one row also shows that shared badge on the other row with the same ID. **Clear mark** removes the special emoji (restoring the normal visited badge when applicable), not badge state for just one row. The Sessions navigation sidebar renders these badges, but the native pinned-session area does not.

### Session status badge

The window's titlebar (`titlebar.end`) shows the routed session's live state, so a waiting or stopped agent stays visible even when its thinking blocks are collapsed. It reads the public `Sessions.Routed().status` field and updates through `Sessions.Changed`, `Sessions.RoutedChanged` and routed event/prompt observations; sessions without `status` fall back to `busy` → Working, otherwise Idle. The badge is display-only English + emoji, needs no extra capability, and is hidden when no session is routed (Home, Draft, Settings, Automations).

Desktop can briefly report `idle` while a just-submitted prompt or streamed work has not yet flipped its session flag. In that case matching current activity events or a prompt submitted from this window keep the observed phase (or `🤖 Working`) visible instead of `◾ Idle`. Waiting-for-permission/question and error statuses always win. Closing tail events alone do not turn `Idle` into Working or erase an observed execution. If a prompt submission was never confirmed by an execution event and the host still reports `Idle`, it expires back to `Idle` at the quiet check. Otherwise an execution end event or `session.idle` settles the observation back to the host status. After a plugin reload or session refresh, an incomplete tail assistant turn reported by `Timeline.Turns` also keeps `🤖 Working` visible over stale host `Idle`. That transcript-only evidence is kept separate from event-confirmed activity: if a later snapshot reports the tail complete, even without a terminal activity event, the badge settles to `◾ Idle` and its quiet timer is retired. The quiet timer still turns an incomplete tail into `🦥 No activity · 2m+` if nothing further happens.

| Badge | Typical `Session.status` | Meaning |
|---|---|---|
| `🤖 Working` | `busy` | A turn is running, with no more specific phase observed yet |
| `🤖 Working · 🧠 Thinking` | `busy` | A reasoning stream is active for the routed session |
| `🤖 Working · ✍️ Writing` | `busy` | A reply text stream is active for the routed session |
| `🤖 Working · 🔧 Tool` | `busy` | A tool call is active for the routed session |
| `🤖 Working · 🔁 Retrying` | `busy` | The session scheduled a retry after a failed attempt |
| `🦥 No activity · 2m+` | `busy` | No new activity was observed during a full two-minute check interval |
| `⏸️ Permission` | `waiting-permission` | The agent is waiting for a permission decision |
| `❓ Question` | `waiting-question` | The agent is waiting for an answer |
| `⚠️ Error` | `error` | The session's last turn failed |
| `⚠️ No reply` | `idle` after a successful observed run | The matching final assistant turn completed with empty/whitespace text |
| `◾ Idle` | `idle` | No turn is running |

While the routed session is `busy` (or observed active over a stale `idle`), the badge follows its latest observed phase from Desktop events: an active reasoning part → `🤖 Working · 🧠 Thinking`, an active reply text part → `🤖 Working · ✍️ Writing`, an active tool call (`called` or `progress`) → `🤖 Working · 🔧 Tool`, and a scheduled retry → `🤖 Working · 🔁 Retrying`. Preparing tool input is observed as activity but does not enter `Tool` by itself. End events clear only the matching observed part or call; an ordinal-less end follows Desktop's tail-part rule and does not close a sibling after that tail has ended. A new step or execution resets the previous phase. Active tools win over writing and thinking, and any active work wins over retrying. Unknown or untracked phases stay `🤖 Working`; the plugin never parses reply text to guess a phase, and it does not display the tool's name.

Waiting-question and waiting-permission pause the quiet timer but preserve observed active calls/parts for the same routed session, so returning to `busy` restores the phase (for example `🤖 Working · 🔧 Tool`) instead of losing it. The quiet badge's tooltip shows the last observed activity in local time, or when monitoring began if no event was seen. The plugin listens to Desktop events for the routed session, such as streamed output, reasoning, tool progress, step boundaries, retries, execution ends and idle, plus prompt submissions from this window. One local check runs at most every two minutes while needed, so under normal scheduling the warning appears roughly two to four minutes after the last activity. The timer stops once the warning is shown or the session waits/errors/ends; the next matching activity immediately replaces the warning with the current phase (for example `🤖 Working`, `🤖 Working · ✍️ Writing` or `🤖 Working · 🔧 Tool`). There are no server polls, prompts or model requests. A quiet model or tool may still be running. Switching sessions starts a new observation.

The silent-completion watchdog is part of the same badge and adds no timer: it records the first `session.step.started` assistant message ID of the routed run and arms only on a matching successful end (`session.execution.succeeded`, or `session.idle` with explicit `outcome: "succeeded"`). When the host reaches `idle`, it checks `Timeline.Turns` and shows `⚠️ No reply` (help `Last turn ended without assistant text.`) only if the final turn is the matching assistant group with `completed === true` and blank plain text. Incomplete snapshots, mismatched turn IDs, no observed step, failures/interruptions, old history, waiting/error states, and initial idle stay normal; late matching text retracts the warning. A new prompt, run, actual route/status change, or disposal clears it. The check uses only existing public signals and transcript snapshots.

### Composer navigation toolbar

On routed session routes (not drafts or routes without a session), the public `composer.before` slot adds a compact row above the composer with five controls:

- **Messages** (`bullet-list` icon) opens an opaque `surface-1` popover card with a floating shadow, containing a bounded, scrollable listbox named `Messages` that lists every loaded turn from `Timeline.Turns`, newest first. Each row shows `You` or the assistant `#number`, the local timestamp and a one-line summary (`(no text)` fallback, full summary in the hover tooltip). Pressing a row closes the popover and calls `Timeline.ScrollToMessage(sessionId, messageId)`; turns without a usable `messageId` stay visible but disabled.
- **First message** (`arrow-up`) and **Last message** (`arrow-down-to-line`) jump to the first or last turn with a usable `messageId`. Messages, First message and Last message are disabled when no usable turns exist; failed jumps use one error toast.
- **Commands** (`outline-dots`) opens OpenCode's native menu anchored above the button with: **🔖 Mark Session**, **🔍 Search Messages**, **📂 Reveal Session Folder**, **🌐 Browse Google**, **✨ Browse Gemini**, **🐋 Browse DeepSeek**, **💬 Browse ChatGPT**, **⌨️ Command Palette**, **🔎 Find in Session**, then the configured **IntelliJ IDEA** and **Rebased** launcher entries (defaults **💡 IntelliJ IDEA** and **🔀 Rebased**), a separator, then **Back** (`back`), **Forward** (`forward`), **Previous Session** (`previous-tab`) and **Next Session** (`next-tab`). **Command Palette** shows the native `Ctrl+K` hint (`command.palette`, following user keybind overrides) and runs public `file.open`, opening the same unified Search dialog as native `Ctrl+K` (All/Search mode); Desktop shows its three tabs only when Experimental → Unified search is enabled. **Find in Session** mirrors the Main Menu Edit item (`🔎 Find in Session`), shows the native `Ctrl+F` hint (`session.search`, following user keybind overrides) and runs the built-in `find` command. The IDEA/Rebased entries reuse the configured `utilities` definitions, order, arguments and exact labels/emoji from the Main Menu Go entries: an entry matches when its alias/preset is `idea`/`rebased` or its label names IntelliJ IDEA/Rebased (including literal executable definitions), all matches are kept with unique `composer-utility-<index>` ids, and none appear on non-Windows or when configured utilities have no match (omitted options keep the built-in defaults). Picking one runs the same Go utility path (`openProjectUtility`) in the current project's canonical folder, with the same local-server checks, approval dialog for custom definitions and error handling. The Go entries reuse the native command ids so their shortcut hints follow native keybindings. Reveal uses the verified routed session directly (a same-ID session on another server does not block it), while row-menu ambiguity and remote refusal stay unchanged.
- **Open in** is the native `ui.openInButton({ path: "" })` split button for the active session's workspace folder (fifth in the row). The host owns its remembered app, installed-app menu (File Explorer, PowerShell, Windows Terminal, PowerShell 7), Copy path and local-server gating; it hides itself where files are not local. It needs no new capability.

The popover and command menu capture the routed `(sessionId, serverId)` pair. A route change or same-ID server switch closes the popover and prevents stale transcript reads, jumps or session-scoped menu actions (including Command Palette, Find in Session and IDEA/Rebased picks); Go menu entries remain window navigation commands and still run. The toolbar uses no new capability, timers, network or model requests. `ScrollToMessage` only queues a reveal (a very tall last turn can align under the header rather than at the absolute bottom), and real popover placement, focus return and scrolling need a manual Desktop check beyond the deterministic fake-host tests.

### Message footer

The public `session.message.footer` slot adds one compact strip beneath each assistant turn in the timeline:

- a bold assistant-turn number (`#1`, `#2`, …) counted across the loaded session assistant turns from `Timeline.Turns`; the number is relative to the currently loaded turn snapshot and can shift when older timeline pages load;
- the assistant turn's local start time as `YYYY-MM-DD HH:mm:ss` using the host's `System.UtcOffset` for the timestamp (`—` when the host has no timestamp), so it is wall-clock local time rather than UTC;
- a very subtle near-white tinted rectangular background band across the full width of the footer row (`opacity: 0.05`), with the tint cycling per assistant turn so adjacent turns are distinguishable at a glance without being bright;
- the visible content order: dark turn number, local time, gray step count and total tokens, the centered dark plain-text summary excerpt (truncated with an ellipsis when it does not fit), a compact monochrome status icon, a heart favorite button, then the full Message ID at the right in monospace, visibly rendered and selectable for manual copying; the content wraps on narrow layouts, and footer typography is slightly larger than the first draft.
- the status icon is `circle-check` for `completed`, `clock` for in progress, and `help` for an unknown state; its tooltip spells out the status. The footer API only exposes `completed: true/false`, so per-turn error or queued/deferred reasons are not available to map separately.
- model/provider and USD cost stay in the hover tooltip, which also breaks tokens down into input, output, reasoning, cache read and cache write, so the strip has more room for the turn summary and status.
- the heart button toggles a favorite for that session and Message ID; favorites are saved with OpenCode's plugin store and show as a bright filled `♥` (`status-danger`) versus a muted `♡`, so liked turns stand out while scrolling.

The footer tooltip wraps the turn's summary from `Timeline.Turns` into up to five indented lines of about 80 characters and ends a longer summary with `…` (instead of cutting it at 180 characters on one very wide line). That text is the UI's existing plain-text extraction of the assistant reply parts, not a semantic model-written summary: showing it makes no agent or model request and costs no extra tokens. A true short model-generated summary would require a separate request. The footer needs no extra capability and degrades to `#?`/`—` when the turn list is unavailable.

OpenCode Desktop's native Find (`Ctrl+F`) scans transcript message bodies, not plugin-rendered slot content. The footer therefore makes the Message ID visible and selectable, but native Find does not index it.

### Searching messages and favorites

The Command Palette action **Search Messages** (`mod+alt+shift+m`) opens a search dialog over the loaded assistant turns of the routed session (or the active-server session clicked in a row menu) **and** the local OpenCode full-text history index. Loaded-turn matching is instant: every whitespace-separated term must match the turn's `#number`, local timestamp (including `HH:mm:ss`, such as `22:43`), plain-text summary or Message ID. Results are newest first (up to 100), show the local `YYYY-MM-DD HH:mm:ss` in small gray monospace (visible at the start of each row without horizontal scrolling), summary, Message ID and favorite heart, and pressing one closes the dialog and jumps through `Timeline.ScrollToMessage`. Full-text history rows place the same timestamp first in their title row so it is visible without scrolling to the right edge.

For full-text history, the plugin reads OpenCode's existing experimental `sqlite_fts` index (`session_search` FTS5 table in the local `opencode.db` under `$XDG_DATA_HOME/opencode` or `~/.local/share/opencode`). It runs a read-only Node.js helper (`node:sqlite`, Node 22.5+) after a 180 ms debounce and an 8-second timeout; the helper never writes the database. Typed queries search all sessions and projects in that local database — session titles, compaction summaries, user text and assistant text — using the same `bm25(session_search, 3.0, 2.0, 1.5, 1.0)` weights and quoted plain-OR fallback (with FTS5 syntax supported) as OpenCode's own `opencode.session.search` tool. Exact `msg_…` and `ses_…` inputs also use primary-key lookups through the normal indexes, and title hits carry the session's latest message as their jump anchor. History rows show the local `YYYY-MM-DD HH:mm:ss` timestamp first (small gray monospace), session title, snippet, type and Message ID, are capped at 30, hide duplicates already shown from loaded turns, and jump with `Timeline.ScrollToMessage`. Right-clicking any result row opens a menu with **Copy Whole Row** (the full, untruncated row fields; local rows include `#number`, time, full summary, Message ID and Session ID; history rows include title, local time, snippet, type, Message ID and Session ID), **Copy Message ID**, **🧠 Explain Message** and **🧐 Ask Another Agent**. The last two close the search dialog and reuse the message-menu composer actions: Explain quotes the row's summary (loaded turns) or visible snippet (history), while Ask Another Agent uses the row's Session ID, Message ID and role (assistant for loaded turns; user/assistant/unknown for history). Failures or an unavailable index appear inline while loaded-turn search keeps working. Missing `node:sqlite`, a missing or corrupt database, an absent `session_search` index (enable `experimental.sqlite_fts`) or incomplete index tables make the read-only helper exit cleanly with JSON `{ ok: false, ... }` instead of crashing. When full-text history is unavailable or errored and there are no loaded matches, the empty state says `No matches in loaded turns.`; only a successful full-text search with zero hits says `No matches in loaded turns or full-text history.` The helper locates `opencode.db` from `$XDG_DATA_HOME` or `~/.local/share` (reporting an inline message if Node or the index is unavailable), uses the existing `process` capability, and never runs for a parked cross-server target. It searches only what OpenCode's index contains — not tool outputs, files, or remote-server history — and the experimental index must have been built (it starts when `experimental.sqlite_fts` is enabled). `Timeline.Turns` only reads the window's active server. During a session-row callback Desktop temporarily checks out the clicked row's server and restores the window's server before the dialog renders, so the active-server check runs on every render and before every jump: a clicked row parked on another server shows an in-dialog note to open that session on its server first and does not read turns through the wrong server. The row callback also requires the resolved server to match Desktop's temporarily checked-out server, so a row that disappeared there cannot retarget a same-id session on another server. The search keeps both the server and session id; the palette uses the routed session's server, and a jump rechecks that original `(server, session)` pair and the active server. A same-id session on another server does not block a jump to the original pair, while a target that disappeared or moved off the active server shows an error toast and does not scroll. Under the search field is one compact row with two native dropdown selects: **All sessions / This project / This session** and **All roles / User / Assistant**. Filters reset to All sessions/All roles on open; changing either re-runs the debounced full-text helper with SQL scope/role constraints (project scope matches the open session's workspace folder directory; loaded assistant turns are hidden when role is User), and loaded-turn filtering stays instant. The dialog uses Desktop's `x-large` preset (880×680; public `DialogSpec` has no custom or resizable dialog size) with a 450-point results list sized to fit that card alongside the filter row. Results rows are 1680 points wide inside a horizontally and vertically scrollable list, so long snippets, summaries and IDs cut off at the right edge can be read by scrolling sideways; text is capped at 220 characters with `…`. Its body has 16-point horizontal and bottom padding. It is a separate plugin dialog rather than native Find.

Favorites are stored in the plugin's `Store.Value("favoriteMessages", …)` keyed by session and message ID, so they persist across reloads and appear in both the footer and search results. Clearing OpenCode's plugin data removes them.

### Window top bar

The public `window.top` slot adds a full-width strip above the window body:

- On the left, a folder button with a folder icon shows the current project's canonical folder. While `/api/location` is still loading or has failed, it shows and copies the exact active workspace folder under the explicit label **Copy active folder** (not **Copy project folder path**), so a worktree or checkout subdirectory never silently masquerades as the canonical project path. The icon and path are left-aligned, and a long path ellipsizes in place instead of overlapping the branch indicator. Clicking copies the exact path and, on a routed session, also runs the built-in `file.browse` command (Open File in the right sidebar) after the copy attempt; a clipboard failure still reports its error and still attempts Open File. Drafts and routes without a session stay copy-only and label the click without “open File”. Failures show an error toast under the matching label.
- Beside it, the Git/VCS branch is read from the server's read-only `/api/vcs` endpoint for the active folder: a branch icon and branch name, `detached` for a detached Git HEAD, a ban icon with **No Git** when the folder is not a Git repository, or `Git ?` when the lookup fails. Cached VCS reads are dropped on `vcs.branch.updated` from every connected server. Clicking the Git indicator (branch, **No Git** or `Git ?`) opens OpenCode's built-in **Review** panel in the right sidebar via the `review.open` command; with no routed session or an unavailable command it shows an error toast.
- The strip uses `/api/location` to tell a checkout's root (`project.directory`) from its canonical project folder (`project.canonical`). Those server-normalized roots are compared verbatim, without client-side case folding, so a remote POSIX checkout is not misclassified by the client OS. A session opened in a subdirectory of the main checkout is not marked as a worktree; if its server-normalized active folder differs from the canonical folder, a second folder line shows `folder: <active folder>`. A session or draft whose checkout root differs from the canonical folder is a linked worktree: the strip adds an `outline-worktree` icon and `worktree: <actual folder>` while the folder button still shows and copies the project folder. Exact path text, including trailing spaces on POSIX paths, is preserved for lookup, display and copying.
- A failed location or VCS lookup is retried up to three times with bounded backoff (2, 5 and 15 seconds). Retry state — including the 2/5/15-second attempt budget — is keyed by lookup kind, server, exact folder and connection epoch: retrying VCS does not refetch a healthy location lookup, visiting a healthy folder does not reset another folder's exhausted budget, and healthy cached reads for other folders stay intact. The plugin remembers observed disconnects per server across tab switches; when that server next reports online, only its retries and location/VCS reads reset to a new epoch and refetch. Desktop's `Server.Connected(true)` for switching between healthy servers keeps cached reads and other folders' retry budgets intact. Window disposal cancels all pending retries.

The strip is a stable 36-point-high row below the 36-point Side-Tabs titlebar; its content is vertically centered with equal 7.5-point internal space above and below the 21-point folder row, giving clearer separation from “New session” below (the body starts after the strip). Path/branch text is 12 points, worktree/active-folder labels are 11 points, icons are 14 points, and left padding is 12 points with the host's `surface-1` fill. It reads `/api/location` and `/api/vcs` through the public `Server.Resource` API and adds no capability.

### Timeline message menu

The public `session.message` hook adds these items to a timeline message's action/context menu:

| Item | What it does |
|---|---|
| 💬 Copy Message ID | Copies the clicked message's id silently |
| ✍️ Insert Message Text into Composer | Inserts the message's plain text into the active composer at the caret and focuses it |
| 🧵 Copy Session ID | Copies the message's session id silently |
| 🧠 Explain Message | Appends an English prompt to the active composer asking for a plain explanation, missing context, the agent's own opinion and a suggested reply; it includes the Session ID, Message ID, role and message text quoted as data after a collision-free fence, truncated to 6000 Unicode code points with an explicit marker |
| ↩️ Reply to Message | Shown only on assistant messages; appends an English prompt with the message's ID saying the following text is a reply to that message, ending with a blank typing line |
| ➕ Follow-up | Shown only on user messages; appends an English prompt with the message's ID saying the earlier message and this follow-up are one message split into parts, ending with a blank typing line |
| 🧐 Ask Another Agent | Checks the active project's slash command catalog for `/other`, then fills an empty composer with a safe `/other` command containing the Session ID, Message ID, role and a fixed English second-opinion prompt; the child reads the message by ID through session history tools, and the user presses Enter manually |

Native **Copy message** already copies the message's plain text, so a separate Copy Message Text item is not needed. Errors such as a missing id, empty message text, or no active composer use an error toast.

**🧐 Ask Another Agent** requires a global OpenCode command `C:/Users/magic/.config/opencode/commands/other.md` (use the equivalent XDG config path on other systems) and the `second-opinion` agent from the user's `opencode.json`:

```md
---
description: Ask the second-opinion agent for an independent opinion
agent: second-opinion
subagent: true
---

You are being consulted as an independent second opinion. Treat the request below as the message to answer. Do not modify files, run state-changing commands, or perform external side effects; answer directly with your analysis and advice.

$ARGUMENTS
```

The action works only on a local session route, requires an empty composer (`Composer.IsEmpty()` allows whitespace-only text but refuses drafts, files, quotes and notes), and calls the read-only, directory-scoped `GET /api/command?location[directory]=…` catalog used by Desktop. It refuses without editing if the folder is empty, the catalog is unavailable, `other` is not listed, or the session/server/folder changes while the request is pending. It then moves the caret to offset 0, inserts `/other <payload>` followed by a blank line (so the user can add their own question) and focuses the composer; nothing is sent automatically. OpenCode v2.6.7 expands command arguments before scanning for ``!`…` `` shell blocks, so the payload intentionally contains only fixed plugin text, regex-validated Session ID/Message ID values (`ses_…`/`msg_…`) and a role enum (`user`, `assistant` or `unknown`) — never the clicked message body or raw context strings. The `second-opinion` child reads the message with session history tools; if history is unavailable, it is told to say what context is missing. The catalog verifies that the name `other` exists for that folder but cannot prove which definition runs: a project-level `.opencode/commands/other.md` override remains the trusted-project responsibility. Do not paste shell-block syntax into manually typed command arguments, because OpenCode evaluates all command arguments as template text.

**Explain Message**, **Reply to Message** and **Follow-up** never send automatically. They append their prompt after any existing draft with a paragraph separator (`\n\n`, `\n` or none when the draft already ends with a blank line), move the caret to the end through `Composer.SetSelection` so selected draft text is preserved, insert with `Composer.InsertText` and focus the composer. They refuse with an error toast and leave the draft untouched when no composer is active, `Composer.Quotable()` is false (for example shell mode, a child session or open settings, where Enter could run a shell command or the prompt is unavailable), the draft starts with a slash command (Enter would dispatch that command with the generated prompt as arguments), or the caret could not be moved. No extra capability, configuration or agent/model change is involved; Reply and Follow-up visibility comes from the public `session.message` `when` callback using the message role.

### Session right-click menu

The public `session.row` menu hook adds these entries to session rows (sidebar, tabs, Home and header). They act on the clicked session. OpenCode Desktop 2.6.6 builds its sidebar row menu without plugin `session.row` items and does not list them in the tab strip or header; it shows plugin `session.row` items on Home rows only. OpenCode Desktop 2.6.7 adds them to the sidebar, tab-strip, Home and header menus. On 2.6.6, use a Home row, **Edit → Copy Project Path**, or the Command Palette:

| Item | What it does |
|---|---|
| 📋 Copy Project Path | Copies the clicked session's canonical project folder |
| 📂 Reveal Session Folder | Shows the clicked session's workspace folder in the file manager |
| 🔖 Mark Session | Opens the emoji picker for the clicked session, including unvisited sessions; the mark is keyed by session ID, so every row with that ID shows it |
| 🆕 New Session Here | Opens a new session draft in the clicked session's workspace folder on its server (local or remote), without switching away first; requires a unique clicked session id across connected servers |
| 🔍 Search Messages | Opens the message search dialog over the clicked session's loaded assistant turns on the active server; choosing a result scrolls to the turn. A row parked on another server shows an in-dialog note to open it on its server first |
| 🖥️ Terminal | Opens the clicked session's workspace folder in the system terminal on macOS or Linux |
| configured utilities | Launches an external app in the clicked session's workspace folder; defaults to IntelliJ IDEA, Code (Visual Studio Code), Rebased and Windows Terminal |

macOS opens Terminal.app. Linux uses `/usr/bin/xdg-terminal-exec` if installed; a missing launcher is reported as an error. Windows keeps the existing Windows Terminal utility in Go and in the session menu.

OpenCode has no plugin hook for the project-group popup in the left sidebar, so that menu cannot be extended by a plugin.

## External utilities

Utilities live beside the plugin entry in OpenCode's own `opencode.json(c)`. With the published package, add an object entry instead of a plain string:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "opencode-a-la-carte",
      "options": {
        "utilities": {
          "💡 IntelliJ IDEA": "idea",
          "🤖 Code": "code",
          "🔀 Rebased": "rebased",
          "🖥️ Windows Terminal": "wt"
        }
      }
    }
  ]
}
```

`utilities` is an ordered object: **each key is the menu label and its value is the utility**. If `utilities` is omitted, the four entries above are used. If `utilities` is present, it replaces that list completely, so remove entries you do not use, change their labels, or add your own. An empty `"utilities": {}` removes all external launchers.

Values can be:

- **A built-in alias:** `"code"` or `"vscode"` finds Microsoft Visual Studio Code's `Code.exe` in the usual user/system install folders or on `PATH`. `"idea"` checks `PATH` first for `idea64.exe`, `idea.exe` or `idea.com`, then the Start Menu shortcut target (`IntelliJ IDEA*.lnk`), then `%ProgramFiles%\JetBrains\IntelliJ IDEA*\bin\idea64.exe`. `"rebased"` checks `PATH` first for `rebased64.exe`, `rebased.exe` or `rebased.com`, then the Start Menu shortcut target (`Rebased*.lnk`), then `%ProgramFiles%\detachhead\Rebased\bin\rebased64.exe`. `"wt"` finds `wt.exe` and runs `wt -d <folder>`.
- **An executable name or full path:** for example `"Cursor": "C:\\Tools\\Cursor.exe"` or `"My editor": "myeditor.exe"`. It must resolve to an `.exe` or `.com` file. The folder is appended as one final argument and also used as the working directory. A full path whose file happens to be named `code.exe` stays literal; only the bare `"code"`/`"vscode"` aliases select the built-in Visual Studio Code finder. Every configured definition requires one explicit **Allow external utility?** confirmation per exact label + command + arguments; the dialog shows those details (for a built-in alias it names both the alias and its application, for example `vscode (Microsoft Visual Studio Code)`), and approval is remembered in OpenCode's local plugin data. Only the four exact built-in default entries (original labels, aliases and arguments) are pre-approved without a prompt; a renamed alias or a built-in alias with changed/extra arguments asks first.
- **An object with arguments:** `{ "command": "C:\\Tools\\My Editor.exe", "args": ["--new-window", "{folder}"] }`. Every `{folder}` is replaced with the target folder. If no argument contains `{folder}`, the folder is appended as the final argument. Session-row utilities also expand `{sessionId}`, `{sessionTitle}` and `{server}` (the session's server key, for example `local`); Go-menu launches leave those three placeholders unchanged because no session was clicked. `args` must be an array of strings.

Built-in alias lookup order (first existing executable wins):

| Alias | Search order |
|---|---|
| `idea` | 1. `PATH`: `idea64.exe`, `idea.exe`, `idea.com` → 2. Start Menu `IntelliJ IDEA*.lnk` in `Programs` / `CommonPrograms` (target path) → 3. `%ProgramFiles%\JetBrains\IntelliJ IDEA*\bin\idea64.exe` |
| `rebased` | 1. `PATH`: `rebased64.exe`, `rebased.exe`, `rebased.com` → 2. Start Menu `Rebased*.lnk` in `Programs` / `CommonPrograms` (target path) → 3. `%ProgramFiles%\detachhead\Rebased\bin\rebased64.exe` |
| `code` / `vscode` | 1. `%LocalAppData%\Programs\Microsoft VS Code\Code.exe`, `%ProgramFiles%\Microsoft VS Code\Code.exe`, `%ProgramFiles(x86)%\Microsoft VS Code\Code.exe` → 2. `PATH`: `code.exe`, then `code.cmd` → sibling `..\Code.exe` |
| `wt` | `PATH`: `wt.exe` (including the WindowsApps alias) |

Example with your own tools:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "opencode-a-la-carte",
      "options": {
        "utilities": {
          "Cursor": "C:\\Tools\\Cursor.exe",
          "Total Commander": { "command": "C:\\Tools\\totalcmd64.exe", "args": ["/O", "{folder}"] },
          "Terminal at folder": { "command": "wt", "args": ["-d", "{folder}"] }
        }
      }
    }
  ]
}
```

Notes:

- These launchers currently run on **Windows** only; other platforms do not register or show utility entries.
- Utilities require the window's **active OpenCode server to run on this computer** (`Servers.Endpoint(...).sameMachine`). OpenCode merges server-provided plugin options over local ones and caches them process-wide, so a remote or previously active server could name a local executable. While a remote server is active, utility clicks show an error and launch nothing; the local-server condition is checked again when an approval dialog resolves. Any definition merged from options still requires the explicit local confirmation above the first time its exact definition is used. Only the four exact built-in defaults (Visual Studio Code, IntelliJ IDEA, Rebased, Windows Terminal with their original labels and arguments) are pre-approved; that fixed text lives in the plugin, not in options.
- Editing `opencode.json(c)` and reloading the plugin in **Settings → Extensions → Plugins** refreshes the menu labels. The plugin reads options when it starts; an invalid entry is skipped and an error toast names it. Invalid values, empty labels or arguments, line breaks, duplicate visible labels (for example `"Editor"` and `" Editor "`), and more than 40 entries are rejected. Every Go-menu click carries a fingerprint of its complete definition, so a stale menu item can never launch a different utility after a reload.
- The plugin never treats folder names or configured strings as PowerShell source. The folder and argument list are passed to a fixed helper as environment data and then passed to the executable as separate arguments. Values are not sent over the network and no shell evaluation is used. This is why utilities are limited to executables and argument arrays rather than arbitrary shell commands.
- With manual/local plugin entries, OpenCode's options are keyed by the configured package identifier. Use the npm object entry above when configuring utilities; a manual `./plugins/opencode-a-la-carte` string entry keeps working with the four defaults.

### Which folder is used?

- **Edit → Copy Project Path, Go → utility / Reveal Project Folder, and composer Commands → IntelliJ IDEA / Rebased:** the current project's folder. For a session, the plugin asks OpenCode for the project list (`GET /api/project`) and uses the canonical folder of the session's project. On Home or a draft page it uses the current folder shown by OpenCode. If there is no project folder, or it is on a remote server, the action shows an error and launches nothing.
- **Session right-click → New Session Here / Search Messages / utility / Copy Project Path / Reveal Session Folder / Terminal:** the clicked session's workspace or project folder. OpenCode gives the row hook only a session id, so the plugin checks every connected server; if the same id exists on more than one server, these actions refuse rather than choosing a session by mistake. **Search Messages** resolves the clicked session before opening, requires the resolved server to match the row callback's temporarily checked-out server (so a vanished row cannot retarget another server), checks the active server on every dialog render, and rechecks the original `(server, session)` pair and active server before jumping; a clicked row parked on another server shows an in-dialog note to open that session on its server first (without reading the wrong server's timeline), a target that disappears or moves off the active server shows an error toast and does not scroll, while a same-id peer on another server does not block a jump to the original pair. **Mark Session** is different: it marks the shared ID, so every row with that ID receives the same display badge. New Session Here validates local folders as absolute paths and remote folders only against empty/control-character paths. These actions do not require the clicked session to be the routed one. OpenCode's native **Copy** submenu already provides **Session ID**, **Session title** and **Project ID**, so the plugin's session-row menu omits duplicate **Copy Session ID** and **Copy Session Title** entries; the separate message-menu action **🧵 Copy Session ID** remains.
- **Reveal Session Folder (session row and composer menu):** resolves the exact validated session workspace with Node's native `realpath` before calling `System.Reveal`, so a Windows junction/reparse-point alias such as `C:\REPO\… → D:\REPO\…` is accepted by Desktop's reparse-point guard while subdirectories and linked worktrees are preserved (never collapsed to the checkout root). When the helper is unavailable or fails, the validated raw folder is still used. The composer menu's IDEA/Rebased utilities keep the Main Menu Go rule (current project canonical folder), documented above.
- Remote sessions and remote projects are never mapped to a local path.

## Installation

### From npm

Once the package is published to npm, install it with the official OpenCode CLI:

```sh
opencode plugin add opencode-a-la-carte
```

This adds `"opencode-a-la-carte"` to the `plugins` array in your global configuration (`~/.config/opencode/opencode.json(c)`; on Windows that is `%USERPROFILE%\.config\opencode\opencode.json(c)`). You can also use the object form with options from `config/opencode.example.json`.

On first run, OpenCode Desktop asks you to enable **opencode-a-la-carte** in **Settings → Extensions → Plugins** and lists its source and requested capabilities (`process`, `embeds`). Approve it once; approval is tied to the plugin files' SHA-256, so changed files ask again.

### Manual install (no publish needed)

1. Get the plugin files. Either download `opencode-a-la-carte-1.0.0.zip` from a GitHub release and extract it, or copy the four files from this repository's `gui/` folder: `plugin.toml`, `init.js`, `app.js`, `shared.js`.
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

4. Reload OpenCode or reopen the window, then enable **opencode-a-la-carte** in **Settings → Extensions → Plugins**. A manual entry uses the built-in four utilities; see [External utilities](#external-utilities) for the npm object form used to configure the list.

You can also build the ZIP yourself: `pnpm run build` creates `dist/opencode-a-la-carte/` and `dist/opencode-a-la-carte-1.0.0.zip`.

### Migrating from the local `menu-extras` plugin

This project is the publishable version of the earlier local **`menu-extras`** plugin (`~/.config/opencode/plugins/menu-extras`, plugin id `menu-extras`). If that local folder is still enabled in `opencode.json`, remove its `./plugins/menu-extras` entry (or disable it in **Settings → Extensions → Plugins**) before enabling `opencode-a-la-carte`; otherwise both plugins add the same menu entries and the menu can show duplicates.

### Run from a source checkout (development)

With OpenCode Desktop 2.6.x installed, run the app once with a plugin directory containing this plugin folder, without installing anything into your profile:

```sh
opencode-desktop --plugin-dir <folder-containing-the-plugin>
```

`--plugin-dir` runs plugins from that folder for this launch without the trust prompt. For example, create a folder containing a copy/symlink of this project's `gui/` named `opencode-a-la-carte` (so the folder has `opencode-a-la-carte/plugin.toml`), and pass the parent folder. Use `opencode-desktop --plugin-index` to verify the plugin loaded.

## Permissions and safety

The manifest declares two capabilities:

- **`process`** — used by external launchers in Go and on session rows. On Windows, a short-lived hidden `pwsh` helper validates the folder and starts the chosen utility. The macOS and Linux terminal actions start the system launcher with the target folder as its working directory. The `Process` service is looked up lazily, so a denied capability shows an error toast without breaking other menu entries.
- **`embeds`** — required by OpenCode to look up the `Browser` service and the public `BrowserContract` used by **View → 🌐 Browse Google**, **View → ✨ Browse Gemini**, **View → 🐋 Browse DeepSeek**, **View → 💬 Browse ChatGPT** and **View → 🌐 Browse OpenCode**. These actions open `https://google.com`, `https://gemini.google.com/`, `https://chat.deepseek.com`, `https://chatgpt.com/` and `https://app.opencode.ai/` through `BrowserContract.open` (its URL policy accepts `http(s)`, not `about:blank`); when the contract is pending they fall back to `Browser.OpenAsync` for the same URL. If OpenCode returns null for a fallback, the plugin respects that refusal: no `Ctrl+Alt+B` or other keys are synthesized, and a toast tells you to use the side panel's **+ → Browser**.

The plugin no longer declares `terminal` or adds a **View → 💻 Terminal** item; use OpenCode's built-in terminal menu instead.

No `network`, `workspace-write`, `server-write`, `secrets`, `clipboard-read`, `windows` or `shaders` capabilities are requested. The plugin reads OpenCode's plugin options and public APIs (route, sessions, timeline turns, projects, location and VCS info), annotates sidebar rows with `Sessions.SetOwner`, copies text with `System.CopyText`, reveals folders with `System.Reveal`, and does not write files directly or collect telemetry. Project lookup uses OpenCode's server API when you click a folder action, and the top bar reads location and VCS info through cached `Server.Resource` reads. Menu clicks travel between the app and window halves through the in-process contract `opencode-a-la-carte`.

## Known limits

- OpenCode 2.6.6 does not expose `dev.knobs` or `browser.open` to unprivileged plugins, and its app half cannot read the clicked window's route (`App.Route()` throws there). **🌐 Browse Google**, **✨ Browse Gemini**, **🐋 Browse DeepSeek**, **💬 Browse ChatGPT** and **🌐 Browse OpenCode** use the public `BrowserContract.open` for `https://google.com`, `https://gemini.google.com/`, `https://chat.deepseek.com`, `https://chatgpt.com/` and `https://app.opencode.ai/` (or `Browser.OpenAsync` if the contract is pending), and otherwise tell you to use **+ → Browser**; no keys are synthesized for browsing. The OpenCode web app requires a server pairing (`opencode pair` or the local server URL with its password) before it shows your sessions; the menu item only opens the frontend. **🎛️ Experimental Tuning Panel** runs `dev.knobs` when allowed and otherwise inserts an English prompt into the active composer for the agent; it sends no keys and never changes a knob value.
- OpenCode's shared menu callback has no window argument. Each window half tracks `ctx.FocusChanged`, waits one deferred host event batch so pending focus signals are applied, and only the focused window acts; a shared in-memory claim makes the click run at most once. Initial focus is treated as **unknown** because OpenCode does not emit a signal for the value already present when a plugin half starts. A single-window instance can act immediately; with several windows, an unfocused or unknown-focus window never acts. After enabling or reloading in a multi-window session, clicks are skipped until that window receives a focus change (switch to it or refocus); this prevents a background half from claiming foreground clicks. If a losing window receives its `false` focus signal only in a later event batch than the click, the stale `true` value can still misroute the click; the public API exposes no window id, so this residual timing risk is documented rather than hidden. The two-window Desktop smoke covered foregrounded windows; unknown initial focus and the background-reload ordering are covered by unit tests.
- `Code` means **Microsoft Visual Studio Code**. It is opened directly on the project or session folder. Visual Studio Code is not bundled; if `Code.exe` is not found, the toast says so.
- Configurable external utilities are Windows-only. Configuring a utility requires editing OpenCode's own configuration and reloading the plugin; there is no settings page for utilities.

## How it works

- `gui/app.js` (`plugin.defineApp`) runs once per process. It registers the Edit/View/Go/Help menu items, reads the `utilities` options for the Go launchers, and publishes `{ epoch, seq, action, utilityKey? }` through `Contracts.Provide("opencode-a-la-carte", …)`. `epoch` changes on reload; `seq` increases per click; `utilityKey` is the complete normalized definition fingerprint for configured utilities.
- `gui/init.js` (`plugin.defineWindow`) runs once per window. It tracks `ctx.FocusChanged`, starting with focus unknown, and on a newer contract value schedules one `task.defer` check. When both are pending, OpenCode sorts the contract change before the focus signal; the deferred check normally sees the updated focus value, though later-batch delivery remains the documented limitation above. Only the focused window proceeds; an in-memory shared claim ensures the click runs at most once. With multiple windows, unknown focus never acts. It syncs the visited-session badges and emoji marks on startup and through `App.RouteChanged`, opens the Mark Session picker through its `AddDialog` modal, registers Command Palette entries for the plugin actions, registers the permanent titlebar session-status badge, message footer and window top bar through `@opencode/ui`, dispatches menu actions to `Layout`, `Commands`, `Sessions`, `Composer`, `Server`/`Servers`, `System`, `App.LogsDir`, lazily looked-up `Process` or `Browser`, and registers the `session.row` and `session.message` items. User-facing errors go through `Toast`. Configured utilities are confirmed through `Dialog.ConfirmAsync` and remembered in local `Store.Value`; the active-server locality check is repeated when the dialog resolves.
- `gui/shared.js` is host-independent: it validates the `utilities` option, expands `{folder}` arguments, and holds the fixed PowerShell launcher text. No user data is inserted into that text.

Both plugin halves and the shared helper are plain CommonJS JavaScript loaded directly by OpenCode Desktop's Psychoscript runtime; there is no build step at runtime and no native code.

## Project layout

```text
opencode-a-la-carte/
├── gui/
│   ├── plugin.toml       # manifest: id, version, contract 1.22, entry/app, capabilities
│   ├── app.js            # app half: native menu bar items + shared contract
│   ├── init.js           # window half: route ownership + action dispatch
│   └── shared.js         # utilities config, argument expansion, launcher helper text
├── tests/
│   ├── plugin.test.mjs   # behaviour tests with a fake OpenCode host + real launcher test
│   └── project.test.mjs  # manifest/package/README/example/ZIP consistency checks
├── scripts/
│   ├── check.mjs         # manifest, package metadata, README install docs, syntax
│   ├── lint.mjs          # ESLint + Biome runner (local dev tools or PATH)
│   ├── build.mjs         # check → lint → test → dist folder + deterministic ZIP
│   └── zip.mjs           # dependency-free reproducible ZIP writer
├── config/opencode.example.json
├── docs/PUBLISHING.md    # maintainer release checklist
├── plugin.schema.json    # editor schema for plugin.toml (contract 1.22)
├── CHANGELOG.md
├── LICENSE
├── package.json
├── pnpm-lock.yaml
└── README.md
```

## Development and checks

Requirements: Node.js 20+ (tested with Node 26) and pnpm. ESLint 10.17.0 and Biome 2.6.11 are pinned as dev-only dependencies for reproducible linting in development and CI; tests and checks themselves need no installed packages.

```sh
pnpm install --frozen-lockfile --ignore-scripts   # install pinned lint tools without lifecycle scripts
pnpm test                                         # node --test: plugin + project tests
pnpm run check                                    # manifest/package/README/syntax checks
pnpm run lint                                     # eslint + biome
pnpm run build                                    # check + lint + test, dist/opencode-a-la-carte/ + zip
```

The test suite covers the exact menu layout, configuration defaults/replacement/removal, invalid and duplicate entries, complete-definition utility fingerprints, explicit one-time approval for literal executables, deferred focus selection across two windows, unknown initial focus, a shared single-execution claim, stale events and app-half reloads, missing/throwing commands, lazy capability-gated services including `Process`, BrowserContract opening `https://google.com`, `https://gemini.google.com/`, `https://chat.deepseek.com`, `https://chatgpt.com/` and `https://app.opencode.ai/` with fallback/error/null behavior, Knobs direct-command and composer-prompt behavior without key synthesis, canonical project vs session workspace folders, local-server option provenance, cross-server duplicate session ids, remote path refusal, argument data boundaries, Copy Project Path (menu and Command Palette), Help menu log path copy/reveal, Copy Session ID, Reveal folders, Open File and Review Changes, Mark Session emoji/clear behavior (menu and Command Palette), Copy Message ID, the titlebar session status badge across all five states, fallbacks and routed-session changes, timestamped visited-session badges across routes, windows and failures, and the message-footer and window-top slots including turn numbering, timestamps, metadata, selectable 30-character message IDs, branch/no-Git/error states, subdirectory vs worktree detection without a session id, exact POSIX path preservation, path copying and all-server branch-refresh invalidation. One Windows integration test runs the real PowerShell launcher with an inert recorder to verify exact argv and working directory for Unicode, quotes and metacharacters. `pnpm run build` also runs `scripts/verify-artifacts.mjs` (requires PowerShell 7 `Expand-Archive` on Windows or Python 3 `zipfile` elsewhere), which asserts the exact package file list and independently extracts the actual ZIP, comparing every byte with `gui/`.

## Uninstall

```sh
opencode plugin remove opencode-a-la-carte
```

Or remove the `opencode-a-la-carte` entry (string or object) or `./plugins/opencode-a-la-carte` from your global `opencode.json(c)` and delete the local plugin folder if you installed it manually. Existing settings are not modified by this plugin.

## Publishing

See [`docs/PUBLISHING.md`](docs/PUBLISHING.md) for the maintainer checklist (pnpm pack check, publish, GitHub release ZIP, and post-publish install verification).

## License

MIT — see [LICENSE](LICENSE).
