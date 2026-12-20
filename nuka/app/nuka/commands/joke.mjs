// Pure helpers for the «Ну-ка, анекдот» command: build web-search queries,
// keep only results from well-known Russian-language joke sites, deduplicate
// mirror URLs and validate the model's strict JSON reply.
import { normalizeSearchText } from "./search-query.mjs";

export const JOKE_SITES = Object.freeze([
  "anekdot.ru",
  "anekdoty.ru",
  "jokes.ru",
  "anekdotov.net",
  "anekdotovmir.ru",
  "1001anekdot.ru",
]);
export const MAX_JOKE_TOPIC_CHARS = 240;
export const MAX_JOKE_CANDIDATES = 10;
export const MAX_JOKE_CANDIDATE_CHARS = 1500;
export const MIN_GROUNDED_JOKE_CHARS = 16;
export const MAX_JOKE_REPLY_CHARS = 4000;

/** @typedef {{ kind: "joke" | "thought", text: string }} JokeReply */

/**
 * Compare only letters and digits so punctuation, quotes and ellipses that the
 * model normalizes do not break grounding, while invented text still cannot match.
 * @param {unknown} value
 * @returns {string}
 */
function normalizeForGrounding(value) {
  return String(value).toLocaleLowerCase("ru").replace(/[^\p{L}\p{N}]+/gu, "");
}

/**
 * Find the matching closing bracket for a Markdown link label or destination,
 * honoring nesting and backslash escapes, or return -1 when it is not closed.
 * @param {string} text
 * @param {number} start
 * @param {string} open
 * @param {string} close
 * @returns {number}
 */
function findMatchingBracket(text, start, open, close) {
  let depth = 0;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (char === "\\") {
      index++;
      continue;
    }
    if (char === open) depth++;
    else if (char === close) {
      depth--;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/**
 * Replace Markdown inline/reference links and images with their visible label.
 * The scanner supports nested brackets in labels and nested parentheses in
 * absolute or relative destinations, which regex replacements miss.
 * @param {string} input
 * @returns {string}
 */
function stripMarkdownLinks(input) {
  let output = "";
  let index = 0;
  while (index < input.length) {
    const char = input[index];
    if (char === "\\") {
      output += input.slice(index, index + 2);
      index += 2;
      continue;
    }
    const image = char === "!" && input[index + 1] === "[";
    if (char === "[" || image) {
      const openLabel = image ? index + 1 : index;
      const closeLabel = findMatchingBracket(input, openLabel, "[", "]");
      if (closeLabel > openLabel) {
        const next = input[closeLabel + 1];
        if (next === "(" || next === "[") {
          const closeTarget = findMatchingBracket(input, closeLabel + 1, next, next === "(" ? ")" : "]");
          if (closeTarget > closeLabel + 1) {
            const label = input.slice(openLabel + 1, closeLabel);
            output += stripMarkdownLinks(label);
            index = closeTarget + 1;
            continue;
          }
        }
      }
    }
    output += char;
    index++;
  }
  return output;
}

/**
 * Detect leftover link markup; used as a fail-closed guard after stripping.
 * @param {unknown} value
 * @returns {boolean}
 */
export function hasLinkMarkup(value) {
  return /\]\(|\]\[|<a\b|<(?:[a-z][a-z0-9+.-]*:)[^>\s]+>|<[^\s<>@]+@[^\s<>@]+>|\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:)[^\s<>]+|\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\b/iu.test(String(value ?? ""));
}

/**
 * Remove Markdown links (inline, image and reference), reference definitions,
 * HTML anchors/images, autolinks and bare URLs while keeping visible labels.
 * Applied before candidates reach the model and again to every joke/thought
 * reply, so no source link is pasted.
 * @param {unknown} value
 * @returns {string}
 */
export function stripLinks(value) {
  let text = String(value ?? "")
    .replace(/^[ \t]*\[[^\]\n]+\]:[ \t]*\S.*$/gmu, "")
    .replace(/<a\b[^>]*>([\s\S]*?)<\/a>/giu, "$1")
    .replace(/<img\b[^>]*>/giu, "")
    .replace(/<[^\s<>@]+@[^\s<>@]+>/gu, "")
    .replace(/<(?:[a-z][a-z0-9+.-]*:)[^>\s]+>/giu, "");
  text = stripMarkdownLinks(text);
  return text
    .replace(/\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:)[^\s<>]+/giu, "")
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\b/gu, "")
    .replace(/[ \t]{2,}/gu, " ")
    .replace(/ +([,.;:!?])/gu, "$1")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

/**
 * Two complementary queries: a site-restricted search of the largest Russian
 * joke archive and a broad search that can surface other popular joke sites.
 * @param {string} situation
 * @returns {string[]}
 */
export function jokeQueries(situation) {
  const topic = normalizeSearchText(situation, MAX_JOKE_TOPIC_CHARS);
  if (!topic) return [];
  return [`site:anekdot.ru анекдот ${topic}`, `анекдот ${topic}`];
}

/**
 * Canonical key for duplicate joke pages (for example www/v1/v2/v3 mirrors
 * of the same anekdot.ru item). Returns "" for non-joke-site URLs.
 * @param {unknown} rawUrl
 * @returns {string}
 */
export function canonicalJokeUrl(rawUrl) {
  let url;
  try {
    url = new URL(String(rawUrl));
  } catch {
    return "";
  }
  if (!isJokeSite(url.href)) return "";
  const host = url.hostname.toLowerCase().replace(/^(?:www|v\d+)\./u, "");
  const path = url.pathname.replace(/\/+$/u, "").toLowerCase();
  const item = /^\/id\/(-?\d+)$/u.exec(path);
  if (host === "anekdot.ru" && item) return `anekdot.ru/id/${item[1]}`;
  return `${host}${path}`;
}

/**
 * @param {unknown} rawUrl
 * @returns {boolean}
 */
export function isJokeSite(rawUrl) {
  let url;
  try {
    url = new URL(String(rawUrl));
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return JOKE_SITES.some(site => host === site || host.endsWith(`.${site}`));
}

/**
 * Interleave results from parallel searches so both site-restricted and broad
 * queries contribute, drop non-joke domains and duplicates, and bound the
 * untrusted text sent to the model.
 * @param {ReadonlyArray<{ results?: ReadonlyArray<{ url?: unknown, title?: unknown, content?: unknown }> } | null | undefined>} responses
 * @param {{ limit?: number, maxChars?: number }} [options]
 * @returns {Array<{ title: string, text: string }>}
 */
export function selectJokeCandidates(responses, { limit = MAX_JOKE_CANDIDATES, maxChars = MAX_JOKE_CANDIDATE_CHARS } = {}) {
  const queues = (responses ?? []).map(response => response && Array.isArray(response.results) ? response.results : []);
  const longest = queues.reduce((max, queue) => Math.max(max, queue.length), 0);
  const seen = new Set();
  const candidates = [];
  for (let index = 0; index < longest && candidates.length < limit; index++) {
    for (const queue of queues) {
      if (candidates.length >= limit) break;
      const item = queue[index];
      const rawUrl = typeof item?.url === "string" ? item.url : "";
      if (!rawUrl || !isJokeSite(rawUrl)) continue;
      const canonical = canonicalJokeUrl(rawUrl) || rawUrl;
      if (seen.has(canonical)) continue;
      const text = typeof item?.content === "string" ? stripLinks(item.content.replace(/\r\n?/gu, "\n")) : "";
      if (!text) continue;
      const title = typeof item?.title === "string" ? item.title.replace(/\s+/gu, " ").trim() : "";
      seen.add(canonical);
      candidates.push({ title: title.slice(0, 200), text: text.slice(0, maxChars) });
    }
  }
  return candidates;
}

/**
 * Parse the model's strict JSON reply, tolerating a surrounding Markdown fence.
 * @param {unknown} raw
 * @returns {JokeReply | null}
 */
export function parseJokeReply(raw) {
  if (typeof raw !== "string") return null;
  let body = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/iu.exec(body);
  if (fenced) body = fenced[1].trim();
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = /** @type {Record<string, unknown>} */ (parsed);
  if ((record.kind !== "joke" && record.kind !== "thought") || typeof record.text !== "string") return null;
  const text = record.text.trim();
  if (!text || text.length > MAX_JOKE_REPLY_CHARS) return null;
  return { kind: record.kind, text };
}

/**
 * Normalize a candidate and remember the original source span of every kept
 * letter/digit, so a grounded joke can be returned as source text rather than
 * as the model's possibly reformatted output.
 * @param {string} original
 * @returns {{ normalized: string, ranges: Array<[number, number]> }}
 */
function normalizeWithRanges(original) {
  let normalized = "";
  /** @type {Array<[number, number]>} */
  const ranges = [];
  let offset = 0;
  for (const char of original) {
    const piece = char.toLocaleLowerCase("ru").replace(/[^\p{L}\p{N}]+/gu, "");
    for (let index = 0; index < piece.length; index++) ranges.push([offset, offset + char.length]);
    normalized += piece;
    offset += char.length;
  }
  return { normalized, ranges };
}

/**
 * Return the exact source excerpt matching the model's joke (case and
 * punctuation-insensitive match) from one candidate's text. The model's own
 * punctuation, stray Markdown or whitespace is never pasted.
 * @param {unknown} text
 * @param {ReadonlyArray<{ text?: unknown }>} candidates
 * @returns {string}
 */
export function groundedJokeExcerpt(text, candidates) {
  const needle = normalizeForGrounding(text);
  if ([...needle].length < MIN_GROUNDED_JOKE_CHARS) return "";
  for (const candidate of candidates ?? []) {
    if (typeof candidate?.text !== "string") continue;
    const original = stripLinks(candidate.text);
    if (!original) continue;
    const { normalized, ranges } = normalizeWithRanges(original);
    const at = normalized.indexOf(needle);
    if (at < 0) continue;
    const start = ranges[at][0];
    let end = ranges[at + needle.length - 1][1];
    // Keep terminal punctuation right after the last matched word, but stop
    // before trailing Markdown markers (for example ** around a candidate).
    while (end < original.length && /[.!?…]/u.test(original[end])) end++;
    const excerpt = original.slice(start, end).trim();
    if (excerpt) return excerpt;
  }
  return "";
}

/**
 * A joke is grounded only when its letters/digits form a meaningful excerpt
 * from one candidate's text, not from its title or the model's invention.
 * @param {unknown} text
 * @param {ReadonlyArray<{ text?: unknown }>} candidates
 * @returns {boolean}
 */
export function isGroundedJoke(text, candidates) {
  return groundedJokeExcerpt(text, candidates) !== "";
}

/**
 * Return the ready reply text: a grounded source excerpt or a wise thought.
 * Invalid JSON, unknown kinds and ungrounded jokes are rejected.
 * @param {unknown} raw
 * @param {ReadonlyArray<{ text?: unknown }>} candidates
 * @returns {string}
 */
export function selectJokeReply(raw, candidates) {
  const reply = parseJokeReply(raw);
  if (!reply) return "";
  const result = reply.kind === "joke" ? groundedJokeExcerpt(reply.text, candidates) : stripLinks(reply.text);
  if (!result || hasLinkMarkup(result)) return "";
  return result;
}
