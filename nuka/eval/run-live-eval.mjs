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
  isEmojiSequence,
  isSingleSymbol,
  COMMAND_FAILED,
  COMMAND_TIMEOUT,
  COMMAND_UNAVAILABLE,
  COMMAND_MODEL_FAILED,
  COMMAND_INVALID_REPLY,
} from "../app/nuka/bridge.mjs";
import { createTransport, MODEL_TIMEOUT_MS } from "../app/nuka/opencode/opencode.mjs";
import { ACTIONS } from "../app/nuka/routing/prompts.mjs";
import { resolveRoute } from "../app/nuka/routing/route.mjs";
import { SYNTHETIC_CASES } from "./synthetic-cases.mjs";

const CONTEXT = Object.freeze({ source: "dictation", application: "opencode-desktop" });
const FORBIDDEN_LIVE_ACTIONS = new Set(["task", "save_raw"]);

function sameModel(actual, expected) {
  return actual?.providerID === expected?.providerID
    && actual?.id === expected?.id
    && actual?.variant === expected?.variant;
}

function formatModel(model) {
  return model ? `${model.providerID}/${model.id}#${model.variant ?? ""}` : "none";
}

/**
 * Run routing/model checks without touching OpenCode. The resolver is
 * injectable so tests can verify a wrong model or fallback profile is rejected.
 */
export function evaluateOffline(cases = SYNTHETIC_CASES, resolve = resolveRoute) {
  return cases.map(item => {
    const route = resolve(item.text, CONTEXT);
    const problems = [];
    if (route.kind !== "model") problems.push(`route kind is ${route.kind}`);
    else if (route.action !== item.action) problems.push(`action is ${route.action}, expected ${item.action}`);
    else {
      const expected = ACTIONS[item.action];
      if (!expected) problems.push(`action ${item.action} has no model profile`);
      else {
        if (!sameModel(route.model, expected.model)) {
          problems.push(`model is ${formatModel(route.model)}, expected ${formatModel(expected.model)}`);
        }
        if (!sameModel(route.fallbackModel, expected.fallbackModel)) {
          problems.push(`fallback is ${formatModel(route.fallbackModel)}, expected ${formatModel(expected.fallbackModel)}`);
        }
      }
    }
    return {
      id: item.id,
      ok: problems.length === 0,
      detail: problems.join("; ") || `${route.action} -> ${formatModel(route.model)} (fallback ${formatModel(route.fallbackModel)})`,
    };
  });
}

/**
 * Reject any selected case that could read the real clipboard, fetch a URL or
 * append to personal INBOX before a transport is created. All selected cases
 * are checked as one batch so a safe leading case cannot call a provider first.
 */
export function preflightLiveCases(cases = SYNTHETIC_CASES) {
  const problems = [];
  for (const item of cases) {
    const route = resolveRoute(item.text, CONTEXT);
    if (route.kind !== "model") {
      problems.push(`${item.id}: route kind is ${route.kind}`);
      continue;
    }
    if (route.source !== "inline") {
      problems.push(`${item.id}: ${route.source} source is not allowed in live eval`);
    }
    if (FORBIDDEN_LIVE_ACTIONS.has(route.action)) {
      problems.push(`${item.id}: ${route.action} route is not allowed in live eval`);
    }
  }
  return problems;
}

/** Fail-closed production hooks injected into every live synthetic request. */
export const FAIL_CLOSED_HOOKS = Object.freeze({
  readClipboard: async () => { throw new Error("Live eval must not read the clipboard"); },
  fetchPage: async () => { throw new Error("Live eval must not fetch pages"); },
  saveTask: async () => { throw new Error("Live eval must not write INBOX"); },
  saveRaw: async () => { throw new Error("Live eval must not write INBOX_RAW"); },
});

const COMMAND_FAILURES = new Set([COMMAND_FAILED, COMMAND_TIMEOUT, COMMAND_UNAVAILABLE, COMMAND_MODEL_FAILED, COMMAND_INVALID_REPLY]);
const SAME_ITEM_BULLET = /^\s*(?:[-*+•]|\d+[.)])\s+/u;

/**
 * Check that every pattern occurs in one extracted task item. Bullet items
 * start a new item; indented/continuation lines stay with their bullet, while
 * plain non-bullet lines are separate items.
 * @param {string} text
 * @param {string[]} patterns
 * @returns {boolean}
 */
function sameItemMatches(text, patterns) {
  const compiled = patterns.map(pattern => new RegExp(pattern, "mu"));
  const lines = String(text).split(/\r?\n/u);
  const items = [];
  let current = null;
  let bulletItem = false;
  const finish = () => {
    if (current !== null) items.push(current);
    current = null;
    bulletItem = false;
  };
  for (const line of lines) {
    if (!line.trim()) {
      finish();
      continue;
    }
    if (SAME_ITEM_BULLET.test(line)) {
      finish();
      current = line;
      bulletItem = true;
    } else if (current === null || !bulletItem) {
      finish();
      current = line;
      bulletItem = false;
    } else {
      current += `\n${line}`;
    }
  }
  finish();
  return items.some(item => compiled.every(pattern => pattern.test(item)));
}

/** Check one live reply's shape and content patterns against its declared invariants. */
export function checkLiveReply(item, text) {
  if (typeof text !== "string" || !text.trim()) return "empty reply";
  if (item.mustDiffer && text.trim() === item.text.trim()) return "unchanged input (model passthrough)";
  if (item.exact !== undefined && text !== item.exact) return `expected exact ${JSON.stringify(item.exact)}, got ${JSON.stringify(text)}`;
  if ((item.action === "emoji" || item.action === "emoji_story") && !isEmojiSequence(text)) return "not a 1–8 RGI emoji sequence";
  if (item.action === "unicode" && !isSingleSymbol(text)) return "not a single symbol";
  if (item.maxLength && text.length > item.maxLength) return `too long: ${text.length} > ${item.maxLength}`;
  for (const pattern of item.mustMatch ?? []) {
    if (!new RegExp(pattern, "mu").test(text)) return `missing match /${pattern}/`;
  }
  for (const patterns of item.mustMatchSameItem ?? []) {
    if (!sameItemMatches(text, patterns)) return `missing same-item match /${patterns.join("/ & /")}/`;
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

/**
 * Run selected synthetic live cases against an injected transport factory and
 * handler. Preflight rejects unsafe routes before the factory is invoked.
 */
export async function runLiveEval(cases, {
  transportFactory = ({ deadlineAt }) => createTransport({ deadlineAt }),
  handleRequest = handle,
  log = console.log,
  now = Date.now,
} = {}) {
  const problems = preflightLiveCases(cases);
  if (problems.length > 0) throw new Error(`Unsafe live eval selection: ${problems.join("; ")}`);
  let failed = 0;
  for (const item of cases) {
    const deadlineAt = now() + MODEL_TIMEOUT_MS;
    const started = Date.now();
    let output = "";
    const calls = [];
    const baseTransport = transportFactory({ deadlineAt });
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
    };
    if (typeof baseTransport.search === "function") transport.search = query => baseTransport.search(query);
    try {
      output = (await handleRequest(
        { text: item.text, context: CONTEXT },
        transport,
        { ...FAIL_CLOSED_HOOKS, deadlineAt, now: now() },
      )).text;
    } catch {
      output = "";
    }
    const problem = checkLiveResult(item, output, calls);
    if (problem) failed++;
    log(`${problem ? "FAIL" : "PASS"}  ${item.id} (${Date.now() - started} ms)${problem ? `: ${problem}` : ""}`);
    if (problem) log(`      reply: ${JSON.stringify(output.slice(0, 400))}`);
  }
  log(`\n${cases.length - failed}/${cases.length} cases passed.`);
  return { failed, total: cases.length };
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
  if (options.offline) {
    let failed = 0;
    for (const item of cases) {
      const result = evaluateOffline([item])[0];
      if (!result.ok) failed++;
      console.log(`${result.ok ? "PASS" : "FAIL"}  ${item.id}: ${result.detail}`);
    }
    console.log(`\n${cases.length - failed}/${cases.length} cases passed.`);
    if (failed > 0) process.exitCode = 1;
    return;
  }
  const result = await runLiveEval(cases);
  if (result.failed > 0) process.exitCode = 1;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => {
    console.error(`run-live-eval: ${error.message}`);
    process.exitCode = 1;
  });
}
