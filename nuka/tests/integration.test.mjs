import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { handle, HELP_TEXT } from "../app/nuka/bridge.mjs";
import { UserError } from "../app/nuka/inputs/argument.mjs";
import { fetchMediaFromUrl } from "../app/nuka/inputs/web.mjs";

const appContext = { source: "dictation", application: "notepad" };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/l5x5WQAAAABJRU5ErkJggg==", "base64");
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n", "latin1");
const helper = fileURLToPath(new URL("../app/nuka/bridge.mjs", import.meta.url));
const fixedOptions = { now: Date.parse("2026-12-27T10:15:00.000Z"), timeZone: "UTC" };
function mediaRequest(body, contentType = "image/png") {
  return (_url, _options, callback) => {
    const req = new EventEmitter();
    req.destroy = () => {};
    req.end = () => {
      const res = new EventEmitter();
      res.statusCode = 200;
      res.headers = { "content-type": contentType };
      res.destroy = () => {};
      process.nextTick(() => {
        callback(res);
        res.emit("data", Buffer.from(body));
        res.emit("end");
      });
    };
    return req;
  };
}
const noImage = async () => null;
const notMedia = async () => { throw new Error("not media"); };

test("integration: сохрани saves an image clipboard bitmap under assets and links it in INBOX_RAW.md", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-int-save-image-"));
  try {
    const assetsDir = join(dir, "assets");
    const inboxRawPath = join(dir, "INBOX_RAW.md");
    const png = PNG;
    let generated;
    const transport = {
      generate: async route => {
        generated = route;
        return { text: JSON.stringify({ text: "кот на клавиатуре", tags: ["cats", "🔥"] }) };
      },
    };
    const result = await handle({ text: "Ну-ка, сохрани кот на клавиатуре", context: appContext }, transport, {
      ...fixedOptions,
      assetsDir,
      inboxRawPath,
      readClipboard: async () => { throw new UserError("Буфер обмена пуст."); },
      readClipboardImage: async () => png,
      fetchAsset: notMedia,
    });
    assert.equal(result.text, "Сохранено в INBOX_RAW.md (2026-12-27 10:15:00).");
    assert.match(generated.prompt, /"speech":"кот на клавиатуре","clipboard":""/u);
    const files = await readdir(assetsDir);
    assert.equal(files.length, 1);
    assert.match(files[0], /^image-[0-9a-f]{12}\.png$/u);
    assert.deepEqual(await readFile(join(assetsDir, files[0])), png);
    const note = await readFile(inboxRawPath, "utf8");
    assert.match(note, /^2026-12-27 10:15:00$/mu);
    assert.ok(note.includes("кот на клавиатуре"));
    assert.ok(note.includes(`[${files[0]}](assets/${files[0]})`));
    assert.ok(note.includes("Теги: #cats 🔥"));
    assert.ok(!note.includes("PNG-IMAGE-BYTES"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("integration: сохрани downloads a media URL into assets and writes the local link", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-int-save-url-"));
  try {
    const assetsDir = join(dir, "assets");
    const inboxRawPath = join(dir, "INBOX_RAW.md");
    const pdf = PDF;
    let fetchCalls = 0;
    const result = await handle({ text: "Ну-ка, сохрани отчёт по релизу", context: appContext }, {
      generate: async () => ({ text: JSON.stringify({ text: "отчёт по релизу", tags: ["release"] }) }),
    }, {
      ...fixedOptions,
      assetsDir,
      inboxRawPath,
      readClipboard: async () => "https://example.com/files/report.pdf",
      readClipboardImage: noImage,
      fetchAsset: async url => {
        fetchCalls++;
        assert.equal(url, "https://example.com/files/report.pdf");
        return { buffer: pdf, contentType: "application/pdf", sourceUrl: url };
      },
    });
    assert.match(result.text, /^Сохранено/u);
    assert.equal(fetchCalls, 1);
    const files = await readdir(assetsDir);
    assert.equal(files.length, 1);
    assert.match(files[0], /^report-[0-9a-f]{12}\.pdf$/u);
    assert.deepEqual(await readFile(join(assetsDir, files[0])), pdf);
    const note = await readFile(inboxRawPath, "utf8");
    assert.ok(note.includes(`[${files[0]}](assets/${files[0]})`));
    assert.ok(!note.includes("https://example.com/files/report.pdf"));
    assert.ok(note.includes("отчёт по релизу"));
    assert.ok(note.includes("Теги: #release"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("integration: дело with an inline media URL saves the asset and adds an attachment link to INBOX.md", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-int-task-url-"));
  try {
    const assetsDir = join(dir, "assets");
    const inboxPath = join(dir, "INBOX.md");
    await writeFile(inboxPath, "", "utf8");
    const png = PNG;
    const result = await handle({
      text: "Ну-ка, дело посмотреть макет https://example.com/design.png",
      context: appContext,
    }, {
      generate: async route => {
        assert.ok(route.input.includes("https://example.com/design.png"));
        return { text: JSON.stringify({ slug: "design_review", title: "Посмотреть макет", description: "Открыть макет и проверить.", tags: ["design"] }) };
      },
    }, {
      ...fixedOptions,
      assetsDir,
      inboxPath,
      fetchAsset: async () => ({ buffer: png, contentType: "image/png", sourceUrl: "https://example.com/design.png" }),
    });
    assert.equal(result.text, "☑️ 2026-12-27T10:15 ┼ design_review_1 ┼ Посмотреть макет");
    const files = await readdir(assetsDir);
    assert.equal(files.length, 1);
    assert.match(files[0], /^design-[0-9a-f]{12}\.png$/u);
    assert.deepEqual(await readFile(join(assetsDir, files[0])), png);
    const content = await readFile(inboxPath, "utf8");
    assert.ok(content.includes(`Вложения: [${files[0]}](assets/${files[0]})\nТеги: #todo #design\n`));
    assert.ok(content.includes("Открыть макет и проверить."));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("integration: сохрани wires SSRF-safe media download through the real fetch helper into assets", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-int-fetch-media-"));
  try {
    const assetsDir = join(dir, "assets");
    const inboxRawPath = join(dir, "INBOX_RAW.md");
    let lookups = 0;
    const result = await handle({ text: "Ну-ка, сохрани картинка с сайта", context: appContext }, {
      generate: async () => ({ text: JSON.stringify({ text: "картинка с сайта", tags: ["link"] }) }),
    }, {
      ...fixedOptions,
      assetsDir,
      inboxRawPath,
      readClipboard: async () => "https://example.com/photo.png",
      readClipboardImage: noImage,
      fetchAsset: (url, options) => fetchMediaFromUrl(url, {
        deadlineAt: options.deadlineAt,
        resolveHost: async hostname => {
          lookups++;
          assert.equal(hostname, "example.com");
          return [{ address: "93.184.216.34", family: 4 }];
        },
        requestImpl: mediaRequest(PNG),
      }),
    });
    assert.match(result.text, /^Сохранено/u);
    assert.equal(lookups, 1);
    const files = await readdir(assetsDir);
    assert.equal(files.length, 1);
    assert.equal(files[0].endsWith(".png"), true);
    assert.deepEqual(await readFile(join(assetsDir, files[0])), PNG);
    const note = await readFile(inboxRawPath, "utf8");
    assert.ok(note.includes(`[${files[0]}](assets/${files[0]})`));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("integration: save_raw media targets come only from original speech and clipboard, not model-rewritten URLs", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-int-model-url-"));
  try {
    const assetsDir = join(dir, "assets");
    const inboxRawPath = join(dir, "INBOX_RAW.md");
    const original = "https://example.com/original.png";
    const added = "https://evil.example/added.png";
    const fetched = [];
    const result = await handle({
      text: `Ну-ка, сохрани заметка ${original}`,
      context: appContext,
    }, {
      generate: async () => ({ text: JSON.stringify({ text: `заметка ${added}`, tags: ["note"] }) }),
    }, {
      ...fixedOptions,
      assetsDir,
      inboxRawPath,
      readClipboard: async () => "",
      readClipboardImage: noImage,
      fetchAsset: async url => {
        fetched.push(url);
        if (url === original) return { buffer: PNG, contentType: "image/png", sourceUrl: url };
        throw new Error("model-added URL must not be fetched");
      },
    });
    assert.match(result.text, /^Сохранено/u);
    assert.deepEqual(fetched, [original]);
    assert.ok(!fetched.includes(added));
    const note = await readFile(inboxRawPath, "utf8");
    assert.match(note, /\]\(assets\/original-[0-9a-f]{12}\.png\)/u);
    assert.ok(!note.includes("](https://evil.example/added.png"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("integration: a stalled media probe leaves time to append the note with the original URL", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-int-stall-"));
  try {
    const assetsDir = join(dir, "assets");
    const inboxRawPath = join(dir, "INBOX_RAW.md");
    const original = "https://example.com/slow.png";
    let probeDeadline = 0;
    const deadlineAt = Date.now() + 1800;
    const started = Date.now();
    const result = await handle({
      text: "Ну-ка, сохрани медленная ссылка",
      context: appContext,
    }, {
      generate: async () => ({ text: JSON.stringify({ text: "медленная ссылка", tags: ["slow"] }) }),
    }, {
      ...fixedOptions,
      assetsDir,
      inboxRawPath,
      deadlineAt,
      readClipboard: async () => original,
      readClipboardImage: noImage,
      fetchAsset: async (_url, options) => {
        probeDeadline = options.deadlineAt;
        await new Promise(resolve => setTimeout(resolve, Math.max(0, options.deadlineAt - Date.now()) + 10));
        throw new Error("probe timed out");
      },
    });
    const elapsed = Date.now() - started;
    assert.match(result.text, /^Сохранено/u);
    assert.ok(probeDeadline <= deadlineAt - 900, `probe deadline ${probeDeadline} should reserve time near ${deadlineAt}`);
    assert.ok(elapsed < 1700, `elapsed ${elapsed}`);
    const note = await readFile(inboxRawPath, "utf8");
    assert.ok(note.includes(original));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("integration: дело буфер falls back to original URL when both media and page fetch fail", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-int-task-fallback-"));
  try {
    const inboxPath = join(dir, "INBOX.md");
    await writeFile(inboxPath, "", "utf8");
    const url = "https://example.com/files/huge.pdf";
    let modelInput = "";
    const result = await handle({ text: "Ну-ка, дело буфер", context: appContext }, {
      generate: async route => {
        modelInput = route.input;
        return { text: JSON.stringify({ slug: "huge_pdf", title: "Большой PDF", description: "Разобрать файл.", tags: ["files"] }) };
      },
    }, {
      ...fixedOptions,
      inboxPath,
      readClipboard: async () => url,
      readClipboardImage: noImage,
      fetchAsset: async () => { throw new Error("media too large"); },
      fetchPage: async () => { throw new UserError("Страница не является текстом или HTML."); },
    });
    assert.equal(result.text, "☑️ 2026-12-27T10:15 ┼ huge_pdf_1 ┼ Большой PDF");
    assert.ok(!modelInput.includes(url));
    assert.match(modelInput, /Сохранить ссылку из буфера обмена/u);
    const content = await readFile(inboxPath, "utf8");
    assert.ok(content.includes(`Ссылки: <${url}>\nТеги: #todo #files\n`));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("integration: дело буфер gives both URL probes one early shared deadline so generation and append still succeed", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-int-task-stall-"));
  try {
    const inboxPath = join(dir, "INBOX.md");
    await writeFile(inboxPath, "", "utf8");
    const url = "https://example.com/files/slow.pdf";
    const deadlineAt = Date.now() + 8300;
    const started = Date.now();
    const probeDeadlines = [];
    let modelInput = "";
    const result = await handle({ text: "Ну-ка, дело буфер", context: appContext }, {
      generate: async route => {
        modelInput = route.input;
        return { text: JSON.stringify({ slug: "slow_pdf", title: "Медленный PDF", description: "Проверить позже.", tags: ["files"] }) };
      },
    }, {
      ...fixedOptions,
      inboxPath,
      deadlineAt,
      readClipboard: async () => url,
      readClipboardImage: noImage,
      fetchAsset: async (_url, options) => {
        probeDeadlines.push(options.deadlineAt);
        await new Promise(resolve => setTimeout(resolve, Math.max(0, options.deadlineAt - Date.now()) + 10));
        throw new Error("media timed out");
      },
      fetchPage: async (_url, options) => {
        probeDeadlines.push(options.deadlineAt);
        throw new Error("page timed out");
      },
    });
    const elapsed = Date.now() - started;
    assert.equal(result.text, "☑️ 2026-12-27T10:15 ┼ slow_pdf_1 ┼ Медленный PDF");
    assert.equal(probeDeadlines.length, 2);
    assert.equal(probeDeadlines[0], probeDeadlines[1]);
    assert.ok(probeDeadlines[0] <= deadlineAt - 7900, `probe deadline ${probeDeadlines[0]} should reserve generation time near ${deadlineAt}`);
    assert.ok(elapsed < 1500, `elapsed ${elapsed}`);
    assert.ok(!modelInput.includes(url));
    const content = await readFile(inboxPath, "utf8");
    assert.ok(content.includes(`Ссылки: <${url}>\nТеги: #todo #files\n`));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("integration: дело буфер rejects a credentialed URL before fetch or model and inline unfinished URLs do not block saving", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-int-task-credentials-"));
  try {
    const inboxPath = join(dir, "INBOX.md");
    await writeFile(inboxPath, "", "utf8");
    let modelCalls = 0;
    let fetchCalls = 0;
    const rejected = await handle({ text: "Ну-ка, дело буфер", context: appContext }, {
      generate: async () => { modelCalls++; return { text: "{}" }; },
    }, {
      ...fixedOptions,
      inboxPath,
      readClipboard: async () => "https://alice:topsecret@example.com/private.pdf",
      readClipboardImage: noImage,
      fetchAsset: async () => { fetchCalls++; throw new Error("must not fetch"); },
      fetchPage: async () => { fetchCalls++; throw new Error("must not fetch"); },
    });
    assert.equal(rejected.text, "Ссылки с логином и паролем не поддерживаются.");
    assert.equal(modelCalls, 0);
    assert.equal(fetchCalls, 0);
    assert.ok(!rejected.text.includes("topsecret"));

    const inline = await handle({
      text: "Ну-ка, дело проверить ссылку https://",
      context: appContext,
    }, {
      generate: async () => ({ text: JSON.stringify({ slug: "unfinished_link", title: "Проверить ссылку", description: "Ссылка не дописана.", tags: ["links"] }) }),
    }, {
      ...fixedOptions,
      inboxPath,
      fetchAsset: async () => { throw new Error("not media"); },
    });
    assert.match(inline.text, /unfinished_link_1/u);
    const content = await readFile(inboxPath, "utf8");
    assert.ok(content.includes("unfinished_link_1"));
    assert.ok(!content.includes("Ссылки:"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("integration: inline дело keeps original media URL when download fails and accepts leading-underscore names", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-int-task-links-"));
  try {
    const assetsDir = join(dir, "assets");
    const inboxPath = join(dir, "INBOX.md");
    await writeFile(inboxPath, "", "utf8");
    const failedUrl = "https://example.com/files/failed.pdf";
    const failed = await handle({
      text: `Ну-ка, дело проверить ${failedUrl}`,
      context: appContext,
    }, {
      generate: async () => ({ text: JSON.stringify({ slug: "check_pdf", title: "Проверить PDF", description: "Открыть файл.", tags: ["files"] }) }),
    }, {
      ...fixedOptions,
      assetsDir,
      inboxPath,
      fetchAsset: async () => { throw new Error("download failed"); },
    });
    assert.match(failed.text, /check_pdf_1/u);
    let content = await readFile(inboxPath, "utf8");
    assert.ok(content.includes(`Ссылки: <${failedUrl}>\nТеги: #todo #files\n`));

    const previewUrl = "https://example.com/files/_preview.png";
    const saved = await handle({
      text: `Ну-ка, дело открыть ${previewUrl}`,
      context: appContext,
    }, {
      generate: async () => ({ text: JSON.stringify({ slug: "open_preview", title: "Открыть превью", description: "Посмотреть картинку.", tags: ["preview"] }) }),
    }, {
      ...fixedOptions,
      assetsDir,
      inboxPath,
      fetchAsset: async () => ({ buffer: PNG, contentType: "image/png", sourceUrl: previewUrl }),
    });
    assert.match(saved.text, /open_preview_1/u);
    const files = await readdir(assetsDir);
    assert.equal(files.length, 1);
    assert.match(files[0], /^preview-[0-9a-f]{12}\.png$/u);
    content = await readFile(inboxPath, "utf8");
    assert.ok(content.includes(`Вложения: [${files[0]}](assets/${files[0]})`));
    assert.ok(!content.includes("Ссылки: https://example.com/files/_preview.png"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("integration: spawned helper returns the full command help list", () => {
  const result = spawnSync(process.execPath, [helper], {
    input: JSON.stringify({ text: "Ну-ка, команда", context: appContext }),
    encoding: "utf8",
    timeout: 6000,
    windowsHide: true,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).text, HELP_TEXT);
  for (const command of ["почисти", "as is", "сохрани", "действуй", "стоп", "план", "build", "review", "сильно взбодрись"]) {
    assert.ok(HELP_TEXT.includes(command), command);
  }
  assert.ok(HELP_TEXT.includes("assets"));
});

test("integration: дело буфер saves a clipboard image and links it in the created task", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-int-task-image-"));
  try {
    const assetsDir = join(dir, "assets");
    const inboxPath = join(dir, "INBOX.md");
    await writeFile(inboxPath, "", "utf8");
    const png = PNG;
    let fetchCalls = 0;
    let generatedInput = "";
    const result = await handle({ text: "Ну-ка, дело буфер", context: appContext }, {
      generate: async route => {
        generatedInput = route.input;
        return { text: JSON.stringify({ slug: "image_task", title: "Разобрать изображение", description: "Посмотреть вложение.", tags: ["image"] }) };
      },
    }, {
      ...fixedOptions,
      assetsDir,
      inboxPath,
      readClipboard: async () => { throw new UserError("Буфер обмена пуст."); },
      readClipboardImage: async () => png,
      fetchAsset: async () => { fetchCalls++; return null; },
    });
    assert.equal(fetchCalls, 0);
    assert.equal(result.text, "☑️ 2026-12-27T10:15 ┼ image_task_1 ┼ Разобрать изображение");
    const files = await readdir(assetsDir);
    assert.equal(files.length, 1);
    assert.equal(generatedInput, `Вложение: ${files[0]}`);
    assert.deepEqual(await readFile(join(assetsDir, files[0])), png);
    const content = await readFile(inboxPath, "utf8");
    assert.ok(content.includes(`Вложения: [${files[0]}](assets/${files[0]})\nТеги: #todo #image\n`));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
