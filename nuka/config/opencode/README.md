# OpenCode configuration template

`opencode.template.json` contains only the safe OpenCode settings that Nuka needs. It is **not** a full replacement for `%USERPROFILE%\.config\opencode\opencode.json`: that file may contain personal agents, plugins, MCP server headers and provider credentials that must not be copied to Git.

## What is inside and why

- `providers.deepseek.models.deepseek-flash` — declares the DeepSeek Flash model with the `none`, `low`, `high` and `max` reasoning variants. Nuka uses:
  - `deepseek/deepseek-flash#none` for cleanup, task formatting and Unicode symbol lookup (short deterministic edits without thinking latency);
  - `deepseek/deepseek-flash#low` for formatting and emoji choice;
  - `openai/gpt-6.2-sol#high` for translation, explanations, rephrasing, summaries, LinkedIn posts, answers, action items and anecdote selection.
- `websearch.provider: "random"` — lets OpenCode pick a configured web-search provider for `/api/websearch`, which Nuka calls (best-effort) for `отвечай` and `анекдот`.

## How to merge

1. Back up `%USERPROFILE%\.config\opencode\opencode.json`.
2. Copy `providers.deepseek` and `websearch` from this template into the corresponding places in your `opencode.json`, keeping your existing providers, `agents`, `plugins`, `permissions`, `mcp` and credentials.
3. Make sure the OpenAI provider/model `openai/gpt-6.2-sol` is available in your OpenCode setup (its credentials stay in OpenCode, not in this repository).
4. For `отвечай` and `анекдот`, configure at least one web-search provider and its API key in OpenCode. Search credentials are intentionally not stored here.
5. Keep OpenCode running; Nuka only talks to the already-running loopback service and never starts or restarts it.

If the OpenAI/Sol model is not available, cleanup and DeepSeek-only commands still work, but commands using `openai/gpt-6.2-sol#high` will fail closed with the standard command failure message.
