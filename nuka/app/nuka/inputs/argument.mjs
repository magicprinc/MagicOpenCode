import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const PWSH = "C:\\Program Files\\PowerShell\\pwsh.exe";
export const CLIPBOARD_TIMEOUT_MS = 1500;

/** Expected user-facing failures; their message may be pasted instead of raw provider errors. */
export class UserError extends Error {}

/** A URL is fetched only when the whole trimmed clipboard is one http(s) address. */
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
