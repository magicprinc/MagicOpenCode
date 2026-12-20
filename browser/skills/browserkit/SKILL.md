---
name: browserkit
description: Windows BrowserKit CLI and Python API for repeatable Chrome network capture, WebSocket inspection, layout audits and authorized Camoucat fetches. Use BrowserOS neo for live sessions and human interaction.
---

# BrowserKit — браузерный стек для агентов

Исходники: `C:\opt\node\MagicOpenCode\browser`, запуск: `src\python\browserkit.py`. Python: `C:\Z\py\.venv\Scripts\python.exe` (общий venv; `patchright`, `camoucat[geoip]`, `playwright`, `selectolax` установлены). Движки: системный Google Chrome (Patchright) и `C:\Z\browser\engines\camoucat-browser\camoucat.exe` (Camoucat, patched Firefox). Результаты запусков и копии профилей хранятся вне репозитория — в `BROWSERKIT_DATA_DIR` (по умолчанию `C:\TMP\browserkit`).

## Выбор инструмента

[Browser-surfaces](../browser-surfaces/SKILL.md): живые и авторизованные сессии, вход и CAPTCHA — BrowserOS neo; публичные страницы без взаимодействия — поиск/чтение; повторяемые проверки, сеть, вёрстка и локальные страницы — BrowserKit.

- `capture` — HAR, XHR/Fetch/GraphQL, WebSocket и CDP в реальном Chrome.
- `audit` — скриншоты, консольные ошибки, выход за viewport и нулевые блоки с текстом.
- `stealth` — Camoucat для разрешённых страниц; cookies остаются в Python, CLI сохраняет HTML.
- `clone-profile` — только с явного разрешения владельца: новый каталог внутри `profiles`, без кэша, блокировок и вкладок. Копия может не сохранить авторизацию.

## Основной маршрут

`capture` (включая `--profile`), `audit` и `stealth` работают без окон. Для показа окна только по явному запросу добавь `--headed` (Python: `headed=True`) и предупреди владельца до запуска. Не открывай окно автоматически при ошибке.

`& C:/Z/py/.venv/Scripts/python.exe -I -B C:/opt/node/MagicOpenCode/browser/src/python/browserkit.py --mode capture --url https://example.com`

В JSON читай `har`, `access_denied` и `expectation` (при `--expect-response`) из stdout, а при ошибке выполнения — из stderr; сохраняй записанный HAR и не повторяй отправку. Блок ниже необязателен: только HAR и офлайн-сводка; для автоматизации запускай его отдельным скриптом PowerShell 7, чтобы `exit` возвращал код.

```powershell
$py = 'C:/Z/py/.venv/Scripts/python.exe'
$bk = 'C:/opt/node/MagicOpenCode/browser/src/python/browserkit.py'
$url = 'https://example.com'
$stderr = [System.IO.Path]::GetTempFileName()
try {
    $capture = & $py -I -B $bk --mode capture --url $url --duration 15 2>$stderr | ConvertFrom-Json
    $code = $LASTEXITCODE
    if (-not $capture) {
        $capture = Get-Content -Raw -LiteralPath $stderr | ConvertFrom-Json
    }
}
finally {
    Remove-Item -LiteralPath $stderr
}
if ($capture.error) {
    [Console]::Error.WriteLine("$($capture.error) $($capture.har)")
}
if ($capture.har) {
    & $py -I -B C:/opt/node/MagicOpenCode/browser/src/python/capture_tools.py $capture.har --limit 25
    if ($code -eq 0) {
        $code = $LASTEXITCODE
    }
}
exit $code
```

Для отдельных команд определи `$py` и `$bk` как выше и выбери одну:

```powershell
& $py -I -B $bk --mode capture --url https://example.com --duration 10 --click '#load-more' --expect-response /api/items --expect-status 200
& $py -I -B $bk --mode audit --url https://example.com
& $py -I -B $bk --mode stealth --url https://example.com
& $py -I -B $bk --mode stealth --url https://example.com --proxy http://host:8080 --wait 8
```

## Поведение и ограничения

- Коды CLI: `0` — успех; `1` — отказ или неподтверждённый ответ (JSON в stdout), ошибка выполнения (JSON в stderr); `2` — неверные аргументы до запуска браузера (JSON в stderr).
- `capture` пишет `<BROWSERKIT_DATA_DIR>/artifacts/runs/<run>/session.har` и `session.api.json` либо файлы по `--har`; каталог данных по умолчанию — `C:\TMP\browserkit`, переменная `BROWSERKIT_DATA_DIR` его переопределяет. Относительные `--har`/`--target` разрешаются от каталога данных, аргумент `capture_tools.py` — от текущего каталога. Существующие выходные файлы не перезаписываются. HAR охватывает контекст, включая другие вкладки; журнал API/WS — одну страницу.
- После ошибки используй фактические пути из JSON, даже при коде `1`: `har` — сохранённый HAR этого запуска (при поздней коллизии он может быть в соседнем каталоге `capture-recovered-*`), `api_log` — подтверждённый журнал этого запуска (на успехе полный, при запасной записи с `incomplete: true`). Если `api_log` отсутствует, CLI не подтвердил журнал этого запуска: файл рядом с `har` или по исходному `--har` может принадлежать другому процессу — не приписывай его этому запуску без независимой проверки. Если `har` отсутствует, CLI не сообщил о сохранённом HAR этого запуска. Не повторяй отправку ради артефактов.
- `incomplete_bodies` — число запросов с неполными байтами. `postData` содержит текст, `postDataBase64` — доступные байты, `body_incomplete: true` и `postDataEntries` отмечают пропуск (например, multipart-файла). `bodySize: 0` в HAR не доказывает пустое тело.
- `--duration` задаёт время записи после `DOMContentLoaded` без действия или после действия (по умолчанию 10 с). У навигации отдельный таймаут; на ожидание селектора и клик отводится не менее 10 с даже при `--duration 0`.
- `--click` нажимает один раз после `DOMContentLoaded`. `--expect-response` проверяет XHR/Fetch/POST с тем же origin, точным путём без query/fragment и статусом. Граница — доверенный клик или момент вызова callback. Фоновый опрос тоже может совпасть: для подтверждения причины сверяй полезную нагрузку или интерфейс. Service Worker, popup и другие страницы не гарантируются. Формы, загрузка, скачивание и popup — [callbacks](../../docs/callbacks.md).
- **HTTP 403:** отказ основного документа во время наблюдения или явно ожидаемого API после действия → `access_denied: true`, CLI `1`. Последующий 200 не отменяет отказ. Клик привязан к исходному документу. При пропуске действия `completed: false`, журнал `incomplete: true`. Сохрани доступный HAR/журнал, HTML или отчёт; не повторяй запрос. Отказ постороннего ресурса сам по себе не блокирует страницу. Запросы самой страницы и код уже начатого callback инструмент не прерывает.
- **CAPTCHA:** только владелец. Автораспознавания нет. Остановись и дождись решения владельца. В BrowserOS neo — `request_human_help(kind="captcha")`, затем `await_human_help` до `resolved`, `cancelled` или `timed_out`. Не используй решатели и не передавай данные сессии.
- `audit` пишет `<BROWSERKIT_DATA_DIR>/artifacts/runs/<run>/audit-<W>x<H>.png` и `audit.json`. По умолчанию `1920x1080` и `390x844` (узкое окно, не эмуляция устройства). `overflow_count`/`zero_size_count` — полные счётчики, `samples` — первые 25; ошибки консоли — первые 50 с `console_errors_total`. `initial_url`/`initial_status` — после начальных редиректов, `final_url`/`status` — при измерении; без подходящего ответа статус `null`. `action` выполняется в каждом viewport и должен быть безопасным; после 403 основной страницы следующие viewport не запускаются. При исключении `audit.json` не пишется, исходная ошибка сохраняется.
- `stealth` пишет `<BROWSERKIT_DATA_DIR>/artifacts/runs/<run>/stealth-<host>.html`; CLI выводит `status`, `html_path`, `html_len`, `access_denied` и `warning_count` при предупреждениях, опуская cookies, URL, title, селекторы, текст и консоль. HTML и Python-результат храни локально.
- `--proxy` только для `stealth`: `host:port` (HTTP) или `http://`, `https://`, `socks4://`, `socks5://` с допустимым хостом и портом; IPv6 в скобках. Путь, query и fragment запрещены; синтаксис не проверяет доступность. Не передавай логин и пароль в аргументах CLI; для авторизованного прокси используй Python API `stealth_fetch(url, proxy_server=...)`, храня секрет локально. Даже с локальной GeoIP Camoucat может обращаться к внешним сервисам для определения выходного IP — учитывай разрешение на такие запросы.
- `capture_tools.py` — офлайн-сводка HAR по необходимости (`summarize_har(path, limit=25)`; CLI: `python capture_tools.py <har> --limit 25`): методы, статусы, группы `method/origin/path`, `ws`/`wss`, `failed_requests` для `-1`; Blob-запросы — origin `blob:`, path `[local]` по методам, без URL/UUID. При обрезке сначала возвращаются группы с ошибками (`-1`, 4xx/5xx), затем не-GET/WS, затем остальные; внутри группы порядок стабилен. Query, userinfo, заголовки, cookies и тела опускаются; известные session-параметры в пути (`jsessionid`, `token`, `sid` и др.) скрываются. Пути и метаданные всё равно могут быть чувствительными; сырой журнал не печатай целиком, извлекай только необходимые локальные поля. Ошибки CLI — фиксированный JSON в stderr.
- `clone-profile --source Default --target profiles/chrome_work` создаёт копию; для `capture --profile` передай те же `--source`/`--target`. Появившиеся вкладки в рабочей копии блокируют запуск — используй новый `--target` или BrowserOS neo.
- Версии — [requirements.txt](../../requirements.txt) и [security notes](../../docs/security/README.md). GeoIP `camoucore` загружен в пользовательский кэш. `selectolax` 1.x: `from selectolax.lexbor import LexborHTMLParser`.

## Python API

```python
import asyncio
import sys

sys.path.insert(0, r"C:\opt\node\MagicOpenCode\browser\src\python")
import browserkit as bk

url = "https://example.com"


async def main():
    result = await bk.capture_api_and_ws(url, duration_sec=10)
    outcome = "access_denied" if result["access_denied"] else "ok"
    print("outcome:", outcome, "har:", result["har"])
    return result


result = asyncio.run(main())
if result["access_denied"]:
    raise SystemExit(1)
```

- `capture_api_and_ws(url, duration_sec=10, har_path=None, use_profile=False, *, click=None, expect_response=None, expect_status=200, profile_name="Default", profile_target="profiles/chrome_work", headed=False)`: `click` — CSS-селектор или async callback. Сначала проверь `result["access_denied"]`. При несовпадении без отказа используй `CaptureExpectationError.result`. При ошибке действия проверь `__notes__` исходного исключения: там могут быть фактические пути сохранённых файлов. Если неполный журнал удалось записать рядом с `session.har`, при ошибке селектора он называется `session.partial.api.json`, при ошибке callback — `session.api.json`; в обоих случаях `incomplete: true`.
- `audit_layout(url, viewports=None, *, action=None, headed=False)`, `stealth_fetch(url, proxy_server=None, wait_sec=5, *, headed=False)` возвращают данные и `access_denied` даже при целевом 403. `clone_chrome_profile(profile_name="Default", target_dir="profiles/chrome_work")` — отдельный запуск только с явного разрешения.
- Действия, вложения, popup и аудит после взаимодействия — [docs/callbacks.md](../../docs/callbacks.md). Реверс-инжиниринг разрешённых API — [docs/reverse_engineering_api.md](../../docs/reverse_engineering_api.md).

## Правила

Никогда не запускай Chrome поверх `%LOCALAPPDATA%\Google\Chrome\User Data`; личный профиль не трогай. Предупреждай владельца о видимых окнах до запуска. Временные файлы после работы удаляй; результаты — в `artifacts/`, профили — в `profiles/`. CAPTCHA не решай самостоятельно, третьи решатели не подключай, cookies и токены не передавай.
