# Installation and restore scripts

Small Node.js utilities for repeating the Nuka setup from this Git repository without hand-copying files. They contain no credentials and never read or write provider secrets.

## `deploy-hex.mjs`

Copies the Hex launcher (`app/hex/hex.config.js`) and the whole helper tree (`app/nuka/`) into a Hex personal-config directory, rewrites the machine-specific `NODE` and `HELPER` constants, backs up an existing launcher and verifies SHA-256 hashes of every copied module. Stale files in the target `nuka/` folder are removed so old flat layouts do not linger.

```powershell
# Preview the target paths and file count
node scripts/deploy-hex.mjs --dry-run

# Deploy to %USERPROFILE%\.config\hex
node scripts/deploy-hex.mjs

# Custom location or Node executable
node scripts/deploy-hex.mjs --config-dir D:\hex-config --node "C:\Program Files\nodejs\node.exe"
```

Use this for a portable copy. On a machine where the repository stays in place you can also skip copying helpers and simply point `HELPER` in `%USERPROFILE%\.config\hex\hex.config.js` at `app\nuka\bridge.mjs` in the clone (which is what the checked-in launcher template does).

## `restore-hex-settings.mjs`

Validates [config/hex/settings.template.json](../config/hex/settings.template.json), backs up `%APPDATA%\hex\settings.json`, applies the safe subset through `hex settings apply - --json` and reads the result back to confirm that all 121 replacements and the `nuka-voice` transformation are active. Other Hex settings, tokens and the selected local ASR model stay untouched.

```powershell
# Validate the template without touching Hex
node scripts/restore-hex-settings.mjs --dry-run

# Back up settings, apply, verify
node scripts/restore-hex-settings.mjs

# Custom template / settings file / Hex executable
node scripts/restore-hex-settings.mjs --template path\to\settings.json --settings-file path\to\settings.json --hex-bin path\to\hex.com
```

## Typical fresh-machine order

1. Install Hex, OpenCode, Node.js, PowerShell 7 and the global pnpm packages listed in [../README.md](../README.md).
2. Clone this repository.
3. Deploy the helper: `node scripts/deploy-hex.mjs`.
4. Restore Hex settings: `node scripts/restore-hex-settings.mjs`.
5. Merge [config/opencode/opencode.template.json](../config/opencode/opencode.template.json) into `opencode.json` and configure provider/search credentials in OpenCode.
6. Select the local GigaAM model in Hex and run `hex commands check` (expected: `1 transformation`).
