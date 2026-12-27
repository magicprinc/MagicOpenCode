// Pure HTTP(S)-URL classification shared by clipboard, cleanup and note helpers.
/**
 * A URL is fetched only when the whole trimmed input is one http(s) address.
 * @param {unknown} text
 * @returns {URL | null}
 */
export function extractSingleHttpUrl(text) {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (!trimmed || /\s/u.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}
