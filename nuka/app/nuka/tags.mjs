// Tag normalization shared by INBOX tasks and INBOX_RAW notes.
// Tags are Latin lowercase slugs with optional digits, `_`, `-`, `+`; emoji
// tokens are kept separately at the end for emotional context.
import { isEmojiSequence } from "./routing/emoji.mjs";

const SEGMENTER = new Intl.Segmenter("und", { granularity: "grapheme" });
const TAG_PATTERN = /^[a-z0-9_+-]+$/u;
const TAG_LIST = "((?:#?[A-Za-z0-9_+-]+(?:[ \\t]*,[ \\t]*|[ \\t]+)?){1,8})";
const SPOKEN_TAG_MARKER = new RegExp(`(?:^|[\\s,;:—-])(?:тег(?:и|ов|ам|ами|ах)?|тэг(?:и|ов)?|х[эе]штег(?:и|ов)?)(?=$|[\\s,;:—-])[\\s:=-]*${TAG_LIST}`, "giu");
const EN_TAG_MARKER = new RegExp(`(?:^|[\\s,;:—-])tags?(?=\\s*[:=])[\\s:=]*${TAG_LIST}`, "giu");
const HASH_TAG = /(?:^|\s)#([a-z0-9_+-]+)/giu;
export const MAX_TAGS = 6;
export const MAX_TAG_EMOJIS = 3;
const MAX_TAG_CHARS = 32;

/**
 * @param {unknown} raw
 * @returns {string[]}
 */
function tagTokens(raw) {
  if (Array.isArray(raw)) return raw.flatMap(tagTokens);
  if (typeof raw !== "string") return [];
  return raw.split(/[\s,]+/u).map(token => token.trim()).filter(Boolean);
}

/**
 * Extract explicitly spoken tag syntax from dictated text, e.g. «теги docs
 * release», «с тегами #blood» or standalone `#lib` tokens.
 * @param {unknown} text
 * @returns {string[]}
 */
export function extractExplicitTags(text) {
  if (typeof text !== "string") return [];
  const tokens = [];
  for (const pattern of [SPOKEN_TAG_MARKER, EN_TAG_MARKER]) {
    for (const match of text.matchAll(pattern)) {
      for (const token of match[1].split(/[\s,]+/u).filter(Boolean).slice(0, 8)) {
        tokens.push(token);
      }
    }
  }
  for (const match of text.matchAll(HASH_TAG)) tokens.push(`#${match[1]}`);
  return tokens;
}

/**
 * Normalize model/user tag tokens into unique lowercase slugs and emoji tokens.
 * @param {unknown} raw
 * @param {{ includeTodo?: boolean }} [options]
 * @returns {{ tags: string[], emojis: string[] }}
 */
export function normalizeTags(raw, { includeTodo = false } = {}) {
  /** @type {string[]} */
  const tags = [];
  /** @type {string[]} */
  const emojis = [];
  const maxTags = MAX_TAGS + (includeTodo ? 1 : 0);
  for (const token of tagTokens(raw)) {
    let text = "";
    for (const { segment } of SEGMENTER.segment(token)) {
      if (isEmojiSequence(segment)) {
        if (emojis.length < MAX_TAG_EMOJIS && !emojis.includes(segment)) emojis.push(segment);
      } else {
        text += segment;
      }
    }
    const cleaned = text.toLowerCase().replace(/^#+/u, "").slice(0, MAX_TAG_CHARS);
    if (!cleaned || !TAG_PATTERN.test(cleaned)) continue;
    if (tags.length >= maxTags || tags.includes(cleaned)) continue;
    tags.push(cleaned);
  }
  if (includeTodo) {
    const existing = tags.indexOf("todo");
    if (existing >= 0) tags.splice(existing, 1);
    tags.unshift("todo");
    tags.splice(MAX_TAGS);
  }
  return { tags, emojis };
}

/**
 * Render normalized tokens as `#tag` entries followed by emoji tokens.
 * @param {unknown} raw
 * @param {{ includeTodo?: boolean }} [options]
 * @returns {string[]}
 */
export function renderTagTokens(raw, options = {}) {
  const normalized = normalizeTags(raw, options);
  return [...normalized.tags.map(tag => `#${tag}`), ...normalized.emojis];
}

/**
 * Render the `Теги: ...` line, or an empty string when there are no tags/emoji.
 * @param {unknown} raw
 * @param {{ includeTodo?: boolean }} [options]
 * @returns {string}
 */
export function formatTagsLine(raw, options = {}) {
  const tokens = renderTagTokens(raw, options);
  return tokens.length > 0 ? `Теги: ${tokens.join(" ")}` : "";
}
