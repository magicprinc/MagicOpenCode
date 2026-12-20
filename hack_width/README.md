# Hack Width — wider chat column in OpenCode Desktop 2.6.6

A small, reversible local workaround for **OpenCode Desktop 2.6.6 on Windows x64 (Rune native build)**. It widens the **Wide** timeline preset from **952 px to 1904 px**, so the chat column can use roughly twice as much horizontal space on a large monitor. The column still shrinks automatically when the window is narrower.

> This is a local binary edit, not an official OpenCode feature. It modifies `opencode-desktop.dll`, so the vendor signature becomes invalid and every app update overwrites the change. Keep the original backup and check the upstream issue before re-applying it after an update.

## Track the upstream fix

- Issue: **[Resizable session content width in Desktop/Web — anomalyco/opencode#53382](https://github.com/anomalyco/opencode/issues/53382)**
- This recipe and status updates: **[my comment in #53382](https://github.com/anomalyco/opencode/issues/53382#issuecomment-7883234004)**
- Previous recipe for the older single-table build: **[2.6.4 comment](https://github.com/anomalyco/opencode/issues/53382#issuecomment-7873322005)**

When maintainers add a native **Fill / custom width** option (or change the built-in Wide width), stop using this patch: restore the original DLL and use the supported setting. Watch the issue link above for that change.

## What this changes

The native layout stores the three timeline width presets as three little-endian `float32` values:

| Preset | Logical width | Bytes |
|---|---:|---|
| Focused | 440.0 | `00 00 DC 43` |
| Comfortable | 696.0 | `00 00 2E 44` |
| Wide | 952.0 | `00 00 6E 44` |
| **Wide after patch** | **1904.0** | **`00 00 EE 44`** |

In `opencode-desktop.dll` **2.6.6** this `[440.0, 696.0, 952.0]` table appears **six times**. All six copies belong to the same chat and read the same `timelineWidth` setting:

1. the compiled `SessionHost::content_width()` calculation,
2. the shell frame (`shell::view`),
3. the session page (`session_body`),
4. the timeline area (`timeline_area`),
5. the composer area under the chat (`composer_retained`),
6. the reply media width calculation (`reply_media_width`).

Four of them write the value into the same shared content-width slot; the others use it for the media width or return it as the column width. The compiler inlined the calculation into these functions and created one read-only table per function.

**All six copies must have the same value.** If you change only one table, different parts of the same chat can keep calculating the old width and the layout can look inconsistent.

## Requirements

- Windows 10/11 x64.
- OpenCode Desktop **2.6.6** x64 (Rune native build) — exact file size and hashes below.
- A hex editor, for example [HxD](https://mh-nexus.de/en/hxd/) (free).
- No administrator rights, npm packages, or agent needed.

## Simple recipe (Search → Replace All)

### 1. Exit OpenCode Desktop

Close OpenCode Desktop completely. Make sure no `opencode-desktop.exe` process is running in Task Manager. If the app keeps a background service, that is fine; only the desktop process must stop before editing the DLL.

### 2. Back up the original DLL

Copy this file to a safe backup location, for example `Documents\opencode-backup\`:

```text
%LOCALAPPDATA%\Programs\ai.opencode.desktop\opencode-desktop.dll
```

Do not use the copy inside the installation folder as your backup. Keep the original DLL so you can restore it at any time.

### 3. Open the DLL in a hex editor

Open `%LOCALAPPDATA%\Programs\ai.opencode.desktop\opencode-desktop.dll` in HxD (or another hex editor).

### 4. Replace all six Wide values

Use **Search → Replace** with **Hex values** enabled:

- **Find:**
  ```text
  00 00 DC 43 00 00 2E 44 00 00 6E 44
  ```
- **Replace with:**
  ```text
  00 00 DC 43 00 00 2E 44 00 00 EE 44
  ```

Use **Replace all**. HxD should report **6 replacements**. Only the last four bytes of each table change: `952.0` (`00 00 6E 44`) becomes `1904.0` (`00 00 EE 44`). Focused and Comfortable stay unchanged.

If the editor reports anything other than **6 replacements**, do **not** save. Close the file without saving and check your version/hash — you likely have a different build.

### 5. Check the file hash

For this exact 2.6.6 x64 build, the DLL is **179,404,680 bytes**:

- Original signed DLL SHA-256:
  ```text
  f03a099f7c0edc8242440ab5b764c938c85ce4c3fea2c651c099d6eb81fd13d9
  ```
- Patched DLL SHA-256 after all six replacements:
  ```text
  b315d4028c4d3af5ecaf8e80fd691c67e30ffb768971c39ded1cab844f676e26
  ```

In PowerShell you can check with:

```powershell
$dll = "$env:LOCALAPPDATA\Programs\ai.opencode.desktop\opencode-desktop.dll"
(Get-Item -LiteralPath $dll).Length
(Get-FileHash -LiteralPath $dll -Algorithm SHA256).Hash
```

If the original hash does not match before editing, or the patched hash does not match after all six replacements, you have a different OpenCode build. Restore the backup and do not use these offsets; wait for an updated recipe in the issue comment above.

### 6. Start OpenCode Desktop

Start OpenCode Desktop normally. Then check:

**Settings → Preferences → Timeline → Timeline width = Wide**

Also make sure **High-readability timeline** is **off**; when readability mode is on, prose is still capped at 560 pt even if the Wide column is wider.

The chat column can now use up to **1904 px** and still shrinks when the window is too narrow.

## Exact offsets for manual checks (2.6.6 x64 only)

These are file offsets for the exact build with the hashes above. The 12-byte Search → Replace All method is safer than editing offsets by hand after an update.

| Preset table start | Wide field offset (952.0 → 1904.0) | Referencing instruction RVA |
|---:|---:|---:|
| `0x965A648` | `0x965A650` | `0x1DF4D95` |
| `0x965AA50` | `0x965AA58` | `0x1EDC9AF` |
| `0x965ACC4` | `0x965ACCC` | `0x2109EF1` |
| `0x965ACD0` | `0x965ACD8` | `0x2120B09` |
| `0x965AE70` | `0x965AE78` | `0x223E2A4` |
| `0x965B02C` | `0x965B034` | `0x236454F` |

At each Wide field offset, the bytes should be `00 00 6E 44` before patching and `00 00 EE 44` after patching.

## Restore the original DLL

1. Exit OpenCode Desktop completely.
2. Copy your backup over `%LOCALAPPDATA%\Programs\ai.opencode.desktop\opencode-desktop.dll`.
3. Confirm the restored file has SHA-256 `f03a099f7c0edc8242440ab5b764c938c85ce4c3fea2c651c099d6eb81fd13d9` (for 2.6.6 x64).
4. Start OpenCode Desktop again.

## Notes and limitations

- **Signature:** the edited DLL no longer has a valid vendor signature. Windows or security software may show a warning. Do not share the modified DLL; share this recipe instead.
- **Updates:** every OpenCode Desktop update replaces the DLL and resets the width. After an update, check the build version, size and hash again; offsets, hashes and the number of tables can change between versions.
- **Only this build:** this recipe is for the Windows x64 Rune desktop build 2.6.6. macOS/Linux builds, the web UI and the CLI are different. The older 2.6.4 recipe changed only one table and its offsets do not apply here.
- **Source reference:** [`Width::content()` in OpenCode v2.6.6](https://github.com/anomalyco/opencode/blob/v2.6.6/packages/desktop/crates/opencode-ui/src/style.rs#L186-L211) computes the three preset widths from `1000.0 - 48.0` for Wide. A proper upstream change would expose Fill/custom width or increase Wide in source; prefer it when available.
- **Tested:** verified on OpenCode Desktop 2.6.6 x64 on Windows; the patched chat column visibly widened and the app started normally. This is a workaround, not a supported API.

## License

MIT — see the repository root [LICENSE](../LICENSE).
