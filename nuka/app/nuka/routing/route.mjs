/**
 * Deterministic router for dictated commands.
 * It only selects an action and argument; it never calls a model or touches
 * the clipboard. Retry/recovery policy lives in bridge.mjs.
 */
import { ACTIONS, CLEANUP_CLIPBOARD_SYSTEM } from "./prompts.mjs";
import { isEmojiSequence } from "./emoji.mjs";

/** @typedef {import("./prompts.mjs").Action} Action */
/** @typedef {"refresh" | "refresh_hard" | "stop" | "act"} LocalAction */

// Speech recognition can write the trigger as "Ну-ка", "Нука", "Ну ка" or with a dash.
const PREFIX = /^\s*ну[\s—–-]*ка(?=$|[\s,:;.!?—–-])/iu;
// Multi-word actions are matched before the single-word action grammar.
// «По-русски» may be dictated with a hyphen or as two words; «что от меня
// хотят?» is a phrase whose trailing punctuation is command syntax.
const RUSSIAN_ACTION = /^по[\s-]*русски(?=$|[\s,:;—–]|[.!?](?=\s|$))/iu;
const EMOJI_STORY = /^смайл\s+история(?=$|[\s,:;—–]|[.!?](?=\s|$))/iu;
const ACTION_ITEMS = /^что\s+от\s+меня\s+хотят(?=$|[\s,:;—–]|[.!?](?=\s|$))/iu;
const AS_IS_PHRASE = /^as\s+is(?=$|[\s,:;—–]|[.!?](?=\s|$))/iu;
const PLAN_SELF_PHRASE = /^спланируй\s+(?:сам|самостоятельно)(?=$|[\s,:;—–]|[.!?](?=\s|$))/iu;
const REFRESH_HARD_PHRASE = /^сильно\s+взбодрись(?=$|[\s,:;—–]|[.!?](?=\s|$))/iu;
/** @type {ReadonlyArray<readonly [RegExp, string]>} */
const SPECIAL_ACTIONS = [
  [RUSSIAN_ACTION, "explain"],
  [EMOJI_STORY, "emoji_story"],
  [ACTION_ITEMS, "action_items"],
  [AS_IS_PHRASE, "as_is"],
  [PLAN_SELF_PHRASE, "build_brief"],
  [REFRESH_HARD_PHRASE, "refresh_hard"],
];
// Punctuation directly after an action word is command syntax, not its argument.
const ACTION = /^([\p{L}]+(?:-[\p{L}]+)*)(?=$|[\s,:;—–]|[.!?](?=\s|$))/u;
// A lone number, emoji (including ZWJ format characters) or punctuation mark
// needs no LLM cleanup and is kept offline.
const LOCAL_ONLY = /^[\p{P}\p{S}\p{N}\p{M}\p{Cf}\s]+$/u;
// Spoken aliases are resolved locally before any model call. Keep the canonical
// action names on the right so aliases share prompts, models and validation.
/** @type {ReadonlyMap<string, Action | LocalAction>} */
const ACTION_ALIASES = new Map([
  ["почисти", "cleanup"],
  ["почистить", "cleanup"],
  ["очисти", "cleanup"],
  ["переведи", "translate"],
  ["перевод", "translate"],
  ["перевести", "translate"],
  ["смайл", "emoji"],
  ["смайлик", "emoji"],
  ["эмоджи", "emoji"],
  ["эмодзи", "emoji"],
  ["дело", "task"],
  ["задача", "task"],
  ["linkedin", "linkedin"],
  ["линкедин", "linkedin"],
  ["линкидин", "linkedin"],
  ["линкидын", "linkedin"],
  ["линкдин", "linkedin"],
  ["по-русски", "explain"],
  ["объясни", "explain"],
  ["объяснить", "explain"],
  ["объясняй", "explain"],
  ["анекдот", "joke"],
  ["перефразируй", "rephrase"],
  ["перефразировать", "rephrase"],
  ["переформулируй", "rephrase"],
  ["кратко", "summary"],
  ["коротко", "summary"],
  ["саммари", "summary"],
  ["суммари", "summary"],
  // Hex's global replacements normalize «саммари»/«суммари» to this Latin alias.
  ["summary", "summary"],
  ["отформатируй", "format"],
  ["отформатировать", "format"],
  ["форматируй", "format"],
  ["unicode", "unicode"],
  ["юникод", "unicode"],
  ["asys", "as_is"],
  ["asis", "as_is"],
  ["асыз", "as_is"],
  ["подробнее", "expand"],
  ["действуй", "act"],
  ["план", "plan_brief"],
  ["build", "build_brief"],
  ["билд", "build_brief"],
  ["сделай", "build_brief"],
  ["review", "review_brief"],
  ["ревью", "review_brief"],
  ["сохрани", "save_raw"],
  ["взбодрись", "refresh"],
  ["стоп", "stop"],
  ["отвечай", "answer"],
  ["ответь", "answer"],
  ["ответить", "answer"],
]);

const LOCAL_ACTIONS = new Set(["refresh", "refresh_hard", "stop"]);

// Exported for the help completeness contract test.
export const ROUTE_ALIASES = Object.freeze(Array.from(ACTION_ALIASES.keys()));
export const MULTIWORD_TRIGGERS = Object.freeze([
  "as is",
  "спланируй сам",
  "спланируй самостоятельно",
  "сильно взбодрись",
  "смайл история",
  "что от меня хотят?",
  "по русски",
  "порусски",
]);
export const LOCAL_TRIGGERS = Object.freeze(["действуй", "стоп", "взбодрись"]);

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
// Leave room for the spoken command envelope; payload limits are enforced
// after routing on the extracted input.
export const MAX_REQUEST_CHARS = MAX_INPUT_CHARS + 2048;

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
export function buildPrompt(action, input, source = "inline") {
  const system = action === "cleanup" && source === "clipboard"
    ? CLEANUP_CLIPBOARD_SYSTEM
    : ACTIONS[action].system;
  return `${system}\n${JSON.stringify(input)}`;
}

/**
 * @param {Action} action
 * @param {string} input
 */
function modelRoute(action, input) {
  const { model, fallbackModel } = ACTIONS[action];
  return {
    kind: "model",
    action,
    source: "inline",
    input,
    model,
    ...(fallbackModel ? { fallbackModel } : {}),
    prompt: buildPrompt(action, input),
  };
}

/**
 * @param {Action} action
 * @param {string} body
 */
function commandRoute(action, body) {
  const { model, fallbackModel } = ACTIONS[action];
  // «сохрани» always reads the clipboard itself; `буфер` only means there are
  // no spoken words to clean.
  if (action === "save_raw") return modelRoute(action, /^буфер[.!?]*$/iu.test(body) ? "" : body);
  if (/^буфер[.!?]*$/iu.test(body)) {
    return {
      kind: "model",
      action,
      source: "clipboard",
      input: null,
      model,
      ...(fallbackModel ? { fallbackModel } : {}),
      prompt: null,
    };
  }
  return modelRoute(action, body);
}

/**
 * Local template route: no model call, optional extra context in input.
 * @param {string} action
 * @param {string} body
 */
function localRoute(action, body) {
  if (/^буфер[.!?]*$/iu.test(body)) return { kind: "local", action, source: "clipboard", input: null };
  return { kind: "local", action, source: "inline", input: body };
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
  // Complete RGI emoji (including ZWJ sequences) are local symbols, not prose
  // that needs a cleanup model call.
  if (isEmojiSequence(text.trim()) || LOCAL_ONLY.test(text)) return { kind: "passthrough" };

  const prefix = PREFIX.exec(text);
  if (!prefix) return modelRoute("cleanup", text);

  const rest = text.slice(prefix[0].length).replace(/^[\s,:;.!?—–-]+/u, "");
  let action = "";
  let remainder = "";
  let special = false;
  for (const [pattern, name] of SPECIAL_ACTIONS) {
    const match = pattern.exec(rest);
    if (match) {
      action = name;
      remainder = rest.slice(match[0].length);
      special = true;
      break;
    }
  }
  if (!special) {
    const command = ACTION.exec(rest);
    if (!command) return { kind: "passthrough" };
    action = command[1].toLocaleLowerCase("ru");
    remainder = rest.slice(command[0].length);
  }
  const body = commandBody(remainder);
  if (action === "команда" || action === "команды") {
    return body ? { kind: "passthrough" } : { kind: "help" };
  }
  const canonical = special ? action : ACTION_ALIASES.get(action);
  if (!canonical) return { kind: "passthrough" };
  if (LOCAL_ACTIONS.has(canonical)) return localRoute(canonical, body);
  if (canonical === "act") {
    return body ? commandRoute("act", body) : localRoute("act", "");
  }
  if (!body && canonical !== "save_raw") return { kind: "passthrough" };
  if (!(canonical in ACTIONS)) return { kind: "passthrough" };
  return commandRoute(/** @type {Action} */ (canonical), body);
}
