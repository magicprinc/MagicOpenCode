# Шаблон: разбор API собственного или разрешённого веб-приложения

Задача: исследовать сетевой обмен своего или разрешённого веб-приложения; если нужен клиент — сгенерировать его для API.

Входные данные:
- Целевой URL: `[ВСТАВЬТЕ_URL]`
- Целевое действие / данные: `[ОПИШИТЕ_ЧТО_НУЖНО_НАЙТИ_ИЛИ_ВЫКАЧАТЬ]`
- Нужна копия профиля Chrome: `[ДА / НЕТ]`

## Алгоритм

Работай только в пределах согласованной задачи; общие правила — [SKILL.md](../skills/browserkit/SKILL.md). При CAPTCHA остановись и дождись решения владельца (в BrowserOS neo — `request_human_help` с `kind="captcha"` и `await_human_help`); решатели и передача данных сессии запрещены. При 403 основного документа или целевого API остановись, сохрани доказательства и не повторяй запрос; отдельный 403 постороннего ресурса не отменяет страницу.

1. **Сбор трафика**
   - Для обычного захвата:
     ```powershell
     $py = 'C:/Z/py/.venv/Scripts/python.exe'; $bk = 'C:/opt/node/MagicOpenCode/browser/src/python/browserkit.py'
     & $py -I -B $bk --mode capture --url "[URL]" --duration 20
     ```
   - Чтобы проверить ожидаемый ответ API после нажатия кнопки:
     ```powershell
     & $py -I -B $bk --mode capture --url "[URL]" --duration 20 --click "#selector" --expect-response /api/path --expect-status 200
     ```
     Учитываются XHR/Fetch/POST того же origin с точным путём и статусом; фоновый опрос тоже может совпасть, поэтому сверь `matched_sequence`, параметры и UI. Для разрешённой тестовой формы сохрани пример в новый файл со своими селекторами, путём API и URL первым аргументом:
     ```python
     import asyncio
     import sys

     sys.path.insert(0, r"C:\opt\node\MagicOpenCode\browser\src\python")
     import browserkit as bk


     async def fill_and_submit(page):
         await page.fill("#name", "Ada")
         await page.click("#submit")


     try:
         result = asyncio.run(bk.capture_api_and_ws(
             sys.argv[1], duration_sec=10, click=fill_and_submit, expect_response="/api/form",
         ))
     except bk.CaptureExpectationError as error:
         print(error.result["har"])
         raise SystemExit("Expected API response missing") from None
     except Exception as error:
         for note in getattr(error, "__notes__", ()):
             if note.startswith("HAR saved to "):
                 print(note.removeprefix("HAR saved to "))
         raise SystemExit("Capture failed; check local evidence before retrying") from None
     print(result["har"])
     if result["access_denied"]:
         raise SystemExit("HTTP 403: access denied")
     ```
     При несовпадении ответа HAR и журнал — в `error.result`, при ошибке действия пути — в `__notes__` (`session.api.json` для callback, `session.partial.api.json` для селектора). Форму не отправляй повторно. Callback, загрузка и popup — [docs/callbacks.md](callbacks.md).
   - Копия профиля — только с явного разрешения владельца: `& $py -I -B $bk --mode clone-profile --source Default --target profiles/chrome_work`, затем `--profile` в `capture` (для нестандартной копии — те же `--source`/`--target`). Новый подкаталог `profiles` внутри `BROWSERKIT_DATA_DIR`, без личного Chrome и кэша; сохранённые вкладки блокируют запуск, для открытой сессии — BrowserOS neo. Детали — [SKILL.md](../skills/browserkit/SKILL.md).
   - HAR охватывает весь контекст, API и WebSocket — страницу; не публикуй сырые файлы и журналы целиком (персональные данные и секреты).

2. **Анализ HAR и WebSocket-логов**
   - Начни с `capture_tools.py` по абсолютному пути `har` из результата (формат и ограничения — [SKILL.md](../skills/browserkit/SKILL.md)). При коде возврата `1` с `har` в JSON используй существующий файл, а не повторяй клик или отправку формы. Пути в сводке могут быть конфиденциальными.
   - `session.api.json` открывай только для деталей нужного запроса: локальный скрипт выводит минимум полей (метод, статус, `phase`, `expectation.matched`). Заголовки, query, cookies, тексты и base64-тела не выводи без необходимости и не копируй в итоговый клиент.
   - Проверь `incomplete_bodies` и `body_incomplete`: Chrome может не включить файл multipart в `postData`, а `bodySize: 0` не доказывает пустое тело ([SKILL.md](../skills/browserkit/SKILL.md)).
   - Для каждого эндпоинта определи метод, URL, параметры, JSON-тело, схему ответа и пагинацию. Схему авторизации опиши по документации приложения; cookies и токены из HAR в скрипты не копируй.

3. **Результат и проверка**
   - Если по задаче нужен автономный клиент, создай его на `httpx` (без браузера) в новом файле `C:\opt\node\MagicOpenCode\browser\scripts\api_client_<задача>.py`, не перезаписывая существующие файлы: параметры запросов, пагинация, при необходимости Pydantic-модели ответа. Для одного разбора или доказательств клиент не нужен.
   - Учётные данные для проверки бери из собственной конфигурации приложения или окружения, не из перехваченного трафика. Запусти на разрешённом тестовом запросе и проверь код ответа и структуру данных; не повторяй изменяющие запросы при ошибке.
