import { execFile } from "node:child_process";
import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { extractSingleHttpUrl } from "./http-url.mjs";
import { MAX_IMAGE_ASSET_BYTES } from "./media-types.mjs";

export { extractSingleHttpUrl };

const run = promisify(execFile);
export const MAX_CLIPBOARD_IMAGE_PIXELS = 40_000_000;
const CLIPBOARD_IMAGE_SCRIPT = [
  "$ErrorActionPreference = 'Stop';",
  "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false);",
  "try {",
  "Add-Type -AssemblyName System.Windows.Forms;",
  "Add-Type -AssemblyName System.Drawing;",
  "$img = [System.Windows.Forms.Clipboard]::GetImage();",
  "} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }",
  "if ($null -eq $img) { [Console]::Out.Write('none'); exit 0 }",
  "$maxPixels = [long]$env.NUKA_CLIPBOARD_IMAGE_MAX_PIXELS;",
  "if ($img.Width -le 0 -or $img.Height -le 0 -or ([long]$img.Width * [long]$img.Height) -gt $maxPixels) { $img.Dispose(); [Console]::Out.Write('too-large'); exit 0 }",
  "try { $img.Save($env:NUKA_CLIPBOARD_IMAGE_PATH, [System.Drawing.Imaging.ImageFormat]::Png); [Console]::Out.Write('image') } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 } finally { $img.Dispose() }",
].join(" ");
const PWSH = "pwsh";
export const CLIPBOARD_TIMEOUT_MS = 1500;

/** Expected user-facing failures; their message may be pasted instead of raw provider errors. */
export class UserError extends Error {}

/**
 * Read the Windows clipboard through a fixed PowerShell 7 command. Dictated
 * text is never interpolated into arguments or written to logs; failures are
 * deliberately generic so a provider/clipboard error cannot leak its content.
 */
export async function readClipboardText({ runCommand = run, timeoutMs = CLIPBOARD_TIMEOUT_MS } = {}) {
  let stdout;
  try {
    const result = await runCommand(PWSH, [
      "-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
      "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); Get-Clipboard -Raw",
    ], { timeout: timeoutMs, maxBuffer: 1_100_000, encoding: "utf8", windowsHide: true });
    stdout = result.stdout;
  } catch {
    throw new UserError("Не удалось прочитать буфер обмена.");
  }
  const text = String(stdout ?? "").replace(/\r\n?/g, "\n").replaceAll(String.fromCharCode(0), "").trim();
  if (!text) throw new UserError("Буфер обмена пуст.");
  return text;
}

/**
 * Read a bitmap image from the Windows clipboard as PNG bytes, or null when
 * the clipboard has no image. The image is written to a private temp file by
 * the fixed PowerShell script so large bitmaps never travel through stdout.
 */
export async function readClipboardImage({
  runCommand = run,
  timeoutMs = CLIPBOARD_TIMEOUT_MS,
  maxBytes = MAX_IMAGE_ASSET_BYTES,
  maxPixels = MAX_CLIPBOARD_IMAGE_PIXELS,
} = {}) {
  let directory;
  try {
    directory = await mkdtemp(join(tmpdir(), "nuka-clip-image-"));
    const outputPath = join(directory, "clipboard.png");
    let stdout;
    try {
      const result = await runCommand(PWSH, [
        "-NoLogo", "-NoProfile", "-NonInteractive", "-Sta",
        "-Command", CLIPBOARD_IMAGE_SCRIPT,
      ], {
        timeout: timeoutMs,
        maxBuffer: 4096,
        encoding: "utf8",
        windowsHide: true,
        env: {
          ...process.env,
          NUKA_CLIPBOARD_IMAGE_PATH: outputPath,
          NUKA_CLIPBOARD_IMAGE_MAX_PIXELS: String(maxPixels),
        },
      });
      stdout = result.stdout;
    } catch {
      throw new UserError("Не удалось прочитать изображение из буфера обмена.");
    }
    const marker = String(stdout ?? "").trim();
    if (marker === "none") return null;
    if (marker === "too-large") throw new UserError("Изображение из буфера слишком большое.");
    if (marker !== "image") throw new UserError("Не удалось прочитать изображение из буфера обмена.");
    let handle;
    try {
      handle = await open(outputPath, "r");
      const info = await handle.stat();
      if (!info.isFile() || info.size <= 0) throw new Error("empty");
      if (info.size > maxBytes) throw new UserError("Изображение из буфера слишком большое.");
      const image = Buffer.alloc(info.size);
      const { bytesRead } = await handle.read(image, 0, info.size, 0);
      if (bytesRead !== info.size) throw new Error("incomplete");
      return image;
    } catch (error) {
      if (error instanceof UserError) throw error;
      throw new UserError("Не удалось прочитать изображение из буфера обмена.");
    } finally {
      await handle?.close().catch(() => {});
    }
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}
