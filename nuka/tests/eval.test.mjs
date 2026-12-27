import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { SYNTHETIC_CASES } from "../eval/synthetic-cases.mjs";
import {
  checkLiveReply,
  checkLiveResult,
  evaluateOffline,
  preflightLiveCases,
  runLiveEval,
  FAIL_CLOSED_HOOKS,
} from "../eval/run-live-eval.mjs";
import { resolveRoute } from "../app/nuka/routing/route.mjs";
import { COMMAND_INVALID_REPLY } from "../app/nuka/bridge.mjs";

const testDir = dirname(fileURLToPath(import.meta.url));
const nukaRoot = join(testDir, "..");
const runner = join(nukaRoot, "eval", "run-live-eval.mjs");

test("synthetic eval cases are unique, cover the main commands and contain no personal paths", () => {
  const ids = SYNTHETIC_CASES.map(item => item.id);
  assert.equal(new Set(ids).size, ids.length);
  const actions = new Set(SYNTHETIC_CASES.map(item => item.action));
  for (const action of ["cleanup", "translate", "explain", "rephrase", "summary", "format", "emoji", "emoji_story", "unicode", "action_items", "answer", "joke"]) {
    assert.ok(actions.has(action), `missing eval action ${action}`);
  }
  for (const item of SYNTHETIC_CASES) {
    assert.equal(typeof item.text, "string");
    assert.ok(item.text.length > 0);
    assert.doesNotMatch(item.text, /C:\\\\Users|@|\b(?:token|password|secret)\b/iu, item.id);
    assert.equal(item.action === "task", false, "task writes to personal INBOX and must stay out of live eval");
  }
  assert.equal(SYNTHETIC_CASES.find(item => item.id === "cleanup-single-word-asr").text, "Проверь.");
  assert.equal(SYNTHETIC_CASES.find(item => item.id === "cleanup-single-word-asr").exact, "проверь");
  assert.equal(SYNTHETIC_CASES.find(item => item.id === "cleanup-proper-name").text, "Москва.");
  assert.equal(SYNTHETIC_CASES.find(item => item.id === "cleanup-proper-name").exact, "Москва");
  const actionCase = SYNTHETIC_CASES.find(item => item.id === "action-items");
  assert.match(actionCase.text, /31 декабря 2026/u);
  assert.equal(checkLiveReply(actionCase, "• Закончить отчёт до 31.12.2026."), "");
  assert.equal(checkLiveReply(actionCase, "• Отчёт нужно закончить к 31 декабря 2026 года."), "");
  assert.equal(checkLiveReply(actionCase, "• Закончить отчёт до 2026-12-31."), "");
  assert.equal(checkLiveReply(actionCase, "• Закончить отчёт\n  до 31 декабря 2026 года."), "");
  assert.match(checkLiveReply(actionCase, "Отчёт. Пятница."), /missing match/);
  assert.match(checkLiveReply(actionCase, "Отчёт. 31 декабря 2026."), /missing match/);
  assert.match(
    checkLiveReply(actionCase, "• Закончить отчёт.\n• Ответить на письмо до 31.12.2026."),
    /same-item/,
  );
  assert.match(
    checkLiveReply(actionCase, "- Закончить отчёт.\n+ Ответить на письмо до 31.12.2026."),
    /same-item/,
  );
  assert.equal(checkLiveReply(actionCase, "+ Закончить отчёт до 31.12.2026."), "");
  assert.deepEqual(evaluateOffline(SYNTHETIC_CASES).filter(result => !result.ok), []);
  const cleanupResult = evaluateOffline([SYNTHETIC_CASES.find(item => item.id === "cleanup-mixed")])[0];
  assert.match(cleanupResult.detail, /cleanup -> deepseek\/deepseek-flash#none \(fallback openapi-gpt\/gpt-6-luna#none\)/);
  const realRoute = resolveRoute("проверь смс", { source: "dictation", application: "notepad" });
  const wrongModel = evaluateOffline(
    [SYNTHETIC_CASES.find(item => item.id === "cleanup-mixed")],
    () => ({ ...realRoute, model: { ...realRoute.model, variant: "low" } }),
  )[0];
  assert.equal(wrongModel.ok, false);
  assert.match(wrongModel.detail, /model is deepseek\/deepseek-flash#low, expected deepseek\/deepseek-flash#none/);
  const wrongFallback = evaluateOffline(
    [SYNTHETIC_CASES.find(item => item.id === "cleanup-mixed")],
    () => ({ ...realRoute, fallbackModel: undefined }),
  )[0];
  assert.equal(wrongFallback.ok, false);
  assert.match(wrongFallback.detail, /fallback is none, expected openapi-gpt\/gpt-6-luna#none/);
  assert.equal(checkLiveReply(SYNTHETIC_CASES.find(item => item.id === "unicode-times"), "×"), "");
  assert.equal(checkLiveReply(SYNTHETIC_CASES.find(item => item.id === "unicode-times"), "·"), "expected exact \"×\", got \"·\"");
  assert.match(checkLiveReply(SYNTHETIC_CASES.find(item => item.id === "cleanup-mixed"), "проверь смс"), /missing match/);
  const terms = SYNTHETIC_CASES.find(item => item.id === "cleanup-english-terms");
  const goodTerms = "SMS, отправленный на SMS center. Из Java, с GitHub, с Node.js, с SMPP server, с Kafka. Consumer, producer. Topic, subject, NATS.";
  assert.equal(checkLiveReply(terms, goodTerms), "");
  assert.match(checkLiveReply(terms, goodTerms.replace("SMS center", "SMS-центр")), /missing match/);
  assert.match(checkLiveReply(terms, goodTerms.replace("SMPP server", "SMP server")), /missing match/);
  assert.match(checkLiveReply(terms, `${goodTerms} Сервер.`), /unexpected match/);
  assert.match(checkLiveReply(terms, `${goodTerms} Топиком.`), /unexpected match/);
  assert.match(checkLiveReply(terms, goodTerms.replace("Consumer", "Consumerами")), /missing match/);
  assert.match(checkLiveReply(terms, goodTerms.replace("SMPP server", "SMPP serverом")), /missing match/);
  const chatgpt = SYNTHETIC_CASES.find(item => item.id === "cleanup-chatgpt");
  assert.equal(checkLiveReply(chatgpt, "ChatGPT Codex"), "");
  assert.match(checkLiveReply(chatgpt, "чат GPT Codex"), /missing match/);
  const story = SYNTHETIC_CASES.find(item => item.id === "emoji-story-thanks");
  assert.equal(checkLiveReply(story, "🙏🤝💖"), "");
  assert.match(checkLiveReply(story, "Модель вернула некорректный ответ."), /RGI emoji sequence/);
  assert.match(checkLiveReply(story, "🙏 🤝"), /RGI emoji sequence/);
  const joke = SYNTHETIC_CASES.find(item => item.id === "joke-late");
  const modelCalls = [{ result: { text: "malformed model reply" } }];
  assert.match(checkLiveResult(joke, COMMAND_INVALID_REPLY, modelCalls), /command failure reply/);
  assert.equal(checkLiveResult(joke, "Шутка на русском", modelCalls), "");
});

test("run-live-eval --offline validates routing and model selection without model calls", () => {
  const result = spawnSync(process.execPath, [runner, "--offline"], { encoding: "utf8", timeout: 15000 });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, new RegExp(`${SYNTHETIC_CASES.length}/${SYNTHETIC_CASES.length} cases passed`));
  assert.match(result.stdout, /PASS\s+cleanup-mixed/);
  assert.match(result.stdout, /PASS\s+joke-late/);
});

test("live eval preflights every selected route before creating any transport", async () => {
  const safe = SYNTHETIC_CASES.find(item => item.id === "cleanup-single-word");
  const unsafeCases = [
    { id: "clipboard-route", action: "translate", text: "Ну-ка, переведи буфер" },
    { id: "task-route", action: "task", text: "Ну-ка, дело проверить почту" },
    { id: "save-route", action: "save_raw", text: "Ну-ка, сохрани заметка" },
  ];
  for (const unsafe of unsafeCases) {
    const problems = preflightLiveCases([safe, unsafe]);
    assert.ok(problems.some(problem => problem.includes(unsafe.id)), unsafe.id);
    let factories = 0;
    await assert.rejects(
      runLiveEval([safe, unsafe], {
        transportFactory: () => { factories++; throw new Error("transport must not be created"); },
        log: () => {},
      }),
      /Unsafe live eval selection/,
    );
    assert.equal(factories, 0, unsafe.id);
  }
  assert.deepEqual(preflightLiveCases([safe]), []);
});

test("live eval injects fail-closed clipboard, fetch and INBOX hooks", async () => {
  const safe = SYNTHETIC_CASES.find(item => item.id === "cleanup-single-word");
  let observed;
  const result = await runLiveEval([safe], {
    transportFactory: () => ({ generate: async () => ({ text: "проверь" }) }),
    handleRequest: async (_request, transport, options) => {
      observed = options;
      return transport.generate({});
    },
    log: () => {},
  });
  assert.equal(result.failed, 0);
  assert.equal(observed.readClipboard, FAIL_CLOSED_HOOKS.readClipboard);
  assert.equal(observed.fetchPage, FAIL_CLOSED_HOOKS.fetchPage);
  assert.equal(observed.saveTask, FAIL_CLOSED_HOOKS.saveTask);
  assert.equal(observed.saveRaw, FAIL_CLOSED_HOOKS.saveRaw);
  for (const hook of ["readClipboard", "fetchPage", "saveTask", "saveRaw"]) {
    await assert.rejects(observed[hook](), /Live eval must not/);
  }
});
