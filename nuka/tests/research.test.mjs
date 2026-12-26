import test from "node:test";
import assert from "node:assert/strict";

import { handle, COMMAND_FAILED, COMMAND_UNAVAILABLE, COMMAND_INVALID_REPLY } from "../app/nuka/bridge.mjs";
import { ACTIONS } from "../app/nuka/routing/prompts.mjs";
import { currentTimeContext } from "../app/nuka/routing/temporal.mjs";
import { answerQuery, isHttpUrl, selectAnswerSources, filterAnswerCitations, MAX_CITATION_URL_CHARS } from "../app/nuka/commands/research.mjs";

const appContext = { source: "dictation", application: "notepad" };
const searchResult = (url, title, content) => ({ url, title, content, time: {} });
const payloadOf = prompt => JSON.parse(prompt.slice(ACTIONS.answer.system.length + 1));
const fixedNow = Date.parse("2026-12-20T09:30:00Z");
const fixedTime = { date: "2026-12-20", weekday: "воскресенье", time: "09:30", timeZone: "UTC" };
const timeOptions = { now: fixedNow, timeZone: "UTC" };

test("answerQuery compacts whitespace, strips leading fillers and caps the query length", () => {
  assert.equal(answerQuery("  Кто   такой\nАлан Тьюринг?  "), "Кто такой Алан Тьюринг?");
  assert.equal(answerQuery("Ну вот скажи, пожалуйста, какая сейчас версия Node.js LTS?"), "какая сейчас версия Node.js LTS?");
  assert.equal(answerQuery("а".repeat(500)), "а".repeat(300));
  assert.equal(answerQuery(" \n\t "), "");
});

test("currentTimeContext formats date, Russian weekday, time and timezone deterministically", () => {
  assert.deepEqual(currentTimeContext(new Date(fixedNow), { timeZone: "UTC" }), fixedTime);
});

test("filterAnswerCitations keeps supplied source links and strips invented links and bare URLs", () => {
  const sources = [
    { url: "https://nodejs.org/en/download" },
    { url: "https://github.com/nodejs/release" },
  ];
  const input = "Версия [Скачать](https://nodejs.org/en/download) и [график](https://github.com/nodejs/release). Выдумка: https://evil.example/x и [лишнее](https://evil.example/y).";
  const output = filterAnswerCitations(input, sources);
  assert.equal(output, "Версия [Скачать](https://nodejs.org/en/download) и [график](https://github.com/nodejs/release). Выдумка: и лишнее.");
  assert.equal(filterAnswerCitations("См. https://nodejs.org/en/download.", sources), "См. https://nodejs.org/en/download.");
  assert.equal(filterAnswerCitations("https://evil.example/only", sources), "");
  assert.equal(filterAnswerCitations("", sources), "");
});

test("filterAnswerCitations preserves complete allowed URLs and removes unsupported links", () => {
  const sources = [
    { url: "https://example.com/a(b)" },
    { url: "https://example.com/end!" },
    { url: "https://example.com/plain" },
  ];
  assert.equal(
    filterAnswerCitations("См. [Source](https://example.com/a(b)).", sources),
    "См. [Source](https://example.com/a(b)).",
  );
  assert.equal(
    filterAnswerCitations("См. https://example.com/a(b).", sources),
    "См. https://example.com/a(b).",
  );
  assert.equal(
    filterAnswerCitations("См. https://example.com/end!.", sources),
    "См. https://example.com/end!.",
  );
  assert.equal(
    filterAnswerCitations("См. https://example.com/end!", sources),
    "См. https://example.com/end!",
  );
  assert.equal(
    filterAnswerCitations("Выдумка: [Source](https://evil.example/a(b)).", sources),
    "Выдумка: Source.",
  );
  const reference = "Ответ [вики][ref] и [прямая][].\n\n[ref]: ./docs/page\n[прямая]: https://evil.example/x";
  assert.equal(filterAnswerCitations(reference, sources), "Ответ вики и прямая.");
  assert.equal(
    filterAnswerCitations("До [вики][ref].\n\n[ref]: ./docs/page\nПосле.", sources),
    "До вики.\n\nПосле.",
  );
  assert.equal(
    filterAnswerCitations("См. <https://example.com/plain> и <https://evil.example/x>.", sources),
    "См. <https://example.com/plain> и.",
  );
  assert.equal(filterAnswerCitations("См. [guide](\n./guide.md).", sources), "См. guide.");
  assert.equal(
    filterAnswerCitations("Смотри [guide].\n\n[guide]:\n  ./guide.md", sources),
    "Смотри guide.",
  );
  assert.equal(
    filterAnswerCitations('См. [Docs](<https://evil.example/x> "Part (intro)").', sources),
    "См. Docs.",
  );
  const tricky = "https://example.com/docs?topic=file:format";
  assert.equal(filterAnswerCitations(`[Docs](${tricky})`, [{ url: tricky }]), `[Docs](${tricky})`);
  assert.equal(filterAnswerCitations(`См. ${tricky}.`, [{ url: tricky }]), `См. ${tricky}.`);
  assert.equal(
    filterAnswerCitations("[Примечание]:\nОтчёт готов и опубликован.", sources),
    "[Примечание]:\nОтчёт готов и опубликован.",
  );
  assert.equal(
    filterAnswerCitations("The report contains the following data: 42 rows.", sources),
    "The report contains the following data: 42 rows.",
  );
  assert.equal(
    filterAnswerCitations("[![Diagram](./diagram.png)](https://example.com/plain)", sources),
    "[Diagram](https://example.com/plain)",
  );
  const angleUrl = "https://example.com/guide)";
  assert.equal(
    filterAnswerCitations("[![Diagram](./diagram.png)](<https://example.com/guide)>)", [{ url: angleUrl }]),
    "[Diagram](<https://example.com/guide)>)",
  );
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
  const output = await handle({ text: `Ну-ка, отвечай ${question}`, context: appContext }, fake, timeOptions);
  assert.equal(output.text, "Ответ по существу.");
  assert.deepEqual(searched, ["Кто такой Алан Тьюринг?"]);
  assert.equal(generated.length, 1);
  assert.equal(generated[0].action, "answer");
  assert.deepEqual(generated[0].model, ACTIONS.answer.model);
  assert.ok(generated[0].prompt.startsWith(`${ACTIONS.answer.system}\n`));
  assert.deepEqual(payloadOf(generated[0].prompt), {
    question: "Кто   такой Алан Тьюринг?",
    currentTime: fixedTime,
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
    const output = await handle({ text: "Ну-ка, отвечай что такое DNS", context: appContext }, fake, timeOptions);
    assert.equal(output.text, "Ответ по знаниям.");
    assert.equal(prompts.length, 1);
    assert.deepEqual(payloadOf(prompts[0]), { question: "что такое DNS", sources: [], currentTime: fixedTime });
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
  assert.equal((await handle({ text: "Ну-ка, отвечай буфер", context: appContext }, unavailable, options)).text, COMMAND_UNAVAILABLE);

  const brokenReplies = [
    [async () => { throw new Error("provider failure"); }, COMMAND_FAILED],
    [async () => ({ text: "   " }), COMMAND_INVALID_REPLY],
    [async () => ({ text: 42 }), COMMAND_INVALID_REPLY],
  ];
  for (const [generate, expected] of brokenReplies) {
    const fake = { search: async () => ({ results: [] }), generate };
    assert.equal((await handle({ text: original, context: appContext }, fake)).text, expected);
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
    ...timeOptions,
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
  assert.deepEqual(payloadOf(prompts.at(-1)).currentTime, fixedTime);
});
