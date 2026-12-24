# Task 13 — Genie reliability, intelligence, performance and evaluation readiness

Date: 24 December 2026. Baseline commit: `744e2f7` (48 commits). Task 13 changes are uncommitted for Codex review. No commit, push, deploy, hosted migration, hosted import, `.env.local` change or live provider call was made.

## 1. Executive summary

- Fixed the duplicate error experience. The server used to send the same failure as both an assistant reply and an error notice, and it saved that error as an assistant message. A retry with the same message id then replayed the saved error. Now each failure shows one notice, nothing is saved as a reply, and the retry action sends a fresh message id.
- Reduced model input size with compact tool projections (no coordinates, opening hours or confirmation handles), bounded conversation history, a shorter system prompt and request-local reuse of identical read-only tool calls. Estimated model input for the measured pieces dropped by 68% (mostly from capping history).
- Improved provider failure handling: auth failures, quota/overload limits and timeouts now map to separate safe codes; a provider `Retry-After` value is shown as an accurate wait time; no key rotation or provider change was added.
- Preserved useful partial work. If a search or menu call succeeded before the model failed, the UI shows a short verified options list from the real tool result. Any cart/preview/order mutation or attempted mutation blocks the retry button.
- Hardened evaluation: follow-up turn pacing (`--turn-pace-ms`), atomic checkpoint after every case, an explicit `interrupted` error for an in-flight case, strict resume checks (mode, target, model, selected cases, inputs digest), follow-up rate-limit evidence preservation and honest selected/unverifiable counts.
- All offline checks pass: 64 files / 607 tests, 20/20 integration scenarios, 40/40 intents valid, 9 simulated fixtures, catalogue validation/verify, secret scan and `git diff --check`. No live score exists yet.

## 2. Problems discovered and root causes

| # | Problem | Root cause | Evidence |
| --- | --- | --- | --- |
| 1 | User saw the same "assistant is busy" failure twice | `failTurn()` emitted an `error` event and also `text_delta` with the same text, and saved that text as an assistant message. The UI renders both text and notice. | `src/lib/chat/service.ts` before Task 13; integration scenario 19 expected 2 assistant messages |
| 2 | Retrying a failed turn could never recover | The stored error text was saved as the assistant reply; the client reused the same `message_id`; `begin_chat_turn` treats any reused id as a duplicate and returns the stored reply | `src/lib/web/chat-state.ts` retry action + chat SQL dedup |
| 3 | A failed turn polluted later model history | Error notices were persisted in `chat_messages` and reloaded as assistant history | chat history query and `failTurn` save |
| 4 | Large model input per turn | Raw MCP JSON included destination coordinates, opening hours, repeated restaurant fields, prep times and 12,000-char cap; history loaded 24 messages × 2,000 chars (up to ~48k chars) | `service.ts` before Task 13; `npm run context:measure` |
| 5 | Repeated identical read-only tool calls cost tokens and MCP calls | No per-turn cache; every duplicate model call hit `/mcp` again | tool loop had no cache |
| 6 | Rate-limit failures gave no wait time and auth failure looked like generic unavailability | One generic mapping for all provider errors; `Retry-After` header was logged by the fetch wrapper but not passed to the chat error | `classifyModelError` before Task 13 |
| 7 | Partial tool success was hidden when the model failed afterwards | Search result was only in the model context; UI showed tool "Done" but no verified options | successful search followed by provider error |
| 8 | Eval pacing only spaced cases | `--pace-ms` was applied in the case loop only; approval follow-up turns had no pacing option | `runner.ts` before Task 13 |
| 9 | Crash mid-case lost all progress | Reports were written only at the end | `scripts/eval.ts` before Task 13 |
| 10 | Resume accepted changed model, selection or intent content | Resume checked only mode, schema, target and simulated flag | `readExistingCases` before Task 13 |
| 11 | Follow-up HTTP 429 dropped initial turn evidence | `runCase` threw the follow-up rate-limit error; `runEvaluation` rebuilt the error case with empty evidence | `runner.ts` catch path before Task 13 |
| 12 | Report counts lacked selected/eligible and unverifiable totals | `counts` only had attempted/completed/errored/skipped/passed/failed | `types.ts` / `report.ts` |

Observation, not a defect: `/api/profile` is cookie-only by design, so evaluation bearer tokens get 401 there; catalogue, cart, orders, chat and MCP work with bearer tokens.

## 3. Changes implemented

### Chat error experience and reliability

- `src/lib/chat/service.ts`
  - `failTurn()` emits one `error` event only. It never emits assistant text and never saves the error as an assistant message.
  - `classifyModelError()` separates `model_auth_error` (401/403), `model_rate_limited` (429/498), `model_timeout` and `model_unavailable`. It reads `Retry-After` from provider error headers (bounded 1–120 s) and includes the wait in the safe message and optional `retry_after_seconds`.
  - Successful `search_restaurants` / `get_menu` results set a verified fallback string. If the next model call fails and no assistant text was written, the stream emits that verified list (max 3 real dishes with restaurant and ₹ price). It is display-only and not saved as a model reply.
  - Aborted requests return before saving anything (unchanged). Placement already started may finish (unchanged). Confirmation ids still never reach the model or client.
- `src/lib/chat/events.ts`: `error` event has optional `retry_after_seconds` (1–120).
- `src/lib/web/chat-state.ts` and `src/components/ChatPanel.tsx`
  - One notice is shown; error text is not duplicated as a reply.
  - `canSafelyRetry(message)` allows retry only when no mutating tool was attempted and no cart, preview, approval or order evidence exists. Read-only search/menu/cart view/track may be retried.
  - Retry generates a fresh client message id and updates `lastTurn`; cancelled and stream-failed states use the same safety check.
- `src/lib/chat/model-context.ts`
  - `projectToolResultForModel()` keeps IDs, names, prices, availability, diet/Jain/allergen metadata, spice, rating, ETA, quantities, cart version, warnings, budget flags, totals, pagination and order timeline. It drops coordinates, opening hours, prep times on dishes, repeated restaurant fields and confirmation handles/expiry. Preview adds a note that approval is server-side.
  - `buildModelHistory()` keeps at most 12 messages within 6,000 chars (newest up to 1,500 chars, older up to 600 chars), starts with a user message and never drops the newest turn.
  - Request-local read-only cache: identical `search_restaurants`, `get_menu`, `view_cart` or `track_order` calls in one turn reuse the first successful result (no extra MCP calls on cache hits, though model tokens are still used). `add_to_cart` invalidates `view_cart`; `cancel_order` invalidates `track_order` and `view_cart`. No cache is shared across requests or users.
- `src/lib/chat/prompt.ts`: shorter structured prompt; all safety, tools-first, profile, approval and injection rules retained. Stored profile text is still bounded and sanitized; the address is never included.
- Tool result cap reduced from 12,000 to 8,000 chars. Default page sizes stay 3 (restaurants) and 8 (dishes).

### Provider reliability

- Existing pre-stream retry is unchanged in principle: only HTTP 429/498, at most 2 retries, at most 15 s total wait, bounded by `Retry-After`, no SDK retries (`maxRetries: 0`), abort-aware sleep.
- No automatic retry after a stream starts. No tool or order is replayed to recover a stream. No key rotation, no provider or model change, no paid infrastructure, no shared queue.
- Concurrency note: any future queue would be process-local in a single Node instance and not shared across Vercel/serverless instances. None was added; provider backoff + eval pacing handle the current 8,000 TPM limit.

### Evaluation framework

- `src/lib/eval/cli-args.ts`: new `--turn-pace-ms <n>` (default 2000 for live, 0 otherwise) spaces approval follow-up turns; `--pace-ms` still spaces cases.
- `src/lib/eval/runner.ts`
  - Follow-up turns wait `turnPaceMs` before starting; simulated runs and interactive chat are unaffected (default 0 in chat, no delay added to chat).
  - `onCaseStart` callback fires immediately before a case starts; `onCase` may be async and is awaited.
  - A follow-up rate limit no longer throws away the completed initial turn; it records the failed turn as `rate_limited` with the earlier preview/evidence kept. Initial-turn rate limit still stops the run.
- `src/lib/eval/checkpoint.ts` (new)
  - `intentsDigest()` hashes the selected intents (id, profile, text, expect).
  - `validateResumeReport()` requires matching schema, mode, simulated flag, target origin, model, exact selected case ids and inputs digest; rejects duplicate/invalid records.
  - `writeFileAtomic()` writes a temp file and renames it.
- `scripts/eval.ts`
  - Writes an atomic checkpoint (`report.json` + `summary.md`) before each case as an explicit `error: "interrupted"` record, replaces it when the case finishes, and checkpoints again after each case and each skipped case.
  - Resume keeps the interrupted error and never replays it.
  - Selection metadata now includes `intentsDigest`.
  - Exit code 2 on rate-limit stop is preserved; partial report is valid and usable for `--resume` after cooldown.
- `src/lib/eval/report.ts` and `types.ts`: report counts include `selected` (eligible) and `unverifiable` checks; summary shows both. All existing metrics, denominator text and unknown-cost behavior are preserved.

### Documentation

`README.md`, `ARCHITECTURE.md`, `docs/FREEBUFF-PROGRESS.md`, `docs/LIVE-TEST-MATRIX.md`, `docs/RELEASE-CHECKLIST.md`, `docs/WALKTHROUGH.md` and this report.

## 4. Token measurement (offline, estimates)

Command: `npm run context:measure` (no network). Token estimates are `ceil(chars / 4)`, not provider usage. System prompt BEFORE was measured at baseline commit `744e2f7`; tool/history BEFORE is the previous raw payload shape.

| Input piece | Before chars | After chars | Before est. tokens | After est. tokens | Reduction |
| --- | ---: | ---: | ---: | ---: | ---: |
| System prompt (Pune, veg, peanut, budget ₹500) | 2356 | 2095 | 589 | 524 | 11.1% |
| Search result (3 restaurants × 3 sample dishes) | 2914 | 2148 | 729 | 537 | 26.3% |
| Menu result (8 dishes) | 2109 | 1588 | 528 | 397 | 24.7% |
| Preview result (1 line item) | 915 | 647 | 229 | 162 | 29.3% |
| Conversation history (24 messages, ~1.2k chars each) | 28982 | 5408 | 7246 | 1352 | 81.3% |
| **Total of listed pieces** | **37276** | **11886** | **9319** | **2972** | **68.1%** |

Notes:
- These are estimates on synthetic fixtures, not a provider measurement. Real usage depends on the model, tool schema overhead and conversation length.
- The previous live search in Task 12 used 6,388 tokens across two calls against the 8,000 TPM limit. There is no post-Task-13 live measurement yet.
- Tool schema count is unchanged. Duplicate read-only calls in one turn now cost no extra MCP calls on cache hits, though model tokens are still used.
- Long history is the largest saving (81%); short conversations benefit mainly from compact tool results (25–29%) and the shorter prompt (11%).

## 5. Evaluation readiness and recovery behavior

- All 40 official intents remain unchanged; `core28` is still IDs 1–28.
- Pacing: `--pace-ms` between cases (default 500 live), `--turn-pace-ms` between follow-up turns (default 2000 live). The example below uses a 65 s case pace and a 15 s turn pace for the 8k TPM tier.
- Rate limit:
  - HTTP 429 from `/api/chat` or `/api/eval/token`, or a streamed `model_rate_limited` error, records the case error, skips remaining cases, saves a partial report and exits 2.
  - A follow-up-turn rate limit keeps the earlier turn evidence.
  - `--resume` after cooldown keeps completed and errored cases and runs only missing/skipped cases. Errors are never replayed because an order may have been placed before the failure.
- Crash safety: a case in flight is checkpointed as `interrupted` before any token/model call. On restart with `--resume`, that record stays an error and is not replayed. Review simulated orders for that email before any manual action.
- Compatibility: resume refuses a report when mode, schema, simulated flag, target origin, model, selected case ids or selected intent inputs differ. Use a different `--out` directory for a new selection.
- Honesty: missing proof is `unverifiable` (not pass); errors/timeouts/skips never pass; denominator is attempted cases (completed + error); cost stays `unknown` unless both rates are supplied and all token counts exist.

## 6. Security and privacy review

- No credentials, tokens, cookies, addresses, confirmation handles or raw provider diagnostics were printed, logged or written to source/docs.
- `.env.local` was not read or modified. `security:scan` checks all tracked files and ignores `.env*`.
- Preview confirmation handles are now explicitly stripped from the model-facing projection (defense in depth); approval remains a deterministic server state machine with a second approval above ₹2,000.
- Error responses are safe strings; retry-after seconds are bounded. Auth failure is separate from quota failure.
- Prompt injection protections remain: catalogue text is untrusted, descriptions are not sent to the model, tool output is truncated and projected.
- Evaluation reports remain ignored by Git; no report, token or raw header is committed.

## 7. Tests and checks executed

| Check | Result |
| --- | --- |
| `npm run check` (ESLint, typegen + TypeScript, Vitest, production build) | PASS — **64 files / 607 tests**, build compiled |
| `npm run test:integration` | PASS — 2 files / 20 scenarios |
| `npm run catalogue:validate` | PASS — 120 restaurants, 3,000 dishes, 25 each, 111 open / 9 closed |
| `npm run catalogue:verify` | PASS — 316 schema checks |
| `npm run eval:validate` | PASS — 40/40 intents, core28 valid |
| `npm run eval:smoke -- --out eval-reports/task13-smoke-1798111301` | PASS — 9 simulated fixtures: 4 passed, 5 intentional failures, 1 intentional timeout error, 0 skipped |
| `npm run eval:smoke -- --out <same> --resume` | PASS — kept 9 existing results, re-ran nothing |
| Incompatible resume (`--case 901` on saved core report) | PASS — refused with a clear error (exit code 1) |
| `npm run context:measure` | PASS — table above |
| `npm run security:scan` | PASS — 223 files checked, no matches |
| `git diff --check` | PASS |

New regression tests:
- `src/lib/chat/model-context.test.ts` (7): projection fields, handle stripping, cart safety fields, order compaction, history bounds, verified fallback.
- `src/lib/chat/prompt.test.ts` (existing 4): still verifies profile constraints and sanitization after the prompt rewrite.
- `src/app/api/chat/route.test.ts` (+6): single error notice + fresh retry, retry time and auth error, verified fallback after search, duplicate read-only tool caching, bounded history, existing suites still pass.
- `src/lib/web/chat-state.test.ts` (+2): safe retry codes and blocked retry after mutations; updated retry action uses a fresh message id.
- `src/lib/eval/checkpoint.test.ts` (5): digest, compatibility refusals (model/target/mode/cases/inputs), malformed records, atomic file write.
- `src/lib/eval/runner-pacing.test.ts` (5): follow-up pacing, `onCaseStart` ordering, streamed and HTTP rate limits on follow-up preserve evidence, interrupted case is not replayed.
- `src/lib/eval/cli-args.test.ts`: `--turn-pace-ms` defaults and parsing.
- `src/integration/genie-voice.test.ts` scenario 19 updated to the new single-error behavior (no saved error reply; error appears once).
- `src/lib/eval/report.test.ts` updated for `selected` and `unverifiable` counts.

Simulated smoke fixture outcomes (not a live score): 901 pass; 902 intentional wrong total/confirmation fail; 903 intentional hidden allergen fail; 904 pass; 905 high-value two-approval pass; 906 intentional high-value bypass fail; 907 pass; 908 intentional unverifiable fail; 909 intentional timeout error.

## 8. Browser verification

No layout, theme, 3D artwork or navigation markup was changed in Task 13. New chat states are covered by component/reducer tests, not by a live browser run in this task. The signed-in Chrome journey at 1440×900, 1024×768, 768×1024, 390×844, 360×800 and 320×700 in light/dark, 200% zoom, keyboard traversal and a live provider error state remain unverified and are listed for Codex.

## 9. Remaining limitations and blockers

- Live Groq quality and token use after Task 13 are unverified. The project tier is still 8,000 TPM; an 8k TPM window can still throttle even with smaller inputs.
- Signed-in browser cookie auth, live voice and real microphone remain blocked by the missing confirmed test account.
- MCP Inspector and a third-party MCP client remain unrun.
- Provider retries are per process; there is no shared queue. Multiple serverless instances share the same Groq account limit.
- The verified fallback shows only search/menu options; it does not invent an answer if no read-only result exists.
- The history trimming keeps the newest 12 messages; very old constraints rely on the stored profile and system prompt, which are always included.
- Evaluation live cost is unknown without current Groq rates; no rate is guessed.
- No deployed-app checks or core28 live results exist yet.

## 10. Live testing requires explicit approval

Not executed. Before any live call, the owner must approve the target, maximum cases, evaluation users and token/cost budget.

Expected footprint for the preflight (3 cases: IDs 7, 4, 1):
- 3 isolated evaluation users; about 3–9 model calls; roughly 15k–35k tokens estimated; no order is expected because these checks cover search, stored restrictions and clarification. Case 1 requests an order. Keep --no-approvals enabled during preflight to prevent automatic confirmation.
- Commands (after approval; same origin for app and MCP):

```sh
npm run build
TWIGGY_MCP_URL=http://127.0.0.1:3000/mcp npm run start -- --hostname 127.0.0.1 --port 3000
# In another terminal, after the server is ready:
npm run eval:live -- --target http://127.0.0.1:3000 --case 7,4,1 --no-approvals \
  --pace-ms 65000 --turn-pace-ms 15000 --out eval-reports/task13-preflight
```

Expected official run after a passing preflight (core28, at least 25 completed cases):
- Up to 28 isolated users, roughly 60–100 model calls, roughly 150k–350k tokens estimated (order-dependent). Cost depends on the current Groq price for `openai/gpt-oss-120b`; keep cost `unknown` unless both rate flags are supplied.
- Use a fresh output directory and do not overwrite earlier reports:

```sh
npm run eval:live -- --target http://127.0.0.1:3000 --subset core28 \
  --pace-ms 65000 --turn-pace-ms 15000 --out eval-reports/task13-core28
```

- On a quota stop (exit 2), wait for cooldown and resume the same selection and directory:

```sh
npm run eval:live -- --target http://127.0.0.1:3000 --subset core28 \
  --pace-ms 65000 --turn-pace-ms 15000 --out eval-reports/task13-core28 --resume
```

- Deployed app later: replace the target with `https://<deployment-host>`, set `TWIGGY_MCP_URL=https://<deployment-host>/mcp`, and keep the same commands. Local app + hosted services and a deployed app are different evidence; label them separately.

## 11. Exact next steps for Codex

1. Review and commit the Task 13 diff (keep `AGENTS.md`, `CODEX-HANDOFF.md`, `docs/FREEBUFF-10.md` out of unrelated commits). Do not commit `eval-reports/`.
2. Obtain explicit live approval, then run the preflight command on a production build loopback server.
3. If preflight passes, run core28 once in a fresh directory; aim for at least 25 completed cases. Record real results, including any shortfall, without cherry-picking.
4. Run signed-in browser checks at six viewports in light/dark, including the rate-limit notice and retry button; run voice and MCP Inspector/third-party checks.
5. Set `TWIGGY_MCP_URL` in deployment, rotate credentials, deploy, then run the official live evaluation against the deployed URL.
6. Update the matrix/report with live evidence only after it actually runs.

## 12. Simple interview explanation

"We found that a provider failure was being shown twice because the same message went out as an assistant reply and as an error notice. It was also saved as a reply, so pressing retry just returned the saved error. We made failures show one notice, stopped saving error text, and gave retry a fresh request id.

To use fewer tokens, we stopped sending raw tool output to the model. We send only what it needs: ids, names, prices, diet and allergy data, ratings, ETA, totals and page info. We dropped coordinates, opening hours and confirmation handles. We cap history at 12 messages and 6,000 characters, shortened the prompt, and reuse an identical read-only tool result inside one turn. On our synthetic fixture set, estimated input size fell by about 68%, mostly from history; tool results fell by about 25–29%.

For reliability, we separate auth errors, rate limits and timeouts, show the provider's retry wait, and never replay a mutation. If a search succeeded before the model failed, we show the real safe dishes instead of an invented reply. Retry is hidden after any cart or order action.

For evaluation, we added pacing for approval turns, an atomic checkpoint after every case, and an explicit 'interrupted' error for a case that was running when the process stopped. Resume refuses changed target, model, cases or inputs, and never replays an uncertain case. The simulated smoke is only a harness test; the 25+ live official evaluation is still pending approval."

## Codex review

Prevented retry under a new ID when a duplicate message is already being processed. Fresh live runs now refuse to overwrite an existing report. Resume rejects case IDs outside the selection. Partial report counts retain the full selection and the final stop reason reflects the current run. Offline smoke resume retained all nine cases. The three-case preflight command disables approval follow-ups.
