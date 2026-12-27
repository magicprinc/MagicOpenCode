// Fetch-only URL loader with an end-to-end deadline:
// DNS → validated pinned IP → manual redirects → bounded body → Markdown worker.
// Every destination is revalidated; private/link-local/loopback ranges never connect.
import http from "node:http";
import https from "node:https";
import { lookup as defaultLookup } from "node:dns/promises";
import { Worker } from "node:worker_threads";
import ipaddr from "ipaddr.js";
import { UserError } from "./argument.mjs";
import { isMediaContentType, matchesMediaSignature, mediaMaxBytes } from "./media-types.mjs";

export const FETCH_TIMEOUT_MS = 5000;
export const ASSET_FETCH_TIMEOUT_MS = 15000;
export const MAX_REDIRECTS = 3;
export const MAX_BODY_BYTES = 2 * 1024 * 1024;
export const MAX_MARKDOWN_CHARS = 20000;
export const MAX_URL_LENGTH = 4096;

const ALLOWED_TYPES = new Set(["text/html", "application/xhtml+xml", "text/plain", "text/markdown"]);

/** Only globally routable unicast addresses are allowed; mapped IPv6 is checked as IPv4. */
export function isPublicAddress(address) {
  try {
    let parsed = ipaddr.parse(address);
    if (parsed.kind() === "ipv6" && parsed.isIPv4MappedAddress()) parsed = parsed.toIPv4Address();
    return parsed.range() === "unicast";
  } catch {
    return false;
  }
}

export function validateHttpUrl(rawUrl) {
  let url;
  try {
    url = rawUrl instanceof URL ? new URL(rawUrl.href) : new URL(String(rawUrl));
  } catch {
    throw new UserError("Ссылка имеет неверный формат.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UserError("Поддерживаются только ссылки http:// и https://.");
  }
  if (url.href.length > MAX_URL_LENGTH) throw new UserError("Ссылка слишком длинная.");
  if (url.username || url.password) throw new UserError("Ссылки с логином и паролем не поддерживаются.");
  if (url.port !== "") throw new UserError("Поддерживаются только стандартные порты 80 и 443.");
  return url;
}

/**
 * Run synchronous HTML conversion in a worker under the remaining fetch budget.
 * The worker is terminated as soon as the deadline expires.
 */
export function convertWithDeadline(html, deadlineAt) {
  return new Promise((resolve, reject) => {
    const remaining = deadlineAt - Date.now();
    if (remaining <= 0) {
      reject(new UserError("Сайт не ответил вовремя."));
      return;
    }
    let settled = false;
    let worker;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      callback(value);
    };
    const stopWorker = () => {
      try { worker?.terminate().catch(() => {}); } catch {}
    };
    const timer = setTimeout(() => {
      stopWorker();
      finish(reject, new UserError("Сайт не ответил вовремя."));
    }, remaining);
    try {
      worker = new Worker(new URL("./html-worker.mjs", import.meta.url), { workerData: { html } });
    } catch {
      finish(reject, new UserError("Не удалось преобразовать страницу."));
      return;
    }
    worker.once("message", message => {
      if (message?.ok && typeof message.markdown === "string") {
        stopWorker();
        finish(resolve, message.markdown);
      } else {
        stopWorker();
        finish(reject, new UserError("Не удалось преобразовать страницу."));
      }
    });
    worker.once("error", () => {
      stopWorker();
      finish(reject, new UserError("Не удалось преобразовать страницу."));
    });
    worker.once("exit", () => {
      if (!settled) finish(reject, new UserError("Не удалось преобразовать страницу."));
    });
  });
}

function decodeBody(body, contentType) {
  const charset = /charset\s*=\s*"?([^";\s]+)/i.exec(contentType ?? "")?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset, { fatal: false }).decode(body);
  } catch {
    return new TextDecoder("utf-8", { fatal: false }).decode(body);
  }
}

/**
 * Resolve once and reject if ANY answer is non-public. The single validated
 * IP is pinned into the HTTP request, preventing DNS rebinding between lookup
 * and connect. DNS itself is raced against the same deadline as the fetch.
 */
async function resolveAndValidate(hostname, resolveHost, deadlineAt) {
  const remaining = deadlineAt - Date.now();
  if (remaining <= 0) throw new UserError("Сайт не ответил вовремя.");
  let timer;
  let records;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new UserError("Сайт не ответил вовремя.")), remaining);
    });
    records = await Promise.race([
      Promise.resolve().then(() => resolveHost(hostname, { all: true, verbatim: true })),
      timeout,
    ]);
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError("Не удалось найти сайт по ссылке.");
  } finally {
    clearTimeout(timer);
  }
  const list = Array.isArray(records) ? records : records ? [records] : [];
  if (list.length === 0 || list.some(record => typeof record?.address !== "string" || !isPublicAddress(record.address))) {
    throw new UserError("Ссылка ведёт на недопустимый или внутренний адрес.");
  }
  const first = list[0];
  return { address: first.address, family: first.family ?? (first.address.includes(":") ? 6 : 4) };
}

/** Real HTTP adapter boundary: connect only to the already-validated pinned address. */
export function requestPinned(url, pinned, deadlineAt, requestImpl, {
  allowedTypes = ALLOWED_TYPES,
  isAllowedType,
  maxBytes = MAX_BODY_BYTES,
  accept = "text/html,application/xhtml+xml,text/plain,text/markdown;q=0.9,*/*;q=0.1",
  unsupportedMessage = "Страница не является текстом или HTML.",
  tooLargeMessage = "Страница слишком большая.",
  incompleteMessage = "Страница загружена не полностью.",
} = {}) {
  return new Promise((resolve, reject) => {
    const remaining = deadlineAt - Date.now();
    if (remaining <= 0) {
      reject(new UserError("Сайт не ответил вовремя."));
      return;
    }
    const signal = AbortSignal.timeout(remaining);
    let settled = false;
    let request;
    let response;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      callback(value);
    };
    const onTimeout = () => {
      try { request?.destroy(); } catch {}
      try { response?.destroy(); } catch {}
      finish(reject, new UserError("Сайт не ответил вовремя."));
    };
    const onError = () => finish(reject, new UserError("Не удалось загрузить страницу."));
    const onAbort = () => onTimeout();
    signal.addEventListener("abort", onAbort, { once: true });

    const options = {
      protocol: url.protocol,
      hostname: url.hostname.replace(/^\[|\]$/g, ""),
      port: url.port || (url.protocol === "https:" ? 443 : 80),
      path: `${url.pathname}${url.search}`,
      method: "GET",
      headers: {
        "Host": url.host,
        "User-Agent": "HexNuka/1.0",
        "Accept": accept,
        "Accept-Encoding": "identity",
        "Connection": "close",
      },
      agent: false,
      lookup: (_hostname, lookupOptions, callback) => {
        const opts = typeof lookupOptions === "function" ? {} : lookupOptions ?? {};
        const done = typeof lookupOptions === "function" ? lookupOptions : callback;
        if (opts.all) done(null, [{ address: pinned.address, family: pinned.family }]);
        else done(null, pinned.address, pinned.family);
      },
      signal,
    };
    try {
      const send = requestImpl ?? ((requestUrl, requestOptions, callback) =>
        (requestUrl.protocol === "https:" ? https : http).request(requestUrl, requestOptions, callback));
      request = send(url, options, incoming => {
        response = incoming;
        if (settled) return;
        const status = response.statusCode ?? 0;
        const headers = response.headers ?? {};
        if (status >= 300 && status < 400) {
          response.on("error", () => {});
          finish(resolve, { status, headers, body: Buffer.alloc(0) });
          response.destroy();
          return;
        }
        if (status === 206) {
          response.on("error", () => {});
          finish(reject, new UserError("Сайт вернул неполный ответ."));
          response.destroy();
          return;
        }
        if (status < 200 || status >= 300) {
          response.on("error", () => {});
          finish(reject, new UserError("Сайт вернул ошибку при загрузке страницы."));
          response.destroy();
          return;
        }
        const contentType = String(headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
        const permitted = typeof isAllowedType === "function"
          ? isAllowedType(contentType)
          : allowedTypes instanceof Set
            ? allowedTypes.has(contentType)
            : Array.isArray(allowedTypes) && allowedTypes.includes(contentType);
        if (!permitted) {
          response.on("error", () => {});
          finish(reject, new UserError(unsupportedMessage));
          response.destroy();
          return;
        }
        const limit = typeof maxBytes === "function" ? maxBytes(contentType) : maxBytes;
        const declared = Number(headers["content-length"]);
        if (Number.isFinite(declared) && declared > limit) {
          response.on("error", () => {});
          finish(reject, new UserError(tooLargeMessage));
          response.destroy();
          return;
        }
        const chunks = [];
        let bytes = 0;
        response.on("data", chunk => {
          if (settled) return;
          bytes += chunk.length;
          if (bytes > limit) {
            response.destroy();
            finish(reject, new UserError(tooLargeMessage));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          if (settled) return;
          if ((Number.isFinite(declared) && bytes !== declared) || response.complete === false) {
            finish(reject, new UserError(incompleteMessage));
            return;
          }
          finish(resolve, { status, headers, body: Buffer.concat(chunks) });
        });
        response.on("error", onError);
        response.on("aborted", onError);
      });
      request.on("error", onError);
      request.end();
    } catch {
      onError();
    }
  });
}

/**
 * Fetch a public page within one bounded budget and return its readable Markdown.
 * Redirects are followed manually so every destination is revalidated.
 */
export async function fetchPageAsMarkdown(rawUrl, {
  deadlineAt = Date.now() + FETCH_TIMEOUT_MS,
  resolveHost = defaultLookup,
  requestImpl,
} = {}) {
  const effectiveDeadline = Math.min(deadlineAt, Date.now() + FETCH_TIMEOUT_MS);
  let current = validateHttpUrl(rawUrl);
  let redirects = 0;
  let result;
  // Redirects are followed by hand (never by the HTTP client) so every hop
  // passes through the same URL, DNS and public-address checks.
  for (;;) {
    const pinned = await resolveAndValidate(current.hostname.replace(/^\[|\]$/g, ""), resolveHost, effectiveDeadline);
    result = await requestPinned(current, pinned, effectiveDeadline, requestImpl);
    if (!(result.status >= 300 && result.status < 400)) break;
    if (redirects >= MAX_REDIRECTS) throw new UserError("Слишком много перенаправлений.");
    const location = result.headers?.location;
    if (!location) throw new UserError("Сайт вернул некорректное перенаправление.");
    let next;
    try {
      next = new URL(String(location), current);
    } catch {
      throw new UserError("Сайт вернул некорректное перенаправление.");
    }
    next = validateHttpUrl(next);
    if (current.protocol === "https:" && next.protocol === "http:") {
      throw new UserError("Перенаправление на небезопасный адрес запрещено.");
    }
    redirects++;
    current = next;
  }

  if (Date.now() > effectiveDeadline) throw new UserError("Сайт не ответил вовремя.");
  const contentType = String(result.headers?.["content-type"] ?? "");
  const mime = contentType.split(";")[0].trim().toLowerCase();
  const text = decodeBody(result.body, contentType);
  const markdown = mime === "text/html" || mime === "application/xhtml+xml"
    ? await convertWithDeadline(text, effectiveDeadline)
    : text.replace(/\r\n?/g, "\n").trim();
  if (Date.now() > effectiveDeadline) throw new UserError("Сайт не ответил вовремя.");
  if (!markdown) throw new UserError("На странице не найден текст.");
  if (markdown.length > MAX_MARKDOWN_CHARS) {
    throw new UserError(`Страница слишком большая для голосовой команды: ${markdown.length} символов при лимите ${MAX_MARKDOWN_CHARS}.`);
  }
  return markdown;
}

/**
 * Fetch a public image, PDF or video within a bounded budget using the same
 * DNS pinning and redirect revalidation as page fetching. Non-media responses
 * fail before their body is read.
 * @param {unknown} rawUrl
 * @param {{ deadlineAt?: number, resolveHost?: typeof defaultLookup, requestImpl?: unknown }} [options]
 */
export async function fetchMediaFromUrl(rawUrl, {
  deadlineAt = Date.now() + ASSET_FETCH_TIMEOUT_MS,
  resolveHost = defaultLookup,
  requestImpl,
} = {}) {
  const effectiveDeadline = Math.min(deadlineAt, Date.now() + ASSET_FETCH_TIMEOUT_MS);
  let current = validateHttpUrl(rawUrl);
  let redirects = 0;
  let result;
  for (;;) {
    const pinned = await resolveAndValidate(current.hostname.replace(/^\[|\]$/g, ""), resolveHost, effectiveDeadline);
    result = await requestPinned(current, pinned, effectiveDeadline, requestImpl, {
      isAllowedType: isMediaContentType,
      maxBytes: mediaMaxBytes,
      accept: "image/*,application/pdf,video/*;q=0.9,*/*;q=0.1",
      unsupportedMessage: "Ссылка не ведёт на изображение, PDF или видео.",
      tooLargeMessage: "Медиафайл слишком большой.",
      incompleteMessage: "Медиафайл загружен не полностью.",
    });
    if (!(result.status >= 300 && result.status < 400)) break;
    if (redirects >= MAX_REDIRECTS) throw new UserError("Слишком много перенаправлений.");
    const location = result.headers?.location;
    if (!location) throw new UserError("Сайт вернул некорректное перенаправление.");
    let next;
    try {
      next = new URL(String(location), current);
    } catch {
      throw new UserError("Сайт вернул некорректное перенаправление.");
    }
    next = validateHttpUrl(next);
    if (current.protocol === "https:" && next.protocol === "http:") {
      throw new UserError("Перенаправление на небезопасный адрес запрещено.");
    }
    redirects++;
    current = next;
  }
  if (Date.now() > effectiveDeadline) throw new UserError("Сайт не ответил вовремя.");
  const contentType = String(result.headers?.["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  if (!matchesMediaSignature(result.body, contentType)) {
    throw new UserError("Содержимое ответа не соответствует типу медиафайла.");
  }
  return { buffer: result.body, contentType, sourceUrl: current.href };
}
