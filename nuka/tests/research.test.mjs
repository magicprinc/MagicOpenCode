import test from "node:test";
import assert from "node:assert/strict";

import { handle, COMMAND_FAILED } from "../app/nuka/bridge.mjs";
import { ACTIONS } from "../app/nuka/routing/prompts.mjs";
import { answerQuery, isHttpUrl, selectAnswerSources, MAX_CITATION_URL_CHARS } from "../app/nuka/commands/research.mjs";

const appContext = { source: "dictation", application: "notepad" };
const searchResult = (url, title, content) => ({ url, title, content, time: {} });
const payloadOf = prompt => JSON.parse(prompt.slice(ACTIONS.answer.system.length + 1));

test("answerQuery compacts whitespace and caps the query length", () => {
  assert.equal(answerQuery("  Кто   такой\nАлан Тьюринг?  "), "Кто такой Алан Тьюринг?");
  assert.equal(answerQuery("а".repeat(500)), "а".repeat(300));
  assert.equal(answerQuery(" \n\t "), "");
});

test("isHttpUrl accepts only credential-free HTTP(S) URLs", () => {
  for (const url of ["http://example.com", "https://example.com/a?b=1", "https://en.wikipedia.org/wiki/Java"]) {
    assert.equal(isHttpUrl(url), true, url);
  }
  for (const url of ["ftp://example.com", "javascript:alert(1)", "https://user:pass@example.com", "not a url", "", null, undefined]) {
    assert.equal(isHttpUrl(url), false, String(url));
  }
});

test("selectAnswerSources deduplicates, filters invalid URLs and bounds sources and text", () => {
  const responses = [
    {
      results: [
        searchResult("https://example.com/a", "  Первый   источник ", "Текст один."),
        searchResult("ftp://example.com/b", "Плохой протокол", "Текст."),
        searchResult("https://user:pass@example.com/c", "С логином", "Текст."),
        searchResult("https://example.com/d", "Без текста", "   "),
      ],
    },
    {
      results: [
        searchResult("https://example.com/a", "Дубликат", "Другой текст."),
        searchResult("https://example.com/e", "Длинный", "Ж".repeat(2000)),
      ],
    },
  ];
  const sources = selectAnswerSources(responses);
  assert.equal(sources.length, 2);
  assert.deepEqual(sources[0], { title: "Первый источник", url: "https://example.com/a", text: "Текст один." });
  assert.equal(sources[1].text.length, 1200);
  assert.deepEqual(selectAnswerSources(responses, { limit: 1 }).map(source => source.url), ["https://example.com/a"]);
  assert.deepEqual(selectAnswerSources([null, undefined, {}, { results: "bad" }]), []);
});

test("selectAnswerSources keeps valid citation URLs intact and omits overlong URLs", () => {
  const justOverOldLimit = `https://example.com/search?q=${"a".repeat(501 - "https://example.com/search?q=".length)}`;
  const overLimit = `https://example.com/search?q=${"b".repeat(MAX_CITATION_URL_CHARS + 1 - "https://example.com/search?q=".length)}`;
  const atLimit = `https://example.com/search?q=${"c".repeat(MAX_CITATION_URL_CHARS - "https://example.com/search?q=".length)}`;
  assert.equal(justOverOldLimit.length, 501);
  assert.equal(overLimit.length, MAX_CITATION_URL_CHARS + 1);
  assert.equal(atLimit.length, MAX_CITATION_URL_CHARS);
  const sources = selectAnswerSources([{
    results: [
      searchResult(justOverOldLimit, "Длиннее 500", "Текст 1."),
      searchResult(overLimit, "Слишком длинная", "Текст 2."),
      searchResult(atLimit, "Ровно лимит", "Текст 3."),
    ],
  }]);
  assert.deepEqual(sources.map(source => source.url), [justOverOldLimit, atLimit]);
  assert.equal(sources[0].title, "Длиннее 500");
  assert.equal(sources[1].text, "Текст 3.");
});

test("answer handle searches once, passes bounded sources to the Sol prompt and returns the trimmed answer", async () => {
  const searched = [];
  const generated = [];
  const fake = {
    search: async query => {
      searched.push(query);
      return {
        results: [
          searchResult("https://example.com/a", "Источник A", "Факт A."),
          searchResult("ftp://example.com/b", "Плохой", "Нельзя."),
          searchResult("https://example.com/a", "Дубликат", "Дубль."),
          searchResult("https://example.com/c", "Источник C", "Факт C."),
        ],
      };
    },
    generate: async route => {
      generated.push(route);
      return { text: "  Ответ по существу.  " };
    },
  };
  const question = "  Кто   такой Алан Тьюринг? ";
  const output = await handle({ text: `Ну-ка, отвечай ${question}`, context: appContext }, fake);
  assert.equal(output.text, "Ответ по существу.");
  assert.deepEqual(searched, ["Кто такой Алан Тьюринг?"]);
  assert.equal(generated.length, 1);
  assert.equal(generated[0].action, "answer");
  assert.deepEqual(generated[0].model, ACTIONS.answer.model);
  assert.ok(generated[0].prompt.startsWith(`${ACTIONS.answer.system}\n`));
  assert.deepEqual(payloadOf(generated[0].prompt), {
    question: "Кто   такой Алан Тьюринг?",
    sources: [
      { title: "Источник A", url: "https://example.com/a", text: "Факт A." },
      { title: "Источник C", url: "https://example.com/c", text: "Факт C." },
    ],
  });
});

test("answer handle falls back to model knowledge when search is missing, empty, unavailable or broken", async () => {
  const variants = [
    undefined,
    async () => ({ results: [] }),
    async () => ({ unavailable: true }),
    async () => { throw new Error("search failed"); },
  ];
  for (const search of variants) {
    const prompts = [];
    const fake = {
      ...(search ? { search } : {}),
      generate: async route => { prompts.push(route.prompt); return { text: " Ответ по знаниям. " }; },
    };
    const output = await handle({ text: "Ну-ка, отвечай что такое DNS", context: appContext }, fake);
    assert.equal(output.text, "Ответ по знаниям.");
    assert.equal(prompts.length, 1);
    assert.deepEqual(payloadOf(prompts[0]), { question: "что такое DNS", sources: [] });
  }
});

test("answer handle preserves inline text when OpenCode is unavailable and reports clipboard or broken replies as failures", async () => {
  const unavailable = {
    search: async () => ({ unavailable: true }),
    generate: async () => ({ unavailable: true }),
  };
  const original = "Ну-ка, отвечай что такое DNS";
  assert.equal((await handle({ text: original, context: appContext }, unavailable)).text, original);
  const options = { readClipboard: async () => "что такое DNS" };
  assert.equal((await handle({ text: "Ну-ка, отвечай буфер", context: appContext }, unavailable, options)).text, COMMAND_FAILED);

  for (const generate of [
    async () => { throw new Error("provider failure"); },
    async () => ({ text: "   " }),
    async () => ({ text: 42 }),
  ]) {
    const fake = { search: async () => ({ results: [] }), generate };
    assert.equal((await handle({ text: original, context: appContext }, fake)).text, COMMAND_FAILED);
  }
});

test("answer handle supports clipboard text and URL input and never reads clipboard for inline questions", async () => {
  let reads = 0;
  let clipboard = "  Что такое DNS?  ";
  const fetched = [];
  const searched = [];
  const prompts = [];
  const fake = {
    search: async query => { searched.push(query); return { results: [] }; },
    generate: async route => { prompts.push(route.prompt); return { text: "Ответ." }; },
  };
  const clampDeadline = Date.now() + 20000;
  const options = {
    readClipboard: async () => { reads++; return clipboard; },
    fetchPage: async (url, opts) => { fetched.push({ url, deadlineAt: opts.deadlineAt }); return "# Статья\n\nDNS сопоставляет имена и адреса."; },
    deadlineAt: clampDeadline,
  };

  await handle({ text: "Ну-ка, отвечай что такое DNS", context: appContext }, fake, options);
  assert.equal(reads, 0);
  assert.equal(fetched.length, 0);

  await handle({ text: "Ну-ка, отвечай буфер", context: appContext }, fake, options);
  assert.equal(reads, 1);
  assert.equal(fetched.length, 0);
  assert.equal(searched.at(-1), "Что такое DNS?");
  assert.equal(payloadOf(prompts.at(-1)).question, "Что такое DNS?");

  clipboard = "https://example.com/dns";
  await handle({ text: "Ну-ка, отвечай буфер", context: appContext }, fake, options);
  assert.equal(reads, 2);
  assert.deepEqual(fetched.map(item => item.url), ["https://example.com/dns"]);
  assert.equal(fetched[0].deadlineAt, clampDeadline);
  assert.equal(searched.at(-1), "# Статья DNS сопоставляет имена и адреса.");
  assert.equal(payloadOf(prompts.at(-1)).question, "# Статья\n\nDNS сопоставляет имена и адреса.");
});
