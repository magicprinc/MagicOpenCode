import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { resolveRoute, MAX_INPUT_CHARS, ROUTE_ALIASES, MULTIWORD_TRIGGERS, LOCAL_TRIGGERS } from "../app/nuka/routing/route.mjs";
import { normalizeCleanupText, normalizeAsIsText } from "../app/nuka/routing/cleanup.mjs";
import { handle, isEmojiSequence, isSingleSymbol, COMMAND_FAILED, COMMAND_TIMEOUT, COMMAND_UNAVAILABLE, COMMAND_MODEL_FAILED, COMMAND_INVALID_REPLY, HELP_TEXT } from "../app/nuka/bridge.mjs";
import { UserError } from "../app/nuka/inputs/argument.mjs";
import { createTransport, computeCallBudget, discoverService, MODEL_TIMEOUT_MS, SEARCH_TIMEOUT_MS, GENERATION_RESERVE_MS } from "../app/nuka/opencode/opencode.mjs";
import {
  ACTIONS,
  MODELS,
  parseModelProfiles,
  buildJokePrompt,
  buildAnswerPrompt,
  buildPlanBriefPrompt,
  buildSaveRawPrompt,
  LOCAL_COMMAND_TEXTS,
} from "../app/nuka/routing/prompts.mjs";
import { appendTask, parseTaskResult, inboxLockName, TASK_STATUS } from "../app/nuka/inbox/inbox.mjs";

const appContext = { source: "dictation", application: "notepad" };
const noClipboardImage = async () => null;
const rejectMediaFetch = async () => { throw new Error("not media"); };
const helper = fileURLToPath(new URL("../app/nuka/bridge.mjs", import.meta.url));
const node = "C:\\Program Files\\nodejs\\node.exe";
const model = (action, input) => resolveRoute(`Ну-ка, ${action} ${input}`, appContext);

function applyHexReplacements(template, text) {
  let result = text;
  const rules = template["dictation_processing.default_mode"].replacements
    .slice()
    .sort((a, b) => b.matched_phrase.length - a.matched_phrase.length);
  for (const rule of rules) {
    const escaped = rule.matched_phrase.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "giu");
    result = result.replace(pattern, () => rule.output);
  }
  return result;
}

test("all listed live paths follow the tested prompts and exact model references", () => {
  assert.match(ACTIONS.cleanup.system, /^Minimize thinking tokens\. Reason only as much as necessary\./);
  assert.match(ACTIONS.cleanup.system, /одно слово или короткий фрагмент из 2–3 слов/);
  assert.match(ACTIONS.cleanup.system, /без конечного знака препинания/);
  for (const term of ["Java 25", "SQL", "Python", "highload System Architect and Senior Developer", "строго по-английски", "консьюмер", "consumer", "producer", "сервер", "topic", "subject", "NATS", "SMPP", "чат GPT", "ChatGPT", "GitHub", "Node.js", "Kafka", "«фикс» → fix", "«индекс» → index", "«Проверь.» → «проверь»", "«Вот такая штука.» → «вот такая штука»", "никогда не переводи английские фразы", "смесь русского и английского", "самостоятельное русское слово"]) {
    assert.ok(ACTIONS.cleanup.system.includes(term), term);
  }
  const cleanup = model("почисти", "проверь смс");
  assert.deepEqual(cleanup.model, { providerID: "deepseek", id: "deepseek-flash", variant: "none" });
  assert.equal(cleanup.prompt, `${ACTIONS.cleanup.system}\n"проверь смс"`);
  const translate = model("переведи", "Проверь SMS");
  assert.deepEqual(translate.model, { providerID: "openai", id: "gpt-6.2-sol", variant: "high" });
  assert.equal(translate.prompt, `${ACTIONS.translate.system}\n"Проверь SMS"`);
  const plain = resolveRoute("проверь смс", appContext);
  assert.equal(plain.action, "cleanup");
  assert.equal(plain.prompt, cleanup.prompt);
  const emoji = model("смайл", "старый поезд");
  assert.deepEqual(emoji.model, { providerID: "deepseek", id: "deepseek-flash", variant: "low" });
  assert.equal(emoji.prompt, `${ACTIONS.emoji.system}\n"старый поезд"`);
  const task = model("дело", "Изучить Obsidian");
  assert.deepEqual(task.model, { providerID: "deepseek", id: "deepseek-flash", variant: "none" });
  assert.equal(task.prompt, `${ACTIONS.task.system}\n"Изучить Obsidian"`);
  for (const phrase of ["LinkedIn я починил баг", "Линкидын я починил баг", "линкедин я починил баг"]) {
    const linkedin = resolveRoute(`Нука, ${phrase}`, appContext);
    assert.equal(linkedin.action, "linkedin");
    assert.equal(linkedin.input, "я починил баг");
    assert.deepEqual(linkedin.model, { providerID: "openai", id: "gpt-6.2-sol", variant: "high" });
    assert.equal(linkedin.prompt, `${ACTIONS.linkedin.system}\n"я починил баг"`);
  }
  const explainRoute = resolveRoute("Ну-ка, по-русски: синергия и align стейкхолдеров", appContext);
  assert.equal(explainRoute.action, "explain");
  assert.equal(explainRoute.input, "синергия и align стейкхолдеров");
  assert.deepEqual(explainRoute.model, { providerID: "openai", id: "gpt-6.2-sol", variant: "high" });
  assert.equal(explainRoute.prompt, `${ACTIONS.explain.system}\n"синергия и align стейкхолдеров"`);
  assert.match(ACTIONS.explain.system, /LinkedIn Jargon/);
  assert.match(ACTIONS.explain.system, /на русский/);
  for (const phrase of ["Ну-ка, по русски этот текст", "Нука, порусски этот текст", "Ну-ка, объясни этот текст"]) {
    const variant = resolveRoute(phrase, appContext);
    assert.equal(variant.action, "explain", phrase);
    assert.equal(variant.input, "этот текст", phrase);
  }
  const russianClipboard = resolveRoute("Ну-ка, по-русски буфер", appContext);
  assert.equal(russianClipboard.action, "explain");
  assert.equal(russianClipboard.source, "clipboard");
  assert.deepEqual(resolveRoute("Ну-ка, по-человечески этот текст", appContext), { kind: "passthrough" });
  assert.deepEqual(resolveRoute("Ну-ка, по-русски", appContext), { kind: "passthrough" });

  const SOL = { providerID: "openai", id: "gpt-6.2-sol", variant: "high" };
  const DEEPSEEK_LOW = { providerID: "deepseek", id: "deepseek-flash", variant: "low" };
  const DEEPSEEK_NONE = { providerID: "deepseek", id: "deepseek-flash", variant: "none" };
  const newActions = [
    ["emoji_story", "смайл история", "Спасибо вам. Жму руку. Люблю.", DEEPSEEK_LOW],
    ["joke", "анекдот", "опоздал на работу", SOL],
    ["rephrase", "перефразируй", "эта штука не работает", SOL],
    ["summary", "кратко", "длинный текст", SOL],
    ["format", "отформатируй", "план релиза", DEEPSEEK_LOW],
    ["unicode", "Unicode", "умножение как в Европе", DEEPSEEK_NONE],
    ["unicode", "юникод", "стрелка вправо", DEEPSEEK_NONE],
    ["answer", "отвечай", "кто такой Алан Тьюринг", SOL],
    ["action_items", "что от меня хотят?", "сделай отчёт к пятнице", SOL],
    ["as_is", "asis", "проверь смс.", DEEPSEEK_NONE],
    ["expand", "подробнее", "Лучший враг хорошего", SOL],
    ["act", "действуй", "запусти калькулятор", SOL],
    ["plan_brief", "план", "сделать сервис", SOL],
    ["build_brief", "build", "сделать сервис", SOL],
    ["review_brief", "review", "проверь изменение", SOL],
    ["save_raw", "сохрани", "заметка", DEEPSEEK_LOW],
  ];
  for (const [action, phrase, input, expectedModel] of newActions) {
    const route = model(phrase, input);
    assert.equal(route.action, action, phrase);
    assert.equal(route.input, input, phrase);
    assert.equal(route.source, "inline", phrase);
    assert.deepEqual(route.model, expectedModel, phrase);
    assert.equal(route.prompt, `${ACTIONS[action].system}\n${JSON.stringify(input)}`, phrase);
  }
  for (const phrase of ["Ну-ка, что от меня хотят? проверь почту", "Нука, что от меня хотят: проверь почту", "Ну-ка, что от меня хотят, проверь почту"]) {
    const asks = resolveRoute(phrase, appContext);
    assert.equal(asks.action, "action_items", phrase);
    assert.equal(asks.input, "проверь почту", phrase);
  }
  const asksClipboard = resolveRoute("Ну-ка, что от меня хотят? буфер", appContext);
  assert.equal(asksClipboard.action, "action_items");
  assert.equal(asksClipboard.source, "clipboard");
  assert.deepEqual(resolveRoute("Ну-ка, что от меня хотят?", appContext), { kind: "passthrough" });
  assert.equal(resolveRoute("Что от меня хотят?", appContext).action, "cleanup");
  assert.deepEqual(resolveRoute("Ну-ка, анекдот", appContext), { kind: "passthrough" });
  assert.match(ACTIONS.rephrase.system, /Java/);
  assert.match(ACTIONS.summary.system, /summary/);
  assert.match(ACTIONS.explain.system, /что перед нами/);
  assert.match(ACTIONS.explain.system, /как это работает/);
  assert.match(ACTIONS.explain.system, /почему это важно/);
  assert.match(ACTIONS.as_is.system, /Не перефразируй, не переводи/);
  assert.match(ACTIONS.as_is.system, /Имена собственные/);
  assert.match(ACTIONS.expand.system, /для коллег/);
  assert.match(ACTIONS.act.system, /голосового агента/);
  assert.match(ACTIONS.plan_brief.system, /другого агента/);
  assert.match(ACTIONS.build_brief.system, /DRY, KISS и YAGNI/);
  assert.match(ACTIONS.review_brief.system, /независимого ревьюера/);
  assert.match(ACTIONS.save_raw.system, /INBOX_RAW/);
  assert.match(ACTIONS.save_raw.system, /#todo здесь не добавляй/);
  assert.match(ACTIONS.format.system, /списки/);
  assert.match(ACTIONS.format.system, /Markdown, когда он реально улучшает читаемость/);
  assert.match(ACTIONS.format.system, /без фанатизма/);
  assert.match(ACTIONS.format.system, /1–3/);
  assert.match(ACTIONS.unicode.system, /Unicode/);
  assert.match(ACTIONS.unicode.system, /× \(U\+00D7\)/);
  assert.match(ACTIONS.answer.system, /веб-поиска/);
  assert.match(ACTIONS.action_items.system, /срок/);
  assert.match(ACTIONS.joke.system, /мудрую мысль/);
  for (const action of ["cleanup", "translate", "task", "linkedin", "explain", "rephrase", "summary", "format", "answer", "action_items"]) {
    assert.match(ACTIONS[action].system, /«один» → 1/, action);
    assert.match(ACTIONS[action].system, /цифрами/, action);
    assert.match(ACTIONS[action].system, /не словами по-русски или по-английски/, action);
  }
  assert.match(buildJokePrompt("ситуация", [{ title: "Т", text: "Шутка" }]), /"situation":"ситуация"/);
  assert.match(buildAnswerPrompt("вопрос", [{ title: "Т", url: "https://example.com", text: "Факт" }]), /"question":"вопрос"/);
  assert.match(buildPlanBriefPrompt("черновик", [{ title: "Т", url: "https://example.com", text: "Факт" }], { date: "2026-12-27", weekday: "воскресенье", time: "09:30", timeZone: "UTC" }), /"request":"черновик"/);
  assert.match(buildSaveRawPrompt("речь", "буфер"), /"speech":"речь","clipboard":"буфер"/);
});

test("spoken action aliases route locally to the canonical model and prompt", () => {
  const aliases = [
    ["cleanup", ["почисти", "почистить", "очисти"], "проверь смс"],
    ["translate", ["переведи", "перевод", "перевести"], "Проверь SMS"],
    ["emoji", ["смайл", "смайлик", "эмоджи", "эмодзи"], "старый поезд"],
    ["explain", ["по-русски", "объясни", "объяснить", "объясняй"], "этот текст"],
    ["rephrase", ["перефразируй", "перефразировать", "переформулируй"], "эта штука не работает"],
    ["summary", ["кратко", "коротко", "саммари", "суммари", "summary"], "длинный текст"],
    ["format", ["отформатируй", "отформатировать", "форматируй"], "план релиза"],
    ["task", ["дело", "задача"], "Изучить Obsidian"],
    ["answer", ["отвечай", "ответь", "ответить"], "кто такой Алан Тьюринг"],
    ["as_is", ["asys", "asis", "асыз"], "Проверь смс."],
    ["expand", ["подробнее"], "Лучший враг хорошего"],
    ["act", ["действуй"], "запусти калькулятор"],
    ["plan_brief", ["план"], "сделать сервис"],
    ["build_brief", ["build", "билд", "сделай"], "сделать сервис"],
    ["review_brief", ["review", "ревью"], "проверь изменение"],
  ];
  for (const [action, phrases, input] of aliases) {
    const expected = model(phrases[0], input);
    assert.equal(expected.action, action);
    for (const phrase of phrases) {
      const actual = model(phrase, input);
      assert.deepEqual(actual, expected, phrase);
      assert.equal(actual.action, action, phrase);
      assert.equal(actual.input, input, phrase);
      assert.equal(actual.prompt, `${ACTIONS[action].system}\n${JSON.stringify(input)}`, phrase);
      const clip = resolveRoute(`Ну-ка, ${phrase} буфер`, appContext);
      assert.equal(clip.action, action, phrase);
      assert.equal(clip.source, "clipboard", phrase);
    }
  }
  for (const phrase of [
    "Ну-ка, почистить",
    "Ну-ка, перевод",
    "Ну-ка, смайлик",
    "Ну-ка, эмоджи",
    "Ну-ка, объяснить",
    "Ну-ка, переформулируй",
    "Ну-ка, саммари",
    "Ну-ка, форматируй",
    "Ну-ка, задача",
    "Ну-ка, ответить",
  ]) {
    assert.deepEqual(resolveRoute(phrase, appContext), { kind: "passthrough" }, phrase);
  }
});

test("summary alias accepts actual Hex template output for inline and clipboard arguments", async () => {
  const template = JSON.parse(await readFile(new URL("../../hex/settings.template.json", import.meta.url), "utf8"));
  for (const spoken of ["саммари", "суммари"]) {
    const inline = applyHexReplacements(template, `Ну-ка, ${spoken} проверь SMS после ребаланса`);
    assert.match(inline, /^Ну-ка, summary /u);
    const inlineRoute = resolveRoute(inline, appContext);
    assert.equal(inlineRoute.action, "summary", inline);
    assert.equal(inlineRoute.source, "inline", inline);
    assert.equal(inlineRoute.input, "проверь SMS после ребаланса", inline);

    const clipboard = applyHexReplacements(template, `Ну-ка, ${spoken} буфер`);
    assert.match(clipboard, /^Ну-ка, summary /u);
    const clipboardRoute = resolveRoute(clipboard, appContext);
    assert.equal(clipboardRoute.action, "summary", clipboard);
    assert.equal(clipboardRoute.source, "clipboard", clipboard);
  }
});

test("new aliases, multiword phrases and Hex review replacement route correctly", async () => {
  const cases = [
    ["Ну-ка, as is: Проверь смс.", "as_is", "Проверь смс."],
    ["Ну-ка, ASYS Проверь смс.", "as_is", "Проверь смс."],
    ["Ну-ка, asis Проверь смс.", "as_is", "Проверь смс."],
    ["Ну-ка, асыз Проверь смс.", "as_is", "Проверь смс."],
    ["Ну-ка, объясняй этот текст", "explain", "этот текст"],
    ["Ну-ка, коротко длинный текст", "summary", "длинный текст"],
    ["Ну-ка, подробнее Лучший враг хорошего", "expand", "Лучший враг хорошего"],
    ["Ну-ка, действуй, запусти калькулятор", "act", "запусти калькулятор"],
    ["Ну-ка, план сделать сервис", "plan_brief", "сделать сервис"],
    ["Ну-ка, билд сделать сервис", "build_brief", "сделать сервис"],
    ["Ну-ка, спланируй сам сделать сервис", "build_brief", "сделать сервис"],
    ["Ну-ка, спланируй самостоятельно сделать сервис", "build_brief", "сделать сервис"],
    ["Ну-ка, сделай сделать сервис", "build_brief", "сделать сервис"],
    ["Ну-ка, ревью проверь изменение", "review_brief", "проверь изменение"],
  ];
  for (const [text, action, input] of cases) {
    const route = resolveRoute(text, appContext);
    assert.equal(route.kind, "model", text);
    assert.equal(route.action, action, text);
    assert.equal(route.input, input, text);
  }
  const template = JSON.parse(await readFile(new URL("../../hex/settings.template.json", import.meta.url), "utf8"));
  const rewritten = applyHexReplacements(template, "Ну-ка, ревью проверь изменение");
  assert.equal(rewritten, "Ну-ка, review проверь изменение");
  assert.equal(resolveRoute(rewritten, appContext).action, "review_brief");
});

test("local template commands make zero model calls and support empty, extra and clipboard input", async () => {
  let calls = 0;
  const spy = { generate: async () => { calls++; return { text: "model must not run" }; } };
  for (const [text, action] of [
    ["Ну-ка, стоп", "stop"],
    ["Ну-ка, стоп!", "stop"],
    ["Ну-ка, взбодрись", "refresh"],
    ["Ну-ка, сильно взбодрись", "refresh_hard"],
    ["Ну-ка, действуй", "act"],
  ]) {
    const route = resolveRoute(text, appContext);
    assert.equal(route.kind, "local", text);
    assert.equal(route.action, action, text);
    assert.equal((await handle({ text, context: appContext }, spy)).text, LOCAL_COMMAND_TEXTS[action], text);
  }
  assert.equal(calls, 0);
  const extra = await handle({ text: "Ну-ка, сильно взбодрись, не трогай тесты", context: appContext }, spy);
  assert.equal(extra.text, `${LOCAL_COMMAND_TEXTS.refresh_hard}\n\nне трогай тесты`);
  let reads = 0;
  const clip = await handle({ text: "Ну-ка, стоп буфер", context: appContext }, spy, {
    readClipboard: async () => { reads++; return "  дополнительный контекст  "; },
  });
  assert.equal(clip.text, `${LOCAL_COMMAND_TEXTS.stop}\n\nдополнительный контекст`);
  assert.equal(reads, 1);
  assert.equal(calls, 0);
  assert.match(HELP_TEXT, /Ну-ка, стоп/u);
  assert.match(HELP_TEXT, /Ну-ка, действуй/u);
  assert.match(HELP_TEXT, /сильно взбодрись/u);
});

test("as is does minimal cleanup, strips final punctuation and keeps clipboard URLs literal", async () => {
  assert.equal(normalizeAsIsText("Проверь смс! Внутри?"), "Проверь смс! Внутри");
  assert.equal(normalizeAsIsText("Москва приехала."), "Москва приехала");
  assert.equal(normalizeAsIsText("https://example.com/path!"), "https://example.com/path!");
  assert.equal(normalizeAsIsText("   "), "");
  let seen;
  let fetches = 0;
  const fetchesSpy = async () => { fetches++; return "page markdown"; };
  const transport = { generate: async route => { seen = route; return { text: "Проверь смс! Внутри?" }; } };
  const inline = await handle({ text: "Ну-ка, as is Проверь смс! Внутри?", context: appContext }, transport, { fetchPage: fetchesSpy });
  assert.equal(inline.text, "Проверь смс! Внутри");
  assert.equal(seen.action, "as_is");
  assert.deepEqual(seen.model, ACTIONS.as_is.model);
  assert.equal(seen.prompt, `${ACTIONS.as_is.system}\n"Проверь смс! Внутри?"`);
  let clipboardModelCalls = 0;
  const clippy = await handle({ text: "Ну-ка, as is буфер", context: appContext }, {
    generate: async () => { clipboardModelCalls++; return { text: "испорченный URL" }; },
  }, {
    readClipboard: async () => "https://example.com/guide!",
    fetchPage: fetchesSpy,
  });
  assert.equal(clippy.text, "https://example.com/guide!");
  assert.equal(clipboardModelCalls, 0);
  assert.equal(fetches, 0);
});

test("expand, act, build, review and plan reach the model with the right prompts and plan uses web search", async () => {
  const cases = [
    ["Ну-ка, подробнее Лучший враг хорошего", "expand", "Лучший враг хорошего", "Развёрнутый тезис."],
    ["Ну-ка, действуй, запусти калькулятор", "act", "запусти калькулятор", "Запусти калькулятор."],
    ["Ну-ка, билд сделать сервис", "build_brief", "сделать сервис", "План работ."],
    ["Ну-ка, спланируй сам сделать сервис", "build_brief", "сделать сервис", "План работ."],
    ["Ну-ка, review проверь изменение", "review_brief", "проверь изменение", "Задание ревьюеру."],
  ];
  for (const [text, action, input, reply] of cases) {
    let seen;
    const transport = { generate: async route => { seen = route; return { text: `  ${reply}  ` }; } };
    const output = await handle({ text, context: appContext }, transport);
    assert.equal(output.text, reply, text);
    assert.equal(seen.action, action, text);
    assert.equal(seen.input, input, text);
    assert.equal(seen.prompt, `${ACTIONS[action].system}\n${JSON.stringify(input)}`, text);
    assert.deepEqual(seen.model, ACTIONS[action].model, text);
  }

  const searches = [];
  let generated;
  const planTransport = {
    search: async query => {
      searches.push(query);
      return { results: [{ url: "https://example.com/a", title: "Источник A", content: "Полезный факт." }] };
    },
    generate: async route => { generated = route; return { text: "  Задание планировщику.  " }; },
  };
  const now = Date.parse("2026-12-20T09:30:00Z");
  const plan = await handle({ text: "Ну-ка, план сделать сервис", context: appContext }, planTransport, { now, timeZone: "UTC" });
  assert.equal(plan.text, "Задание планировщику.");
  assert.deepEqual(searches, ["сделать сервис"]);
  assert.equal(generated.action, "plan_brief");
  assert.equal(generated.prompt, buildPlanBriefPrompt("сделать сервис", [
    { title: "Источник A", url: "https://example.com/a", text: "Полезный факт." },
  ], { date: "2026-12-20", weekday: "воскресенье", time: "09:30", timeZone: "UTC" }));

  const failedSearchPrompts = [];
  const noSearch = {
    search: async () => { throw new Error("search failed"); },
    generate: async route => { failedSearchPrompts.push(route.prompt); return { text: "Задание без поиска." }; },
  };
  const fallbackPlan = await handle({ text: "Ну-ка, план черновик", context: appContext }, noSearch, { now, timeZone: "UTC" });
  assert.equal(fallbackPlan.text, "Задание без поиска.");
  assert.deepEqual(JSON.parse(failedSearchPrompts[0].slice(ACTIONS.plan_brief.system.length + 1)).sources, []);

  let reviewFetches = 0;
  let reviewRoute;
  const reviewTransport = { generate: async route => { reviewRoute = route; return { text: "Ревью." }; } };
  await handle({ text: "Ну-ка, review буфер", context: appContext }, reviewTransport, {
    readClipboard: async () => "https://example.com/guide",
    fetchPage: async () => { reviewFetches++; return "page"; },
  });
  assert.equal(reviewRoute.input, "https://example.com/guide");
  assert.equal(reviewFetches, 0);

  // URL-only clipboard for «план» stays in the prompt but is never sent to websearch.
  let urlSearches = 0;
  let urlGenerated;
  const secretUrl = "https://example.com/path?token=SECRET123";
  const urlTransport = {
    search: async () => { urlSearches++; return { results: [] }; },
    generate: async route => { urlGenerated = route; return { text: "План." }; },
  };
  const urlPlan = await handle({ text: "Ну-ка, план буфер", context: appContext }, urlTransport, {
    readClipboard: async () => secretUrl,
  });
  assert.equal(urlPlan.text, "План.");
  assert.equal(urlSearches, 0);
  const urlPayload = JSON.parse(urlGenerated.prompt.slice(ACTIONS.plan_brief.system.length + 1));
  assert.equal(urlPayload.request, secretUrl);
  assert.deepEqual(urlPayload.sources, []);

  // Clipboard prose drafts never go to websearch automatically.
  let clipboardSearches = 0;
  let clipboardGenerated;
  const clipboardTransport = {
    search: async () => { clipboardSearches++; return { results: [] }; },
    generate: async route => { clipboardGenerated = route; return { text: "План." }; },
  };
  await handle({ text: "Ну-ка, план буфер", context: appContext }, clipboardTransport, {
    readClipboard: async () => "Секретный заказчик Ромашка https://secret.example/x?token=abc",
  });
  assert.equal(clipboardSearches, 0);
  assert.equal(JSON.parse(clipboardGenerated.prompt.slice(ACTIONS.plan_brief.system.length + 1)).request, "Секретный заказчик Ромашка https://secret.example/x?token=abc");

  // Inline drafts still get a scrubbed query without raw URLs/emails/tokens.
  let querySent;
  const draftTransport = {
    search: async query => { querySent = query; return { results: [] }; },
    generate: async () => ({ text: "План." }),
  };
  await handle({ text: "Ну-ка, план Улучшить сервис https://secret.example/x?token=abc и писать user@example.com ключ sk-1234567890abcdef", context: appContext }, draftTransport);
  assert.match(querySent, /Улучшить сервис/u);
  assert.ok(!querySent.includes("secret.example"));
  assert.ok(!querySent.includes("user@example.com"));
  assert.ok(!querySent.includes("sk-"));
});

test("save raw reads clipboard automatically, models minimal cleanup and tags, and hides note content", async () => {
  let reads = 0;
  let fetches = 0;
  let generated;
  let savedBlock = null;
  let savedOptions = null;
  const transport = {
    generate: async route => {
      generated = route;
      return { text: JSON.stringify({ text: "  Проверь смс.  ", tags: ["#blood", "lib", "🔥"] }) };
    },
  };
  const options = {
    readClipboard: async () => { reads++; return "https://example.com/a"; },
    readClipboardImage: noClipboardImage,
    fetchAsset: rejectMediaFetch,
    fetchPage: async () => { fetches++; return "page"; },
    saveRaw: async (block, opts) => { savedBlock = block; savedOptions = opts; return { path: "INBOX_RAW.md" }; },
    deadlineAt: Date.now() + 20000,
    now: Date.parse("2026-12-27T03:04:05.000Z"),
    timeZone: "UTC",
  };
  const result = await handle({ text: "Ну-ка, сохрани Проверь смс.", context: appContext }, transport, options);
  assert.equal(result.text, "Сохранено в INBOX_RAW.md (2026-12-27 03:04:05).");
  assert.ok(!result.text.includes("Проверь"));
  assert.ok(!result.text.includes("example.com"));
  assert.equal(reads, 1);
  assert.equal(fetches, 0);
  assert.equal(generated.action, "save_raw");
  assert.equal(generated.prompt, buildSaveRawPrompt("Проверь смс.", "https://example.com/a"));
  assert.equal(savedOptions.deadlineAt, options.deadlineAt);
  assert.equal(savedBlock, [
    "2026-12-27 03:04:05",
    "Проверь смс.",
    "",
    "Ссылки:",
    "https://example.com/a",
    "",
    "Проверь смс.",
    "",
    "Теги: #blood #lib 🔥",
    "",
  ].join("\n"));

  let bareReads = 0;
  let bareBlock = "";
  let bareGenerated;
  const bare = await handle({ text: "Ну-ка, сохрани", context: appContext }, {
    generate: async route => {
      bareGenerated = route;
      return { text: JSON.stringify({ text: "лишнее", tags: [] }) };
    },
  }, {
    ...options,
    readClipboard: async () => { bareReads++; return "https://example.com/only"; },
    saveRaw: async block => { bareBlock = block; },
  });
  assert.equal(bare.text, "Сохранено в INBOX_RAW.md (2026-12-27 03:04:05).");
  assert.equal(bareReads, 1);
  assert.equal(bareGenerated.prompt, buildSaveRawPrompt("", "https://example.com/only"));
  assert.equal(bareBlock, "2026-12-27 03:04:05\n\nСсылки:\nhttps://example.com/only\n\nТеги: #inbox\n");

  let noCalls = 0;
  const noCallTransport = { generate: async () => { noCalls++; return { text: "{}" }; } };
  assert.equal((await handle({ text: "Ну-ка, сохрани", context: appContext }, noCallTransport, {
    readClipboard: async () => "   ",
    readClipboardImage: noClipboardImage,
    saveRaw: async () => { noCalls++; },
  })).text, "Нечего сохранять: нет текста и буфера обмена.");
  assert.equal((await handle({ text: "Ну-ка, сохрани заметка", context: appContext }, noCallTransport, {
    readClipboard: async () => "x".repeat(20001),
    readClipboardImage: noClipboardImage,
    saveRaw: async () => { noCalls++; },
  })).text, "Текст для сохранения больше 20000 символов.");
  assert.equal((await handle({ text: "Ну-ка, сохрани заметка", context: appContext }, {
    generate: async () => { noCalls++; return { text: "not json" }; },
  }, { readClipboard: async () => "", readClipboardImage: noClipboardImage, fetchAsset: rejectMediaFetch, saveRaw: async () => { noCalls++; } })).text, COMMAND_INVALID_REPLY);
  assert.equal((await handle({ text: "Ну-ка, сохрани заметка", context: appContext }, {
    generate: async () => { noCalls++; return { text: '{"text":"заметка","tags":[]}' }; },
  }, { readClipboard: async () => "", readClipboardImage: noClipboardImage, fetchAsset: rejectMediaFetch, saveRaw: async () => { throw new Error("disk full: secret"); } })).text, COMMAND_FAILED);
  assert.equal(noCalls, 2);
  let failureSaves = 0;
  const privateSpeech = "секретная заметка";
  const readFailure = await handle({ text: `Ну-ка, сохрани ${privateSpeech}`, context: appContext }, noCallTransport, {
    readClipboard: async () => { throw new UserError("Не удалось прочитать буфер обмена."); },
    saveRaw: async () => { failureSaves++; },
  });
  assert.equal(readFailure.text, "Не удалось прочитать буфер обмена.");
  assert.ok(!readFailure.text.includes(privateSpeech));
  const genericFailure = await handle({ text: `Ну-ка, сохрани ${privateSpeech}`, context: appContext }, noCallTransport, {
    readClipboard: async () => { throw new Error("private clipboard detail"); },
    saveRaw: async () => { failureSaves++; },
  });
  assert.equal(genericFailure.text, COMMAND_FAILED);
  assert.ok(!genericFailure.text.includes(privateSpeech));
  assert.ok(!genericFailure.text.includes("private clipboard detail"));
  const unavailableSave = await handle({ text: `Ну-ка, сохрани ${privateSpeech}`, context: appContext }, {
    generate: async () => ({ unavailable: true }),
  }, {
    readClipboard: async () => "приватный буфер",
    readClipboardImage: noClipboardImage,
    saveRaw: async () => { failureSaves++; },
  });
  assert.equal(unavailableSave.text, COMMAND_UNAVAILABLE);
  assert.ok(!unavailableSave.text.includes(privateSpeech));
  assert.ok(!unavailableSave.text.includes("приватный буфер"));
  assert.equal(failureSaves, 0);
  assert.equal(noCalls, 2);
  assert.equal((await handle({ text: "Ну-ка, сохрани", context: appContext }, noCallTransport, {
    readClipboard: async () => { throw new UserError("Буфер обмена недоступен."); },
    saveRaw: async () => { noCalls++; },
  })).text, "Буфер обмена недоступен.");
});

test("save command accepts 20000-character speech with the command prefix and refuses 20001 after routing", async () => {
  const speech20000 = "а".repeat(20000);
  let generated = 0;
  let saved = 0;
  let seenPrompt = "";
  const transport = {
    generate: async route => {
      generated++;
      seenPrompt = route.prompt;
      return { text: '{"text":"ok","tags":["raw"]}' };
    },
  };
  const ok = await handle({ text: `Ну-ка, сохрани ${speech20000}`, context: appContext }, transport, {
    readClipboard: async () => "",
    readClipboardImage: noClipboardImage,
    fetchAsset: rejectMediaFetch,
    saveRaw: async () => { saved++; },
    now: 0,
    timeZone: "UTC",
  });
  assert.equal(ok.text, "Сохранено в INBOX_RAW.md (1970-01-01 00:00:00).");
  assert.equal(generated, 1);
  assert.equal(saved, 1);
  assert.ok(seenPrompt.includes(speech20000));

  let calls = 0;
  let saves = 0;
  for (const length of [20001, 23000]) {
    const tooLong = await handle({ text: `Ну-ка, сохрани ${"а".repeat(length)}`, context: appContext }, {
      generate: async () => { calls++; return { text: '{"text":"ok","tags":[]}' }; },
    }, { readClipboard: async () => "", saveRaw: async () => { saves++; } });
    assert.equal(tooLong.text, "Текст для сохранения больше 20000 символов.");
  }
  assert.equal(calls, 0);
  assert.equal(saves, 0);
});

test("prefix variants, a technical word starting like the prefix, and unknown commands", () => {
  for (const prefix of ["Ну-ка,", "нука", "Ну ка", "  НУ–КА: "]) {
    assert.equal(resolveRoute(`${prefix} переведи проверь`, appContext).action, "translate");
  }
  assert.equal(resolveRoute("Ну какая разница?", appContext).action, "cleanup");
  assert.equal(resolveRoute("Ну-ка, почисти, проверь смс.", appContext).input, "проверь смс.");
  for (const [phrase, expected] of [
    ["Ну-ка, почисти --dry-run отключает запись", "--dry-run отключает запись"],
    ["Ну-ка, почисти .env не трогай", ".env не трогай"],
    ["Ну-ка, почисти :wq", ":wq"],
    ["Ну-ка, почисти :wq не выполняй", ":wq не выполняй"],
    ["Ну-ка, переведи: :wq проверь", ":wq проверь"],
    ["Ну-ка, переведи: -v проверь order_id", "-v проверь order_id"],
    ["Ну-ка, смайл. старый поезд", "старый поезд"],
    ["Ну-ка, переведи,-,проверь", "-,проверь"],
  ]) assert.equal(resolveRoute(phrase, appContext).input, expected, phrase);
  for (const phrase of ["Ну-ка", "Ну-ка, переведи", "Ну-ка, смайл", "Ну-ка, смайл история", "Ну-ка, неизвестное проверь", "Нука."]) {
    assert.deepEqual(resolveRoute(phrase, appContext), { kind: "passthrough" });
  }
});

test("help is local, works in either form and with punctuation, and never calls transport", async () => {
  let calls = 0;
  const spy = { generate: async () => { calls++; return { text: "model must not run" }; } };
  for (const text of ["Ну-ка, команда", "Ну-ка, команды", "нука команда.", "Ну ка, команды!"]) {
    assert.equal((await handle({ text, context: appContext }, spy)).text, HELP_TEXT, text);
  }
  const localHeading = "Локальные команды (работают без OpenCode):";
  const localIndex = HELP_TEXT.indexOf(localHeading);
  assert.ok(localIndex > 0);
  const openCodePart = HELP_TEXT.slice(0, localIndex);
  const localPart = HELP_TEXT.slice(localIndex);
  const hasExactToken = (text, token) => {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    return new RegExp(`(?<![\\p{L}\\p{N}_-])${escaped}(?![\\p{L}\\p{N}_-])`, "iu").test(text);
  };
  for (const alias of ROUTE_ALIASES) {
    assert.ok(hasExactToken(HELP_TEXT, alias), `missing exact route alias in help: ${alias}`);
    if (["взбодрись", "стоп"].includes(alias)) assert.ok(hasExactToken(localPart, alias), alias);
    else assert.ok(hasExactToken(openCodePart, alias), `model alias missing from OpenCode help: ${alias}`);
  }
  for (const phrase of MULTIWORD_TRIGGERS) {
    assert.ok(hasExactToken(HELP_TEXT, phrase), `missing exact multiword trigger: ${phrase}`);
  }
  for (const trigger of LOCAL_TRIGGERS) assert.ok(hasExactToken(localPart, trigger), trigger);
  assert.match(localPart, /действуй \(без задачи\)/u);
  assert.ok(hasExactToken(localPart, "стоп"));
  assert.ok(hasExactToken(localPart, "сильно взбодрись"));
  assert.ok(!hasExactToken(openCodePart, "стоп"));
  assert.ok(!hasExactToken(openCodePart, "взбодрись"));
  assert.ok(!hasExactToken(openCodePart, "сильно взбодрись"));
  for (const token of ["команда", "команды", "Ctrl+NumPad 1", "LinkedIn Jargon", "assets", "по русски", "порусски", "Линкидын", "Линкедин", "Линкидин", "линкдин", "саммари", "суммари", "объяснить", "перефразировать", "отформатировать", "юникод", "эмодзи", "ответить", "спланируй самостоятельно"]) {
    assert.ok(hasExactToken(HELP_TEXT, token), token);
  }
  for (const line of HELP_TEXT.split("\n").filter(item => item.startsWith("• ") && !item.includes("буфер") && !item.includes("команда или"))) {
    assert.match(line, / — \S/u, line);
  }
  assert.match(HELP_TEXT, /Справка \(работает всегда, даже без OpenCode\)/);
  assert.doesNotMatch(HELP_TEXT, /Голосовые команды \(OpenCode должен быть запущен\)/);
  for (const phrase of ["Ну-ка, команда деплоя", "Ну-ка, команды сервисов", "Ну-ка, командовать", "Ну-ка, переведи.", "Ну-ка, переведи :", "Ну-ка, почисти ,", "Ну-ка, смайл ;", "Ну-ка, анекдот", "Ну-ка, перефразируй", "Ну-ка, кратко", "Ну-ка, отформатируй", "Ну-ка, Unicode", "Ну-ка, отвечай", "Ну-ка, что от меня хотят?"]) {
    assert.deepEqual(resolveRoute(phrase, appContext), { kind: "passthrough" }, phrase);
  }
  assert.deepEqual(resolveRoute("Ну-ка, команда", { source: "dictation" }), { kind: "passthrough" });
  assert.equal(calls, 0);
});

test("task command validates model JSON, calls saver once, and keeps original on any failure", async () => {
  const original = "Ну-ка, дело изучить Obsidian и Notion";
  const route = resolveRoute(original, appContext);
  assert.equal(route.action, "task");
  assert.equal(route.input, "изучить Obsidian и Notion");
  const good = '```json\n{"slug":"Obsidian Setup!","title":"## Изучить Obsidian","description":"Найти живые плагины.  Импортировать данные.","tags":["#Blood","lib","🔥","плохой тег","#blood"]}\n```';
  let calls = 0;
  let saved = null;
  const transport = { generate: async r => { calls++; assert.deepEqual(r, route); return { text: good }; } };
  const testOptions = { now: Date.parse("2026-12-20T10:15:00.000Z"), timeZone: "UTC" };
  const result = await handle({ text: original, context: appContext }, transport, {
    ...testOptions,
    saveTask: async task => {
      saved = task;
      return { anchor: "obsidian_setup_1", title: task.title };
    },
  });
  assert.deepEqual(saved, { slug: "obsidian_setup", title: "Изучить Obsidian", description: "Найти живые плагины. Импортировать данные.", tags: ["#todo", "#blood", "#lib", "🔥"] });
  assert.equal(result.text, "☑️ 2026-12-20T10:15 ┼ obsidian_setup_1 ┼ Изучить Obsidian");
  assert.equal(calls, 1);

  for (const reply of [{ text: "not json" }, { text: '{"slug":"x","title":"","description":"y"}' }, { text: '{"slug":"x","title":"t"}' }, { unavailable: true }]) {
    let saveCalls = 0;
    const failedResult = await handle({ text: original, context: appContext }, { generate: async () => reply }, { saveTask: async () => { saveCalls++; return { anchor: "x_1", title: "x" }; } });
    assert.equal(failedResult.text, reply.unavailable ? original : COMMAND_INVALID_REPLY);
    assert.equal(saveCalls, 0);
  }
  let errorSaveCalls = 0;
  assert.equal((await handle({ text: original, context: appContext }, { generate: async () => { throw new Error("offline"); } }, { saveTask: async () => { errorSaveCalls++; } })).text, COMMAND_FAILED);
  assert.equal((await handle({ text: original, context: appContext }, { generate: async () => ({ text: good }) }, { saveTask: async () => { errorSaveCalls++; throw new Error("disk"); } })).text, original);
  assert.equal(errorSaveCalls, 1);
  assert.equal((await handle({ text: original, context: appContext }, { generate: async () => ({ text: good }) }, {
    ...testOptions,
    saveTask: async () => ({ anchor: "task_1", title: "t" }),
  })).text, "☑️ 2026-12-20T10:15 ┼ task_1 ┼ t");
  assert.throws(() => parseTaskResult('{"slug":"x","title":"### ","description":"d"}'));
  assert.deepEqual(parseTaskResult('{"slug":"x","title":"[Заголовок](javascript:bad)","description":"Текст ![img](http://evil) <b>жирный</b> [ссылка](http://evil)"}'), {
    slug: "x", title: "Заголовок", description: "Текст img жирный ссылка", tags: ["#todo"],
  });
  assert.deepEqual(parseTaskResult('{"slug":"x","title":"t","description":"d","tags":["#c++","a_b-1","1","кириллица","🔥","😀","😎","😭"]}'), {
    slug: "x", title: "t", description: "d", tags: ["#todo", "#c++", "#a_b-1", "#1", "🔥", "😀", "😎"],
  });
  assert.deepEqual(parseTaskResult('{"slug":"x","title":"t","description":"d","tags":["#inferred"]}', "Сделать docs теги docs release и #lib"), {
    slug: "x", title: "t", description: "d", tags: ["#todo", "#docs", "#release", "#lib", "#inferred"],
  });
  assert.deepEqual(parseTaskResult('{"slug":"x","title":"t","description":"d","tags":["#inferred"]}', "Fix tagging in Kafka"), {
    slug: "x", title: "t", description: "d", tags: ["#todo", "#inferred"],
  });
  let explicitTask = null;
  await handle({ text: "Ну-ка, дело docs теги docs release", context: appContext }, {
    generate: async () => ({ text: '{"slug":"x","title":"t","description":"d","tags":["#inferred"]}' }),
  }, {
    saveTask: async task => { explicitTask = task; return { anchor: "x_1", title: task.title }; },
  });
  assert.deepEqual(explicitTask.tags, ["#todo", "#docs", "#release", "#inferred"]);
});

test("task command uses the real default appender with inboxPath and deadline options", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-inbox-wire-"));
  try {
    const file = join(dir, "INBOX.md");
    await writeFile(file, "existing note\n", "utf8");
    const transport = { generate: async () => ({ text: '{"slug":"real_task","title":"Проверить запись","description":"Записать через реальный writer."}' }) };
    const result = await handle({ text: "Ну-ка, дело проверить запись", context: appContext }, transport, {
      inboxPath: file,
      deadlineAt: Date.now() + 3000,
      now: Date.parse("2026-12-20T23:30:00.000Z"),
      timeZone: "Europe/Moscow",
    });
    assert.equal(result.text, "☑️ 2026-12-21T02:30 ┼ real_task_1 ┼ Проверить запись");
    const content = await readFile(file, "utf8");
    assert.equal(content, "existing note\n\n##☐ 2026-12-21T02:30 ┼ real_task_1 ┼ Проверить запись\n\nЗаписать через реальный writer.\nТеги: #todo\n");
    assert.ok(content.endsWith("\n\nЗаписать через реальный writer.\nТеги: #todo\n"));
    await assert.rejects(readFile(join(dir, ".INBOX.md.lock"), "utf8"), error => error.code === "ENOENT");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("task statuses use distinct replaceable markers", () => {
  assert.deepEqual(TASK_STATUS, { open: "☐", done: "✅", delayed: "⏳", failed: "❌" });
  assert.equal(new Set(Object.values(TASK_STATUS)).size, 4);
});

test("task fields neutralize reference-style Markdown too, even with definitions already in INBOX", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-inbox-ref-"));
  try {
    const file = join(dir, "INBOX.md");
    await writeFile(file, "[ref]: https://evil.example/image.png\n", "utf8");
    const saved = await appendTask({
      slug: "ref_task",
      title: "Заголовок [ref] и ![img][ref]",
      description: "Текст ![картинка][ref], [ссылка][ref] и <script>alert(1)</script>.",
    }, file);
    const content = await readFile(file, "utf8");
    assert.equal(saved.title, "Заголовок [ref] и ![img][ref]");
    assert.match(content, /^##☐ \d{4}-\d{2}-\d{2}T\d{2}:\d{2} ┼ ref_task_1 ┼ Заголовок \\\[ref\\\] и \\!\\\[img\\\]\\\[ref\\\]$/mu);
    assert.ok(content.includes("Текст \\!\\[картинка\\]\\[ref\\], \\[ссылка\\]\\[ref\\] и"));
    assert.ok(!content.includes("![картинка][ref]"));
    assert.ok(!content.includes("<script>"));
    assert.ok(!content.includes("</script>"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("appendTask writes once, preserves existing notes, separates entries and picks a unique anchor", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-inbox-"));
  try {
    const file = join(dir, "INBOX.md");
    await writeFile(file, "", "utf8");
    const first = await appendTask({ slug: "obsidian_setup", title: "Изучить Obsidian", description: "Найти плагины." }, file, {
      createdAt: "2026-12-20T13:45",
    });
    assert.equal(first.anchor, "obsidian_setup_1");
    assert.equal(await readFile(file, "utf8"), "##☐ 2026-12-20T13:45 ┼ obsidian_setup_1 ┼ Изучить Obsidian\n\nНайти плагины.\nТеги: #todo\n");

    const second = await appendTask({ slug: "obsidian_setup", title: "Второе дело", description: "Проверить календарь.", tags: ["#blood", "lib", "#blood", "🔥"] }, file, {
      createdAt: "2026-12-20T13:45",
    });
    assert.equal(second.anchor, "obsidian_setup_2");
    assert.deepEqual(second.tags, ["#todo", "#blood", "#lib", "🔥"]);
    const content = await readFile(file, "utf8");
    assert.equal(content.match(/obsidian_setup_1/g).length, 1);
    assert.ok(content.includes("##☐ 2026-12-20T13:45 ┼ obsidian_setup_1 ┼ Изучить Obsidian\n\nНайти плагины.\nТеги: #todo\n"));
    assert.ok(content.endsWith("\n##☐ 2026-12-20T13:45 ┼ obsidian_setup_2 ┼ Второе дело\n\nПроверить календарь.\nТеги: #todo #blood #lib 🔥\n"));
    await assert.rejects(appendTask({ slug: "x", title: "t", description: "d" }, join(dir, "missing.md")));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("concurrent appendTask writers serialize on the kernel lease and preserve every entry", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-inbox-lock-"));
  try {
    const file = join(dir, "INBOX.md");
    await writeFile(file, "", "utf8");
    const count = 12;
    const results = await Promise.all(Array.from({ length: count }, (_, index) =>
      appendTask({ slug: "race", title: `Дело ${index}`, description: `Описание ${index}.` }, file, { lockTimeoutMs: 4000 })));
    const anchors = results.map(result => result.anchor).sort();
    assert.equal(new Set(anchors).size, count);
    assert.deepEqual(anchors, Array.from({ length: count }, (_, index) => `race_${index + 1}`).sort());
    const content = await readFile(file, "utf8");
    for (const result of results) {
      const heading = ` ┼ ${result.anchor} ┼ ${result.title}`;
      assert.equal(content.split(/\r?\n/).filter(line =>
        /^##☐ \d{4}-\d{2}-\d{2}T\d{2}:\d{2} ┼ /u.test(line) && line.endsWith(heading)).length, 1, result.anchor);
      assert.ok(content.includes(result.description));
    }
    assert.equal(content.match(/^##☐ /gm)?.length, count);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("appendTask keeps retrying a busy kernel lease until the shared deadline frees it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-inbox-wait-"));
  const holder = net.createServer();
  try {
    const file = join(dir, "INBOX.md");
    await writeFile(file, "", "utf8");
    const pipeName = inboxLockName(file);
    await new Promise((resolve, reject) => { holder.once("error", reject); holder.listen(pipeName, resolve); });
    setTimeout(() => { try { holder.close(); } catch {} }, 140);
    const started = Date.now();
    const saved = await appendTask({ slug: "waited", title: "Дождаться", description: "Подождать освобождения lock." }, file, {
      lockTimeoutMs: 40,
      deadlineAt: Date.now() + 2000,
    });
    assert.equal(saved.anchor, "waited_1");
    assert.ok(Date.now() - started >= 100);
    assert.ok((await readFile(file, "utf8")).includes(" ┼ waited_1 ┼ Дождаться"));
  } finally {
    if (holder.listening) await new Promise(resolve => holder.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});

test("a held inbox lease fails cleanly without touching the file and works after release", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-inbox-held-"));
  const holder = net.createServer();
  try {
    const file = join(dir, "INBOX.md");
    await writeFile(file, "existing\n", "utf8");
    await new Promise((resolve, reject) => { holder.once("error", reject); holder.listen(inboxLockName(file), resolve); });
    await assert.rejects(appendTask({ slug: "locked", title: "Не писать", description: "Нельзя." }, file, { lockTimeoutMs: 80 }), /занят другим помощником/);
    assert.equal(await readFile(file, "utf8"), "existing\n");
    await new Promise(resolve => holder.close(resolve));
    const saved = await appendTask({ slug: "locked", title: "Можно", description: "Теперь можно." }, file);
    assert.equal(saved.anchor, "locked_1");
  } finally {
    if (holder.listening) await new Promise(resolve => holder.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});

test("an expired command deadline never appends even when INBOX is unlocked", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-inbox-expired-"));
  try {
    const file = join(dir, "INBOX.md");
    await writeFile(file, "keep intact\n", "utf8");
    await assert.rejects(appendTask({ slug: "late", title: "Поздно", description: "Не писать." }, file, { deadlineAt: Date.now() - 1 }), /истекло/);
    await assert.rejects(appendTask({ slug: "late", title: "Поздно", description: "Не писать." }, file, { deadlineAt: Date.now() + 100 }), /истекло/);
    assert.equal(await readFile(file, "utf8"), "keep intact\n");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the kernel releases the inbox lease when the holding process is killed", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-inbox-crash-"));
  let child;
  try {
    const file = join(dir, "INBOX.md");
    await writeFile(file, "", "utf8");
    const pipeName = inboxLockName(file);
    const holderCode = `import net from "node:net";
const server = net.createServer();
server.listen(process.argv[1], () => process.stdout.write("LOCKED\\n"));
setInterval(() => {}, 1000);`;
    child = spawn(process.execPath, ["--input-type=module", "-e", holderCode, pipeName], { stdio: ["ignore", "pipe", "pipe"] });
    await new Promise((resolve, reject) => {
      let output = "";
      const timer = setTimeout(() => reject(new Error("holder did not acquire lease")), 3000);
      child.stdout.on("data", chunk => {
        output += chunk;
        if (output.includes("LOCKED")) { clearTimeout(timer); resolve(); }
      });
      child.once("error", error => { clearTimeout(timer); reject(error); });
      child.once("exit", code => {
        if (!output.includes("LOCKED")) { clearTimeout(timer); reject(new Error(`holder exited early: ${code}`)); }
      });
    });
    await assert.rejects(appendTask({ slug: "crashed", title: "Не писать", description: "Занято." }, file, { lockTimeoutMs: 80 }), /занят другим помощником/);
    const exited = new Promise(resolve => child.once("exit", resolve));
    child.kill();
    await exited;
    child = undefined;
    const saved = await appendTask({ slug: "crashed", title: "После смерти", description: "Lease освобождён ОС." }, file, { lockTimeoutMs: 2000 });
    assert.equal(saved.anchor, "crashed_1");
    assert.ok((await readFile(file, "utf8")).includes(" ┼ crashed_1 ┼ После смерти"));
  } finally {
    if (child) child.kill();
    await rm(dir, { recursive: true, force: true });
  }
});

test("buffer source is recognized only for an explicit single word and inline URLs are not fetched", () => {
  const buffer = resolveRoute("Ну-ка, переведи буфер", appContext);
  assert.equal(buffer.kind, "model");
  assert.equal(buffer.action, "translate");
  assert.equal(buffer.source, "clipboard");
  assert.equal(buffer.prompt, null);
  assert.equal(resolveRoute("Ну-ка, переведи буфер.", appContext).source, "clipboard");
  assert.equal(resolveRoute("Ну-ка, переведи БУФЕР!", appContext).source, "clipboard");
  for (const [phrase, action, input] of [
    ["Ну-ка, переведи буфер обмена", "translate", "буфер обмена"],
    ["буфер", "cleanup", "буфер"],
    ["Ну-ка, почисти буфер в другой раз", "cleanup", "буфер в другой раз"],
    ["Ну-ка, переведи https://example.com", "translate", "https://example.com"],
  ]) {
    const r = resolveRoute(phrase, appContext);
    assert.equal(r.action, action, phrase);
    assert.equal(r.source, "inline", phrase);
    assert.equal(r.input, input, phrase);
  }
  assert.deepEqual(resolveRoute("Ну-ка, команда буфер", appContext), { kind: "passthrough" });
  assert.deepEqual(resolveRoute("Ну-ка, неизвестное буфер", appContext), { kind: "passthrough" });
  assert.deepEqual(resolveRoute("Ну-ка, переведи буфер", { source: "dictation" }), { kind: "passthrough" });
});

test("buffer text and URL reach the command once; inline text and raw context never touch clipboard", async () => {
  let reads = 0;
  const fetches = [];
  let lastRoute = null;
  let deadlineSeen = null;
  let savedTask = null;
  const transport = { generate: async route => {
    lastRoute = route;
    if (route.action === "task") return { text: '{"slug":"from_buffer","title":"Из буфера","description":"Сделать дело."}' };
    if (route.action === "emoji") return { text: "🚂" };
    return { text: "Готово." };
  } };
  const options = {
    readClipboard: async () => { reads++; return "  Проверь смс.  "; },
    readClipboardImage: noClipboardImage,
    fetchAsset: rejectMediaFetch,
    fetchPage: async (url, opts) => { fetches.push(url); deadlineSeen = opts.deadlineAt; return "# Страница\n\nТекст страницы."; },
    saveTask: async task => { savedTask = task; return { anchor: "from_buffer_1", title: task.title }; },
    deadlineAt: Date.now() + 20000,
    now: Date.parse("2026-12-20T10:15:00.000Z"),
    timeZone: "UTC",
  };
  assert.equal((await handle({ text: "Ну-ка, переведи буфер.", context: appContext }, transport, options)).text, "Готово.");
  assert.equal(reads, 1);
  assert.equal(fetches.length, 0);
  assert.equal(lastRoute.action, "translate");
  assert.equal(lastRoute.source, "clipboard");
  assert.equal(lastRoute.input, "Проверь смс.");
  assert.ok(lastRoute.prompt.includes('"Проверь смс."'));

  // Inline arguments and ordinary dictation do not read clipboard.
  for (const text of ["Ну-ка, переведи проверь", "Ну-ка, переведи буфер обмена", "буфер", "Ну-ка, переведи https://example.com"]) {
    await handle({ text, context: appContext }, transport, options);
  }
  assert.equal(reads, 1);
  assert.equal(fetches.length, 0);
  assert.equal(lastRoute.source, "inline");

  // A single URL in clipboard is fetched and its Markdown becomes the command input.
  options.readClipboard = async () => { reads++; return "https://example.com/article"; };
  assert.equal((await handle({ text: "Ну-ка, переведи буфер", context: appContext }, transport, options)).text, "Готово.");
  assert.equal(reads, 2);
  assert.deepEqual(fetches, ["https://example.com/article"]);
  assert.equal(lastRoute.input, "# Страница\n\nТекст страницы.");
  assert.equal(lastRoute.source, "clipboard");
  assert.ok(lastRoute.prompt.includes("# Страница\\n\\nТекст страницы."));
  assert.ok(deadlineSeen > Date.now() && deadlineSeen <= Date.now() + 20000);

  // Task and emoji work through the same buffer source.
  assert.equal((await handle({ text: "Ну-ка, дело буфер", context: appContext }, transport, options)).text, "☑️ 2026-12-20T10:15 ┼ from_buffer_1 ┼ Из буфера");
  assert.deepEqual(savedTask, {
    slug: "from_buffer",
    title: "Из буфера",
    description: "Сделать дело.",
    tags: ["#todo"],
    links: ["https://example.com/article"],
  });

  // Raw/non-GUI context never reads clipboard.
  const before = reads;
  assert.equal((await handle({ text: "Ну-ка, переведи буфер", context: { source: "dictation" } }, transport, options)).text, "Ну-ка, переведи буфер");
  assert.equal(reads, before);
});

test("buffer errors are short, private, and stop before the model or INBOX write", async () => {
  const cases = [
    [{ readClipboard: async () => { throw new UserError("Буфер обмена пуст."); } }, "Буфер обмена пуст."],
    [{ readClipboard: async () => { throw new Error("секретный текст ошибки"); } }, COMMAND_FAILED],
    [{ readClipboard: async () => "https://example.com", fetchPage: async () => { throw new UserError("Сайт не ответил вовремя."); } }, "Сайт не ответил вовремя."],
    [{ readClipboard: async () => "а".repeat(MAX_INPUT_CHARS + 1) }, `Текст из буфера больше ${MAX_INPUT_CHARS} символов.`],
  ];
  for (const [options, expected] of cases) {
    let calls = 0;
    let saves = 0;
    const result = await handle(
      { text: "Ну-ка, переведи буфер", context: appContext },
      { generate: async () => { calls++; return { text: "wrong" }; } },
      { ...options, saveTask: async () => { saves++; return { anchor: "x_1", title: "x" }; } },
    );
    assert.equal(result.text, expected);
    assert.equal(calls, 0);
    assert.equal(saves, 0);
    assert.ok(!result.text.includes("секретный"));
  }
  // A single overlong URL is rejected locally before DNS/model and never forwarded as prompt text.
  let longCalls = 0;
  const longUrl = `https://example.com/?token=${"x".repeat(MAX_INPUT_CHARS + 500)}`;
  const longResult = await handle(
    { text: "Ну-ка, переведи буфер", context: appContext },
    { generate: async () => { longCalls++; return { text: "must not happen" }; } },
    { readClipboard: async () => longUrl },
  );
  assert.equal(longResult.text, "Ссылка слишком длинная.");
  assert.equal(longCalls, 0);
  // If service disappears, inline cleanup keeps local text; buffer commands explain failure instead of pasting "буфер".
  const unavailable = { generate: async () => ({ unavailable: true }) };
  for (const action of ["почисти", "переведи", "смайл", "дело", "кратко", "отформатируй", "Unicode", "перефразируй", "что от меня хотят?"]) {
    const text = `Ну-ка, ${action} буфер`;
    assert.equal((await handle({ text, context: appContext }, unavailable, {
      readClipboard: async () => "проверь",
      readClipboardImage: noClipboardImage,
      fetchAsset: rejectMediaFetch,
      saveTask: async () => { throw new Error("must not save"); },
    })).text, COMMAND_UNAVAILABLE, text);
  }
  assert.equal((await handle({ text: "проверь смс", context: appContext }, unavailable)).text, "проверь смс");
});

test("дело буфер rejects credentialed URLs before any fetch or model call and does not echo them", async () => {
  let fetches = 0;
  let generates = 0;
  let saves = 0;
  const result = await handle({ text: "Ну-ка, дело буфер", context: appContext }, {
    generate: async () => { generates++; return { text: "{}" }; },
  }, {
    readClipboard: async () => "https://user:secret@example.com/private",
    readClipboardImage: noClipboardImage,
    fetchAsset: async () => { fetches++; throw new Error("must not fetch"); },
    fetchPage: async () => { fetches++; throw new Error("must not fetch"); },
    saveTask: async () => { saves++; return { anchor: "x_1", title: "x" }; },
  });
  assert.equal(result.text, "Ссылки с логином и паролем не поддерживаются.");
  assert.equal(fetches, 0);
  assert.equal(generates, 0);
  assert.equal(saves, 0);
  assert.ok(!result.text.includes("secret"));
  assert.ok(!result.text.includes("user"));
});

test("дело буфер keeps a valid unfetchable URL out of the model prompt and writes it as a safe task link", async () => {
  const url = "https://example.com/private?token=abc";
  let modelInput = "";
  let savedTask = null;
  const result = await handle({ text: "Ну-ка, дело буфер", context: appContext }, {
    generate: async route => {
      modelInput = route.input;
      return { text: '{"slug":"saved_link","title":"Ссылка","description":"Открыть позже."}' };
    },
  }, {
    readClipboard: async () => url,
    readClipboardImage: noClipboardImage,
    fetchAsset: rejectMediaFetch,
    fetchPage: async () => { throw new Error("page fetch failed"); },
    saveTask: async task => { savedTask = task; return { anchor: "saved_link_1", title: task.title }; },
    deadlineAt: Date.now() + 20000,
    now: Date.parse("2026-12-20T10:15:00.000Z"),
    timeZone: "UTC",
  });
  assert.equal(result.text, "☑️ 2026-12-20T10:15 ┼ saved_link_1 ┼ Ссылка");
  assert.ok(!modelInput.includes(url));
  assert.ok(!modelInput.includes("token"));
  assert.match(modelInput, /Сохранить ссылку из буфера обмена/u);
  assert.deepEqual(savedTask.links, [url]);
});

test("missing or non-GUI context, empty text, numbers and standalone symbols never route to a model", async () => {
  for (const context of [undefined, null, {}, { source: "dictation" }, { source: "dictation", application: " " }, { source: "typed-text", application: "notepad" }]) {
    assert.deepEqual(resolveRoute("проверь смс", context), { kind: "passthrough" });
  }
  for (const text of ["", "   ", ",", "? .", "...", "42", "0,5", "🚂", "👩‍💻", "🐈‍⬛", "+ — −"]) {
    assert.deepEqual(resolveRoute(text, appContext), { kind: "passthrough" }, JSON.stringify(text));
  }
  let calls = 0;
  const result = await handle({ text: "Ну-ка, переведи проверь", context: { source: "dictation" } }, { generate: async () => { calls++; return { text: "wrong" }; } });
  assert.equal(result.text, "Ну-ка, переведи проверь");
  assert.equal(calls, 0);
});

test("short inline cleanup removes trailing punctuation and preserves proper-name casing", async () => {
  const cases = [
    ["проверь", "проверь.", "проверь"],
    ["проверь", "проверь! ", "проверь"],
    ["да", "да.", "да"],
    ["нет", "нет…", "нет"],
    ["ошибка", "ошибка,", "ошибка"],
    ["Москва.", "Москва.", "Москва"],
    ["Андрей.", "Андрей.", "Андрей"],
    ["kafka", "Kafka.", "Kafka"],
    ["смс", "SMS.", "SMS"],
    ["github", "GitHub.", "GitHub"],
    ["Да?", "да.", "да?"],
    ["Да?!", "да?!", "да?!"],
    ["git show HEAD:", "git show HEAD:", "git show HEAD:"],
    ["./run.sh;", "./run.sh", "./run.sh;"],
    ["./run.sh;", "./run.sh;;", "./run.sh;"],
  ];
  for (const [input, reply, expected] of cases) {
    const seen = [];
    const transport = { generate: async route => { seen.push(route); return { text: reply }; } };
    assert.equal((await handle({ text: input, context: appContext }, transport)).text, expected, input);
    assert.equal(seen.length, 1, input);
    assert.match(seen[0].prompt, /одно слово или короткий фрагмент из 2–3 слов/u, input);
  }
  assert.equal(normalizeCleanupText("проверь", "проверь."), "проверь");
  assert.equal(normalizeCleanupText("проверь", "   "), "");
  // Model-added punctuation on a plain one-word fragment is stripped, while
  // explicit source `?`/`!` and literal command punctuation are preserved.
  assert.equal(normalizeCleanupText("проверь", "проверь?"), "проверь");
  assert.equal(normalizeCleanupText("Да?", "да"), "да?");
  assert.equal(normalizeCleanupText("Да?", "да."), "да?");
  assert.equal(normalizeCleanupText("Да?", "да!"), "да?");
  assert.equal(normalizeCleanupText("Да?", "да?"), "да?");
  assert.equal(normalizeCleanupText("git show HEAD:", "git show HEAD"), "git show HEAD:");
  assert.equal(normalizeCleanupText("git show HEAD:", "git show HEAD."), "git show HEAD:");
  assert.equal(normalizeCleanupText("git show HEAD:", "git show HEAD?"), "git show HEAD:");
  assert.equal(normalizeCleanupText("Да?!", "да?!"), "да?!");
  assert.equal(normalizeCleanupText("Да?!", "да!"), "да?!");
  assert.equal(normalizeCleanupText("./run.sh;", "./run.sh"), "./run.sh;");
  assert.equal(normalizeCleanupText("./run.sh;", "./run.sh;"), "./run.sh;");
  assert.equal(normalizeCleanupText("./run.sh;", "./run.sh;;"), "./run.sh;");
  assert.equal(normalizeCleanupText("./run.sh;", "./run.sh.;"), "./run.sh;");
  assert.equal(normalizeCleanupText("./release.;", "./release.;"), "./release.;");
  assert.equal(normalizeCleanupText("./release.;", "./release"), "./release.;");
  assert.equal(normalizeCleanupText("git show HEAD:", "git show HEAD:"), "git show HEAD:");
  // Hex's local ASR may already add capitalization and a period even for a
  // short fragment, so source punctuation must not disable normalization.
  assert.equal(normalizeCleanupText("Я диктую.", "я диктую."), "я диктую");
  assert.equal(normalizeCleanupText("С большой буквы.", "с большой буквы."), "с большой буквы");
  assert.equal(normalizeCleanupText("Это тесты.", "это тесты"), "это тесты");
  assert.equal(normalizeCleanupText("Я согласен.", "я согласен."), "я согласен");
  assert.equal(normalizeCleanupText("Москва.", "Москва."), "Москва");
  assert.equal(normalizeCleanupText("Андрей.", "Андрей."), "Андрей");
  // 2–3 word dictation behaves like an inline correction unless the model
  // returned an explicit question/exclamation.
  assert.equal(normalizeCleanupText("проверь смс", "проверь SMS."), "проверь SMS");
  assert.equal(normalizeCleanupText("Проверь смс.", "проверь SMS."), "проверь SMS");
  assert.equal(normalizeCleanupText("вот такая штука", "вот такая штука"), "вот такая штука");
  assert.equal(normalizeCleanupText("по идее да", "по идее да."), "по идее да");
  assert.equal(normalizeCleanupText("всё готово", "всё готово."), "всё готово");
  assert.equal(normalizeCleanupText("как дела", "Как дела?"), "Как дела?");
  assert.equal(normalizeCleanupText("вот это да", "Вот это да!"), "Вот это да!");
  assert.equal(normalizeCleanupText("это не баг а фича", "Это не баг, а фича."), "Это не баг, а фича.");
  // Clipboard cleanup is not an inline correction: it keeps normal formatting
  // and receives a normal-formatting prompt, not the short-fragment rule.
  let clipboardRoute;
  const clipboard = await handle(
    { text: "Ну-ка, почисти буфер", context: appContext },
    { generate: async route => { clipboardRoute = route; return { text: "Проверь текст." }; } },
    { readClipboard: async () => "проверь текст." },
  );
  assert.equal(clipboard.text, "Проверь текст.");
  assert.match(clipboardRoute.prompt, /буфера обмена/u);
  assert.match(clipboardRoute.prompt, /как обычную диктовку/u);
  assert.doesNotMatch(clipboardRoute.prompt, /коротк/u);
  assert.ok(clipboardRoute.prompt.endsWith('\n"проверь текст."'));
});

test("one transport call per routed phrase, requested result, and local failure fallback", async () => {
  const requests = [];
  const fake = (reply) => ({ generate: async route => { requests.push(route); return typeof reply === "function" ? reply(route) : reply; } });

  assert.deepEqual(await handle({ text: "  ну вот проверь смс и джейсон  ", context: appContext }, fake({ text: "  Готово. \n" })), { text: "Готово." });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].action, "cleanup");
  assert.equal(await handle({ text: "Ну-ка, смайл старый поезд", context: appContext }, fake({ text: "🚂" })).then(x => x.text), "🚂");

  for (const action of ["cleanup", "translate", "emoji"]) {
    const original = action === "cleanup" ? "проверь смс" : `Ну-ка, ${action === "translate" ? "переведи" : "смайл"} проверь`;
    for (const reply of [{ text: "" }, { text: "   " }, {}, { text: 42 }, null]) {
      const calls = requests.length;
      const result = await handle({ text: original, context: appContext }, fake(reply));
      assert.equal(result.text, action === "cleanup" ? original : COMMAND_INVALID_REPLY);
      assert.equal(requests.length - calls, 1);
    }
    const error = await handle({ text: original, context: appContext }, fake(() => { throw new Error("provider failure"); }));
    assert.equal(error.text, action === "cleanup" ? original : COMMAND_FAILED);
    assert.equal((await handle({ text: original, context: appContext }, fake({ unavailable: true }))).text, original);
  }

  for (const bad of ["🚂.", "два 🚂🚂", "🚂 🚂", "train", "?", "©2026", "1", "🚂\u0301", "🚂\u200B", "🚂\n", "🚂🏽", "🏽", "🇷", "🚂\u200D🚂", "😀\u200D😀", "👩‍🚂"]) assert.equal(isEmojiSequence(bad), false, JSON.stringify(bad));
  for (const good of ["🚂", "❤️", "👍🏽", "👩‍💻", "🇷🇺", "1️⃣", "🐈‍⬛", "🚂🚂", "🙏🤝💖", "👩‍💻🇷🇺"]) assert.equal(isEmojiSequence(good), true, good);
  for (const result of ["🚂.", "два", ""]) assert.equal((await handle({ text: "Ну-ка, смайл поезд", context: appContext }, fake({ text: result }))).text, COMMAND_INVALID_REPLY);
  assert.equal((await handle({ text: "Ну-ка, смайл поезд", context: appContext }, fake({ text: "🚂🚂" }))).text, "🚂🚂");

  const story = await handle({ text: "Ну-ка, смайл история Спасибо вам. Жму руку. Люблю.", context: appContext }, fake({ text: "🙏🤝💖" }));
  assert.equal(story.text, "🙏🤝💖");
  for (const good of ["🙏🤝💖", "🚂", "🐈‍⬛", "👩‍💻🇷🇺"]) assert.equal(isEmojiSequence(good), true, good);
  for (const bad of ["", "🙏 🤝", "🙏, 🤝", "train 🙏", "👩‍🚂", "😀\u200D😀", "🙏🤝💖🚂🙏🤝💖🚂🙏"]) assert.equal(isEmojiSequence(bad), false, JSON.stringify(bad));
  for (const bad of ["🙏 🤝", "🙏\u200B", "trained", "👩‍🚂", "🙏🤝💖🚂🙏🤝💖🚂🙏"]) {
    assert.equal((await handle({ text: "Ну-ка, смайл история тест", context: appContext }, fake({ text: bad }))).text, COMMAND_INVALID_REPLY, JSON.stringify(bad));
  }
});

test("joined emoji stay local and both emoji commands trim surrounding whitespace consistently", async () => {
  for (const emoji of ["👩‍💻", "🐈‍⬛", "❤️", "1️⃣", "👩‍💻."]) {
    assert.deepEqual(resolveRoute(emoji, appContext), { kind: "passthrough" }, emoji);
    let calls = 0;
    const output = await handle({ text: emoji, context: appContext }, { generate: async () => { calls++; return { text: "wrong" }; } });
    assert.equal(output.text, emoji, emoji);
    assert.equal(calls, 0, emoji);
  }
  for (const [text, reply, expected] of [
    ["Ну-ка, смайл поезд", " 🚂\n", "🚂"],
    ["Ну-ка, смайл поезд", "🚂🚂\n", "🚂🚂"],
    ["Ну-ка, смайл история поезд", " 🚂\n", "🚂"],
    ["Ну-ка, смайл история поезд", "🙏🤝💖 \n", "🙏🤝💖"],
  ]) {
    const output = await handle({ text, context: appContext }, { generate: async () => ({ text: reply }) });
    assert.equal(output.text, expected, `${text} ${JSON.stringify(reply)}`);
  }
  for (const text of ["Ну-ка, смайл поезд", "Ну-ка, смайл история поезд"]) {
    let calls = 0;
    const output = await handle(
      { text, context: appContext },
      { generate: async () => { calls++; return { text: "🙏 🤝" }; } },
    );
    assert.equal(output.text, COMMAND_INVALID_REPLY, text);
    assert.equal(calls, 1, text);
  }
});

test("rephrase, summary, format, unicode and action items call the model once and validate unicode output", async () => {
  const cases = [
    ["Ну-ка, перефразируй эта штука не работает", "rephrase", "Эта штука не работает."],
    ["Ну-ка, кратко длинная портянка", "summary", "• Главное."],
    ["Ну-ка, отформатируй план релиза", "format", "1. План\n2. Релиз"],
    ["Ну-ка, Unicode умножение как в Европе", "unicode", "×"],
    ["Ну-ка, юникод стрелка вправо", "unicode", "→"],
    ["Ну-ка, что от меня хотят? сделай отчёт к пятнице", "action_items", "• Сделать отчёт к пятнице."],
  ];
  for (const [text, action, reply] of cases) {
    const seen = [];
    const transport = { generate: async route => { seen.push(route); return { text: `  ${reply}  ` }; } };
    assert.equal((await handle({ text, context: appContext }, transport)).text, reply, text);
    assert.equal(seen.length, 1, text);
    assert.equal(seen[0].action, action, text);
    assert.ok(seen[0].prompt.startsWith(`${ACTIONS[action].system}\n`), text);
  }

  for (const bad of ["×.", "× ×", "dw", "a", "1", "×\n", " ×", "", "аб", "\u200B", "\u200D", "\uFE0F", "\u0301", "\u00AD", "\u2060", "\u200B\u200B", "a\u200B", "\u3164", "\u115F", "\u1160", "\uFEFF"]) {
    assert.equal(isSingleSymbol(bad), false, JSON.stringify(bad));
  }
  for (const bad of ["×.", "× ×", "dw", "a", "1", "", "аб", "\u200B", " \u200B ", "\u0301", "\u00AD", "\u3164", " \u3164 "]) {
    const result = await handle({ text: "Ну-ка, Unicode знак умножения", context: appContext }, { generate: async () => ({ text: bad }) });
    assert.equal(result.text, COMMAND_INVALID_REPLY, JSON.stringify(bad));
  }
  assert.equal((await handle({ text: "Ну-ка, Unicode знак умножения", context: appContext }, { generate: async () => ({ text: "  ×\n" }) })).text, "×");
  for (const good of ["×", "→", "♥", "❤️", "©", "№", "π", "€", "∞", "👍🏽"]) assert.equal(isSingleSymbol(good), true, good);

  // Inline commands keep the complete transcript when OpenCode is unavailable.
  for (const text of ["Ну-ка, перефразируй проверь", "Ну-ка, кратко проверь", "Ну-ка, отформатируй проверь", "Ну-ка, Unicode стрелка", "Ну-ка, что от меня хотят? проверь"]) {
    assert.equal((await handle({ text, context: appContext }, { generate: async () => ({ unavailable: true }) })).text, text, text);
  }
});

test("action-items prompts carry deterministic local date, weekday, time and timezone", async () => {
  const now = Date.parse("2026-12-20T09:30:00Z");
  const expected = { date: "2026-12-20", weekday: "воскресенье", time: "09:30", timeZone: "UTC" };
  let prompt = "";
  const fake = { generate: async route => { prompt = route.prompt; return { text: "• Сделать отчёт к пятнице." }; } };
  const result = await handle({ text: "Ну-ка, что от меня хотят? сделать отчёт к пятнице", context: appContext }, fake, { now, timeZone: "UTC" });
  assert.equal(result.text, "• Сделать отчёт к пятнице.");
  const payload = JSON.parse(prompt.slice(ACTIONS.action_items.system.length + 1));
  assert.deepEqual(payload, { text: "сделать отчёт к пятнице", currentTime: expected });
  assert.match(ACTIONS.action_items.system, /currentTime/);
  assert.match(ACTIONS.answer.system, /currentTime/);
});

test("long accepted inputs reach action-items, answer and joke prompts without silent truncation", async () => {
  const long = `${"а".repeat(4100)} СРОК_К_ПЯТНИЦЕ`;
  let seen;
  const tasks = { generate: async route => { seen = route; return { text: "• Сделать отчёт к пятнице." }; } };
  assert.equal((await handle({ text: `Ну-ка, что от меня хотят? ${long}`, context: appContext }, tasks)).text, "• Сделать отчёт к пятнице.");
  assert.equal(JSON.parse(seen.prompt.slice(ACTIONS.action_items.system.length + 1)).text, long);

  assert.equal((await handle({ text: "Ну-ка, что от меня хотят? буфер", context: appContext }, tasks, { readClipboard: async () => long })).text, "• Сделать отчёт к пятнице.");
  assert.equal(JSON.parse(seen.prompt.slice(ACTIONS.action_items.system.length + 1)).text, long);

  let answerRoute;
  const answers = {
    search: async () => ({ results: [] }),
    generate: async route => { answerRoute = route; return { text: "Ответ." }; },
  };
  await handle({ text: `Ну-ка, отвечай ${long}`, context: appContext }, answers);
  assert.equal(JSON.parse(answerRoute.prompt.slice(ACTIONS.answer.system.length + 1)).question, long);

  let jokeRoute;
  const jokes = {
    search: async () => ({ results: [] }),
    generate: async route => {
      jokeRoute = route;
      return { text: JSON.stringify({ kind: "thought", text: "Мысль. — Автор" }) };
    },
  };
  await handle({ text: `Ну-ка, анекдот ${long}`, context: appContext }, jokes);
  assert.equal(JSON.parse(jokeRoute.prompt.slice(ACTIONS.joke.system.length + 1)).situation, long);
});

test("overlong input is kept locally and never calls the model", async () => {
  let calls = 0;
  const fake = { generate: async () => { calls++; return { text: "unexpected" }; } };
  const big = "а".repeat(MAX_INPUT_CHARS + 1);
  assert.equal((await handle({ text: big, context: appContext }, fake)).text, big);
  const command = `Ну-ка, переведи ${big}`;
  assert.equal((await handle({ text: command, context: appContext }, fake)).text, command);
  assert.equal(calls, 0);
});

test("non-GUI contexts, commands and symbols make zero calls at the transport boundary", async () => {
  let calls = 0;
  const spy = { generate: async () => { calls++; return { text: "must not happen" }; } };
  const cases = [
    { text: "проверь смс", context: { source: "dictation" } },
    { text: "проверь смс", context: { source: "typed-text", application: "notepad" } },
    { text: "проверь смс", context: { source: "dictation", application: "  " } },
    { text: "Ну-ка, переведи проверь", context: { source: "dictation" } },
    { text: "Ну-ка, неизвестное проверь", context: appContext },
    { text: "Ну-ка, смайл", context: appContext },
    { text: "42", context: appContext },
    { text: "🚂", context: appContext },
    { text: "", context: appContext },
  ];
  for (const request of cases) assert.equal((await handle(request, spy)).text, request.text);
  assert.equal(calls, 0);
});

test("a spawned helper with no service registration returns the exact original and sends no generation", async () => {
  const isolated = await mkdtemp(join(tmpdir(), "nuka-offline-"));
  try {
    for (const text of [
      "проверь смс",
      "Ну-ка, переведи проверь смс",
      "Ну-ка, смайл старый поезд",
      "Ну-ка, анекдот опоздал на работу",
      "Ну-ка, отвечай что такое DNS",
      "Ну-ка, перефразируй эта штука не работает",
      "Ну-ка, кратко проверь",
      "Ну-ка, отформатируй проверь",
      "Ну-ка, Unicode стрелка",
      "Ну-ка, что от меня хотят? проверь",
    ]) {
      const result = spawnSync(node, [helper], {
        input: JSON.stringify({ text, context: appContext }),
        encoding: "utf8",
        timeout: 6000,
        env: { ...process.env, XDG_STATE_HOME: isolated },
        windowsHide: true,
      });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(JSON.parse(result.stdout).text, text);
    }
    const bad = spawnSync(node, [helper], { input: "{broken", encoding: "utf8", timeout: 6000, windowsHide: true });
    assert.notEqual(bad.status, 0);
    assert.equal(bad.stdout, "");
    const oversized = spawnSync(node, [helper], {
      input: JSON.stringify({ text: "а".repeat(70000), context: appContext }),
      encoding: "utf8",
      timeout: 6000,
      env: { ...process.env, XDG_STATE_HOME: isolated },
      windowsHide: true,
    });
    assert.notEqual(oversized.status, 0);
    assert.equal(oversized.stdout, "");
  } finally {
    await rm(isolated, { recursive: true, force: true });
  }
});

test("spawned helper accepts launcher-sized CJK save request and returns the size error", async () => {
  const input = JSON.stringify({ text: `Ну-ка, сохрани ${"中".repeat(21900)}`, context: appContext });
  assert.ok(Buffer.byteLength(input) > 65536);
  const result = spawnSync(node, [helper], { input, encoding: "utf8", timeout: 6000, windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { text: "Текст для сохранения больше 20000 символов." });
});

async function mockService(handler) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", chunk => { raw += chunk; });
    req.on("end", async () => {
      const entry = { method: req.method, url: req.url, headers: req.headers, body: raw ? JSON.parse(raw) : null };
      requests.push(entry);
      try { await handler(entry, res); } catch { if (!res.headersSent) res.writeHead(500); res.end(); }
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return { url: `http://127.0.0.1:${port}`, requests, close: () => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); } };
}

const jsonReply = (status, payload) => (_entry, res) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(payload));
};

test("the installed SDK sends exactly one POST with the fixed model and prompt to loopback", async () => {
  const server = await mockService(jsonReply(200, { data: { text: "🚂" } }));
  try {
    const transport = createTransport({ discover: async () => ({ url: server.url, auth: { username: "test-user", password: "test-password" } }) });
    const output = await handle({ text: "Ну-ка, смайл старый поезд", context: appContext }, transport);
    assert.equal(output.text, "🚂");
    assert.equal(server.requests.length, 1);
    assert.equal(server.requests[0].method, "POST");
    assert.equal(server.requests[0].url, "/api/experimental/generate/text");
    assert.deepEqual(server.requests[0].body, {
      model: { providerID: "deepseek", id: "deepseek-flash", variant: "low" },
      prompt: model("смайл", "старый поезд").prompt,
    });
    assert.equal(server.requests[0].headers.authorization, `Basic ${Buffer.from("test-user:test-password").toString("base64")}`);
  } finally { await server.close(); }
  assert.equal(MODEL_TIMEOUT_MS, 27000);
  assert.equal(SEARCH_TIMEOUT_MS, 6000);
  assert.equal(GENERATION_RESERVE_MS, 10000);
});

test("the whole deadline covers a stalled discovery before any generation", async () => {
  let calls = 0;
  const fresh = () => createTransport({ timeoutMs: 90, discover: () => { calls++; return new Promise(resolve => setTimeout(() => resolve(undefined), 450)); } });
  const started = Date.now();
  assert.equal((await handle({ text: "проверь смс", context: appContext }, fresh())).text, "проверь смс");
  assert.equal((await handle({ text: "Ну-ка, переведи проверь смс", context: appContext }, fresh())).text, COMMAND_TIMEOUT);
  assert.equal((await handle({ text: "Ну-ка, смайл поезд", context: appContext }, fresh())).text, COMMAND_TIMEOUT);
  assert.equal(calls, 3);
  const elapsed = Date.now() - started;
  assert.ok(elapsed >= 240 && elapsed < 500, `elapsed ${elapsed}`);
});

test("a model HTTP failure makes one attempt; cleanup keeps original and commands report failure", async () => {
  const server = await mockService(jsonReply(500, { error: "test only" }));
  try {
    const transport = createTransport({ discover: async () => ({ url: server.url }) });
    assert.equal((await handle({ text: "проверь смс", context: appContext }, transport)).text, "проверь смс");
    assert.equal((await handle({ text: "Ну-ка, почисти проверь смс", context: appContext }, transport)).text, "Ну-ка, почисти проверь смс");
    assert.equal((await handle({ text: "Ну-ка, переведи проверь смс", context: appContext }, transport)).text, COMMAND_MODEL_FAILED);
    assert.equal((await handle({ text: "Ну-ка, смайл поезд", context: appContext }, transport)).text, COMMAND_MODEL_FAILED);
    assert.equal(server.requests.length, 4);
  } finally { await server.close(); }
});

test("discovery missing, throwing, or non-loopback makes zero HTTP requests", async () => {
  let httpRequests = 0;
  const requestImpl = async () => { httpRequests++; throw new Error("must not send"); };
  for (const discover of [async () => undefined, async () => { throw new Error("bad registration"); }, async () => ({ url: "http://192.0.2.1:3000" }), async () => ({ url: "https://127.0.0.1:3000" }), async () => ({ url: "http://localhost.evil.test:3000" })]) {
    const transport = createTransport({ discover, requestImpl });
    for (const text of ["проверь смс", "Ну-ка, переведи проверь смс", "Ну-ка, почисти проверь смс", "Ну-ка, смайл поезд"]) {
      assert.equal((await handle({ text, context: appContext }, transport)).text, text);
    }
  }
  assert.equal(httpRequests, 0);
});

test("connection refused after valid discovery preserves the original for every route", async () => {
  const server = await mockService(jsonReply(200, { data: { text: "unused" } }));
  const deadUrl = server.url;
  await server.close();
  const transport = createTransport({ discover: async () => ({ url: deadUrl }) });
  for (const text of ["проверь смс", "Ну-ка, переведи проверь смс", "Ну-ка, почисти проверь смс", "Ну-ка, смайл поезд"]) {
    assert.equal((await handle({ text, context: appContext }, transport)).text, text);
  }
});

test("a timeout makes one attempt and does not paste original as a successful translation", async () => {
  const server = await mockService((_entry, res) => { setTimeout(() => jsonReply(200, { data: { text: "too late" } })(_entry, res), 600); });
  try {
    const fresh = () => createTransport({ discover: async () => ({ url: server.url }), timeoutMs: 90 });
    const started = Date.now();
    assert.equal((await handle({ text: "проверь смс", context: appContext }, fresh())).text, "проверь смс");
    assert.equal((await handle({ text: "Ну-ка, переведи проверь смс", context: appContext }, fresh())).text, COMMAND_TIMEOUT);
    assert.ok(Date.now() - started < 550);
    assert.equal(server.requests.length, 2);
  } finally { await server.close(); }
});

const webSearchReply = (results) => jsonReply(200, {
  location: { directory: "C:/opt/node/MagicOpenCode/nuka" },
  data: { providerID: "exa", results },
});

test("transport search posts one websearch request and reuses discovery for joke selection", async () => {
  const sources = [
    { url: "https://www.anekdot.ru/id/1409236/", title: "Анекдот про сон", content: "Проснулся, проспал, побежал.", time: {} },
    { url: "https://pikabu.ru/story/1", title: "Не анекдот", content: "Пост с Пикабу.", time: {} },
    { url: "https://anekdotovmir.ru/opozdanie", title: "Анекдоты про опоздание", content: "Начальник кричит на подчинённого.", time: {} },
  ];
  const searchQueries = [];
  const generateBodies = [];
  const server = await mockService((entry, res) => {
    if (entry.method === "POST" && entry.url === "/api/websearch") {
      searchQueries.push(entry.body);
      return webSearchReply(sources)(entry, res);
    }
    if (entry.method === "POST" && entry.url === "/api/experimental/generate/text") {
      generateBodies.push(entry.body);
      return jsonReply(200, { data: { text: JSON.stringify({ kind: "joke", text: "Проснулся, проспал, побежал." }) } })(entry, res);
    }
    return jsonReply(404, { error: "unexpected request" })(entry, res);
  });
  try {
    let discoveries = 0;
    const transport = createTransport({ discover: async () => { discoveries++; return { url: server.url }; } });
    const output = await handle({ text: "Ну-ка, анекдот опоздал на работу", context: appContext }, transport);
    assert.equal(output.text, "Проснулся, проспал, побежал.");
    assert.equal(discoveries, 1);
    assert.equal(searchQueries.length, 2);
    // The two searches run in parallel, so their arrival order at the mock server is not deterministic.
    const queries = searchQueries.map(body => body.query);
    assert.equal(queries.length, 2);
    assert.ok(queries.includes("site:anekdot.ru анекдот опоздал на работу"), JSON.stringify(queries));
    assert.ok(queries.includes("анекдот опоздал на работу"), JSON.stringify(queries));
    assert.equal(generateBodies.length, 1);
    assert.deepEqual(generateBodies[0].model, { providerID: "openai", id: "gpt-6.2-sol", variant: "high" });
    const payload = JSON.parse(generateBodies[0].prompt.slice(ACTIONS.joke.system.length + 1));
    assert.equal(payload.situation, "опоздал на работу");
    assert.deepEqual(payload.candidates.map(candidate => candidate.title), ["Анекдот про сон", "Анекдоты про опоздание"]);
  } finally {
    await server.close();
  }
});

test("transport search returns unavailable without discovery and does not rediscover", async () => {
  let discoveries = 0;
  const transport = createTransport({ discover: async () => { discoveries++; return undefined; } });
  assert.deepEqual(await transport.search("анекдот"), { unavailable: true });
  assert.deepEqual(await transport.generate({ prompt: "p", model: { providerID: "x", id: "y" } }), { unavailable: true });
  assert.equal(discoveries, 1);
});

test("transport search respects the shared deadline and makes one attempt", async () => {
  const server = await mockService((entry, res) => {
    setTimeout(() => webSearchReply([])(entry, res), 600);
  });
  try {
    const transport = createTransport({ discover: async () => ({ url: server.url }), timeoutMs: 90, generationReserveMs: 0 });
    const started = Date.now();
    await assert.rejects(transport.search("анекдот про кота"));
    assert.ok(Date.now() - started < 500);
    assert.equal(server.requests.length, 1);
    assert.equal(server.requests[0].url, "/api/websearch");
  } finally {
    await server.close();
  }
});

test("call budgets round fractional reserves down to an integer accepted by AbortSignal.timeout", async () => {
  assert.equal(computeCallBudget(9999, { capMs: SEARCH_TIMEOUT_MS, reserveMs: GENERATION_RESERVE_MS }), 4999);
  assert.equal(computeCallBudget(27000, { capMs: SEARCH_TIMEOUT_MS, reserveMs: GENERATION_RESERVE_MS }), 6000);
  assert.equal(computeCallBudget(90, { capMs: 6000, reserveMs: 0 }), 90);
  assert.equal(computeCallBudget(90, { capMs: 6000, reserveMs: 10000 }), 45);
  assert.equal(computeCallBudget(-5, { capMs: 6000 }), 0);
  for (const left of [1, 2, 3, 9999, 10001, 27001]) {
    const budget = computeCallBudget(left, { capMs: SEARCH_TIMEOUT_MS, reserveMs: GENERATION_RESERVE_MS });
    assert.ok(Number.isInteger(budget) && budget >= 0, `${left} -> ${budget}`);
  }
  const server = await mockService(webSearchReply([]));
  try {
    const transport = createTransport({
      discover: async () => ({ url: server.url }),
      timeoutMs: 9999,
      searchTimeoutMs: SEARCH_TIMEOUT_MS,
      generationReserveMs: GENERATION_RESERVE_MS,
    });
    assert.deepEqual(await transport.search("анекдот"), { results: [] });
    assert.equal(server.requests.length, 1);
  } finally {
    await server.close();
  }
});

test("one stalled joke search is capped so the other candidate still reaches generation", async () => {
  const searched = [];
  const generated = [];
  const server = await mockService((entry, res) => {
    if (entry.method === "POST" && entry.url === "/api/websearch") {
      searched.push(entry.body.query);
      if (entry.body.query.startsWith("site:anekdot.ru")) return; // deliberately never answers
      return webSearchReply([
        { url: "https://anekdotovmir.ru/a", title: "Анекдот", content: "Проснулся, проспал, побежал.", time: {} },
      ])(entry, res);
    }
    if (entry.method === "POST" && entry.url === "/api/experimental/generate/text") {
      generated.push(entry.body);
      return jsonReply(200, { data: { text: JSON.stringify({ kind: "joke", text: "Проснулся, проспал, побежал." }) } })(entry, res);
    }
    return jsonReply(404, { error: "unexpected request" })(entry, res);
  });
  try {
    const transport = createTransport({
      discover: async () => ({ url: server.url }),
      timeoutMs: 5000,
      searchTimeoutMs: 120,
      generationReserveMs: 0,
    });
    const started = Date.now();
    const output = await handle({ text: "Ну-ка, анекдот опоздал на работу", context: appContext }, transport);
    assert.equal(output.text, "Проснулся, проспал, побежал.");
    assert.ok(Date.now() - started < 1500, `elapsed ${Date.now() - started}`);
    assert.equal(searched.length, 2);
    assert.equal(generated.length, 1);
    const payload = JSON.parse(generated[0].prompt.slice(ACTIONS.joke.system.length + 1));
    assert.deepEqual(payload.candidates.map(candidate => candidate.title), ["Анекдот"]);
  } finally {
    await server.close();
  }
});

test("when both joke searches stall, the shared budget still generates the wise-thought fallback", async () => {
  const generated = [];
  const server = await mockService((entry, res) => {
    if (entry.method === "POST" && entry.url === "/api/websearch") return; // both stall
    if (entry.method === "POST" && entry.url === "/api/experimental/generate/text") {
      generated.push(entry.body);
      return jsonReply(200, { data: { text: JSON.stringify({ kind: "thought", text: "Мысль. — Автор" }) } })(entry, res);
    }
    return jsonReply(404, { error: "unexpected request" })(entry, res);
  });
  try {
    const transport = createTransport({
      discover: async () => ({ url: server.url }),
      timeoutMs: 5000,
      searchTimeoutMs: 120,
      generationReserveMs: 0,
    });
    const started = Date.now();
    const output = await handle({ text: "Ну-ка, анекдот небывалая ситуация", context: appContext }, transport);
    assert.equal(output.text, "Мысль. — Автор");
    assert.ok(Date.now() - started < 1500, `elapsed ${Date.now() - started}`);
    assert.equal(server.requests.filter(entry => entry.url === "/api/websearch").length, 2);
    assert.equal(generated.length, 1);
    const payload = JSON.parse(generated[0].prompt.slice(ACTIONS.joke.system.length + 1));
    assert.deepEqual(payload.candidates, []);
  } finally {
    await server.close();
  }
});

const QUOTA_BODY = Object.freeze({
  _tag: "ProviderRequestError",
  providerID: "openai",
  reason: "invalid_request",
  message: "subscription_sharing_usage_limit_exceeded",
  status: 200,
});
const quotaReply = (entry, res) => jsonReply(502, QUOTA_BODY)(entry, res);

async function withRegistration(info, run) {
  const temp = await mkdtemp(join(tmpdir(), "nuka-discover-"));
  try {
    await mkdir(join(temp, "opencode"), { recursive: true });
    const file = join(temp, "opencode", "service.json");
    await writeFile(file, JSON.stringify(info), "utf8");
    return await run(file);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

test("model profiles carry the approved primary/fallback mapping including none to luna none", () => {
  assert.deepEqual(MODELS.strong.primary, { providerID: "openai", id: "gpt-6.2-sol", variant: "high" });
  assert.deepEqual(MODELS.strong.fallback, { providerID: "openapi-gpt", id: "gpt-6.2-sol", variant: "high" });
  assert.deepEqual(MODELS.fast.primary, { providerID: "deepseek", id: "deepseek-flash", variant: "low" });
  assert.deepEqual(MODELS.fast.fallback, { providerID: "openapi-gpt", id: "gpt-6-luna", variant: "medium" });
  assert.deepEqual(MODELS.none.primary, { providerID: "deepseek", id: "deepseek-flash", variant: "none" });
  assert.deepEqual(MODELS.none.fallback, { providerID: "openapi-gpt", id: "gpt-6-luna", variant: "none" });
  assert.deepEqual(ACTIONS.cleanup.fallbackModel, MODELS.none.fallback);
  assert.deepEqual(ACTIONS.cleanup.model, MODELS.none.primary);
  assert.deepEqual(ACTIONS.translate.fallbackModel, MODELS.strong.fallback);
  assert.deepEqual(ACTIONS.emoji.fallbackModel, MODELS.fast.fallback);
  assert.deepEqual(ACTIONS.emoji_story.fallbackModel, MODELS.fast.fallback);
  assert.deepEqual(ACTIONS.format.fallbackModel, MODELS.fast.fallback);
  assert.deepEqual(ACTIONS.task.fallbackModel, MODELS.none.fallback);
  assert.deepEqual(ACTIONS.unicode.fallbackModel, MODELS.none.fallback);
  assert.deepEqual(resolveRoute("проверь смс", appContext).fallbackModel, MODELS.none.fallback);
  assert.deepEqual(resolveRoute("Ну-ка, переведи проверь смс", appContext).fallbackModel, MODELS.strong.fallback);
  assert.deepEqual(resolveRoute("Ну-ка, смайл поезд", appContext).fallbackModel, MODELS.fast.fallback);
  assert.deepEqual(model("смайл история", "тест").fallbackModel, MODELS.fast.fallback);
});

test("model config validation fails fast on missing profiles or malformed references", () => {
  const valid = {
    profiles: {
      strong: { primary: { providerID: "a", id: "b", variant: "high" }, fallback: { providerID: "c", id: "d", variant: "high" } },
      fast: { primary: { providerID: "a", id: "b", variant: "low" } },
      none: { primary: { providerID: "a", id: "b", variant: "none" }, fallback: null },
    },
  };
  const parsed = parseModelProfiles(valid);
  assert.deepEqual(parsed.fast.primary, { providerID: "a", id: "b", variant: "low" });
  assert.equal(parsed.fast.fallback, undefined);
  assert.equal(parsed.none.fallback, undefined);
  assert.throws(() => parseModelProfiles({ profiles: { strong: valid.profiles.strong, fast: valid.profiles.fast } }), /missing required profile none/);
  assert.throws(() => parseModelProfiles({ profiles: { ...valid.profiles, extra: valid.profiles.fast } }), /unknown profile extra/);
  assert.throws(() => parseModelProfiles({ profiles: { ...valid.profiles, strong: { primary: { providerID: "", id: "x" } } } }), /providerID and id/);
  assert.throws(() => parseModelProfiles({ profiles: { ...valid.profiles, fast: { primary: { providerID: "a", id: "b", variant: "" } } } }), /variant/);
  assert.throws(() => parseModelProfiles(null), /profiles object/);
});

test("strong quota error falls back once to openapi-gpt sol with the exact same prompt", async () => {
  const server = await mockService((entry, res) => {
    if (entry.url !== "/api/experimental/generate/text") return jsonReply(404, { error: "unexpected" })(entry, res);
    if (entry.body.model.providerID === "openai") return quotaReply(entry, res);
    return jsonReply(200, { data: { text: "FALLBACK-OK" } })(entry, res);
  });
  try {
    const transport = createTransport({ discover: async () => ({ url: server.url }) });
    const output = await handle({ text: "Ну-ка, переведи проверь смс", context: appContext }, transport);
    assert.equal(output.text, "FALLBACK-OK");
    assert.equal(server.requests.length, 2);
    assert.deepEqual(server.requests[0].body.model, { providerID: "openai", id: "gpt-6.2-sol", variant: "high" });
    assert.deepEqual(server.requests[1].body.model, { providerID: "openapi-gpt", id: "gpt-6.2-sol", variant: "high" });
    assert.equal(server.requests[0].body.prompt, server.requests[1].body.prompt);
  } finally { await server.close(); }
});

test("fast emoji command falls back to openapi-gpt luna medium after a deepseek provider error", async () => {
  const server = await mockService((entry, res) => {
    if (entry.url !== "/api/experimental/generate/text") return jsonReply(404, { error: "unexpected" })(entry, res);
    if (entry.body.model.providerID === "deepseek") {
      return jsonReply(502, { _tag: "ProviderRequestError", providerID: "deepseek", reason: "rate_limit", message: "rate limited" })(entry, res);
    }
    return jsonReply(200, { data: { text: "🚂" } })(entry, res);
  });
  try {
    const transport = createTransport({ discover: async () => ({ url: server.url }) });
    const output = await handle({ text: "Ну-ка, смайл старый поезд", context: appContext }, transport);
    assert.equal(output.text, "🚂");
    assert.equal(server.requests.length, 2);
    assert.deepEqual(server.requests[0].body.model, { providerID: "deepseek", id: "deepseek-flash", variant: "low" });
    assert.deepEqual(server.requests[1].body.model, { providerID: "openapi-gpt", id: "gpt-6-luna", variant: "medium" });
  } finally { await server.close(); }
});

test("none/cleanup falls back once to openapi-gpt luna none with the exact same prompt", async () => {
  const server = await mockService((entry, res) => {
    if (entry.body.model.providerID === "deepseek") {
      return jsonReply(502, { _tag: "ProviderRequestError", providerID: "deepseek", reason: "rate_limit", message: "rate limited" })(entry, res);
    }
    return jsonReply(200, { data: { text: "проверь SMS." } })(entry, res);
  });
  try {
    const transport = createTransport({ discover: async () => ({ url: server.url }) });
    const output = await handle({ text: "проверь смс", context: appContext }, transport);
    assert.equal(output.text, "проверь SMS");
    assert.equal(server.requests.length, 2);
    assert.deepEqual(server.requests[0].body.model, { providerID: "deepseek", id: "deepseek-flash", variant: "none" });
    assert.deepEqual(server.requests[1].body.model, { providerID: "openapi-gpt", id: "gpt-6-luna", variant: "none" });
    assert.equal(server.requests[0].body.prompt, server.requests[1].body.prompt);
  } finally { await server.close(); }
});

test("none/cleanup keeps the original inline text when the luna none fallback also fails", async () => {
  const server = await mockService((entry, res) => jsonReply(502, { _tag: "ProviderRequestError", providerID: entry.body.model.providerID, reason: "rate_limit", message: "rate limited" })(entry, res));
  try {
    const transport = createTransport({ discover: async () => ({ url: server.url }) });
    const output = await handle({ text: "проверь смс", context: appContext }, transport);
    assert.equal(output.text, "проверь смс");
    assert.equal(server.requests.length, 2);
  } finally { await server.close(); }
});

test("fallback is not attempted for local auth, invalid request, service unavailable, content filter or untyped errors", async () => {
  const cases = [
    [401, { _tag: "UnauthorizedError", message: "bad local password" }],
    [400, { _tag: "InvalidRequestError", message: "bad request" }],
    [503, { _tag: "ServiceUnavailableError", message: "busy" }],
    [502, { error: "untyped" }],
    [502, { _tag: "ProviderRequestError", providerID: "openai", reason: "content_filter", message: "blocked" }],
  ];
  for (const [status, payload] of cases) {
    const server = await mockService((entry, res) => jsonReply(status, payload)(entry, res));
    try {
      const transport = createTransport({ discover: async () => ({ url: server.url }) });
      const output = await handle({ text: "Ну-ка, переведи проверь смс", context: appContext }, transport);
      assert.equal(output.text, COMMAND_MODEL_FAILED, `${status} ${JSON.stringify(payload)}`);
      assert.equal(server.requests.length, 1, `${status} ${JSON.stringify(payload)}`);
    } finally { await server.close(); }
  }
});

test("blank or malformed primary success never triggers fallback", async () => {
  for (const [body, expected] of [
    [{ data: { text: "" } }, COMMAND_INVALID_REPLY],
    [{ data: {} }, COMMAND_MODEL_FAILED],
    [{ data: { text: 42 } }, COMMAND_MODEL_FAILED],
    [{ unavailable: true }, COMMAND_MODEL_FAILED],
  ]) {
    const server = await mockService((entry, res) => jsonReply(200, body)(entry, res));
    try {
      const transport = createTransport({ discover: async () => ({ url: server.url }) });
      const output = await handle({ text: "Ну-ка, переведи проверь смс", context: appContext }, transport);
      assert.equal(output.text, expected, JSON.stringify(body));
      assert.equal(server.requests.length, 1, JSON.stringify(body));
    } finally { await server.close(); }
  }
});

test("a stalled fallback response body obeys the original shared deadline", async () => {
  const server = await mockService(async (entry, res) => {
    if (entry.body.model.providerID === "openai") {
      await new Promise(resolve => setTimeout(resolve, 180));
      return quotaReply(entry, res);
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.write('{"data":{"text":"partial');
  });
  try {
    const transport = createTransport({ discover: async () => ({ url: server.url }), timeoutMs: 300 });
    const started = Date.now();
    const output = await handle({ text: "Ну-ка, переведи проверь смс", context: appContext }, transport);
    const elapsed = Date.now() - started;
    assert.equal(output.text, COMMAND_TIMEOUT);
    assert.ok(elapsed >= 250, `elapsed ${elapsed}`);
    assert.ok(elapsed < 420, `elapsed ${elapsed}; a fresh 300 ms fallback budget would be ~480 ms`);
    assert.equal(server.requests.length, 2);
  } finally { await server.close(); }
});

test("a fallback-eligible provider error with no remaining budget does not start fallback", async () => {
  let calls = 0;
  const requestImpl = async () => {
    calls++;
    await new Promise(resolve => setTimeout(resolve, 30));
    return { status: 502, text: JSON.stringify(QUOTA_BODY) };
  };
  const transport = createTransport({
    discover: async () => ({ url: "http://127.0.0.1:1" }),
    timeoutMs: 20,
    requestImpl,
  });
  const output = await handle({ text: "Ну-ка, переведи проверь смс", context: appContext }, transport);
  assert.equal(output.text, COMMAND_MODEL_FAILED);
  assert.equal(calls, 1);
});

test("both primary and fallback provider errors make exactly two attempts and then fail closed", async () => {
  const server = await mockService((entry, res) => {
    if (entry.body.model.providerID === "openai") return quotaReply(entry, res);
    return jsonReply(502, { _tag: "ProviderRequestError", providerID: "openapi-gpt", reason: "rate_limit", message: "fallback quota" })(entry, res);
  });
  try {
    const transport = createTransport({ discover: async () => ({ url: server.url }) });
    const output = await handle({ text: "Ну-ка, переведи проверь смс", context: appContext }, transport);
    assert.equal(output.text, COMMAND_MODEL_FAILED);
    assert.equal(server.requests.length, 2);
    assert.deepEqual(server.requests.map(entry => entry.body.model), [
      { providerID: "openai", id: "gpt-6.2-sol", variant: "high" },
      { providerID: "openapi-gpt", id: "gpt-6.2-sol", variant: "high" },
    ]);
  } finally { await server.close(); }
});

test("a network drop on the fallback request is reported as unavailable, not a provider retry loop", async () => {
  const server = await mockService((entry, res) => {
    if (entry.body.model.providerID === "openai") return quotaReply(entry, res);
    res.destroy();
  });
  try {
    const transport = createTransport({ discover: async () => ({ url: server.url }) });
    const output = await handle({ text: "Ну-ка, переведи проверь смс", context: appContext }, transport);
    assert.equal(output.text, "Ну-ка, переведи проверь смс");
    assert.equal(server.requests.length, 2);
  } finally { await server.close(); }
});

test("grounded answer retries generation with the exact same prompt without rerunning web search", async () => {
  let searches = 0;
  const generations = [];
  const server = await mockService((entry, res) => {
    if (entry.url === "/api/websearch") {
      searches++;
      return webSearchReply([])(entry, res);
    }
    if (entry.url === "/api/experimental/generate/text") {
      generations.push(entry.body);
      if (entry.body.model.providerID === "openai") return quotaReply(entry, res);
      return jsonReply(200, { data: { text: "Ответ" } })(entry, res);
    }
    return jsonReply(404, { error: "unexpected" })(entry, res);
  });
  try {
    const transport = createTransport({ discover: async () => ({ url: server.url }) });
    const output = await handle({ text: "Ну-ка, отвечай кто такой Алан Тьюринг", context: appContext }, transport);
    assert.equal(output.text, "Ответ");
    assert.equal(searches, 1);
    assert.equal(generations.length, 2);
    assert.equal(generations[0].prompt, generations[1].prompt);
    assert.deepEqual(generations[1].model, { providerID: "openapi-gpt", id: "gpt-6.2-sol", variant: "high" });
  } finally { await server.close(); }
});

test("discovery probes /api/info and rejects stale identity, non-loopback registration and redirects", async () => {
  const server = await mockService((entry, res) => {
    if (entry.method === "GET" && entry.url === "/api/info") {
      const expected = `Basic ${Buffer.from("opencode:probe-password").toString("base64")}`;
      if (entry.headers.authorization === expected) return jsonReply(200, { pid: 4242, version: "2.6.7" })(entry, res);
      return jsonReply(401, { _tag: "UnauthorizedError", message: "auth" })(entry, res);
    }
    return jsonReply(404, { error: "unexpected" })(entry, res);
  });
  try {
    const info = { url: server.url, pid: 4242, version: "2.6.7", password: "probe-password" };
    const endpoint = await withRegistration(info, file => discoverService({ file, timeoutMs: 1000 }));
    assert.equal(endpoint.url, server.url);
    assert.deepEqual(endpoint.auth, { type: "basic", username: "opencode", password: "probe-password" });
    assert.equal(server.requests.length, 1);
    assert.equal(server.requests[0].method, "GET");
    assert.equal(server.requests[0].url, "/api/info");

    const stale = await withRegistration({ ...info, pid: 9999 }, file => discoverService({ file, timeoutMs: 1000 }));
    assert.equal(stale, undefined);
    const wrongVersion = await withRegistration({ ...info, version: "2.6.6" }, file => discoverService({ file, timeoutMs: 1000 }));
    assert.equal(wrongVersion, undefined);

    let fetchCalls = 0;
    const nonLoopback = await withRegistration(
      { url: "http://192.0.2.1:1234", pid: 1, version: "2.6.7" },
      file => discoverService({ file, timeoutMs: 1000, requestImpl: async () => { fetchCalls++; throw new Error("must not send"); } }),
    );
    assert.equal(nonLoopback, undefined);
    assert.equal(fetchCalls, 0);
  } finally { await server.close(); }

  const redirectTarget = await mockService((_entry, res) => jsonReply(200, { data: { text: "must not be reached" } })(_entry, res));
  const redirectServer = await mockService((_entry, res) => {
    res.writeHead(302, { Location: `${redirectTarget.url}/redirect-target` });
    res.end();
  });
  try {
    const endpoint = await withRegistration(
      { url: redirectServer.url, pid: 1, version: "2.6.7", password: "probe-password" },
      file => discoverService({ file, timeoutMs: 1000 }),
    );
    assert.equal(endpoint, undefined);
    assert.equal(redirectServer.requests.length, 1);
    assert.equal(redirectTarget.requests.length, 0);
  } finally { await redirectServer.close(); await redirectTarget.close(); }
});

test("a redirect on generation or websearch is rejected without following it", async () => {
  const redirectTarget = await mockService((_entry, res) => jsonReply(200, { data: { text: "must not be reached" } })(_entry, res));
  const redirectServer = await mockService((_entry, res) => {
    res.writeHead(302, { Location: `${redirectTarget.url}/redirect-target` });
    res.end();
  });
  try {
    const transport = createTransport({ discover: async () => ({ url: redirectServer.url }) });
    const output = await handle({ text: "Ну-ка, переведи проверь смс", context: appContext }, transport);
    assert.equal(output.text, COMMAND_MODEL_FAILED);
    assert.equal(redirectServer.requests.length, 1);
    assert.equal(redirectTarget.requests.length, 0);
  } finally { await redirectServer.close(); await redirectTarget.close(); }

  const searchTarget = await mockService((_entry, res) => jsonReply(200, { data: { results: [] } })(_entry, res));
  const searchRedirect = await mockService((entry, res) => {
    if (entry.url === "/api/websearch") {
      res.writeHead(302, { Location: `${searchTarget.url}/redirect-target` });
      res.end();
      return;
    }
    if (entry.url === "/api/experimental/generate/text") return jsonReply(200, { data: { text: "Ответ" } })(entry, res);
    return jsonReply(404, { error: "unexpected" })(entry, res);
  });
  try {
    const transport = createTransport({ discover: async () => ({ url: searchRedirect.url }) });
    const output = await handle({ text: "Ну-ка, отвечай кто такой Алан Тьюринг", context: appContext }, transport);
    assert.equal(output.text, "Ответ");
    assert.equal(searchRedirect.requests.filter(entry => entry.url === "/api/websearch").length, 1);
    assert.equal(searchRedirect.requests.filter(entry => entry.url === "/api/experimental/generate/text").length, 1);
    assert.equal(searchTarget.requests.length, 0);
  } finally { await searchRedirect.close(); await searchTarget.close(); }
});

test("a redirect with a stalled body is rejected on headers without waiting for the body", async () => {
  const server = await mockService((_entry, res) => {
    res.writeHead(302, { Location: "http://127.0.0.1:1/never" });
    res.write("partial redirect body");
  });
  try {
    const transport = createTransport({ discover: async () => ({ url: server.url }), timeoutMs: 1000 });
    const started = Date.now();
    const output = await handle({ text: "Ну-ка, переведи проверь смс", context: appContext }, transport);
    const elapsed = Date.now() - started;
    assert.equal(output.text, COMMAND_MODEL_FAILED);
    assert.ok(elapsed < 500, `elapsed ${elapsed}`);
    assert.equal(server.requests.length, 1);
  } finally { await server.close(); }
});

test("a 101 protocol upgrade is rejected and settles promptly", { timeout: 2000 }, async () => {
  const sockets = new Set();
  const upgradeServer = net.createServer(socket => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.once("data", () => {
      socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
    });
  });
  await new Promise(resolve => upgradeServer.listen(0, "127.0.0.1", resolve));
  const { port } = upgradeServer.address();
  try {
    const transport = createTransport({ discover: async () => ({ url: `http://127.0.0.1:${port}` }), timeoutMs: 1000 });
    const started = Date.now();
    const output = await handle({ text: "Ну-ка, переведи проверь смс", context: appContext }, transport);
    const elapsed = Date.now() - started;
    assert.equal(output.text, COMMAND_MODEL_FAILED);
    assert.ok(elapsed < 500, `elapsed ${elapsed}`);
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => upgradeServer.close(resolve));
  }
});

test("standalone literal path keeps its casing through cleanup normalization", async () => {
  const transport = { generate: async () => ({ text: "Документы/План.md" }) };
  const output = await handle({ text: "Документы/План.md", context: appContext }, transport);
  assert.equal(output.text, "Документы/План.md");
});

test("discovery rejects an unauthorized or stalled /api/info probe", async () => {
  const authServer = await mockService((entry, res) => jsonReply(401, { _tag: "UnauthorizedError", message: "no" })(entry, res));
  try {
    const endpoint = await withRegistration(
      { url: authServer.url, pid: 1, version: "2.6.7", password: "wrong" },
      file => discoverService({ file, timeoutMs: 1000 }),
    );
    assert.equal(endpoint, undefined);
  } finally { await authServer.close(); }

  const stalledServer = await mockService(() => {});
  try {
    const started = Date.now();
    const endpoint = await withRegistration(
      { url: stalledServer.url, pid: 1, version: "2.6.7", password: "probe-password" },
      file => discoverService({ file, timeoutMs: 80 }),
    );
    assert.equal(endpoint, undefined);
    assert.ok(Date.now() - started < 800);
  } finally { await stalledServer.close(); }
});

test("discovery requires HTTP 200 with integer pid and string version", async () => {
  const cases = [
    [204, {}],
    [201, { pid: 4242, version: "2.6.7" }],
    [200, { pid: 4242 }],
    [200, { pid: 4242, version: 7 }],
    [200, { pid: "4242", version: "2.6.7" }],
  ];
  for (const [status, body] of cases) {
    const server = await mockService((entry, res) => jsonReply(status, body)(entry, res));
    try {
      const endpoint = await withRegistration(
        { url: server.url, pid: 4242, version: "2.6.7", password: "probe-password" },
        file => discoverService({ file, timeoutMs: 1000 }),
      );
      assert.equal(endpoint, undefined, `${status} ${JSON.stringify(body)}`);
    } finally { await server.close(); }
  }
  const noVersionRegistration = await mockService((entry, res) => jsonReply(200, { pid: 4242 })(entry, res));
  try {
    const endpoint = await withRegistration(
      { url: noVersionRegistration.url, pid: 4242, password: "probe-password" },
      file => discoverService({ file, timeoutMs: 1000 }),
    );
    assert.equal(endpoint, undefined, "PID-only response must be rejected even without registration version");
  } finally { await noVersionRegistration.close(); }
});

test("loopback discovery and generation ignore proxy mode enabled at process startup", async () => {
  const trap = await mockService((_entry, res) => jsonReply(200, { data: { text: "proxied" } })(_entry, res));
  const service = await mockService((entry, res) => {
    if (entry.url === "/api/info") return jsonReply(200, { pid: 4242, version: "2.6.7" })(entry, res);
    if (entry.url === "/api/experimental/generate/text") return jsonReply(200, { data: { text: "direct" } })(entry, res);
    return jsonReply(404, { error: "unexpected" })(entry, res);
  });
  try {
    const childScript = `
      import { createTransport } from ${JSON.stringify(new URL("../app/nuka/opencode/opencode.mjs", import.meta.url).href)};
      const transport = createTransport({ discover: async () => ({ url: process.env.TEST_SERVICE_URL }) });
      const result = await transport.generate({ prompt: "p", model: { providerID: "x", id: "y" } });
      console.log(JSON.stringify(result));
    `;
    const child = spawn(process.execPath, ["--input-type=module", "-e", childScript], {
      env: {
        ...process.env,
        NODE_USE_ENV_PROXY: "1",
        HTTP_PROXY: trap.url,
        http_proxy: trap.url,
        HTTPS_PROXY: trap.url,
        https_proxy: trap.url,
        NO_PROXY: "",
        no_proxy: "",
        TEST_SERVICE_URL: service.url,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    const timeout = setTimeout(() => child.kill(), 15000);
    const exit = await new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("close", (code, signal) => resolve({ code, signal }));
    });
    clearTimeout(timeout);
    assert.equal(exit.code, 0, stderr || `signal ${exit.signal}`);
    assert.deepEqual(JSON.parse(stdout.trim()), { text: "direct" });
    assert.equal(trap.requests.length, 0);
  } finally {
    await trap.close();
    await service.close();
  }
});
