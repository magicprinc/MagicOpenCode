// Pure helpers for the web-grounded «Ну-ка, отвечай» command: one search query,
// a bounded deduplicated source list, and citation verification after generation.
import { normalizeSearchText } from "./search-query.mjs";

export const MAX_ANSWER_QUERY_CHARS = 300;
export const MAX_ANSWER_SOURCES = 5;
export const MAX_ANSWER_SOURCE_CHARS = 1200;
export const MAX_CITATION_URL_CHARS = 2048;

/**
 * @param {string} question
 * @returns {string}
 */
export function answerQuery(question) {
  return normalizeSearchText(question, MAX_ANSWER_QUERY_CHARS);
}

/**
 * @param {unknown} rawUrl
 * @returns {boolean}
 */
export function isHttpUrl(rawUrl) {
  try {
    const url = new URL(String(rawUrl));
    return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password;
  } catch {
    return false;
  }
}

/**
 * Keep at most a few relevant HTTP(S) results with bounded text so a long
 * search response cannot overflow the model prompt.
 * @param {ReadonlyArray<{ results?: ReadonlyArray<{ url?: unknown, title?: unknown, content?: unknown }> } | null | undefined>} responses
 * @param {{ limit?: number, maxChars?: number }} [options]
 * @returns {Array<{ title: string, url: string, text: string }>}
 */
export function selectAnswerSources(responses, { limit = MAX_ANSWER_SOURCES, maxChars = MAX_ANSWER_SOURCE_CHARS } = {}) {
  const seen = new Set();
  const sources = [];
  for (const response of responses ?? []) {
    const results = response && Array.isArray(response.results) ? response.results : [];
    for (const item of results) {
      if (sources.length >= limit) break;
      const rawUrl = typeof item?.url === "string" ? item.url : "";
      if (!rawUrl || rawUrl.length > MAX_CITATION_URL_CHARS || seen.has(rawUrl) || !isHttpUrl(rawUrl)) continue;
      const text = typeof item?.content === "string" ? item.content.replace(/\r\n?/gu, "\n").trim() : "";
      if (!text) continue;
      const title = typeof item?.title === "string" ? item.title.replace(/\s+/gu, " ").trim() : "";
      seen.add(rawUrl);
      // Keep accepted URLs intact so a citation never points to another resource.
      sources.push({ title: title.slice(0, 200), url: rawUrl, text: text.slice(0, maxChars) });
    }
  }
  return sources;
}

/**
 * Keep only citations that point at URLs actually supplied by search. Markdown
 * links with unknown targets become their visible label; unknown bare URLs are
 * removed, so the model cannot paste invented sources.
 * @param {string} text
 * @param {ReadonlyArray<{ url?: unknown }>} sources
 * @returns {string}
 */
export function filterAnswerCitations(text, sources) {
  const allowed = new Set(
    (sources ?? [])
      .map(source => typeof source?.url === "string" ? source.url.trim() : "")
      .filter(Boolean),
  );
  let result = typeof text === "string" ? text : "";
  // Any Markdown link is kept only when its target is an exact supplied HTTP(S)
  // source URL; unknown and dangerous schemes (javascript:, data:, file:)
  // collapse to their visible label.
  result = result.replace(/\[([^\]\n]+)\]\(([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)\)/giu, (match, label, target) => allowed.has(target) ? match : label);
  result = result.replace(/https?:\/\/[^\s<>()]+/giu, token => {
    const trimmed = token.replace(/[.,;:!?]+$/u, "");
    if (!allowed.has(trimmed)) return "";
    const suffix = token.slice(trimmed.length);
    return `${trimmed}${suffix}`;
  });
  result = result.replace(/\b(?:javascript|data|vbscript|file):[^\s<>]+/giu, "");
  return result.replace(/[ \t]{2,}/gu, " ").replace(/ +([,.;:!?])/gu, "$1").replace(/ +\n/gu, "\n").trim();
}
