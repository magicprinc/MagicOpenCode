// Save clipboard images and downloaded media into the fixed PLAN/assets folder.
// Filenames are generated from a sanitized hint + content hash; user input never
// chooses paths, and exclusive writes make concurrent saves safe.
import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, open, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { matchesMediaSignature, mediaExtension, normalizeMediaType } from "./media-types.mjs";

export const ASSETS_DIR = "C:\\DOC_APR\\ya\\PLAN\\assets";
export const ASSETS_RELATIVE_DIR = "assets";

/**
 * @param {unknown} rawUrl
 * @param {string} fallback
 * @returns {string}
 */
export function safeAssetBase(rawUrl, fallback = "asset") {
  let base = "";
  try {
    const url = new URL(String(rawUrl));
    const raw = url.pathname.split("/").filter(Boolean).pop() ?? "";
    let decoded = raw;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      decoded = raw;
    }
    base = decoded.replace(/\.[^.]+$/u, "");
  } catch {
    base = "";
  }
  const slug = base
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9_-]+/gu, "-")
    .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/gu, "")
    .slice(0, 48)
    .replace(/[^A-Za-z0-9]+$/gu, "")
    .toLowerCase();
  return slug || fallback;
}

/**
 * Return the default readable filename hint for a media type.
 * @param {unknown} contentType
 * @returns {string}
 */
function defaultBase(contentType) {
  const type = normalizeMediaType(contentType);
  if (type === "application/pdf") return "document";
  if (type.startsWith("video/")) return "video";
  return "image";
}

/**
 * Save bytes under assetsDir with a content-hash filename and return safe
 * relative/Markdown reference metadata.
 * @param {Buffer} buffer
 * @param {{ contentType: string, sourceUrl?: string, assetsDir?: string, hint?: string }} options
 * @returns {Promise<{ filename: string, path: string, relativePath: string, markdownLink: string, contentType: string, bytes: number }>}
 */
export async function saveAssetBuffer(buffer, {
  contentType,
  sourceUrl = "",
  assetsDir = ASSETS_DIR,
  hint = "",
}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new Error("Пустой медиафайл");
  const type = normalizeMediaType(contentType);
  const extension = mediaExtension(type);
  if (!extension) throw new Error("Неподдерживаемый тип медиафайла");
  if (!matchesMediaSignature(buffer, type)) throw new Error("Содержимое файла не соответствует типу медиафайла");
  const hash = createHash("sha256").update(buffer).digest("hex").slice(0, 12);
  const base = safeAssetBase(sourceUrl, hint || defaultBase(type));
  const filename = `${base}-${hash}${extension}`;
  await mkdir(assetsDir, { recursive: true });
  const assetPath = join(assetsDir, filename);
  const tempPath = join(assetsDir, `.tmp-${process.pid}-${randomUUID()}`);
  let handle;
  try {
    handle = await open(tempPath, "wx");
    await handle.writeFile(buffer);
    await handle.sync();
    await handle.close();
    handle = undefined;
    try {
      // Hard-link publishes only the completed temp file and never overwrites.
      await link(tempPath, assetPath);
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      const existing = await readFile(assetPath);
      if (!existing.equals(buffer)) throw new Error("Файл с тем же именем уже существует и отличается");
    }
  } finally {
    if (handle) await handle.close().catch(() => {});
    await unlink(tempPath).catch(() => {});
  }
  return {
    filename,
    path: assetPath,
    relativePath: `${ASSETS_RELATIVE_DIR}/${filename}`,
    markdownLink: `[${filename}](${ASSETS_RELATIVE_DIR}/${filename})`,
    contentType: type,
    bytes: buffer.length,
  };
}
