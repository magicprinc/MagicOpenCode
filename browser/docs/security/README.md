# Security and provenance notes

The JSON/text files in this folder are historical checks collected before the final install. `patchright.windows.txt` and `camoucat.windows.txt` are hash-locked wheel audit inputs, not a snapshot of every version currently installed; in particular the patchright input lists `pyee==14.0.0`, while the live shared venv has `pyee 13.0.1` (compatible with the installed packages).

## Current checked state (2026-12-19, shared `C:\Z\py\.venv`)

- `patchright 1.64.4`, `playwright 1.62.0`, `camoucat 0.5.12`, `camoucore 0.8.3`, `fpgen 1.3.0`, `maxminddb 3.3.0`, `selectolax 1.0.2`, `pyee 13.0.1`.
- `uv pip check --python C:/Z/py/.venv/Scripts/python.exe`: 474 packages, all compatible.
- `C:\Z\browser\engines\camoucat-browser\camoucat.exe` SHA-256: `56c5d5dd35128f51efe012a77f01a36f605c78c2e8401d6faefae655b9db9660`. It matches `camoucat-analysis.json` and `signatures.json`.
- `signatures.json` marks `camoucat.exe` as `NotSigned`; `camoucat-analysis.json` reports one detection entry (APEX blacklist). The owner accepted this historical result on 2026-12-19. The matching hash identifies the executable only. No fresh scan or distribution-wide verification was performed.
- The Camoucat browser is the project-pinned `v159.0-beta.48` build chosen by `camoucat 0.5.12`.

## Reproducing the checked setup

Compare the installed versions against [BrowserKit requirements](../../requirements.txt) in the shared Python 3.14.11 environment. These are the tested inputs for the tools, tests and examples. Transitive packages can still vary. Keep Playwright below 1.63 for Camoucore 0.8.3. Check the two separate browser builds (system Chrome 159.0.8154.113, Camoucat 159.0-beta.48) and local GeoIP database. Run `uv pip check --offline --python C:/Z/py/.venv/Scripts/python.exe` and `C:/Z/py/.venv/Scripts/python.exe -I -B -m unittest discover -s tests` from the repository root (or use `scripts\test.ps1`) after approved changes. The Camoucat binary stays installed in `C:\Z\browser\engines\camoucat-browser`; runtime data defaults to `C:\TMP\browserkit` and is configurable with `BROWSERKIT_DATA_DIR`. Tests and normal runs are headless. Only use `--headed` or `headed=True` when explicitly requested; announce the visible window first.

## Private data and browser boundaries

Keep copied profiles, HAR, API logs, screenshots, saved HTML and Python results local. HAR can include other tabs. The CLI prints selected metadata and paths, which can disclose hostnames and local directories. Keep sensitive values out of command lines and filenames. `stealth_fetch` returns cookies to Python; CLI saves HTML and omits cookies, URLs and titles. `capture_tools.py` summarizes metadata, including WebSocket handshakes and failed requests. Endpoint paths may still be sensitive.

Check `incomplete` for interrupted or skipped actions, and `incomplete_bodies` for unavailable request bytes. A failed selector leaves a private `.partial.api.json` beside the HAR. Chrome may omit file uploads even on HTTP 200. Treat base64 as private content.

An observed main-document 403 remains a denial even if loading times out or a later document returns 200. A 403 from the explicitly expected same-origin API counts during the recorded action. If `boundary_captured` is false, the request timing could not be verified. Inspect the saved evidence locally; do not repeat the action. On denial BrowserKit sets `access_denied`, stops further actions and viewports, keeps available evidence, and exits 1 with JSON on stdout. Page scripts and callbacks already in progress can still send requests.

Proxy mode can contact external services to determine the exit IP even with a local GeoIP database. Use it only where that lookup is permitted.

Use BrowserOS neo for existing authorized sessions and manual authentication. CAPTCHA is delegated exclusively to the owner: stop automated actions and request owner handoff through BrowserOS neo (`request_human_help` kind `captcha` / `await_human_help`) or report the blocker in CLI and wait. No automatic or third-party solver is used and session data is not transferred. HTTP 403 remains a separate access denial.
