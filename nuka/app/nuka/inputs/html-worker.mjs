// Worker entrypoint: keeps Linkedom/Turndown CPU work cancellable by deadline.
import { parentPort, workerData } from "node:worker_threads";
import { htmlToMarkdown } from "./convert.mjs";

try {
  const markdown = htmlToMarkdown(String(workerData?.html ?? ""));
  parentPort?.postMessage({ ok: true, markdown });
} catch {
  parentPort?.postMessage({ ok: false });
}
