// Pure helpers for the web-grounded «Ну-ка, отвечай» command: one search query,
// a bounded deduplicated source list, and citation verification after generation.
import { normalizeSearchText } from "./search-query.mjs";
import { extractSingleHttpUrl } from "../inputs/http-url.mjs";

export const MAX_ANSWER_QUERY_CHARS = 300;
export const MAX_PLAN_SEARCH_QUERY_CHARS = 240;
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
 * Derive a public-safe search query for «план»: URL-only input never becomes
 * a search query, and URLs, emails and token-like strings are removed before
 * the remaining draft words are compacted.
 * @param {unknown} draft
 * @returns {string}
 */
export function planSearchQuery(draft) {
  if (typeof draft !== "string") return "";
  if (extractSingleHttpUrl(draft)) return "";
  const scrubbed = draft
    .replace(/https?:\/\/[^\s<>]+/giu, " ")
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu, " ")
    .replace(/\b(?:sk|ghp|gho|ghu|ghs|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b/gu, " ")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/gu, " ");
  return normalizeSearchText(scrubbed, MAX_PLAN_SEARCH_QUERY_CHARS);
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
 * Find the matching closing delimiter for a Markdown link label or target,
 * honoring nesting and backslash escapes, or return -1 when unclosed.
 * @param {string} text
 * @param {number} start
 * @param {string} open
 * @param {string} close
 * @returns {number}
 */
function findMatchingDelimiter(text, start, open, close) {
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
 * Consume the remaining target/title of an inline link up to the outer closing
 * parenthesis, respecting quoted titles and nested parentheses. Returns the
 * index after the closing parenthesis, or -1 when it is unclosed.
 * @param {string} text
 * @param {number} start
 * @returns {number}
 */
function consumeLinkTarget(text, start) {
  let index = start;
  let depth = 0;
  let quote = "";
  while (index < text.length) {
    const char = text[index];
    if (char === "\\") {
      index += 2;
      continue;
    }
    if (quote) {
      if (char === quote) quote = "";
      index++;
      continue;
    }
    if (char === "\"" || char === "'") {
      quote = char;
      index++;
      continue;
    }
    if (char === "(") {
      depth++;
      index++;
      continue;
    }
    if (char === ")") {
      if (depth === 0) return index + 1;
      depth--;
    }
    index++;
  }
  return -1;
}

/**
 * Parse a Markdown inline-link destination with balanced parentheses or an
 * angle-bracket destination, allowing line breaks around the destination.
 * Unsupported forms (for example a title) still consume the complete link so
 * only the visible label survives as plain text.
 * @param {string} text
 * @param {number} openParen
 * @returns {{ end: number, destination: string | null } | null}
 */
function parseInlineDestination(text, openParen) {
  if (text[openParen] !== "(") return null;
  let index = openParen + 1;
  while (index < text.length && /\s/u.test(text[index])) index++;
  if (index >= text.length) return null;
  if (text[index] === ")") return { end: index + 1, destination: null };
  let destination = "";
  if (text[index] === "<") {
    let closeAngle = index + 1;
    while (closeAngle < text.length && text[closeAngle] !== ">" && text[closeAngle] !== "\n" && text[closeAngle] !== "\r") {
      if (text[closeAngle] === "\\" && closeAngle + 1 < text.length) closeAngle++;
      closeAngle++;
    }
    if (text[closeAngle] !== ">") {
      const end = consumeLinkTarget(text, index);
      return end < 0 ? null : { end, destination: null };
    }
    destination = text.slice(index + 1, closeAngle);
    index = closeAngle + 1;
  } else {
    const start = index;
    let depth = 0;
    while (index < text.length) {
      const char = text[index];
      if (char === "\\") {
        index += 2;
        continue;
      }
      if (/\s/u.test(char)) break;
      if (char === "(") {
        depth++;
        index++;
        continue;
      }
      if (char === ")") {
        if (depth === 0) break;
        depth--;
        index++;
        continue;
      }
      index++;
    }
    if (depth !== 0) {
      const end = consumeLinkTarget(text, openParen + 1);
      return end < 0 ? null : { end, destination: null };
    }
    destination = text.slice(start, index);
  }
  while (index < text.length && /\s/u.test(text[index])) index++;
  if (text[index] === ")") {
    return { end: index + 1, destination: destination ? destination : null };
  }
  const end = consumeLinkTarget(text, index);
  return end < 0 ? null : { end, destination: null };
}

/**
 * Check that text after a reference-definition colon contains a complete
 * Markdown destination plus optional quoted/parenthesized title. This prevents
 * ordinary prose after `[label]:` from being consumed as a definition.
 * @param {string} text
 * @returns {boolean}
 */
function isValidReferenceTarget(text) {
  let index = 0;
  while (index < text.length && /[ \t]/u.test(text[index])) index++;
  if (index >= text.length) return false;
  if (text[index] === "<") {
    index++;
    while (index < text.length && text[index] !== ">") {
      if (text[index] === "\\" && index + 1 < text.length) {
        index += 2;
        continue;
      }
      if (text[index] === "<") return false;
      index++;
    }
    if (text[index] !== ">") return false;
    index++;
  } else {
    const start = index;
    let depth = 0;
    while (index < text.length) {
      const char = text[index];
      if (char === "\\") {
        if (index + 1 >= text.length) return false;
        index += 2;
        continue;
      }
      if (/[ \t]/u.test(char)) break;
      if (char === "(") {
        depth++;
        index++;
        continue;
      }
      if (char === ")") {
        if (depth === 0) return false;
        depth--;
        index++;
        continue;
      }
      index++;
    }
    if (index === start || depth !== 0) return false;
  }
  while (index < text.length && /[ \t]/u.test(text[index])) index++;
  if (index >= text.length) return true;
  const opener = text[index];
  const closer = opener === "(" ? ")" : opener;
  if (opener !== "\"" && opener !== "'" && opener !== "(") return false;
  index++;
  let closed = false;
  while (index < text.length) {
    const char = text[index];
    if (char === "\\") {
      index += 2;
      continue;
    }
    if (char === closer) {
      index++;
      closed = true;
      break;
    }
    index++;
  }
  if (!closed) return false;
  while (index < text.length && /[ \t]/u.test(text[index])) index++;
  return index === text.length;
}

/**
 * Remove valid reference-definition blocks, including a destination on the
 * next line, and return their labels for resolving shortcut reference links.
 * Invalid `[label]:` lines without a valid destination stay plain text.
 * @param {string} text
 * @returns {{ text: string, labels: Set<string> }}
 */
function stripReferenceDefinitions(text) {
  const lines = text.split("\n");
  const labels = new Set();
  const kept = [];
  const definition = /^[ \t]{0,3}\[([^\]\n]+)\]:[ \t]*(.*?)[ \t\r]*$/u;
  const titleLine = /^[ \t]*(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\))[ \t]*\r?$/u;
  for (let index = 0; index < lines.length; index++) {
    const match = definition.exec(lines[index]);
    if (!match) {
      kept.push(lines[index]);
      continue;
    }
    let valid = false;
    let nextIndex = index;
    if (match[2]) {
      valid = isValidReferenceTarget(match[2]);
    } else if (index + 1 < lines.length && lines[index + 1].trim() !== "") {
      valid = isValidReferenceTarget(lines[index + 1].trim());
      if (valid) nextIndex = index + 1;
    }
    if (!valid) {
      kept.push(lines[index]);
      continue;
    }
    labels.add(match[1].trim().toLocaleLowerCase("ru"));
    index = nextIndex;
    if (index + 1 < lines.length && titleLine.test(lines[index + 1])) index++;
  }
  return { text: kept.join("\n"), labels };
}

/**
 * Scan text once for Markdown links, autolinks and bare URLs, validating each
 * complete target against the supplied URLs. Allowed targets stay as links or
 * bare URLs; unsupported/unknown links become their visible label; unknown
 * bare URLs are removed.
 * @param {string} text
 * @param {ReadonlySet<string>} allowed
 * @param {ReadonlySet<string>} referenceLabels
 * @returns {string}
 */
function filterCitationsPass(text, allowed, referenceLabels) {
  let output = "";
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === "\\") {
      output += text.slice(index, index + 2);
      index += 2;
      continue;
    }
    if (index === 0 || !/[A-Za-z0-9_]/u.test(text[index - 1])) {
      const scheme = /^(?:javascript|data|vbscript|file):/iu.exec(text.slice(index, index + 12));
      if (scheme) {
        const payloadStart = index + scheme[0].length;
        // Ordinary prose such as `data: 42 rows` is not a URI payload.
        if (payloadStart < text.length && !/[\s<>]/u.test(text[payloadStart])) {
          let end = payloadStart;
          while (end < text.length && !/[\s<>]/u.test(text[end])) end++;
          index = end;
          continue;
        }
      }
    }
    const image = char === "!" && text[index + 1] === "[";
    if (char === "[" || image) {
      const openLabel = image ? index + 1 : index;
      const closeLabel = findMatchingDelimiter(text, openLabel, "[", "]");
      if (closeLabel > openLabel) {
        const next = text[closeLabel + 1];
        const label = text.slice(openLabel + 1, closeLabel);
        if (next === "(") {
          const target = parseInlineDestination(text, closeLabel + 1);
          if (target) {
            if (!image && target.destination !== null && allowed.has(target.destination)) {
              const filteredLabel = filterCitationsPass(label, allowed, referenceLabels);
              output += filteredLabel === label
                ? text.slice(index, target.end)
                : `[${filteredLabel}]${text.slice(closeLabel + 1, target.end)}`;
            } else {
              output += filterCitationsPass(label, allowed, referenceLabels);
            }
            index = target.end;
            continue;
          }
        } else if (next === "[") {
          const closeReference = findMatchingDelimiter(text, closeLabel + 1, "[", "]");
          if (closeReference > closeLabel + 1) {
            output += filterCitationsPass(label, allowed, referenceLabels);
            index = closeReference + 1;
            continue;
          }
        } else if (referenceLabels.has(label.trim().toLocaleLowerCase("ru"))) {
          output += filterCitationsPass(label, allowed, referenceLabels);
          index = closeLabel + 1;
          continue;
        }
      }
    }
    if (char === "<") {
      const close = text.indexOf(">", index + 1);
      if (close > index + 1 && !/[\s<]/u.test(text.slice(index + 1, close))) {
        const target = text.slice(index + 1, close);
        if (/^https?:\/\//iu.test(target)) {
          if (allowed.has(target)) output += text.slice(index, close + 1);
          index = close + 1;
          continue;
        }
      }
    }
    if ((char === "h" || char === "H") && /^https?:\/\//iu.test(text.slice(index, index + 8))) {
      let end = index;
      let depth = 0;
      while (end < text.length) {
        const current = text[end];
        if (/[\s<>]/u.test(current)) break;
        if (current === "(") depth++;
        else if (current === ")") {
          if (depth === 0) break;
          depth--;
        }
        end++;
      }
      const candidate = text.slice(index, end);
      let target = candidate;
      let suffix = "";
      while (target && !allowed.has(target)) {
        const last = target.at(-1);
        if (last === undefined || !/[.,;:!?…]/u.test(last)) break;
        suffix = `${last}${suffix}`;
        target = target.slice(0, -1);
      }
      if (allowed.has(target)) output += `${target}${suffix}`;
      else output += suffix;
      index = end;
      continue;
    }
    output += char;
    index++;
  }
  return output;
}

/**
 * Keep only citations that point at URLs actually supplied by search. Markdown
 * links, reference links and autolinks are validated by their complete target
 * in one pass; unknown targets collapse to plain labels, unknown bare URLs and
 * reference definitions are removed, so the model cannot paste invented sources.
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
  const prepared = stripReferenceDefinitions(typeof text === "string" ? text : "");
  const result = filterCitationsPass(prepared.text, allowed, prepared.labels);
  return result
    .replace(/[ \t]{2,}/gu, " ")
    .replace(/ +([,.;:!?])/gu, "$1")
    .replace(/ +\n/gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}
