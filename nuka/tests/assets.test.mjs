import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  normalizeMediaType,
  mediaExtension,
  isMediaContentType,
  mediaMaxBytes,
  matchesMediaSignature,
  MAX_IMAGE_ASSET_BYTES,
  MAX_PDF_ASSET_BYTES,
  MAX_VIDEO_ASSET_BYTES,
} from "../app/nuka/inputs/media-types.mjs";
import { safeAssetBase, saveAssetBuffer, ASSETS_RELATIVE_DIR } from "../app/nuka/inputs/assets.mjs";
import { appendTask } from "../app/nuka/inbox/inbox.mjs";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/l5x5WQAAAABJRU5ErkJggg==", "base64");
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n", "latin1");

test("media type allowlist maps safe extensions, rejects inherited names/SVG/mismatched bytes and uses size caps", () => {
  assert.equal(normalizeMediaType("Image/PNG; charset=binary"), "image/png");
  assert.equal(mediaExtension("image/png"), ".png");
  assert.equal(mediaExtension("image/jpeg"), ".jpg");
  assert.equal(mediaExtension("application/pdf"), ".pdf");
  assert.equal(mediaExtension("video/mp4"), ".mp4");
  for (const inherited of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
    assert.equal(mediaExtension(inherited), "", inherited);
    assert.equal(isMediaContentType(inherited), false, inherited);
  }
  assert.equal(isMediaContentType("image/webp"), true);
  assert.equal(isMediaContentType("video/webm"), true);
  assert.equal(isMediaContentType("image/svg+xml"), false);
  assert.equal(isMediaContentType("text/html"), false);
  assert.equal(isMediaContentType("application/octet-stream"), false);
  assert.equal(mediaMaxBytes("image/png"), MAX_IMAGE_ASSET_BYTES);
  assert.equal(mediaMaxBytes("application/pdf"), MAX_PDF_ASSET_BYTES);
  assert.equal(mediaMaxBytes("video/mp4"), MAX_VIDEO_ASSET_BYTES);
  assert.equal(mediaMaxBytes("text/html"), MAX_VIDEO_ASSET_BYTES);
  assert.equal(matchesMediaSignature(PNG, "image/png"), true);
  assert.equal(matchesMediaSignature(PDF, "application/pdf"), true);
  assert.equal(matchesMediaSignature(Buffer.from("%PDF-2.0\n", "latin1"), "application/pdf"), true);
  assert.equal(matchesMediaSignature(Buffer.from("<html><body>%PDF-1.4 fake</body></html>", "latin1"), "application/pdf"), false);
  assert.equal(matchesMediaSignature(Buffer.from(`<html>${" ".repeat(1024)}%PDF-1.4</html>`, "latin1"), "application/pdf"), false);
  assert.equal(matchesMediaSignature(Buffer.from("%PDF", "latin1"), "application/pdf"), false);
  assert.equal(matchesMediaSignature(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), "image/png"), false);
  assert.equal(matchesMediaSignature(Buffer.from("PNGDATA"), "image/png"), false);
  assert.equal(matchesMediaSignature(PNG, "application/pdf"), false);
  assert.equal(matchesMediaSignature(Buffer.from("hello"), "constructor"), false);
});

test("asset names are sanitized, content-addressed and atomically published under the temp assets root", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-assets-"));
  try {
    assert.equal(safeAssetBase("https://example.com/a/My Photo!.PNG?x=1", "image"), "my-photo");
    assert.equal(safeAssetBase("https://example.com/a/_preview.png", "image"), "preview");
    assert.equal(safeAssetBase("https://example.com/../../etc/passwd", "image"), "passwd");
    assert.equal(safeAssetBase("not a url", "image"), "image");
    assert.equal(safeAssetBase("https://example.com/%E2%9C%A8", "pdf"), "pdf");
    const first = await saveAssetBuffer(PNG, {
      contentType: "image/png",
      sourceUrl: "https://example.com/cat.png",
      assetsDir: dir,
    });
    assert.match(first.filename, /^cat-[0-9a-f]{12}\.png$/u);
    assert.equal(first.relativePath, `${ASSETS_RELATIVE_DIR}/${first.filename}`);
    assert.equal(first.markdownLink, `[${first.filename}](assets/${first.filename})`);
    assert.deepEqual(await readFile(first.path), PNG);
    const concurrent = await Promise.all(Array.from({ length: 3 }, () => saveAssetBuffer(PNG, {
      contentType: "image/png",
      sourceUrl: "https://example.com/cat.png",
      assetsDir: dir,
    })));
    assert.deepEqual(concurrent.map(item => item.filename), [first.filename, first.filename, first.filename]);
    assert.equal((await readdir(dir)).length, 1);
    await writeFile(first.path, Buffer.from("corrupt partial file"));
    await assert.rejects(saveAssetBuffer(PNG, {
      contentType: "image/png",
      sourceUrl: "https://example.com/cat.png",
      assetsDir: dir,
    }), /уже существует и отличается/u);
    assert.equal(await readFile(first.path, "utf8"), "corrupt partial file");
    const pdf = await saveAssetBuffer(PDF, {
      contentType: "application/pdf",
      sourceUrl: "https://example.com/Report",
      assetsDir: dir,
    });
    assert.match(pdf.filename, /^report-[0-9a-f]{12}\.pdf$/u);
    await assert.rejects(saveAssetBuffer(Buffer.alloc(0), { contentType: "image/png", assetsDir: dir }), /Пустой/u);
    await assert.rejects(saveAssetBuffer(PNG, { contentType: "image/svg+xml", assetsDir: dir }), /Неподдерживаемый/u);
    await assert.rejects(saveAssetBuffer(Buffer.from("<svg/>"), { contentType: "image/png", assetsDir: dir }), /не соответствует типу/u);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("appendTask renders safe attachment links and rejects traversal or malformed asset paths", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-task-assets-"));
  try {
    const file = join(dir, "INBOX.md");
    await writeFile(file, "", "utf8");
    const saved = await appendTask({
      slug: "asset_task",
      title: "Посмотреть макет",
      description: "Открыть макет.",
      tags: ["design"],
      attachments: ["assets/design-123.png", "assets/doc.pdf"],
    }, file, { createdAt: "2026-12-27T10:00" });
    assert.deepEqual(saved.attachments, ["[design-123.png](assets/design-123.png)", "[doc.pdf](assets/doc.pdf)"]);
    const content = await readFile(file, "utf8");
    assert.ok(content.includes("Вложения: [design-123.png](assets/design-123.png) · [doc.pdf](assets/doc.pdf)\nТеги: #todo #design\n"));
    const linked = await appendTask({
      slug: "link_task",
      title: "Ссылки",
      description: "Проверить ссылки.",
      tags: ["links"],
      links: ["https://", "not a url", "https://user:secret@example.com/x", 42, "https://example.com/a(b)?x=<tag>"],
    }, file, { createdAt: "2026-12-27T10:01" });
    assert.deepEqual(linked.links, ["<https://example.com/a(b)?x=%3Ctag%3E>"]);
    const linkedContent = await readFile(file, "utf8");
    assert.ok(linkedContent.includes("Ссылки: <https://example.com/a(b)?x=%3Ctag%3E>\nТеги: #todo #links\n"));
    assert.ok(!linkedContent.includes("secret"));
    assert.ok(!linkedContent.includes("<tag>"));
    const onlyInvalid = await appendTask({
      slug: "no_link_task",
      title: "Без ссылки",
      description: "Сохранить без ссылок.",
      tags: ["links"],
      links: ["https://", "https://user:secret@example.com/x", 42],
    }, file, { createdAt: "2026-12-27T10:02" });
    assert.equal("links" in onlyInvalid, false);
    assert.ok(!(await readFile(file, "utf8")).includes("Ссылки: https://"));
    for (const bad of ["../evil.png", "assets/../evil.png", "/abs/file.png", "assets/sub/file.png", 42]) {
      await assert.rejects(appendTask({
        slug: "bad",
        title: "Плохо",
        description: "Нельзя.",
        attachments: [bad],
      }, file), /Недопустимый путь вложения/);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
