"""Offline contract and privacy tests for capture_tools.summarize_har."""

from __future__ import annotations

import contextlib
import io
import json
import subprocess
import sys
import tempfile
import traceback
import unittest
from pathlib import Path
from unittest import mock

PROJECT = Path(__file__).resolve().parents[1]
SOURCE = PROJECT / "src" / "python"
if str(SOURCE) not in sys.path:
    sys.path.insert(0, str(SOURCE))

import capture_tools as ct


def har(entries):
    return {"log": {"version": "1.2", "entries": entries}}


def entry(url, method="GET", status=200):
    return {"request": {"url": url, "method": method}, "response": {"status": status}}


class CaptureSummaryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="bk-summary-"))
        self.addCleanup(
            lambda: __import__("shutil").rmtree(self.tmp, ignore_errors=True)
        )

    def write(self, value, name="sample.har"):
        path = self.tmp / name
        path.write_text(json.dumps(value), encoding="utf-8")
        return path

    def test_counts_duplicate_redirects_and_omits_sensitive_data(self):
        secret = "SECRET-CANARY-DO-NOT-ECHO"
        document = har(
            [
                entry(
                    f"https://{secret}:{secret}@example.test:8443/api/items?token={secret}#{secret}"
                ),
                entry(
                    f"https://{secret}:{secret}@example.test:8443/api/items?token={secret}",
                    status=302,
                ),
                entry(f"https://example.test:8443/api/items?q={secret}", "POST", 200),
                entry("http://[2001:db8::1]/other?session=" + secret, status=204),
            ]
        )
        for item in document["log"]["entries"]:
            item["request"]["headers"] = [{"name": "Cookie", "value": secret}]
            item["request"]["cookies"] = [{"name": secret, "value": secret}]
            item["request"]["postData"] = {"text": secret}
            item["response"]["content"] = {"text": secret}
        path = self.write(document)
        with contextlib.redirect_stdout(io.StringIO()) as out:
            self.assertEqual(ct.main([str(path), "--limit", "2"]), 0)
        raw = out.getvalue()
        self.assertNotIn(secret, raw)
        self.assertNotIn("token", raw)
        self.assertNotIn("Cookie", raw)
        summary = json.loads(raw)
        self.assertEqual(summary["requests"], 4)
        self.assertEqual(summary["methods"], {"GET": 3, "POST": 1})
        self.assertEqual(summary["statuses"], {"200": 2, "204": 1, "302": 1})
        self.assertEqual(summary["total_endpoints"], 3)
        self.assertEqual(
            (summary["returned_endpoints"], summary["truncated"]), (2, True)
        )
        self.assertEqual(
            summary["endpoints"][0],
            {
                "method": "POST",
                "origin": "https://example.test:8443",
                "path": "/api/items",
                "count": 1,
                "statuses": {"200": 1},
            },
        )
        self.assertEqual(
            summary["endpoints"][1],
            {
                "method": "GET",
                "origin": "http://[2001:db8::1]",
                "path": "/other",
                "count": 1,
                "statuses": {"204": 1},
            },
        )
        full = ct.summarize_har(path, limit=10)
        self.assertFalse(full["truncated"])
        self.assertEqual(
            [(e["method"], e["origin"], e["path"]) for e in full["endpoints"]],
            [
                ("GET", "http://[2001:db8::1]", "/other"),
                ("GET", "https://example.test:8443", "/api/items"),
                ("POST", "https://example.test:8443", "/api/items"),
            ],
        )

    def test_deterministic_limit_and_exactly_limited_output(self):
        document = har(
            [
                entry("https://b.test/z"),
                entry("https://a.test/y"),
                entry("https://a.test/x"),
            ]
        )
        path = self.write(document)
        first = ct.summarize_har(path, limit=1)
        second = ct.summarize_har(path, limit=1)
        self.assertEqual(first, second)
        self.assertEqual(len(first["endpoints"]), 1)
        self.assertEqual(
            (first["total_endpoints"], first["returned_endpoints"], first["truncated"]),
            (3, 1, True),
        )
        full = ct.summarize_har(path, limit=3)
        self.assertEqual([e["path"] for e in full["endpoints"]], ["/x", "/y", "/z"])
        self.assertEqual(full["truncated"], False)

    def test_truncated_summary_surfaces_failures_and_non_get_requests_stably(self):
        rows = [entry(f"https://a.test/assets/{i}.js") for i in range(31)] + [
            entry("https://a.test/failed?key=CANARY", status=-1),
            entry("https://a.test/error", "GET", 403),
            entry("https://a.test/updated", "PUT", 201),
            entry("https://a.test/submit?key=CANARY", "POST", 403),
            entry("wss://socket.test/live?key=CANARY", status=101),
        ]
        path = self.write(har(rows))
        summary = ct.summarize_har(path)
        self.assertEqual(summary["requests"], 36)
        self.assertEqual(summary["total_endpoints"], 36)
        self.assertEqual(summary["returned_endpoints"], 25)
        self.assertTrue(summary["truncated"])
        self.assertEqual(summary["statuses"]["403"], 2)
        self.assertEqual(summary["statuses"]["101"], 1)
        self.assertEqual(summary["failed_requests"], 1)
        self.assertEqual(
            [(e["method"], e["origin"], e["path"]) for e in summary["endpoints"][:5]],
            [
                ("GET", "https://a.test", "/error"),
                ("GET", "https://a.test", "/failed"),
                ("POST", "https://a.test", "/submit"),
                ("GET", "wss://socket.test", "/live"),
                ("PUT", "https://a.test", "/updated"),
            ],
        )
        self.assertTrue(
            all(
                e["method"] == "GET" and e["origin"] == "https://a.test"
                for e in summary["endpoints"][5:]
            )
        )
        self.assertNotIn("CANARY", json.dumps(summary))
        self.assertEqual(ct.summarize_har(path), summary)
        full = ct.summarize_har(path, limit=100)
        self.assertFalse(full["truncated"])
        self.assertEqual(
            [(e["method"], e["origin"], e["path"]) for e in full["endpoints"]],
            sorted((e["method"], e["origin"], e["path"]) for e in full["endpoints"]),
        )

    def test_websocket_origins_and_network_failure_are_grouped_without_payloads(self):
        rows = [
            entry("ws://x.test:80/live?key=CANARY", status=101),
            entry("wss://user:CANARY@x.test:443/live;sid=CANARY", status=101),
            entry("wss://x.test:8443/live", status=101),
            entry("https://x.test:443/offline", status=-1),
        ]
        rows[-1]["response"]["_failureText"] = "CANARY"
        summary = ct.summarize_har(self.write(har(rows)))
        self.assertNotIn("CANARY", json.dumps(summary))
        self.assertEqual(summary["statuses"], {"101": 3, "-1": 1})
        self.assertEqual(summary["failed_requests"], 1)
        self.assertEqual(
            {e["origin"] for e in summary["endpoints"]},
            {"ws://x.test", "wss://x.test", "wss://x.test:8443", "https://x.test"},
        )
        with self.assertRaises(ValueError):
            ct.summarize_har(self.write(har([entry("https://x.test", status=-2)])))

    def test_path_session_parameters_are_redacted_before_grouping(self):
        secret = "SECRET-SESSION-CANARY"
        document = har(
            [
                entry(f"https://example.test/orders;jsessionid={secret}"),
                entry(f"https://example.test/orders%3BJSESSIONID%3D{secret}"),
                entry(f"https://example.test/orders;PHPSESSID={secret}?token={secret}"),
                entry(f"https://example.test/orders;jsession%69d={secret}"),
                entry(f"https://example.test/orders%3bjsession%69d%3d{secret}"),
            ]
        )
        summary = ct.summarize_har(self.write(document), limit=2)
        raw = json.dumps(summary)
        self.assertNotIn(secret, raw)
        self.assertEqual(summary["total_endpoints"], 2)
        self.assertEqual(
            [endpoint["path"] for endpoint in summary["endpoints"]],
            ["/orders;jsessionid=[REDACTED]", "/orders;phpsessid=[REDACTED]"],
        )
        self.assertEqual(
            [endpoint["count"] for endpoint in summary["endpoints"]], [4, 1]
        )

    def test_malformed_har_method_status_and_url_never_echo_contents(self):
        secret = "SECRET-INVALID-CONTENT"
        malformed = [
            secret,
            json.dumps(
                {"log": {"entries": [{"request": {"url": "https://example.test/"}}]}}
            ),
            json.dumps(har([entry(f"https://{secret}:secret@example.test:bad/")])),
            json.dumps(har([entry("file:///tmp/private", method="GET")])),
            json.dumps(har([entry(f"https://user:{secret}@example.test:{secret}/")])),
        ]
        for content in malformed:
            path = self.tmp / "broken.har"
            path.write_text(content, encoding="utf-8")
            with self.subTest(content=content):
                with self.assertRaises((TypeError, ValueError)) as caught:
                    ct.summarize_har(path)
                formatted = "".join(traceback.format_exception(caught.exception))
                self.assertNotIn(secret, str(caught.exception))
                self.assertNotIn(secret, formatted)

        malformed_fields = [
            ("method", {"Cookie": secret}),
            ("method", "INVALID METHOD"),
            ("status", {"Cookie": secret}),
            ("status", True),
            ("status", "200"),
            ("status", 1000),
        ]
        for field, value in malformed_fields:
            document = har([entry("https://example.test/items")])
            document["log"]["entries"][0][
                "request" if field == "method" else "response"
            ][field] = value
            path = self.write(document, "fields.har")
            with self.subTest(field=field, value=value):
                with self.assertRaises((TypeError, ValueError)) as caught:
                    ct.summarize_har(path, limit=1)
                formatted = "".join(traceback.format_exception(caught.exception))
                self.assertNotIn(secret, str(caught.exception))
                self.assertNotIn(secret, formatted)

        for bad in (True, 1.5):
            with self.subTest(limit=bad), self.assertRaises(TypeError):
                ct.summarize_har(self.write(har([]), "empty.har"), limit=bad)
        for bad in (0, -1, 1001):
            with self.subTest(limit=bad), self.assertRaises(ValueError):
                ct.summarize_har(self.write(har([]), "empty.har"), limit=bad)

    def test_cli_reports_errors_without_traceback(self):
        path = self.tmp / "bad.har"
        path.write_text("not-json", encoding="utf-8")
        stderr = io.StringIO()
        code = None
        with contextlib.redirect_stderr(stderr):
            try:
                ct.main([str(path), "--limit", "0"])
            except SystemExit as exc:
                code = exc.code
        self.assertEqual(code, 2)
        stderr = io.StringIO()
        with contextlib.redirect_stderr(stderr):
            self.assertEqual(ct.main([str(path)]), 1)
        self.assertIn("not a valid UTF-8 HAR", json.loads(stderr.getvalue())["error"])
        self.assertNotIn("Traceback", stderr.getvalue())

    def run_cli(self, argv):
        stdout, stderr = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            try:
                code = ct.main(argv)
            except SystemExit as exc:
                code = exc.code
        return code, stdout.getvalue(), stderr.getvalue()

    def test_blob_entries_count_per_method_without_exposing_url_or_uuid(self):
        uuid_one = "11111111-2222-3333-4444-555555555555"
        uuid_two = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
        blob_origin = "blob-origin.example.test"
        rows = [
            entry("https://site.test/", "GET", 200),
            entry(f"blob:https://{blob_origin}/{uuid_one}?token=CANARY", "GET", 200),
            entry(f"blob:https://{blob_origin}/{uuid_two}#CANARY", "GET", 200),
            entry(f"blob:https://{blob_origin}/{uuid_two}", "POST", 200),
            entry(f"blob:null/{uuid_one}", "GET", 200),
            entry("https://site.test/api/data", "POST", 200),
        ]
        summary = ct.summarize_har(self.write(har(rows)), limit=25)
        raw = json.dumps(summary)
        for canary in (
            "blob:http",
            "blob:null",
            blob_origin,
            uuid_one,
            uuid_two,
            "CANARY",
        ):
            self.assertNotIn(canary, raw)
        self.assertEqual(summary["requests"], 6)
        self.assertEqual(summary["methods"], {"GET": 4, "POST": 2})
        self.assertEqual(summary["statuses"], {"200": 6})
        self.assertEqual(summary["total_endpoints"], 4)
        self.assertFalse(summary["truncated"])
        endpoints = {
            (e["method"], e["origin"], e["path"]): e for e in summary["endpoints"]
        }
        self.assertEqual(
            set(endpoints),
            {
                ("GET", "blob:", "[local]"),
                ("GET", "https://site.test", "/"),
                ("POST", "blob:", "[local]"),
                ("POST", "https://site.test", "/api/data"),
            },
        )
        self.assertEqual(
            endpoints[("GET", "blob:", "[local]")],
            {
                "method": "GET",
                "origin": "blob:",
                "path": "[local]",
                "count": 3,
                "statuses": {"200": 3},
            },
        )
        self.assertEqual(
            endpoints[("POST", "blob:", "[local]")],
            {
                "method": "POST",
                "origin": "blob:",
                "path": "[local]",
                "count": 1,
                "statuses": {"200": 1},
            },
        )

    def test_blob_rejects_malformed_urls_and_unsupported_schemes(self):
        for url in (
            "blob:",
            "blob:CANARY",
            "blob:https://blob-origin.example.test",
            "blob:https://blob-origin.example.test/",
            "blob:https://blob-origin.example.test/?x=1",
            "blob:https://blob-origin.example.test:bad/CANARY",
            "blob:https://blob-origin.example.test:0/CANARY",
            "blob:https://blob-origin.example.test:99999/CANARY",
            "blob:http:///uuid",
            "blob:https:///uuid",
            "blob:null/",
            "blob:ftp://blob-origin.example.test/CANARY",
            "blob:https://blob-origin.example.test/CANARY with space",
            "file:///tmp/CANARY",
            "data:text/plain,CANARY",
            "javascript:CANARY",
        ):
            with self.subTest(url=url):
                with self.assertRaises(ValueError) as caught:
                    ct.summarize_har(self.write(har([entry(url)])))
                self.assertNotIn("CANARY", str(caught.exception))

    def test_cli_parser_errors_are_fixed_json_without_echoing_arguments(self):
        for argv in (
            [],
            ["CANARY.har", "--unknown-CANARY"],
            ["CANARY.har", "--limit", "CANARY"],
            ["CANARY.har", "--limit", "0"],
            ["--limit", "5"],
            ["--unknown-CANARY"],
        ):
            with self.subTest(argv=argv):
                code, stdout, stderr = self.run_cli(argv)
                self.assertEqual(code, 2)
                self.assertEqual(stdout, "")
                payload = json.loads(stderr)
                self.assertEqual(set(payload), {"error"})
                self.assertTrue(payload["error"])
                self.assertNotIn("CANARY", stdout + stderr)
                self.assertNotIn("usage:", stderr)
                self.assertNotIn("Traceback", stderr)
        code, stdout, stderr = self.run_cli(["--help"])
        self.assertEqual((code, stderr), (0, ""))
        self.assertIn("--limit", stdout)

    def test_cli_io_errors_return_fixed_json_without_filenames(self):
        code, stdout, stderr = self.run_cli([str(self.tmp / "CANARY-missing.har")])
        self.assertEqual((code, stdout), (1, ""))
        self.assertEqual(json.loads(stderr), {"error": "HAR file not found"})
        self.assertNotIn("CANARY", stderr)

        directory = self.tmp / "CANARY-directory.har"
        directory.mkdir()
        code, stdout, stderr = self.run_cli([str(directory)])
        self.assertEqual((code, stdout), (1, ""))
        self.assertIn(
            json.loads(stderr)["error"],
            {"HAR file is not readable", "cannot read HAR file"},
        )
        self.assertNotIn("CANARY", stderr)

        with mock.patch.object(
            ct.Path,
            "read_text",
            side_effect=PermissionError(13, "Permission denied: CANARY", "CANARY.har"),
        ):
            code, stdout, stderr = self.run_cli([str(self.tmp / "locked.har")])
        self.assertEqual((code, stdout), (1, ""))
        self.assertEqual(json.loads(stderr), {"error": "HAR file is not readable"})
        self.assertNotIn("CANARY", stderr)

        with mock.patch.object(
            ct.Path, "read_text", side_effect=OSError("disk CANARY failure")
        ):
            code, stdout, stderr = self.run_cli([str(self.tmp / "broken.har")])
        self.assertEqual((code, stdout), (1, ""))
        self.assertEqual(json.loads(stderr), {"error": "cannot read HAR file"})
        self.assertNotIn("CANARY", stderr)
        self.assertNotIn("Traceback", stderr)

    def test_cli_validation_errors_exit_one_without_echoing_urls(self):
        for document in (
            har([entry("file:///tmp/CANARY")]),
            har([entry("https://example.test/", status=-2)]),
            har([entry("blob:CANARY")]),
        ):
            path = self.write(document, "invalid.har")
            code, stdout, stderr = self.run_cli([str(path)])
            self.assertEqual((code, stdout), (1, ""))
            payload = json.loads(stderr)
            self.assertEqual(set(payload), {"error"})
            self.assertTrue(payload["error"])
            self.assertNotIn("CANARY", stderr)
            self.assertNotIn("Traceback", stderr)

    def test_cli_refuses_deep_har_with_fixed_json_without_traceback(self):
        canary = "SECRET-DEEP-CANARY"
        payload = (
            '{"log":{"entries":' + "[" * 50000 + f'"{canary}"' + "]" * 50000 + "}}"
        )
        path = self.tmp / "deep.har"
        path.write_text(payload, encoding="utf-8")
        proc = subprocess.run(
            [sys.executable, "-I", "-B", str(SOURCE / "capture_tools.py"), str(path)],
            cwd=self.tmp,
            check=False,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=20,
        )
        self.assertEqual(proc.returncode, 1)
        self.assertEqual(proc.stdout, "")
        self.assertNotIn("Traceback", proc.stderr)
        self.assertNotIn(canary, proc.stdout + proc.stderr)
        self.assertEqual(
            json.loads(proc.stderr),
            {"error": "file is not a valid UTF-8 HAR JSON document"},
        )

    def test_cli_emits_compact_single_line_json_matching_python_results(self):
        for count in (1, 25, 100):
            rows = [
                entry(f"https://site.test/items/{index:03d}?q=SECRET")
                for index in range(count)
            ]
            path = self.write(har(rows), f"groups-{count}.har")
            original = path.read_bytes()
            with self.subTest(groups=count):
                expected = ct.summarize_har(path, limit=25)
                code, stdout, stderr = self.run_cli([str(path), "--limit", "25"])
                self.assertEqual((code, stderr), (0, ""))
                self.assertEqual(json.loads(stdout), expected)
                self.assertEqual(stdout.count("\n"), 1)
                pretty = json.dumps(expected, ensure_ascii=True, indent=2)
                self.assertLess(len(stdout), len(pretty))
                self.assertNotIn("SECRET", stdout)
                self.assertEqual(path.read_bytes(), original)

    def test_cli_output_visibly_escapes_non_ascii_endpoint_paths(self):
        path = self.write(har([entry("https://site.test/путь/测试")]))
        code, stdout, stderr = self.run_cli([str(path)])
        self.assertEqual((code, stderr), (0, ""))
        self.assertTrue(stdout.isascii())
        self.assertIn("\\u", stdout)
        self.assertEqual(json.loads(stdout)["endpoints"][0]["path"], "/путь/测试")


if __name__ == "__main__":
    unittest.main()
