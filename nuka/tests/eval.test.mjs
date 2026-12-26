import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { SYNTHETIC_CASES } from "../eval/synthetic-cases.mjs";
import { checkLiveReply, checkLiveResult, evaluateOffline } from "../eval/run-live-eval.mjs";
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
  assert.deepEqual(evaluateOffline(SYNTHETIC_CASES).filter(result => !result.ok), []);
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
