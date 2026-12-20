// OpenCode is installed globally with pnpm; its isolated store path is
// machine-specific and must be updated if the package is reinstalled. This
// transport only talks to an already running loopback service.
import { Service } from "file:///C:/Users/magic/AppData/Local/pnpm/global/v11/2b8c-18f2c98cf8eb6b30-1/node_modules/@opencode/client/dist/promise/service.js";
import { OpenCode } from "file:///C:/Users/magic/AppData/Local/pnpm/global/v11/2b8c-18f2c98cf8eb6b30-1/node_modules/@opencode/client/dist/promise/index.js";

/** One whole-helper budget for discovery plus generation; the parent timeout is later. */
export const MODEL_TIMEOUT_MS = 27000;

class BudgetExceeded extends Error {}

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
 * Discover the already-running service, and issue at most one stateless generation.
 * No ensure/start call and no retry. Discovery and generation share one deadline.
 */
export function createTransport({ discover = () => Service.discover(), timeoutMs = MODEL_TIMEOUT_MS, deadlineAt = Date.now() + timeoutMs } = {}) {
  const remaining = () => deadlineAt - Date.now();
  return {
    async generate({ prompt, model }) {
      let endpoint;
      try {
        endpoint = await withBudget(discover(), remaining());
      } catch (error) {
        if (error instanceof BudgetExceeded) throw error;
        return { unavailable: true };
      }
      if (!endpoint || !isLoopbackHttp(endpoint.url)) return { unavailable: true };

      let client;
      try {
        client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) });
      } catch {
        return { unavailable: true };
      }

      const budget = remaining();
      if (budget <= 0) throw new BudgetExceeded();
      const signal = AbortSignal.timeout(budget);
      try {
        const response = await client.experimental.generate.text({
          prompt,
          model: { providerID: model.providerID, id: model.id, ...(model.variant ? { variant: model.variant } : {}) },
        }, { signal });
        return { text: response?.text };
      } catch (error) {
        if (signal.aborted) throw new BudgetExceeded();
        if (error?.name === "ClientError" && error?.reason === "Transport") {
          return { unavailable: true };
        }
        throw error;
      }
    },
  };
}
