// Local cleanup post-processing for short inline dictation corrections.
// When a user dictates a word or a 2–3 word fragment into an existing sentence,
// the model tends to treat it as a standalone sentence and return «Слово.»;
// strip that sentence formatting while keeping Latin acronyms and terms intact.
// Hex's local ASR may already add capitalization/periods before Nuka sees the
// text, so short-input detection relies on word count, not source punctuation.

const WORD = /[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu;
const TRAILING_SENTENCE_PUNCTUATION = /[\s.!?,;:…]+$/u;
const QUESTION_OR_EXCLAMATION_END = /[?!]$/u;
const CYRILLIC_START = /^\p{Script=Cyrillic}/u;
// Standalone paths, file names, versioned identifiers and qualified names must
// not be lowercased or stripped as if they were a prose fragment.
const STANDALONE_LITERAL = /^(?:[A-Za-z]:[\\/]|[^\s]*[\\/][^\s]*|[^\s]+\.[A-Za-z0-9]{1,16})$/u;

/**
 * @param {string} text
 * @returns {number}
 */
export function wordCount(text) {
  return [...text.matchAll(WORD)].length;
}

/** @param {string} text */
function lowercaseCyrillicStart(text) {
  if (!CYRILLIC_START.test(text)) return text;
  return text.charAt(0).toLocaleLowerCase("ru") + text.slice(1);
}

/**
 * Short inline dictation is treated as a correction, not a standalone sentence:
 * for 1–3 words remove trailing sentence punctuation and lowercase a Cyrillic
 * first letter (including proper names, matching the cleanup prompt). Preserve
 * a returned question/exclamation for 2–3 words and leave longer dictation
 * alone. Latin words keep their model casing so GitHub, Kafka and SMS survive.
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
  if (!stripped) return trimmed;
  return lowercaseCyrillicStart(stripped);
}
