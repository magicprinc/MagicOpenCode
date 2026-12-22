// Local loopback adapter for the already-running OpenCode service.
// It deliberately uses only Node built-ins so Nuka is not tied to a pnpm store
// path or a particular OpenCode client version. Discovery probes /api/info and
// checks registration identity before any transcript or prompt is sent.
import { readFile } from "node:fs/promises";
import http from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";

/** One whole-helper budget for discovery plus generation; the parent timeout is later. */
export const MODEL_TIMEOUT_MS = 27000;
/** A single web search is capped so a stalled search cannot starve the model call. */
export const SEARCH_TIMEOUT_MS = 6000;
/** Keep roughly this much of the shared deadline available for generation after searching. */
export const GENERATION_RESERVE_MS = 10000;

/** Default bounded probe budget for reading the service registration file. */
const DISCOVERY_PROBE_TIMEOUT_MS = 3000;

/** Error codes exposed to the bridge for clear, safe user-facing messages. */
export const TRANSPORT_ERROR_CODES = Object.freeze({ TIMEOUT: "timeout", PROVIDER: "provider" });

/** Provider/model failures that may be retried once on a configured fallback model. */
const FALLBACK_PROVIDER_REASONS = new Set(["authentication", "rate_limit", "invalid_request", "overloaded", "provider"]);
const FALLBACK_ERROR_TAGS = new Set(["ModelNotFoundError", "ProviderNotFoundError", "UnsupportedModelError"]);

/**
 * Classified transport failure; raw provider bodies are kept only as hidden causes.
 * `fallbackEligible` is true only for a verified provider/model failure, never for
 * local authorization, invalid requests, service unavailability or redirects.
 */
export class TransportError extends Error {
  /**
   * @param {"timeout" | "provider"} code
   * @param {string} message
   * @param {unknown} [cause]
   * @param {{ fallbackEligible?: boolean }} [options]
   */
  constructor(code, message, cause, options = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "TransportError";
    this.code = code;
    this.fallbackEligible = options.fallbackEligible === true;
  }
}

class BudgetExceeded extends TransportError {
  constructor() {
    super(TRANSPORT_ERROR_CODES.TIMEOUT, "OpenCode deadline exceeded");
  }
}

/**
 * Integer per-call budget from the remaining shared deadline. A fractional
 * reserve must be rounded down because AbortSignal.timeout rejects fractions.
 * @param {number} leftMs
 * @param {{ capMs?: number, reserveMs?: number }} [options]
 * @returns {number}
 */
export function computeCallBudget(leftMs, { capMs = Number.POSITIVE_INFINITY, reserveMs = 0 } = {}) {
  const left = Math.max(0, Math.floor(leftMs));
  const reserve = Math.min(reserveMs, left / 2);
  return Math.floor(Math.min(left, capMs, Math.max(0, left - reserve)));
}

/** Race an async step against the single end-to-end deadline. */
function withBudget(promise, ms) {
  if (ms <= 0) return Promise.reject(new BudgetExceeded());
  let timer;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new BudgetExceeded()), ms);
  });
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
}

/** @param {string} rawUrl */
export function isLoopbackHttp(rawUrl) {
  try {
    const url = new URL(rawUrl);
    return url.protocol === "http:"
      && !url.username && !url.password
      && ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
  } catch {
    return false;
  }
}

/** Registration file used by the installed OpenCode service. */
export function defaultServiceFile() {
  return join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "opencode", "service.json");
}

/** @param {number | undefined} status */
function isRedirectStatus(status) {
  return Number(status) >= 300 && Number(status) < 400;
}

const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
// Explicit proxy-free agent: Node 26 may configure the default agent from
// HTTP(S)_PROXY when NODE_USE_ENV_PROXY is enabled at process startup.
const DIRECT_HTTP_AGENT = new http.Agent({ keepAlive: false, proxyEnv: {} });

/**
 * Direct loopback HTTP request using node:http, which never consults
 * HTTP_PROXY/HTTPS_PROXY environment variables. Redirects are returned to the
 * caller (never followed), and the abort signal covers the response body too.
 * @param {URL} url
 * @param {{ method?: string, headers?: Record<string, string>, body?: string, signal?: AbortSignal }} [options]
 * @returns {Promise<{ status: number, text: string }>}
 */
function httpRequest(url, { method = "GET", headers = {}, body, signal } = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request(url, { method, headers, signal, agent: DIRECT_HTTP_AGENT }, response => {
      response.on("error", reject);
      if (isRedirectStatus(response.statusCode)) {
        response.destroy();
        resolve({ status: response.statusCode ?? 0, text: "" });
        return;
      }
      const chunks = [];
      let size = 0;
      response.on("data", chunk => {
        size += chunk.length;
        if (size > MAX_RESPONSE_BYTES) {
          request.destroy(new Error("OpenCode response too large"));
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => resolve({ status: response.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }));
    });
    request.on("upgrade", (_response, socket) => {
      socket.destroy();
      reject(new TransportError(TRANSPORT_ERROR_CODES.PROVIDER, "OpenCode protocol upgrade rejected"));
    });
    request.on("error", reject);
    if (body !== undefined) request.write(body);
    request.end();
  });
}

/** @param {{ auth?: { username?: string, password?: string } } | undefined} endpoint */
function authHeaders(endpoint) {
  const username = endpoint?.auth?.username;
  const password = endpoint?.auth?.password;
  if (typeof username !== "string" || typeof password !== "string") return {};
  return { authorization: `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}` };
}

/**
 * Read the registration file and verify it with a bounded /api/info probe.
 * A stale registration (pid/version mismatch), non-loopback URL, redirect,
 * timeout or non-2xx response yields undefined, so no prompt is sent to a
 * reused port or a different process.
 * @param {{ file?: string, timeoutMs?: number, requestImpl?: typeof httpRequest }} [options]
 */
export async function discoverService({ file = defaultServiceFile(), timeoutMs = DISCOVERY_PROBE_TIMEOUT_MS, requestImpl = httpRequest } = {}) {
  let info;
  try {
    info = JSON.parse(await readFile(file, "utf8"));
  } catch {
    return undefined;
  }
  if (!info || typeof info !== "object" || typeof info.url !== "string" || !isLoopbackHttp(info.url)) return undefined;
  if (!Number.isInteger(info.pid) || info.pid < 0) return undefined;
  const endpoint = {
    url: info.url,
    ...(info.password === undefined ? {} : { auth: { type: "basic", username: "opencode", password: String(info.password) } }),
  };
  const budget = Math.max(1, Math.floor(timeoutMs));
  try {
    const response = await requestImpl(new URL("/api/info", info.url), {
      method: "GET",
      headers: authHeaders(endpoint),
      signal: AbortSignal.timeout(budget),
    });
    if (response.status !== 200) return undefined;
    const body = JSON.parse(response.text);
    if (!body || typeof body !== "object" || !Number.isInteger(body.pid) || typeof body.version !== "string") return undefined;
    if (body.pid !== info.pid) return undefined;
    if (info.version !== undefined && body.version !== info.version) return undefined;
    return endpoint;
  } catch {
    return undefined;
  }
}

/** @param {unknown} payload @returns {boolean} */
function isFallbackEligibleError(payload) {
  if (!payload || typeof payload !== "object") return false;
  const tag = payload._tag;
  if (tag === "ProviderRequestError") return FALLBACK_PROVIDER_REASONS.has(payload.reason);
  return FALLBACK_ERROR_TAGS.has(tag);
}

/** @param {unknown} model */
function wireModel(model) {
  if (!model || typeof model !== "object" || typeof model.providerID !== "string" || typeof model.id !== "string") {
    throw new TypeError("Invalid model reference");
  }
  return { providerID: model.providerID, id: model.id, ...(model.variant ? { variant: model.variant } : {}) };
}

/**
 * Discover the already-running service once per helper, then issue stateless
 * loopback requests. No ensure/start call, no redirects, no logging of secrets.
 * `discover` is injectable for tests; the default verifies service.json.
 */
export function createTransport({
  discover = ({ timeoutMs }) => discoverService({ timeoutMs }),
  timeoutMs = MODEL_TIMEOUT_MS,
  deadlineAt = Date.now() + timeoutMs,
  searchTimeoutMs = SEARCH_TIMEOUT_MS,
  generationReserveMs = GENERATION_RESERVE_MS,
  requestImpl = httpRequest,
} = {}) {
  const remaining = () => deadlineAt - Date.now();
  /** @type {Promise<any> | undefined} */
  let endpointPromise;

  const getEndpoint = () => {
    endpointPromise ??= (async () => {
      if (remaining() <= 0) throw new BudgetExceeded();
      try {
        const endpoint = await withBudget(
          Promise.resolve().then(() => discover({ timeoutMs: Math.max(1, Math.floor(remaining())) })),
          remaining(),
        );
        if (!endpoint || typeof endpoint.url !== "string" || !isLoopbackHttp(endpoint.url)) return null;
        return endpoint;
      } catch (error) {
        if (error instanceof BudgetExceeded) throw error;
        return null;
      }
    })();
    return endpointPromise;
  };

  async function requestJson(path, body, { capMs = Number.POSITIVE_INFINITY, reserveMs = 0 } = {}) {
    const endpoint = await getEndpoint();
    if (!endpoint) return { unavailable: true };
    const budget = computeCallBudget(remaining(), { capMs, reserveMs });
    if (budget <= 0) throw new BudgetExceeded();
    const signal = AbortSignal.timeout(budget);
    let response;
    try {
      response = await requestImpl(new URL(path, endpoint.url), {
        method: "POST",
        headers: { "content-type": "application/json", ...authHeaders(endpoint) },
        body: JSON.stringify(body),
        signal,
      });
    } catch (error) {
      if (signal.aborted) throw new TransportError(TRANSPORT_ERROR_CODES.TIMEOUT, "OpenCode request timed out", error);
      if (error instanceof TransportError) throw error;
      return { unavailable: true };
    }
    if (isRedirectStatus(response.status)) throw new TransportError(TRANSPORT_ERROR_CODES.PROVIDER, "OpenCode redirect rejected");
    let payload;
    try {
      payload = response.text ? JSON.parse(response.text) : undefined;
    } catch {
      payload = undefined;
    }
    if (response.status < 200 || response.status >= 300) {
      throw new TransportError(
        TRANSPORT_ERROR_CODES.PROVIDER,
        "OpenCode generation failed",
        undefined,
        { fallbackEligible: isFallbackEligibleError(payload) },
      );
    }
    if (!payload || typeof payload !== "object") {
      throw new TransportError(TRANSPORT_ERROR_CODES.PROVIDER, "OpenCode returned invalid JSON");
    }
    return { payload };
  }

  async function generateOnce(prompt, model) {
    const response = await requestJson("/api/experimental/generate/text", { prompt, model: wireModel(model) });
    if (response.unavailable) return { unavailable: true };
    const text = response.payload?.data?.text;
    if (typeof text !== "string") throw new TransportError(TRANSPORT_ERROR_CODES.PROVIDER, "OpenCode returned invalid text response");
    return { text };
  }

  return {
    async generate({ prompt, model, fallbackModel }) {
      let primaryError;
      try {
        return await generateOnce(prompt, model);
      } catch (error) {
        primaryError = error;
        const eligible = error instanceof TransportError
          && error.code === TRANSPORT_ERROR_CODES.PROVIDER
          && error.fallbackEligible === true;
        if (!eligible || !fallbackModel) throw error;
      }
      if (remaining() <= 0) throw primaryError;
      try {
        return await generateOnce(prompt, fallbackModel);
      } catch (error) {
        if (error instanceof BudgetExceeded) throw primaryError;
        throw error;
      }
    },
    async search(query) {
      const response = await requestJson("/api/websearch", { query }, { capMs: searchTimeoutMs, reserveMs: generationReserveMs });
      if (response.unavailable) return { unavailable: true };
      return { results: Array.isArray(response.payload?.data?.results) ? response.payload.data.results : [] };
    },
  };
}
