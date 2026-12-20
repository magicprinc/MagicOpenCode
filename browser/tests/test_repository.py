"""Repository layout and recovery-script checks; no browser is launched."""

from __future__ import annotations

import json
import os
import subprocess
import sys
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
