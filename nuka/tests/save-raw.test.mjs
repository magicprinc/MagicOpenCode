import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { normalizeTags, renderTagTokens, formatTagsLine, extractExplicitTags } from "../app/nuka/tags.mjs";
import {
  formatRawTimestamp,
  cleanRawNoteText,
  extractHttpUrls,
  parseSaveRawResult,
  formatSaveRawEntry,
} from "../app/nuka/commands/save-raw.mjs";
import { appendRawEntry, inboxLockName } from "../app/nuka/inbox/inbox.mjs";

test("tags normalize Latin slugs and digits, deduplicate, limit counts, add #todo only when asked and keep emoji", () => {
  const raw = ["#Blood", "lib", "c++", "a_b-1", "1", "кириллица", "#blood", "🔥", "😀", "😎", "😭"];
  assert.deepEqual(normalizeTags(raw), {
    tags: ["blood", "lib", "c++", "a_b-1", "1"],
    emojis: ["🔥", "😀", "😎"],
  });
  assert.deepEqual(normalizeTags(raw, { includeTodo: true }).tags, ["todo", "blood", "lib", "c++", "a_b-1", "1"]);
  assert.deepEqual(renderTagTokens(raw, { includeTodo: true }), ["#todo", "#blood", "#lib", "#c++", "#a_b-1", "#1", "🔥", "😀", "😎"]);
  assert.equal(formatTagsLine(raw, { includeTodo: true }), "Теги: #todo #blood #lib #c++ #a_b-1 #1 🔥 😀 😎");
  assert.equal(formatTagsLine(["#bad!tag", "!", "русский", ""]), "");
  assert.deepEqual(normalizeTags("теги #One two+three 🔥", { includeTodo: true }).tags, ["todo", "one", "two+three"]);
  assert.deepEqual(renderTagTokens(extractExplicitTags("Сделай docs теги docs release и #lib"), { includeTodo: true }), [
    "#todo", "#docs", "#release", "#lib",
  ]);
  assert.deepEqual(renderTagTokens(extractExplicitTags("Сделать теги docs release. Ещё текст"), { includeTodo: true }), [
    "#todo", "#docs", "#release",
  ]);
  assert.deepEqual(renderTagTokens(extractExplicitTags("Сделать теги docs."), { includeTodo: true }), ["#todo", "#docs"]);
  assert.deepEqual(renderTagTokens(extractExplicitTags("tags: docs release. Done"), { includeTodo: true }), [
    "#todo", "#docs", "#release",
  ]);
  assert.deepEqual(extractExplicitTags("Fix tagging in Kafka"), []);
  assert.deepEqual(extractExplicitTags("Update tags before deployment"), []);
});

test("raw timestamps include seconds and honor the supplied timezone", () => {
  const now = new Date("2026-12-27T03:04:05.000Z");
  assert.equal(formatRawTimestamp(now, { timeZone: "UTC" }), "2026-12-27 03:04:05");
  assert.equal(formatRawTimestamp(now, { timeZone: "Europe/Moscow" }), "2026-12-27 06:04:05");
});

test("raw text cleaning preserves line breaks but removes control characters and edge whitespace", () => {
  assert.equal(cleanRawNoteText("  строка 1\r\nстрока 2\u0000\u0007  "), "строка 1\nстрока 2");
  assert.equal(cleanRawNoteText(undefined), "");
});

test("extractHttpUrls finds unique URLs, keeps balanced parentheses and trims sentence punctuation", () => {
  const text = "Ссылка https://example.com/a(b). И ещё https://example.com/a(b), https://x.test/?q=1! и https://example.com/a(b)";
  assert.deepEqual(extractHttpUrls(text), [
    "https://example.com/a(b)",
    "https://x.test/?q=1",
  ]);
  assert.deepEqual(extractHttpUrls("https://example.com/path!"), ["https://example.com/path!"]);
  assert.deepEqual(extractHttpUrls("  https://example.com/path!  "), ["https://example.com/path!"]);
  assert.deepEqual(
    extractHttpUrls("https://example.com/path!\nhttps://example.com/other,"),
    ["https://example.com/path!", "https://example.com/other,"],
  );
  assert.deepEqual(extractHttpUrls("обычный текст без ссылок"), []);
});

test("parseSaveRawResult accepts strict JSON, strips fences and validates fields/tags", () => {
  assert.deepEqual(parseSaveRawResult('```json\n{"text":"  Проверь смс.  ","tags":["#blood","lib","🔥"]}\n```'), {
    text: "Проверь смс.",
    tags: ["#blood", "#lib", "🔥"],
  });
  assert.deepEqual(parseSaveRawResult('{"text":"заметка","tags":[]}'), { text: "заметка", tags: ["#inbox"] });
  assert.deepEqual(parseSaveRawResult('{"text":"заметка","tags":["#TODO","Blood","2026"]}', "теги docs"), {
    text: "заметка",
    tags: ["#docs", "#blood", "#2026"],
  });
  assert.deepEqual(parseSaveRawResult('{"text":"заметка","tags":["#TODO"]}'), { text: "заметка", tags: ["#inbox"] });
  for (const bad of ["", "не json", "[]", '{"tags":["a"]}', '{"text":42,"tags":[]}', null, 42]) {
    assert.throws(() => parseSaveRawResult(bad), JSON.stringify(bad));
  }
});

test("formatSaveRawEntry writes timestamp, speech, clipboard, separate links/description and tags", () => {
  const block = formatSaveRawEntry({
    timestamp: "2026-12-27 03:04:05",
    text: "Проверь смс.",
    clipboard: "https://example.com/a\nзаметка",
    links: ["https://example.com/a", "https://example.com/a"],
    description: "Проверь смс.",
    tags: ["#blood", "🔥"],
  });
  assert.equal(block, [
    "2026-12-27 03:04:05",
    "Проверь смс.",
    "https://example.com/a",
    "заметка",
    "",
    "Ссылки:",
    "https://example.com/a",
    "",
    "Проверь смс.",
    "",
    "Теги: #blood 🔥",
    "",
  ].join("\n"));
  assert.equal(formatSaveRawEntry({ timestamp: "2026-12-27 03:04:05" }), "2026-12-27 03:04:05\n");
});

test("appendRawEntry serializes concurrent writes and creates a missing target in an existing directory", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-raw-"));
  try {
    const file = join(dir, "INBOX_RAW.md");
    await Promise.all(Array.from({ length: 6 }, (_, index) =>
      appendRawEntry(`2026-12-27 03:04:0${index}\nзапись ${index}`, file, { lockTimeoutMs: 4000 })));
    const content = await readFile(file, "utf8");
    for (let index = 0; index < 6; index++) {
      assert.ok(content.includes(`2026-12-27 03:04:0${index}\nзапись ${index}`), String(index));
    }
    assert.equal(content.match(/^2026-12-27 /gmu)?.length, 6);
    assert.equal(content.endsWith("\n"), true);

    const blocked = join(dir, "INBOX_RAW_BLOCKED.md");
    await writeFile(blocked, "keep\n", "utf8");
    await assert.rejects(appendRawEntry("не писать", blocked, { deadlineAt: Date.now() - 1 }), /истекло/);
    assert.equal(await readFile(blocked, "utf8"), "keep\n");
    await assert.rejects(appendRawEntry("   ", blocked), /Пустая запись/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("appendRawEntry refuses while the real lease is held and succeeds after release", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-raw-lock-"));
  const holder = net.createServer();
  try {
    const file = join(dir, "INBOX_RAW.md");
    await writeFile(file, "existing note\n", "utf8");
    await new Promise((resolve, reject) => {
      holder.once("error", reject);
      holder.listen(inboxLockName(file), resolve);
    });
    await assert.rejects(
      appendRawEntry("новая запись", file, { lockTimeoutMs: 80 }),
      /занят другим помощником/,
    );
    assert.equal(await readFile(file, "utf8"), "existing note\n");
    await new Promise(resolve => holder.close(resolve));
    const saved = await appendRawEntry("новая запись", file);
    assert.equal(saved.path, file);
    const content = await readFile(file, "utf8");
    assert.ok(content.startsWith("existing note\n\nновая запись\n"));
  } finally {
    if (holder.listening) await new Promise(resolve => holder.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});
