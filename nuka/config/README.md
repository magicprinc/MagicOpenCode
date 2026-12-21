# Nuka configuration templates

This folder keeps the sanitized **OpenCode configuration** needed by Nuka. It contains no passwords, OAuth tokens, API keys, local Hex API tokens or personal task data.

Hex-side configuration — the QuickJS launcher, Hex settings template and deployment/restore scripts — lives in [`../../hex/`](../../hex/README.md).

## Folder layout

```text
config/
  opencode/
    opencode.template.json   DeepSeek reasoning variants (none/low/high/max) and
                             websearch provider selection for OpenCode
    README.md                How to merge it into opencode.json without losing
                             personal providers, agents, plugins or secrets
```

## Applying the template

1. Deploy the Hex launcher and helper modules from the repository root:
   `node hex/scripts/deploy-hex.mjs` (or point `HELPER` in `~/.config/hex/hex.config.js` directly at `nuka/app/nuka/bridge.mjs` in this repository).
2. Restore the Hex settings (creates a backup and verifies readback):
   `node hex/scripts/restore-hex-settings.mjs`
3. Merge `config/opencode/opencode.template.json` into `%USERPROFILE%\.config\opencode\opencode.json` by hand; never replace the whole file because it may contain personal agents, plugins, MCP servers and credentials.
4. Select the local ASR model in Hex (`GigaAM-Dev Q8_0`), then run `hex commands check`.

See [`../../hex/README.md`](../../hex/README.md) for the Hex setup, and [`opencode/README.md`](opencode/README.md) for the OpenCode merge details.

## Deliberately not stored here

- Provider API keys, OAuth sessions, MCP `Authorization` headers and other credentials.
- Hex `local-api.json` (generated at runtime by Hex; it contains a per-install token).
- `transcription.model` (the local model ID is machine-specific; choose the installed model in Hex).
- Personal `INBOX.md` tasks and any real dictation transcripts.
