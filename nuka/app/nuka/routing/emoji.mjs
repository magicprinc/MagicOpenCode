// RGI emoji validation shared by standalone routing (local passthrough) and
// model-output validation for both «смайл» commands.
const RGI_EMOJI = /^\p{RGI_Emoji}$/v;
const EMOJI_MODIFIER_ONLY = /^\p{Emoji_Modifier}+$/u;
const MAX_EMOJI_SEQUENCE = 8;
const SYMBOL_SEGMENTER = new Intl.Segmenter("und", { granularity: "grapheme" });

// RGI_Emoji also contains standalone modifier code points such as U+1F3FD;
// those are only valid as part of a complete emoji, never as a standalone glyph.
/** @param {string} value */
function isRgiEmojiGlyph(value) {
  return RGI_EMOJI.test(value) && !EMOJI_MODIFIER_ONLY.test(value);
}

/**
 * Accept 1–8 concatenated RGI emoji graphemes, with no prose or separators.
 * Segmenting into graphemes keeps the count aligned with visible glyphs
 * instead of UTF-16 code units.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isEmojiSequence(value) {
  if (typeof value !== "string" || value.length === 0) return false;
  let count = 0;
  for (const { segment } of SYMBOL_SEGMENTER.segment(value)) {
    if (!isRgiEmojiGlyph(segment) || ++count > MAX_EMOJI_SEQUENCE) return false;
  }
  return count > 0;
}
