"""BrowserKit: Patchright (real Chrome) + Camoucat (stealth Firefox) tools for agents.

CLI (run with the shared venv Python, works from any directory):
  python C:\\opt\\node\\MagicOpenCode\\browser\\src\\python\\browserkit.py --mode capture --url https://example.com --duration 15
  python C:\\opt\\node\\MagicOpenCode\\browser\\src\\python\\browserkit.py --mode capture --url https://example.com --profile
  python C:\\opt\\node\\MagicOpenCode\\browser\\src\\python\\browserkit.py --mode clone-profile --source Default
  python C:\\opt\\node\\MagicOpenCode\\browser\\src\\python\\browserkit.py --mode audit --url https://example.com
  python C:\\opt\\node\\MagicOpenCode\\browser\\src\\python\\browserkit.py --mode stealth --url https://example.com
Functions are importable: capture_api_and_ws, clone_chrome_profile, audit_layout, stealth_fetch.
Browsers run headless unless --headed (Python: headed=True) is explicitly requested.
Runtime artifacts and cloned profiles stay outside the repository (BROWSERKIT_DATA_DIR).
Installed browser binaries are read from BROWSERKIT_INSTALL_DIR (default C:\\Z\\browser).
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import ipaddress
import json
import math
import os
import re
import shutil
import sys
import tempfile
import time
import unicodedata
import uuid
import warnings
from collections.abc import Awaitable, Callable
from contextlib import AsyncExitStack
from pathlib import Path
from typing import Any, NoReturn
from urllib.parse import unquote, urlsplit

ROOT = Path(os.environ.get("BROWSERKIT_DATA_DIR") or r"C:\TMP\browserkit").resolve()
ARTIFACTS = ROOT / "artifacts"
PROFILES = ROOT / "profiles"
INSTALL_DIR = Path(
    os.environ.get("BROWSERKIT_INSTALL_DIR") or r"C:\Z\browser"
).resolve()
CAMOUCAT_EXE = INSTALL_DIR / "engines" / "camoucat-browser" / "camoucat.exe"
CHROME_USER_DATA = Path(os.environ["LOCALAPPDATA"]) / "Google" / "Chrome" / "User Data"
PROFILE_SKIP_DIRS = {
    "Cache",
    "Code Cache",
    "GPUCache",
    "DawnCache",
    "DawnGraphiteCache",
    "DawnWebGPUCache",
    "GrShaderCache",
    "ShaderCache",
    "GraphiteDawnCache",
}
PROFILE_SKIP_FILES = {
    "SingletonLock",
    "SingletonSocket",
    "SingletonCookie",
    "lockfile",
    "LOCK",
}
RESTORE_FILES = {"Current Session", "Current Tabs", "Last Session", "Last Tabs"}
DEFAULT_VIEWPORTS = [(1920, 1080), (390, 844)]
LAYOUT_SAMPLE_LIMIT = 25
CONSOLE_ERROR_LIMIT = 50

CLICK_BINDING_JS = r"""(binding, token) => {
  if (window !== window.top) return;
  window.addEventListener('click', (event) => {
    if (!event.isTrusted || globalThis[token] !== true) return;
    globalThis[token] = false;
    const timestamp = (performance.timeOrigin + event.timeStamp) / 1000;
    if (Number.isFinite(timestamp)) globalThis[binding](String(timestamp));
  }, true);
}"""

LAYOUT_JS = r"""() => {
  const vw = window.innerWidth, samples = [];
  let overflow = 0, zero = 0, total = 0, checked = 0;
  for (const el of document.querySelectorAll('body *')) {
    checked++;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || !el.getClientRects().length) continue;
    const r = el.getBoundingClientRect();
    let finding = null;
    if (r.width === 0 || r.height === 0) {
      const text = (el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 40);
      if (text) {
        zero++;
        finding = {kind: 'zero', tag: el.tagName.toLowerCase(), text};
      }
    } else if (r.right > vw + 1 || r.left < -1) {
      overflow++;
      finding = {kind: 'overflow', tag: el.tagName.toLowerCase(), left: Math.round(r.left), right: Math.round(r.right)};
      if (samples.length < 25) {
        finding.text = (el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 40);
      }
    }
    if (finding) {
      total++;
      if (samples.length < 25) samples.push(finding);
    }
  }
  return {
    viewport: vw,
    scroll_width: document.documentElement.scrollWidth,
    horizontal_overflow: document.documentElement.scrollWidth > vw + 1,
    overflow_count: overflow,
    zero_size_count: zero,
    samples_total: total,
    samples_truncated: total > samples.length,
    elements_checked: checked,
    samples,
  };
}"""


class CaptureExpectationError(RuntimeError):
    """The action completed, but its expected response was not observed."""

    def __init__(self, message: str, result: dict):
        super().__init__(message)
        self.result = result


def _valid_hostname(host: str | None) -> bool:
    if not host or "%" in host:
        return False
    host = unicodedata.normalize("NFC", host)
    if ":" in host:
        try:
            ipaddress.IPv6Address(host)
        except ValueError:
            return False
        return True
    return bool(host) and all(
        ch.isalnum() or ch in ".-_" or unicodedata.category(ch).startswith("M")
        for ch in host
    )


def _validate_url(url: str) -> str:
    if not isinstance(url, str) or not url.strip():
        raise ValueError("url must be an absolute http(s) URL")
    try:
        parts = urlsplit(url)
        if parts.port == 0:
            raise ValueError("invalid port")
    except ValueError as exc:
        raise ValueError("url must be an absolute http(s) URL") from exc
    if (
        parts.scheme not in ("http", "https")
        or not _valid_hostname(parts.hostname)
        or re.search(r"[\s\\]", parts.netloc)
    ):
        raise ValueError("url must be an absolute http(s) URL")
    return url


def _resolve(path: str | Path) -> Path:
    p = Path(path)
    return p if p.is_absolute() else ROOT / p


def _safe_name(url: str) -> str:
    host = urlsplit(url).hostname or "page"
    return re.sub(r"[^A-Za-z0-9.-]+", "_", host)


def _run_dir(mode: str, url: str) -> Path:
    """Create a fresh, non-overlapping directory for one diagnostics run."""
    name = f"{time.strftime('%Y%m%d-%H%M%S')}-{mode}-{_safe_name(url)}-{uuid.uuid4().hex[:8]}"
    path = ARTIFACTS / "runs" / name
    path.mkdir(parents=True, exist_ok=False)
    return path


def _capture_har_path(har_path: str | Path | None, url: str) -> Path:
    if har_path is None:
        return _run_dir("capture", url) / "session.har"
    har = _resolve(har_path)
    sidecar = har.with_suffix(".api.json")
    if (
        har.exists()
        or sidecar.exists()
        or har.with_suffix(".partial.api.json").exists()
    ):
        raise FileExistsError(f"Output already exists, choose a new --har path: {har}")
    har.parent.mkdir(parents=True, exist_ok=True)
    return har


def _profile_directory(profile_name: str, target_dir: str | Path) -> tuple[Path, Path]:
    """Resolve a project-owned user-data root and one named profile inside it."""
    if (
        not isinstance(profile_name, str)
        or not profile_name
        or profile_name in (".", "..")
        or Path(profile_name).name != profile_name
    ):
        raise ValueError(
            "profile name must be a single directory name, for example Default"
        )
    root = _resolve(target_dir).resolve()
    profiles_root = PROFILES.resolve()
    if root == profiles_root or not root.is_relative_to(profiles_root):
        raise ValueError(f"profile target must be inside {profiles_root}: {root}")
    if root.is_relative_to(CHROME_USER_DATA.resolve()):
        raise ValueError(
            "profile target must not be the live Chrome user-data directory"
        )
    profile = root / profile_name
    if (
        profile.resolve().parent != root
        or profile.is_symlink()
        or profile.is_junction()
    ):
        raise ValueError("profile must be a directory inside the working copy")
    return root, profile


def _proxy_dict(proxy_server: str | None) -> dict | None:
    if proxy_server is None:
        return None
    message = "proxy_server must be [http|https|socks4|socks5://][user:pass@]host:port"
    if re.search(r"[\s\\?#\x00-\x1f\x7f]", proxy_server):
        raise ValueError(message)
    try:
        p = urlsplit(
            proxy_server if "://" in proxy_server else "http://" + proxy_server
        )
        port = p.port
    except ValueError:
        raise ValueError(message) from None
    if (
        p.scheme not in ("http", "https", "socks4", "socks5")
        or p.path
        or not port
        or not _valid_hostname(p.hostname)
        or p.netloc.count("@") > 1
        or ("@" in p.netloc and not p.username)
    ):
        raise ValueError(message)
    hostname = p.hostname or ""
    host = f"[{hostname}]" if ":" in hostname else hostname
    proxy = {"server": f"{p.scheme}://{host}:{port}"}
    if p.username:
        proxy["username"] = unquote(p.username)
    if p.password:
        proxy["password"] = unquote(p.password)
    return proxy


def clone_chrome_profile(
    profile_name: str = "Default",
    target_dir: str = "profiles/chrome_work",
) -> dict:
    """Copy a Chrome profile and Local State into a fresh project-owned directory.

    target_dir becomes the user-data root: target_dir/<profile_name> + target_dir/Local State.
    Lock files and heavy caches are skipped; locked files are skipped, not fatal.
    target_dir must be a new project-owned subdirectory; an existing target is never written to.
    """
    root, dst = _profile_directory(profile_name, target_dir)
    src = CHROME_USER_DATA / profile_name
    if not src.is_dir():
        raise FileNotFoundError(f"Chrome profile not found: {src}")
    if root.exists():
        raise FileExistsError(
            f"Profile target already exists, choose a fresh path: {root}"
        )
    if src.is_symlink() or src.is_junction():
        raise ValueError("source must be a Chrome profile directory")
    root.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=root.parent) as tmp:
        staged = Path(tmp) / "copy"
        copied, skipped = _copy_profile(src, staged / profile_name)
        local_state = CHROME_USER_DATA / "Local State"
        if local_state.is_file():
            shutil.copy2(local_state, staged / "Local State")
        # Windows rename refuses an existing destination, including an empty one.
        staged.rename(root)
    return {
        "source": str(src),
        "target_dir": str(root),
        "profile_dir": str(dst),
        "files": copied,
        "skipped": skipped[:20],
        "skipped_count": len(skipped),
    }


def _copy_profile(src: Path, dst: Path) -> tuple[int, list[str]]:
    def fail(error: OSError) -> None:
        raise error

    copied = 0
    skipped: list[str] = []
    for dirpath, dirnames, filenames in os.walk(src, onerror=fail):
        rel = Path(dirpath).relative_to(src)
        dirnames[:] = [
            d
            for d in dirnames
            if d not in PROFILE_SKIP_DIRS
            and not (Path(dirpath) == src and d == "Sessions")
            and not (Path(dirpath) / d).is_junction()
        ]
        (dst / rel).mkdir(parents=True, exist_ok=True)
        for name in filenames:
            if (
                name in PROFILE_SKIP_FILES
                or name in RESTORE_FILES
                or (Path(dirpath) / name).is_symlink()
            ):
                continue
            try:
                shutil.copy2(Path(dirpath) / name, dst / rel / name)
                copied += 1
            except OSError as exc:
                if getattr(exc, "winerror", None) not in (32, 33):
                    raise
                skipped.append(str(rel / name))
    return copied, skipped


def _validate_expected_path(expect_response: str | None) -> str | None:
    if expect_response is None:
        return None
    if (
        not isinstance(expect_response, str)
        or not expect_response.startswith("/")
        or "?" in expect_response
        or "#" in expect_response
    ):
        raise ValueError(
            "expect_response must be an exact URL path starting with '/', without query or fragment"
        )
    parts = urlsplit(expect_response)
    if parts.scheme or parts.netloc or parts.path != expect_response:
        raise ValueError(
            "expect_response must be an exact URL path starting with '/', without query or fragment"
        )
    return expect_response


def _same_origin_path(
    base_url: str, candidate_url: str | None, expected_path: str
) -> bool:
    if not candidate_url:
        return False
    base, candidate = urlsplit(base_url), urlsplit(candidate_url)
    if base.scheme not in ("http", "https") or candidate.scheme != base.scheme:
        return False
    default_port = 443 if base.scheme == "https" else 80
    return (
        candidate.hostname == base.hostname
        and (candidate.port or default_port) == (base.port or default_port)
        and candidate.path == expected_path
    )


def _request_body(request: dict) -> dict:
    """CDP text is not a byte representation; a file part can be absent entirely."""
    parts = request.get("postDataEntries") or []
    if not parts:
        return {
            "body_incomplete": bool(
                request.get("hasPostData") or request.get("postData")
            )
        }
    if any("bytes" not in part for part in parts):
        return {"body_incomplete": True, "postDataEntries": parts}
    if len(parts) == 1:
        encoded = parts[0]["bytes"]
    else:
        data = b"".join(
            base64.b64decode(part["bytes"], validate=True) for part in parts
        )
        encoded = base64.b64encode(data).decode("ascii")
    return {"body_incomplete": False, "postDataBase64": encoded}


class _NetworkLog:
    """Keep redirects as distinct requests, even when Chrome reuses the request ID."""

    def __init__(self) -> None:
        self.requests: list[dict] = []
        self.current: dict[str, dict] = {}
        self.ws_urls: dict[str, str] = {}
        self.frames: list[dict] = []
        self.action_error: BaseException | None = None
        self.journal: tuple[int, float | None] | None = None

    def request(self, params: dict) -> None:
        key = params["requestId"]
        previous = self.current.get(key)
        if previous is not None and "redirectResponse" in params:
            self._respond(previous, params["redirectResponse"])
        req = params["request"]
        sequence = len(self.requests) + 1
        started = params.get("wallTime")
        entry = {
            "type": params.get("type", ""),
            "method": req.get("method"),
            "url": req["url"],
            "postData": req.get("postData"),
            **_request_body(req),
            "status": None,
            "mime": None,
            "response_url": None,
            "sequence": sequence,
            "started_at": started,
            "chain": previous["chain"] if previous else (sequence, started),
        }
        self.requests.append(entry)
        self.current[key] = entry

    @staticmethod
    def _respond(entry: dict, response: dict) -> None:
        entry.update(
            status=response.get("status"),
            mime=response.get("mimeType"),
            response_url=response.get("url"),
        )

    def response(self, params: dict) -> None:
        entry = self.current.get(params["requestId"])
        if entry is not None:
            self._respond(entry, params["response"])
            if not entry["type"]:
                entry["type"] = params.get("type", "")

    def api_rows(self, boundary: int, started_at: float | None) -> list[dict]:
        rows = []
        for entry in self.requests:
            if entry["type"] not in ("XHR", "Fetch") and entry["method"] != "POST":
                continue
            sequence, started = entry["chain"]
            action = (
                started_at is not None
                and sequence >= boundary
                and started is not None
                and started >= started_at
            )
            row = entry.copy()
            del row["chain"]
            row["phase"] = "action" if action else "load"
            rows.append(row)
        return rows

    async def attach(self, cdp) -> None:
        def created(event):
            self.ws_urls[event["requestId"]] = event["url"]

        def frame(event, direction):
            data = event["response"]
            self.frames.append(
                {
                    "url": self.ws_urls.get(event["requestId"], ""),
                    "direction": direction,
                    "opcode": data["opcode"],
                    "payload": data["payloadData"],
                }
            )

        cdp.on("Network.requestWillBeSent", self.request)
        cdp.on("Network.responseReceived", self.response)
        cdp.on("Network.webSocketCreated", created)
        cdp.on("Network.webSocketFrameSent", lambda e: frame(e, "sent"))
        cdp.on("Network.webSocketFrameReceived", lambda e: frame(e, "received"))
        await cdp.send("Network.enable")


class _MainDocument:
    """Keep denial independent of the latest main-frame response and History API."""

    def __init__(self, page):
        self.page = page
        self.latest = None
        self.denied = False
        page.on("response", self._track)

    def _track(self, response):
        if (
            not response.request.is_navigation_request()
            or response.frame != self.page.main_frame
        ):
            return
        # A 3xx without Location can itself be the rendered HTML document.
        if (
            response.status in (301, 302, 303, 307, 308)
            and "location" in response.headers
        ):
            return
        if response.status not in (204, 205):
            self.latest = response
            if response.status == 403:
                self.denied = True

    async def goto(self, url, *, wait_until="domcontentloaded", timeout=60000):
        from patchright.async_api import TimeoutError as ChromeTimeout
        from playwright.async_api import TimeoutError as FirefoxTimeout

        try:
            initial = await self.page.goto(url, wait_until=wait_until, timeout=timeout)
        except (ChromeTimeout, FirefoxTimeout):
            # A blocking resource can stall readiness after the document was denied.
            if not self.denied:
                raise
            return self.latest
        if initial and initial.status == 403:
            self.denied = True
        return initial


class _ClickWatcher:
    """Receive the first trusted click time from the original document via CDP.

    The listener is installed in a unique isolated world before page scripts so
    stopped propagation in the page cannot hide the click. It stays unarmed until
    the selector resolved and the denial check passed; only notifications from that
    original document's execution context are accepted.
    """

    # Bound the wait for the CDP notification after the click dispatch returns.
    DELIVERY_TIMEOUT_SEC = 1.0

    def __init__(self, cdp) -> None:
        self.cdp = cdp
        self.binding = f"__browserkit_click_{uuid.uuid4().hex}"
        self.world = f"browserkit-click-{uuid.uuid4().hex}"
        self.token = f"__browserkit_armed_{uuid.uuid4().hex}"
        self._main_frame = ""
        self._contexts: dict[str, int] = {}
        self._document_context: int | None = None
        self._armed_context: int | None = None
        self._timestamp: float | None = None
        self._received = asyncio.Event()

    async def attach(self) -> None:
        self.cdp.on("Runtime.executionContextCreated", self._context_created)
        self.cdp.on("Runtime.bindingCalled", self._on_binding)
        await self.cdp.send("Runtime.enable")
        await self.cdp.send("Page.enable")
        tree = await self.cdp.send("Page.getFrameTree")
        self._main_frame = tree["frameTree"]["frame"]["id"]
        await self.cdp.send(
            "Runtime.addBinding",
            {"name": self.binding, "executionContextName": self.world},
        )
        source = (
            f"({CLICK_BINDING_JS})"
            f"({json.dumps(self.binding)}, {json.dumps(self.token)})"
        )
        await self.cdp.send(
            "Page.addScriptToEvaluateOnNewDocument",
            {"worldName": self.world, "source": source},
        )

    def _context_created(self, params: dict) -> None:
        context = params.get("context") or {}
        aux = context.get("auxData") or {}
        if (
            context.get("name") == self.world
            and aux.get("frameId")
            and isinstance(context.get("id"), int)
        ):
            self._contexts[aux["frameId"]] = context["id"]

    def capture_document(self) -> None:
        self._document_context = self._contexts.get(self._main_frame)

    def _on_binding(self, params: dict) -> None:
        if self._armed_context is None or self._timestamp is not None:
            return
        if (
            params.get("name") != self.binding
            or params.get("executionContextId") != self._armed_context
        ):
            return
        payload = params.get("payload")
        if not isinstance(payload, str):
            return
        try:
            timestamp = float(payload)
        except ValueError:
            return
        if not math.isfinite(timestamp):
            return
        self._timestamp = timestamp
        self._received.set()

    async def arm(self) -> None:
        context_id = self._document_context
        if context_id is None or self._contexts.get(self._main_frame) != context_id:
            raise RuntimeError("Click binding context is unavailable or changed")
        self._timestamp = None
        self._received.clear()
        self._armed_context = context_id
        result = await self.cdp.send(
            "Runtime.evaluate",
            {
                "contextId": context_id,
                "expression": f"globalThis[{json.dumps(self.token)}] = true",
                "returnByValue": True,
            },
        )
        if result.get("exceptionDetails"):
            self._armed_context = None
            raise RuntimeError("Could not arm click binding")

    async def wait(self) -> float | None:
        if self._timestamp is None:
            try:
                await asyncio.wait_for(
                    self._received.wait(), timeout=self.DELIVERY_TIMEOUT_SEC
                )
            except TimeoutError:
                return None
        return self._timestamp


async def _watch_click(cdp) -> _ClickWatcher:
    watcher = _ClickWatcher(cdp)
    await watcher.attach()
    return watcher


async def _click_selector(
    document, click: str, duration_sec: float, watcher: _ClickWatcher
) -> tuple[float | None, bool]:
    from patchright.async_api import Error
    from patchright.async_api import TimeoutError as ChromeTimeout

    page = document.page
    try:
        watcher.capture_document()
        # A page-wide selector can follow a navigation and click on a denial page.
        root = await page.evaluate_handle("() => document")
        timeout = max(10.0, duration_sec)
        deadline = time.monotonic() + timeout
        element = await root.wait_for_selector(click, timeout=timeout * 1000)
        if document.denied:
            return None, True
        await watcher.arm()
        if document.denied:
            return None, True
        try:
            await element.click(timeout=max(1, (deadline - time.monotonic()) * 1000))
        except ChromeTimeout as exc:
            exc.add_note(_ACTION_TIMEOUT_OUTCOME_UNKNOWN_MESSAGE)
            raise
    except Error:
        if document.denied:
            return None, True
        raise
    return await watcher.wait(), False


async def capture_api_and_ws(
    url: str,
    duration_sec: int = 10,
    har_path: str | Path | None = None,
    use_profile: bool = False,
    *,
    click: str | Callable[[Any], Awaitable[Any]] | None = None,
    expect_response: str | None = None,
    expect_status: int = 200,
    profile_name: str = "Default",
    profile_target: str = "profiles/chrome_work",
    headed: bool = False,
) -> dict:
    """Open url in real Chrome (Patchright), record HAR, XHR/Fetch/GraphQL requests and WS frames.

    Without har_path each run writes artifacts/runs/<run>/session.har and session.api.json.
    An existing HAR, API log or partial API log raises FileExistsError.
    click may be a CSS selector or async callback(page), run once after DOMContentLoaded.
    A selector click waits up to max(10 seconds, duration_sec). The response window is duration_sec.
    expect_response matches a logged same-origin XHR/Fetch/POST started after the
    click or callback start. Timing alone cannot distinguish unrelated polling.
    The private log includes CDP body bytes as postDataBase64 when available.
    Failed actions re-raise the original error. A failed selector leaves a private
    .partial.api.json; a failed callback marks the normal API log incomplete.
    """
    _validate_url(url)
    if not isinstance(headed, bool):
        raise TypeError("headed must be a boolean")

    expected_path = _validate_expected_path(expect_response)
    if expected_path is not None and click is None:
        raise ValueError("expect_response requires click (or an action callback)")
    if click is not None and not (
        (isinstance(click, str) and click.strip()) or callable(click)
    ):
        raise ValueError("click must be a non-empty CSS selector or async callback")
    if (
        not isinstance(expect_status, int)
        or isinstance(expect_status, bool)
        or not 100 <= expect_status <= 599
    ):
        raise ValueError("expect_status must be an HTTP status from 100 to 599")
    if duration_sec < 0:
        raise ValueError("duration_sec must be non-negative")
    profile_root = None
    if use_profile:
        profile_root, profile_dir = _profile_directory(profile_name, profile_target)
        if not profile_dir.is_dir():
            raise FileNotFoundError(
                f"{profile_dir} is missing; run --mode clone-profile with matching --source and --target first"
            )
        if any((profile_dir / name).exists() for name in RESTORE_FILES) or any(
            (profile_dir / "Sessions").glob("*")
        ):
            raise ValueError(
                "Saved tabs may reopen before capture. Clone to a fresh --target or use BrowserOS neo."
            )
    har = _capture_har_path(har_path, url)
    api_log_path = har.with_suffix(".api.json")
    log = _NetworkLog()

    action_info: dict[str, Any] = {
        "kind": "selector"
        if isinstance(click, str)
        else ("callback" if click is not None else None),
        "completed": False,
    }
    if isinstance(click, str):
        action_info["selector"] = click
    tmp = tempfile.TemporaryDirectory(dir=har.parent)
    try:
        staged = Path(tmp.name) / har.name
        try:
            result, api_requests, expectation, skipped_action = await _record(
                log,
                url,
                staged,
                profile_root,
                profile_name,
                click,
                duration_sec,
                expected_path,
                expect_status,
                headed,
                action_info,
            )
        except BaseException as error:
            original = log.action_error if log.action_error is not None else error
            _save_partial_capture(original, staged, har, url, log, action_info)
            if original is not error:
                original.add_note(
                    f"Browser cleanup also failed: {type(error).__name__}"
                )
                raise original from error
            raise
        _publish_staged_har(
            staged,
            har,
            lambda sidecar: _write_api_log(
                sidecar,
                result["url"],
                action_info,
                api_requests,
                log.frames,
                expectation,
                incomplete=skipped_action,
            ),
        )
    except BaseException as primary:
        try:
            tmp.cleanup()
        except OSError as cleanup_error:
            primary.add_note(
                f"Temporary directory cleanup also failed: {type(cleanup_error).__name__}"
            )
        raise
    else:
        tmp.cleanup()
    return _finish_capture(
        result,
        action_info,
        api_requests,
        log.frames,
        expectation,
        har,
        api_log_path,
        incomplete=skipped_action,
    )


async def _record(
    log,
    url,
    staged,
    profile_root,
    profile_name,
    click,
    duration_sec,
    expected_path,
    expect_status,
    headed,
    action_info,
):
    from patchright.async_api import async_playwright

    async with async_playwright() as pw, AsyncExitStack() as stack:
        if profile_root is not None:
            context = await pw.chromium.launch_persistent_context(
                user_data_dir=str(profile_root),
                channel="chrome",
                headless=not headed,
                args=[f"--profile-directory={profile_name}"],
                record_har_path=staged,
                record_har_content="embed",
            )
        else:
            browser = await pw.chromium.launch(channel="chrome", headless=not headed)
            stack.push_async_callback(browser.close)
            context = await browser.new_context(
                record_har_path=staged, record_har_content="embed"
            )
        stack.push_async_callback(context.close)
        if any(p.url != "about:blank" for p in context.pages):
            raise ValueError("Unexpected startup pages; use a fresh working profile")
        page = context.pages[0] if context.pages else await context.new_page()
        cdp = await context.new_cdp_session(page)
        await log.attach(cdp)
        watcher = await _watch_click(cdp) if isinstance(click, str) else None
        document = _MainDocument(page)
        # Keep recorded load evidence recoverable if goto itself fails.
        log.journal = (len(log.requests) + 1, None)
        response = await document.goto(url)
        base = page.url
        boundary = len(log.requests) + 1
        started = None
        skipped_action = document.denied and click is not None
        # Passive captures also keep a journal boundary for post-goto failures.
        log.journal = (boundary, None)
        if click is not None and not skipped_action:
            try:
                if isinstance(click, str):
                    assert watcher is not None
                    started, skipped_action = await _click_selector(
                        document, click, duration_sec, watcher
                    )
                else:
                    started = time.time()
                    await click(page)
            except BaseException as exc:
                log.journal = (boundary, started)
                log.action_error = exc
                raise
            action_info["completed"] = not skipped_action
            log.journal = (boundary, started)
        if not document.denied:
            await asyncio.sleep(duration_sec)
        rows = log.api_rows(boundary, started)
        expectation = _expectation(
            rows, base, expected_path, expect_status, started is not None
        )
        title = await page.title()
        response = document.latest or response
        result = {
            "url": url,
            "final_url": page.url,
            "title": title,
            "status": response.status if response else None,
            "access_denied": document.denied
            or bool(expectation and 403 in expectation["observed_action_statuses"]),
        }
        if profile_root is not None:
            result["profile"] = {
                "name": profile_name,
                "user_data_dir": str(profile_root),
            }
        return result, rows, expectation, skipped_action


def _expectation(rows, base, path, status, captured):
    if path is None:
        return None
    observed = []
    matched = None
    for row in rows:
        if row["phase"] != "action" or row["status"] is None:
            continue
        if _same_origin_path(base, row["url"], path):
            observed.append(row["status"])
            if matched is None and row["status"] == status:
                matched = row["sequence"]
    return {
        "path": path,
        "expected_status": status,
        "boundary_captured": captured,
        "matched": matched is not None,
        "matched_sequence": matched,
        "observed_action_statuses": observed,
    }


def _write_api_log(path, url, action, rows, frames, expectation, *, incomplete=False):
    api_log = {
        "url": url,
        "action": action,
        "expectation": expectation,
        "incomplete": incomplete,
        "incomplete_bodies": sum(row["body_incomplete"] for row in rows),
        "requests": rows,
        "websocket_frames": frames,
    }
    with path.open("x", encoding="utf-8") as stream:
        json.dump(api_log, stream, ensure_ascii=False, indent=2)
    return api_log["incomplete_bodies"]


def _recover_colliding_har(error, staged, har):
    """Move a staged HAR into a fresh sibling directory after a name collision.

    Recovery failures are recorded on ``error`` without replacing it or
    advertising an artifact that was not published.
    """
    recovery_dir = har.parent / f"capture-recovered-{uuid.uuid4().hex[:8]}"
    try:
        recovery_dir.mkdir(exist_ok=False)
    except OSError as exc:
        error.add_note(
            f"Could not reserve HAR recovery directory at {recovery_dir}: {exc}"
        )
        return None
    recovered = recovery_dir / har.name
    try:
        staged.rename(recovered)
    except OSError as exc:
        error.add_note(f"Could not publish HAR at {recovered}: {exc}")
        return None
    error.add_note(f"HAR saved to {recovered}")
    return recovered


# Fixed note marking an output path collision after capture ran, not a preflight refusal.
_OUTPUT_OCCUPIED_AFTER_CAPTURE_NOTE = "Output path became occupied after capture ran."
_OUTPUT_OCCUPIED_AFTER_CAPTURE_MESSAGE = (
    "The output path became occupied after capture ran. Do not repeat the request."
)
# Fixed note marker and CLI message for a journal write failure after HAR publication.
_JOURNAL_WRITE_FAILED_AFTER_HAR_MESSAGE = (
    "The HAR was saved, but the API/WS journal could not be written. "
    "Do not repeat the request."
)
# Fixed note marker and CLI message for a timeout while awaiting click dispatch.
_ACTION_TIMEOUT_OUTCOME_UNKNOWN_MESSAGE = (
    "The browser action timed out. The outcome is unknown. Do not repeat the request."
)


def _publish_staged_har(staged, har, write_sidecar):
    """Publish a staged HAR without overwrite; recover this capture on collision."""
    try:
        staged.rename(har)
    except FileExistsError as exc:
        # Set before recovery so failed recovery still forbids replaying the request.
        exc.add_note(_OUTPUT_OCCUPIED_AFTER_CAPTURE_NOTE)
        recovered = _recover_colliding_har(exc, staged, har)
        if recovered is not None:
            sidecar = recovered.with_suffix(".api.json")
            try:
                write_sidecar(sidecar)
            except (OSError, ValueError, TypeError) as write_error:
                exc.add_note(f"Could not publish API log at {sidecar}: {write_error}")
        raise


def _save_partial_capture(error, staged, har, url, log, action_info):
    # The browser context has closed. Never pair a log with another run's HAR.
    kind = action_info.get("kind")
    suffix = ".partial.api.json" if kind == "selector" else ".api.json"
    path = har.with_suffix(suffix)
    if log.requests and staged.is_file():
        try:
            staged.rename(har)
        except FileExistsError:
            recovered = _recover_colliding_har(error, staged, har)
            path = (
                recovered.with_suffix(suffix)
                if recovered is not None
                else har.with_suffix(f".partial-{uuid.uuid4().hex[:8]}.api.json")
            )
        except OSError as conflict:
            error.add_note(f"Could not publish HAR at {har}: {conflict}")
            path = har.with_suffix(f".partial-{uuid.uuid4().hex[:8]}.api.json")
        else:
            error.add_note(f"HAR saved to {har}")
    if log.journal is None or not log.requests:
        return
    boundary, started = log.journal
    action = {"kind": kind, "completed": bool(action_info.get("completed"))}
    try:
        rows = log.api_rows(boundary, started)
        _write_api_log(path, url, action, rows, log.frames, None, incomplete=True)
    except (OSError, ValueError, TypeError) as exc:
        error.add_note(f"Could not publish partial API log at {path}: {exc}")
    else:
        error.add_note(f"Partial API log saved to {path}")


def _finish_capture(
    result,
    action_info,
    api_requests,
    ws_frames,
    expectation,
    har,
    api_log_path,
    *,
    incomplete=False,
):
    try:
        missing = _write_api_log(
            api_log_path,
            result["url"],
            action_info,
            api_requests,
            ws_frames,
            expectation,
            incomplete=incomplete,
        )
    except FileExistsError as exc:
        failure = FileExistsError(
            f"HAR saved to {har}; existing log preserved: {api_log_path}"
        )
        failure.add_note(f"HAR saved to {har}")
        failure.add_note(_OUTPUT_OCCUPIED_AFTER_CAPTURE_NOTE)
        raise failure from exc
    except OSError as exc:
        exc.add_note(f"HAR saved to {har}")
        exc.add_note(_JOURNAL_WRITE_FAILED_AFTER_HAR_MESSAGE)
        raise
    result.update(
        {
            "har": str(har),
            "har_bytes": har.stat().st_size if har.exists() else 0,
            "api_log": str(api_log_path),
            "api_requests": len(api_requests),
            "incomplete_bodies": missing,
            "ws_frames": len(ws_frames),
            "action": action_info,
            "expectation": expectation,
        }
    )
    if expectation and not expectation["matched"] and not result["access_denied"]:
        if not expectation["boundary_captured"]:
            message = "Trusted click boundary was not captured; cannot verify the expected response"
        else:
            message = (
                f"No API response to {expectation['path']} with status {expectation['expected_status']} "
                f"observed after the action; statuses: {expectation['observed_action_statuses'] or 'none'}"
            )
        raise CaptureExpectationError(message, result)
    return result


def _validate_viewports(
    viewports: list[tuple[int, int]] | None,
) -> list[tuple[int, int]]:
    if viewports is None:
        return list(DEFAULT_VIEWPORTS)
    out = []
    for item in viewports:
        if (
            not isinstance(item, (tuple, list))
            or len(item) != 2
            or any(not isinstance(n, int) or isinstance(n, bool) for n in item)
        ):
            raise ValueError("viewports must be pairs of integers: width, height")
        width, height = item
        if not (100 <= width <= 10000 and 100 <= height <= 10000):
            raise ValueError("viewport width and height must be from 100 to 10000")
        out.append((width, height))
    if not out:
        raise ValueError("at least one viewport is required")
    if len(set(out)) != len(out):
        raise ValueError("viewport dimensions must be unique within a run")
    return out


async def _watch_console(cdp) -> dict:
    errors: list[str] = []
    report: dict[str, Any] = {
        "console_errors": errors,
        "console_errors_total": 0,
        "console_errors_truncated": False,
    }

    def add_error(message: str) -> None:
        report["console_errors_total"] += 1
        if len(errors) < CONSOLE_ERROR_LIMIT:
            errors.append(message[:500])
        else:
            report["console_errors_truncated"] = True

    def on_console(params: dict) -> None:
        if params.get("type") == "error":
            parts = (
                str(arg.get("value", arg.get("description", "")))
                for arg in params.get("args", [])
            )
            add_error(" ".join(parts).strip())

    def on_exception(params: dict) -> None:
        details = params.get("exceptionDetails", {})
        text = details.get("exception", {}).get("description") or details.get("text")
        if text:
            add_error(str(text).splitlines()[0])

    cdp.on("Runtime.consoleAPICalled", on_console)
    cdp.on("Runtime.exceptionThrown", on_exception)
    await cdp.send("Runtime.enable")
    return report


async def _audit_viewport(page, url, action, shot):
    console = await _watch_console(await page.context.new_cdp_session(page))
    document = _MainDocument(page)
    initial = await document.goto(url, wait_until="load")
    initial_url = initial.url if initial else page.url
    if not document.denied:
        await page.wait_for_timeout(1500)
    if action is not None and not document.denied:
        await action(page)
        if not document.denied:
            await page.wait_for_timeout(1500)
    stats = await page.evaluate(LAYOUT_JS)
    final_url = page.url
    # A history mutation can change the URL without a new HTTP response.
    status = None
    latest = document.latest
    if latest and latest.url.partition("#")[0] == final_url.partition("#")[0]:
        status = latest.status
    await page.screenshot(path=str(shot), full_page=True, animations="disabled")
    return {
        **stats,
        "title": await page.title(),
        "initial_url": initial_url,
        "initial_status": initial.status if initial else None,
        "final_url": final_url,
        "status": status,
        "access_denied": document.denied,
        "screenshot": str(shot),
        **console,
    }


async def audit_layout(
    url: str,
    viewports: list[tuple[int, int]] | None = None,
    *,
    action: Callable[[Any], Awaitable[Any]] | None = None,
    headed: bool = False,
) -> dict:
    """Screenshot url at each viewport and report console errors and off-viewport elements.

    Optional action(page) runs once inside each fresh viewport before measurement.
    It must be non-consequential because it repeats for every viewport. Each run writes
    screenshots and audit.json into a fresh artifacts/runs/<run>/ directory.
    overflow_count and zero_size_count are complete counts for elements checked;
    samples and console_errors hold the first entries, with explicit truncation flags.
    Each result pairs initial_url/initial_status after redirects with final_url/status
    at measurement. A status without a matching navigation response is None.
    HTTP 403 on the initial or measured main document marks access_denied and stops
    further viewports; an initial denial also skips the action.
    """
    _validate_url(url)
    if not isinstance(headed, bool):
        raise TypeError("headed must be a boolean")
    if action is not None and not callable(action):
        raise ValueError("action must be an async callback accepting page")
    from patchright.async_api import async_playwright

    checked_viewports = _validate_viewports(viewports)
    run_dir = _run_dir("audit", url)
    results: list[dict] = []

    async def close_after_error(resource, original):
        try:
            await resource.close()
        except BaseException as cleanup_error:  # noqa: BLE001 - keep the primary error
            original.add_note(
                f"Browser cleanup also failed: {type(cleanup_error).__name__}"
            )

    async with async_playwright() as pw:
        browser = await pw.chromium.launch(channel="chrome", headless=not headed)
        try:
            for width, height in checked_viewports:
                context = await browser.new_context(
                    viewport={"width": width, "height": height}
                )
                try:
                    shot = run_dir / f"audit-{width}x{height}.png"
                    view = await _audit_viewport(
                        await context.new_page(), url, action, shot
                    )
                    results.append(view)
                    denied = view["access_denied"]
                except BaseException as original:
                    await close_after_error(context, original)
                    raise
                else:
                    await context.close()
                if denied:
                    break
        except BaseException as original:
            await close_after_error(browser, original)
            raise
        else:
            await browser.close()
    summary = {
        "url": url,
        "access_denied": any(view["access_denied"] for view in results),
        "results": results,
    }
    out = run_dir / "audit.json"
    out.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    summary["report"] = str(out)
    return summary


async def stealth_fetch(
    url: str,
    proxy_server: str | None = None,
    wait_sec: int = 5,
    *,
    headed: bool = False,
) -> dict:
    """Fetch url through Camoucat (patched stealth Firefox); returns final HTML, cookies, title."""
    _validate_url(url)
    if not isinstance(headed, bool):
        raise TypeError("headed must be a boolean")
    if wait_sec < 0:
        raise ValueError("wait_sec must be non-negative")
    from camoucat import AsyncCamoucat

    if not CAMOUCAT_EXE.is_file():
        raise FileNotFoundError(f"Camoucat browser not found: {CAMOUCAT_EXE}")
    proxy = _proxy_dict(proxy_server)
    async with AsyncCamoucat(
        headless=not headed,
        humanize=True,
        geoip=bool(proxy),
        proxy=proxy,
        executable_path=str(CAMOUCAT_EXE),
        telemetry=False,
    ) as browser:
        page = await browser.new_page()
        document = _MainDocument(page)
        response = await document.goto(url, timeout=90000)
        if not document.denied:
            await page.wait_for_timeout(wait_sec * 1000)
        title = await page.title()
        cookies = await page.context.cookies()
        html = await page.content()
        response = document.latest or response
        return {
            "url": url,
            "final_url": page.url,
            "title": title,
            "status": response.status if response else None,
            "access_denied": document.denied,
            "cookies": cookies,
            "html": html,
        }


def _parse_viewports(value: str) -> list[tuple[int, int]]:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(
            "viewports must be a comma-separated list of WIDTHxHEIGHT, for example 1440x900,390x844"
        )
    out = []
    for part in value.split(","):
        match = re.fullmatch(r"\s*(\d+)\s*[xX]\s*(\d+)\s*", part)
        if not match:
            raise ValueError(
                f"invalid viewports {value!r}; use comma-separated WIDTHxHEIGHT, for example 1440x900,390x844"
            )
        out.append((int(match.group(1)), int(match.group(2))))
    try:
        return _validate_viewports(out)
    except ValueError as exc:
        raise ValueError(f"invalid viewports {value!r}: {exc}") from exc


def _usage_error(message: str) -> NoReturn:
    print(
        json.dumps({"error": message, "error_type": "ArgumentError"}), file=sys.stderr
    )
    raise SystemExit(2)


class _CliParser(argparse.ArgumentParser):
    def error(self, message: str) -> NoReturn:
        # argparse includes raw values, even for unknown flags and conversion errors.
        _usage_error("Invalid command arguments. See --help for accepted options.")


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = _CliParser(
        description="BrowserKit: Patchright Chrome + Camoucat stealth fetch",
        argument_default=argparse.SUPPRESS,
        allow_abbrev=False,
    )
    p.add_argument(
        "--mode",
        required=True,
        choices=["capture", "clone-profile", "audit", "stealth"],
    )
    p.add_argument("--url", help="target URL for capture/audit/stealth")
    p.add_argument(
        "--headed",
        action="store_true",
        help="show the browser window (default: headless)",
    )
    p.add_argument(
        "--duration",
        type=int,
        help=(
            "seconds to record after page readiness or the action (default: 10); "
            "navigation has a separate timeout, and selector/click allows at least 10 seconds"
        ),
    )
    p.add_argument(
        "--har",
        help="new HAR output path (default: unique artifacts/runs/.../session.har)",
    )
    p.add_argument(
        "--profile",
        action="store_true",
        help="capture with a cloned profile under --target",
    )
    p.add_argument(
        "--source", help="Chrome profile name for clone-profile or capture --profile"
    )
    p.add_argument(
        "--target", help="project-owned user-data dir for clone-profile or --profile"
    )
    p.add_argument(
        "--click", help="CSS selector to click once after load in capture mode"
    )
    p.add_argument(
        "--expect-response",
        help="same-origin XHR/Fetch/POST path observed after --click",
    )
    p.add_argument(
        "--expect-status",
        type=int,
        help="HTTP status for --expect-response (default: 200)",
    )
    p.add_argument(
        "--viewports", help="audit viewports, WxH,WxH (default: 1920x1080,390x844)"
    )
    p.add_argument(
        "--proxy",
        help=(
            "proxy for stealth: [scheme://]host:port; keep secrets out of arguments "
            "and use the Python API stealth_fetch for authenticated proxies"
        ),
    )
    p.add_argument(
        "--wait", type=int, help="seconds after load in stealth mode (default: 5)"
    )
    a = p.parse_args(argv)
    options = {
        "clone-profile": {"source", "target"},
        "capture": {
            "url",
            "headed",
            "duration",
            "har",
            "profile",
            "click",
            "expect_response",
            "expect_status",
        },
        "audit": {"url", "viewports", "headed"},
        "stealth": {"url", "proxy", "wait", "headed"},
    }[a.mode]
    if a.mode == "capture" and getattr(a, "profile", False):
        options.update(("source", "target"))
    for key in vars(a).keys() - options - {"mode"}:
        _usage_error(
            f"--{key.replace('_', '-')} is not applicable to this {a.mode} command"
        )
    defaults = {
        "url": None,
        "headed": False,
        "duration": 10,
        "har": None,
        "profile": False,
        "source": "Default",
        "target": "profiles/chrome_work",
        "click": None,
        "expect_response": None,
        "expect_status": 200,
        "viewports": None,
        "proxy": None,
        "wait": 5,
    }
    explicit_status = hasattr(a, "expect_status")
    a = argparse.Namespace(**(defaults | vars(a)))
    _validate_cli(a, explicit_status)
    return a


def _validate_cli(a: argparse.Namespace, explicit_status: bool) -> None:
    if a.mode != "clone-profile" and not a.url:
        _usage_error(f"--url is required for {a.mode}")
    try:
        if a.url:
            _validate_url(a.url)
    except ValueError:
        _usage_error("--url must be an absolute http(s) URL")
    try:
        _validate_expected_path(a.expect_response)
    except ValueError:
        _usage_error(
            "--expect-response requires an exact path without query or fragment"
        )
    if a.viewports is not None:
        try:
            a.viewports = _parse_viewports(a.viewports)
        except ValueError:
            _usage_error(
                "invalid viewports; use unique WIDTHxHEIGHT pairs from 100 to 10000"
            )
    if a.proxy is not None:
        try:
            _proxy_dict(a.proxy)
        except ValueError:
            _usage_error("--proxy requires a supported proxy scheme, host and port")
    if a.mode == "capture":
        if a.click is not None and not a.click.strip():
            _usage_error("--click requires a non-empty selector")
        if a.expect_response and not a.click:
            _usage_error("--expect-response requires --click")
        if a.duration < 0:
            _usage_error("--duration must be non-negative")
        if not 100 <= a.expect_status <= 599:
            _usage_error("--expect-status must be an HTTP status from 100 to 599")
        if explicit_status and not a.expect_response:
            _usage_error("--expect-status requires --expect-response")
    if a.wait < 0:
        _usage_error("--wait must be non-negative")


def _print_json(value: dict, *, stream=None) -> None:
    # Compact ASCII escapes keep stdout valid JSON under Windows legacy code pages (e.g. cp1251).
    print(json.dumps(value, ensure_ascii=True, separators=(",", ":")), file=stream)


def _capture_summary(result: dict) -> dict:
    keys = (
        "status",
        "access_denied",
        "har",
        "har_bytes",
        "api_log",
        "api_requests",
        "incomplete_bodies",
        "ws_frames",
    )
    summary = {key: result[key] for key in keys if key in result}
    action = result.get("action") or {}
    summary["action"] = {
        key: action[key] for key in ("kind", "completed") if key in action
    }
    expectation = result.get("expectation")
    fields = (
        "expected_status",
        "matched",
        "matched_sequence",
        "boundary_captured",
        "observed_action_statuses",
    )
    summary["expectation"] = (
        {key: expectation[key] for key in fields if key in expectation}
        if expectation
        else None
    )
    return summary


def _run_cli(a: argparse.Namespace) -> dict:
    """Project private Python results onto the CLI's allowed metadata fields."""
    if a.mode == "clone-profile":
        result = clone_chrome_profile(a.source, a.target)
        return {key: result[key] for key in ("target_dir", "files", "skipped_count")}
    if a.mode == "capture":
        result = asyncio.run(
            capture_api_and_ws(
                a.url,
                a.duration,
                a.har,
                a.profile,
                click=a.click,
                expect_response=a.expect_response,
                expect_status=a.expect_status,
                profile_name=a.source,
                profile_target=a.target,
                headed=a.headed,
            )
        )
        return _capture_summary(result)
    if a.mode == "audit":
        report = asyncio.run(audit_layout(a.url, a.viewports, headed=a.headed))
        fields = (
            "viewport",
            "initial_status",
            "status",
            "access_denied",
            "screenshot",
            "scroll_width",
            "horizontal_overflow",
            "overflow_count",
            "zero_size_count",
            "samples_total",
            "samples_truncated",
            "elements_checked",
            "console_errors_total",
            "console_errors_truncated",
        )
        views = [
            {key: view[key] for key in fields if key in view}
            for view in report["results"]
        ]
        return {
            "report": report["report"],
            "access_denied": report.get("access_denied", False),
            "results": views,
        }
    result = asyncio.run(stealth_fetch(a.url, a.proxy, a.wait, headed=a.headed))
    html_path = _run_dir("stealth", a.url) / f"stealth-{_safe_name(a.url)}.html"
    html_path.write_text(result["html"], encoding="utf-8")
    return {
        "status": result["status"],
        "access_denied": result.get("access_denied", False),
        "html_path": str(html_path),
        "html_len": len(result["html"]),
    }


def _cli_failure(exc: Exception) -> dict:
    # Browser and proxy errors often contain the full request or credentials.
    kind = type(exc).__name__
    notes = getattr(exc, "__notes__", [])
    if kind == "FileExistsError" and _OUTPUT_OCCUPIED_AFTER_CAPTURE_NOTE in notes:
        message = _OUTPUT_OCCUPIED_AFTER_CAPTURE_MESSAGE
    elif _JOURNAL_WRITE_FAILED_AFTER_HAR_MESSAGE in notes:
        message = _JOURNAL_WRITE_FAILED_AFTER_HAR_MESSAGE
    elif _ACTION_TIMEOUT_OUTCOME_UNKNOWN_MESSAGE in notes:
        message = _ACTION_TIMEOUT_OUTCOME_UNKNOWN_MESSAGE
    else:
        message = {
            "TimeoutError": "Browser action timed out before completing.",
            "FileExistsError": "Output already exists. Choose a fresh destination.",
            "FileNotFoundError": "Required file or directory was not found.",
            "PermissionError": "File or directory access was denied.",
            "ValueError": "Invalid input or unsafe browser profile. Check the parameters and saved tabs.",
            "InvalidIP": "Proxy exit address lookup failed.",
            "InvalidProxy": "Proxy configuration failed.",
        }.get(kind, "Browser action failed before completing.")
    payload = {"error": message, "error_type": kind}
    saved_api_log = None
    for note in notes:
        if note.startswith("HAR saved to "):
            payload["har"] = note.removeprefix("HAR saved to ")
        elif note.startswith("Partial API log saved to "):
            saved_api_log = note.removeprefix("Partial API log saved to ")
    if "har" not in payload and saved_api_log is not None:
        payload["api_log"] = str(Path(saved_api_log).absolute())
    return payload


def main(argv: list[str] | None = None) -> int:
    a = parse_args(argv)
    from camoucore.exceptions import InvalidIP, InvalidProxy, LocaleError
    from patchright.async_api import Error as ChromeError
    from playwright.async_api import Error as PlaywrightError

    code = 0
    stream = sys.stdout
    with warnings.catch_warnings(record=True) as notices:
        try:
            result = _run_cli(a)
            if result.get("access_denied"):
                result["error"] = (
                    "HTTP 403 access denied. Automated actions stopped; inspect the saved local evidence."
                )
                code = 1
        except CaptureExpectationError as exc:
            result = _capture_summary(exc.result)
            result["error"] = (
                "Expected API response was not confirmed. Check the private capture log. "
                "Do not repeat the request."
            )
            code = 1
        except (
            OSError,
            ValueError,
            RuntimeError,
            ChromeError,
            PlaywrightError,
            InvalidIP,
            InvalidProxy,
            LocaleError,
        ) as exc:
            result = _cli_failure(exc)
            stream = sys.stderr
            code = 1
    if notices:
        result["warning_count"] = len(notices)
    _print_json(result, stream=stream)
    return code


if __name__ == "__main__":
    sys.exit(main())
