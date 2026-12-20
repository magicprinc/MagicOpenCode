// OpenCode is installed globally with pnpm; its isolated store path is
// machine-specific and must be updated if the package is reinstalled. This
// transport only talks to an already running loopback service.
import { Service } from "file:///C:/Users/magic/AppData/Local/pnpm/global/v11/2b8c-18f2c98cf8eb6b30-1/node_modules/@opencode/client/dist/promise/service.js";
import { OpenCode } from "file:///C:/Users/magic/AppData/Local/pnpm/global/v11/2b8c-18f2c98cf8eb6b30-1/node_modules/@opencode/client/dist/promise/index.js";

/** One whole-helper budget for discovery plus generation; the parent timeout is later. */
export const MODEL_TIMEOUT_MS = 27000;
/** A single web search is capped so a stalled search cannot starve the model call. */
export const SEARCH_TIMEOUT_MS = 6000;
/** Keep roughly this much of the shared deadline available for generation after searching. */
export const GENERATION_RESERVE_MS = 10000;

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

/** Error codes exposed to the bridge for clear, safe user-facing messages. */
export const TRANSPORT_ERROR_CODES = Object.freeze({ TIMEOUT: "timeout", PROVIDER: "provider" });

/** Classified transport failure; raw provider bodies are kept only as hidden causes. */
export class TransportError extends Error {
  /**
   * @param {"timeout" | "provider"} code
   * @param {string} message
   * @param {unknown} [cause]
   */
  constructor(code, message, cause) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "TransportError";
    this.code = code;
  }
}

class BudgetExceeded extends TransportError {
  constructor() {
    super(TRANSPORT_ERROR_CODES.TIMEOUT, "OpenCode deadline exceeded");
  }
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

function isLoopbackHttp(rawUrl) {
  try {
    const url = new URL(rawUrl);
    return url.protocol === "http:"
      && !url.username && !url.password
      && ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Discover the already-running service once per helper, then issue at most one
 * stateless call per request: generation, web search, or both (search then
 * generate). No ensure/start call and no retry. Discovery and every request
 * share one end-to-end deadline.
 */
export function createTransport({
  discover = () => Service.discover(),
  timeoutMs = MODEL_TIMEOUT_MS,
  deadlineAt = Date.now() + timeoutMs,
  searchTimeoutMs = SEARCH_TIMEOUT_MS,
  generationReserveMs = GENERATION_RESERVE_MS,
} = {}) {
  const remaining = () => deadlineAt - Date.now();
  /** @type {Promise<any> | undefined} */
  let clientPromise;

  const getClient = () => {
    clientPromise ??= (async () => {
      let endpoint;
      try {
        endpoint = await withBudget(discover(), remaining());
      } catch (error) {
        if (error instanceof BudgetExceeded) throw error;
        return null;
      }
      if (!endpoint || !isLoopbackHttp(endpoint.url)) return null;
      try {
        return OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) });
      } catch {
        return null;
      }
    })();
    return clientPromise;
  };

  // capMs bounds this call; reserveMs keeps part of the remaining shared budget
  // for the generation that follows a search. The reserve is halved for tiny
  // budgets so short test/fallback deadlines still get a chance to search.
  async function call(run, { capMs = Number.POSITIVE_INFINITY, reserveMs = 0 } = {}) {
    const client = await getClient();
    if (!client) return { unavailable: true };
    const budget = computeCallBudget(remaining(), { capMs, reserveMs });
    if (budget <= 0) throw new BudgetExceeded();
    const signal = AbortSignal.timeout(budget);
    try {
      return await run(client, signal);
    } catch (error) {
      if (signal.aborted) throw new TransportError(TRANSPORT_ERROR_CODES.TIMEOUT, "OpenCode request timed out", error);
      if (error?.name === "ClientError" && error?.reason === "Transport") {
        return { unavailable: true };
      }
      if (error instanceof TransportError) throw error;
      throw new TransportError(TRANSPORT_ERROR_CODES.PROVIDER, "OpenCode generation failed", error);
    }
  }

  return {
    async generate({ prompt, model }) {
      const response = await call((client, signal) => client.experimental.generate.text({
        prompt,
        model: { providerID: model.providerID, id: model.id, ...(model.variant ? { variant: model.variant } : {}) },
      }, { signal }));
      if (response?.unavailable) return { unavailable: true };
      return { text: response?.text };
    },
    async search(query) {
      const response = await call(
        (client, signal) => client.websearch.query({ query }, { signal }),
        { capMs: searchTimeoutMs, reserveMs: generationReserveMs },
      );
      if (response?.unavailable) return { unavailable: true };
      return { results: Array.isArray(response?.data?.results) ? response.data.results : [] };
    },
  };
}
