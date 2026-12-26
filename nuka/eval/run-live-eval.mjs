#!/usr/bin/env node
// Manual evaluation runner for the synthetic prompt cases in synthetic-cases.mjs.
// It is deliberately not part of `pnpm test`: live results depend on a running
// OpenCode service and a configured provider. Use `--offline` to verify routing
// and prompt/model selection without any model call. Only synthetic inputs are
// sent; never add private transcripts or clipboard text to the case file.
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import {
  handle,
  isSingleEmoji,
  isEmojiStory,
  isSingleSymbol,
  COMMAND_FAILED,
  COMMAND_TIMEOUT,
  COMMAND_UNAVAILABLE,
  COMMAND_MODEL_FAILED,
  COMMAND_INVALID_REPLY,
} from "../app/nuka/bridge.mjs";
import { createTransport, MODEL_TIMEOUT_MS } from "../app/nuka/opencode/opencode.mjs";
import { resolveRoute } from "../app/nuka/routing/route.mjs";
import { SYNTHETIC_CASES } from "./synthetic-cases.mjs";

const CONTEXT = Object.freeze({ source: "dictation", application: "opencode-desktop" });

/** Run routing/model checks without touching OpenCode. */
export function evaluateOffline(cases = SYNTHETIC_CASES) {
  return cases.map(item => {
    const route = resolveRoute(item.text, CONTEXT);
    const problems = [];
    if (route.kind !== "model") problems.push(`route kind is ${route.kind}`);
    else if (route.action !== item.action) problems.push(`action is ${route.action}, expected ${item.action}`);
    else if (!route.model) problems.push("route has no model");
    return { id: item.id, ok: problems.length === 0, detail: problems.join("; ") || `${route.action} -> ${route.model.providerID}/${route.model.id}#${route.model.variant ?? ""}` };
  });
}

const COMMAND_FAILURES = new Set([COMMAND_FAILED, COMMAND_TIMEOUT, COMMAND_UNAVAILABLE, COMMAND_MODEL_FAILED, COMMAND_INVALID_REPLY]);

/** Check one live reply's shape and content patterns against its declared invariants. */
export function checkLiveReply(item, text) {
  if (typeof text !== "string" || !text.trim()) return "empty reply";
  if (item.mustDiffer && text.trim() === item.text.trim()) return "unchanged input (model passthrough)";
  if (item.exact !== undefined && text !== item.exact) return `expected exact ${JSON.stringify(item.exact)}, got ${JSON.stringify(text)}`;
  if (item.action === "emoji" && !isSingleEmoji(text)) return "not a single emoji";
  if (item.action === "emoji_story" && !isEmojiStory(text)) return "not a 1–8 RGI emoji sequence";
  if (item.action === "unicode" && !isSingleSymbol(text)) return "not a single symbol";
  if (item.maxLength && text.length > item.maxLength) return `too long: ${text.length} > ${item.maxLength}`;
  for (const pattern of item.mustMatch ?? []) {
    if (!new RegExp(pattern, "mu").test(text)) return `missing match /${pattern}/`;
  }
  for (const pattern of item.mustNotMatch ?? []) {
    if (new RegExp(pattern, "mu").test(text)) return `unexpected match /${pattern}/`;
  }
  return "";
}

/**
 * Validate a complete live case result. Bridge failure replies are rejected
 * before pattern checks (a Russian error would satisfy Cyrillic content
 * checks), and a case also needs at least one nonblank model generation.
 */
export function checkLiveResult(item, output, calls = []) {
  if (COMMAND_FAILURES.has(output)) return `command failure reply: ${output}`;
  const problem = checkLiveReply(item, output);
  if (problem) return problem;
  if (!calls.some(call => call?.result && typeof call.result.text === "string" && call.result.text.trim().length > 0)) {
    return "no nonblank model generation";
  }
  return "";
}

function parseArgs(argv) {
  const options = { offline: false, only: null, help: false };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--offline") options.offline = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--only") {
      options.only = argv[++index];
      if (!options.only) throw new Error("--only needs a case id");
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log("Usage: node eval/run-live-eval.mjs [--offline] [--only <case-id>]");
    console.log("Synthetic cases only. Live mode calls the running OpenCode service; offline mode checks routing only.");
    return;
  }
  const cases = options.only ? SYNTHETIC_CASES.filter(item => item.id === options.only) : SYNTHETIC_CASES;
  if (cases.length === 0) throw new Error(`Unknown case: ${options.only}`);
  let failed = 0;
  for (const item of cases) {
    if (options.offline) {
      const result = evaluateOffline([item])[0];
      if (!result.ok) failed++;
      console.log(`${result.ok ? "PASS" : "FAIL"}  ${item.id}: ${result.detail}`);
      continue;
    }
    const deadlineAt = Date.now() + MODEL_TIMEOUT_MS;
    const started = Date.now();
    let output = "";
    const calls = [];
    const baseTransport = createTransport({ deadlineAt });
    const transport = {
      generate: async request => {
        try {
          const result = await baseTransport.generate(request);
          calls.push({ result });
          return result;
        } catch (error) {
          calls.push({ error });
          throw error;
        }
      },
      search: query => baseTransport.search(query),
    };
    try {
      output = (await handle({ text: item.text, context: CONTEXT }, transport, { deadlineAt })).text;
    } catch {
      output = "";
    }
    const problem = checkLiveResult(item, output, calls);
    if (problem) failed++;
    console.log(`${problem ? "FAIL" : "PASS"}  ${item.id} (${Date.now() - started} ms)${problem ? `: ${problem}` : ""}`);
    if (problem) console.log(`      reply: ${JSON.stringify(output.slice(0, 400))}`);
  }
  console.log(`\n${cases.length - failed}/${cases.length} cases passed.`);
  if (failed > 0) process.exitCode = 1;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => {
    console.error(`run-live-eval: ${error.message}`);
    process.exitCode = 1;
  });
}
