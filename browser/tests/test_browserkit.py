"""BrowserKit behavior tests. Only owned loopback fixtures; no personal Chrome profiles."""

from __future__ import annotations

import asyncio
import base64
import contextlib
import errno
import io
import json
import os
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path
from unittest import mock

from aiohttp import web

PROJECT = Path(__file__).resolve().parents[1]
SOURCE = PROJECT / "src" / "python"
if str(SOURCE) not in sys.path:
    sys.path.insert(0, str(SOURCE))

import browserkit as bk

PAGE = (
    """<!doctype html><html><head><title>BrowserKit fixture</title>
<style>
body { margin: 0; }
.off { display: none; }
@media (max-width: 600px) {
  #wide { width: 650px; height: 20px; }
  .off { display: block; position: fixed; left: 500px; width: 100px; height: 8px; }
}
</style></head><body>
<button id="go">Go</button><button id="noop">No-op</button>
<div id="wide">Wide content</div>
<div style="display:none"><div>Hidden submenu</div></div>
<button id="drawer-toggle">Toggle drawer</button>
<div id="drawer" style="display:none;position:fixed;left:500px;top:0;width:100px;height:20px">Drawer content</div>
"""
    + "".join(f'<div class="off">off {i}</div>' for i in range(30))
    + """
<div style="height:0;overflow:hidden">Collapsed label</div>
<form id="lead"><input id="name"><button id="submit" type="button">Send</button></form><div id="result"></div>
<button id="open-popup" type="button">Popup</button>
<input id="attachment" type="file"><button id="send-attachment" type="button">Upload</button>
<a id="download-link" href="/download" download="fixture.txt">Download</a>
<script>
const params = new URLSearchParams(location.search);
const mode = params.get('mode');
const loadUrl = '/api/data?phase=load' + (mode === 'noop' ? '&hold=1' : '') +
      (params.has('redirect') ? '&redirect=1' : '') +
      (params.has('denyasset') ? '&denyasset=1' : '');
if (params.has('sync_load')) {
  const load = new XMLHttpRequest();
  load.open('GET', loadUrl, false);
  load.send();
} else {
  fetch(loadUrl, {cache: 'no-store'});
}
const go = document.getElementById('go');
go.addEventListener('click', async () => {
  if (mode === 'image') {
    window.img = new Image();
    window.img.src = '/api/data?image=1';
  } else if (mode === 'redirect') {
    fetch('/api/redirect');
  } else if (mode === 'post') {
    fetch('/api/data?phase=action', {method:'POST', body:'fixture-payload'});
  } else if (mode === 'enable') {
    fetch('/api/unrelated', {cache: 'no-store'});
  } else if (mode === 'wrongstatus') {
    fetch('/api/data?phase=action&code=500', {method:'POST', body:'fixture-payload', cache: 'no-store'});
  } else if (mode === 'denied') {
    fetch('/api/data?phase=action&code=403', {cache: 'no-store'});
  } else if (mode === 'denyok') {
    await fetch('/api/data?phase=action&code=403', {cache: 'no-store'});
    await fetch('/api/data?phase=action', {cache: 'no-store'});
  } else if (mode === 'late') {
    fetch('/api/data?phase=action&delay=0.24', {cache: 'no-store'});
    setTimeout(() => { const end = Date.now() + 300; while (Date.now() < end) {} }, 80);
  } else if (mode === 'navfetch') {
    fetch('/api/data?phase=action&code=403', {cache: 'no-store'})
      .then(() => { location.href = '/popup'; });
  } else if (mode === 'navxhr') {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', '/api/data?phase=action&code=403&xhr=1');
    xhr.onload = () => { location.href = '/popup'; };
    xhr.send();
  } else if (mode === 'bindingprobe') {
    const leaked = Object.getOwnPropertyNames(window)
      .filter(name => name.startsWith('__browserkit')).join(',');
    fetch('/api/data?phase=action&leaked=' + encodeURIComponent(leaked),
          {cache: 'no-store'});
  } else if (mode !== 'noop' && mode !== 'windowxhr') {
    fetch('/api/data?phase=action', {cache: 'no-store'});
  }
});
if (mode === 'windowxhr') {
  window.addEventListener('click', (event) => {
    if (event.target && event.target.id === 'go') {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', '/api/data?phase=action&sync=1&delay=0.08', false);
      xhr.send();
    }
  }, true);
}
if (mode === 'enable') {
  go.disabled = true;
  setTimeout(() => {
    document.body.dispatchEvent(new MouseEvent('click', {bubbles: true}));
    fetch('/api/data?phase=load&enable=1', {cache: 'no-store'}).then(() => { go.disabled = false; });
  }, 250);
}
if (mode === 'stopprop') {
  window.addEventListener('click', (event) => {
    if (event.target && event.target.id === 'go') {
      event.stopImmediatePropagation();
      if (params.has('clear')) performance.clearMarks();
      fetch('/api/data?phase=action' + (params.has('denied') ? '&code=403' : ''), {cache: 'no-store'});
    }
  }, true);
}
if (mode === 'noop') {
  document.getElementById('noop').addEventListener('click', () => {
    fetch('/api/release-load', {cache: 'no-store'});
  });
}
if (mode === 'drawer') {
  document.getElementById('drawer-toggle').addEventListener('click', () => {
    document.getElementById('drawer').style.display = 'block';
  });
}
if (mode === 'form') {
  document.getElementById('submit').addEventListener('click', async () => {
    const response = await fetch('/api/form', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({name: document.getElementById('name').value}),
    });
    const data = await response.json();
    document.getElementById('result').textContent = data.name;
    document.title = data.name;
  });
}
if (mode === 'popup') {
  document.getElementById('open-popup').addEventListener('click', () => {
    window.open('/popup', '_blank');
  });
}
if (mode === 'upload') {
  document.getElementById('send-attachment').addEventListener('click', async () => {
    const input = document.getElementById('attachment');
    if (!input.files.length) return;
    const response = await fetch('/api/upload', {
      method: 'POST', headers: {'Content-Type': 'application/octet-stream'},
      body: await input.files[0].arrayBuffer(),
    });
    document.getElementById('result').textContent = await response.text();
  });
}
const socket = new WebSocket(`ws://${location.host}/ws`);
socket.onopen = () => socket.send('hello-fixture');
socket.onerror = () => {};
if (params.has('defect') && window.innerWidth <= 600) {
  for (let i = 0; i < 51; i++) console.error('audit-fixture-console-' + i);
  setTimeout(() => { throw new Error('audit-fixture-uncaught'); }, 0);
}
if (mode === 'passive') {
  Promise.all([
    fetch('/api/data?phase=load&passive=1', {
      method: 'POST', body: 'passive-payload', cache: 'no-store'
    }).then((response) => response.status),
    new Promise((resolve, reject) => {
      socket.addEventListener('message', (event) => {
        if (event.data === 'echo:passive') resolve(event.data);
      });
      socket.addEventListener('error', reject);
      if (socket.readyState === WebSocket.OPEN) socket.send('passive');
      else socket.addEventListener('open', () => socket.send('passive'));
    }),
  ]).then(([status, echo]) => {
    if (status === 200 && echo === 'echo:passive') {
      document.documentElement.dataset.passiveReady = 'yes';
    }
  });
}
document.title = navigator.language;
</script></body></html>"""
)


class FixtureServer:
    def __init__(self):
        self.pages = 0
        self.seen_requests = []
        self.form_values = []
        self.form_status = 200
        self.native_requests = []
        self.uploads = []
        self.release_load = None
        self.blocking_release = None
        self.blocking_arrivals = None

    async def start(self):
        self.release_load = asyncio.Event()
        self.blocking_release = asyncio.Event()
        self.blocking_arrivals = asyncio.Queue()
        app = web.Application()
        app.router.add_get("/", self.page)
        app.router.add_get("/api/data", self.data)
        app.router.add_post("/api/data", self.data)
        app.router.add_post("/api/form", self.form)
        app.router.add_post("/api/upload", self.upload)
        app.router.add_get("/download", self.download)
        app.router.add_get("/popup", self.popup)
        app.router.add_get("/start", self.start_redirect)
        app.router.add_get("/native", self.native_page)
        app.router.add_post("/native-submit", self.native_submit)
        app.router.add_get("/native-done", self.native_done)
        app.router.add_get("/api/redirect", self.redirect)
        app.router.add_get("/api/release-load", self.release_load_response)
        app.router.add_get("/api/unrelated", self.unrelated)
        app.router.add_get("/ws", self.websocket)
        self.runner = web.AppRunner(app)
        await self.runner.setup()
        self.site = web.TCPSite(self.runner, "127.0.0.1", 0)
        await self.site.start()
        self.port = self.site._server.sockets[0].getsockname()[1]
        return f"http://127.0.0.1:{self.port}"

    async def stop(self):
        self.release_load.set()
        self.blocking_release.set()
        await self.runner.cleanup()

    async def wait_for_blocking_arrival(self):
        await self.blocking_arrivals.get()

    async def page(self, request):
        self.pages += 1
        if request.query.get("waitdeny") == "1":
            return web.Response(
                text="<title>Waiting</title><script>"
                "setTimeout(() => location.replace('/?deny=403&mode=post'), 100)"
                "</script>",
                content_type="text/html",
            )
        if request.query.get("roundtrip") == "1":
            return web.Response(
                text="<title>Start</title><script>"
                "setTimeout(() => location.replace('/?deny=403&return=1'), 50)"
                "</script>",
                content_type="text/html",
            )
        if request.query.get("deny") == "403" and request.query.get("return") == "1":
            return web.Response(
                status=403,
                text="<title>Denied</title>"
                "<meta http-equiv='refresh' content='0.15;url=/?waitback=1'>",
                content_type="text/html",
            )
        if request.query.get("waitback") == "1":
            return web.Response(
                text="<title>Back</title><p>Back</p>", content_type="text/html"
            )
        if request.query.get("mode") == "invalid-form":
            return web.Response(
                text='<input id="name" type="checkbox">', content_type="text/html"
            )
        status = 403 if request.query.get("deny") == "403" else 200
        return web.Response(text=PAGE, content_type="text/html", status=status)

    async def native_page(self, request):
        case = request.query.get("case", "ok")
        return web.Response(
            text=(
                "<!doctype html><html><head><title>Native form</title></head><body>"
                f'<form method="post" action="/native-submit?case={case}">'
                '<input name="name" value="Ada">'
                '<button id="native-submit" type="submit">Send</button></form>'
                "</body></html>"
            ),
            content_type="text/html",
        )

    async def native_submit(self, request):
        case = request.query.get("case", "ok")
        await request.post()
        self.native_requests.append(("POST", "/native-submit", case))
        if case == "hold":
            try:
                await asyncio.wait_for(self.release_load.wait(), timeout=35)
            except TimeoutError:
                pass
        if case == "redirect":
            raise web.HTTPFound("/native-done")
        status = 403 if case == "denied" else 200
        return web.Response(
            status=status,
            text=f"<title>Native {status}</title><p>done</p>",
            content_type="text/html",
        )

    async def native_done(self, request):
        self.native_requests.append(("GET", "/native-done", "done"))
        return web.Response(
            text="<title>Native done</title><p>done</p>", content_type="text/html"
        )

    async def redirect(self, request):
        raise web.HTTPFound("/api/unrelated")

    async def start_redirect(self, request):
        raise web.HTTPFound("/popup")

    async def data(self, request):
        phase = request.query.get("phase")
        self.seen_requests.append(dict(request.query))
        if phase == "load" and request.query.get("denyasset") == "1":
            return web.json_response({"phase": phase}, status=403)
        if phase == "blocking" and request.query.get("hold") == "1":
            self.blocking_arrivals.put_nowait(None)
            await self.blocking_release.wait()
            return web.json_response({"phase": phase})
        if request.query.get("hold") == "1":
            try:
                await asyncio.wait_for(self.release_load.wait(), timeout=4)
            except TimeoutError:
                pass
        if "delay" in request.query:
            await asyncio.sleep(float(request.query["delay"]))
        if request.query.get("redirect") == "1":
            raise web.HTTPFound("/api/unrelated")
        status = int(request.query.get("code", "200"))
        return web.json_response({"phase": phase}, status=status)

    async def form(self, request):
        payload = await request.json()
        self.form_values.append(payload["name"])
        return web.json_response({"name": payload["name"]}, status=self.form_status)

    async def upload(self, request):
        data = await request.read()
        self.uploads.append(data)
        return web.Response(text=f"received:{len(data)}")

    async def download(self, request):
        return web.Response(
            body=b"download-fixture-content\n",
            content_type="text/plain",
            headers={"Content-Disposition": 'attachment; filename="fixture.txt"'},
        )

    async def popup(self, request):
        return web.Response(
            text="<!doctype html><html><head><title>Popup fixture</title></head>"
            '<body><p id="popup">Popup content</p></body></html>',
            content_type="text/html",
        )

    async def release_load_response(self, request):
        self.seen_requests.append({"release-load": "1"})
        self.release_load.set()
        return web.json_response({"released": True})

    async def unrelated(self, request):
        self.seen_requests.append({"unrelated": "1"})
        return web.json_response({"unrelated": True})

    async def websocket(self, request):
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        async for message in ws:
            if message.type == web.WSMsgType.TEXT:
                await ws.send_str(f"echo:{message.data}")
        return ws


class UnitTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="bk-unit-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.patch = contextlib.ExitStack()
        self.addCleanup(self.patch.close)
        self.artifacts = self.tmp / "root" / "artifacts"
        self.profiles = self.tmp / "root" / "profiles"
        self.patch.enter_context(mock.patch.object(bk, "ROOT", self.tmp / "root"))
        self.patch.enter_context(mock.patch.object(bk, "ARTIFACTS", self.artifacts))
        self.patch.enter_context(mock.patch.object(bk, "PROFILES", self.profiles))

    def test_cli_failure_reports_absolute_fallback_journal_only_without_har(self):
        notes = "Partial API log saved to relative-fallback.api.json"
        error = TimeoutError()
        error.add_note(notes)
        self.assertEqual(
            bk._cli_failure(error),
            {
                "error": "Browser action timed out before completing.",
                "error_type": "TimeoutError",
                "api_log": str(Path.cwd() / "relative-fallback.api.json"),
            },
        )
        for ordered_notes in (
            ("HAR saved to requested.har", notes),
            (notes, "HAR saved to requested.har"),
        ):
            with self.subTest(ordered_notes=ordered_notes):
                error = TimeoutError()
                for note in ordered_notes:
                    error.add_note(note)
                self.assertEqual(
                    bk._cli_failure(error),
                    {
                        "error": "Browser action timed out before completing.",
                        "error_type": "TimeoutError",
                        "har": "requested.har",
                    },
                )

    def test_default_output_paths_are_unique_and_existing_har_is_preserved(self):
        first = bk._capture_har_path(None, "https://example.test/a")
        second = bk._capture_har_path(None, "https://example.test/b")
        self.assertNotEqual(first, second)
        self.assertNotEqual(first.parent, second.parent)
        self.assertTrue(first.parent.is_dir())
        existing = self.tmp / "explicit.har"
        sidecar = existing.with_suffix(".api.json")
        existing.write_bytes(b"old-har")
        with self.assertRaises(FileExistsError):
            bk._capture_har_path(existing, "https://example.test/")
        self.assertEqual(existing.read_bytes(), b"old-har")
        self.assertFalse(sidecar.exists())
        existing.unlink()
        sidecar.write_text("old-log", encoding="utf-8")
        with self.assertRaises(FileExistsError):
            bk._capture_har_path(existing, "https://example.test/")
        self.assertEqual(sidecar.read_text(encoding="utf-8"), "old-log")
        self.assertFalse(existing.exists())
        partial = self.tmp / "interrupted.partial.api.json"
        partial.write_bytes(b"previous capture")
        with self.assertRaises(FileExistsError):
            bk._capture_har_path(self.tmp / "interrupted.har", "https://example.test/")
        self.assertEqual(partial.read_bytes(), b"previous capture")
        stealth_one = bk._run_dir("stealth", "https://example.com/a")
        stealth_two = bk._run_dir("stealth", "https://example.com/a")
        self.assertNotEqual(stealth_one, stealth_two)
        self.assertEqual(stealth_one.parent, stealth_two.parent)
        self.assertEqual(stealth_one.parent, self.artifacts / "runs")

    def test_skill_python_example_compiles_as_a_script(self):
        documents = [
            PROJECT / "skills" / "browserkit" / "SKILL.md",
            PROJECT / "docs" / "callbacks.md",
            PROJECT / "docs" / "reverse_engineering_api.md",
        ]
        for document in documents:
            text = document.read_text(encoding="utf-8")
            blocks = [part.split("```", 1)[0] for part in text.split("```python\n")[1:]]
            self.assertTrue(blocks, document)
            for index, block in enumerate(blocks):
                compile(
                    textwrap.dedent(block), f"{document.name} example {index}", "exec"
                )

    def test_cli_json_output_is_ascii_safe_for_non_cp1251_titles(self):
        value = {"title": "München — Königssee — 测试", "status": 200}
        with contextlib.redirect_stdout(io.StringIO()) as out:
            bk._print_json(value)
        self.assertTrue(out.getvalue().isascii())
        self.assertEqual(json.loads(out.getvalue()), value)

    def test_cli_json_output_is_compact_single_line_ascii_json(self):
        value = {
            "title": "München — 测试",
            "status": 200,
            "items": [{"first": 1, "second": None}, "tail"],
            "empty": {},
        }
        with contextlib.redirect_stdout(io.StringIO()) as out:
            bk._print_json(value)
        text = out.getvalue()
        self.assertTrue(text.isascii())
        self.assertEqual(
            text, json.dumps(value, ensure_ascii=True, separators=(",", ":")) + "\n"
        )
        self.assertEqual(text.count("\n"), 1)
        parsed = json.loads(text)
        self.assertEqual(parsed, value)
        self.assertEqual(list(parsed), list(value))

    def test_cli_help_has_no_credential_proxy_syntax(self):
        for argv in (["--help"], ["--mode", "stealth", "--help"]):
            with (
                self.subTest(argv=argv),
                contextlib.redirect_stdout(io.StringIO()) as out,
            ):
                with self.assertRaises(SystemExit) as caught:
                    bk.parse_args(argv)
                self.assertEqual(caught.exception.code, 0)
                text = out.getvalue()
                self.assertIn("--proxy", text)
                for flag in (
                    "--mode",
                    "--url",
                    "--headed",
                    "--duration",
                    "--har",
                    "--profile",
                    "--source",
                    "--target",
                    "--click",
                    "--expect-response",
                    "--expect-status",
                    "--viewports",
                    "--proxy",
                    "--wait",
                ):
                    self.assertIn(flag, text)
                lowered = text.lower()
                for banned in ("user:pass", "pass@", "password", "@"):
                    self.assertNotIn(banned, lowered)

    def test_invalid_url_is_rejected_before_launch_or_output(self):
        for call in (
            lambda: asyncio.run(bk.capture_api_and_ws("not-a-url")),
            lambda: asyncio.run(bk.audit_layout("ftp://example.test/", [(390, 844)])),
            lambda: asyncio.run(bk.stealth_fetch("")),
        ):
            with self.subTest(call=call), self.assertRaises(ValueError):
                call()
        self.assertFalse(self.artifacts.exists())

    def test_viewports_are_validated_before_launch(self):
        self.assertEqual(
            bk._parse_viewports("1440X900, 390x844"), [(1440, 900), (390, 844)]
        )
        for bad in (
            "",
            "bad",
            "1920",
            "1920x",
            "99x844",
            "1920x10001",
            "1920x1080,",
            "390x844,390X844",
        ):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                bk._parse_viewports(bad)
        for bad in (
            [],
            [(0, 844)],
            [(390, 844, 1)],
            [("390", "844")],
            [(390, 844), (390, 844)],
        ):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                asyncio.run(bk.audit_layout("http://127.0.0.1:1/", bad))
        with self.assertRaises(ValueError):
            asyncio.run(bk.audit_layout("http://127.0.0.1:1/", action="not-callable"))
        self.assertFalse(self.artifacts.exists())

    def test_unicode_hosts_accept_composed_and_combining_forms(self):
        self.assertEqual(
            bk._validate_url("https://cafe\u0301.example/"),
            "https://cafe\u0301.example/",
        )
        self.assertEqual(bk._validate_url("https://пример.рф/"), "https://пример.рф/")
        self.assertEqual(
            bk._proxy_dict("http://cafe\u0301.example:8080"),
            {"server": "http://cafe\u0301.example:8080"},
        )

    def test_ipv6_proxy_keeps_brackets_and_hides_credentials_from_server(self):
        self.assertEqual(
            bk._proxy_dict("socks5://[2001:db8::1]:1080"),
            {"server": "socks5://[2001:db8::1]:1080"},
        )
        proxy = bk._proxy_dict("http://user:p%40ss@[::1]:8080")
        self.assertEqual(proxy["server"], "http://[::1]:8080")
        self.assertEqual((proxy["username"], proxy["password"]), ("user", "p@ss"))

    def test_cli_reports_bad_input_without_traceback(self):
        script = str(SOURCE / "browserkit.py")
        cases = [
            (
                [
                    "--mode",
                    "audit",
                    "--url",
                    "http://127.0.0.1:1/",
                    "--viewports",
                    "bad",
                ],
                "invalid viewports",
            ),
            (["--mode", "audit", "--url", "not-a-url"], "http(s) URL"),
            (["--mode", "audit", "--url", "http://bad|host:8080"], "http(s) URL"),
            (
                [
                    "--mode",
                    "capture",
                    "--url",
                    "http://127.0.0.1:1/",
                    "--expect-response",
                    "/api/data",
                ],
                "requires --click",
            ),
            (
                [
                    "--mode",
                    "capture",
                    "--url",
                    "http://127.0.0.1:1/",
                    "--click",
                    "#go",
                    "--expect-status",
                    "99",
                ],
                "HTTP status",
            ),
        ]
        for args, expected in cases:
            with self.subTest(args=args):
                result = subprocess.run(
                    [sys.executable, "-I", "-B", script, *args],
                    cwd=self.tmp,
                    capture_output=True,
                    text=True,
                    timeout=15,
                    check=False,
                )
                self.assertEqual(result.returncode, 2)
                self.assertNotIn("Traceback", result.stderr)
                self.assertIn(expected, result.stderr)

    def test_browser_windows_require_explicit_opt_in(self):
        url = "http://127.0.0.1/"
        (self.profiles / "chrome_work" / "Default").mkdir(parents=True)
        launch_cases = [
            ("capture", [], "patchright.async_api.BrowserType.launch"),
            (
                "capture",
                ["--profile"],
                "patchright.async_api.BrowserType.launch_persistent_context",
            ),
            ("audit", [], "patchright.async_api.BrowserType.launch"),
            ("stealth", [], "camoucat.AsyncCamoucat"),
        ]
        for mode, extras, target in launch_cases:
            for options, headless in [([], True), (["--headed"], False)]:
                with (
                    self.subTest(mode=mode, extras=extras, options=options),
                    mock.patch(
                        target, side_effect=RuntimeError("launch intercepted")
                    ) as launch,
                ):
                    args = bk.parse_args(
                        ["--mode", mode, "--url", url, *extras, *options]
                    )
                    with self.assertRaisesRegex(RuntimeError, "launch intercepted"):
                        bk._run_cli(args)
                    launch.assert_called_once()
                    self.assertIs(launch.call_args.kwargs["headless"], headless)
            with (
                self.subTest(mode=mode, extras=extras, abbreviated=True),
                mock.patch(
                    target, side_effect=AssertionError("launch must not run")
                ) as launch,
                contextlib.redirect_stderr(io.StringIO()) as err,
            ):
                with self.assertRaises(SystemExit) as caught:
                    bk.parse_args(["--mode", mode, "--url", url, *extras, "--head"])
                self.assertEqual(caught.exception.code, 2)
                self.assertIn("Invalid command arguments", err.getvalue())
                launch.assert_not_called()
        for argv in (
            ["--mode", "clone-profile", "--headed"],
            ["--mode", "clone-profile", "--head"],
        ):
            with (
                self.subTest(argv=argv),
                contextlib.redirect_stderr(io.StringIO()),
                self.assertRaises(SystemExit) as caught,
            ):
                bk.parse_args(argv)
            self.assertEqual(caught.exception.code, 2)

    def test_python_entries_reject_bad_headed_and_blank_selectors_before_io(self):
        url = "http://127.0.0.1/"
        targets = (
            "patchright.async_api.BrowserType.launch",
            "patchright.async_api.BrowserType.launch_persistent_context",
            "camoucat.AsyncCamoucat",
        )
        with contextlib.ExitStack() as stack:
            launches = [
                stack.enter_context(
                    mock.patch(
                        target, side_effect=AssertionError("launch must not run")
                    )
                )
                for target in targets
            ]
            for bad in ("false", "true", 0, 1, None, ["yes"]):
                calls = (
                    lambda bad=bad: asyncio.run(bk.capture_api_and_ws(url, headed=bad)),
                    lambda bad=bad: asyncio.run(
                        bk.capture_api_and_ws(url, headed=bad, use_profile=True)
                    ),
                    lambda bad=bad: asyncio.run(
                        bk.capture_api_and_ws(url, click="#go", headed=bad)
                    ),
                    lambda bad=bad: asyncio.run(
                        bk.audit_layout(url, [(390, 844)], headed=bad)
                    ),
                    lambda bad=bad: asyncio.run(bk.stealth_fetch(url, headed=bad)),
                )
                for call in calls:
                    with self.subTest(bad=bad, call=call), self.assertRaises(TypeError):
                        call()
            for selector in ("", "   ", "\t\n"):
                for kwargs in (
                    {"click": selector},
                    {"click": selector, "expect_response": "/api/data"},
                    {"click": selector, "har_path": self.tmp / "unused.har"},
                ):
                    with (
                        self.subTest(selector=selector, kwargs=kwargs),
                        self.assertRaises(ValueError),
                    ):
                        asyncio.run(bk.capture_api_and_ws(url, 0, **kwargs))
            for launch in launches:
                launch.assert_not_called()
        self.assertFalse(self.artifacts.exists())
        self.assertFalse((self.tmp / "unused.har").exists())

    def test_selector_rechecks_denial_after_arming_before_click(self):
        async def run():
            root = mock.Mock()
            element = mock.Mock()
            element.click = mock.AsyncMock()
            root.wait_for_selector = mock.AsyncMock(return_value=element)
            page = mock.Mock()
            page.evaluate_handle = mock.AsyncMock(return_value=root)
            document = mock.Mock(page=page, denied=False)

            async def arm():
                await asyncio.sleep(0)
                document.denied = True

            watcher = mock.Mock()
            watcher.capture_document = mock.Mock()
            watcher.arm = mock.AsyncMock(side_effect=arm)
            watcher.wait = mock.AsyncMock(return_value=123.5)
            result = await bk._click_selector(document, "#go", 0, watcher)
            return result, element, watcher

        result, element, watcher = asyncio.run(run())
        self.assertEqual(result, (None, True))
        watcher.capture_document.assert_called_once_with()
        watcher.arm.assert_awaited_once_with()
        element.click.assert_not_awaited()
        watcher.wait.assert_not_awaited()

    def test_click_watcher_arms_only_the_captured_original_document(self):
        class FakeContextLost(RuntimeError):
            pass

        class FakeCdp:
            def __init__(self, lost=False):
                self.handlers = {}
                self.sent = []
                self.lost = lost

            def on(self, event, handler):
                self.handlers[event] = handler

            async def send(self, method, params=None):
                self.sent.append((method, params))
                if method == "Page.getFrameTree":
                    return {"frameTree": {"frame": {"id": "MAIN"}}}
                if method == "Runtime.evaluate" and self.lost:
                    raise FakeContextLost("context destroyed")
                return {}

        def prepare(cdp):
            watcher = bk._ClickWatcher(cdp)
            asyncio.run(watcher.attach())

            def created(context_id, frame="MAIN"):
                cdp.handlers["Runtime.executionContextCreated"](
                    {
                        "context": {
                            "name": watcher.world,
                            "id": context_id,
                            "auxData": {"frameId": frame},
                        }
                    }
                )

            created(7)
            return watcher, created

        cdp = FakeCdp()
        watcher, created = prepare(cdp)
        created(8, "CHILD")
        watcher.capture_document()
        asyncio.run(watcher.arm())
        evaluate = next(
            params for method, params in cdp.sent if method == "Runtime.evaluate"
        )
        self.assertEqual(evaluate["contextId"], 7)

        cdp = FakeCdp()
        watcher, created = prepare(cdp)
        watcher.capture_document()
        created(9)
        with self.assertRaisesRegex(RuntimeError, "unavailable or changed"):
            asyncio.run(watcher.arm())
        self.assertNotIn("Runtime.evaluate", [method for method, _ in cdp.sent])

        cdp = FakeCdp(lost=True)
        watcher, _ = prepare(cdp)
        watcher.capture_document()
        with self.assertRaises(FakeContextLost):
            asyncio.run(watcher.arm())

    def test_click_binding_accepts_only_first_notification_from_armed_context(self):
        async def run():
            watcher = bk._ClickWatcher(None)
            watcher._armed_context = 7
            watcher._on_binding(
                {
                    "name": watcher.binding,
                    "executionContextId": 8,
                    "payload": "10.0",
                }
            )
            self.assertIsNone(watcher._timestamp)
            self.assertFalse(watcher._received.is_set())
            watcher._on_binding(
                {
                    "name": watcher.binding,
                    "executionContextId": 7,
                    "payload": "12.5",
                }
            )
            self.assertEqual(watcher._timestamp, 12.5)
            self.assertTrue(watcher._received.is_set())
            watcher._on_binding(
                {
                    "name": watcher.binding,
                    "executionContextId": 7,
                    "payload": "99.0",
                }
            )
            self.assertEqual(watcher._timestamp, 12.5)

        asyncio.run(run())

    def test_finish_capture_log_faults_preserve_har_and_original_error(self):
        result = {"url": "http://127.0.0.1/", "access_denied": False}
        action = {"kind": "selector", "completed": True}

        har = self.tmp / "finish-collision.har"
        har.write_bytes(b"published-har")
        api_log = har.with_suffix(".api.json")
        api_log.write_bytes(b"another writer")
        with self.assertRaises(FileExistsError) as caught:
            bk._finish_capture(result, action, [], [], None, har, api_log)
        self.assertEqual(har.read_bytes(), b"published-har")
        self.assertEqual(api_log.read_bytes(), b"another writer")
        self.assertIn(str(har), str(caught.exception))
        self.assertIn(str(api_log), str(caught.exception))
        self.assertIn(f"HAR saved to {har}", caught.exception.__notes__)
        self.assertIsInstance(caught.exception.__cause__, FileExistsError)

        har = self.tmp / "finish-disk.har"
        har.write_bytes(b"published-har")
        api_log = har.with_suffix(".api.json")
        failure = OSError(errno.ENOSPC, "disk full")
        with (
            mock.patch.object(bk, "_write_api_log", side_effect=failure),
            self.assertRaises(OSError) as caught,
        ):
            bk._finish_capture(result, action, [], [], None, har, api_log)
        self.assertIs(caught.exception, failure)
        self.assertIn(f"HAR saved to {har}", failure.__notes__)
        self.assertFalse(api_log.exists())
        self.assertEqual(har.read_bytes(), b"published-har")

    @staticmethod
    def _synthetic_capture_log() -> bk._NetworkLog:
        log = bk._NetworkLog()
        log.requests = [
            {
                "type": "Fetch",
                "method": "POST",
                "url": "http://127.0.0.1/capture",
                "postData": "fixture-payload",
                "body_incomplete": False,
                "status": 200,
                "chain": (1, 10.0),
            }
        ]
        log.frames = [{"payload": "echo:fixture"}]
        log.journal = (1, 0.0)
        return log

    def test_selector_collision_recovers_partial_journal_beside_har(self):
        har = self.tmp / "selector-race.har"
        har.write_bytes(b"competing HAR bytes\n")
        staging = self.tmp / "staging"
        staging.mkdir()
        staged = staging / har.name
        staged.write_bytes(b"<staged selector HAR>\n")
        failure = TimeoutError("synthetic selector failure")

        bk._save_partial_capture(
            failure,
            staged,
            har,
            "http://127.0.0.1/",
            self._synthetic_capture_log(),
            {"kind": "selector", "completed": False, "selector": "#missing"},
        )

        self.assertEqual(har.read_bytes(), b"competing HAR bytes\n")
        self.assertFalse(har.with_suffix(".partial.api.json").exists())
        notes = list(failure.__notes__)
        har_notes = [note for note in notes if note.startswith("HAR saved to ")]
        self.assertEqual(len(har_notes), 1)
        recovered = Path(har_notes[0].removeprefix("HAR saved to "))
        self.assertEqual(recovered.parent.parent, self.tmp)
        self.assertNotEqual(recovered.parent, self.tmp)
        self.assertEqual(recovered.read_bytes(), b"<staged selector HAR>\n")
        self.assertFalse(staged.exists())
        journal = recovered.with_suffix(".partial.api.json")
        self.assertIn(f"Partial API log saved to {journal}", notes)
        data = json.loads(journal.read_text("utf8"))
        self.assertTrue(data["incomplete"])
        self.assertEqual(data["action"], {"kind": "selector", "completed": False})
        self.assertIsNone(data["expectation"])
        self.assertIn("echo:fixture", [f["payload"] for f in data["websocket_frames"]])

    def test_collision_recovery_failures_keep_primary_error_and_competitor(self):
        for initiator in ("collision", "action_error"):
            for fault in ("mkdir", "move", "sidecar"):
                case = self.tmp / f"{initiator}-{fault}"
                case.mkdir()
                har = case / "capture.har"
                competing_sidecar = har.with_suffix(".api.json")
                har.write_bytes(b"competing HAR bytes\n")
                competing_sidecar.write_bytes(b"competing journal bytes\n")
                staging = case / "staging"
                staging.mkdir()
                staged = staging / har.name
                staged.write_bytes(b"<staged capture HAR>\n")
                log = self._synthetic_capture_log()
                original = RuntimeError("synthetic action failure")

                with self.subTest(initiator=initiator, fault=fault):
                    patches = contextlib.ExitStack()
                    if fault == "mkdir":
                        patches.enter_context(
                            mock.patch.object(
                                Path,
                                "mkdir",
                                side_effect=PermissionError(
                                    errno.EACCES, "synthetic mkdir failure"
                                ),
                            )
                        )
                    elif fault == "move":
                        rename = Path.rename

                        def fail_recovery_move(
                            path, target, *args, har=har, rename=rename, **kwargs
                        ):
                            if Path(target).parent != har.parent:
                                raise OSError(errno.ENOSPC, "synthetic move failure")
                            return rename(path, target, *args, **kwargs)

                        patches.enter_context(
                            mock.patch.object(Path, "rename", fail_recovery_move)
                        )
                    else:
                        patches.enter_context(
                            mock.patch.object(
                                bk,
                                "_write_api_log",
                                side_effect=OSError(
                                    errno.ENOSPC, "synthetic sidecar failure"
                                ),
                            )
                        )
                    with patches:
                        if initiator == "collision":
                            with self.assertRaises(FileExistsError) as caught:
                                bk._publish_staged_har(
                                    staged,
                                    har,
                                    lambda sidecar, log=log: bk._write_api_log(
                                        sidecar,
                                        "http://127.0.0.1/",
                                        {"kind": "selector", "completed": True},
                                        log.api_rows(1, 0.0),
                                        log.frames,
                                        None,
                                        incomplete=False,
                                    ),
                                )
                            error = caught.exception
                        else:
                            bk._save_partial_capture(
                                original,
                                staged,
                                har,
                                "http://127.0.0.1/",
                                log,
                                {"kind": "callback", "completed": False},
                            )
                            error = original

                    self.assertEqual(har.read_bytes(), b"competing HAR bytes\n")
                    self.assertEqual(
                        competing_sidecar.read_bytes(), b"competing journal bytes\n"
                    )
                    notes = list(getattr(error, "__notes__", []))
                    har_notes = [
                        note for note in notes if note.startswith("HAR saved to ")
                    ]
                    if fault in ("mkdir", "move"):
                        self.assertEqual(har_notes, [])
                        self.assertTrue(staged.is_file())
                        self.assertTrue(any("synthetic " in note for note in notes))
                        if initiator == "action_error":
                            saved = [
                                note
                                for note in notes
                                if note.startswith("Partial API log saved to ")
                            ]
                            self.assertEqual(len(saved), 1)
                            fallback = Path(
                                saved[0].removeprefix("Partial API log saved to ")
                            )
                            self.assertEqual(fallback.parent, case)
                            self.assertTrue(
                                fallback.name.startswith("capture.partial-")
                            )
                            data = json.loads(fallback.read_text("utf8"))
                            self.assertTrue(data["incomplete"])
                            self.assertEqual(
                                data["requests"][0]["postData"], "fixture-payload"
                            )
                        if initiator == "collision":
                            self.assertEqual(
                                bk._cli_failure(error),
                                {
                                    "error": "The output path became occupied after capture ran. Do not repeat the request.",
                                    "error_type": "FileExistsError",
                                },
                            )
                    else:
                        self.assertEqual(len(har_notes), 1)
                        recovered = Path(har_notes[0].removeprefix("HAR saved to "))
                        self.assertEqual(recovered.parent.parent, case)
                        self.assertEqual(
                            recovered.read_bytes(), b"<staged capture HAR>\n"
                        )
                        self.assertFalse(staged.exists())
                        self.assertFalse(recovered.with_suffix(".api.json").exists())
                        self.assertTrue(
                            any(
                                note.startswith("Could not publish")
                                and "synthetic sidecar failure" in note
                                for note in notes
                            )
                        )
                        self.assertFalse(
                            any(
                                note.startswith("Partial API log saved to ")
                                for note in notes
                            )
                        )
                        if initiator == "collision":
                            self.assertEqual(
                                bk._cli_failure(error),
                                {
                                    "error": "The output path became occupied after capture ran. Do not repeat the request.",
                                    "error_type": "FileExistsError",
                                    "har": str(recovered),
                                },
                            )

    def test_locked_late_collision_cleanup_keeps_primary_error(self):
        async def run():
            for initiator in ("collision", "action_error"):
                har = self.tmp / f"locked-{initiator}.har"
                failure = RuntimeError("synthetic action failure")
                handles = contextlib.ExitStack()
                locked = []
                rename = Path.rename

                def lock_after_collision(
                    path,
                    target,
                    *args,
                    rename=rename,
                    handles=handles,
                    locked=locked,
                    har=har,
                    **kwargs,
                ):
                    try:
                        return rename(path, target, *args, **kwargs)
                    except FileExistsError:
                        if not locked and Path(target) == har:
                            locked.append(True)
                            # Held open across recovery and cleanup, closed in finally.
                            handles.enter_context(Path(path).open("rb"))  # noqa: SIM115
                        raise

                sample = self._synthetic_capture_log()

                async def fake_record(
                    log,
                    url,
                    staged,
                    *args,
                    har=har,
                    sample=sample,
                    initiator=initiator,
                    failure=failure,
                ):
                    staged.write_bytes(b"<staged capture HAR>\n")
                    har.write_bytes(b"competing HAR bytes\n")
                    log.requests, log.frames, log.journal = (
                        sample.requests,
                        sample.frames,
                        sample.journal,
                    )
                    if initiator == "action_error":
                        log.action_error = failure
                        raise failure
                    args[-1]["completed"] = True
                    return (
                        {"url": url, "access_denied": False},
                        log.api_rows(1, 0.0),
                        None,
                        False,
                    )

                async def callback(page):
                    pass

                with (
                    self.subTest(initiator=initiator),
                    mock.patch.object(Path, "rename", lock_after_collision),
                    mock.patch.object(bk, "_record", fake_record),
                ):
                    try:
                        with self.assertRaises(
                            (FileExistsError, RuntimeError)
                        ) as caught:
                            await bk.capture_api_and_ws(
                                "http://127.0.0.1/", 0, har, click=callback
                            )
                        if initiator == "action_error":
                            self.assertIs(caught.exception, failure)
                        else:
                            self.assertIsInstance(caught.exception, FileExistsError)
                        self.assertEqual(har.read_bytes(), b"competing HAR bytes\n")
                        notes = list(getattr(caught.exception, "__notes__", []))
                        self.assertFalse(
                            any(note.startswith("HAR saved to ") for note in notes)
                        )
                        self.assertTrue(
                            any(
                                "Temporary directory cleanup also failed" in note
                                for note in notes
                            )
                        )
                    finally:
                        handles.close()

        asyncio.run(run())

    def test_bad_options_rejected_before_dispatch(self):
        for mode, extra in [
            ("capture", ["--proxy", "socks5://127.0.0.1:1080"]),
            ("audit", ["--profile"]),
            ("stealth", ["--wait", "-1"]),
            ("capture", ["--expect-status", "200"]),
            ("capture", ["--duration", "-1"]),
            ("capture", ["--source", "Default"]),
            ("stealth", ["--click", "#go"]),
            ("capture", ["--click", "#go", "--expect-response", "/api/items?x=1"]),
            ("capture", ["--click", ""]),
            ("stealth", ["--proxy", "http://127.0.0.1:99999"]),
            ("stealth", ["--proxy", ""]),
        ]:
            with self.subTest(extra=extra), contextlib.redirect_stderr(io.StringIO()):
                with self.assertRaises(SystemExit) as exc:
                    bk.parse_args(
                        ["--mode", mode, "--url", "http://127.0.0.1/", *extra]
                    )
                self.assertEqual(exc.exception.code, 2)

    def test_bad_host_and_port(self):
        for host in (
            "127.0.0.1:abc",
            "127.0.0.1:99999",
            "bad host.example",
            "bad|host",
            "[::1|]",
        ):
            with self.subTest(host=host), self.assertRaises(ValueError):
                bk._validate_url("https://" + host + "/")

    def test_proxy_rejected_before_dispatch_without_echo(self):
        for proxy in (
            "http://bad host:81",
            "http://bad|host:8080",
            "ftp://host:80",
            "http://host:80/path",
            "http://host:80?query=CANARY",
            "proxy:123#CANARY",
            "host\\path:80",
            "http://user:CANARY@host:0",
            "http://[::1]extra:80",
        ):
            with (
                self.subTest(proxy=proxy),
                contextlib.redirect_stderr(io.StringIO()) as err,
            ):
                with self.assertRaises(ValueError):
                    bk._proxy_dict(proxy)
                with self.assertRaises(SystemExit) as caught:
                    bk.parse_args(
                        [
                            "--mode",
                            "stealth",
                            "--url",
                            "http://localhost/",
                            "--proxy",
                            proxy,
                        ]
                    )
                self.assertEqual(caught.exception.code, 2)
                self.assertNotIn("CANARY", err.getvalue())
        self.assertEqual(
            bk._proxy_dict("proxy.test:8080"), {"server": "http://proxy.test:8080"}
        )

    def test_cli_suppresses_page_data_and_untrusted_error_details(self):
        url = "http://127.0.0.1/?query=CANARY"
        report = {
            "url": url,
            "report": "audit.json",
            "results": [
                {
                    "title": "CANARY",
                    "samples": [{"text": "CANARY"}],
                    "status": 200,
                    "console_errors": ["CANARY"],
                    "overflow_count": 2,
                    "final_url": url,
                }
            ],
        }
        with (
            mock.patch.object(bk, "audit_layout", return_value=report),
            contextlib.redirect_stdout(io.StringIO()) as out,
        ):
            self.assertEqual(bk.main(["--mode", "audit", "--url", url]), 0)
        self.assertNotIn("CANARY", out.getvalue())
        self.assertEqual(json.loads(out.getvalue())["results"][0]["overflow_count"], 2)
        self.assertEqual(report["results"][0]["console_errors"], ["CANARY"])
        for args in (["--wait", "CANARY"], ["--unknown", "CANARY"]):
            with (
                contextlib.redirect_stderr(io.StringIO()) as err,
                self.assertRaises(SystemExit) as caught,
            ):
                bk.main(["--mode", "stealth", "--url", url, *args])
            self.assertEqual(caught.exception.code, 2)
            self.assertNotIn("CANARY", err.getvalue())

    def test_partial_body_never_joins_across_omitted_file(self):
        log = bk._NetworkLog()
        log.request(
            {
                "requestId": "1",
                "request": {
                    "url": "http://localhost/",
                    "method": "POST",
                    "hasPostData": True,
                    "postDataEntries": [{"bytes": "YWJj"}, {}, {"bytes": "ZA=="}],
                },
            }
        )
        row = log.api_rows(1, None)[0]
        self.assertTrue(row["body_incomplete"])
        self.assertIsNone(row.get("postDataBase64"))
        self.assertEqual(
            row["postDataEntries"], [{"bytes": "YWJj"}, {}, {"bytes": "ZA=="}]
        )

    def test_complete_body_combines_separately_padded_chunks(self):
        log = bk._NetworkLog()
        log.request(
            {
                "requestId": "1",
                "request": {
                    "url": "http://localhost/",
                    "method": "POST",
                    "hasPostData": True,
                    "postDataEntries": [{"bytes": "YQ=="}, {"bytes": "AP8="}],
                },
            }
        )
        row = log.api_rows(1, None)[0]
        self.assertEqual(
            base64.b64decode(row["postDataBase64"], validate=True), b"a\x00\xff"
        )
        self.assertFalse(row["body_incomplete"])

    def test_clone_failure_does_not_publish_partial_profile(self):
        chrome = self.tmp / "chrome"
        (chrome / "Default").mkdir(parents=True)
        (chrome / "Default" / "Preferences").write_text("{}")
        with (
            mock.patch.object(bk, "CHROME_USER_DATA", chrome),
            mock.patch.object(
                shutil, "copy2", side_effect=OSError(errno.ENOSPC, "disk full")
            ),
            self.assertRaises(OSError),
        ):
            bk.clone_chrome_profile()
        self.assertFalse((self.profiles / "chrome_work").exists())

    def test_existing_har_refused_by_cli_before_run(self):
        existing = self.tmp / "explicit.har"
        existing.write_bytes(b"old-har")
        stderr = io.StringIO()
        with contextlib.redirect_stderr(stderr):
            code = bk.main(
                [
                    "--mode",
                    "capture",
                    "--url",
                    "http://127.0.0.1:1/",
                    "--har",
                    str(existing),
                ]
            )
        self.assertEqual(code, 1)
        self.assertEqual(
            json.loads(stderr.getvalue()),
            {
                "error": "Output already exists. Choose a fresh destination.",
                "error_type": "FileExistsError",
            },
        )
        self.assertEqual(existing.read_bytes(), b"old-har")
        self.assertFalse(existing.with_suffix(".api.json").exists())

    def test_expected_path_validation(self):
        self.assertEqual(bk._validate_expected_path("/api/items"), "/api/items")
        for bad in (
            "",
            "api/items",
            "https://x.test/api/items",
            "/api/items?x=1",
            "/api/items#a",
        ):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                bk._validate_expected_path(bad)
        self.assertIsNone(bk._validate_expected_path(None))
        self.assertTrue(
            bk._same_origin_path(
                "https://x.test/page", "https://x.test/api/items?q=1", "/api/items"
            )
        )
        self.assertTrue(
            bk._same_origin_path(
                "https://x.test:443/page", "https://x.test/api/items", "/api/items"
            )
        )
        self.assertFalse(
            bk._same_origin_path(
                "https://x.test/page", "https://other.test/api/items", "/api/items"
            )
        )
        self.assertFalse(
            bk._same_origin_path(
                "https://x.test/page", "http://x.test/api/items", "/api/items"
            )
        )
        self.assertFalse(
            bk._same_origin_path(
                "https://x.test/page", "https://x.test/api/other", "/api/items"
            )
        )

    def test_clone_copies_only_selected_data_into_fresh_target(self):
        chrome = self.tmp / "chrome-user-data"
        source_profile = chrome / "Profile 1"
        (source_profile / "Cache").mkdir(parents=True)
        (source_profile / "Sessions").mkdir()
        (source_profile / "Sessions" / "Tabs_1").write_bytes(b"restore")
        (source_profile / "Preferences").write_text(
            '{"intl":{"accept_languages":"de-DE,de"}}', encoding="utf-8"
        )
        (source_profile / "Bookmarks").write_text("fixture-bookmark", encoding="utf-8")
        (source_profile / "Cache" / "junk").write_bytes(b"cache")
        (source_profile / "SingletonLock").write_text("lock", encoding="utf-8")
        (chrome / "Local State").write_text(
            '{"profile":{"info_cache":{}}}', encoding="utf-8"
        )
        before = {
            str(p.relative_to(chrome)): p.read_bytes()
            for p in chrome.rglob("*")
            if p.is_file()
        }
        with mock.patch.object(bk, "CHROME_USER_DATA", chrome):
            result = bk.clone_chrome_profile("Profile 1", "profiles/selected")
            target = self.profiles / "selected"
            self.assertEqual(result["profile_dir"], str(target / "Profile 1"))
            self.assertEqual(
                (target / "Profile 1" / "Bookmarks").read_text(encoding="utf-8"),
                "fixture-bookmark",
            )
            self.assertTrue((target / "Profile 1" / "Preferences").is_file())
            self.assertTrue((target / "Local State").is_file())
            self.assertFalse((target / "Profile 1" / "Cache").exists())
            self.assertFalse((target / "Profile 1" / "Sessions").exists())
            self.assertFalse((target / "Profile 1" / "SingletonLock").exists())
            after = {
                str(p.relative_to(chrome)): p.read_bytes()
                for p in chrome.rglob("*")
                if p.is_file()
            }
            self.assertEqual(before, after)

            marker = target / "Default" / "Keep"
            marker.parent.mkdir()
            marker.write_text("old-copy", encoding="utf-8")
            with self.assertRaises(FileExistsError):
                bk.clone_chrome_profile("Profile 1", "profiles/selected")
            self.assertEqual(marker.read_text(encoding="utf-8"), "old-copy")
            self.assertEqual(
                (target / "Profile 1" / "Preferences").read_text(encoding="utf-8"),
                '{"intl":{"accept_languages":"de-DE,de"}}',
            )
            empty_target = self.profiles / "empty"
            empty_target.mkdir(parents=True)
            with self.assertRaises(FileExistsError):
                bk.clone_chrome_profile("Profile 1", "profiles/empty")
            self.assertEqual(list(empty_target.iterdir()), [])
            with self.assertRaises(ValueError):
                bk.clone_chrome_profile("../Profile 1", "profiles/other")
            with self.assertRaises(ValueError):
                bk.clone_chrome_profile("Profile 1", "D:/outside")

    def test_clone_refuses_live_chrome_tree_as_target(self):
        chrome = self.tmp / "chrome-user-data"
        (chrome / "Profile 1").mkdir(parents=True)
        (chrome / "Profile 1" / "Preferences").write_text("{}", encoding="utf-8")
        target = chrome / "copy-target"
        with (
            mock.patch.object(bk, "CHROME_USER_DATA", chrome),
            mock.patch.object(bk, "PROFILES", chrome),
            self.assertRaisesRegex(ValueError, "live Chrome"),
        ):
            bk.clone_chrome_profile("Profile 1", str(target))
        self.assertFalse(target.exists())


class BrowserIntegrationTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="bk-it-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.fixtures = FixtureServer()
        self.base = await self.fixtures.start()
        self.patches = contextlib.ExitStack()
        self.addCleanup(self.patches.close)
        self.patches.enter_context(mock.patch.object(bk, "ROOT", self.tmp / "root"))
        self.patches.enter_context(
            mock.patch.object(bk, "ARTIFACTS", self.tmp / "root" / "artifacts")
        )
        self.patches.enter_context(
            mock.patch.object(bk, "PROFILES", self.tmp / "root" / "profiles")
        )

    async def asyncTearDown(self):
        await self.fixtures.stop()

    def png_size(self, path: Path) -> tuple[int, int]:
        data = path.read_bytes()
        self.assertEqual(data[:8], b"\x89PNG\r\n\x1a\n")
        return struct.unpack(">II", data[16:24])

    async def test_image_and_redirect_cannot_confirm_api_200(self):
        for mode, path in [("image", "/api/data"), ("redirect", "/api/redirect")]:
            with self.subTest(mode=mode):
                with self.assertRaises(bk.CaptureExpectationError) as caught:
                    await bk.capture_api_and_ws(
                        self.base + "/?mode=" + mode,
                        1,
                        click="#go",
                        expect_response=path,
                    )
                result = caught.exception.result
                log = json.loads(Path(result["api_log"]).read_text(encoding="utf-8"))
                actions = [r for r in log["requests"] if r["phase"] == "action"]
                status = [] if mode == "image" else [302]
                self.assertEqual(
                    result["expectation"]["observed_action_statuses"], status
                )
                self.assertEqual(
                    [(r["url"], r["status"]) for r in actions],
                    []
                    if mode == "image"
                    else [
                        (self.base + "/api/redirect", 302),
                        (self.base + "/api/unrelated", 200),
                    ],
                )
                entries = json.loads(Path(result["har"]).read_text(encoding="utf-8"))[
                    "log"
                ]["entries"]
                self.assertTrue(
                    any(
                        row["request"]["url"].endswith(
                            "?image=1" if mode == "image" else path
                        )
                        for row in entries
                    )
                )

    async def test_summary_cli_reads_real_websocket_and_failed_fetch(self):
        with socket.socket() as refused:
            refused.bind(("127.0.0.1", 0))
            url = f"http://127.0.0.1:{refused.getsockname()[1]}/offline?query=CANARY"

            async def action(page):
                failed = await page.evaluate(
                    "url => fetch(url).then(() => false, () => true)", url
                )
                self.assertTrue(failed)

            result = await bk.capture_api_and_ws(self.base, 1, click=action)
        entries = json.loads(Path(result["har"]).read_text("utf-8"))["log"]["entries"]
        actual = [(e["request"]["url"], e["response"]["status"]) for e in entries]
        self.assertIn((url, -1), actual)
        self.assertIn((f"ws://127.0.0.1:{self.fixtures.port}/ws", 101), actual)
        proc = await asyncio.to_thread(
            subprocess.run,
            [sys.executable, "-I", "-B", SOURCE / "capture_tools.py", result["har"]],
            cwd=self.tmp,
            capture_output=True,
            timeout=15,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertNotIn(b"CANARY", proc.stdout + proc.stderr)
        summary = json.loads(proc.stdout)
        self.assertEqual(summary["requests"], len(entries))
        self.assertEqual(summary["statuses"]["101"], 1)
        self.assertEqual(summary["statuses"]["-1"], 1)
        self.assertEqual(summary["failed_requests"], 1)

    async def test_binary_upload_bytes_and_missing_multipart_body(self):
        payload = bytes([0, 255, 171, 0, 128, 33, 4, 10, 64, 8, 9, 125])
        source = self.tmp / "fixture.bin"
        source.write_bytes(payload)

        async def send(page):
            await page.set_input_files("#attachment", str(source))
            await page.evaluate("""async () => {
                const file = document.querySelector('#attachment').files[0];
                const form = new FormData();
                form.append('file', file);
                for (const body of [await file.arrayBuffer(), form]) {
                    await (await fetch('/api/upload', {method: 'POST', body})).text();
                }
            }""")

        result = await bk.capture_api_and_ws(self.base, 0, click=send)
        raw, multipart = self.fixtures.uploads
        self.assertEqual(raw, payload)
        self.assertIn(payload, multipart)
        log = json.loads(Path(result["api_log"]).read_text("utf-8"))
        first, second = [r for r in log["requests"] if r["url"].endswith("/api/upload")]
        self.assertEqual(base64.b64decode(first["postDataBase64"], validate=True), raw)
        self.assertFalse(first["body_incomplete"])
        if second.get("postDataBase64") is not None:
            self.assertEqual(
                base64.b64decode(second["postDataBase64"], validate=True), multipart
            )
            self.assertFalse(second["body_incomplete"])
            self.assertEqual(result["incomplete_bodies"], 0)
        else:
            self.assertTrue(second["body_incomplete"])
            self.assertEqual(result["incomplete_bodies"], 1)

    async def test_callback_failure_keeps_partial_api_and_websocket_evidence(self):
        har = self.tmp / "partial.har"
        failure = RuntimeError("synthetic failure")

        async def fail(page):
            await page.evaluate("""async () => {
                await (await fetch('/api/unrelated')).text();
                await new Promise((resolve, reject) => {
                    const socket = new WebSocket(`ws://${location.host}/ws`);
                    socket.addEventListener('message', e => {
                        if (e.data === 'echo:partial') { socket.close(); resolve(); }
                    });
                    socket.addEventListener('error', reject);
                    socket.addEventListener('open', () => socket.send('partial'));
                });
            }""")
            raise failure

        with self.assertRaises(RuntimeError) as caught:
            await asyncio.wait_for(
                bk.capture_api_and_ws(self.base, 0, har, click=fail), 25
            )
        self.assertIs(caught.exception, failure)
        self.assertTrue(har.is_file())
        log = json.loads(har.with_suffix(".api.json").read_text("utf-8"))
        self.assertEqual(log["action"], {"kind": "callback", "completed": False})
        self.assertTrue(log["incomplete"])
        self.assertIsNone(log["expectation"])
        self.assertIn(
            ("action", 200),
            [
                (r["phase"], r["status"])
                for r in log["requests"]
                if r["url"] == self.base + "/api/unrelated"
            ],
        )
        self.assertIn("echo:partial", [f["payload"] for f in log["websocket_frames"]])
        self.assertIn(
            f"Partial API log saved to {har.with_suffix('.api.json')}",
            failure.__notes__,
        )

    async def test_callback_error_and_competing_sidecar_are_preserved(self):
        har = self.tmp / "partial-race.har"
        other = har.with_suffix(".api.json")
        failure = RuntimeError("callback failed")

        async def compete(page):
            other.write_bytes(b"another writer")
            raise failure

        with self.assertRaises(RuntimeError) as caught:
            await bk.capture_api_and_ws(self.base, 0, har, click=compete)
        self.assertIs(caught.exception, failure)
        self.assertEqual(other.read_bytes(), b"another writer")
        self.assertTrue(har.is_file())
        self.assertTrue(
            any(
                note.startswith("Could not publish partial API log")
                for note in failure.__notes__
            )
        )

    async def test_callback_failure_survives_cleanup_or_competing_har(self):
        from patchright.async_api import BrowserContext

        close = BrowserContext.close

        async def close_with_error(context):
            await close(context)
            raise OSError("synthetic close failure")

        for case in ("close", "collision"):
            har = self.tmp / f"{case}.har"
            failure = RuntimeError("action failed")

            async def fail(page, case=case, har=har, failure=failure):
                await page.evaluate(
                    "async () => (await fetch('/api/unrelated')).text()"
                )
                if case == "collision":
                    har.write_bytes(b"competing HAR")
                raise failure

            cleanup = close_with_error if case == "close" else close
            with (
                self.subTest(case=case),
                mock.patch.object(BrowserContext, "close", cleanup),
            ):
                with self.assertRaises(RuntimeError) as caught:
                    await bk.capture_api_and_ws(self.base, 0, har, click=fail)
                self.assertIs(caught.exception, failure)
                if case == "collision":
                    self.assertEqual(har.read_bytes(), b"competing HAR")
                    self.assertFalse(har.with_suffix(".api.json").exists())
                else:
                    self.assertTrue(
                        any("OSError" in note for note in failure.__notes__)
                    )
                prefix = "Partial API log saved to "
                paths = [
                    Path(n.removeprefix(prefix))
                    for n in failure.__notes__
                    if n.startswith(prefix)
                ]
                self.assertEqual(len(paths), 1)
                data = json.loads(paths[0].read_text("utf8"))
                self.assertTrue(data["incomplete"])
                self.assertEqual(
                    data["action"], {"kind": "callback", "completed": False}
                )
                self.assertIsNone(data["expectation"])
                self.assertIn(
                    self.base + "/api/unrelated", [r["url"] for r in data["requests"]]
                )
                har_prefix = "HAR saved to "
                har_paths = [
                    Path(n.removeprefix(har_prefix))
                    for n in failure.__notes__
                    if n.startswith(har_prefix)
                ]
                self.assertEqual(len(har_paths), 1)
                if case == "collision":
                    recovered_har = har_paths[0]
                    self.assertEqual(recovered_har.parent.parent, har.parent)
                    self.assertNotEqual(recovered_har.parent, har.parent)
                    self.assertEqual(paths[0], recovered_har.with_suffix(".api.json"))
                    entries = json.loads(recovered_har.read_text("utf8"))["log"][
                        "entries"
                    ]
                    self.assertIn(
                        (self.base + "/api/unrelated", 200),
                        [
                            (e["request"]["url"], e["response"]["status"])
                            for e in entries
                        ],
                    )
                else:
                    self.assertEqual(
                        (har_paths[0], paths[0]),
                        (har, har.with_suffix(".api.json")),
                    )

    async def test_audit_terminal_redirect_status_without_location(self):
        async def terminal(server, request):
            return web.Response(
                status=302, text="<title>Terminal</title>", content_type="text/html"
            )

        with mock.patch.object(FixtureServer, "start_redirect", terminal):
            server = FixtureServer()
            url = await server.start()
        self.addAsyncCleanup(server.stop)
        report = await bk.audit_layout(url + "/start", [(390, 844)])
        view = report["results"][0]
        self.assertEqual(view["title"], "Terminal")
        self.assertEqual((view["initial_status"], view["status"]), (302, 302))

    async def test_audit_tracks_final_main_document_after_redirect_and_callback(self):
        async def navigate(page):
            response = await page.goto(self.base + "/missing")
            self.assertEqual(response.status, 404)
            await page.evaluate("""() => new Promise(resolve => {
                const child = document.createElement('iframe');
                child.onload = () => resolve(true);
                child.src = '/popup';
                document.body.appendChild(child);
            })""")

        report = await bk.audit_layout(
            self.base + "/start", [(390, 844)], action=navigate
        )
        view = report["results"][0]
        self.assertEqual(report["url"], self.base + "/start")
        self.assertFalse(report["access_denied"])
        self.assertEqual(view["status"], 404)
        self.assertEqual(view["final_url"], self.base + "/missing")
        self.assertEqual(
            (view["initial_url"], view["initial_status"]), (self.base + "/popup", 200)
        )
        self.assertEqual(
            json.loads(Path(report["report"]).read_text("utf-8"))["results"], [view]
        )

    async def test_audit_redirect_response_does_not_replace_visible_document(self):
        # Replay the intermediate response without leaving a real navigation stalled.
        page = mock.AsyncMock(url=self.base)
        page.on = mock.Mock()
        page.evaluate.return_value = {}
        initial = mock.Mock(url=self.base, frame=page.main_frame, status=200)
        page.goto.return_value = initial

        async def reload_started(page):
            listener = page.on.call_args.args[1]
            listener(initial)
            listener(
                mock.Mock(
                    url=self.base,
                    frame=page.main_frame,
                    status=302,
                    headers={"location": "/other"},
                )
            )

        with mock.patch.object(bk, "_watch_console", return_value={}):
            view = await bk._audit_viewport(
                page, self.base, reload_started, self.tmp / "unused.png"
            )
        self.assertEqual(view["status"], 200)

    async def test_audit_history_change_has_no_matching_network_status(self):
        async def navigate(page):
            await page.evaluate("history.pushState({}, '', '/client-route')")

        report = await bk.audit_layout(
            self.base + "/popup", [(390, 844)], action=navigate
        )
        view = report["results"][0]
        self.assertEqual(view["initial_status"], 200)
        self.assertEqual(view["final_url"], self.base + "/client-route")
        self.assertIsNone(view["status"])

    async def test_action_error_preserves_navigation_har(self):
        har = self.tmp / "failure.har"
        failure = RuntimeError("fixture action failed")

        async def fail(page):
            raise failure

        with self.assertRaises(RuntimeError) as caught:
            await bk.capture_api_and_ws(self.base + "/", 0, har, click=fail)
        self.assertIs(caught.exception, failure)
        self.assertTrue(har.is_file())
        entries = json.loads(har.read_text(encoding="utf-8"))["log"]["entries"]
        self.assertIn(
            (self.base + "/", 200),
            [(e["request"]["url"], e["response"]["status"]) for e in entries],
        )

    async def test_output_race_preserves_competing_writer(self):
        for suffix in (".har", ".api.json"):
            har = self.tmp / ("race-" + suffix[1:] + ".har")
            other = har.with_suffix(suffix)
            self.fixtures.seen_requests.clear()

            async def compete(page, path=other):
                await page.evaluate(
                    "async () => (await fetch('/api/data?phase=action', "
                    "{method: 'POST', body: 'fixture-payload'})).text()"
                )
                path.write_bytes(b"another writer")

            with self.subTest(suffix=suffix):
                with self.assertRaises(FileExistsError) as error:
                    await bk.capture_api_and_ws(self.base + "/", 0, har, click=compete)
                self.assertEqual(other.read_bytes(), b"another writer")
                actions = [
                    r for r in self.fixtures.seen_requests if r.get("phase") == "action"
                ]
                self.assertEqual(len(actions), 1)
                if suffix == ".api.json":
                    self.assertTrue(har.is_file())
                    self.assertIn(str(har), str(error.exception))
                    self.assertIn(str(other), str(error.exception))
                    entries = json.loads(har.read_text("utf8"))["log"]["entries"]
                    self.assertEqual(
                        sum(e["request"]["method"] == "POST" for e in entries), 1
                    )
                    self.assertEqual(
                        bk._cli_failure(error.exception),
                        {
                            "error": "The output path became occupied after capture ran. Do not repeat the request.",
                            "error_type": "FileExistsError",
                            "har": str(har),
                        },
                    )
                else:
                    notes = list(getattr(error.exception, "__notes__", []))
                    har_notes = [
                        note for note in notes if note.startswith("HAR saved to ")
                    ]
                    self.assertEqual(len(har_notes), 1)
                    recovered = Path(har_notes[0].removeprefix("HAR saved to "))
                    self.assertEqual(recovered.parent.parent, self.tmp)
                    self.assertNotEqual(recovered.parent, self.tmp)
                    journal = recovered.with_suffix(".api.json")
                    self.assertTrue(journal.is_file())
                    entries = json.loads(recovered.read_text("utf8"))["log"]["entries"]
                    posts = [e for e in entries if e["request"]["method"] == "POST"]
                    self.assertEqual(len(posts), 1)
                    self.assertEqual(
                        (
                            posts[0]["request"]["url"],
                            posts[0]["request"]["postData"]["text"],
                        ),
                        (self.base + "/api/data?phase=action", "fixture-payload"),
                    )
                    data = json.loads(journal.read_text("utf8"))
                    self.assertFalse(data["incomplete"])
                    self.assertEqual(
                        data["action"], {"kind": "callback", "completed": True}
                    )
                    rows = [
                        r
                        for r in data["requests"]
                        if r["phase"] == "action" and r["method"] == "POST"
                    ]
                    self.assertEqual(len(rows), 1)
                    self.assertEqual(
                        (rows[0]["postData"], rows[0]["status"]),
                        ("fixture-payload", 200),
                    )
                    self.assertEqual(
                        bk._cli_failure(error.exception),
                        {
                            "error": "The output path became occupied after capture ran. Do not repeat the request.",
                            "error_type": "FileExistsError",
                            "har": str(recovered),
                        },
                    )

    async def test_cli_reports_saved_har_after_log_write_failure(self):
        for case in ("collision", "disk"):
            har = self.tmp / f"cli-publish-{case}.har"
            script = textwrap.dedent(
                f"""
                import errno, sys
                from pathlib import Path
                sys.path.insert(0, {str(SOURCE)!r})
                import browserkit as bk
                original = bk._write_api_log
                target = Path({str(har.with_suffix(".api.json"))!r})
                def fail(path, *args, **kwargs):
                    if Path(path) == target:
                        if {case!r} == "collision":
                            target.write_bytes(b"another writer")
                            raise FileExistsError(errno.EEXIST, "synthetic collision detail")
                        raise OSError(errno.ENOSPC, "synthetic disk detail")
                    return original(path, *args, **kwargs)
                bk._write_api_log = fail
                raise SystemExit(bk.main(sys.argv[1:]))
                """
            )
            self.fixtures.seen_requests.clear()
            proc = await asyncio.to_thread(
                subprocess.run,
                [
                    sys.executable,
                    "-I",
                    "-B",
                    "-c",
                    script,
                    "--mode",
                    "capture",
                    "--url",
                    self.base + "/?mode=post&q=QUERY_CANARY",
                    "--har",
                    str(har),
                    "--duration",
                    "1",
                    "--click",
                    "#go",
                    "--expect-response",
                    "/api/data",
                ],
                cwd=self.tmp,
                capture_output=True,
                text=True,
                timeout=45,
            )
            with self.subTest(case=case):
                self.assertEqual(proc.returncode, 1, proc.stderr[-500:])
                self.assertEqual(proc.stdout, "")
                payload = json.loads(proc.stderr)
                self.assertEqual(payload["har"], str(har))
                expected = (
                    (
                        "The output path became occupied after capture ran. Do not repeat the request.",
                        "FileExistsError",
                    )
                    if case == "collision"
                    else (
                        "The HAR was saved, but the API/WS journal could not be written. Do not repeat the request.",
                        "OSError",
                    )
                )
                self.assertEqual((payload["error"], payload["error_type"]), expected)
                self.assertNotIn("synthetic", proc.stdout + proc.stderr)
                self.assertNotIn("QUERY_CANARY", proc.stdout + proc.stderr)
                self.assertNotIn("Traceback", proc.stderr)
                self.assertTrue(har.is_file())
                entries = json.loads(har.read_text("utf8"))["log"]["entries"]
                self.assertEqual(
                    sum(e["request"]["method"] == "POST" for e in entries), 1
                )
                actions = [
                    r for r in self.fixtures.seen_requests if r.get("phase") == "action"
                ]
                self.assertEqual(len(actions), 1)
                if case == "collision":
                    self.assertEqual(
                        har.with_suffix(".api.json").read_bytes(), b"another writer"
                    )
                else:
                    self.assertFalse(har.with_suffix(".api.json").exists())

    async def test_passive_capture_metadata_failure_keeps_incomplete_journal(self):
        from patchright.async_api import Page

        har = self.tmp / "passive-title-failure.har"
        failure = RuntimeError("synthetic title failure")

        async def fail_title(page):
            await page.wait_for_selector(
                '[data-passive-ready="yes"]', state="attached", timeout=5000
            )
            raise failure

        self.fixtures.seen_requests.clear()
        with (
            mock.patch.object(Page, "title", fail_title),
            self.assertRaises(RuntimeError) as caught,
        ):
            await asyncio.wait_for(
                bk.capture_api_and_ws(self.base + "/?mode=passive", 0, har), 25
            )
        self.assertIs(caught.exception, failure)
        notes = getattr(caught.exception, "__notes__", [])
        log_path = har.with_suffix(".api.json")
        self.assertIn(f"HAR saved to {har}", notes)
        self.assertIn(f"Partial API log saved to {log_path}", notes)
        self.assertTrue(har.is_file())
        self.assertTrue(log_path.is_file())
        entries = json.loads(har.read_text("utf8"))["log"]["entries"]
        post_entries = [
            entry
            for entry in entries
            if entry["request"]["method"] == "POST"
            and "passive=1" in entry["request"]["url"]
        ]
        self.assertEqual(len(post_entries), 1)
        self.assertEqual(
            post_entries[0]["request"]["postData"]["text"], "passive-payload"
        )
        log = json.loads(log_path.read_text("utf8"))
        self.assertTrue(log["incomplete"])
        self.assertEqual(log["action"], {"kind": None, "completed": False})
        self.assertIsNone(log["expectation"])
        self.assertTrue(all(row["phase"] == "load" for row in log["requests"]))
        post_rows = [row for row in log["requests"] if row["method"] == "POST"]
        self.assertEqual(len(post_rows), 1)
        self.assertEqual(
            (post_rows[0]["postData"], post_rows[0]["status"]),
            ("passive-payload", 200),
        )
        self.assertEqual(len(log["requests"]), 2)
        self.assertIn(
            "echo:passive", [frame["payload"] for frame in log["websocket_frames"]]
        )
        self.assertTrue(
            any(
                request.get("passive") == "1" for request in self.fixtures.seen_requests
            )
        )

    async def test_page_closed_after_callback_keeps_incomplete_journal(self):
        from patchright.async_api import Error as ChromeError

        har = self.tmp / "closed-after-action.har"

        async def close_after_post(page):
            await page.evaluate("""async () => {
                await (await fetch('/api/unrelated')).text();
                await new Promise((resolve, reject) => {
                    const socket = new WebSocket(`ws://${location.host}/ws`);
                    socket.addEventListener('message', e => {
                        if (e.data === 'echo:closed') { socket.close(); resolve(); }
                    });
                    socket.addEventListener('error', reject);
                    socket.addEventListener('open', () => socket.send('closed'));
                });
            }""")
            await page.close()

        with self.assertRaises(ChromeError) as caught:
            await asyncio.wait_for(
                bk.capture_api_and_ws(self.base, 0, har, click=close_after_post), 25
            )
        self.assertIn("closed", str(caught.exception).lower())
        notes = getattr(caught.exception, "__notes__", [])
        self.assertIn(f"HAR saved to {har}", notes)
        log_path = har.with_suffix(".api.json")
        self.assertIn(f"Partial API log saved to {log_path}", notes)
        self.assertTrue(har.is_file())
        self.assertTrue(log_path.is_file())
        log = json.loads(log_path.read_text("utf8"))
        self.assertTrue(log["incomplete"])
        self.assertEqual(log["action"], {"kind": "callback", "completed": True})
        self.assertIsNone(log["expectation"])
        self.assertTrue(
            any(
                r["url"] == self.base + "/api/unrelated"
                and r["phase"] == "action"
                and r["status"] == 200
                for r in log["requests"]
            )
        )
        self.assertTrue(
            any(
                r["phase"] == "load" and "phase=load" in r["url"]
                for r in log["requests"]
            )
        )
        self.assertIn("echo:closed", [f["payload"] for f in log["websocket_frames"]])

    async def test_post_payload_and_response_in_har(self):
        result = await bk.capture_api_and_ws(
            self.base + "/?mode=post", 1, click="#go", expect_response="/api/data"
        )
        log = json.loads(Path(result["api_log"]).read_text(encoding="utf-8"))
        row = next(
            r
            for r in log["requests"]
            if r["sequence"] == result["expectation"]["matched_sequence"]
        )
        self.assertEqual((row["method"], row["postData"]), ("POST", "fixture-payload"))
        entries = json.loads(Path(result["har"]).read_text(encoding="utf-8"))["log"][
            "entries"
        ]
        post = next(e for e in entries if e["request"]["method"] == "POST")
        self.assertEqual(post["request"]["postData"]["text"], "fixture-payload")
        self.assertEqual(
            json.loads(post["response"]["content"]["text"]), {"phase": "action"}
        )

    async def test_pre_click_redirect_chain_stays_in_load_phase(self):
        with self.assertRaises(bk.CaptureExpectationError) as caught:
            await bk.capture_api_and_ws(
                self.base + "/?mode=noop&redirect=1",
                1,
                click="#noop",
                expect_response="/api/unrelated",
            )
        rows = json.loads(
            Path(caught.exception.result["api_log"]).read_text(encoding="utf-8")
        )["requests"]
        self.assertTrue(self.fixtures.release_load.is_set())
        self.assertEqual(
            [
                (r["phase"], r["status"])
                for r in rows
                if r["url"].endswith("/api/unrelated")
            ],
            [("load", 200)],
        )

    async def test_saved_tabs_refused_before_browser_or_output(self):
        profile = bk.PROFILES / "chrome_work" / "Default"
        sessions = profile / "Sessions"
        sessions.mkdir(parents=True)
        canary = sessions / "Session_1"
        canary.write_text(self.base + "/api/unrelated")
        with (
            mock.patch("patchright.async_api.async_playwright") as launch,
            self.assertRaisesRegex(ValueError, "Saved tabs"),
        ):
            await bk.capture_api_and_ws(self.base, 0, use_profile=True)
        launch.assert_not_called()
        self.assertFalse(bk.ARTIFACTS.exists())
        self.assertEqual(canary.read_text(), self.base + "/api/unrelated")
        self.assertEqual(self.fixtures.seen_requests, [])

    async def test_camoucat_local_page(self):
        url = self.base + "/?sync_load=1"
        result = await bk.stealth_fetch(url, wait_sec=1)
        self.assertEqual(result["status"], 200)
        self.assertFalse(result["access_denied"])
        self.assertEqual(result["final_url"], url)
        self.assertIn('id="go"', result["html"])
        self.assertTrue(
            any(row.get("phase") == "load" for row in self.fixtures.seen_requests)
        )

    async def test_camoucat_denial_keeps_html_and_cli_exits_one(self):
        url = self.base + "/?deny=403&q=QUERY_CANARY"
        result = await bk.stealth_fetch(url, wait_sec=1)
        self.assertEqual(result["status"], 403)
        self.assertTrue(result["access_denied"])
        self.assertIn('id="go"', result["html"])
        self.assertIn("cookies", result)
        with (
            mock.patch.object(bk, "stealth_fetch", return_value=result),
            contextlib.redirect_stdout(io.StringIO()) as out,
            contextlib.redirect_stderr(io.StringIO()) as err,
        ):
            code = await asyncio.to_thread(
                bk.main, ["--mode", "stealth", "--url", url, "--wait", "1"]
            )
        self.assertEqual(code, 1)
        self.assertEqual(err.getvalue(), "")
        self.assertNotIn("QUERY_CANARY", out.getvalue())
        payload = json.loads(out.getvalue())
        self.assertTrue(payload["access_denied"])
        self.assertEqual(payload["status"], 403)
        self.assertIn("error", payload)
        self.assertNotIn("cookies", payload)
        self.assertNotIn("html", payload)
        self.assertEqual(
            result["html"], Path(payload["html_path"]).read_text(encoding="utf-8")
        )

    async def test_capture_denial_skips_duration_wait_with_positive_control(self):
        original = asyncio.sleep
        waits = []

        async def record_wait(delay, *args, **kwargs):
            waits.append(delay)
            return await original(delay, *args, **kwargs)

        delay = 0.137
        with mock.patch.object(bk.asyncio, "sleep", side_effect=record_wait):
            denied = await bk.capture_api_and_ws(
                self.base + "/?deny=403&mode=post",
                delay,
                self.tmp / "wait-denied.har",
                click="#go",
            )
            self.assertTrue(denied["access_denied"])
            self.assertNotIn(delay, waits)
            waits.clear()
            allowed = await bk.capture_api_and_ws(
                self.base + "/?mode=post",
                delay,
                self.tmp / "wait-allowed.har",
                click="#go",
            )
        self.assertFalse(allowed["access_denied"])
        self.assertEqual(waits.count(delay), 1)

    async def test_stealth_denial_skips_wait_with_positive_control(self):
        waits = []

        class FakePage:
            url = "https://fixture.test/"
            on = mock.Mock()
            main_frame = object()

            def __init__(self, status):
                self.status = status
                self.context = self

            async def goto(self, url, **kwargs):
                return mock.Mock(status=self.status)

            async def wait_for_timeout(self, milliseconds):
                waits.append(milliseconds)

            async def title(self):
                return "Fixture"

            async def content(self):
                return "<html>fixture</html>"

            async def cookies(self):
                return []

        class FakeBrowser:
            def __init__(self, status):
                self.page = FakePage(status)

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def new_page(self):
                return self.page

        with mock.patch(
            "camoucat.AsyncCamoucat", side_effect=lambda **kwargs: FakeBrowser(403)
        ):
            denied = await bk.stealth_fetch("https://deny.test/", wait_sec=123)
        self.assertEqual(denied["status"], 403)
        self.assertTrue(denied["access_denied"])
        self.assertEqual(waits, [])
        with mock.patch(
            "camoucat.AsyncCamoucat", side_effect=lambda **kwargs: FakeBrowser(200)
        ):
            allowed = await bk.stealth_fetch("https://ok.test/", wait_sec=123)
        self.assertEqual(allowed["status"], 200)
        self.assertFalse(allowed["access_denied"])
        self.assertEqual(waits, [123000])

    async def _capture_cli(self, path, har, *options, timeout=45):
        return await asyncio.to_thread(
            subprocess.run,
            [
                sys.executable,
                "-I",
                "-B",
                SOURCE / "browserkit.py",
                "--mode",
                "capture",
                "--url",
                self.base + path,
                "--har",
                har,
                *options,
            ],
            cwd=self.tmp,
            capture_output=True,
            text=True,
            timeout=timeout,
        )

    async def test_pending_selector_must_not_click_button_on_denied_document(self):
        har = self.tmp / "pending.har"
        proc = await self._capture_cli(
            "/?waitdeny=1", har, "--click", "#go", "--duration", "1", timeout=30
        )
        self.assertEqual(self.fixtures.pages, 2)
        self.assertFalse(
            any(r.get("phase") == "action" for r in self.fixtures.seen_requests)
        )
        self.assertEqual((proc.returncode, proc.stderr), (1, ""))
        result = json.loads(proc.stdout)
        self.assertTrue(result["access_denied"])
        self.assertEqual(result["status"], 403)
        self.assertEqual(result["action"], {"kind": "selector", "completed": False})
        log = json.loads(Path(result["api_log"]).read_text("utf8"))
        self.assertTrue(log["incomplete"])
        entries = json.loads(har.read_text("utf8"))["log"]["entries"]
        self.assertEqual(
            [
                r["response"]["status"]
                for r in entries
                if r["request"]["url"].startswith(self.base + "/?")
            ],
            [200, 403],
        )
        self.assertFalse(any(r["request"]["method"] == "POST" for r in entries))

    async def test_capture_retains_document_denial_after_recovery(self):
        result = await bk.capture_api_and_ws(self.base + "/?roundtrip=1", 2)
        self.assertEqual(self.fixtures.pages, 3)
        self.assertEqual(result["final_url"], self.base + "/?waitback=1")
        self.assertTrue(result["access_denied"])
        self.assertEqual(result["status"], 200)
        self.assertTrue(Path(result["har"]).is_file())

    async def test_stealth_recognizes_document_denial_during_wait(self):
        result = await bk.stealth_fetch(self.base + "/?waitdeny=1", wait_sec=2)
        self.assertEqual(self.fixtures.pages, 2)
        self.assertEqual(result["final_url"], self.base + "/?deny=403&mode=post")
        self.assertIn('id="go"', result["html"])
        self.assertTrue(result["access_denied"])
        self.assertEqual(result["status"], 403)

    async def test_document_denial_survives_readiness_timeout(self):
        from patchright.async_api import Page
        from patchright.async_api import TimeoutError as ChromeTimeout
        from playwright.async_api import Page as FirefoxPage

        original = {Page: Page.goto, FirefoxPage: FirefoxPage.goto}

        async def short_navigation(page, url, **options):
            await original[type(page)](
                page,
                url,
                **{**options, "wait_until": "commit", "timeout": 10000},
            )
            await asyncio.wait_for(self.fixtures.wait_for_blocking_arrival(), 10)
            # Let the committed document observe the held script before timing out.
            self.assertEqual(await page.evaluate("document.readyState"), "loading")
            if "deny=403" not in url:
                await page.wait_for_selector(
                    '[data-held-ready="yes"]', state="attached", timeout=5000
                )
            await page.wait_for_load_state(
                options.get("wait_until", "load"), timeout=100
            )
            self.fail("Readiness completed despite the held script")

        html = (
            "<title>Held</title><body><script>"
            "if (!location.search.includes('deny=403')) {"
            "  Promise.all(["
            "    fetch('/api/data?phase=load&held=1', {method:'POST',"
            "      body: new Uint8Array([0, 255, 42, 128, 7]), cache:'no-store'})"
            "      .then((response) => response.status),"
            "    new Promise((resolve, reject) => {"
            "      const socket = new WebSocket(`ws://${location.host}/ws`);"
            "      socket.addEventListener('open', () => socket.send('held'));"
            "      socket.addEventListener('message', (event) => {"
            "        if (event.data === 'echo:held') resolve(event.data);"
            "      });"
            "      socket.addEventListener('error', reject);"
            "    }),"
            "  ]).then(([status, echo]) => {"
            "    if (status === 200 && echo === 'echo:held')"
            "      document.documentElement.dataset.heldReady = 'yes';"
            "  });"
            "}"
            "</script>"
            '<script src="/api/data?phase=blocking&hold=1"></script>'
        )
        url = self.base + "/?deny=403"
        with (
            mock.patch.object(sys.modules[__name__], "PAGE", html),
            mock.patch.object(Page, "goto", short_navigation),
            mock.patch.object(FirefoxPage, "goto", short_navigation),
        ):
            with self.assertRaises(ChromeTimeout) as timed_out:
                await bk.capture_api_and_ws(self.base, 0)
            error = timed_out.exception
            notes = getattr(error, "__notes__", [])
            har_notes = [
                note.removeprefix("HAR saved to ")
                for note in notes
                if note.startswith("HAR saved to ")
            ]
            self.assertEqual(len(har_notes), 1)
            control_har = Path(har_notes[0])
            control_log = control_har.with_suffix(".api.json")
            self.assertIn(f"Partial API log saved to {control_log}", notes)
            self.assertTrue(control_har.is_file())
            self.assertTrue(control_log.is_file())
            self.assertGreater(control_har.stat().st_size, 0)
            har_entries = json.loads(control_har.read_text("utf8"))["log"]["entries"]
            self.assertTrue(
                any(
                    entry["request"]["method"] == "POST"
                    and "held=1" in entry["request"]["url"]
                    for entry in har_entries
                )
            )
            partial = json.loads(control_log.read_text("utf8"))
            self.assertTrue(partial["incomplete"])
            self.assertEqual(partial["action"], {"kind": None, "completed": False})
            self.assertIsNone(partial["expectation"])
            self.assertTrue(all(row["phase"] == "load" for row in partial["requests"]))
            posts = [
                row
                for row in partial["requests"]
                if row["method"] == "POST" and "held=1" in row["url"]
            ]
            self.assertEqual(len(posts), 1)
            self.assertEqual(posts[0]["status"], 200)
            self.assertFalse(posts[0]["body_incomplete"])
            self.assertEqual(
                base64.b64decode(posts[0]["postDataBase64"], validate=True),
                bytes([0, 255, 42, 128, 7]),
            )
            self.assertIn(
                "echo:held",
                [frame["payload"] for frame in partial["websocket_frames"]],
            )
            capture = await bk.capture_api_and_ws(url, 0, click="#go")
            self.assertTrue(capture["access_denied"])
            self.assertFalse(capture["action"]["completed"])
            self.assertTrue(Path(capture["har"]).is_file())
            report = await bk.audit_layout(url, [(390, 844), (1440, 900)])
            self.assertTrue(report["access_denied"])
            self.assertEqual(len(report["results"]), 1)
            self.assertTrue(Path(report["results"][0]["screenshot"]).is_file())
            fetch = await bk.stealth_fetch(url, wait_sec=0)
            self.assertTrue(fetch["access_denied"])
            self.assertIn("Held", fetch["html"])
        self.assertEqual(
            sum(q.get("phase") == "blocking" for q in self.fixtures.seen_requests), 4
        )
        self.assertFalse(
            any(q.get("phase") == "action" for q in self.fixtures.seen_requests)
        )

    async def test_capture_initial_denial_skips_callback_and_saves_partial_log(self):
        calls = 0

        async def action(page):
            nonlocal calls
            calls += 1

        har = self.tmp / "denied.har"
        result = await asyncio.wait_for(
            bk.capture_api_and_ws(
                self.base + "/?deny=403&mode=post&q=QUERY_CANARY",
                4,
                har,
                click=action,
                expect_response="/api/data",
            ),
            20,
        )
        self.assertEqual(result["status"], 403)
        self.assertTrue(result["access_denied"])
        self.assertEqual(result["action"], {"kind": "callback", "completed": False})
        self.assertFalse(result["expectation"]["matched"])
        self.assertFalse(result["expectation"]["boundary_captured"])
        self.assertEqual(result["expectation"]["observed_action_statuses"], [])
        self.assertEqual(calls, 0)
        self.assertNotIn(
            "action", [r.get("phase") for r in self.fixtures.seen_requests]
        )
        log = json.loads(Path(result["api_log"]).read_text(encoding="utf-8"))
        self.assertTrue(log["incomplete"])
        self.assertEqual(log["action"], {"kind": "callback", "completed": False})
        self.assertTrue(all(r["phase"] == "load" for r in log["requests"]))
        self.assertTrue(har.is_file())

    async def test_capture_denial_cli_returns_private_stdout_json_exit_one(self):
        har = self.tmp / "denied-cli.har"
        proc = await self._capture_cli(
            "/?deny=403&mode=post&q=QUERY_CANARY",
            har,
            "--duration",
            "4",
            "--click",
            "#go",
            "--expect-response",
            "/api/data",
            timeout=25,
        )
        self.assertEqual(proc.returncode, 1, proc.stderr[-500:])
        self.assertEqual(proc.stderr, "")
        self.assertNotIn("QUERY_CANARY", proc.stdout + proc.stderr)
        payload = json.loads(proc.stdout)
        self.assertTrue(payload["access_denied"])
        self.assertEqual(payload["status"], 403)
        self.assertIn("error", payload)
        self.assertEqual(payload["action"], {"kind": "selector", "completed": False})
        self.assertFalse(payload["expectation"]["matched"])
        self.assertEqual(payload["har"], str(har))
        self.assertTrue(har.is_file())
        log = json.loads(har.with_suffix(".api.json").read_text(encoding="utf-8"))
        self.assertTrue(log["incomplete"])
        self.assertTrue(all(r["phase"] == "load" for r in log["requests"]))
        self.assertNotIn(
            "action", [r.get("phase") for r in self.fixtures.seen_requests]
        )

    async def test_capture_expected_endpoint_denial_preserves_match_without_retry(self):
        har = self.tmp / "denied-endpoint.har"
        result = await asyncio.wait_for(
            bk.capture_api_and_ws(
                self.base + "/?mode=denied",
                1,
                har,
                click="#go",
                expect_response="/api/data",
            ),
            25,
        )
        self.assertEqual(result["status"], 200)
        self.assertTrue(result["access_denied"])
        self.assertTrue(result["action"]["completed"])
        self.assertFalse(result["expectation"]["matched"])
        self.assertEqual(result["expectation"]["observed_action_statuses"], [403])
        actions = [r for r in self.fixtures.seen_requests if r.get("phase") == "action"]
        self.assertEqual(len(actions), 1)
        log = json.loads(Path(result["api_log"]).read_text(encoding="utf-8"))
        self.assertFalse(log["incomplete"])
        self.assertTrue(log["action"]["completed"])

        before = len(actions)
        har2 = self.tmp / "denied-and-ok.har"
        proc = await self._capture_cli(
            "/?mode=denyok&q=QUERY_CANARY",
            har2,
            "--duration",
            "1",
            "--click",
            "#go",
            "--expect-response",
            "/api/data",
            timeout=30,
        )
        self.assertEqual(proc.returncode, 1, proc.stderr[-500:])
        self.assertEqual(proc.stderr, "")
        self.assertNotIn("QUERY_CANARY", proc.stdout + proc.stderr)
        payload = json.loads(proc.stdout)
        self.assertTrue(payload["access_denied"])
        self.assertTrue(payload["expectation"]["matched"])
        self.assertIsNotNone(payload["expectation"]["matched_sequence"])
        self.assertEqual(payload["expectation"]["observed_action_statuses"], [403, 200])
        self.assertIn("error", payload)
        self.assertTrue(har2.exists())
        after = [r for r in self.fixtures.seen_requests if r.get("phase") == "action"]
        self.assertEqual(len(after) - before, 2)

    async def test_capture_unrelated_403_does_not_mask_expected_200(self):
        result = await bk.capture_api_and_ws(
            self.base + "/?denyasset=1&mode=post",
            1,
            self.tmp / "asset-403.har",
            click="#go",
            expect_response="/api/data",
        )
        self.assertFalse(result["access_denied"])
        self.assertTrue(result["expectation"]["matched"])
        self.assertEqual(result["expectation"]["observed_action_statuses"], [200])
        log = json.loads(Path(result["api_log"]).read_text(encoding="utf-8"))
        load = next(r for r in log["requests"] if r["phase"] == "load")
        self.assertEqual(
            (load["url"].split("?")[0], load["status"]), (self.base + "/api/data", 403)
        )

    async def test_stealth_cli_private_success(self):
        url = self.base + "/?input=QUERY_CANARY"
        page = "<title>TITLE_CANARY</title><script>document.cookie='fixture=COOKIE_CANARY'</script>"
        with mock.patch.object(sys.modules[__name__], "PAGE", page):
            raw = await bk.stealth_fetch(url, wait_sec=0)
        self.assertIn("COOKIE_CANARY", [c["value"] for c in raw["cookies"]])
        with (
            mock.patch.object(bk, "stealth_fetch", return_value=raw),
            contextlib.redirect_stdout(io.StringIO()) as out,
        ):
            code = await asyncio.to_thread(
                bk.main, ["--mode", "stealth", "--url", url, "--wait", "0"]
            )
        self.assertEqual(code, 0)
        self.assertNotIn("CANARY", out.getvalue())
        result = json.loads(out.getvalue())
        self.assertNotIn("cookies", result)
        self.assertIn("TITLE_CANARY", Path(result["html_path"]).read_text("utf-8"))
        self.assertEqual(raw["html"], Path(result["html_path"]).read_text("utf-8"))

    async def test_engine_errors_are_private_json(self):
        with socket.socket() as refused:
            refused.bind(("127.0.0.1", 0))
            url = f"http://127.0.0.1:{refused.getsockname()[1]}/?key=QUERY_CANARY"
            for mode in ("stealth", "capture"):
                with self.subTest(mode=mode):
                    args = ["--mode", mode, "--url", url]
                    if mode == "capture":
                        args.extend(["--har", str(self.tmp / "refused.har")])
                    proc = await asyncio.to_thread(
                        subprocess.run,
                        [sys.executable, "-I", "-B", SOURCE / "browserkit.py", *args],
                        cwd=self.tmp,
                        capture_output=True,
                        timeout=110,
                    )
                    self.assertEqual(proc.returncode, 1)
                    self.assertNotIn(b"QUERY_CANARY", proc.stdout + proc.stderr)
                    self.assertNotIn(b"Traceback", proc.stderr)
                    self.assertIn("error_type", json.loads(proc.stderr))

    async def test_capture_records_click_response_and_both_websocket_directions(self):
        result = await bk.capture_api_and_ws(
            self.base + "/",
            duration_sec=1.5,
            click="#go",
            expect_response="/api/data",
        )
        self.assertEqual(result["status"], 200)
        self.assertTrue(result["action"]["completed"])
        self.assertTrue(result["expectation"]["matched"])
        self.assertEqual(result["expectation"]["observed_action_statuses"], [200])
        self.assertGreater(result["har_bytes"], 0)
        self.assertTrue(
            Path(result["har"]).is_relative_to(self.tmp / "root" / "artifacts" / "runs")
        )
        api = json.loads(Path(result["api_log"]).read_text(encoding="utf-8"))
        requests = api["requests"]
        load = next(r for r in requests if "phase=load" in r["url"])
        action = next(r for r in requests if "phase=action" in r["url"])
        self.assertEqual(load["phase"], "load")
        self.assertEqual(action["phase"], "action")
        self.assertLess(load["sequence"], action["sequence"])
        self.assertEqual(action["status"], 200)
        self.assertEqual(api["expectation"], result["expectation"])
        frames = api["websocket_frames"]
        self.assertIn(
            {
                "url": f"ws://127.0.0.1:{self.fixtures.port}/ws",
                "direction": "sent",
                "opcode": 1,
                "payload": "hello-fixture",
            },
            frames,
        )
        self.assertIn(
            {
                "url": f"ws://127.0.0.1:{self.fixtures.port}/ws",
                "direction": "received",
                "opcode": 1,
                "payload": "echo:hello-fixture",
            },
            frames,
        )

    async def test_capture_does_not_count_pending_load_response_as_click_result(self):
        result_path = self.tmp / "root" / "artifacts" / "runs" / "noop" / "session.har"
        with self.assertRaises(bk.CaptureExpectationError) as caught:
            await bk.capture_api_and_ws(
                self.base + "/?mode=noop",
                duration_sec=1.0,
                har_path=result_path,
                click="#noop",
                expect_response="/api/data",
            )
        self.assertTrue(
            self.fixtures.release_load.is_set(),
            "load response was not released by the actual click",
        )
        result = caught.exception.result
        self.assertFalse(result["expectation"]["matched"])
        self.assertEqual(result["expectation"]["observed_action_statuses"], [])
        api = json.loads(Path(result["api_log"]).read_text(encoding="utf-8"))
        load_responses = [
            r
            for r in api["requests"]
            if "phase=load" in r["url"] and r["status"] == 200
        ]
        self.assertEqual(len(load_responses), 1)
        self.assertEqual(load_responses[0]["phase"], "load")
        self.assertTrue(
            any(
                "release-load" in r["url"] and r["phase"] == "action"
                for r in api["requests"]
            )
        )
        self.assertFalse(
            any(
                "/api/data" in r["url"] and r["phase"] == "action"
                for r in api["requests"]
            )
        )
        self.assertTrue(result_path.with_suffix(".api.json").is_file())
        self.assertTrue(Path(result["har"]).is_file())

    async def test_capture_rejects_load_request_while_disabled_click_is_waiting(self):
        result_path = (
            self.tmp / "root" / "artifacts" / "runs" / "disabled" / "session.har"
        )
        with self.assertRaises(bk.CaptureExpectationError) as caught:
            await bk.capture_api_and_ws(
                self.base + "/?mode=enable",
                duration_sec=1.0,
                har_path=result_path,
                click="#go",
                expect_response="/api/data",
            )
        self.assertTrue(
            any(r.get("enable") == "1" for r in self.fixtures.seen_requests)
        )
        self.assertTrue(
            any(r.get("unrelated") == "1" for r in self.fixtures.seen_requests)
        )
        result = caught.exception.result
        self.assertFalse(result["expectation"]["matched"])
        self.assertEqual(result["expectation"]["observed_action_statuses"], [])
        api = json.loads(Path(result["api_log"]).read_text(encoding="utf-8"))
        load = next(
            r for r in api["requests"] if r["url"].endswith("phase=load&enable=1")
        )
        self.assertEqual((load["phase"], load["status"]), ("load", 200))
        action = next(r for r in api["requests"] if r["url"].endswith("/api/unrelated"))
        self.assertEqual(action["phase"], "action")

    async def test_capture_accepts_sync_xhr_started_before_document_marker_listener(
        self,
    ):
        result_path = (
            self.tmp / "root" / "artifacts" / "runs" / "window-xhr" / "session.har"
        )
        result = await bk.capture_api_and_ws(
            self.base + "/?mode=windowxhr",
            duration_sec=1.0,
            har_path=result_path,
            click="#go",
            expect_response="/api/data",
        )
        self.assertTrue(result["expectation"]["boundary_captured"])
        self.assertTrue(result["expectation"]["matched"])
        self.assertEqual(result["expectation"]["observed_action_statuses"], [200])
        api = json.loads(Path(result["api_log"]).read_text(encoding="utf-8"))
        request = next(r for r in api["requests"] if "sync=1" in r["url"])
        self.assertEqual((request["phase"], request["status"]), ("action", 200))

    async def test_window_click_handler_cannot_hide_target_denial(self):
        for suffix, status in [
            ("&denied", 403),
            ("&denyasset=1", 200),
            ("&clear=1", 200),
        ]:
            with self.subTest(status=status, suffix=suffix):
                result = await bk.capture_api_and_ws(
                    self.base + "/?mode=stopprop" + suffix,
                    1,
                    click="#go",
                    expect_response="/api/data",
                )
                self.assertEqual(result["access_denied"], status == 403)
                self.assertTrue(result["expectation"]["boundary_captured"])
                self.assertEqual(result["expectation"]["matched"], status == 200)
                self.assertEqual(
                    result["expectation"]["observed_action_statuses"], [status]
                )

    async def test_capture_rejects_selector_expectation_without_trusted_boundary_marker(
        self,
    ):
        result_path = (
            self.tmp / "root" / "artifacts" / "runs" / "no-marker" / "session.har"
        )
        # The real click and fetch happen, but the trusted binding notification is dropped.
        with (
            mock.patch.object(
                bk._ClickWatcher, "_on_binding", lambda self, params: None
            ),
            self.assertRaises(bk.CaptureExpectationError) as caught,
        ):
            await bk.capture_api_and_ws(
                self.base + "/?mode=stopprop",
                duration_sec=0.8,
                har_path=result_path,
                click="#go",
                expect_response="/api/data",
            )
        result = caught.exception.result
        self.assertIn("boundary was not captured", str(caught.exception))
        self.assertFalse(result["expectation"]["boundary_captured"])
        self.assertFalse(result["expectation"]["matched"])
        self.assertEqual(result["expectation"]["observed_action_statuses"], [])
        api = json.loads(Path(result["api_log"]).read_text(encoding="utf-8"))
        self.assertTrue(
            any(
                r["url"].endswith("/api/data?phase=action") and r["status"] == 200
                for r in api["requests"]
            )
        )

    async def test_capture_rejects_response_arriving_after_window_closed(self):
        result_path = self.tmp / "root" / "artifacts" / "runs" / "late" / "session.har"
        with self.assertRaises(bk.CaptureExpectationError) as caught:
            await bk.capture_api_and_ws(
                self.base + "/?mode=late",
                duration_sec=0.15,
                har_path=result_path,
                click="#go",
                expect_response="/api/data",
            )
        result = caught.exception.result
        self.assertFalse(result["expectation"]["matched"])
        self.assertEqual(result["expectation"]["observed_action_statuses"], [])

    async def test_page_cannot_access_click_binding(self):
        result = await bk.capture_api_and_ws(
            self.base + "/?mode=bindingprobe",
            1,
            self.tmp / "bindingprobe.har",
            click="#go",
            expect_response="/api/data",
        )
        self.assertFalse(result["access_denied"])
        self.assertTrue(result["action"]["completed"])
        self.assertTrue(result["expectation"]["boundary_captured"])
        self.assertTrue(result["expectation"]["matched"])
        action = next(
            r for r in self.fixtures.seen_requests if r.get("phase") == "action"
        )
        self.assertEqual(action.get("leaked"), "")

    async def test_native_form_post_attribution_statuses_and_cli_exit_codes(self):
        cases = [
            ("ok", "200", 0, 200, True, False),
            ("redirect", "302", 0, 302, True, False),
            ("denied", "200", 1, 403, False, True),
        ]
        for case, expected_status, code, observed, matched, denied in cases:
            with self.subTest(case=case):
                self.fixtures.native_requests.clear()
                har = self.tmp / f"native-{case}.har"
                proc = await self._capture_cli(
                    f"/native?case={case}",
                    har,
                    "--duration",
                    "1",
                    "--click",
                    "#native-submit",
                    "--expect-response",
                    "/native-submit",
                    "--expect-status",
                    expected_status,
                    timeout=30,
                )
                self.assertEqual(proc.returncode, code, proc.stderr[-500:])
                self.assertEqual(proc.stderr, "")
                payload = json.loads(proc.stdout)
                self.assertEqual(payload["access_denied"], denied)
                self.assertEqual(payload["status"], 403 if denied else 200)
                self.assertEqual(payload["action"]["kind"], "selector")
                self.assertTrue(payload["action"]["completed"])
                self.assertTrue(payload["expectation"]["boundary_captured"])
                self.assertEqual(
                    payload["expectation"]["observed_action_statuses"], [observed]
                )
                self.assertEqual(payload["expectation"]["matched"], matched)
                if denied:
                    self.assertIn("error", payload)
                posts = [r for r in self.fixtures.native_requests if r[0] == "POST"]
                self.assertEqual(posts, [("POST", "/native-submit", case)])
                gets = [r for r in self.fixtures.native_requests if r[0] == "GET"]
                expected_gets = (
                    [("GET", "/native-done", "done")] if case == "redirect" else []
                )
                self.assertEqual(gets, expected_gets)
                self.assertTrue(har.is_file())
                entries = json.loads(har.read_text("utf8"))["log"]["entries"]
                native_posts = [
                    e
                    for e in entries
                    if e["request"]["method"] == "POST"
                    and "/native-submit" in e["request"]["url"]
                ]
                self.assertEqual(
                    [e["response"]["status"] for e in native_posts], [observed]
                )
                log = json.loads(har.with_suffix(".api.json").read_text("utf8"))
                self.assertTrue(log["action"]["completed"])
                self.assertFalse(log["incomplete"])
                action_rows = [
                    r
                    for r in log["requests"]
                    if r["phase"] == "action" and r["method"] == "POST"
                ]
                self.assertEqual([r["status"] for r in action_rows], [observed])

    async def test_native_form_403_captures_timestamp_without_duration_wait(self):
        original = asyncio.sleep
        waits = []

        async def record_wait(delay, *args, **kwargs):
            waits.append(delay)
            return await original(delay, *args, **kwargs)

        delay = 2.375
        with mock.patch.object(bk.asyncio, "sleep", side_effect=record_wait):
            result = await bk.capture_api_and_ws(
                self.base + "/native?case=denied",
                delay,
                self.tmp / "native-denied-nowait.har",
                click="#native-submit",
                expect_response="/native-submit",
            )
        self.assertNotIn(delay, waits)
        self.assertTrue(result["access_denied"])
        self.assertEqual(result["status"], 403)
        self.assertTrue(result["action"]["completed"])
        self.assertTrue(result["expectation"]["boundary_captured"])
        self.assertEqual(result["expectation"]["observed_action_statuses"], [403])
        self.assertEqual(
            [r for r in self.fixtures.native_requests if r[0] == "POST"],
            [("POST", "/native-submit", "denied")],
        )

    async def test_fetch_and_xhr_403_followed_by_navigation_are_denied(self):
        for mode in ("navfetch", "navxhr"):
            with self.subTest(mode=mode):
                self.fixtures.seen_requests.clear()
                har = self.tmp / f"{mode}.har"
                proc = await self._capture_cli(
                    f"/?mode={mode}&q=QUERY_CANARY",
                    har,
                    "--duration",
                    "1",
                    "--click",
                    "#go",
                    "--expect-response",
                    "/api/data",
                    timeout=30,
                )
                self.assertEqual(proc.returncode, 1, proc.stderr[-500:])
                self.assertEqual(proc.stderr, "")
                self.assertNotIn("QUERY_CANARY", proc.stdout + proc.stderr)
                payload = json.loads(proc.stdout)
                self.assertTrue(payload["access_denied"])
                self.assertTrue(payload["action"]["completed"])
                self.assertTrue(payload["expectation"]["boundary_captured"])
                self.assertEqual(
                    payload["expectation"]["observed_action_statuses"], [403]
                )
                self.assertFalse(payload["expectation"]["matched"])
                self.assertIn("error", payload)
                actions = [
                    r for r in self.fixtures.seen_requests if r.get("phase") == "action"
                ]
                self.assertEqual([r.get("code") for r in actions], ["403"])
                self.assertTrue(har.is_file())
                log = json.loads(har.with_suffix(".api.json").read_text("utf8"))
                self.assertFalse(log["incomplete"])
                self.assertTrue(log["action"]["completed"])

    async def test_cli_capture_success_and_expectation_failure_codes(self):
        options = [
            "--duration",
            "2",
            "--click",
            "#go",
            "--expect-response",
            "/api/data",
            "--expect-status",
            "200",
        ]
        success_har = self.tmp / "cli-success.har"
        ok = await self._capture_cli(
            "/?q=QUERY_CANARY&denyasset=1", success_har, *options
        )
        self.assertEqual(ok.returncode, 0, ok.stderr[-500:])
        self.assertNotIn("QUERY_CANARY", ok.stdout + ok.stderr)
        ok_result = json.loads(ok.stdout)
        self.assertFalse(ok_result["access_denied"])
        self.assertTrue(ok_result["expectation"]["matched"])
        self.assertEqual(ok_result["expectation"]["observed_action_statuses"], [200])
        self.assertTrue(success_har.is_file())
        fail_har = self.tmp / "cli-wrong-status.har"
        self.fixtures.seen_requests.clear()
        failed = await self._capture_cli(
            "/?mode=wrongstatus&q=QUERY_CANARY", fail_har, *options
        )
        self.assertEqual(failed.returncode, 1, failed.stderr[-500:])
        self.assertEqual(failed.stderr, "")
        self.assertNotIn("QUERY_CANARY", failed.stdout + failed.stderr)
        failed_result = json.loads(failed.stdout)
        self.assertEqual(
            failed_result["error"],
            "Expected API response was not confirmed. Check the private capture log. Do not repeat the request.",
        )
        self.assertFalse(failed_result["access_denied"])
        self.assertEqual(failed_result["har"], str(fail_har))
        self.assertEqual(
            failed_result["expectation"]["observed_action_statuses"], [500]
        )
        self.assertFalse(failed_result["expectation"]["matched"])
        actions = [r for r in self.fixtures.seen_requests if r.get("phase") == "action"]
        self.assertEqual(actions, [{"phase": "action", "code": "500"}])
        self.assertTrue(fail_har.is_file())
        entries = json.loads(fail_har.read_text("utf8"))["log"]["entries"]
        posts = [
            e
            for e in entries
            if e["request"]["method"] == "POST" and "/api/data" in e["request"]["url"]
        ]
        self.assertEqual(len(posts), 1)
        self.assertEqual(posts[0]["response"]["status"], 500)
        log = json.loads(fail_har.with_suffix(".api.json").read_text("utf8"))
        action_rows = [r for r in log["requests"] if r["phase"] == "action"]
        self.assertEqual(
            [(r["method"], r["status"]) for r in action_rows], [("POST", 500)]
        )
        self.assertEqual(log["expectation"]["expected_status"], 200)
        self.assertFalse(log["expectation"]["matched"])

    async def test_selector_timeout_keeps_private_request_bytes_and_frames(self):
        missing_har = self.tmp / "cli-missing-selector.har"
        payload = bytes([0, 255, 42, 128, 7])
        page = PAGE.replace(
            "const socket =",
            "fetch('/api/upload', {method:'POST', body:new Uint8Array([0,255,42,128,7])});"
            "const socket =",
        )
        with mock.patch.object(sys.modules[__name__], "PAGE", page):
            missing = await self._capture_cli(
                "/", missing_har, "--duration", "0", "--click", "#missing"
            )
        self.assertEqual(self.fixtures.uploads, [payload])
        self.assertEqual(missing.returncode, 1, missing.stderr[-500:])
        self.assertEqual(missing.stdout, "")
        self.assertNotIn("Traceback", missing.stderr)
        error = json.loads(missing.stderr)
        self.assertEqual(
            error,
            {
                "error": "Browser action timed out before completing.",
                "error_type": "TimeoutError",
                "har": str(missing_har),
            },
        )
        self.assertTrue(missing_har.is_file())
        self.assertFalse(missing_har.with_suffix(".api.json").exists())
        partial = missing_har.with_suffix(".partial.api.json")
        self.assertTrue(partial.is_file())
        log = json.loads(partial.read_text("utf8"))
        self.assertTrue(log["incomplete"])
        self.assertEqual(log["action"], {"kind": "selector", "completed": False})
        (upload,) = [r for r in log["requests"] if r["url"].endswith("/api/upload")]
        self.assertEqual(base64.b64decode(upload["postDataBase64"]), payload)
        self.assertIn(
            "echo:hello-fixture", [f["payload"] for f in log["websocket_frames"]]
        )

    async def test_native_form_click_timeout_after_post_warns_outcome_unknown(self):
        har = self.tmp / "native-click-timeout.har"
        self.fixtures.native_requests.clear()
        proc = await self._capture_cli(
            "/native?case=hold",
            har,
            "--duration",
            "0",
            "--click",
            "#native-submit",
            timeout=25,
        )
        self.assertEqual(proc.returncode, 1, proc.stderr[-500:])
        self.assertEqual(proc.stdout, "")
        self.assertNotIn("Traceback", proc.stderr)
        self.assertEqual(
            json.loads(proc.stderr),
            {
                "error": "The browser action timed out. The outcome is unknown. Do not repeat the request.",
                "error_type": "TimeoutError",
                "har": str(har),
            },
        )
        posts = [r for r in self.fixtures.native_requests if r[0] == "POST"]
        self.assertEqual(posts, [("POST", "/native-submit", "hold")])
        self.assertTrue(har.is_file())
        entries = json.loads(har.read_text("utf8"))["log"]["entries"]
        native_posts = [
            e
            for e in entries
            if e["request"]["method"] == "POST"
            and "/native-submit" in e["request"]["url"]
        ]
        self.assertEqual(len(native_posts), 1)

    async def test_cli_reports_only_saved_fallback_journal_when_har_publication_fails(
        self,
    ):
        for journal_outcome in ("saved", "failed"):
            with self.subTest(journal_outcome=journal_outcome):
                har = self.tmp / f"fallback-journal-{journal_outcome}.har"
                self.fixtures.native_requests.clear()
                script = textwrap.dedent(
                    f"""
                    import errno, sys
                    from pathlib import Path
                    sys.path.insert(0, {str(SOURCE)!r})
                    import browserkit as bk
                    original_rename = Path.rename
                    requested = Path({str(har)!r})
                    def fail_publication(path, destination):
                        if Path(destination) == requested and path.name == requested.name:
                            raise PermissionError(errno.EACCES, "SYNTHETIC_PUBLISH_FAILURE")
                        return original_rename(path, destination)
                    Path.rename = fail_publication
                    if {journal_outcome!r} == "failed":
                        def fail_journal(path, *args, **kwargs):
                            Path(path).write_bytes(b"partial journal without completion")
                            raise OSError(errno.ENOSPC, "SYNTHETIC_JOURNAL_FAILURE")
                        bk._write_api_log = fail_journal
                    raise SystemExit(bk.main(sys.argv[1:]))
                    """
                )
                proc = await asyncio.to_thread(
                    subprocess.run,
                    [
                        sys.executable,
                        "-I",
                        "-B",
                        "-c",
                        script,
                        "--mode",
                        "capture",
                        "--url",
                        self.base + "/native?case=hold",
                        "--har",
                        str(har),
                        "--duration",
                        "0",
                        "--click",
                        "#native-submit",
                    ],
                    cwd=self.tmp,
                    capture_output=True,
                    text=True,
                    timeout=25,
                )
                self.assertEqual(proc.returncode, 1, proc.stderr[-500:])
                self.assertEqual(proc.stdout, "")
                self.assertNotIn("Traceback", proc.stderr)
                self.assertNotIn("synthetic", proc.stderr.lower())
                payload = json.loads(proc.stderr)
                self.assertEqual(
                    (payload["error"], payload["error_type"]),
                    (
                        "The browser action timed out. The outcome is unknown. Do not repeat the request.",
                        "TimeoutError",
                    ),
                )
                self.assertNotIn("har", payload)
                self.assertEqual(
                    self.fixtures.native_requests,
                    [("POST", "/native-submit", "hold")],
                )
                self.assertFalse(har.exists())
                journals = list(
                    self.tmp.glob(
                        f"fallback-journal-{journal_outcome}.partial-*.api.json"
                    )
                )
                self.assertEqual(len(journals), 1)
                if journal_outcome == "saved":
                    reported = Path(payload["api_log"])
                    self.assertTrue(reported.is_absolute())
                    self.assertEqual(reported, journals[0])
                    journal = json.loads(reported.read_text("utf8"))
                    self.assertTrue(journal["incomplete"])
                    posts = [r for r in journal["requests"] if r["method"] == "POST"]
                    self.assertEqual(len(posts), 1)
                    self.assertIn("/native-submit", posts[0]["url"])
                else:
                    self.assertNotIn("api_log", payload)
                    self.assertTrue(journals[0].is_file())

    async def test_powershell_workflow_preserves_process_exit_and_reuses_har(self):
        example = (
            (PROJECT / "skills" / "browserkit" / "SKILL.md")
            .read_text("utf8")
            .split("```powershell\n")[1]
            .split("```")[0]
        )
        self.assertIn("$url = 'https://example.com'", example)
        self.assertIn("--duration 15", example)
        example = (
            example.replace(
                "$py = 'C:/Z/py/.venv/Scripts/python.exe'",
                f"$py = '{Path(sys.executable).as_posix()}'",
            )
            .replace(
                "$bk = 'C:/opt/node/MagicOpenCode/browser/src/python/browserkit.py'",
                f"$bk = '{(SOURCE / 'browserkit.py').as_posix()}'",
            )
            .replace(
                "C:/opt/node/MagicOpenCode/browser/src/python/capture_tools.py",
                (SOURCE / "capture_tools.py").as_posix(),
            )
        )
        for name, query, options, code, posts in [
            ("ok", "mode=post", "--click '#go' --expect-response /api/data", 0, 1),
            ("denied", "deny=403&mode=post", "--click '#go'", 1, 0),
            ("mismatch", "mode=post", "--click '#go' --expect-response /wrong", 1, 1),
            ("selector", "mode=post", "--click '#missing'", 1, 0),
            ("usage", "mode=post", "--expect-status 200", 2, 0),
        ]:
            with self.subTest(name=name):
                self.fixtures.seen_requests.clear()
                har = self.tmp / f"{name}.har"
                script = example.replace(
                    "$url = 'https://example.com'", f"$url = '{self.base}/?{query}'"
                ).replace(
                    "--duration 15", f"--duration 1 --har '{har.as_posix()}' {options}"
                )
                result = await asyncio.to_thread(
                    subprocess.run,
                    ["pwsh", "-NoProfile", "-NonInteractive", "-Command", script],
                    cwd=self.tmp,
                    capture_output=True,
                    text=True,
                    timeout=45,
                )
                self.assertEqual(result.returncode, code)
                self.assertEqual(har.is_file(), code != 2)
                self.assertEqual('"endpoints"' in result.stdout, code != 2)
                if code == 1:
                    self.assertIn(str(har), result.stderr)
                self.assertNotIn("fixture-payload", result.stdout + result.stderr)
                self.assertEqual(
                    sum(
                        r.get("phase") == "action" for r in self.fixtures.seen_requests
                    ),
                    posts,
                )

    async def test_form_example_reports_denial_and_recovers_mismatch_har(self):
        doc = PROJECT / "docs" / "reverse_engineering_api.md"
        example = textwrap.dedent(
            doc.read_text("utf8").split("```python\n")[1].split("```")[0]
        )
        kit = self.tmp / "kit"
        kit.mkdir()
        shutil.copyfile(SOURCE / "browserkit.py", kit / "browserkit.py")
        documented_source = r"C:\opt\node\MagicOpenCode\browser\src\python"
        self.assertIn(documented_source, example)
        script = example.replace(documented_source, str(kit)).replace(
            "duration_sec=10,", "duration_sec=1,"
        )
        for query, status, code, submitted in [
            ("mode=form", 200, 0, ["Ada"]),
            ("mode=form&deny=403", 200, 1, []),
            ("mode=form", 403, 1, ["Ada"]),
            ("mode=form", 500, 1, ["Ada"]),
            ("mode=invalid-form", 200, 1, []),
        ]:
            with self.subTest(query=query, status=status):
                self.fixtures.form_status = status
                self.fixtures.form_values.clear()
                env = os.environ.copy()
                env["BROWSERKIT_DATA_DIR"] = str(kit)
                result = await asyncio.to_thread(
                    subprocess.run,
                    [
                        sys.executable,
                        "-I",
                        "-B",
                        "-c",
                        script,
                        self.base + "/?" + query,
                    ],
                    cwd=self.tmp,
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=50,
                )
                self.assertEqual(result.returncode, code)
                self.assertEqual(self.fixtures.form_values, submitted)
                self.assertNotIn("Traceback", result.stderr)
                har = Path(result.stdout.strip())
                self.assertTrue(har.is_relative_to(kit) and har.is_file())
                log = json.loads(har.with_suffix(".api.json").read_text("utf8"))
                self.assertEqual(log["incomplete"], not submitted)
                self.assertNotIn("Ada", result.stdout + result.stderr)

    async def test_form_callback_fills_once_and_captures_response(self):
        async def fill_lead(page):
            await page.fill("#name", "Ada")
            await page.click("#submit")

        result = await bk.capture_api_and_ws(
            self.base + "/?mode=form",
            1,
            click=fill_lead,
            expect_response="/api/form",
        )
        self.assertEqual(self.fixtures.form_values, ["Ada"])
        self.assertEqual(result["title"], "Ada")
        self.assertEqual(result["action"], {"kind": "callback", "completed": True})
        api = json.loads(Path(result["api_log"]).read_text(encoding="utf-8"))
        posts = [r for r in api["requests"] if r["method"] == "POST"]
        self.assertEqual(len(posts), 1)
        self.assertEqual(json.loads(posts[0]["postData"]), {"name": "Ada"})
        entries = json.loads(Path(result["har"]).read_text(encoding="utf-8"))["log"][
            "entries"
        ]
        post = next(e for e in entries if e["request"]["method"] == "POST")
        self.assertEqual(
            json.loads(post["request"]["postData"]["text"]), {"name": "Ada"}
        )
        self.assertEqual(
            json.loads(post["response"]["content"]["text"]), {"name": "Ada"}
        )

    async def test_download_callback_saves_exact_file_bytes(self):
        destination = self.tmp / "downloads" / "fixture.txt"
        destination.parent.mkdir()

        async def download(page):
            async with page.expect_download() as pending:
                await page.click("#download-link")
            item = await pending.value
            self.assertEqual(item.suggested_filename, "fixture.txt")
            await item.save_as(str(destination))

        result = await bk.capture_api_and_ws(self.base, 0, click=download)
        self.assertEqual(destination.read_bytes(), b"download-fixture-content\n")
        self.assertEqual(result["action"], {"kind": "callback", "completed": True})
        self.assertTrue(Path(result["har"]).is_file())

    async def test_upload_callback_sends_attachment_and_records_api_response(self):
        source = self.tmp / "attachment.txt"
        source.write_bytes(b"attachment-fixture\n")

        async def upload(page):
            await page.set_input_files("#attachment", str(source))
            await page.click("#send-attachment")

        result = await bk.capture_api_and_ws(
            self.base + "/?mode=upload",
            1,
            click=upload,
            expect_response="/api/upload",
        )
        self.assertEqual(self.fixtures.uploads, [b"attachment-fixture\n"])
        self.assertTrue(result["expectation"]["matched"])
        api = json.loads(Path(result["api_log"]).read_text(encoding="utf-8"))
        match = next(
            r
            for r in api["requests"]
            if r["sequence"] == result["expectation"]["matched_sequence"]
        )
        self.assertEqual(
            (match["method"], match["url"], match["status"]),
            ("POST", self.base + "/api/upload", 200),
        )
        self.assertEqual(match["phase"], "action")
        entries = json.loads(Path(result["har"]).read_text(encoding="utf-8"))["log"][
            "entries"
        ]
        upload_entry = next(
            e for e in entries if e["request"]["url"].endswith("/api/upload")
        )
        self.assertEqual(upload_entry["response"]["content"]["text"], "received:19")

    async def test_popup_callback_reads_and_closes_its_page(self):
        captured = {}

        async def read_popup(page):
            async with page.expect_popup() as pending:
                await page.click("#open-popup")
            popup = await pending.value
            await popup.wait_for_load_state("domcontentloaded")
            captured.update(
                url=popup.url,
                title=await popup.title(),
                text=await popup.text_content("#popup"),
            )
            await popup.close()
            self.assertTrue(popup.is_closed())

        result = await bk.capture_api_and_ws(
            self.base + "/?mode=popup", 0, click=read_popup
        )
        self.assertEqual(
            captured,
            {
                "url": self.base + "/popup",
                "title": "Popup fixture",
                "text": "Popup content",
            },
        )
        self.assertEqual(result["action"], {"kind": "callback", "completed": True})
        self.assertTrue(Path(result["har"]).is_file())

    async def test_audit_initial_denial_skips_callback_and_remaining_viewports(self):
        calls = 0

        async def action(page):
            nonlocal calls
            calls += 1

        report = await asyncio.wait_for(
            bk.audit_layout(
                self.base + "/?deny=403",
                [(1440, 900), (390, 844)],
                action=action,
            ),
            25,
        )
        self.assertEqual(len(report["results"]), 1)
        self.assertEqual(calls, 0)
        self.assertEqual(self.fixtures.pages, 1)
        self.assertTrue(report["access_denied"])
        view = report["results"][0]
        self.assertTrue(view["access_denied"])
        self.assertEqual((view["initial_status"], view["status"]), (403, 403))
        self.assertTrue(Path(view["screenshot"]).is_file())
        saved = json.loads(Path(report["report"]).read_text(encoding="utf-8"))
        self.assertTrue(saved["access_denied"])
        self.assertEqual(saved["results"], report["results"])

        self.fixtures.pages = 0
        script = self.tmp / "isolated-kit" / "browserkit.py"
        script.parent.mkdir(parents=True)
        shutil.copyfile(SOURCE / "browserkit.py", script)
        env = os.environ.copy()
        env["BROWSERKIT_DATA_DIR"] = str(script.parent)
        proc = await asyncio.to_thread(
            subprocess.run,
            [
                sys.executable,
                "-I",
                "-B",
                script,
                "--mode",
                "audit",
                "--url",
                self.base + "/?deny=403&q=QUERY_CANARY",
                "--viewports",
                "1440x900,390x844",
            ],
            cwd=self.tmp,
            env=env,
            capture_output=True,
            text=True,
            timeout=25,
        )
        self.assertEqual(proc.returncode, 1, proc.stderr[-500:])
        self.assertEqual(proc.stderr, "")
        self.assertNotIn("QUERY_CANARY", proc.stdout + proc.stderr)
        payload = json.loads(proc.stdout)
        self.assertTrue(payload["access_denied"])
        self.assertIn("error", payload)
        self.assertEqual(len(payload["results"]), 1)
        self.assertEqual(payload["results"][0]["status"], 403)
        self.assertTrue(payload["results"][0]["access_denied"])
        report_path = Path(payload["report"])
        self.assertTrue(report_path.is_file())
        self.assertTrue(report_path.is_relative_to(self.tmp / "isolated-kit"))
        self.assertEqual(self.fixtures.pages, 1)

    async def test_audit_action_denial_stops_before_next_viewport(self):
        calls = []

        async def navigate(page):
            calls.append(1)
            response = await page.goto(self.base + "/api/data?code=403")
            self.assertEqual(response.status, 403)

        report = await asyncio.wait_for(
            bk.audit_layout(
                self.base,
                [(1440, 900), (390, 844)],
                action=navigate,
            ),
            30,
        )
        self.assertEqual(len(report["results"]), 1)
        self.assertEqual(calls, [1])
        self.assertEqual(self.fixtures.pages, 1)
        self.assertTrue(report["access_denied"])
        view = report["results"][0]
        self.assertTrue(view["access_denied"])
        self.assertEqual((view["initial_status"], view["status"]), (200, 403))
        self.assertTrue(Path(view["screenshot"]).is_file())
        saved = json.loads(Path(report["report"]).read_text(encoding="utf-8"))
        self.assertTrue(saved["access_denied"])
        self.assertEqual(saved["results"], report["results"])

    async def test_audit_waits_for_denial_before_calling_callback(self):
        calls = []

        async def action(page):
            calls.append(1)

        report = await asyncio.wait_for(
            bk.audit_layout(
                self.base + "/?waitdeny=1",
                [(1440, 900), (390, 844)],
                action=action,
            ),
            25,
        )
        self.assertEqual(len(report["results"]), 1)
        self.assertEqual(calls, [])
        self.assertEqual(self.fixtures.pages, 2)
        self.assertTrue(report["access_denied"])
        view = report["results"][0]
        self.assertTrue(view["access_denied"])
        self.assertEqual((view["initial_status"], view["status"]), (200, 403))
        self.assertTrue(Path(view["screenshot"]).is_file())

    async def test_audit_latches_denial_before_callback_even_if_page_recovers(self):
        calls = []

        async def action(page):
            calls.append(1)

        report = await asyncio.wait_for(
            bk.audit_layout(
                self.base + "/?roundtrip=1",
                [(1440, 900), (390, 844)],
                action=action,
            ),
            25,
        )
        self.assertEqual(len(report["results"]), 1)
        self.assertEqual(calls, [])
        self.assertEqual(self.fixtures.pages, 3)
        self.assertTrue(report["access_denied"])
        view = report["results"][0]
        self.assertTrue(view["access_denied"])
        self.assertEqual((view["initial_status"], view["status"]), (200, 200))
        self.assertEqual(view["final_url"], self.base + "/?waitback=1")
        self.assertEqual(view["title"], "Back")
        self.assertTrue(Path(view["screenshot"]).is_file())

    async def test_audit_action_denial_survives_history_url_change(self):
        calls = []

        async def navigate(page):
            calls.append(1)
            response = await page.goto(self.base + "/?deny=403&mode=post")
            self.assertEqual(response.status, 403)
            await page.evaluate("history.replaceState(null, '', '/clean')")

        report = await asyncio.wait_for(
            bk.audit_layout(
                self.base,
                [(1440, 900), (390, 844)],
                action=navigate,
            ),
            30,
        )
        self.assertEqual(len(report["results"]), 1)
        self.assertEqual(calls, [1])
        self.assertEqual(self.fixtures.pages, 2)
        self.assertTrue(report["access_denied"])
        view = report["results"][0]
        self.assertTrue(view["access_denied"])
        self.assertEqual((view["initial_status"], view["status"]), (200, None))
        self.assertEqual(view["final_url"], self.base + "/clean")
        self.assertTrue(Path(view["screenshot"]).is_file())

    async def test_audit_reads_text_only_for_findings_that_need_it(self):
        measured = []

        async def inspect(page):
            measured.append(
                await page.evaluate(
                    """() => {
                    document.body.replaceChildren(...Array.from({length: 1000}, () => {
                        const item = document.createElement('div');
                        item.textContent = 'normal';
                        return item;
                    }));
                    let reads = 0;
                    const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'innerText');
                    for (const item of document.querySelectorAll('body *')) {
                        Object.defineProperty(item, 'innerText', {
                            get() { reads++; return descriptor.get.call(item); },
                        });
                    }
                    const result = ("""
                    + bk.LAYOUT_JS
                    + """)();
                    return [result.elements_checked, reads, result.samples_total,
                            result.overflow_count, result.zero_size_count];
                }"""
                )
            )

        await bk.capture_api_and_ws(
            self.base, 0, self.tmp / "layout.har", click=inspect
        )
        self.assertEqual(measured, [[1000, 0, 0, 0, 0]])

    async def test_audit_action_reports_interaction_overflow_and_console_errors(self):
        viewports = [(1440, 900), (390, 844)]
        control = await bk.audit_layout(self.base + "/?mode=drawer", viewports)
        self.assertEqual(control["results"][0]["overflow_count"], 0)
        self.assertNotIn(
            "Drawer content", [s["text"] for s in control["results"][1]["samples"]]
        )
        self.assertEqual(control["results"][0]["console_errors"], [])

        calls = 0

        async def open_drawer(page):
            nonlocal calls
            calls += 1
            await page.click("#drawer-toggle")
            await page.evaluate("console.error('audit-action-error')")

        report = await bk.audit_layout(
            self.base + "/?mode=drawer", viewports, action=open_drawer
        )
        self.assertEqual(calls, 2)
        wide, narrow = report["results"]
        self.assertEqual(wide["overflow_count"], 0)
        self.assertEqual(
            narrow["overflow_count"], control["results"][1]["overflow_count"] + 1
        )
        self.assertIn("Drawer content", [s["text"] for s in narrow["samples"]])
        self.assertIn("audit-action-error", wide["console_errors"][-1])
        self.assertIn("audit-action-error", narrow["console_errors"][-1])
        self.assertTrue(Path(report["report"]).is_file())
        self.assertTrue(
            all(Path(result["screenshot"]).is_file() for result in report["results"])
        )

    async def test_audit_action_failure_keeps_original_exception(self):
        failure = RuntimeError("fixture audit action failed")

        async def fail(page):
            await page.evaluate("console.error('failure-before-exception')")
            raise failure

        with self.assertRaises(RuntimeError) as caught:
            await bk.audit_layout(
                self.base + "/?mode=drawer", [(390, 844)], action=fail
            )
        self.assertIs(caught.exception, failure)
        self.assertFalse(any(bk.ARTIFACTS.rglob("audit.json")))

    async def test_audit_denial_closes_context_before_browser(self):
        from patchright.async_api import Browser, BrowserContext

        calls = []
        close_context = BrowserContext.close
        close_browser = Browser.close

        async def record_context_close(context):
            await close_context(context)
            calls.append("context")

        async def record_browser_close(browser):
            await close_browser(browser)
            calls.append("browser")

        with (
            mock.patch.object(BrowserContext, "close", record_context_close),
            mock.patch.object(Browser, "close", record_browser_close),
        ):
            report = await bk.audit_layout(
                self.base + "/?deny=403", [(1440, 900), (390, 844)]
            )
        self.assertTrue(report["access_denied"])
        self.assertEqual(len(report["results"]), 1)
        self.assertEqual(calls, ["context", "browser"])

    async def test_audit_cleanup_failure_keeps_original_callback_exception(self):
        from patchright.async_api import Browser, BrowserContext

        close_context = BrowserContext.close
        close_browser = Browser.close

        async def fail_context_close(context):
            await close_context(context)
            raise OSError("synthetic context close failure")

        async def fail_browser_close(browser):
            await close_browser(browser)
            raise OSError("synthetic browser close failure")

        for case in ("context", "browser"):
            failure = RuntimeError("fixture audit action failed")

            async def fail(page, failure=failure):
                await page.evaluate("console.error('failure-before-exception')")
                raise failure

            target, replacement = (
                (BrowserContext, fail_context_close)
                if case == "context"
                else (Browser, fail_browser_close)
            )
            with (
                self.subTest(case=case),
                mock.patch.object(target, "close", replacement),
            ):
                with self.assertRaises(RuntimeError) as caught:
                    await bk.audit_layout(
                        self.base + "/?mode=drawer", [(390, 844)], action=fail
                    )
                self.assertIs(caught.exception, failure)
                self.assertTrue(
                    any(
                        "Browser cleanup also failed: OSError" in n
                        for n in failure.__notes__
                    )
                )
                self.assertFalse(any(bk.ARTIFACTS.rglob("audit.json")))

    async def test_polling_matches_by_timing_without_proving_cause(self):
        page = PAGE.replace(
            "const socket =",
            """
            setInterval(() => fetch('/api/unrelated?timer=1'), 150);
            const socket =""",
        )
        with mock.patch.object(sys.modules[__name__], "PAGE", page):
            result = await bk.capture_api_and_ws(
                self.base, 1, click="#noop", expect_response="/api/unrelated"
            )
        api = json.loads(Path(result["api_log"]).read_text(encoding="utf-8"))
        match = next(
            r
            for r in api["requests"]
            if r["sequence"] == result["expectation"]["matched_sequence"]
        )
        self.assertEqual(match["url"], self.base + "/api/unrelated?timer=1")

    async def test_cross_origin_redirect_is_kept_but_does_not_match_same_origin(self):
        async def redirect(server, request):
            raise web.HTTPFound(
                self.base + "/api/unrelated",
                headers={"Access-Control-Allow-Origin": "*"},
            )

        second = FixtureServer()
        with mock.patch.object(FixtureServer, "redirect", redirect):
            foreign = await second.start()
        self.addAsyncCleanup(second.stop)
        page = PAGE.replace(
            "fetch('/api/redirect')", f"fetch('{foreign}/api/redirect')"
        )
        with (
            mock.patch.object(sys.modules[__name__], "PAGE", page),
            self.assertRaises(bk.CaptureExpectationError) as caught,
        ):
            await bk.capture_api_and_ws(
                self.base + "/?mode=redirect",
                1,
                click="#go",
                expect_response="/api/redirect",
                expect_status=302,
            )
        api = json.loads(
            Path(caught.exception.result["api_log"]).read_text(encoding="utf-8")
        )
        self.assertIn(
            (foreign + "/api/redirect", 302),
            [(r["url"], r["status"]) for r in api["requests"]],
        )
        self.assertIn({"unrelated": "1"}, self.fixtures.seen_requests)

    async def test_profile_state_written_by_browser_blocks_next_launch(self):
        profile = bk.PROFILES / "chrome_work" / "Default"
        profile.mkdir(parents=True)
        (profile / "Preferences").write_text('{"session":{"restore_on_startup":1}}')

        async def seed(page):
            await page.evaluate("localStorage.setItem('test', 'persisted')")
            await page.goto(self.base + "/api/unrelated")

        await bk.capture_api_and_ws(self.base, 0, use_profile=True, click=seed)
        self.assertIn({"unrelated": "1"}, self.fixtures.seen_requests)
        self.fixtures.seen_requests.clear()
        self.assertTrue(any((profile / "Sessions").iterdir()))
        with mock.patch("patchright.async_api.async_playwright") as launch:
            with self.assertRaisesRegex(ValueError, "Saved tabs"):
                await bk.capture_api_and_ws(self.base, 0, use_profile=True)
            launch.assert_not_called()
        self.assertEqual(self.fixtures.seen_requests, [])
        self.assertEqual(len(list(bk.ARTIFACTS.rglob("*.har"))), 1)

    async def test_audit_detects_viewport_overflow_and_js_errors_with_clean_control(
        self,
    ):
        report = await bk.audit_layout(
            self.base + "/?defect=1", [(1440, 900), (390, 844)]
        )
        self.assertTrue(Path(report["report"]).is_file())
        self.assertEqual(len(report["results"]), 2)
        wide, narrow = report["results"]
        self.assertEqual((wide["status"], narrow["status"]), (200, 200))
        self.assertEqual(wide["viewport"], 1440)
        self.assertEqual(narrow["viewport"], 390)
        self.assertEqual(wide["overflow_count"], 0)
        self.assertEqual([s["text"] for s in wide["samples"]], ["Collapsed label"])
        self.assertFalse(wide["horizontal_overflow"])
        self.assertEqual(wide["console_errors"], [])
        self.assertGreaterEqual(narrow["overflow_count"], 31)
        self.assertTrue(narrow["horizontal_overflow"])
        self.assertEqual(
            narrow["samples_total"],
            narrow["overflow_count"] + narrow["zero_size_count"],
        )
        self.assertEqual(len(narrow["samples"]), bk.LAYOUT_SAMPLE_LIMIT)
        self.assertTrue(narrow["samples_truncated"])
        self.assertEqual(narrow["zero_size_count"], 1)
        self.assertTrue(all(s["kind"] == "overflow" for s in narrow["samples"]))
        self.assertGreaterEqual(narrow["console_errors_total"], 52)
        self.assertTrue(narrow["console_errors_truncated"])
        self.assertEqual(len(narrow["console_errors"]), bk.CONSOLE_ERROR_LIMIT)
        joined = "\n".join(narrow["console_errors"])
        self.assertIn("audit-fixture-console-0", joined)
        self.assertIn("audit-fixture-console-49", joined)
        self.assertNotIn("audit-fixture-console-50", joined)
        self.assertTrue(
            all(len(message) <= 500 for message in narrow["console_errors"])
        )
        run_dir = Path(report["report"]).parent
        self.assertTrue(wide["screenshot"].startswith(str(run_dir)))
        self.assertEqual(self.png_size(Path(wide["screenshot"]))[0], 1440)
        self.assertEqual(
            self.png_size(Path(narrow["screenshot"]))[0], narrow["scroll_width"]
        )
        self.assertGreater(self.png_size(Path(narrow["screenshot"]))[0], 390)
        self.assertEqual(
            json.loads(Path(report["report"]).read_text(encoding="utf-8"))["results"],
            report["results"],
        )

    async def test_capture_profile_opens_selected_copy_not_other_profiles(self):
        chrome = self.tmp / "fake-chrome"
        (chrome / "Profile 1").mkdir(parents=True)
        (chrome / "Profile 1" / "Preferences").write_text(
            '{"intl":{"accept_languages":"de-DE,de"}}',
            encoding="utf-8",
        )
        (chrome / "Local State").write_text("{}", encoding="utf-8")
        source_before = {
            p.name: p.read_bytes() for p in chrome.rglob("*") if p.is_file()
        }
        with mock.patch.object(bk, "CHROME_USER_DATA", chrome):
            cloned = bk.clone_chrome_profile("Profile 1", "profiles/selected")
        selected_root = Path(cloned["target_dir"])
        other_profile = selected_root / "Default"
        other_profile.mkdir()
        (other_profile / "Preferences").write_text(
            '{"intl":{"accept_languages":"fr-FR,fr"}}',
            encoding="utf-8",
        )
        result = await bk.capture_api_and_ws(
            self.base + "/?mode=noop",
            duration_sec=0.1,
            use_profile=True,
            profile_name="Profile 1",
            profile_target="profiles/selected",
        )
        self.assertEqual(
            result["profile"],
            {"name": "Profile 1", "user_data_dir": str(selected_root)},
        )
        self.assertEqual(result["title"], "de-DE")
        self.assertEqual(
            {p.name: p.read_bytes() for p in chrome.rglob("*") if p.is_file()},
            source_before,
        )
        self.assertEqual(
            (other_profile / "Preferences").read_text(encoding="utf-8"),
            '{"intl":{"accept_languages":"fr-FR,fr"}}',
        )
        with self.assertRaises(FileNotFoundError):
            await bk.capture_api_and_ws(
                self.base + "/",
                use_profile=True,
                profile_name="Missing",
                profile_target="profiles/selected",
            )
        with self.assertRaises(ValueError):
            await bk.capture_api_and_ws(
                self.base + "/", use_profile=True, profile_target=str(PROJECT)
            )


if __name__ == "__main__":
    unittest.main()
