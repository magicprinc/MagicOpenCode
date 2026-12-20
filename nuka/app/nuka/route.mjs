/**
 * Deterministic router for dictated commands.
 * It only selects an action and argument; it never calls a model or touches
 * the clipboard. Retry/recovery policy lives in bridge.mjs.
 */
import { ACTIONS } from "./prompts.mjs";

/** @typedef {import("./prompts.mjs").Action} Action */

// Speech recognition can write the trigger as "Ну-ка", "Нука", "Ну ка" or with a dash.
const PREFIX = /^\s*ну[\s—–-]*ка(?=$|[\s,:;.!?—–-])/iu;
// The action is one word; punctuation directly after it is command syntax, not its argument.
const ACTION = /^([\p{L}]+)(?=$|[\s,:;—–]|[.!?](?=\s|$))/u;
// A lone number, emoji or punctuation mark needs no LLM cleanup and is kept offline.
const LOCAL_ONLY = /^[\p{P}\p{S}\p{N}\p{M}\s]+$/u;

/**
 * Strip only the connector after an action word, never characters of its argument.
 * @param {string} remainder
 * @returns {string}
 */
function commandBody(remainder) {
  if (/^\s*[.!?]+\s*$/u.test(remainder)) return "";
  let body = remainder;
  // A connector attached directly to the action word belongs to the command syntax.
  if (/^[,:;—–]/u.test(body) || /^[.!?](?=\s)/u.test(body)) body = body.slice(1);
  body = body.replace(/^\s+/u, "");
  // After whitespace, only a standalone connector is a delimiter; a leading ":" or "." of an argument stays.
  if (/^[,:;—–]\s+/u.test(body)) body = body.replace(/^[,:;—–]\s+/u, "");
  body = body.trim();
  return /^[,:;—–.!?]+$/u.test(body) ? "" : body;
}

export const MAX_INPUT_CHARS = 20000;

/**
 * Only foreground desktop dictations carry an application; typed and API sources do not.
 * @param {unknown} context
 * @returns {boolean}
 */
export function isDesktopDictation(context) {
  if (typeof context !== "object" || context === null) return false;
  const fields = /** @type {{ source?: unknown, application?: unknown }} */ (context);
  return fields.source === "dictation"
    && typeof fields.application === "string"
    && fields.application.trim().length > 0;
}

/**
 * @param {Action} action
 * @param {string} input
 */
export function buildPrompt(action, input) {
  const { system } = ACTIONS[action];
  return `${system}\n${JSON.stringify(input)}`;
}

/**
 * @param {Action} action
 * @param {string} input
 */
function modelRoute(action, input) {
  const { model } = ACTIONS[action];
  return {
    kind: "model",
    action,
    source: "inline",
    input,
    model,
    prompt: buildPrompt(action, input),
  };
}

/**
 * @param {Action} action
 * @param {string} body
 */
function commandRoute(action, body) {
  if (/^буфер[.!?]*$/iu.test(body)) {
    return { kind: "model", action, source: "clipboard", input: null, model: ACTIONS[action].model, prompt: null };
  }
  return modelRoute(action, body);
}

/**
 * Route only the implemented commands. Everything else is a local no-op.
 * Arguments are the text after a spoken action, never an instruction to the router.
 * Returned kinds: "passthrough" (keep local text), "help" (local help text),
 * "model" (an action with either inline text or the explicit "буфер" source).
 * @param {unknown} text
 * @param {unknown} context
 */
export function resolveRoute(text, context) {
  if (!isDesktopDictation(context) || typeof text !== "string" || text.length === 0) {
    return { kind: "passthrough" };
  }
  if (LOCAL_ONLY.test(text)) return { kind: "passthrough" };

  const prefix = PREFIX.exec(text);
  if (!prefix) return modelRoute("cleanup", text);

  const rest = text.slice(prefix[0].length).replace(/^[\s,:;.!?—–-]+/u, "");
  const command = ACTION.exec(rest);
  if (!command) return { kind: "passthrough" };
  const action = command[1].toLocaleLowerCase("ru");
  const body = commandBody(rest.slice(command[0].length));
  if (action === "команда" || action === "команды") {
    return body ? { kind: "passthrough" } : { kind: "help" };
  }
  if (!body) return { kind: "passthrough" };

  if (action === "почисти") return commandRoute("cleanup", body);
  if (action === "переведи") return commandRoute("translate", body);
  if (action === "смайл") return commandRoute("emoji", body);
  if (action === "дело") return commandRoute("task", body);
  return { kind: "passthrough" };
}
