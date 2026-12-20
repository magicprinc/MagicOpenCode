# BrowserKit callbacks

`capture_api_and_ws(..., click=callback)` runs one asynchronous action after `DOMContentLoaded` and then records requests for `duration_sec`. The returned value is ignored; save results in an outer variable. Replace URLs, selectors and paths with task values. The download example creates the destination exclusively before clicking, so an existing path raises `FileExistsError` without a click and is never replaced; a failed download can leave the empty reserved file.

```python
import shutil
from pathlib import Path

download_path = Path("downloads/new-file")
upload_source = Path("fixture.txt")
popup_result = {}


async def download_attachment(page):
    download_path.parent.mkdir(parents=True, exist_ok=True)
    with download_path.open("xb") as target:
        async with page.expect_download() as pending:
            await page.click("#download-link")
        download = await pending.value
        source = await download.path()
        with Path(source).open("rb") as incoming:
            shutil.copyfileobj(incoming, target)


async def upload_attachment(page):
    await page.set_input_files("#attachment", str(upload_source))
    await page.click("#send-attachment")


async def read_popup(page):
    async with page.expect_popup() as pending:
        await page.click("#open-popup")
    popup = await pending.value
    await popup.wait_for_load_state("domcontentloaded")
    popup_result["title"] = await popup.title()
    await popup.close()
```

Pass a function directly as `click=`; for an upload with an expected API response also pass `expect_response="/api/upload"`. A callback can fill several fields and perform several steps. For a selector that opens a popup or downloads a file, use a callback.

`audit_layout(url, viewports=None, *, action=callback)` runs the callback once in every fresh viewport, waits 1.5 seconds, then measures layout and takes a screenshot. Console errors during the action are included. Do not use a consequential action (payment, deletion, submission): it repeats for each viewport. A callback exception aborts the audit without writing `audit.json` and re-raises the original exception. Cleanup is still attempted; if closing the context or browser also fails, the original exception remains primary and records the cleanup error type in `__notes__`.
