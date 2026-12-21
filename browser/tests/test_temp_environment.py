"""Verify the runner gives a fresh test process one isolated temporary directory."""

from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path


class TempEnvironmentTests(unittest.TestCase):
    def test_fresh_child_temp_path_matches_runner_environment(self):
        if os.environ.get("BROWSERKIT_TEST_PROBE") != "1":
            return
        resolved = Path(tempfile.gettempdir()).resolve()
        for name in ("TEMP", "TMP", "TMPDIR"):
            self.assertIn(name, os.environ)
            self.assertEqual(Path(os.environ[name]).resolve(), resolved)


if __name__ == "__main__":
    unittest.main()
