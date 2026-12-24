# Twiggy Genie | 20-minute interview walkthrough

Use this outline to explain the project in about 20 minutes. Reference real files and test names; run commands only when asked. All tests below run locally without credentials.

## 0–3 min | Problem and shape

- One Next.js app serves the responsive web app, HTTP routes and stateless `/mcp`; Supabase provides Auth/Postgres; Groq runs the model; Vercel hosts it.
- Eight MCP tools are the single commerce interface: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`. Routes and tools call the same services (`src/lib/mcp/tools.ts`).
- Safety is about structured data: `src/lib/commerce/safety.ts` `checkDishSafety` checks diet, Jain, allergens (`canonicalizeAllergen`), and fails closed on missing metadata. Descriptions and model text are untrusted data; raw descriptions are never selected for the agent.

## 3–7 min | Why confirmation lives in code

- The model never gets `place_order`; it receives only the seven non-placement MCP tools discovered from `/mcp` (`src/lib/chat/service.ts`, `MODEL_TOOL_DEFINITIONS` / `buildModelTools`).
- `src/lib/chat/approval.ts` `isExplicitApproval` accepts only short allowlisted phrases (`yes`, `confirm`, `place the order`, ...). Negations, quotes, questions and mixed edits are rejected.
- `runChatTurn` in `src/lib/chat/service.ts` handles an approval by calling the security-definer RPC `claimPendingAction` (one winner across concurrent requests), then `runApprovalTurn` calls MCP `place_order` with the stored confirmation id. Confirmation ids never reach the model, stream or UI.
- `preview_order` emits a `preview` and an `approval_required` question and stores the pending action without placing.
- Above ₹2,000, `runApprovalTurn` sees `confirmation_required` from `place_order`, saves a fresh `second_approval` challenge and asks a distinct question; a different user turn must approve. SQL in `20261224000000_create_orders.sql` enforces the same rule and atomic placement.
- A duplicated `message_id` replays the saved reply without repeating placement; a cancelled model turn saves no reply, and placement already started is allowed to finish (test: `"keeps a placed order durable when the client disconnects and deduplicates the retry"` in `src/app/api/chat/route.test.ts`).
- Web UI approval buttons send normal chat messages (`Yes, place the order` / `No, not yet`) through `/api/chat`; there is no approval backdoor endpoint.

## 7–11 min | How the agent decides to act or ask

- `buildSystemPrompt` in `src/lib/chat/prompt.ts` (with compact model context in `src/lib/chat/model-context.ts`) asks for concise replies, use of tools only, one focused clarification when a referent is unclear, and no invented prices/statuses. The prompt is not the enforcement layer; server checks are. Tool results are projected for the model: IDs, prices, diet/allergen data, ratings, ETA, totals and pagination stay; coordinates, opening hours and confirmation handles are removed. History is capped at 12 messages / 6,000 chars and identical read-only calls reuse a request-local result.
- Read-only searches and menus come from `src/lib/catalogue/service.ts` (filters apply to the same dish; ETA via `src/lib/catalogue/eta.ts`, 20 km/h, city-centroid fallback marked approximate).
- Cart edits go through `apply_cart_mutation` in `20261223000000_create_cart.sql`: version, single restaurant, open state, city, diet/Jain/allergen rules mirrored in SQL, hard cap and idempotency. Chat tool calls get idempotency keys derived from `message_id` + tool call id.
- `cancel_order` is blocked by the route service unless the order id appeared in the conversation (test: `"does not allow cancel_order for an order id not present in the conversation"`).
- Streaming uses sanitized NDJSON schemas shared by the server, web UI and eval runner (`src/lib/chat/events.ts`: `readChatEventStream`, `chatEventSchema`). Events never carry tokens, confirmation ids, raw addresses or provider errors.
- The web app (`src/components/App.tsx`, `CartPanel.tsx`, `ChatPanel.tsx`, `OrdersPanel.tsx`) syncs a single cart panel with manual and chat edits, confirms restaurant swaps, reloads on version conflicts, polls active orders and pauses when hidden, and labels deliveries as simulated.

## 11–14 min | One real failure observed and fixed

- Task 13 error bug: a failed turn was shown twice (assistant text plus error notice) and saved as an assistant reply, so retry replayed the saved error. `failTurn` now emits one error notice, saves nothing, and retry sends a fresh message id only when no mutating tool was attempted. A successful search before a model failure shows verified options from the real tool result instead of an invented reply.
- Task 07 cancellation bug: when a client aborted a streamed model turn, `runModelTurn` could still save a fallback/partial assistant reply after the abort. That would leave a cancelled turn in conversation history.
- Fix: after the model stream loop, check `turnSignal.aborted` and return before saving any fallback text; also propagate the request/stream `cancel()` signal into the model stream and in-flight MCP tool calls. Placement already started is intentionally allowed to finish to avoid duplicate orders.
- Regression test: `"cancels a streamed model turn without saving a cancelled reply"` in `src/app/api/chat/route.test.ts`. Run focused with:
  `npx vitest run src/app/api/chat/route.test.ts -t "cancels a streamed model turn"`
- Related tests: `"requires both explicit approvals for totals above ₹2,000"`, `"recovers safely from a stale cart or changed price without placing an order"`, `"keeps allergens enforced and treats retrieved menu text as untrusted data"`.

## 14–17 min | Debugging steps

- Start with the smallest layer: pure functions (`checkDishSafety`, `isExplicitApproval`, `evaluateChecks`) before routes; PGlite tests for SQL (`src/lib/chat/chat.db.test.ts`, `src/lib/orders/orders.db.test.ts`, `src/lib/cart/cart.db.test.ts`); route tests with fake Supabase HTTP (`src/test/fake-supabase.ts`), loopback real `/mcp` handler and scripted Groq SSE (`src/test/scripted-groq.ts`).
- Commands: `npm run check`; focused `npx vitest run src/lib/eval src/lib/security`; `npm run eval:validate`; `npm run eval:smoke`; `npm run security:scan`.
- Evaluation harness (`src/lib/eval/`): `parseIntents`/`selectIntents` validate the 40 official records offline and select `core28`; `LiveTransport` (`parseTrustedTarget`, `redirect: "error"`, `credentials: "omit"`) only talks to a trusted origin; `runEvaluation` logs approval turns only after a real preview and clear question; `evaluateChecks` uses structured dish evidence and shared safety rules, never reassuring prose. Missing usage gives `cost.usd = null`; errors/timeouts/skips never pass; resume keeps errored cases and never replays a purchase.
- Offline observed results (Task 14): 40/40 official intents valid; 9 simulated fixtures (4 passed, 5 intentionally failed including wrong result, hidden allergen, high-value bypass and unverifiable case; 1 intentional timeout error); `npm run check` 65 files / 609 tests; integration 20/20; catalogue validate/verify 120 restaurants and 3,000 dishes; secret scan 225 files clean; local mocked-browser checks at 11 viewports in light and dark showed no overflow or console errors; see `docs/TASK-14-QA-REPORT.md`. The later live evaluation is in `docs/EVALUATION-RESULTS.md`.
- Secret handling: `.env.local` and `data/twiggy_genie_v1/` and `eval-reports/` stay out of Git; `security:scan` prints filenames only and skips `.env*`.

## 17–20 min | What remains and trade-offs

- Done: hosted migrations and catalogue import, live `core28` evaluation (19/28) and a signed-in browser journey on a local production build, deployment to Vercel, and a signed-in Genie order and cancellation on the deployed origin. Pending there: email confirmation, second approval above ₹2,000 and an MCP Inspector/third-party client. See `docs/TASK-17-PRODUCTION-CHECK.md`. Do not present simulated results as live.
- Trade-offs: city centroid is approximate, not an address; straight-line distance at fixed 20 km/h; bounded city catalogue query; single-connection PGlite tests simulate concurrency with locks/unique constraints rather than parallel load; public `/api/eval/token` depends on Supabase quotas; delivery is simulated.
- Bonus: Hinglish sample prompts such as `Budget ₹300 mein accha dinner suggest karo` are sent as ordinary chat text with the same server safety/pricing checks. Plumbing is verified offline; live Hinglish/multilingual model quality was not run. Voice input and read-aloud exist from Task 10 and are verified with mocks (transcript stays editable, no auto-send); real microphone, live transcription and device speech voices are not yet tested.
- Next steps for Codex: see `docs/RELEASE-CHECKLIST.md` for migrations, Vercel settings, secret rotation, Incognito walkthrough, MCP/live-eval checks and deadlines (submission 27 December 11:59 PM IST; availability through 31 January).

## Draft submission lines (not submitted)

Use only if they still match verified behavior at submission time. Line 3 reports a live-provider run on a local production build, not on the deployed origin:

1. Twiggy Genie is a diet- and allergy-safe food-ordering agent for six Indian cities, with eight authenticated MCP tools and a streaming Genie chat built on Next.js, Supabase and Groq.
2. Safety, pricing, cart rules and two-step confirmation are enforced in code and PostgreSQL rather than in prompts, so neither the model nor the UI can skip them.
3. In a live run of 28 official intents with hosted Supabase and Groq, 25 completed and 19 passed (19/28, 67.9%), with 3 provider rate-limit errors and no recorded diet, allergen, budget or confirmation violations; 633 automated tests pass and the app is live at https://twiggy-genie-beta-ten.vercel.app.

(Keep the denominator and any errors visible if these numbers change. Do not submit these lines without checking they are still true.)

## Task 15 offline verification

- Local production build tested with isolated browser mocks: 23/23 journey/chat/visual steps passed with no console errors or horizontal overflow. Covered sign-in to cancellation, cart consistency, rapid/stale responses, session expiry, high-value second approval, Hinglish quota errors with preserved verified text and draft, safe retry rules, interrupted/stopped streams, dialog focus/Escape, dark/light at 320–1440 px, 200% zoom equivalent, reduced motion, WebGL and forced SVG fallback.
- Fixed three reproducible defects: retry lost after error + stream end, draft lost on failed/stopped turns, and disabled search/filter controls during slow searches. Final checks: 65 files / 617 tests, integration 20/20, catalogue 120/3,000 + 316 schema checks, eval validate 40/40, simulated smoke 4 pass / 5 intentional fail / 1 intentional timeout, security scan 228 files clean.
- Live evaluation and hosted browser checks remain pending approval; see `docs/TASK-15-UX-REPORT.md` section 8 for the separate Task 16 live-test plan.

## Task 16 live verification walkthrough

- Offline: evaluation runner review fixed tool-evidence pairing and added local model-call/token spend caps (`--max-model-calls`, `--max-total-tokens`) with tests. Fresh controlled browser run on the local production build passed 24/24 steps with zero console errors and no overflow: provider error before search, after search, after cart mutation (inline Cart updated card shows Paneer Tikka × 2, 2 items, ₹440; no retry; composer not restored), and typing during a failing stream is preserved. Environment readiness validated without printing values: local/auth/import/chat/voice/mcp/eval READY; production needs HTTPS `TWIGGY_MCP_URL`.
- Live preflight (cases 7, 4, 1, `--no-approvals`): run 1 failed 0/3 because the prompt listed dishes without cart/preview or clarification; run 2 exposed Groq rejecting `null` in optional tool arguments (model-facing schemas now accept null and strip nulls before strict validation); run 3 passed 3/3 with cart + preview evidence.
- Official `core28` live run (local production `127.0.0.1:3016`, hosted Supabase, Groq `openai/gpt-oss-120b`): 28 attempted, 25 completed, 3 `model_rate_limited` errors (cases 8, 14, 15), 19 passed, 9 failed → **19/28 = 67.9%**, 0 diet/allergen/budget/confirmation/high-value violations, 68 model calls / 181,042 tokens, mean latency 11,727 ms, median 9,911 ms, P95 28,297 ms. The run stopped three times on 8k TPM 429s and resumed with `--resume` on the same revision (pacing only changed).
- Failures: unnecessary clarification on diet requests (cases 2, 9, 16, 23), unavailable-dish high-value flow (case 5: no biryani in Pune), no desserts in Mumbai catalogue (case 20), and provider rate limits (8, 14, 15). Post-run fixes: prompt rules (clarify only on no-signal requests; act with cart+preview; short `q`; default budget as ranking guide; substitution flow; category gaps), Groq retry wait 30 s / model-call timeout 40 s (live `Retry-After: 18` recovered). Corrective probes on the new revision still showed lists instead of preview for `jain food, gluten free` and `order 10 paneer biryanis` — an open model-quality gap, reported separately from core28.
- Hosted browser journey (two dedicated confirmed accounts): sign in, profile (Bengaluru, veg, peanut, ₹300), Browse 10 restaurants, dosa filter, Rava Upma ×2 ₹572, Genie vague → clarifying question, preview, placed simulated order #CD257AA1 ₹572, Orders timeline, cancel, refresh kept Cancelled, sign out; zero console errors.
- Live MCP SDK client against local `/mcp` with hosted sessions: 8/8 tools, idempotency replay, confirmation replay rejected, invalid args rejected, unauthenticated 401, cross-account cart/order isolation. Deployed `/mcp` and Inspector remain for Gemini. Voice testing was declined.
- See `docs/TASK-16-LIVE-VALIDATION.md`, `docs/EVALUATION-RESULTS.md` and `docs/GEMINI-DEPLOYMENT-HANDOFF.md`.
