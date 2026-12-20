# Configuration templates

This folder keeps the **sanitized configuration** that is not part of an installer and not code, but is required to reproduce Nuka from Git on a fresh machine. It contains no passwords, OAuth tokens, API keys, local Hex API tokens or personal task data.

## Folder layout

```text
config/
  hex/
    settings.template.json   Safe subset of Hex settings: 116 global replacements,
                             nuka-voice transformation, hotkeys and style flags
    README.md                What every setting does and how to restore it
  opencode/
    opencode.template.json   DeepSeek reasoning variants (none/low/high/max) and
                             websearch provider selection for OpenCode
    README.md                How to merge it into opencode.json without losing
                             personal providers, agents, plugins or secrets
```

## Applying the templates

1. Deploy the launcher and helper modules to Hex first:
   `node scripts/deploy-hex.mjs` (or point `HELPER` in `~/.config/hex/hex.config.js` directly at this repository).
2. Restore the Hex settings (creates a backup and verifies readback):
   `node scripts/restore-hex-settings.mjs`
3. Merge `config/opencode/opencode.template.json` into `%USERPROFILE%\.config\opencode\opencode.json` by hand; never replace the whole file because it may contain personal agents, plugins, MCP servers and credentials.
4. Select the local ASR model in Hex (`GigaAM-Dev Q8_0`), then run `hex commands check`.

## Deliberately not stored here

- Provider API keys, OAuth sessions, MCP `Authorization` headers and other credentials.
- Hex `local-api.json` (generated at runtime by Hex; it contains a per-install token).
- `transcription.model` (the local model ID is machine-specific; choose the installed model in Hex).
- Personal `INBOX.md` tasks and any real dictation transcripts.

See [scripts/README.md](../scripts/README.md) for the deployment and restore scripts.
