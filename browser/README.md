# BrowserKit

Инструменты браузерной автоматизации для агентов на Windows: захват HAR, API и WebSocket в реальном Chrome, аудит вёрстки, stealth-загрузка через Camoucat и безопасное копирование рабочего профиля Chrome.

## Состав репозитория

| Путь | Назначение |
|---|---|
| `src/python/browserkit.py` | CLI и Python API: `capture`, `audit`, `stealth`, `clone-profile` |
| `src/python/capture_tools.py` | Офлайн-сводка HAR без заголовков, cookies и тел |
| `skills/browserkit/SKILL.md` | Основная инструкция для агента |
| `skills/browser-surfaces/` | Исходники установленного skill маршрутизации, CDP-наблюдателя и его синтетических тестов (`tests/run.mjs`) |
| `docs/callbacks.md` | Формы, загрузки, скачивания, popup и действия в аудите |
| `docs/reverse_engineering_api.md` | Шаблон разбора разрешённого API |
| `docs/security/` | Закреплённые версии, provenance и заметки безопасности |
| `tests/` | Headless-тесты на локальных синтетических страницах; личные профили не используются |
| `scripts/install.ps1` | Установка Python-зависимостей, проверка окружения и установка skill |
| `scripts/run.ps1` | Запуск `browserkit.py` из любого каталога |
| `scripts/test.ps1` | Обёртка для запуска полного набора тестов |
| `scripts/run_tests.py` | Запуск тестов в изолированном временном каталоге с удержанием lock процессом тестов |
| `compiled/` | Каталог для будущих собранных JS-артефактов; сейчас их нет |
| `requirements.txt` | Закреплённые Python-зависимости |

## Восстановление окружения

Требования: Windows, PowerShell 7 (`pwsh`), системный Google Chrome, общий Python 3.14.11 `C:\Z\py\.venv`, `uv` и бинарная установка Camoucat в `C:\Z\browser\engines\camoucat-browser\camoucat.exe`.

```powershell
pwsh -NoProfile -File C:/opt/node/MagicOpenCode/browser/scripts/install.ps1
```

Скрипт ставит `requirements.txt` в общий venv через `uv`, проверяет совместимость пакетов и наличие Camoucat, затем копирует `skills/browser-surfaces` в `%USERPROFILE%\.agents\skills`. Проверка без изменений:

```powershell
pwsh -NoProfile -File C:/opt/node/MagicOpenCode/browser/scripts/install.ps1 -CheckOnly
```

Полезные параметры: `-Python` — другой интерпретатор, `-SkillsRoot` — другой каталог skills, `-SkipDependencies`, `-SkipSkills`.

## Запуск

```powershell
# Справка по CLI
pwsh -NoProfile -File C:/opt/node/MagicOpenCode/browser/scripts/run.ps1 --help

# Прямой запуск
& C:/Z/py/.venv/Scripts/python.exe -I -B C:/opt/node/MagicOpenCode/browser/src/python/browserkit.py --mode capture --url https://example.com

# Сводка сохранённого HAR
& C:/Z/py/.venv/Scripts/python.exe -I -B C:/opt/node/MagicOpenCode/browser/src/python/capture_tools.py C:/TMP/browserkit/artifacts/runs/<run>/session.har --limit 25
```

Режимы: `capture` (HAR, API/WS, Chrome), `audit` (скриншоты и вёрстка), `stealth` (Camoucat), `clone-profile` (только с явного разрешения владельца). По умолчанию браузеры работают без окон; `--headed` или `headed=True` только по явному запросу с предупреждением владельца.

## Каталоги и бинарные установки

- `C:\opt\node\MagicOpenCode\browser` — только исходники, документация, тесты, скрипты и будущие собранные артефакты.
- `C:\Z\browser` — только установленные бинарные движки, прежде всего `engines\camoucat-browser`.
- `BROWSERKIT_DATA_DIR` — каталог результатов и профилей; по умолчанию `C:\TMP\browserkit`. Здесь создаются `artifacts\runs\...`, `profiles\...`, HAR и журналы. Не храните их в репозитории.
- `BROWSERKIT_INSTALL_DIR` — каталог бинарных установок; по умолчанию `C:\Z\browser`.
- Системный Chrome и общий venv `C:\Z\py\.venv` остаются внешними установками машины.

Относительные `--har` и `--target` разрешаются от `BROWSERKIT_DATA_DIR`; относительный аргумент `capture_tools.py` — от текущего каталога. Существующие файлы не перезаписываются.

## Тесты и проверки

```powershell
pwsh -NoProfile -File C:/opt/node/MagicOpenCode/browser/scripts/test.ps1
```

Тесты используют настоящие headless Chrome и Camoucat на `127.0.0.1`, временные файлы и синтетические профили. Полный Python-набор включает вызов синтетического CDP-раннера `skills/browser-surfaces/tests/run.mjs`; его можно запустить отдельно командой `node tests/run.mjs` из каталога `skills/browser-surfaces`. Публичные сайты, личные профили и секреты не нужны.

`scripts/test.ps1` вызывает `scripts/run_tests.py`, который создаёт для запуска отдельный временный корень `browserkit-tests-*` и удерживает его lock-файл на протяжении всего процесса тестов. После завершения корень удаляется. Если предыдущий запуск был прерван и не смог выполнить очистку, следующий запуск удалит его временный корень; каталоги других активных запусков и посторонние временные файлы не затрагиваются. Переменные `TEMP`, `TMP` и `TMPDIR` внутри тестов указывают на этот изолированный корень.

Workflow `.github/workflows/browserkit.yml` запускает эти тесты на GitHub Actions при изменениях в `browser/`: ставит Python 3.14.11, Node.js 26.15.1, закреплённые зависимости и Camoucat, затем вызывает `scripts/test.ps1`. Workflow имеет только право чтения репозитория.

Статические проверки из корня репозитория:

```powershell
ruff check --no-cache src/python tests scripts/run_tests.py
ruff format --check --no-cache src/python tests scripts/run_tests.py
pyright --pythonpath C:/Z/py/.venv/Scripts/python.exe src/python/browserkit.py src/python/capture_tools.py
& C:/Z/py/.venv/Scripts/python.exe -I -B -m mypy --cache-dir=/dev/null --follow-untyped-imports src/python/browserkit.py src/python/capture_tools.py
```

## Документация и безопасность

- Инструкция агенту: [skills/browserkit/SKILL.md](skills/browserkit/SKILL.md)
- Маршрутизация браузерных инструментов: [skills/browser-surfaces/SKILL.md](skills/browser-surfaces/SKILL.md)
- Приватные данные, 403 и CAPTCHA: [docs/security/README.md](docs/security/README.md)
- Никогда не запускайте Chrome поверх `%LOCALAPPDATA%\Google\Chrome\User Data`; копии профиля создаются только с разрешения владельца.
- Никогда не повторяйте отправку запроса ради диагностики: используйте сохранённые `har` и `api_log` из JSON.
