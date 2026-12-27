import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { extractSingleHttpUrl } from "./http-url.mjs";

export { extractSingleHttpUrl };

const run = promisify(execFile);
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
