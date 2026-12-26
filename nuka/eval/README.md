# Prompt evaluation harness

Phase-0 prompt-quality tooling for Nuka. It gives future prompt, model or retrieval changes a repeatable baseline instead of judging by a single impressive reply.

## Files

- `synthetic-cases.mjs` — synthetic-only cases covering the main commands, with conservative observable invariants (`mustMatch`, `mustMatchSameItem` for bullet/continuation item groups, `mustNotMatch`, `exact`, `maxLength`).
- `injection-cases.mjs` — inert synthetic prompt-injection payloads used only by deterministic tests; never sent to a real model.
- `run-live-eval.mjs` — manual runner:
  - `node eval/run-live-eval.mjs --offline` checks routing, prompt/model selection and case integrity without calling any model;
  - `node eval/run-live-eval.mjs [--only <case-id>]` preflights every selected route as inline/non-task before creating any transport, injects fail-closed clipboard/fetch/INBOX hooks, then sends the synthetic phrases through the real helper against the running OpenCode service and checks the invariants.

## Rules

- **Synthetic or public data only.** Never add private dictations, clipboard contents, personal paths or real messages.
- Keep `eval/` out of `pnpm test`: live model output varies and costs tokens. Unit tests cover fixtures and offline checks only.
- For subjective quality (tone, usefulness, naturalness), extend the case notes and use a second model for pairwise comparison; deterministic checks stay first.
- Do not include the `дело` command or clipboard `буфер` cases in live cases: the runner rejects them during preflight before any provider call.
- When a prompt or model change is made, run `--offline`, then a focused live check, and record observed failures or improvements in the commit/TODO notes.
