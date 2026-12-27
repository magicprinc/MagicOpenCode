// Pure media-type allowlist and extension mapping for saved clipboard/URL assets.
// SVG is intentionally excluded because it can carry active content.
export const MAX_IMAGE_ASSET_BYTES = 15 * 1024 * 1024;
export const MAX_PDF_ASSET_BYTES = 25 * 1024 * 1024;
export const MAX_VIDEO_ASSET_BYTES = 50 * 1024 * 1024;

/** @type {Readonly<Record<string, string>>} */
export const MEDIA_EXTENSIONS = Object.freeze({
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/bmp": ".bmp",
  "image/avif": ".avif",
  "image/tiff": ".tiff",
  "application/pdf": ".pdf",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov",
  "video/x-matroska": ".mkv",
  "video/x-msvideo": ".avi",
  "video/mpeg": ".mpg",
  "video/ogg": ".ogv",
});

/**
 * Normalize a Content-Type value to its lower-case media type.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeMediaType(value) {
  return typeof value === "string" ? value.split(";")[0].trim().toLowerCase() : "";
}

/**
 * Return the safe file extension for an allowed media type, or an empty string
 * when the type is not supported.
 * @param {unknown} contentType
 * @returns {string}
 */
export function mediaExtension(contentType) {
  const type = normalizeMediaType(contentType);
  return Object.hasOwn(MEDIA_EXTENSIONS, type) ? MEDIA_EXTENSIONS[type] : "";
}

/**
 * @param {unknown} contentType
 * @returns {boolean}
 */
export function isMediaContentType(contentType) {
  return mediaExtension(contentType) !== "";
}

/**
 * @param {unknown} contentType
 * @returns {number}
 */
export function mediaMaxBytes(contentType) {
  const type = normalizeMediaType(contentType);
  if (type === "application/pdf") return MAX_PDF_ASSET_BYTES;
  if (type.startsWith("image/")) return MAX_IMAGE_ASSET_BYTES;
  return MAX_VIDEO_ASSET_BYTES;
}

/**
 * @param {Uint8Array} bytes
 * @param {number} offset
 * @param {string} text
 * @returns {boolean}
 */
function hasAsciiAt(bytes, offset, text) {
  if (bytes.length < offset + text.length) return false;
  for (let index = 0; index < text.length; index++) {
    if (bytes[offset + index] !== text.charCodeAt(index)) return false;
  }
  return true;
}

/**
 * Verify magic bytes / container signatures for the allowlisted media type.
 * The HTTP Content-Type header is only a claim; mismatched bytes are rejected.
 * @param {unknown} buffer
 * @param {unknown} contentType
 * @returns {boolean}
 */
export function matchesMediaSignature(buffer, contentType) {
  if (!(buffer instanceof Uint8Array) || buffer.length === 0) return false;
  const type = normalizeMediaType(contentType);
  const b = buffer;
  switch (type) {
    case "image/png":
      return b.length >= 24
        && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
        && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a
        && hasAsciiAt(b, 12, "IHDR")
        && ((b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19]) > 0
        && ((b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23]) > 0;
    case "image/jpeg":
    case "image/jpg":
      return b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case "image/gif":
      return hasAsciiAt(b, 0, "GIF87a") || hasAsciiAt(b, 0, "GIF89a");
    case "image/webp":
      return b.length >= 12 && hasAsciiAt(b, 0, "RIFF") && hasAsciiAt(b, 8, "WEBP");
    case "image/bmp":
      return b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d;
    case "image/avif":
      return b.length >= 12 && hasAsciiAt(b, 4, "ftyp")
        && (hasAsciiAt(b, 8, "avif") || hasAsciiAt(b, 8, "avis"));
    case "image/tiff":
      return (b.length >= 4 && b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0x00)
        || (b.length >= 4 && b[0] === 0x4d && b[1] === 0x4d && b[2] === 0x00 && b[3] === 0x2a);
    case "application/pdf":
      // PDF header must start the file and carry a plausible major.minor version.
      return b.length >= 8
        && hasAsciiAt(b, 0, "%PDF-")
        && (b[5] === 0x31 || b[5] === 0x32)
        && b[6] === 0x2e
        && b[7] >= 0x30 && b[7] <= 0x39;
    case "video/mp4":
    case "video/quicktime":
      return b.length >= 12 && hasAsciiAt(b, 4, "ftyp");
    case "video/webm":
    case "video/x-matroska":
      return b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3;
    case "video/x-msvideo":
      return b.length >= 12 && hasAsciiAt(b, 0, "RIFF") && hasAsciiAt(b, 8, "AVI ");
    case "video/mpeg":
      return b.length >= 4 && b[0] === 0x00 && b[1] === 0x00 && b[2] === 0x01
        && (b[3] === 0xba || b[3] === 0xb3);
    case "video/ogg":
      return b.length >= 4 && hasAsciiAt(b, 0, "OggS");
    default:
      return false;
  }
}
