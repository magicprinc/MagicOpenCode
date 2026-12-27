// Pure helpers for the «сохрани» command: turn minimally cleaned speech and
// clipboard context into one INBOX_RAW.md note with tags and link lines.
import { extractExplicitTags, formatTagsLine, renderTagTokens } from "../tags.mjs";
import { extractSingleHttpUrl } from "../inputs/http-url.mjs";

export const MAX_SAVE_RAW_CHARS = 20000;
const URL_PATTERN = /https?:\/\/[^\s<>]+/giu;

/**
 * Format a local timestamp with seconds as YYYY-MM-DD HH:MM:SS.
 * @param {Date} [now]
 * @param {{ timeZone?: string }} [options]
 * @returns {string}
 */
export function formatRawTimestamp(now = new Date(), { timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone } = {}) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  /** @param {string} type */
  const part = type => parts.find(item => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}:${part("second")}`;
}

/**
 * Strip only control characters and trailing whitespace from a note field.
 * @param {unknown} value
 * @returns {string}
 */
export function cleanRawNoteText(value) {
  if (typeof value !== "string") return "";
  let cleaned = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 0 || code === 0x7f || (code < 0x20 && char !== "\n" && char !== "\r" && char !== "\t")) continue;
    cleaned += char;
  }
  return cleaned.replace(/\r\n?/gu, "\n").trim();
}

/**
 * Extract deduplicated HTTP(S) URLs from text, trimming sentence punctuation
 * and unmatched closing parentheses.
 * @param {unknown} text
 * @returns {string[]}
 */
export function extractHttpUrls(text) {
  const source = typeof text === "string" ? text : "";
  // Standalone URL-only input (one line or several URL-only lines) is already
  // validated: keep valid trailing punctuation such as `!` or `,` verbatim.
  const trimmed = source.trim();
  if (!trimmed) return [];
  const lines = trimmed.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
  if (lines.length > 0 && lines.every(line => extractSingleHttpUrl(line))) {
    return Array.from(new Set(lines));
  }
  if (extractSingleHttpUrl(trimmed)) return [trimmed];
  /** @type {string[]} */
  const urls = [];
  for (const match of source.matchAll(URL_PATTERN)) {
    let url = match[0];
    for (;;) {
      const last = url.at(-1);
      if (!last || !/[.,;:!?…)\]}]/u.test(last)) break;
      if (last === ")") {
        const opens = (url.match(/\(/gu) ?? []).length;
        const closes = (url.match(/\)/gu) ?? []).length;
        if (opens >= closes) break;
      }
      url = url.slice(0, -1);
    }
    if (url && !urls.includes(url)) urls.push(url);
  }
  return urls;
}

/**
 * Validate the save-raw model reply: strict JSON with minimally cleaned text
 * and a tag array. Explicit spoken tags are merged; #todo is reserved for tasks
 * and removed here. Falls back to #inbox only if no valid tag remains.
 * @param {unknown} raw
 * @param {unknown} [inputText]
 * @returns {{ text: string, tags: string[] }}
 */
export function parseSaveRawResult(raw, inputText = "") {
  if (typeof raw !== "string") throw new Error("Save result is not text");
  let body = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/iu.exec(body);
  if (fenced) body = fenced[1].trim();
  let data;
  try {
    data = JSON.parse(body);
  } catch {
    throw new Error("Save result is not valid JSON");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Save result is not an object");
  const record = /** @type {{ text?: unknown, tags?: unknown }} */ (data);
  if (typeof record.text !== "string") throw new Error("Save result needs text");
  const explicit = extractExplicitTags(inputText);
  const inferred = record.tags === undefined || record.tags === null ? [] : (Array.isArray(record.tags) ? record.tags : [record.tags]);
  const tags = renderTagTokens([...explicit, ...inferred]).filter(tag => tag.toLowerCase() !== "#todo");
  return {
    text: cleanRawNoteText(record.text),
    tags: tags.length > 0 ? tags : ["#inbox"],
  };
}

/**
 * Build the Markdown block appended to INBOX_RAW.md. Links are listed on
 * separate lines; a description follows them when the user supplied one.
 * @param {{ timestamp: string, text?: string, clipboard?: string, links?: string[], description?: string, tags?: string[] }} note
 * @returns {string}
 */
export function formatSaveRawEntry({
  timestamp,
  text = "",
  clipboard = "",
  links = [],
  description = "",
  tags = [],
}) {
  const lines = [timestamp];
  const cleanedText = cleanRawNoteText(text);
  const cleanedClipboard = cleanRawNoteText(clipboard);
  if (cleanedText) lines.push(cleanedText);
  if (cleanedClipboard) lines.push(cleanedClipboard);
  const uniqueLinks = Array.from(new Set(links.filter(link => typeof link === "string" && link.trim())));
  if (uniqueLinks.length > 0) {
    lines.push("", "Ссылки:", ...uniqueLinks);
    const note = cleanRawNoteText(description);
    if (note) lines.push("", note);
  }
  const tagsLine = formatTagsLine(tags);
  if (tagsLine) lines.push("", tagsLine);
  return `${lines.join("\n")}\n`;
}
