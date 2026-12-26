// Local cleanup post-processing for short inline dictation corrections.
// When a user dictates a word or a 2–3 word fragment into an existing sentence,
// the model tends to treat it as a standalone sentence and return «Слово.»;
// strip that sentence formatting while keeping Latin acronyms and terms intact.
// Hex's local ASR may already add capitalization/periods before Nuka sees the
// text, so short-input detection relies on word count, not source punctuation.

const WORD = /[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu;
const TRAILING_SENTENCE_PUNCTUATION = /[\s.!?,;:…]+$/u;
const QUESTION_OR_EXCLAMATION_END = /[?!]$/u;
// Standalone paths, file names, versioned identifiers and qualified names must
// not be stripped as if they were a prose fragment.
const STANDALONE_LITERAL = /^(?:[A-Za-z]:[\\/]|[^\s]*[\\/][^\s]*|[^\s]+\.[A-Za-z0-9]{1,16})$/u;

/**
 * @param {string} text
 * @returns {number}
 */
export function wordCount(text) {
  return [...text.matchAll(WORD)].length;
}

/**
 * Short inline dictation is treated as a correction, not a standalone sentence:
 * for 1–3 words remove trailing sentence punctuation while preserving the
 * model's casing so proper names (Москва, Андрей) stay capitalized and ordinary
 * words stay lowercase as requested by the prompt. Preserve a returned
 * question/exclamation for 2–3 words and leave longer dictation alone.
 * @param {string} input
 * @param {string} output
 * @returns {string}
 */
export function normalizeCleanupText(input, output) {
  const trimmed = output.trim();
  const source = typeof input === "string" ? input.trim() : "";
  if (STANDALONE_LITERAL.test(source)) return trimmed;
  const words = wordCount(input);
  if (words === 0 || words > 3) return trimmed;
  if (words > 1 && QUESTION_OR_EXCLAMATION_END.test(trimmed)) return trimmed;
  const stripped = trimmed.replace(TRAILING_SENTENCE_PUNCTUATION, "");
  return stripped || trimmed;
}
