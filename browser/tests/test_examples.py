"""Execute documented examples in an isolated kit against loopback fixtures."""

from __future__ import annotations

import asyncio
import json
import os
import re
import runpy
import shutil
import subprocess
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path

from aiohttp import web

PROJECT = Path(__file__).resolve().parents[1]
SOURCE = PROJECT / "src" / "python"
TESTS = Path(__file__).resolve().parent
for entry in (str(SOURCE), str(TESTS)):
    if entry not in sys.path:
        sys.path.insert(0, entry)

import browserkit as bk
from test_browserkit import FixtureServer

BLOB_PAGE = """<!doctype html><html><head><title>Blob fixture</title></head><body>
<button id="go">Go</button>
<script>
document.getElementById('go').addEventListener('click', async () => {
  const blobUrl = URL.createObjectURL(new Blob(['blob-fixture-payload'], {type: 'text/plain'}));
  await fetch(blobUrl);
  await fetch('/api/data?phase=action&token=CANARY', {method: 'POST', body: 'fixture-payload'});
});
const socket = new WebSocket(`ws://${location.host}/ws`);
</script></body></html>"""


class ExampleFixtureServer(FixtureServer):
    """Reuse the existing loopback server with a Blob page and download count."""

    def __init__(self):
        super().__init__()
        self.downloads = 0

    async def page(self, request):
        if request.query.get("mode") == "blob":
            return web.Response(text=BLOB_PAGE, content_type="text/html")
        return await super().page(request)

    async def download(self, request):
        self.downloads += 1
        return await super().download(request)


def code_block(relative: str, language: str, index: int = 0) -> str:
    text = (PROJECT / relative).read_text("utf-8")
    blocks = [part.split("```", 1)[0] for part in text.split(f"```{language}\n")[1:]]
    return textwrap.dedent(blocks[index])


def run_python(
    script: str, cwd: Path, *args: str, env: dict[str, str] | None = None
) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, "-I", "-B", "-c", script, *args],
        cwd=cwd,
        env=env,
        check=False,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=50,
    )


def run_powershell(
    script: str, cwd: Path, *, env: dict[str, str] | None = None
) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["pwsh", "-NoProfile", "-NonInteractive", "-Command", script],
        cwd=cwd,
        env=env,
        check=False,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=60,
    )


class ExampleTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="bk-examples-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.fixtures = ExampleFixtureServer()
        self.base = await self.fixtures.start()
        self.assertRegex(self.base, r"^http://127\.0\.0\.1:\d+$")
        self.kit = self.tmp / "kit"
        self.kit.mkdir()
        self.runtime = self.tmp / "runtime"
        self.env = os.environ.copy()
        self.env["BROWSERKIT_DATA_DIR"] = str(self.runtime)
        for name in ("browserkit.py", "capture_tools.py"):
            shutil.copyfile(SOURCE / name, self.kit / name)

    async def asyncTearDown(self):
        await self.fixtures.stop()

    def substitute(self, text: str, old: str, new: str) -> str:
        self.assertIn(old, text)
        result = text.replace(old, new)
        self.assertNotEqual(result, text)
        return result

    def loopback(self, query: str) -> str:
        url = f"{self.base}/{query}"
        self.assertRegex(url, r"^http://127\.0\.0\.1:\d+/\?")
        return url

    async def test_python_quick_start_prints_one_outcome_and_har_line(self):
        example = code_block("skills/browserkit/SKILL.md", "python")
        for query, code, outcome in [
            ("?mode=post", 0, "ok"),
            ("?deny=403&mode=post", 1, "access_denied"),
        ]:
            with self.subTest(query=query):
                script = self.substitute(
                    example,
                    'r"C:\\opt\\node\\MagicOpenCode\\browser\\src\\python"',
                    repr(str(self.kit)),
                )
                script = self.substitute(
                    script,
                    'url = "https://example.com"',
                    f'url = "{self.loopback(query)}"',
                )
                script = self.substitute(script, "duration_sec=10", "duration_sec=1")
                result = await asyncio.to_thread(
                    run_python, script, self.tmp, env=self.env
                )
                self.assertEqual(result.returncode, code, result.stderr)
                self.assertEqual(result.stderr, "")
                self.assertEqual(result.stdout.count("\n"), 1, result.stdout)
                match = re.fullmatch(
                    r"outcome: (ok|access_denied) har: ([^\r\n]+)\n", result.stdout
                )
                self.assertIsNotNone(match, result.stdout)
                self.assertEqual(match.group(1), outcome)
                har = Path(match.group(2))
                self.assertTrue(har.is_file())
                self.assertTrue(har.is_relative_to(self.runtime / "artifacts"))
                self.assertEqual(har.name, "session.har")
                self.assertNotIn("fixture-payload", result.stdout + result.stderr)
                self.assertNotIn("CANARY", result.stdout + result.stderr)

    async def test_download_example_reserves_fresh_destination_and_preserves_collision(
        self,
    ):
        block = code_block("docs/callbacks.md", "python")
        destination = self.tmp / "downloads" / "fixture.txt"

        def callback_for(path: Path, name: str):
            script = self.substitute(
                block,
                'download_path = Path("downloads/new-file")',
                f"download_path = Path({str(path)!r})",
            )
            example_file = self.tmp / f"callbacks-{name}.py"
            example_file.write_text(script, encoding="utf-8")
            return runpy.run_path(str(example_file))["download_attachment"]

        result = await bk.capture_api_and_ws(
            self.base,
            0,
            self.tmp / "success.har",
            click=callback_for(destination, "ok"),
        )
        self.assertEqual(result["action"], {"kind": "callback", "completed": True})
        self.assertEqual(destination.read_bytes(), b"download-fixture-content\n")
        self.assertEqual(self.fixtures.downloads, 1)

        sentinel = b"existing-download-CANARY\n"
        collision = self.tmp / "downloads" / "existing.txt"
        collision.write_bytes(sentinel)
        with self.assertRaises(FileExistsError):
            await bk.capture_api_and_ws(
                self.base,
                0,
                self.tmp / "collision.har",
                click=callback_for(collision, "collision"),
            )
        self.assertEqual(collision.read_bytes(), sentinel)
        self.assertEqual(self.fixtures.downloads, 1)

    async def test_powershell_consumer_summarizes_actual_blob_get_and_post(self):
        example = code_block("skills/browserkit/SKILL.md", "powershell")
        har = self.tmp / "blob.har"
        script = example.replace(
            "$py = 'C:/Z/py/.venv/Scripts/python.exe'",
            f"$py = '{Path(sys.executable).as_posix()}'",
        )
        script = self.substitute(
            script,
            "$bk = 'C:/opt/node/MagicOpenCode/browser/src/python/browserkit.py'",
            f"$bk = '{self.kit.as_posix()}/browserkit.py'",
        )
        script = self.substitute(
            script,
            "C:/opt/node/MagicOpenCode/browser/src/python/capture_tools.py",
            f"{self.kit.as_posix()}/capture_tools.py",
        )
        blob_url = self.loopback("?mode=blob")
        script = self.substitute(
            script,
            "$url = 'https://example.com'",
            f"$url = '{blob_url}'",
        )
        script = self.substitute(
            script,
            "--duration 15",
            f"--duration 1 --har '{har.as_posix()}' --click '#go' "
            "--expect-response /api/data",
        )
        result = await asyncio.to_thread(run_powershell, script, self.tmp, env=self.env)
        self.assertEqual(result.returncode, 0, result.stderr)
        entries = json.loads(har.read_text("utf-8"))["log"]["entries"]
        blob_requests = [
            item for item in entries if item["request"]["url"].startswith("blob:")
        ]
        self.assertEqual([item["request"]["method"] for item in blob_requests], ["GET"])
        self.assertTrue(
            any(
                item["request"]["method"] == "POST"
                and item["request"]["url"].endswith(
                    "/api/data?phase=action&token=CANARY"
                )
                for item in entries
            )
        )
        for canary in ("CANARY", "fixture-payload", "blob-fixture-payload"):
            self.assertNotIn(canary, result.stdout + result.stderr)
        self.assertEqual(len(result.stdout.strip().splitlines()), 1)
        summary = json.loads(result.stdout)
        self.assertEqual(summary["requests"], len(entries))
        self.assertEqual(summary["methods"].get("POST"), 1)
        self.assertEqual(summary["statuses"].get("101"), 1)
        self.assertEqual(summary["statuses"].get("200"), 3)
        self.assertEqual(summary["failed_requests"], 0)
        endpoints = {
            (item["method"], item["origin"], item["path"]): item
            for item in summary["endpoints"]
        }
        self.assertEqual(endpoints[("GET", "blob:", "[local]")]["statuses"], {"200": 1})
        self.assertEqual(
            endpoints[("POST", self.base, "/api/data")]["statuses"], {"200": 1}
        )
        self.assertNotIn("blob:http", result.stdout)
        self.assertNotIn("token", result.stdout)


if __name__ == "__main__":
    unittest.main()
