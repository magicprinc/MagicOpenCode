"""Bounded, privacy-conscious summary of a BrowserKit HAR file.

Only method/status counts and grouped endpoint metadata are returned. Headers,
bodies, cookies, query strings and URL userinfo are never copied to the summary.
Recognized session parameters in path segments are redacted. Other endpoint
paths can still be sensitive; keep reports private.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any, NoReturn
from urllib.parse import urlsplit

_SESSION_PARAM = re.compile(
    r"(?i)(?:;|%3b)(jsessionid|phpsessid|sessionid|session_id|sid|"
    r"aspsessionid[a-z0-9]*|access_token|token|auth)(?:=|%3d)[^/;?#]*"
)
_METHOD = re.compile(r"[!#$%&'*+\-.^_`|~0-9A-Z]{1,32}")
_UNRESERVED_ESCAPE = re.compile(r"%([0-9A-Fa-f]{2})")
_UNRESERVED = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-._~"


def _decode_unreserved(match: re.Match) -> str:
    character = chr(int(match.group(1), 16))
    return character if character in _UNRESERVED else f"%{match.group(1).upper()}"


def _origin(parsed, host: str, port: int | None) -> str:
    display = f"[{host}]" if ":" in host else host
    default = 443 if parsed.scheme in ("https", "wss") else 80
    suffix = f":{port}" if port is not None and port != default else ""
    return f"{parsed.scheme}://{display}{suffix}"


def _is_blob_url(raw_url: str) -> bool:
    # Chrome records page-created object URLs as blob:<origin>/<identifier>.
    # Validate the http(s) or null origin; the URL and identifier are never kept.
    if not raw_url.lower().startswith("blob:"):
        return False
    inner = raw_url[5:]
    if any(character.isspace() for character in inner):
        return False
    if inner.lower().startswith("null/"):
        identifier = inner[5:].split("?", 1)[0].split("#", 1)[0]
        return bool(identifier)
    try:
        embedded = urlsplit(inner)
        hostname = embedded.hostname
        port = embedded.port
    except (ValueError, UnicodeError):
        return False
    return (
        embedded.scheme in ("http", "https")
        and bool(hostname)
        and port != 0
        and bool(embedded.path.lstrip("/"))
    )


def _safe_path(path: str) -> str:
    normalized = _UNRESERVED_ESCAPE.sub(_decode_unreserved, path or "/")
    return _SESSION_PARAM.sub(
        lambda match: f";{match.group(1).lower()}=[REDACTED]", normalized
    )


def summarize_har(path: str | Path, *, limit: int = 25) -> dict[str, Any]:
    """Summarize at most ``limit`` HAR endpoint groups without exposing payloads.

    A truncated result lists failed groups first, then non-GETs and WebSockets, then
    the remaining groups; each tier and an untruncated list keep alphabetical order.
    Totals and status counts always cover every entry.
    """
    if not isinstance(limit, int) or isinstance(limit, bool):
        raise TypeError("limit must be an integer")
    if not 1 <= limit <= 1000:
        raise ValueError("limit must be an integer from 1 to 1000")
    source = Path(path)
    try:
        document = json.loads(source.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, UnicodeDecodeError, RecursionError):
        raise ValueError("file is not a valid UTF-8 HAR JSON document") from None
    if not isinstance(document, dict) or not isinstance(document.get("log"), dict):
        raise TypeError("HAR must contain a log object")
    entries = document["log"].get("entries")
    if not isinstance(entries, list):
        raise TypeError("HAR must contain log.entries as a list")

    methods: dict[str, int] = {}
    statuses: dict[str, int] = {}
    groups: dict[tuple[str, str, str], dict[str, Any]] = {}
    for entry in entries:
        if not isinstance(entry, dict) or not isinstance(entry.get("request"), dict):
            raise TypeError("HAR entry has no request object")
        request = entry["request"]
        response = entry.get("response")
        if not isinstance(response, dict):
            raise TypeError("HAR entry has no response object")
        raw_method = request.get("method")
        if not isinstance(raw_method, str):
            raise TypeError("HAR request method must be a string")
        method = raw_method.upper()
        if not _METHOD.fullmatch(method):
            raise ValueError("HAR request method must be a valid HTTP token")
        raw_status = response.get("status")
        if not isinstance(raw_status, int) or isinstance(raw_status, bool):
            raise TypeError("HAR response status must be an integer")
        # Chrome records a transport failure without an HTTP response as -1.
        if not -1 <= raw_status <= 999:
            raise ValueError("HAR response status must be from -1 to 999")
        status = str(raw_status)
        methods[method] = methods.get(method, 0) + 1
        statuses[status] = statuses.get(status, 0) + 1
        raw_url = request.get("url")
        if not isinstance(raw_url, str):
            raise TypeError("HAR entry has no request URL")
        try:
            parsed = urlsplit(raw_url)
            port = parsed.port
            hostname = parsed.hostname
        except (ValueError, UnicodeError):
            raise ValueError("HAR entry has a malformed request URL") from None
        if parsed.scheme == "blob":
            if not _is_blob_url(raw_url):
                raise ValueError("HAR entry has a malformed request URL")
            origin, path = "blob:", "[local]"
        else:
            if (
                parsed.scheme not in ("http", "https", "ws", "wss")
                or not hostname
                or port == 0
            ):
                raise ValueError(
                    "HAR request URL must use HTTP(S) or WS(S) with a valid host"
                )
            origin, path = _origin(parsed, hostname, port), _safe_path(parsed.path)
        key = (method, origin, path)
        group = groups.get(key)
        if group is None:
            group = groups[key] = {
                "method": method,
                "origin": origin,
                "path": key[2],
                "count": 0,
                "statuses": {},
            }
        group["count"] += 1
        group["statuses"][status] = group["statuses"].get(status, 0) + 1

    truncated = len(groups) > limit

    def order(key: tuple[str, str, str]) -> tuple[int, str, str, str]:
        method, origin, path = key
        priority = 0
        if truncated:
            codes = map(int, groups[key]["statuses"])
            if not any(code == -1 or 400 <= code <= 599 for code in codes):
                priority = (
                    1
                    if method != "GET" or origin.startswith(("ws://", "wss://"))
                    else 2
                )
        return priority, method, origin, path

    selected = [groups[key] for key in sorted(groups, key=order)[:limit]]
    for group in selected:
        group["statuses"] = dict(sorted(group["statuses"].items()))
    return {
        "requests": len(entries),
        "failed_requests": statuses.get("-1", 0),
        "methods": dict(sorted(methods.items())),
        "statuses": dict(sorted(statuses.items())),
        "total_endpoints": len(groups),
        "returned_endpoints": len(selected),
        "truncated": truncated,
        "endpoints": selected,
    }


def _limit(value: str) -> int:
    try:
        number = int(value)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(
            "limit must be an integer from 1 to 1000"
        ) from exc
    if not 1 <= number <= 1000:
        raise argparse.ArgumentTypeError("limit must be an integer from 1 to 1000")
    return number


class _SummaryParser(argparse.ArgumentParser):
    def error(self, message: str) -> NoReturn:
        # argparse interpolates raw arguments; report a fixed error instead.
        _error("invalid command arguments; see --help for accepted options")
        raise SystemExit(2)


def _error(message: str) -> None:
    print(json.dumps({"error": message}, ensure_ascii=True), file=sys.stderr)


def main(argv: list[str] | None = None) -> int:
    parser = _SummaryParser(description="Offline BrowserKit HAR metadata summary")
    parser.add_argument("har", help="path to a completed session.har")
    parser.add_argument(
        "--limit",
        type=_limit,
        default=25,
        help="maximum endpoint groups to return (default: 25)",
    )
    args = parser.parse_args(argv)
    try:
        summary = summarize_har(args.har, limit=args.limit)
    except FileNotFoundError:
        _error("HAR file not found")
        return 1
    except PermissionError:
        _error("HAR file is not readable")
        return 1
    except OSError:
        _error("cannot read HAR file")
        return 1
    except (TypeError, ValueError) as exc:
        _error(str(exc))
        return 1
    print(json.dumps(summary, ensure_ascii=True, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    sys.exit(main())
