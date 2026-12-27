// Local cleanup post-processing for short inline dictation corrections.
// When a user dictates a word or a 2–3 word fragment into an existing sentence,
// the model tends to treat it as a standalone sentence and return «Слово.»;
// strip that sentence formatting while keeping Latin acronyms and terms intact.
// Hex's local ASR may already add capitalization/periods before Nuka sees the
// text, so short-input detection relies on word count, not source punctuation.

import { extractSingleHttpUrl } from "../inputs/http-url.mjs";

const WORD = /[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu;
const TRAILING_SENTENCE_PUNCTUATION = /[\s.!?,;:…]+$/u;
const QUESTION_OR_EXCLAMATION_END = /[?!]$/u;
// Explicit source punctuation that carries meaning in a short inline fragment:
// questions/exclamations and command/code delimiters such as `git show HEAD:`
// or `./run.sh;`, including combinations like `?!`.
const SOURCE_SIGNIFICANT_SUFFIX = /([?!:;]+)$/u;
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
 * words stay lowercase as requested by the prompt. Explicit source suffixes
 * (`?`, `!`, `:`, `;` and sequences such as `?!`) are restored even for one
 * word or a standalone literal, so `Да?` keeps its question mark,
 * `git show HEAD:` keeps its colon and `./run.sh;` keeps its semicolon, while
 * model-added marks on a plain one-word fragment are stripped. Preserve a
 * returned question/exclamation for 2–3 words and leave longer dictation alone.
 * @param {string} input
 * @param {string} output
 * @returns {string}
 */
export function normalizeCleanupText(input, output) {
  const trimmed = output.trim();
  if (!trimmed) return trimmed;
  const source = typeof input === "string" ? input.trim() : "";
  const sourceSuffix = SOURCE_SIGNIFICANT_SUFFIX.exec(source)?.[1] ?? "";
  if (STANDALONE_LITERAL.test(source)) {
    // Literal file names may contain punctuation such as `./release.;`, so
    // compare and restore the complete source trailing punctuation sequence.
    const literalSuffix = TRAILING_SENTENCE_PUNCTUATION.exec(source)?.[0] ?? "";
    const outputSuffix = TRAILING_SENTENCE_PUNCTUATION.exec(trimmed)?.[0] ?? "";
    if (!literalSuffix || outputSuffix === literalSuffix) return trimmed;
    const stripped = trimmed.replace(TRAILING_SENTENCE_PUNCTUATION, "");
    return stripped ? `${stripped}${literalSuffix}` : trimmed;
  }
  const words = wordCount(input);
  if (words === 0 || words > 3) return trimmed;
  if (!sourceSuffix && words > 1 && QUESTION_OR_EXCLAMATION_END.test(trimmed)) return trimmed;
  const stripped = trimmed.replace(TRAILING_SENTENCE_PUNCTUATION, "");
  if (!stripped) return trimmed;
  // Explicit source punctuation wins over a model-added or missing final mark;
  // for a plain source marker only model-returned explicit marks survive above.
  return sourceSuffix ? `${stripped}${sourceSuffix}` : stripped;
}

/**
 * Minimal «as is» output: keep internal punctuation/casing from the model, but
 * remove any final sentence punctuation as requested for inline insertion.
 * @param {string} output
 * @returns {string}
 */
export function normalizeAsIsText(output) {
  const trimmed = typeof output === "string" ? output.trim() : "";
  if (!trimmed) return trimmed;
  // A standalone URL is a literal, not prose: keep valid trailing punctuation
  // such as `!` that belongs to the URL itself.
  if (extractSingleHttpUrl(trimmed)) return trimmed;
  const stripped = trimmed.replace(/[\s.,;:!?…]+$/u, "");
  return stripped || trimmed;
}
