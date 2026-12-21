"""Repository layout and recovery-script checks; no browser is launched."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[1]
SOURCE = PROJECT / "src" / "python"


class RepositoryTests(unittest.TestCase):
    def test_default_runtime_and_binary_roots_stay_outside_source_tree(self):
        env = os.environ.copy()
        env.pop("BROWSERKIT_DATA_DIR", None)
        env.pop("BROWSERKIT_INSTALL_DIR", None)
        script = (
            "import json, sys; "
            f"sys.path.insert(0, {str(SOURCE)!r}); "
            "import browserkit as bk; "
            "print(json.dumps({'root': str(bk.ROOT), 'artifacts': str(bk.ARTIFACTS), "
            "'profiles': str(bk.PROFILES), 'camoucat': str(bk.CAMOUCAT_EXE)}))"
        )
        result = subprocess.run(
            [sys.executable, "-I", "-B", "-c", script],
            cwd=PROJECT,
            env=env,
            check=False,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=15,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        config = json.loads(result.stdout)
        self.assertEqual(Path(config["root"]), Path(r"C:\TMP\browserkit"))
        self.assertEqual(
            Path(config["artifacts"]), Path(r"C:\TMP\browserkit\artifacts")
        )
        self.assertEqual(Path(config["profiles"]), Path(r"C:\TMP\browserkit\profiles"))
        self.assertEqual(
            Path(config["camoucat"]),
            Path(r"C:\Z\browser\engines\camoucat-browser\camoucat.exe"),
        )

    def test_powershell_wrapper_help_and_environment_check_work(self):
        help_result = subprocess.run(
            [
                "pwsh",
                "-NoProfile",
                "-NonInteractive",
                "-File",
                "scripts/run.ps1",
                "-Python",
                sys.executable,
                "--help",
            ],
            cwd=PROJECT,
            check=False,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=20,
        )
        self.assertEqual(help_result.returncode, 0, help_result.stderr)
        self.assertEqual(help_result.stderr, "")
        self.assertIn("{capture,clone-profile,audit,stealth}", help_result.stdout)
        check_result = subprocess.run(
            [
                "pwsh",
                "-NoProfile",
                "-NonInteractive",
                "-File",
                "scripts/install.ps1",
                "-Python",
                sys.executable,
                "-CheckOnly",
                "-SkipSkills",
            ],
            cwd=PROJECT,
            check=False,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=30,
        )
        self.assertEqual(check_result.returncode, 0, check_result.stderr[-500:])
        self.assertIn("Environment OK (check-only)", check_result.stdout)

    def test_test_script_cleans_stale_and_own_temp_roots(self):
        parent = Path(
            os.environ.get("BROWSERKIT_TEST_BASE") or tempfile.gettempdir()
        ).resolve()
        fixture_base = Path(tempfile.mkdtemp(prefix="browserkit-fixtures-", dir=parent))
        stale_name = "browserkit-tests-" + "a" * 32
        stale = fixture_base / stale_name
        stale_lock = fixture_base / (stale_name + ".lock")
        orphan_name = "browserkit-tests-" + "b" * 32
        orphan_lock = fixture_base / (orphan_name + ".lock")
        lookalike = fixture_base / "browserkit-tests-not-owned"
        lookalike_lock = fixture_base / "browserkit-tests-not-owned.lock"
        isolated = fixture_base / "tmpdir-outside-test"
        try:
            for path in (stale, lookalike, isolated):
                path.mkdir()
            stale_lock.write_text("stale", encoding="utf-8")
            (stale / "marker.txt").write_text("stale", encoding="utf-8")
            orphan_lock.write_text("stale-only", encoding="utf-8")
            lookalike_lock.write_text("not ours", encoding="utf-8")
            (lookalike / "keep.txt").write_text("keep", encoding="utf-8")
            before = {p.name for p in fixture_base.glob("browserkit-tests-*")}
            env = os.environ.copy()
            env["BROWSERKIT_TEST_BASE"] = str(fixture_base)
            env["BROWSERKIT_TEST_PROBE"] = "1"
            env["TMPDIR"] = str(isolated)
            result = subprocess.run(
                [
                    "pwsh",
                    "-NoProfile",
                    "-NonInteractive",
                    "-File",
                    "scripts/test.ps1",
                    "-Python",
                    sys.executable,
                    "-Pattern",
                    "test_temp_environment.py",
                ],
                cwd=PROJECT,
                env=env,
                check=False,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=90,
            )
            after = {p.name for p in fixture_base.glob("browserkit-tests-*")}
            output = result.stderr + result.stdout
            self.assertEqual(result.returncode, 0, result.stderr[-500:])
            self.assertIn("Ran 1 test", output)
            root_match = re.search(r"BrowserKit test temp root: (.+)", output)
            self.assertIsNotNone(root_match, output)
            reported_root = Path(root_match.group(1).strip())
            self.assertEqual(reported_root.parent, fixture_base)
            self.assertRegex(reported_root.name, r"^browserkit-tests-[0-9a-f]{32}$")
            self.assertNotEqual(reported_root, isolated)
            self.assertFalse(stale.exists())
            self.assertFalse(stale_lock.exists())
            self.assertFalse(orphan_lock.exists())
            self.assertTrue(lookalike.is_dir())
            self.assertEqual((lookalike / "keep.txt").read_text("utf-8"), "keep")
            self.assertEqual(lookalike_lock.read_text("utf-8"), "not ours")
            self.assertEqual(list(isolated.iterdir()), [])
            self.assertNotIn(stale_name, after)
            self.assertIn(orphan_name + ".lock", before)
            self.assertEqual(after - before, set())
        finally:
            shutil.rmtree(fixture_base, ignore_errors=True)

    def test_browser_surfaces_cdp_fixture_runner_passes(self):
        result = subprocess.run(
            ["node", "tests/run.mjs"],
            cwd=PROJECT / "skills" / "browser-surfaces",
            check=False,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=90,
        )
        self.assertEqual(result.returncode, 0, result.stderr[-500:])
        self.assertIn("browser-surfaces CDP scenarios: 18/18 passed", result.stdout)


if __name__ == "__main__":
    unittest.main()
