"""Run BrowserKit tests inside a leased temporary root.

The lock is held by this test process itself, not by a PowerShell parent, so a
forced stop leaves its files eligible for cleanup only after the tests stop.
"""

from __future__ import annotations

import argparse
import os
import re
import shutil
import sys
import tempfile
import unittest
import uuid
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PREFIX = "browserkit-tests-"
GUID_LOCK = re.compile(r"^browserkit-tests-[0-9a-f]{32}\.lock$")

if os.name == "nt":
    import msvcrt
else:
    import fcntl


def _lock(fd: int, *, blocking: bool) -> bool:
    os.lseek(fd, 0, os.SEEK_SET)
    if os.name == "nt":
        mode = msvcrt.LK_LOCK if blocking else msvcrt.LK_NBLCK
        try:
            msvcrt.locking(fd, mode, 1)
            return True
        except OSError:
            return False
    flags = fcntl.LOCK_EX | (0 if blocking else fcntl.LOCK_NB)
    try:
        fcntl.flock(fd, flags)
        return True
    except OSError:
        return False


def _unlock(fd: int) -> None:
    os.lseek(fd, 0, os.SEEK_SET)
    if os.name == "nt":
        msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
    else:
        fcntl.flock(fd, fcntl.LOCK_UN)


def _open_lock(path: Path, flags: int) -> int:
    return os.open(path, flags | os.O_RDWR, 0o600)


def _system_temp() -> Path:
    """Pick the OS temp parent without trusting inherited TEMP/TMP/TMPDIR."""
    configured = os.environ.get("BROWSERKIT_TEST_BASE")
    if configured and Path(configured).is_dir():
        return Path(configured).resolve()
    for name in ("TEMP", "TMP"):
        value = os.environ.get(name)
        if value:
            path = Path(value)
            if path.is_dir():
                return path.resolve()
    return Path(tempfile.gettempdir()).resolve()


@contextmanager
def _guard(temp_base: Path):
    fd = _open_lock(temp_base / "browserkit-tests.lock", os.O_CREAT)
    if not _lock(fd, blocking=True):
        os.close(fd)
        raise RuntimeError("Could not lock BrowserKit test temp guard")
    try:
        yield
    finally:
        _unlock(fd)
        os.close(fd)


def _prepare_root(temp_base: Path) -> tuple[int, Path, Path]:
    with _guard(temp_base):
        for entry in temp_base.iterdir():
            if not entry.is_file() or not GUID_LOCK.match(entry.name):
                continue
            try:
                fd = os.open(entry, os.O_RDWR)
            except OSError:
                continue
            try:
                if not _lock(fd, blocking=False):
                    continue
                run_root = temp_base / entry.name[:-5]
                if run_root.is_dir():
                    shutil.rmtree(run_root, ignore_errors=True)
                _unlock(fd)
            finally:
                os.close(fd)
            if not run_root.exists():
                entry.unlink(missing_ok=True)
        name = PREFIX + uuid.uuid4().hex
        lock_path = temp_base / (name + ".lock")
        lock_fd = _open_lock(lock_path, os.O_CREAT | os.O_EXCL)
        if not _lock(lock_fd, blocking=False):
            os.close(lock_fd)
            raise RuntimeError("Could not lock BrowserKit test temp root")
        run_root = temp_base / name
        run_root.mkdir()
        return lock_fd, lock_path, run_root


def _cleanup(temp_base: Path, lock_fd: int, lock_path: Path, run_root: Path) -> None:
    shutil.rmtree(run_root, ignore_errors=True)
    with _guard(temp_base):
        _unlock(lock_fd)
        os.close(lock_fd)
        if not run_root.exists():
            lock_path.unlink(missing_ok=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pattern", default="test_*.py")
    args = parser.parse_args(argv)
    temp_base = _system_temp()
    lock_fd, lock_path, run_root = _prepare_root(temp_base)
    os.environ["BROWSERKIT_TEST_BASE"] = str(temp_base)
    os.environ["TEMP"] = os.environ["TMP"] = os.environ["TMPDIR"] = str(run_root)
    tempfile.tempdir = str(run_root)
    try:
        os.chdir(ROOT)
        print(f"BrowserKit test temp root: {run_root}", flush=True)
        suite = unittest.defaultTestLoader.discover("tests", pattern=args.pattern)
        result = unittest.TextTestRunner(verbosity=2).run(suite)
        return 0 if result.wasSuccessful() else 1
    finally:
        _cleanup(temp_base, lock_fd, lock_path, run_root)


if __name__ == "__main__":
    sys.exit(main())
