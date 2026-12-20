import { readFile, appendFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import net from "node:net";

export const INBOX_PATH = "C:\\DOC_APR\\ya\\PLAN\\INBOX.md";

/**
 * Status markers at the start of an INBOX task heading. Replace only the
 * marker in place when a task changes state; keep timestamp, anchor and title.
 */
export const TASK_STATUS = Object.freeze({
  open: "☐",
  done: "✅",
  delayed: "⏳",
  failed: "❌",
});

const LOCK_RETRY_MS = 40;
const DEFAULT_LOCK_TIMEOUT_MS = 3000;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Name of the OS-managed lock lease for one inbox file. On Windows it is a
 * named pipe; on POSIX an abstract Unix socket. In both cases the kernel
 * releases the name as soon as the holding process exits, so there are no
 * stale lock files to recover and no recovery process can steal a live lease.
 */
export function inboxLockName(inboxPath) {
  const normalized = process.platform === "win32" ? resolve(inboxPath).toLowerCase() : resolve(inboxPath);
  const digest = createHash("sha256").update(normalized).digest("hex").slice(0, 24);
  if (process.platform === "win32") {
    const bs = String.fromCharCode(92);
    return `${bs}${bs}.${bs}pipe${bs}nuka-inbox-${digest}`;
  }
  return `\0nuka-inbox-${digest}`;
}

/**
 * Acquire an exclusive kernel lease. A second listener gets EADDRINUSE while
 * the first process is alive; it polls every LOCK_RETRY_MS until deadline.
 */
async function acquireInboxLock(inboxPath, timeoutMs) {
  const pipeName = inboxLockName(inboxPath);
  const deadline = Date.now() + Math.max(0, timeoutMs);
  for (;;) {
    if (Date.now() >= deadline) throw new Error("INBOX.md занят другим помощником");
    const server = net.createServer();
    const outcome = await new Promise(resolveOutcome => {
      let settled = false;
      const settle = value => {
        if (settled) return;
        settled = true;
        server.removeListener("error", onError);
        server.removeListener("listening", onListening);
        resolveOutcome(value);
      };
      const onError = error => settle({ error });
      const onListening = () => settle({ ok: true });
      server.once("error", onError);
      server.once("listening", onListening);
      try {
        server.listen(pipeName);
      } catch (error) {
        onError(error);
      }
    });
    if (outcome.ok) {
      return {
        close: () => new Promise(resolveClose => {
          server.close(() => resolveClose());
        }),
      };
    }
    if (outcome.error?.code !== "EADDRINUSE") throw outcome.error;
    if (Date.now() >= deadline) throw new Error("INBOX.md занят другим помощником");
    await wait(LOCK_RETRY_MS);
  }
}

async function releaseInboxLock(lock) {
  try {
    await lock.close();
  } catch {
    // Kernel releases the pipe/socket even if graceful close was interrupted.
  }
}

/**
 * @param {unknown} value
 * @param {number} maxLength
 * @returns {string}
 */
function cleanText(value, maxLength) {
  if (typeof value !== "string") return "";
  let cleaned = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    cleaned += code < 0x20 || code === 0x7f ? " " : char;
  }
  return cleaned.replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function localTimestamp() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  const hour = String(now.getHours()).padStart(2, "0");
  const minute = String(now.getMinutes()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}T${hour}:${minute}`;
}

/**
 * Plain text for Markdown notes: neutralize links, images and embedded HTML.
 * @param {unknown} value
 * @param {number} maxLength
 * @returns {string}
 */
function plainText(value, maxLength) {
  const text = cleanText(value, maxLength * 2)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]*>/g, " ");
  return cleanText(text, maxLength);
}

/**
 * Escape Markdown syntax when writing plain task fields into INBOX.md.
 * @param {string} value
 * @returns {string}
 */
export function escapeMarkdownText(value) {
  return value.replace(/([\\`*_{}[\]()<>!#|~])/g, "\\$1");
}

/**
 * Validate the model's JSON before any file access.
 * @param {unknown} raw
 * @returns {{ slug: string, title: string, description: string }}
 */
export function parseTaskResult(raw) {
  if (typeof raw !== "string") throw new Error("Task result is not text");
  let text = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  if (fenced) text = fenced[1].trim();
  const data = JSON.parse(text);
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Task result is not an object");
  const title = plainText(data.title, 120).replace(/^#+\s*/, "");
  const description = plainText(data.description, 2000);
  if (!title || !description) throw new Error("Task needs a title and description");
  const words = typeof data.slug === "string"
    ? data.slug.toLowerCase().replace(/[^a-z0-9]+/g, "_").split("_").filter(Boolean).slice(0, 2)
    : [];
  const slug = words.join("_").slice(0, 32).replace(/_+$/, "") || "task";
  return { slug, title, description };
}

/**
 * Append one task without rewriting existing notes. A short-lived OS-managed
 * lease serializes concurrent helpers so anchor selection and the append are
 * one critical section and another writer cannot corrupt the file.
 * New tasks start with the `☐` status marker; only the marker needs replacing
 * later (`TASK_STATUS`) to change state without touching history.
 * @param {{slug: string, title: string, description: string}} task
 * @param {string} inboxPath
 * @param {{ lockTimeoutMs?: number, deadlineAt?: number, createdAt?: string }} options
 */
export async function appendTask(task, inboxPath = INBOX_PATH, {
  lockTimeoutMs = DEFAULT_LOCK_TIMEOUT_MS,
  deadlineAt,
  createdAt = localTimestamp(),
} = {}) {
  const title = plainText(task.title, 120);
  const description = plainText(task.description, 2000);
  if (!title || !description) throw new Error("Task needs a title and description");

  // With a command deadline, keep polling until the shared budget is nearly
  // exhausted instead of giving up on the first busy attempt. An already
  // expired command must never append, even when the inbox is unlocked.
  const hasCommandDeadline = typeof deadlineAt === "number";
  const effectiveDeadline = hasCommandDeadline ? deadlineAt : Date.now() + lockTimeoutMs;
  const reserveMs = hasCommandDeadline ? 200 : 0;
  const lockBudget = effectiveDeadline - Date.now() - reserveMs;
  if (lockBudget <= 0) throw new Error("Время на запись в INBOX.md истекло");
  const lock = await acquireInboxLock(inboxPath, lockBudget);
  try {
    const existing = await readFile(inboxPath, "utf8");
    let number = 1;
    let anchor;
    do {
      anchor = `${task.slug}_${number}`;
      number++;
    } while (existing.includes(anchor));

    const newline = existing.includes("\r\n") ? "\r\n" : "\n";
    const separator = existing.length === 0
      ? ""
      : existing.endsWith(newline + newline)
        ? ""
        : existing.endsWith(newline) ? newline : newline + newline;
    const block = `##${TASK_STATUS.open} ${createdAt} ┼ ${anchor} ┼ ${escapeMarkdownText(title)}${newline}${newline}${escapeMarkdownText(description)}${newline}`;
    if (Date.now() + reserveMs > effectiveDeadline) throw new Error("Время на запись в INBOX.md истекло");
    await appendFile(inboxPath, separator + block, "utf8");
    return { anchor, title, description };
  } finally {
    await releaseInboxLock(lock);
  }
}
