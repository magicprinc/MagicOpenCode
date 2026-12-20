import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { resolveRoute, buildPrompt, MAX_INPUT_CHARS } from "./route.mjs";
import { createTransport, MODEL_TIMEOUT_MS } from "./opencode.mjs";
import { appendTask, parseTaskResult, INBOX_PATH } from "./inbox.mjs";
import { readClipboardText, extractSingleHttpUrl, UserError } from "./argument.mjs";

// Main helper pipeline for one dictation: route → resolve clipboard/URL →
// one model call (or local append) → validated text for Hex to paste.
// Load conversion dependencies only on the URL branch, so ordinary dictation stays fast.
async function fetchWebPage(url, options) {
  const { fetchPageAsMarkdown } = await import("./web.mjs");
  return fetchPageAsMarkdown(url, options);
}

export const COMMAND_FAILED = "Не удалось выполнить команду через OpenCode.";
// Help is generated locally so it keeps working when OpenCode is not running.
export const HELP_TEXT = [
  "Команды (нужен запущенный OpenCode):",
  "• Ну-ка, почисти <текст> — исправить орфографию, окончания, пунктуацию и термины.",
  "• Ну-ка, переведи <текст> — перевести на технический английский.",
  "• Ну-ка, смайл <описание> — вернуть один эмодзи.",
  "• Ну-ка, дело <описание> — добавить дело в INBOX.md и вернуть его уникальный номер (Anchor Label).",
  "• Вместо текста можно сказать «буфер»: возьмёт текст или ссылку из буфера обмена.",
  "",
  "Справка (работает всегда, даже без OpenCode):",
  "• Ну-ка, команда или Ну-ка, команды — этот список.",
  "",
  "Right Shift — обычная диктовка с чисткой без слова «Ну-ка».",
  "Ctrl+NumPad 1 — локальная диктовка без обработки и без OpenCode.",
].join("\n");

const MAX_STDIN_BYTES = 65536;
// Whole emoji sequences only: base glyph, presentation selector/modifier, ZWJ chains,
// flags, or keycaps. A combining accent on an emoji is not accepted.
const EMOJI_MODIFIER_BASE = String.raw`\p{Emoji_Modifier_Base}(?:\uFE0F|\p{Emoji_Modifier})?`;
const EMOJI_BASE = String.raw`(?![\p{Emoji_Modifier}\p{Regional_Indicator}])(?:${EMOJI_MODIFIER_BASE}|(?:\p{Emoji_Presentation}|\p{Extended_Pictographic})\uFE0F?)`;
const EMOJI_GLYPH = new RegExp(String.raw`^(?:[0-9#*]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|${EMOJI_BASE}(?:\u200D${EMOJI_BASE})*)$`, "u");
const EMOJI_MODIFIER_BASE_ONLY = new RegExp(`^${EMOJI_MODIFIER_BASE}$`, "u");

/** Accept only one complete emoji glyph, not prose or a multi-code-point word. */
export function isSingleEmoji(value) {
  if (typeof value !== "string" || !EMOJI_GLYPH.test(value)) return false;
  // Arbitrary pictograph ZWJ pairs are not standard emoji. Accept joined sequences
  // only when at least one component is a human emoji base (e.g. 👩‍💻, 👨‍👩‍👧).
  if (!value.includes("\u200D")) return true;
  return value.split("\u200D").some(part => EMOJI_MODIFIER_BASE_ONLY.test(part));
}

function failed(route, original) {
  if (route.source === "clipboard") return { text: COMMAND_FAILED };
  return { text: route.action === "cleanup" ? original : COMMAND_FAILED };
}

async function handleTask(route, original, transport, saveTask, deadlineAt) {
  const fallback = route.source === "clipboard" ? COMMAND_FAILED : original;
  let response;
  try {
    response = await transport.generate(route);
  } catch {
    return { text: fallback };
  }
  if (response?.unavailable) return { text: fallback };
  let task;
  try {
    task = parseTaskResult(response?.text);
  } catch {
    return { text: fallback };
  }
  try {
    // Confirmation is returned only after the append succeeded, so its anchor is
    // proof that the note exists and a stable reference for later messages.
    const saved = await saveTask(task, { deadlineAt });
    return { text: `Дело добавлено: ${saved.anchor} — ${saved.title}` };
  } catch {
    return { text: fallback };
  }
}

/**
 * Translate routing and model results into text; never forward a provider
 * error message. Dependencies are injectable for deterministic unit tests;
 * production calls use the real clipboard, HTTP fetcher, model transport and
 * INBOX writer.
 */
export async function handle(request, transport, {
  saveTask,
  inboxPath = INBOX_PATH,
  readClipboard = readClipboardText,
  fetchPage = fetchWebPage,
  deadlineAt = Date.now() + MODEL_TIMEOUT_MS,
} = {}) {
  // The default saver keeps inboxPath in the second argument and passes the
  // command deadline as appendTask's third argument.
  const save = saveTask ?? ((task, options) => appendTask(task, inboxPath, options));
  const { text, context } = request;
  if (typeof text === "string" && text.length > MAX_INPUT_CHARS) return { text };
  let route = resolveRoute(text, context);
  if (route.kind === "passthrough") return { text };
  if (route.kind === "help") return { text: HELP_TEXT };

  if (route.source === "clipboard") {
    try {
      const clipboard = String(await readClipboard()).trim();
      if (!clipboard) throw new UserError("Буфер обмена пуст.");
      const url = extractSingleHttpUrl(clipboard);
      const input = url ? await fetchPage(url.href, { deadlineAt }) : clipboard;
      if (input.length > MAX_INPUT_CHARS) {
        throw new UserError(`Текст из буфера больше ${MAX_INPUT_CHARS} символов.`);
      }
      route = { ...route, input, prompt: buildPrompt(route.action, input) };
    } catch (error) {
      return { text: error instanceof UserError ? error.message : COMMAND_FAILED };
    }
  }
  if (route.action === "task") return handleTask(route, text, transport, save, deadlineAt);

  let response;
  try {
    response = await transport.generate(route);
  } catch {
    return failed(route, text);
  }
  if (response?.unavailable) return { text: route.source === "clipboard" ? COMMAND_FAILED : text };

  const result = typeof response?.text === "string" ? response.text.trim() : "";
  if (!result || (route.action === "emoji" && !isSingleEmoji(result))) return failed(route, text);
  return { text: result };
}

async function readStdin() {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > MAX_STDIN_BYTES) throw new Error("Request too large");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function main() {
  const request = JSON.parse(await readStdin());
  if (typeof request?.text !== "string") throw new Error("Invalid request");
  const deadlineAt = Date.now() + MODEL_TIMEOUT_MS;
  const result = await handle(request, createTransport({ deadlineAt }), { deadlineAt });
  await new Promise(done => process.stdout.write(JSON.stringify(result), done));
  // Drop any abandoned discovery request; the parent already has its answer.
  process.exit(0);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(() => { process.exit(1); });
}
