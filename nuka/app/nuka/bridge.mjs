import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { resolveRoute, buildPrompt, MAX_INPUT_CHARS } from "./routing/route.mjs";
import { normalizeCleanupText } from "./routing/cleanup.mjs";
import { createTransport, MODEL_TIMEOUT_MS } from "./opencode/opencode.mjs";
import { appendTask, parseTaskResult, INBOX_PATH } from "./inbox/inbox.mjs";
import { readClipboardText, extractSingleHttpUrl, UserError } from "./inputs/argument.mjs";
import { buildJokePrompt, buildAnswerPrompt, buildActionItemsPrompt } from "./routing/prompts.mjs";
import { currentTimeContext } from "./routing/temporal.mjs";
import { jokeQueries, selectJokeCandidates, selectJokeReply } from "./commands/joke.mjs";
import { answerQuery, selectAnswerSources, filterAnswerCitations } from "./commands/research.mjs";

// Main helper pipeline for one dictation: route → resolve clipboard/URL →
// one model call (or local append) → validated text for Hex to paste.
// Load conversion dependencies only on the URL branch, so ordinary dictation stays fast.
async function fetchWebPage(url, options) {
  const { fetchPageAsMarkdown } = await import("./inputs/web.mjs");
  return fetchPageAsMarkdown(url, options);
}

export const COMMAND_FAILED = "Не удалось выполнить команду через OpenCode.";
export const COMMAND_TIMEOUT = "OpenCode не ответил вовремя.";
export const COMMAND_UNAVAILABLE = "OpenCode не запущен или недоступен.";
export const COMMAND_MODEL_FAILED = "Модель не смогла выполнить команду.";
export const COMMAND_INVALID_REPLY = "Модель вернула некорректный ответ.";
// Help is generated locally so it keeps working when OpenCode is not running.
export const HELP_TEXT = [
  "Команды (нужен запущенный OpenCode):",
  "• Ну-ка, переведи / перевод / перевести <текст> — перевести на технический английский.",
  "• Ну-ка, по-русски / объясни <текст> — перевести на русский и понятно объяснить; понимает LinkedIn Jargon и термины.",
  "• Ну-ка, перефразируй / переформулируй <текст> — вежливо и солидно переписать фразу.",
  "• Ну-ка, кратко / саммари <текст> — краткое summary текста или страницы по ссылке.",
  "• Ну-ка, отформатируй / форматируй <текст> — почистить и красиво отформатировать текст.",
  "• Ну-ка, смайл / смайлик / эмоджи <описание> — вернуть один эмодзи.",
  "• Ну-ка, смайл история <мини-история> — креативно перевести историю в 1–8 эмодзи.",
  "• Ну-ка, Unicode <описание> — вернуть один Unicode-символ.",
  "• Ну-ка, дело / задача <описание> — добавить дело в INBOX.md и вернуть его уникальный номер (Anchor Label).",
  "• Ну-ка, LinkedIn <фраза> — превратить обычную фразу в серьёзный, правдоподобный LinkedIn/HR-пост.",
  "• Ну-ка, отвечай / ответь <вопрос> — кратко ответить, при необходимости с поиском в интернете.",
  "• Ну-ка, что от меня хотят? <текст> — выделить действия, сроки и открытые вопросы.",
  "• Ну-ка, анекдот <ситуация> — найти подходящий анекдот на русских сайтах или вернуть мудрую мысль.",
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

const SYMBOL_SEGMENTER = new Intl.Segmenter("und", { granularity: "grapheme" });
const RGI_EMOJI = /^\p{RGI_Emoji}$/v;
const MAX_STORY_EMOJI = 8;
const DEFAULT_IGNORABLE = /\p{Default_Ignorable_Code_Point}/u;
const SYMBOL_BASE = /[\p{L}\p{N}\p{P}\p{S}]/u;

/**
 * A symbol needs at least one visible base code point. This rejects zero-width
 * spaces, combining marks and invisible letters such as U+3164 HANGUL FILLER.
 * @param {string} value
 */
function hasVisibleSymbolBase(value) {
  for (const char of value) {
    if (!DEFAULT_IGNORABLE.test(char) && SYMBOL_BASE.test(char)) return true;
  }
  return false;
}

/** Accept exactly one non-whitespace grapheme cluster with a visible base as a Unicode symbol. */
export function isSingleSymbol(value) {
  if (typeof value !== "string" || value.length === 0) return false;
  if (/[\p{White_Space}\p{Cc}]/u.test(value)) return false;
  // A plain ASCII letter or digit means the model echoed prose, not a symbol.
  if (/^[A-Za-z0-9]$/.test(value)) return false;
  // Format/control characters, separators, combining marks and default-ignorable
  // characters alone are invisible (e.g. U+200B, U+3164) and must not be pasted.
  if (!hasVisibleSymbolBase(value)) return false;
  return [...SYMBOL_SEGMENTER.segment(value)].length === 1;
}

/** Accept 1–8 concatenated RGI emoji graphemes, with no prose or separators. */
export function isEmojiStory(value) {
  if (typeof value !== "string" || value.length === 0) return false;
  let count = 0;
  for (const { segment } of SYMBOL_SEGMENTER.segment(value)) {
    if (!RGI_EMOJI.test(segment) || ++count > MAX_STORY_EMOJI) return false;
  }
  return count > 0;
}

function failed(route, original, message = COMMAND_FAILED) {
  if (route.source === "clipboard") return { text: message };
  return { text: route.action === "cleanup" ? original : message };
}

function failedByError(route, original, error) {
  if (error?.code === "timeout") return failed(route, original, COMMAND_TIMEOUT);
  if (error?.code === "provider") return failed(route, original, COMMAND_MODEL_FAILED);
  return failed(route, original, COMMAND_FAILED);
}

function unavailable(route, original) {
  // Preserve the complete inline transcript when OpenCode is offline; buffer
  // commands cannot fall back to "буфер" text and report a clear failure.
  return { text: route.source === "clipboard" ? COMMAND_UNAVAILABLE : original };
}

async function runSearches(transport, queries) {
  if (typeof transport?.search !== "function" || queries.length === 0) return [];
  const settled = await Promise.allSettled(queries.map(async query => transport.search(query)));
  return settled.map(result => result.status === "fulfilled" ? result.value : null);
}

// Joke and answer commands add optional web-search context before one model
// call. Search is best-effort: no search or a failed search still lets the
// model answer (a wise thought for jokes, own knowledge for questions).
async function handleWebCommand(route, original, transport, queries, selectSources, buildPromptFor, selectReply = raw => typeof raw === "string" ? raw.trim() : "") {
  const responses = await runSearches(transport, queries);
  const sources = selectSources(responses);
  let response;
  try {
    response = await transport.generate({ ...route, prompt: buildPromptFor(route.input, sources) });
  } catch (error) {
    return failedByError(route, original, error);
  }
  if (response?.unavailable) return unavailable(route, original);
  const result = selectReply(response?.text, sources).trim();
  return result ? { text: result } : failed(route, original, COMMAND_INVALID_REPLY);
}

async function handleTask(route, original, transport, saveTask, deadlineAt, createdAt) {
  const fallback = route.source === "clipboard" ? COMMAND_FAILED : original;
  let response;
  try {
    response = await transport.generate(route);
  } catch (error) {
    return failedByError(route, original, error);
  }
  if (response?.unavailable) return unavailable(route, original);
  let task;
  try {
    task = parseTaskResult(response?.text);
  } catch {
    return failed(route, original, COMMAND_INVALID_REPLY);
  }
  try {
    // Confirmation is returned only after the append succeeded, so its anchor is
    // proof that the note exists and a stable reference for later messages.
    const saved = await saveTask(task, { deadlineAt, createdAt });
    return { text: `☑️ ${createdAt} ┼ ${saved.anchor} ┼ ${saved.title}` };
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
  now = Date.now(),
  timeZone,
} = {}) {
  // The default saver keeps inboxPath in the second argument and passes the
  // command deadline as appendTask's third argument.
  const save = saveTask ?? ((task, options) => appendTask(task, inboxPath, options));
  const currentTime = currentTimeContext(new Date(now), timeZone ? { timeZone } : {});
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
  if (route.action === "task") return handleTask(route, text, transport, save, deadlineAt, `${currentTime.date}T${currentTime.time}`);
  if (route.action === "action_items") route = { ...route, prompt: buildActionItemsPrompt(route.input, currentTime) };
  if (route.action === "joke") {
    return handleWebCommand(route, text, transport, jokeQueries(route.input), selectJokeCandidates, buildJokePrompt, selectJokeReply);
  }
  if (route.action === "answer") {
    const query = answerQuery(route.input);
    return handleWebCommand(
      route,
      text,
      transport,
      query ? [query] : [],
      selectAnswerSources,
      (input, sources) => buildAnswerPrompt(input, sources, currentTime),
      (raw, sources) => filterAnswerCitations(typeof raw === "string" ? raw : "", sources),
    );
  }

  let response;
  try {
    response = await transport.generate(route);
  } catch (error) {
    return failedByError(route, text, error);
  }
  if (response?.unavailable) return unavailable(route, text);

  const raw = typeof response?.text === "string" ? response.text : "";
  const result = raw.trim();
  if (!result
    || (route.action === "emoji" && !isSingleEmoji(result))
    || (route.action === "emoji_story" && !isEmojiStory(raw))
    || (route.action === "unicode" && !isSingleSymbol(result))) {
    return failed(route, text, COMMAND_INVALID_REPLY);
  }
  if (route.action === "cleanup" && route.source === "inline") {
    return { text: normalizeCleanupText(route.input, result) };
  }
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
