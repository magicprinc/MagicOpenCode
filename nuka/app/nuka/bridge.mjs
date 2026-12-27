import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { resolveRoute, buildPrompt, MAX_INPUT_CHARS, MAX_REQUEST_CHARS } from "./routing/route.mjs";
import { isEmojiSequence } from "./routing/emoji.mjs";
import { normalizeCleanupText, normalizeAsIsText } from "./routing/cleanup.mjs";
import { createTransport, MODEL_TIMEOUT_MS } from "./opencode/opencode.mjs";
import { appendTask, parseTaskResult, appendRawEntry, INBOX_PATH, INBOX_RAW_PATH } from "./inbox/inbox.mjs";
import { readClipboardText, readClipboardImage as readClipboardImageDefault, extractSingleHttpUrl, UserError } from "./inputs/argument.mjs";
import { ASSETS_DIR, saveAssetBuffer } from "./inputs/assets.mjs";
import { isMediaContentType, MAX_IMAGE_ASSET_BYTES } from "./inputs/media-types.mjs";
import {
  buildJokePrompt,
  buildAnswerPrompt,
  buildActionItemsPrompt,
  buildPlanBriefPrompt,
  buildSaveRawPrompt,
  buildLocalCommandText,
} from "./routing/prompts.mjs";
import { currentTimeContext } from "./routing/temporal.mjs";
import { jokeQueries, selectJokeCandidates, selectJokeReply } from "./commands/joke.mjs";
import { answerQuery, planSearchQuery, selectAnswerSources, filterAnswerCitations } from "./commands/research.mjs";
import {
  MAX_SAVE_RAW_CHARS,
  parseSaveRawResult,
  formatRawTimestamp,
  extractHttpUrls,
  formatSaveRawEntry,
} from "./commands/save-raw.mjs";

// Main helper pipeline for one dictation: route → resolve clipboard/URL →
// one model call (or local append) → validated text for Hex to paste.
// Load conversion dependencies only on the URL branch, so ordinary dictation stays fast.
async function fetchWebPage(url, options) {
  const { fetchPageAsMarkdown } = await import("./inputs/web.mjs");
  return fetchPageAsMarkdown(url, options);
}

async function fetchWebAsset(url, options) {
  const { fetchMediaFromUrl } = await import("./inputs/web.mjs");
  return fetchMediaFromUrl(url, options);
}

const MAX_MEDIA_URLS = 3;
const MEDIA_PROBE_BUDGET_MS = 5000;
const INBOX_WRITE_RESERVE_MS = 1000;
const TASK_CLIPBOARD_PROBE_BUDGET_MS = 5000;
const TASK_CLIPBOARD_GENERATION_RESERVE_MS = 8000;
const TASK_CLIPBOARD_URL_FALLBACK = "Сохранить ссылку из буфера обмена (содержимое не загружено).";

/**
 * Try to save up to MAX_MEDIA_URLS URLs as assets. Probes share an earlier
 * aggregate deadline that leaves time for INBOX append; non-media responses and
 * fetch failures fall back to the original URL in the caller.
 */
async function saveMediaUrlAssets(urls, { fetchAsset, saveAsset, assetsDir, deadlineAt }) {
  const replacements = new Map();
  const assets = [];
  const uniqueUrls = Array.from(new Set(urls)).slice(0, MAX_MEDIA_URLS);
  if (uniqueUrls.length === 0) return { replacements, assets };
  const probeDeadline = Math.min(deadlineAt - INBOX_WRITE_RESERVE_MS, Date.now() + MEDIA_PROBE_BUDGET_MS);
  if (probeDeadline <= Date.now()) return { replacements, assets };
  for (const url of uniqueUrls) {
    if (Date.now() >= probeDeadline) break;
    let media;
    try {
      media = await fetchAsset(url, { deadlineAt: probeDeadline });
    } catch {
      continue;
    }
    if (!media || !Buffer.isBuffer(media.buffer) || media.buffer.length === 0 || !isMediaContentType(media.contentType)) continue;
    const asset = await saveAsset(media.buffer, {
      contentType: media.contentType,
      sourceUrl: url,
      assetsDir,
    });
    replacements.set(url, asset.markdownLink);
    assets.push(asset);
  }
  return { replacements, assets };
}

async function saveClipboardImage(image, { saveAsset, assetsDir }) {
  if (!Buffer.isBuffer(image) || image.length === 0) return null;
  if (image.length > MAX_IMAGE_ASSET_BYTES) throw new UserError("Изображение из буфера слишком большое.");
  return saveAsset(image, { contentType: "image/png", sourceUrl: "", assetsDir, hint: "image" });
}

/**
 * Resolve `дело буфер` clipboard content: image bitmaps and media URLs are saved
 * into assets; HTML/plain URLs keep the page-to-Markdown branch.
 */
async function resolveTaskClipboard({ readClipboard, readClipboardImage, fetchPage, fetchAsset, saveAsset, assetsDir, deadlineAt }) {
  let clipboard = "";
  try {
    clipboard = String(await readClipboard() ?? "").trim();
  } catch (error) {
    if (!(error instanceof UserError && error.message === "Буфер обмена пуст.")) {
      return { error: error instanceof UserError ? error.message : COMMAND_FAILED };
    }
  }
  let image = null;
  try {
    image = await readClipboardImage();
  } catch (error) {
    return { error: error instanceof UserError ? error.message : COMMAND_FAILED };
  }
  if (!clipboard && !image) return { error: "Буфер обмена пуст." };
  const attachments = [];
  const savedUrls = new Set();
  let input = "";
  let mediaUrls = [];
  let originalUrls = [];
  if (clipboard) {
    const single = extractSingleHttpUrl(clipboard);
    if (single) {
      // Never forward credentialed clipboard URLs to a model or fetch them.
      if (single.username || single.password) return { error: "Ссылки с логином и паролем не поддерживаются." };
      originalUrls = [single.href];
      const startedAt = Date.now();
      const probeDeadline = Math.min(
        deadlineAt - TASK_CLIPBOARD_GENERATION_RESERVE_MS,
        startedAt + TASK_CLIPBOARD_PROBE_BUDGET_MS,
      );
      let savedMedia = null;
      let pageText = "";
      if (probeDeadline > startedAt) {
        try {
          const media = await fetchAsset(single.href, { deadlineAt: probeDeadline });
          if (media && Buffer.isBuffer(media.buffer) && media.buffer.length > 0 && isMediaContentType(media.contentType)) {
            savedMedia = await saveAsset(media.buffer, {
              contentType: media.contentType,
              sourceUrl: single.href,
              assetsDir,
            });
          }
        } catch {
          // Not media or download failed: fall through to the page/URL branch.
        }
        if (!savedMedia) {
          try {
            pageText = await fetchPage(single.href, { deadlineAt: probeDeadline });
          } catch {
            // Both media and page fetching failed: retain the URL locally below.
          }
        }
      }
      if (savedMedia) {
        attachments.push(savedMedia.relativePath);
        savedUrls.add(single.href);
        input = `Вложение: ${savedMedia.filename}`;
      } else {
        // A neutral description keeps the raw URL out of the model prompt; the
        // original URL is written deterministically to the task's Ссылки line.
        input = pageText || TASK_CLIPBOARD_URL_FALLBACK;
        if (input.length > MAX_INPUT_CHARS) return { error: `Текст из буфера больше ${MAX_INPUT_CHARS} символов.` };
      }
    } else {
      input = clipboard;
      if (input.length > MAX_INPUT_CHARS) return { error: `Текст из буфера больше ${MAX_INPUT_CHARS} символов.` };
      originalUrls = extractHttpUrls(input);
      mediaUrls = originalUrls;
    }
  }
  if (image) {
    try {
      const asset = await saveClipboardImage(image, { saveAsset, assetsDir });
      if (asset) {
        attachments.push(asset.relativePath);
        if (!input) input = `Вложение: ${asset.filename}`;
      }
    } catch (error) {
      return { error: error instanceof UserError ? error.message : COMMAND_FAILED };
    }
  }
  return { input, attachments, mediaUrls, savedUrls, originalUrls };
}

export const COMMAND_FAILED = "Не удалось выполнить команду через OpenCode.";
export const COMMAND_TIMEOUT = "OpenCode не ответил вовремя.";
export const COMMAND_UNAVAILABLE = "OpenCode не запущен или недоступен.";
export const COMMAND_MODEL_FAILED = "Модель не смогла выполнить команду.";
export const COMMAND_INVALID_REPLY = "Модель вернула некорректный ответ.";
// Help is generated locally so it keeps working when OpenCode is not running.
export const HELP_TEXT = [
  "Команды (нужен запущенный OpenCode):",
  "• Ну-ка, почисти / почистить / очисти <текст> — обычная чистка диктовки; без «Ну-ка» работает Right Shift.",
  "• Ну-ка, переведи / перевод / перевести <текст> — перевести на технический английский.",
  "• Ну-ка, по-русски (по русски, порусски) / объясни / объяснить / объясняй <текст> — что это, как работает и почему важно; понимает LinkedIn Jargon и термины.",
  "• Ну-ка, перефразируй / перефразировать / переформулируй <текст> — вежливо и солидно переписать фразу.",
  "• Ну-ка, кратко / коротко / саммари / суммари / summary <текст> — краткое summary текста или страницы по ссылке.",
  "• Ну-ка, подробнее <тезис> — развернуть короткую мысль в понятный текст для коллег.",
  "• Ну-ка, as is / asys / asis / асыз <текст> — минимальная правка орфографии и грамматики, без перевода и финального знака.",
  "• Ну-ка, отформатируй / отформатировать / форматируй <текст> — почистить и красиво отформатировать текст.",
  "• Ну-ка, смайл / смайлик / эмоджи / эмодзи <описание> — вернуть 1–8 эмодзи.",
  "• Ну-ка, смайл история <мини-история> — креативно перевести историю в 1–8 эмодзи.",
  "• Ну-ка, Unicode / юникод <описание> — вернуть один Unicode-символ.",
  "• Ну-ка, дело / задача <описание> — добавить дело в INBOX.md с тегами и вложениями (медиа из буфера/ссылок) и вернуть уникальный номер (Anchor Label).",
  "• Ну-ка, сохрани <текст> — сохранить речь и буфер обмена (включая картинки и медиа-ссылки) в INBOX_RAW.md с тегами.",
  "• Ну-ка, LinkedIn / Линкидын / Линкедин / Линкидин / линкдин <фраза> — превратить обычную фразу в серьёзный, правдоподобный LinkedIn/HR-пост.",
  "• Ну-ка, отвечай / ответь / ответить <вопрос> — кратко ответить, при необходимости с поиском в интернете.",
  "• Ну-ка, что от меня хотят? <текст> — выделить действия, сроки и открытые вопросы.",
  "• Ну-ка, анекдот <ситуация> — найти подходящий анекдот на русских сайтах или вернуть мудрую мысль.",
  "• Ну-ка, действуй <задача> — сформулировать команду для голосового агента.",
  "• Ну-ка, план <черновик> — дополнить мысль с веб-поиском и дать задание агенту для плана.",
  "• Ну-ка, build / билд / спланируй сам / спланируй самостоятельно / сделай <черновик> — составить план-задание исполнителю.",
  "• Ну-ка, review / ревью <черновик> — задание независимому ревьюеру.",
  "• Вместо текста можно сказать «буфер»: возьмёт текст или ссылку из буфера обмена; для as is, сохрани и черновиков заданий ссылка остаётся текстом; медиа сохраняется в assets.",
  "",
  "Локальные команды (работают без OpenCode):",
  "• Ну-ка, действуй (без задачи) — вставить общую директиву продолжить согласованную задачу.",
  "• Ну-ка, стоп — вставить просьбу безопасно приостановить работу (не отменяет процесс).",
  "• Ну-ка, взбодрись / сильно взбодрись — короткая или усиленная директива агенту.",
  "",
  "Справка (работает всегда, даже без OpenCode):",
  "• Ну-ка, команда или Ну-ка, команды — этот список.",
  "",
  "Right Shift — обычная диктовка с чисткой без слова «Ну-ка».",
  "Ctrl+NumPad 1 — локальная диктовка без обработки и без OpenCode.",
].join("\n");

export { isEmojiSequence };

// Align with the launcher-accepted JSON envelope: MAX_REQUEST_CHARS UTF-16
// code units can take up to 3 UTF-8 bytes each (BMP/CJK) plus JSON overhead.
const MAX_STDIN_BYTES = MAX_REQUEST_CHARS * 3 + 8 * 1024;
const LITERAL_CLIPBOARD_ACTIONS = new Set(["as_is", "act", "plan_brief", "build_brief", "review_brief"]);
const SYMBOL_SEGMENTER = new Intl.Segmenter("und", { granularity: "grapheme" });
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

async function handleSaveRaw(route, original, transport, readClipboard, saveRaw, {
  deadlineAt,
  now,
  timeZone,
  readClipboardImage: readImage,
  fetchAsset,
  saveAsset,
  assetsDir,
}) {
  const speech = typeof route.input === "string" ? route.input.trim() : "";
  let clipboard = "";
  try {
    clipboard = String(await readClipboard() ?? "").trim();
  } catch (error) {
    if (!(error instanceof UserError && error.message === "Буфер обмена пуст.")) {
      return { text: error instanceof UserError ? error.message : COMMAND_FAILED };
    }
  }
  let image = null;
  try {
    image = await readImage();
  } catch (error) {
    return { text: error instanceof UserError ? error.message : COMMAND_FAILED };
  }
  if (!speech && !clipboard && !image) return { text: "Нечего сохранять: нет текста и буфера обмена." };
  if (speech.length + clipboard.length > MAX_SAVE_RAW_CHARS) {
    return { text: `Текст для сохранения больше ${MAX_SAVE_RAW_CHARS} символов.` };
  }
  let response;
  try {
    response = await transport.generate({ ...route, prompt: buildSaveRawPrompt(speech, clipboard) });
  } catch (error) {
    return failedByError(route, original, error);
  }
  // Never echo the private transcript when the model service is unavailable.
  if (response?.unavailable) return { text: COMMAND_UNAVAILABLE };
  let parsed;
  try {
    parsed = parseSaveRawResult(response?.text, speech);
  } catch {
    return failed(route, original, COMMAND_INVALID_REPLY);
  }
  const cleanedSpeech = speech ? (parsed.text || speech) : "";
  // Download targets and link inventory come only from the user's original
  // speech and clipboard, never from model-rewritten text.
  const originalLinks = Array.from(new Set([...extractHttpUrls(speech), ...extractHttpUrls(clipboard)]));
  let imageAsset = null;
  let media = { replacements: new Map(), assets: [] };
  try {
    imageAsset = await saveClipboardImage(image, { saveAsset, assetsDir });
    media = await saveMediaUrlAssets(originalLinks, { fetchAsset, saveAsset, assetsDir, deadlineAt });
  } catch (error) {
    return failed(route, original, error instanceof UserError ? error.message : COMMAND_FAILED);
  }
  const links = [
    ...(imageAsset ? [imageAsset.markdownLink] : []),
    ...originalLinks.map(url => media.replacements.get(url) ?? url),
  ];
  const clipboardOnlyLinks = clipboard !== ""
    && extractHttpUrls(clipboard).length > 0
    && clipboard.replace(/https?:\/\/[^\s<>]+/giu, "").trim() === "";
  const clipboardBody = clipboardOnlyLinks ? "" : clipboard;
  const description = links.length > 0
    ? (cleanedSpeech || clipboard.replace(/https?:\/\/[^\s<>]+/giu, " ").replace(/\s+/gu, " ").trim())
    : "";
  const timestamp = formatRawTimestamp(new Date(now), timeZone ? { timeZone } : {});
  const block = formatSaveRawEntry({
    timestamp,
    text: cleanedSpeech,
    clipboard: clipboardBody,
    links,
    description,
    tags: parsed.tags,
  });
  try {
    // Confirmation is returned only after the append succeeds; note content is
    // never echoed into the focused field.
    await saveRaw(block, { deadlineAt });
  } catch {
    return failed(route, original, COMMAND_FAILED);
  }
  return { text: `Сохранено в INBOX_RAW.md (${timestamp}).` };
}

async function handleTask(route, original, transport, saveTask, deadlineAt, createdAt, {
  baseAssets = [],
  mediaUrls = [],
  originalUrls = [],
  savedUrls = [],
  fetchAsset,
  saveAsset,
  assetsDir,
} = {}) {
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
    task = parseTaskResult(response?.text, route.input);
  } catch {
    return failed(route, original, COMMAND_INVALID_REPLY);
  }
  const attachments = Array.from(new Set(baseAssets));
  const assetUrls = new Set(savedUrls);
  if (mediaUrls.length > 0) {
    try {
      const media = await saveMediaUrlAssets(mediaUrls, { fetchAsset, saveAsset, assetsDir, deadlineAt });
      for (const asset of media.assets) attachments.push(asset.relativePath);
      for (const url of media.replacements.keys()) assetUrls.add(url);
    } catch {
      return failed(route, original, COMMAND_FAILED);
    }
  }
  const taskLinks = originalUrls.filter(url => !assetUrls.has(url));
  const taskWithAssets = {
    ...task,
    ...(attachments.length > 0 ? { attachments: Array.from(new Set(attachments)) } : {}),
    ...(taskLinks.length > 0 ? { links: Array.from(new Set(taskLinks)) } : {}),
  };
  try {
    // Confirmation is returned only after the append succeeded, so its anchor is
    // proof that the note exists and a stable reference for later messages.
    const saved = await saveTask(taskWithAssets, { deadlineAt, createdAt });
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
  saveRaw,
  inboxPath = INBOX_PATH,
  inboxRawPath = INBOX_RAW_PATH,
  readClipboard = readClipboardText,
  readClipboardImage = readClipboardImageDefault,
  fetchPage = fetchWebPage,
  fetchAsset = fetchWebAsset,
  saveAsset = saveAssetBuffer,
  assetsDir = ASSETS_DIR,
  deadlineAt = Date.now() + MODEL_TIMEOUT_MS,
  now = Date.now(),
  timeZone,
} = {}) {
  // The default saver keeps inboxPath in the second argument and passes the
  // command deadline as appendTask's third argument.
  const save = saveTask ?? ((task, options) => appendTask(task, inboxPath, options));
  const saveRawNote = saveRaw ?? ((block, options) => appendRawEntry(block, inboxRawPath, options));
  const currentTime = currentTimeContext(new Date(now), timeZone ? { timeZone } : {});
  const { text, context } = request;
  if (typeof text === "string" && text.length > MAX_REQUEST_CHARS) {
    if (resolveRoute(text, context).action === "save_raw") {
      return { text: `Текст для сохранения больше ${MAX_INPUT_CHARS} символов.` };
    }
    return { text };
  }
  let route = resolveRoute(text, context);
  if (route.kind === "passthrough") return { text };
  if (route.kind === "help") return { text: HELP_TEXT };
  // The command envelope may push the transcript past MAX_INPUT_CHARS; enforce
  // the payload limit only on the extracted argument, never silently.
  if (route.action === "save_raw" && typeof route.input === "string" && route.input.length > MAX_INPUT_CHARS) {
    return { text: `Текст для сохранения больше ${MAX_INPUT_CHARS} символов.` };
  }
  if (route.kind === "model" && route.source === "inline"
    && typeof route.input === "string" && route.input.length > MAX_INPUT_CHARS) {
    return { text };
  }

  if (route.kind === "local") {
    let input = route.input ?? "";
    if (route.source === "clipboard") {
      try {
        input = String(await readClipboard()).trim();
        if (!input) throw new UserError("Буфер обмена пуст.");
        if (input.length > MAX_INPUT_CHARS) throw new UserError(`Текст из буфера больше ${MAX_INPUT_CHARS} символов.`);
      } catch (error) {
        return { text: error instanceof UserError ? error.message : COMMAND_FAILED };
      }
    }
    return { text: buildLocalCommandText(route.action, input) };
  }
  if (route.action === "save_raw") {
    return handleSaveRaw(route, text, transport, readClipboard, saveRawNote, {
      deadlineAt,
      now,
      timeZone,
      readClipboardImage,
      fetchAsset,
      saveAsset,
      assetsDir,
    });
  }

  let taskBaseAssets = [];
  let taskMediaUrls = [];
  let taskOriginalUrls = [];
  let taskSavedUrls = [];
  let taskClipboardResolved = false;
  if (route.action === "task" && route.source === "clipboard") {
    const resolved = await resolveTaskClipboard({
      readClipboard,
      readClipboardImage,
      fetchPage,
      fetchAsset,
      saveAsset,
      assetsDir,
      deadlineAt,
    });
    if (resolved.error) return { text: resolved.error };
    route = { ...route, input: resolved.input, prompt: buildPrompt("task", resolved.input, route.source) };
    taskBaseAssets = resolved.attachments ?? [];
    taskMediaUrls = resolved.mediaUrls ?? [];
    taskOriginalUrls = resolved.originalUrls ?? [];
    taskSavedUrls = Array.from(resolved.savedUrls ?? []);
    taskClipboardResolved = true;
  }

  if (!taskClipboardResolved && route.source === "clipboard") {
    try {
      const clipboard = String(await readClipboard()).trim();
      if (!clipboard) throw new UserError("Буфер обмена пуст.");
      const url = extractSingleHttpUrl(clipboard);
      const input = url && !LITERAL_CLIPBOARD_ACTIONS.has(route.action)
        ? await fetchPage(url.href, { deadlineAt })
        : clipboard;
      if (input.length > MAX_INPUT_CHARS) {
        throw new UserError(`Текст из буфера больше ${MAX_INPUT_CHARS} символов.`);
      }
      route = { ...route, input, prompt: buildPrompt(route.action, input, route.source) };
    } catch (error) {
      return { text: error instanceof UserError ? error.message : COMMAND_FAILED };
    }
  }
  if (route.action === "task") {
    if (!taskClipboardResolved && route.source === "inline" && typeof route.input === "string") {
      taskOriginalUrls = extractHttpUrls(route.input);
      taskMediaUrls = taskOriginalUrls;
    }
    return handleTask(route, text, transport, save, deadlineAt, `${currentTime.date}T${currentTime.time}`, {
      baseAssets: taskBaseAssets,
      mediaUrls: taskMediaUrls,
      originalUrls: taskOriginalUrls,
      savedUrls: taskSavedUrls,
      fetchAsset,
      saveAsset,
      assetsDir,
    });
  }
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
  if (route.action === "plan_brief") {
    // Clipboard drafts may hold private customer context; never forward them
    // to the search provider automatically. URLs still stay in the prompt.
    const query = route.source === "clipboard" ? "" : planSearchQuery(route.input);
    return handleWebCommand(
      route,
      text,
      transport,
      query ? [query] : [],
      selectAnswerSources,
      (input, sources) => buildPlanBriefPrompt(input, sources, currentTime),
    );
  }
  if (route.action === "as_is" && extractSingleHttpUrl(route.input)) {
    return { text: route.input.trim() };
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
    || ((route.action === "emoji" || route.action === "emoji_story") && !isEmojiSequence(result))
    || (route.action === "unicode" && !isSingleSymbol(result))) {
    return failed(route, text, COMMAND_INVALID_REPLY);
  }
  if (route.action === "as_is") return { text: normalizeAsIsText(result) };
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
