import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import http from "node:http";
import { access, writeFile } from "node:fs/promises";

import { extractSingleHttpUrl, readClipboardText, readClipboardImage, UserError } from "../app/nuka/inputs/argument.mjs";
import { htmlToMarkdown } from "../app/nuka/inputs/convert.mjs";
import {
  isPublicAddress,
  validateHttpUrl,
  fetchPageAsMarkdown,
  fetchMediaFromUrl,
  requestPinned,
  convertWithDeadline,
  MAX_BODY_BYTES,
  MAX_MARKDOWN_CHARS,
  MAX_URL_LENGTH,
} from "../app/nuka/inputs/web.mjs";

function fakeRequestFactory(handler) {
  const calls = [];
  const request = (url, options, callback) => {
    calls.push({ url, options });
    const req = new EventEmitter();
    req.destroy = () => { req.destroyed = true; };
    req.end = () => {
      const spec = handler(url, options, calls.length) ?? {};
      if (spec.hang) return;
      const res = new EventEmitter();
      res.statusCode = spec.status ?? 200;
      res.headers = spec.headers ?? {};
      res.destroy = () => { res.destroyed = true; };
      res.resume = () => {};
      process.nextTick(() => {
        callback(res);
        for (const chunk of spec.chunks ?? (spec.body !== undefined ? [spec.body] : [])) {
          res.emit("data", Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        if (!spec.noEnd) res.emit("end");
      });
    };
    return req;
  };
  request.calls = calls;
  return request;
}

const publicDns = async () => [{ address: "93.184.216.34", family: 4 }];
const REAL_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/l5x5WQAAAABJRU5ErkJggg==", "base64");
const REAL_PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n", "latin1");
const htmlFixture = `<!doctype html><html><body><nav>Меню сайта</nav>
<main><article><h1>Заголовок</h1><p>Привет <strong>мир</strong>.</p>
<pre><code>const x = 1;</code></pre><img src="x.png"><script>alert('bad')</script></article></main>
<footer>Подвал</footer></body></html>`;

test("extractSingleHttpUrl accepts exactly one trimmed http(s) URL", () => {
  for (const text of ["https://example.com/a?b=1", "  http://example.com  ", "https://example.com:443/path#x"]) {
    const url = extractSingleHttpUrl(text);
    assert.ok(url instanceof URL, text);
  }
  for (const text of ["", "   ", "example.com", "ftp://example.com", "https://a.example https://b.example", "https://a.example\nhttps://b.example", "see https://example.com", "https://example.com/a b", "a".repeat(4097)]) {
    assert.equal(extractSingleHttpUrl(text), null, JSON.stringify(text).slice(0, 80));
  }
  // Overlong single URLs must still be classified as URLs so they are rejected locally, never sent to a model as text.
  const longUrl = `https://example.com/?q=${"a".repeat(MAX_URL_LENGTH + 10)}`;
  assert.ok(extractSingleHttpUrl(longUrl) instanceof URL);
  assert.throws(() => validateHttpUrl(longUrl), error => error instanceof UserError && error.message === "Ссылка слишком длинная.");
});

test("readClipboardText uses fixed PowerShell command, normalizes output and hides details on failures", async () => {
  let seen = null;
  const result = await readClipboardText({
    runCommand: async (command, args, options) => {
      seen = { command, args, options };
      return { stdout: "  Привет\r\nмир\u0000  " };
    },
  });
  assert.equal(result, "Привет\nмир");
  assert.equal(seen.command, "pwsh");
  assert.ok(seen.args.some(arg => arg.includes("Get-Clipboard -Raw")));
  assert.equal(seen.options.timeout, 1500);
  assert.equal(seen.options.maxBuffer, 1_100_000);
  await assert.rejects(readClipboardText({ runCommand: async () => ({ stdout: " \r\n " }) }), error => error instanceof UserError && error.message === "Буфер обмена пуст.");
  await assert.rejects(readClipboardText({ runCommand: async () => { throw new Error("private clipboard text"); } }), error => error instanceof UserError && error.message === "Не удалось прочитать буфер обмена." && !error.message.includes("private"));
});

test("readClipboardImage reads bitmap PNG bytes from a private temp file and hides failures", async () => {
  let seen = null;
  let copiedPath = "";
  const result = await readClipboardImage({
    runCommand: async (command, args, options) => {
      seen = { command, args, options };
      copiedPath = options.env.NUKA_CLIPBOARD_IMAGE_PATH;
      await writeFile(copiedPath, Buffer.from("PNGDATA"));
      return { stdout: "image" };
    },
  });
  assert.equal(result.toString(), "PNGDATA");
  assert.equal(seen.command, "pwsh");
  assert.ok(seen.args.includes("-Sta"));
  assert.ok(seen.args.some(arg => arg.includes("$ErrorActionPreference = 'Stop'")));
  assert.ok(seen.args.some(arg => arg.includes("GetImage")));
  assert.ok(seen.args.some(arg => arg.includes("NUKA_CLIPBOARD_IMAGE_MAX_PIXELS")));
  assert.ok(seen.options.env.NUKA_CLIPBOARD_IMAGE_MAX_PIXELS.length > 0);
  assert.ok(copiedPath.endsWith("clipboard.png"));
  await assert.rejects(access(copiedPath));
  assert.equal(await readClipboardImage({ runCommand: async () => ({ stdout: "none" }) }), null);
  await assert.rejects(
    readClipboardImage({ runCommand: async () => ({ stdout: "too-large" }) }),
    error => error instanceof UserError && /слишком большое/u.test(error.message),
  );
  await assert.rejects(
    readClipboardImage({ runCommand: async () => ({ stdout: "unexpected-marker" }) }),
    error => error instanceof UserError && /Не удалось прочитать изображение/u.test(error.message),
  );
  await assert.rejects(
    readClipboardImage({
      maxBytes: 4,
      runCommand: async (_command, _args, options) => {
        await writeFile(options.env.NUKA_CLIPBOARD_IMAGE_PATH, Buffer.from("12345"));
        return { stdout: "image" };
      },
    }),
    error => error instanceof UserError && /слишком большое/u.test(error.message),
  );
  await assert.rejects(
    readClipboardImage({ runCommand: async () => { throw new Error("private clipboard image"); } }),
    error => error instanceof UserError && error.message === "Не удалось прочитать изображение из буфера обмена." && !error.message.includes("private"),
  );
});

test("isPublicAddress allows only public unicast IPv4/IPv6, including mapped IPv4 checks", () => {
  for (const address of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "2606:4700:4700::1111", "2001:4860:4860::8888", "::ffff:8.8.8.8"]) {
    assert.equal(isPublicAddress(address), true, address);
  }
  for (const address of ["127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "fc00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "not-an-ip", ""]) {
    assert.equal(isPublicAddress(address), false, address);
  }
});

test("validateHttpUrl rejects unsafe shapes and non-standard ports", () => {
  assert.equal(validateHttpUrl("https://example.com/path").href, "https://example.com/path");
  assert.equal(validateHttpUrl("http://example.com:80/").href, "http://example.com/");
  for (const url of ["ftp://example.com", "file:///C:/x", "https://user:pass@example.com", "https://example.com:8443/", "javascript:alert(1)", "not a url"]) {
    assert.throws(() => validateHttpUrl(url), UserError, url);
  }
});

test("htmlToMarkdown removes page chrome/scripts/images and keeps headings, lists, code", () => {
  const markdown = htmlToMarkdown(htmlFixture);
  assert.match(markdown, /^# Заголовок/m);
  assert.match(markdown, /\*\*мир\*\*/);
  assert.match(markdown, /```/);
  assert.match(markdown, /const x = 1;/);
  assert.doesNotMatch(markdown, /Меню сайта|Подвал|alert|img/i);
  assert.equal(htmlToMarkdown("<html><body><script>bad()</script></body></html>"), "");
});

test("fetchPageAsMarkdown fetches a validated public page once, pins DNS and converts HTML", async () => {
  const request = fakeRequestFactory(() => ({
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    body: htmlFixture,
  }));
  let lookups = 0;
  const markdown = await fetchPageAsMarkdown("https://example.com/doc", {
    resolveHost: async hostname => { lookups++; assert.equal(hostname, "example.com"); return publicDns(); },
    requestImpl: request,
    deadlineAt: Date.now() + 5000,
  });
  assert.match(markdown, /^# Заголовок/m);
  assert.equal(lookups, 1);
  assert.equal(request.calls.length, 1);
  const { url, options } = request.calls[0];
  assert.equal(url.href, "https://example.com/doc");
  assert.equal(options.agent, false);
  assert.equal(options.headers["Accept-Encoding"], "identity");
  const one = await new Promise((resolve, reject) => options.lookup("example.com", {}, (error, address, family) => error ? reject(error) : resolve({ address, family })));
  assert.deepEqual(one, { address: "93.184.216.34", family: 4 });
  const all = await new Promise((resolve, reject) => options.lookup("example.com", { all: true }, (error, records) => error ? reject(error) : resolve(records)));
  assert.deepEqual(all, [{ address: "93.184.216.34", family: 4 }]);
});

test("IPv6 literal URLs strip brackets for DNS validation and pinning", async () => {
  const request = fakeRequestFactory(() => ({ status: 200, headers: { "content-type": "text/plain; charset=utf-8" }, body: "IPv6 ok" }));
  const seenHosts = [];
  const markdown = await fetchPageAsMarkdown("http://[2606:4700:4700::1111]/status", {
    resolveHost: async host => { seenHosts.push(host); return [{ address: "2606:4700:4700::1111", family: 6 }]; },
    requestImpl: request,
  });
  assert.equal(markdown, "IPv6 ok");
  assert.deepEqual(seenHosts, ["2606:4700:4700::1111"]);
  assert.equal(request.calls[0].options.hostname, "2606:4700:4700::1111");
  assert.equal(request.calls[0].options.headers.Host, "[2606:4700:4700::1111]");
});

test("fetchMediaFromUrl downloads allowed media with pinned DNS and rejects non-media/oversized/SVG responses", async () => {
  const png = fakeRequestFactory(() => ({
    status: 200,
    headers: { "content-type": "image/png; charset=binary" },
    body: REAL_PNG,
  }));
  const result = await fetchMediaFromUrl("https://example.com/photo", {
    resolveHost: async () => [{ address: "93.184.216.34", family: 4 }],
    requestImpl: png,
    deadlineAt: Date.now() + 5000,
  });
  assert.equal(result.contentType, "image/png");
  assert.equal(result.sourceUrl, "https://example.com/photo");
  assert.deepEqual(result.buffer, REAL_PNG);
  assert.equal(png.calls.length, 1);
  assert.match(png.calls[0].options.headers.Accept, /image\/\*/u);

  const redirected = fakeRequestFactory((url) => url.pathname === "/start"
    ? { status: 302, headers: { location: "/doc.pdf" } }
    : { status: 200, headers: { "content-type": "application/pdf" }, body: REAL_PDF });
  const pdf = await fetchMediaFromUrl("https://example.com/start", {
    resolveHost: publicDns,
    requestImpl: redirected,
    deadlineAt: Date.now() + 5000,
  });
  assert.equal(pdf.contentType, "application/pdf");
  assert.deepEqual(pdf.buffer, REAL_PDF);
  assert.equal(redirected.calls.length, 2);

  for (const [headers, pattern] of [
    [{ "content-type": "text/html; charset=utf-8" }, /не ведёт на изображение/u],
    [{ "content-type": "image/svg+xml" }, /не ведёт на изображение/u],
    [{ "content-type": "image/png", "content-length": String(16 * 1024 * 1024) }, /слишком большой/u],
    [{ "content-type": "application/pdf", "content-length": String(26 * 1024 * 1024) }, /слишком большой/u],
  ]) {
    const request = fakeRequestFactory(() => ({ status: 200, headers, body: "nope" }));
    await assert.rejects(fetchMediaFromUrl("https://example.com/media", {
      resolveHost: publicDns,
      requestImpl: request,
      deadlineAt: Date.now() + 5000,
    }), pattern);
  }
  const mismatched = fakeRequestFactory(() => ({
    status: 200,
    headers: { "content-type": "image/png" },
    body: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"),
  }));
  await assert.rejects(fetchMediaFromUrl("https://example.com/media", {
    resolveHost: publicDns,
    requestImpl: mismatched,
    deadlineAt: Date.now() + 5000,
  }), /не соответствует типу/u);
  const partial = fakeRequestFactory(() => ({
    status: 200,
    headers: { "content-type": "image/png", "content-length": String(REAL_PNG.length + 10) },
    body: REAL_PNG,
  }));
  await assert.rejects(fetchMediaFromUrl("https://example.com/media", {
    resolveHost: publicDns,
    requestImpl: partial,
    deadlineAt: Date.now() + 5000,
  }), /не полностью/u);
  const partial206 = fakeRequestFactory(() => ({
    status: 206,
    headers: { "content-type": "image/png", "content-range": "bytes 0-10/100" },
    body: REAL_PNG,
  }));
  await assert.rejects(fetchMediaFromUrl("https://example.com/media", {
    resolveHost: publicDns,
    requestImpl: partial206,
    deadlineAt: Date.now() + 5000,
  }), /неполный ответ/u);
  const htmlAsPdf = fakeRequestFactory(() => ({
    status: 200,
    headers: { "content-type": "application/pdf" },
    body: Buffer.from("<html><body>%PDF-1.4 not a pdf</body></html>", "latin1"),
  }));
  await assert.rejects(fetchMediaFromUrl("https://example.com/media.pdf", {
    resolveHost: publicDns,
    requestImpl: htmlAsPdf,
    deadlineAt: Date.now() + 5000,
  }), /не соответствует типу/u);

  const downgrade = fakeRequestFactory(() => ({ status: 302, headers: { location: "http://example.com/a.png" } }));
  await assert.rejects(fetchMediaFromUrl("https://example.com/a.png", {
    resolveHost: publicDns,
    requestImpl: downgrade,
    deadlineAt: Date.now() + 5000,
  }), /небезопасный адрес/);
  const local = fakeRequestFactory(() => ({ status: 200, headers: { "content-type": "image/png" }, body: "x" }));
  await assert.rejects(fetchMediaFromUrl("https://example.com/a.png", {
    resolveHost: async () => [{ address: "127.0.0.1", family: 4 }],
    requestImpl: local,
    deadlineAt: Date.now() + 5000,
  }), /недопустимый или внутренний адрес/);
  assert.equal(local.calls.length, 0);
});

test("redirects are manual, re-resolved, limited to three and may not downgrade HTTPS", async () => {
  let n = 0;
  const request = fakeRequestFactory(() => {
    n++;
    return n === 1
      ? { status: 302, headers: { location: "/next" } }
      : { status: 200, headers: { "content-type": "text/plain; charset=utf-8" }, body: "Следующая страница" };
  });
  const hosts = [];
  const markdown = await fetchPageAsMarkdown("https://example.com/start", {
    resolveHost: async host => { hosts.push(host); return publicDns(); },
    requestImpl: request,
  });
  assert.equal(markdown, "Следующая страница");
  assert.deepEqual(hosts, ["example.com", "example.com"]);
  assert.equal(request.calls[1].url.pathname, "/next");

  const tooMany = fakeRequestFactory(() => ({ status: 302, headers: { location: "/again" } }));
  await assert.rejects(fetchPageAsMarkdown("https://example.com/", { resolveHost: publicDns, requestImpl: tooMany }), /Слишком много перенаправлений/);
  assert.equal(tooMany.calls.length, 4);

  const downgrade = fakeRequestFactory(() => ({ status: 302, headers: { location: "http://example.com/plain" } }));
  await assert.rejects(fetchPageAsMarkdown("https://example.com/", { resolveHost: publicDns, requestImpl: downgrade }), /небезопасный адрес/);
  assert.equal(downgrade.calls.length, 1);
});

test("private, mixed, rebinding-style DNS and redirect-to-local targets are rejected before requests", async () => {
  for (const records of [
    [{ address: "127.0.0.1", family: 4 }],
    [{ address: "10.0.0.5", family: 4 }],
    [{ address: "169.254.169.254", family: 4 }],
    [{ address: "93.184.216.34", family: 4 }, { address: "127.0.0.1", family: 4 }],
    [{ address: "::1", family: 6 }],
    [],
  ]) {
    const request = fakeRequestFactory(() => ({ status: 200, headers: { "content-type": "text/plain" }, body: "must not load" }));
    await assert.rejects(fetchPageAsMarkdown("https://example.com/", { resolveHost: async () => records, requestImpl: request }), UserError);
    assert.equal(request.calls.length, 0);
  }
  const redirectToLocal = fakeRequestFactory(() => ({ status: 302, headers: { location: "https://internal.example/secret" } }));
  await assert.rejects(fetchPageAsMarkdown("https://example.com/", {
    resolveHost: async host => host === "internal.example" ? [{ address: "127.0.0.1", family: 4 }] : publicDns(),
    requestImpl: redirectToLocal,
  }), /недопустимый или внутренний адрес/);
  assert.equal(redirectToLocal.calls.length, 1);
});

test("HTML conversion is cancellable and obeys the remaining deadline", async () => {
  const started = Date.now();
  await assert.rejects(convertWithDeadline("<main><p>Текст</p></main>", Date.now() + 5), error => error instanceof UserError && /не ответил вовремя/.test(error.message));
  assert.ok(Date.now() - started < 1000);
  const markdown = await convertWithDeadline("<main><h1>Заголовок</h1><p>Текст</p></main>", Date.now() + 3000);
  assert.match(markdown, /^# Заголовок/m);
  await assert.rejects(convertWithDeadline("<p>x</p>", Date.now() - 1), /не ответил вовремя/);
});

test("a stalled DNS resolver shares the fetch deadline and makes zero HTTP requests", async () => {
  let requests = 0;
  const started = Date.now();
  await assert.rejects(fetchPageAsMarkdown("https://example.com/", {
    resolveHost: () => new Promise(() => {}),
    requestImpl: () => { requests++; throw new Error("must not connect"); },
    deadlineAt: Date.now() + 60,
  }), /не ответил вовремя/);
  assert.equal(requests, 0);
  assert.ok(Date.now() - started < 600);
});

test("the real HTTP adapter connects to the pinned IP even when hostname is not resolvable, with no external traffic", async () => {
  let hits = 0;
  const server = http.createServer((_request, response) => {
    hits++;
    response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    response.end("pinned ok");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address();
    const url = new URL(`http://pinned-test.invalid:${port}/probe`);
    const result = await requestPinned(url, { address: "127.0.0.1", family: 4 }, Date.now() + 2000);
    assert.equal(result.status, 200);
    assert.equal(result.body.toString("utf8"), "pinned ok");
    assert.equal(hits, 1);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test("unsupported types, empty content, size limits and timeouts fail locally without model fallback", async () => {
  const cases = [
    [{ status: 200, headers: { "content-type": "application/pdf" }, body: "%PDF" }, /не является текстом/],
    [{ status: 404, headers: { "content-type": "text/html" }, body: "no" }, /вернул ошибку/],
    [{ status: 200, headers: { "content-type": "text/html" }, body: "<html><body><script>bad()</script></body></html>" }, /не найден текст/],
    [{ status: 200, headers: { "content-type": "text/plain; charset=utf-8" }, body: "а".repeat(MAX_MARKDOWN_CHARS + 1) }, /слишком большая для голосовой/],
    [{ status: 200, headers: { "content-type": "text/plain", "content-length": String(MAX_BODY_BYTES + 1) } }, /слишком большая/],
    [{ status: 200, headers: { "content-type": "text/plain; charset=utf-8" }, chunks: [Buffer.alloc(1024 * 1024), Buffer.alloc(1024 * 1024), Buffer.alloc(10)] }, /слишком большая/],
    [{ status: 200, headers: { "content-type": "text/plain" }, noEnd: true }, /не ответил вовремя/],
  ];
  for (const [spec, pattern] of cases) {
    const request = fakeRequestFactory(() => spec);
    const deadlineAt = spec.noEnd ? Date.now() + 60 : Date.now() + 2500;
    await assert.rejects(fetchPageAsMarkdown("https://example.com/", { resolveHost: publicDns, requestImpl: request, deadlineAt }), pattern);
  }
});
