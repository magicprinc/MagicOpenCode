# Hack Width — wider chat column in OpenCode Desktop 2.6.7

A small, reversible local workaround for **OpenCode Desktop 2.6.7 on Windows x64 (Rune native build)**. It widens the **Wide** timeline preset from **952 px to 2400 px** (the previous 2.6.6 recipe used 1904 px), so the chat column can use nearly the full available width on a large monitor. The column still shrinks automatically when the window is narrower (`2560×1440` test: 2400 clamped to 2256 with no overflow).

> This is a local binary edit, not an official OpenCode feature. It modifies `opencode-desktop.dll`, so the vendor signature becomes invalid and every app update overwrites the change. Keep the original backup and check the upstream issue before re-applying it after an update.

## Track the upstream fix

- Issue: **[Resizable session content width in Desktop/Web — anomalyco/opencode#53382](https://github.com/anomalyco/opencode/issues/53382)**
- Recipe/status comments:
  - **[2.6.4](https://github.com/anomalyco/opencode/issues/53382#issuecomment-7873322005)**
  - **[2.6.6](https://github.com/anomalyco/opencode/issues/53382#issuecomment-7883234004)**
  - **[2.6.7](https://github.com/anomalyco/opencode/issues/53382#issuecomment-7951819982)**

When maintainers add a native **Fill / custom width** option (or change the built-in Wide width), stop using this patch: restore the original DLL and use the supported setting. Watch the issue link above for that change.

## What this changes

The native layout stores the three timeline width presets as three little-endian `float32` values:

| Preset | Logical width | Bytes |
|---|---:|---|
| Focused | 440.0 | `00 00 DC 43` |
| Comfortable | 696.0 | `00 00 2E 44` |
| Wide | 952.0 | `00 00 6E 44` |
| **Wide after patch** | **2400.0** | **`00 00 16 45`** |

In **2.6.7**, the table occurs **once** (in 2.6.6 it appeared six times because the compiler inlined the calculation at six call sites). Reverse-engineering the exact 2.6.7 build shows one function, `Width::content()`, at VA `0x18188D5D1`:

```asm
lea rcx, [rip + 0x72a7066]   ; table at VA 0x188B34650
movss xmm0, dword ptr [rcx + rax*4]
```

The table file offset is `0x8B33850`; the Wide field is at `0x8B33858`. Patching that single `float32` applies to the shell, timeline, composer, and media width paths through the shared function.

## Requirements

- Windows 10/11 x64.
- OpenCode Desktop **2.6.7** x64 (Rune native build) — exact file size and hashes below.
- A hex editor, for example HxD (free).

## Simple recipe (Search → Replace All)

### 1. Exit OpenCode Desktop

Close OpenCode Desktop completely. Make sure no `opencode-desktop.exe` process is running (the DLL is locked while the app is open).

### 2. Back up the original DLL

Copy this file to a safe backup location, for example `Documents\opencode-backup\`:

```text
%LOCALAPPDATA%\Programs\ai.opencode.desktop\opencode-desktop.dll
```

Do not use the copy inside the installation folder as your backup. Keep the original DLL so you can restore it at any time.

### 3. Open the DLL in a hex editor

Open `%LOCALAPPDATA%\Programs\ai.opencode.desktop\opencode-desktop.dll` in HxD (or another hex editor).

### 4. Replace the single Wide value

Use **Search → Replace** with **Hex values** enabled:

- **Find:**
  ```text
  00 00 DC 43 00 00 2E 44 00 00 6E 44
  ```
- **Replace with (2400 px):**
  ```text
  00 00 DC 43 00 00 2E 44 00 00 16 45
  ```

Use **Replace all**. HxD should report **1 replacement** — exactly one match in 2.6.7. Only the last four bytes change: `952.0` (`00 00 6E 44`) becomes `2400.0` (`00 00 16 45`). If you prefer the older ~2× width, use `00 00 DC 43 00 00 2E 44 00 00 EE 44` (`1904.0`) instead.

If the editor reports anything other than **1 replacement**, do **not** save. Close the file without saving and check your version/hash.

### 5. Check the file hash

For this exact 2.6.7 x64 build, the DLL is **167,098,248 bytes**:

- Original signed DLL SHA-256:
  ```text
  416c744c9722356dee1b3168d9825300a37ed3525d3ed06838493d57af6a4c1d
  ```
- Patched DLL SHA-256 with **2400.0**:
  ```text
  953582379e1c690656c628ca050338f5fef47fbf692eb67e753ddc05fe6768ab
  ```

If the original hash does not match before editing, or the patched hash does not match after the single replacement, you have a different OpenCode build. Restore the backup and do not use these offsets; wait for an updated recipe.

### 6. Start OpenCode Desktop

Start OpenCode Desktop normally. Then check:

**Settings → Preferences → Timeline → Timeline width = Wide**

Also make sure **High-readability timeline** is **off**; when readability mode is on, prose is still capped at 560 pt even if the Wide column is wider.

## Exact offsets for manual checks (2.6.7 x64 only)

| Item | File offset | Notes |
|---|---:|---|
| Preset table `[440.0, 696.0, 952.0]` | `0x8B33850` | one occurrence |
| Wide field `952.0 → 2400.0` | `0x8B33858` | `00 00 6E 44` → `00 00 16 45` |

At `0x8B33858`, the bytes should be `00 00 6E 44` before patching and `00 00 16 45` after patching.

## Restore the original DLL

1. Exit OpenCode Desktop completely.
2. Copy your backup over `%LOCALAPPDATA%\Programs\ai.opencode.desktop\opencode-desktop.dll`.
3. Confirm the restored file has SHA-256 `416c744c9722356dee1b3168d9825300a37ed3525d3ed06838493d57af6a4c1d` (for 2.6.7 x64).
4. Start OpenCode Desktop again.

## Notes and limitations

- **Signature:** the edited DLL no longer has a valid vendor signature. Windows or security software may show a warning. Do not share the modified DLL; share this recipe instead.
- **Updates:** every OpenCode Desktop update replaces the DLL and resets the width. After an update, check the build version, size and hash again; offsets, hashes and the number of tables can change between versions (2.6.4: one table, 2.6.6: six, 2.6.7: one shared table).
- **Only this build:** this recipe is for the Windows x64 Rune desktop build 2.6.7. macOS/Linux builds, the web UI and the CLI are different.
- **Source reference:** [`Width::content()` in OpenCode v2.6.7](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/desktop/crates/opencode-ui/src/style.rs#L186-L211) computes Wide as `1000.0 - 48.0`. A proper upstream change would expose Fill/custom width or increase Wide in source; prefer it when available.
- **Tested:** verified on OpenCode Desktop 2.6.7 x64 on Windows; the patched chat column visibly widened and the app ran normally (width clamped to available panel space).

## License

MIT — see the repository root [LICENSE](../LICENSE).
