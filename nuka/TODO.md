# Nuka Prompt Quality TODO

Backlog of ideas for improving prompt quality, search grounding and evaluation. These are intentionally deferred until after the core feature set; none of them blocks the current release.

Current prompts live in `app/nuka/routing/prompts.mjs`; search/candidate helpers live in `app/nuka/commands/joke.mjs` and `app/nuka/commands/research.mjs`. Use only synthetic or public data for live prompt experiments — never private dictations, clipboard contents or personal files.

## Guiding principle: deterministic code first, model last

- Anything deterministic belongs in local code: routing, parsing, normalization, validation, filtering, date arithmetic, URL canonicalization/deduplication, citation checks and error classification. Code costs no tokens or money per run, is testable, and keeps as much work as possible off the model.
- Model calls are reserved for context-dependent understanding and generation. Before adding a new LLM step, first check whether a rule, template, local parser or existing library solves it.

## 0. Build an evaluation baseline first

- [x] Create a small synthetic eval set per action (JSONL or JS fixtures) with input, invariants and optional reference output. (Implemented in `eval/synthetic-cases.mjs`.)
- [x] Separate fast offline unit tests from a manual live-eval runner; keep live evals out of `pnpm test` because model output varies. (Implemented in `eval/run-live-eval.mjs` + `tests/eval.test.mjs`.)
- [ ] Define per-action quality criteria:
  - cleanup: meaning, negation, numbers, IDs/URLs, punctuation, added words, over-correction;
  - translate / по-русски: fluency, terminology, preserved facts, natural Russian/English;
  - rephrase: politeness, clarity, no invented facts, jargon preserved;
  - LinkedIn: credible tone, no satire, preserves original fact, buzzword balance;
  - кратко / отформатируй: key-point coverage, no invented conclusions, useful structure;
  - смайл / Unicode: valid single glyph/symbol, intended meaning;
  - дело: valid JSON, clean slug/title/description, no invented requirements;
  - отвечай: factuality, source use, citation validity, brevity;
  - что от меня хотят?: recall of actions/deadlines/open questions, no invented tasks;
  - анекдот: relevance to situation, grounded source text, clean fallback.
- [ ] Track latency (p50/p95), output length and failure rate alongside quality for every prompt change.
- [x] Add a prompt-injection corpus for dictated text, clipboard text and fetched/search pages; assert that data is never obeyed and non-empty safe fallback is returned. (Implemented in `eval/injection-cases.mjs` + `tests/prompt-injection.test.mjs`: JSON prompt boundaries, no re-routing from clipboard/pages/model replies, task Markdown escaping, citation/dangerous-scheme filtering, no secret leaks.)
- [ ] Keep prompts versioned and record in the eval notes which prompt/model/variant produced each result.
- [ ] When comparing outputs, use deterministic checks first and pairwise judging with a second model only for subjective quality; beware self-preference bias.

## 1. Cleanup (`CLEANUP_SYSTEM`, DeepSeek Flash `#none`)

- [x] Add a compact Russian-English IT-term preference with an explicit English tie-break for plausible Java/SQL dictation terms: `саммари/суммари → summary`, `смс → SMS`, `джейсон → JSON`, `спринг бут → Spring Boot`, `ребаланс → rebalance`, `деплой → deploy`, `миграция → migration`, `коммит → commit`, `ревью → review`, `билд → build`, `мердж → merge`, `пул реквест → pull request`, `фикс → fix`; ordinary Russian words stay Russian. Covered by synthetic `cleanup-*` cases.
- [ ] Add few-shot pairs for the most common failure modes: split sentences, wrong endings, invented word boundaries, false friends, mixed Latin/Cyrillic in identifiers.
- [ ] Define when to preserve ambiguity vs correct: require sound + grammar + meaning agreement; add anti-examples where guessing would change a fact or action.
- [ ] Tune the balance between removing filler (`ну вот`, `короче`, `как бы`) and preserving the author's tone and emphasis.
- [ ] Check whether the long prompt can be shortened without quality loss; test latency/token impact of the current anti-thinking preamble.
- [ ] Decide explicitly whether cleanup should ever remove mild profanity or only fix recognition/grammar; currently it preserves tone.
- [ ] Test with numbers, versions, SQL, code paths, URLs and command names to ensure zero destructive rewrites.

## 2. Translate (`TRANSLATE_SYSTEM`, Sol High)

- [ ] Add a domain glossary for Java, Spring Boot, SQL, Kafka, distributed systems and high-load architecture, including Russian slang equivalents.
- [ ] Add examples contrasting natural engineer English with literal translation, and showing what not to over-formalize.
- [ ] Specify handling of ambiguous speech errors (correct obvious ones; keep uncertainty explicit instead of guessing facts).
- [ ] Verify preservation of negation, comparisons (`быстрее` vs `раньше`), numbers, units and identifiers with dedicated fixtures.
- [ ] Decide the default register (casual-professional vs formal) and test it on Slack-style and email-style inputs.

## 3. Explain / по-русски (`EXPLAIN_SYSTEM`, Sol High)

- [ ] Define the preferred output shape: translation first, then a short plain-Russian explanation, or merged bullets; test which is clearer for foreign text vs Russian jargon.
- [ ] Add a glossary of fresh business/marketing/HR/startup anglicisms (alignment, stakeholders, impactful, ownership, deliverables, roadmap, value proposition, seamless, storytelling, growth mindset).
- [ ] Add examples separating "translate" from "explain": literal meaning, implied meaning, and empty corporate promises.
- [ ] Test on LinkedIn-style posts, technical documentation, news articles and short Russian phrases to avoid over-explaining the obvious.
- [ ] Clarify what to do with code blocks, formulas, names and quoted terms — keep them intact and explain around them.

## 4. Rephrase (`REPHRASE_SYSTEM`, Sol High)

- [ ] Create before/after examples: angry message → firm but polite; vague phrase → precise expert wording without added facts.
- [ ] Calibrate formality: respectful and solid, not bureaucratic or sycophantic.
- [ ] Clarify profanity removal (drop rudeness, keep the strength of the concern) and how to handle insults directed at people.
- [ ] Decide whether output language always follows the input language and test mixed Russian-English input.
- [ ] Ensure technical terms are not replaced by vague synonyms; add a Java/SQL/System Design terminology mini-list.

## 5. LinkedIn (`LINKEDIN_SYSTEM`, Sol High)

- [ ] Write 4–6 gold examples of ordinary phrases → posts that sound genuinely corporate and sendable to a manager, not parodic or mocking.
- [ ] Add negative examples: obvious satire, absurd buzzword salad, invented metrics/events, excessive hashtags/emojis.
- [ ] Experiment with 2–3 style variants (short update, project milestone, day-in-the-life) and select the best default.
- [ ] Calibrate English insertions: modern business/marketing/HR/startup terms where Russian equivalents exist, but avoid turning every sentence into a buzzword pile.
- [ ] Define hashtag/emoji count guidance by post length and test whether the model drops facts or adds fake achievements.
- [ ] Test speech-variant inputs (`Линкидын`, `Линкедин`, etc.) and short phrases where the original fact is only one sentence.

## 6. Short summary (`SUMMARY_SYSTEM`, Sol High)

- [ ] Specify target length and structure more concretely (for example 3–6 bullets or a short paragraph) and test on long chat threads, articles and meeting notes.
- [ ] Require decisions, deadlines, numbers and named owners to be preserved; mark claims as claims, not facts.
- [ ] Suppress page chrome, navigation and advertising more explicitly for fetched URLs; test pages with cookie banners, navigation and comments.
- [ ] Consider map-reduce chunking for pages above the 20k Markdown limit instead of rejecting or truncating long content.
- [ ] Add examples for Russian and English source text and mixed-language pages.

## 7. Format (`FORMAT_SYSTEM`, DeepSeek Flash `#low`)

- [x] Allow light Markdown when it improves readability (bold key points, lists, inline code/code blocks) and a few fitting emojis for informal text, while avoiding over-formatting and full-answer code fences.
- [ ] Define rules for headings vs paragraphs vs lists and when not to format a short one-line message.
- [ ] Add guidance for code blocks, commands, tables and nested lists so output can be pasted into chat or Markdown documents safely.
- [ ] Decide whether output should use Markdown or plain text by context; test both Slack-like chat and docs.
- [ ] Compare DeepSeek `#none` vs `#low` vs Sol High on structure quality and latency.
- [ ] Test long dictated streams with no punctuation and mixed Russian/English terms.

## 8. Emoji / Unicode (`EMOJI_SYSTEM`, `UNICODE_SYSTEM`, DeepSeek Flash)

- [ ] Expand the Unicode symbol dictionary for common ambiguous descriptions: multiplication (`×` not `·`/`x`), division, plus-minus, arrows, comparison signs, currency, degree, number sign, infinity, approx, not-equal.
- [ ] Add examples for the difference between Unicode symbol and emoji (`×` vs ❌, `→` vs ➡️) and test ambiguous requests.
- [ ] Compare DeepSeek `#none` vs `#low` for Unicode and emoji; check whether `#low` improves ambiguous emoji choice enough to justify extra time.
- [ ] Add rejection examples (prose, punctuation sentences, multi-symbol replies) and verify the single-symbol validators stay aligned with prompt expectations.

## 9. Inbox task (`TASK_SYSTEM`, DeepSeek Flash `#none`)

- [ ] Add more speech-recognition correction examples observed in practice (Notion/«ношен», «то доист» etc.) and define a conservative rule for uncertain names.
- [ ] Test slug generation for Russian titles: transliteration vs semantic English slug, collisions, very long inputs.
- [ ] Enforce/check title length (≤80 chars) and description length (1–4 sentences) with examples; add a JSON schema fixture set.
- [ ] Improve handling of quoted text, line breaks, JSON escaping and code/URL fields inside descriptions.
- [ ] Evaluate whether a second verification pass is needed when JSON validation fails, or keep the current safe fallback.

## 10. Answer (`ANSWER_SYSTEM`, Sol High + websearch)

- [ ] Pass the current date and timezone into the prompt data so questions about "сегодня", versions, deadlines and fresh news are answered with the right temporal anchor (currently the model infers it or relies on search).
  - Done: `routing/temporal.mjs` + `buildAnswerPrompt` now supply deterministic `currentTime` (date, weekday, time, timezone).
- [ ] Define when search results are trustworthy and fresh; require conflict reporting when sources disagree.
- [ ] Tighten citation rules: 1–3 links at the end, only URLs actually present in sources, no invented URLs, no Markdown links in the middle of the answer unless requested.
- [ ] Test natural-language search query generation from messy dictated questions (strip filler words, keep entities/version numbers) instead of sending raw question text.
- [ ] Consider fetching top sources for full text when snippets are too short; keep SSRF-safe fetching and a strict time budget.
- [ ] Compare answers with snippets only vs page fetch on fact-heavy questions; track latency and citation accuracy.
- [ ] Add examples for Russian vs English answers and for code/command questions.

## 11. Action items (`ACTION_ITEMS_SYSTEM`, Sol High)

- [ ] Pass current date/timezone and weekday into prompt data so "к пятнице", "завтра" and "до конца месяца" can be resolved or explicitly marked relative.
  - Done: `buildActionItemsPrompt` now receives deterministic `currentTime` from local code.
- [ ] Add structured output hints: action, owner (me vs others), deadline, open question; keep short bullets for quick reading.
- [ ] Add examples for group chats and email threads where only part of the message is addressed to the user.
- [ ] Require short source quotes or evidence for deadlines so invented tasks are easier to spot.
- [ ] Test "ничего не требуется" and ambiguous/empty messages to avoid forcing action items.

## 12. Anecdote (`JOKE_SYSTEM`, Sol High + websearch)

- [ ] Add an LLM query-expansion step before searching: turn the situation into 2–3 short Russian keyword queries (topic, characters, punchline theme) instead of truncating the raw dictation to 240 chars.
- [ ] Test per-site query strategies: `site:anekdot.ru`, `anekdoty.ru`, `jokes.ru`, `anekdotovmir.ru`; Exa relevance for some sites is noisy, so monitor which sites actually produce usable candidates.
- [ ] Deduplicate the same item under mirrors (`v1/v2/v3.anekdot.ru`) by canonical ID, and prefer short standalone anecdotes over long stories when the situation is simple.
- [ ] Add 6–10 examples of good vs bad joke selection (relevant topic, punchline fits, not just keyword overlap) and test whether Sol chooses better candidates.
- [ ] Define a clearer fallback threshold: when no candidate contains a complete fitting anecdote, return a wise thought rather than a weak joke; test borderline cases.
- [ ] Validate wise-thought attributions against search results or restrict to very well-known proverbs/authors to reduce misattribution.
- [ ] Consider one retry when JSON/grounding validation fails (re-ask with the validation error) before returning `COMMAND_FAILED`; keep total deadline bounded.
- [ ] If search returns no candidates, make the fallback path use a smaller/cheaper prompt or model variant if quality holds.
- [ ] Revisit candidate character limits and snippet quality: long page chrome/comments waste context and can hide the actual punchline.
- [ ] Keep the strict JSON `{kind, text}` contract and link-free guard in every prompt revision.

## 13. Cross-cutting prompt engineering

- [ ] Put critical output constraints both after the data and in the system prompt (models weigh the final instruction more heavily).
- [ ] Prefer concrete Russian few-shot examples over abstract adjectives; test each prompt with examples inside vs separate.
- [ ] Keep untrusted text in JSON data fields and never interpolate page/search text into instruction paragraphs.
- [ ] Add a "do not explain your answer / do not add preamble" check to every action; verify with fixture that output starts with the requested content.
- [ ] Check prompt token counts and latency; cache nothing that contains user text, and avoid duplicating long prompt text across actions.
- [ ] Run model/variant sweeps:
  - DeepSeek Flash `#none` vs `#low` vs `#high` for cleanup, task, format, unicode, emoji;
  - Sol `#high` vs any other available variant (for example `#max` if the model catalog exposes it) for LinkedIn, translate, explain, rephrase, summary, answer, action items, joke;
  - record quality, p50/p95 latency and failure rate per action.
- [ ] Check whether OpenCode's provider retry/overload behavior affects timeout handling; keep fallback messages stable.
- [ ] Revisit user-visible failure behavior after a bad model reply (currently commands fail closed with the standard message); decide whether a single bounded retry is worthwhile for some actions.
- [ ] Add a small live smoke checklist (synthetic phrases) to run manually after any prompt/model change, including one URL/буфер case and one offline case.
- [ ] Run the initial live eval baseline (`node eval/run-live-eval.mjs`) and record p50/p95 latency, failure categories and notable output issues in `eval/README.md` or a results note.
- [ ] When adding a new command or untrusted input source, extend `eval/injection-cases.mjs` and `tests/prompt-injection.test.mjs`.

## 14. Code-over-agent automation backlog

- [x] Classify transport failures in local code (OpenCode unavailable, deadline exceeded, provider error, invalid/ungrounded reply) and return short, distinct user messages instead of one generic failure.
- [x] Compute current date, weekday and timezone in Node and pass them into `answer` and `action_items` prompt data.
- [x] Normalize search queries deterministically in code: drop command words/filler words, collapse whitespace and punctuation, cap length; measure retrieval quality against raw dictated text before considering an LLM query-rewriter. (Implemented in `commands/search-query.mjs`; retrieval A/B measurement remains.)
- [x] Deduplicate joke search results by canonical source ID/host alias (for example `v1/v2/v3.anekdot.ru/id/<id>`) in code, keeping the best snippet.
- [x] Validate answer citations against supplied source URLs in code; strip or flag any URL the model returns outside that set.
- [ ] Add `hex/scripts/export-hex-settings.mjs` to regenerate `hex/settings.template.json` from live Hex settings using an explicit whitelist and secret-key guard, plus a sync check test.
- [ ] Add `scripts/merge-opencode-template.mjs` to merge `providers.deepseek` and `websearch` from `config/opencode/opencode.template.json` into the live `opencode.json` with backup/validation, preserving personal agents, plugins, MCP and credentials.
- [ ] Add `scripts/verify-environment.mjs`: check Hex/OpenCode/Node/PowerShell versions, module dependency imports in `inputs/web.mjs`, `inputs/convert.mjs` and `opencode/opencode.mjs`, template secret scan, SHA-256 of deployed files and `hex commands check`.
- [ ] Put deterministic output post-processing in code: trim, strip accidental outer code fences, strip formulaic preambles, normalize whitespace and verify required shapes before considering any model retry. (Trim/whitespace/JSON/symbol/link guards implemented; full-answer fence/preamble cleanup still open.)
- [x] Keep command trigger normalization (prefix variants, `юникод`/`Unicode`, LinkedIn speech variants) in code, not in prompts.
- [ ] Record local latency/failure categories without storing user text, so optimization decisions rely on measurements; add a tiny summary report script for p50/p95 and failure rate.
- [ ] For every proposed new LLM step, document why a deterministic rule, template, parser or existing library is insufficient.
- [ ] Fetch the top 1–2 supplied source pages locally with the existing SSRF-safe loader when `отвечай` snippets are too short, within the shared deadline.
- [ ] Replace/compare raw joke topic queries with deterministic keyword extraction (stop-word removal, entities) before considering an LLM query-rewriter; measure retrieval on the eval set.
- [ ] Consider a Windows environment integration test or manual smoke checklist for opening Hex, granting permission after config hash changes, and verifying `nuka-voice` logs show `exec code=0`.
- [ ] Make `INBOX_PATH` configurable without editing source (environment variable or launcher parameter) and document the per-machine path resolution.
- [ ] Detect missing provider/model availability or credentials early and return a safe, specific error without exposing provider details.

## Release / housekeeping

- [x] Publish the reviewed Nuka story/wishlist as a GitHub issue in `anomalyco/hex`: https://github.com/anomalyco/hex/issues/4230 (reviewed by Sol 6.2 and GPT-6.3 Astra High; published after owner approval).
- [x] Delete old Hex/OpenCode backup files after verification (Nuka-created backups, the pre-prefix settings backup, and seven older non-Nuka backups were removed; current configs, templates and Git remain).

## Rejected / not planned

- **Deterministic local Unicode symbol lookup/cache.** Rejected by the owner: symbol descriptions are rare and fuzzy ("something like multiplication in Europe"), so a fixed table or cache would be hard to maintain and not worth it. Keep the model-based Unicode symbol lookup.

## Suggested order

1. **P0:** eval harness + synthetic fixtures + prompt-injection corpus.
2. **P1:** transport error taxonomy; current date in answer/action items; deterministic citation/query/URL post-processing; cleanup lexicon/examples; joke query normalization and fallback threshold; LinkedIn few-shot tone calibration; translate glossary.
3. **P2:** model/variant sweeps, long-page chunking, answer page fetching, joke retry on validation failure.
