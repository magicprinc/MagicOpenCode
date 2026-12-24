# OpenCode configuration template

`opencode.template.json` contains only the safe OpenCode settings that Nuka needs. It is **not** a full replacement for `%USERPROFILE%\.config\opencode\opencode.json`: that file may contain personal agents, plugins, MCP server headers and provider credentials that must not be copied to Git.

## What is inside and why

- `providers.deepseek.models.deepseek-flash` — declares the DeepSeek Flash model with the `none`, `low`, `high` and `max` reasoning variants. Nuka reads model references from `app/nuka/models.json` (inside the deployed helper tree):
  - `none`: primary `deepseek/deepseek-flash#none`, fallback `openapi-gpt/gpt-6-luna#none` — cleanup, task formatting and Unicode symbol lookup (short deterministic edits without thinking latency);
  - `fast`: primary `deepseek/deepseek-flash#low`, fallback `openapi-gpt/gpt-6-luna#medium` — formatting, single emoji and emoji story;
  - `strong`: primary `openai/gpt-6.2-sol#high`, fallback `openapi-gpt/gpt-6.2-sol#high` — translation, explanations, rephrasing, summaries, LinkedIn posts, answers, action items and anecdote selection.
- `websearch.provider: "random"` — lets OpenCode pick a configured web-search provider for `/api/websearch`, which Nuka calls (best-effort) for `отвечай` and `анекдот`.

## How to merge

1. Back up `%USERPROFILE%\.config\opencode\opencode.json`.
2. Copy `providers.deepseek` and `websearch` from this template into the corresponding places in your `opencode.json`, keeping your existing providers, `agents`, `plugins`, `permissions`, `mcp` and credentials.
3. Make sure the primary and fallback models are available in OpenCode and their credentials stay only in OpenCode:
   - primary strong: `openai/gpt-6.2-sol#high`;
   - strong fallback: provider `openapi-gpt`, model `gpt-6.2-sol` (effort `high`);
   - primary fast: `deepseek/deepseek-flash#low`;
   - fast fallback: provider `openapi-gpt`, model `gpt-6-luna` (effort `medium`);
   - none fallback: provider `openapi-gpt`, model `gpt-6-luna` (effort `none`);
   - for `gpt-6-luna`, make sure the local OpenCode provider config exposes reasoning variants `none`, `low`, `medium`, `high` and `xhigh` (the local `%USERPROFILE%\.config\opencode\opencode.json` is the user's protected config and is not overwritten by Nuka).
   `openapi-gpt` is a separate OpenAI-compatible provider/account in this setup; if your provider uses another ID, edit `nuka/app/nuka/models.json` accordingly. If a fallback provider/model is missing, that fallback is simply unavailable.
4. For `отвечай` and `анекдот`, configure at least one web-search provider and its API key in OpenCode. Search credentials are intentionally not stored here.
5. Keep OpenCode running; Nuka discovers the current loopback service at runtime, probes `/api/info` for identity, and never starts or restarts OpenCode. No exact OpenCode/Hex version is pinned.

If the primary provider/model is unavailable, commands try the configured fallback once; if both primary and fallback fail (or fallback is not configured), commands fail closed with the standard command failure message, while inline cleanup preserves the original transcript. Cleanup, task and Unicode (`none`) share the `openapi-gpt/gpt-6-luna#none` fallback: on eligible provider failure the same prompt/input, including clipboard text or fetched page Markdown, is resent to the `openapi-gpt` endpoint. Timeouts, local auth, redirects and local invalid requests do not trigger fallback; an upstream provider `ProviderRequestError` with reason `invalid_request` is fallback-eligible and resends the same prompt.
