// Deterministic cleanup of dictated text before it becomes a web-search query.
// This runs in local code (no tokens): it removes leading filler/command words
// and collapses whitespace, while keeping the actual entities and wording.
const LEADING_FILLER = /^(?:(?:ну|вот|короче|слушай|скажи|подскажи|пожалуйста|мне)[\s,;:]+)+/iu;

/**
 * @param {unknown} value
 * @param {number} maxChars
 * @returns {string}
 */
export function normalizeSearchText(value, maxChars) {
  if (typeof value !== "string") return "";
  let text = value.replace(/\s+/gu, " ").trim();
  text = text.replace(LEADING_FILLER, "").replace(/\s+/gu, " ").trim();
  return text.slice(0, maxChars);
}
