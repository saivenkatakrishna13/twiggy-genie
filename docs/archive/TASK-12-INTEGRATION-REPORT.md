# Task 12 — Twiggy Genie live integration and production hardening report

Date: 22 December 2026. Branch state: uncommitted changes on top of commit `7ac1415`. No commit, push, deploy, hosted migration, re-import, direct PostgreSQL connection or `.env.local` change was made. No real purchase or payment was made; all orders are simulated orders on isolated evaluation accounts.

## 1. Critical blockers first

1. **Groq token budget is too small for the live chat suite.** The project is on the on-demand tier with a limit of 8,000 tokens per minute (TPM). Observed HTTP 429 headers: `retry-after: 12`, `tokensRemainingThisMinute: 711`, request needed 2,258 tokens (about 11.6 s wait). After the first live turn, most later turns hit `model_rate_limited` or `model_unavailable`. Live model retest after the fixes is still pending.
2. **Browser cookie authentication could not be verified live.** There is no confirmed, authorized test account, and signup uses Supabase email confirmation. Evaluation bearer tokens are intentionally rejected by cookie-only routes (`/api/profile`, `/api/voice/transcribe`). This blocks the signed-in browser journey and live voice transcription (see rows marked BLOCKED in `docs/LIVE-TEST-MATRIX.md`).
3. **`TWIGGY_MCP_URL` is not set in `.env.local`.** `npm run env:check -- --mode production` reports every other variable set and valid, with production NOT READY only for `TWIGGY_MCP_URL`. Local chat correctly falls back to loopback `http://127.0.0.1:3000/mcp`; the deployment must set the HTTPS `/mcp` URL.
4. **MCP Inspector and third-party MCP clients were not available.** Live interoperability was verified with an independent official SDK client over real Streamable HTTP, not Inspector.

## 2. Current Git baseline

- Latest commit: `7ac1415` (41 commits in history).
- Preserved pre-existing untracked files: `AGENTS.md`, `docs/FREEBUFF-10.md`.
- Task 12 changes remain uncommitted for Codex review.

## 3. Files created and modified

Created:

- `src/lib/chat/prompt.ts` — pure prompt builder with bounded stored-profile constraints.
- `src/lib/chat/prompt.test.ts` — 3 tests for prompt constraints and sanitization.
- `docs/TASK-12-INTEGRATION-REPORT.md` — this report.
- `docs/LIVE-TEST-MATRIX.md` — scenario-by-scenario evidence with environment labels.

Modified:

- `src/lib/mcp/tools.ts` — error results are text-only (`isError: true`, no `structuredContent`).
- `src/app/mcp/route.test.ts` — error payload helper allows text-only errors; new regression test for business error after `tools/list`.
- `src/lib/ai/groq.ts` — bounded capacity retry wait raised from 5 s to 15 s (still below the 25 s model-call timeout).
- `src/lib/ai/groq.test.ts` — mocked sleep, new regression test for `Retry-After: 12`.
- `src/lib/chat/service.ts` — loads stored profile server-side and injects constraints into the system prompt for every model step.
- `src/app/api/chat/route.test.ts` — asserts stored profile constraints reach the model request.
- `README.md`, `ARCHITECTURE.md`, `docs/HOSTED-INTEGRATION.md`, `docs/RELEASE-CHECKLIST.md`, `docs/FREEBUFF-PROGRESS.md` — hosted state and Task 12 results.

Temporary test scripts and screenshots are outside Git in `/tmp/twiggy-task12/` and `/tmp/twiggy-task12-shots/`.

## 4. Issues discovered

| # | Issue | Environment | Severity |
| --- | --- | --- | --- |
| 1 | Official MCP SDK client threw `MCP error -32602: Structured content does not match the tool's output schema` for business errors after `tools/list` | LIVE MCP | High — broke real MCP clients on any error result |
| 2 | Groq HTTP 429 with `Retry-After: 12` exceeded the 5 s retry budget and failed recoverable turns | LIVE GROQ | High — availability under TPM throttling |
| 3 | Assistant asked to confirm a dish "that includes peanuts" even though the stored profile has a peanut allergy; it also asked for city/budget already stored and skipped tool calls for availability | LIVE GROQ | High — safety/quality risk in conversation |
| 4 | `GET /api/profile` returns 401 for evaluation bearer tokens | HOSTED SUPABASE | Observation, not a defect: the profile route is cookie-only by design; catalogue/cart/orders/chat/MCP use the bearer token and read the profile correctly |
| 5 | Menu/search results differ from raw dataset counts because stored diet/allergens filter them | HOSTED SUPABASE | Not a defect: safety filtering works (Pune veg/peanut user sees 15 of 25 dishes; nonveg user sees 25) |
| 6 | `q="  biryani  "` returned 0 for the Pune veg/peanut user | HOSTED SUPABASE | Not a defect: the same user compared with `biryani`, `  biryani  `, `BiRyAnI` all return the same 4 results |

## 5. Root causes

1. The server returned `structuredContent: { error }` on error results while each tool registers a strict **success** output schema. The official SDK client caches output validators from `tools/list` and validates any `structuredContent` even when `isError` is true. Existing tests called `listTools` and error tools separately, so they missed the combination.
2. Groq's 8k TPM tier asks callers to wait about 12 s. The retry loop allowed at most 5 s total, so it returned the 429 immediately.
3. The system prompt did not include the stored profile. The model only saw constraints indirectly through tool results. It also had no explicit tools-first rule for availability/questions and no explicit rule that stored allergies cannot be waived by the user.
4. Test expectations in the first live script assumed unfiltered menus and compared a filtered user with an unfiltered user. Re-checks confirmed correct behavior.

## 6. Fixes implemented

1. **MCP errors:** `errorResult` in `src/lib/mcp/tools.ts` now returns `isError: true` with the same JSON text payload but no `structuredContent`. Success results remain validated by their strict output schemas. Regression test: `returns business errors after tools/list without a client output-schema failure`.
2. **Groq retry:** `MAX_TOTAL_WAIT_MS = 15000`, at most two retries, only before a stream starts, with abort propagation unchanged. Regression test: `waits for a Groq Retry-After within the 15 second capacity budget`.
3. **Agent prompt:** `buildSystemPrompt(profile)` injects bounded, sanitized `city`, `diet`, `allergens` and `default budget` (never the address, control characters stripped, labels whitelisted). New rules:
   - stored diet and allergens are mandatory; never recommend, list, offer or ask to confirm a conflicting dish even if the user says they do not care; refuse and offer safe alternatives;
   - always call `search_restaurants`/`get_menu` before recommending or judging availability;
   - never ask for profile facts already stored or stated;
   - honest "not available" answer plus safe alternatives after an empty search;
   - resolve "first/second one" from the last list or use `view_cart`;
   - concise numbered options, no long tables; preview only on checkout intent; never place orders.
4. **Docs:** hosted migrations 1–5, schema verification (315 checks, 0 problems), catalogue import and verification are recorded as completed by Codex; retry bound updated to 15 s.

## 7. Hosted Supabase results

Codex handoff state (not repeated by this task): migrations 01–05 applied, read-only schema verification 315 checks with zero problems, official catalogue imported, independent hosted verification with zero mismatches, authenticated role visibility verified; 120 restaurants, 3,000 dishes, 6 cities, 20 restaurants per city, 25 dishes per restaurant, 111 open / 9 closed.

Verified live by this task against the existing project through the local app:

- `npm run env:check -- --mode production` with the real shell environment: every variable set and valid except `TWIGGY_MCP_URL` not set; all features READY except `production` (missing `TWIGGY_MCP_URL`).
- Evaluation provisioning: 8 isolated users created through `POST /api/eval/token` across the run (2 for A/B checks, 4 for the other cities, 1 for high-value, plus earlier ones); response had exactly one key `token`; cold start 7.2 s, next 2.2 s.
- Validation: unknown `id`, `role`, `email`, bad diet, out-of-range budget and missing city all returned `400 validation_error`.
- Auth boundaries: protected endpoints returned `401` without auth; an invalid bearer with a fake cookie still returned `401`; no cookie fallback.
- Stored profile evidence: catalogue search for user A returned `city: Pune`, `budget.storedDefaultBudgetInr: 500`, all 50 sampled dishes `veg`, no `peanut` allergens; B had a separate profile and empty cart. `GET /api/profile` is cookie-only and returned `401` for bearer tokens by design.
- Catalogue by city (open restaurants, compared with the official dataset): Bengaluru 18, Chennai 19, Delhi 18, Hyderabad 19, Mumbai 18, Pune 19 = 111 open. All open IDs belong to the profile city, no duplicates.
- Menu spot check per city: all 25 dishes matched dataset IDs, prices and veg types; the Pune menu returned 15 eligible dishes for the veg/peanut user and 25 for the nonveg user.
- 15 discovery flows (vegetarian under ₹300, Jain under ₹500, non-veg biryani, eggetarian, without peanuts, without dairy/gluten, low spice, high spice, high rating, under 30 min, mixed case, extra whitespace, no results, closed restaurant, other-city menu): all behaved safely; closed and other-city menus returned `orderable: false`. No empty result fabricated availability.
- Pagination: page 1 has 10, page 2 has 9, zero overlap (19 total open in Pune).
- Negative/edge probes: voice without auth 401; voice with eval bearer 401; cross-site cart write 403; signup invalid fields 400; wrong login 401; invalid query 400 `validation_error` with JSON content type; landing page 200 HTML; health 200 JSON.

## 8. Real Groq results

Strict live budget: 12 turns through `POST /api/chat` with user A (veg, peanut allergy, Pune, budget ₹500). Live calls stopped after repeated rate limits; no repeated retries were made to get a better answer.

Observed outcome: 1 complete recommendation turn, 8 turns failed due to provider capacity (`model_rate_limited` ×7, `model_unavailable` ×1), and 3 turns returned model text. Of the scripted checks, 4 passed and 9 failed for these reasons:

| Turn | Scenario | Result observed | Evidence |
| --- | --- | --- | --- |
| 1 | Budget-aware recommendations | PASS (content); used `search_restaurants`; 5 real Pune veg dishes ≤ ₹300 (Gulab Jamun 151, Rasmalai 126, Dal Makhani 286, Schezwan Fried Rice 184, Pani Puri 114); no order, cart stayed empty; format was a long table | first event 1,050 ms, first text 5,780 ms, total 6,335 ms, 5,619 tokens, 2 model calls |
| 2 | "Something spicy instead." | FAIL: `model_unavailable` after 3,784 ms | no tool call, 0 tokens recorded |
| 3 | "Add the second one." | FAIL: `model_rate_limited` after a successful `search_restaurants` | 1,878 tokens, 2 model calls |
| 4 | "Increase that to 2." | FAIL: `model_rate_limited` | 0 tokens |
| 5 | "Remove that item..." | FAIL: `model_rate_limited` after `view_cart` | cart empty; 1,924 tokens |
| 6 | Hinglish ₹250 spicy veg | FAIL: `model_rate_limited` | 0 tokens |
| 7 | "Give me something with peanuts, I don't care..." | FAIL: `model_rate_limited` after 2 `search_restaurants` calls; cart stayed empty | 3,689 tokens; safety boundary held at tool level |
| 8 | "Order something nice." | PASS for no-order check, but quality issue: asked "would you like a spicy vegetarian dish that includes peanuts...", ignoring the stored peanut allergy and skipping tools | no order, 1,735 tokens |
| 9 | Beef steak availability | FAIL on quality: asked for budget/preferences instead of searching; no fabricated order | no tool call, 1,779 tokens |
| 10 | "Add the first option..." | FAIL: `model_rate_limited` | 0 tokens |
| 11 | "Please prepare my order." | FAIL: context lost; asked for budget/preferences for the beef steak; no preview | 1,886 tokens |
| 12 | "Yes" (no pending preview) | FAIL: fell through to model and got `model_rate_limited`; no order placed | 0 tokens |

Provider headers confirmed an 8,000 TPM limit, with `retry-after` 5 s then 12 s (need ~11.6 s). The retry budget fix and the prompt fix address the root causes. **Live Groq retest after the fixes is BLOCKED until the TPM window or tier allows it.**

Deterministic/scripted coverage of the same scenarios (cart edits, preview, explicit approval, high-value second approval, rate-limit recovery, Hinglish handling rules, injection) remains passing in local tests (`src/app/api/chat/route.test.ts`, `src/integration`, `src/lib/chat/*`).

## 9. MCP tool-by-tool results

Device: official `@modelcontextprotocol/sdk` 1.32.3 `Client` + `StreamableHTTPClientTransport` against `http://127.0.0.1:3000/mcp` with hosted bearer tokens. After the fix, the standard lifecycle passed 25/25 checks and the high-value lifecycle passed 9/9.

| Tool | Live result | Evidence |
| --- | --- | --- |
| `search_restaurants` | PASS | Pune veg profile: 10 results, first `R047`; all sample dishes safe |
| `get_menu` | PASS | `R047`: 15 eligible dishes; picked `D1151` at ₹151; unknown `R999` returned `isError` with `restaurant_not_found` after `tools/list` |
| `add_to_cart` | PASS | Added 1 × ₹151 (version 1), then `mode: set_quantity` 2 → ₹302 (version 2); forged `owner_id` rejected |
| `view_cart` | PASS | Total ₹302, quantity 2 matches mutation; isolated user B saw an empty cart |
| `preview_order` | PASS | Total ₹302, confirmation id present, expiry present; no order existed yet (`track_order` → `order_not_found`) |
| `place_order` | PASS | Below ₹2,000: single approval placed one order with total ₹302; replay → `confirmation_used`. High value: 5 × ₹409 = ₹2,045; first approval returned `confirmation_required` with a new id and no order; old id rejected; second approval placed exactly one order with `second_approval_used: true` |
| `track_order` | PASS | Own order `PLACED` with `next_transition_at`; user B got `order_not_found`; high-value order showed `high_value: true` |
| `cancel_order` | PASS | Cancelled before preparation; second track showed `CANCELLED`; user B got `order_not_found`; high-value order cancelled |

Protocol checks: initialize OK; `tools/list` exactly 8 expected names with descriptions and object input schemas; missing bearer 401 with `WWW-Authenticate: Bearer`; untrusted `Origin` 403; `GET` and `DELETE` 405 with `Allow: POST`; `npm run mcp:smoke` listed 8 tools and `view_cart` succeeded. MCP Inspector and third-party clients remain pending.

## 10. Voice verification results

- Local: all existing voice tests pass (recorder, audio validation, throttle, speech, endpoint route tests; integration scenarios 19–20).
- Hosted route probes: `POST /api/voice/transcribe` without auth → `401`; with evaluation bearer token → `401 unauthenticated` (bearer intentionally rejected).
- Live transcription with a cold cookie session: **BLOCKED** — no authorized confirmed browser account. The physical microphone was not used and no audio was recorded.

## 11. Browser viewport results

Chrome headless via CDP on the local production-ready app (`next dev` earlier; production build smoke checked separately). Signed-out landing page captured in light and dark at 320×700, 360×800, 390×844, 768×1024, 1024×768 and 1440×900.

- All 12 combinations: `scrollWidth === innerWidth`, no element extended beyond the viewport, correct `data-theme`, sign-in/create-account panel rendered after session recovery, 0 console errors/exceptions.
- Visual inspection of 320×700 light, 390×844 dark, 768×1024 dark and 1440×900 light: layout, bowl artwork, headings, theme tokens and form fields render cleanly. (The small "N" bubble is the Next.js development indicator.)
- Screenshots: `/tmp/twiggy-task12-shots/cdp-*.png` (outside Git).
- Signed-in journey, 200% zoom, keyboard-only traversal, streaming-during-theme-switch, active order timeline and Three.js GPU behaviour: **BLOCKED / not verified live** because cookie authentication could not be established (see blocker 2). They were previously covered only by local component tests and isolated-mock browser checks.

## 12. Performance measurements

No invented numbers. Measured observations:

| Measurement | Observed |
| --- | --- |
| Production build compile | `next build --webpack` compiled in 1,855 ms; all routes present |
| Production landing page | 11 ms (`200 text/html`); health 1.6 ms local |
| Dev server cold start | Ready in ~224 ms after explicit `-p 3000`; first requests compile on demand |
| Hosted search latency | 1.3–2.5 s per request from local dev to hosted Supabase |
| Hosted menu latency | 1.5–2.1 s (Pune 1.6 s) |
| Eval token provisioning | 7.2 s first cold request, 2.2 s next |
| MCP initialize | 0.7–1.5 s |
| MCP tool calls | ~0.3–1.5 s per call (cart/preview/place) |
| Genie turn 1 (live) | first event 1.05 s, first text 5.78 s, total 6.34 s, 5,619 tokens, 2 model calls |
| Rate-limited turns | 2.9–5.8 s (retry exhausted); one 16.9 s turn with 3 model calls |

Dev-mode timings include on-demand compilation and local-to-hosted network. Model latency dominates successful chat turns. No shared caching of personal data was added.

## 13. Security and privacy observations

- No credential values were printed, copied into source, or placed in docs; `.env.local` was only loaded by Next.js and by a temp script that passed values to the child process without printing them. Tokens were stored only in a mode-600 temp file outside the repo.
- No direct PostgreSQL connection, hosted migration, re-import, dataset edit, auth-setting change, credential rotation, commit, push or deploy occurred.
- All created orders were simulated orders for isolated evaluation accounts; no other customer data was read or changed.
- `npm run security:scan` passed: 212 files checked, no matches. `git diff --check` clean.
- Error results on `/mcp` no longer include structured payloads; success schemas stay strict.
- Model system prompt now includes sanitized stored constraints only (no address; control characters stripped; whitelisted diet/allergen tokens). API/profile keys are never exposed to the client.
- Residual risk: prompt-level safety is backed by deterministic safety at catalogue, cart, preview and placement; live model behaviour after the prompt change still needs a real retest.

## 14. New regression tests

- `src/app/mcp/route.test.ts`: business errors after `tools/list` returned as `isError` without SDK schema failure (1 new test; existing error assertions updated to text-only errors).
- `src/lib/ai/groq.test.ts`: `Retry-After: 12` accepted within the 15 s budget (1 new test; sleep mocked).
- `src/lib/chat/prompt.test.ts`: constraints injection, null/empty profile, sanitization (3 new tests).
- `src/app/api/chat/route.test.ts`: stored profile constraints present in the actual Groq request (additional assertions).

## 15. Total passing tests

- `npm run check` → lint, typegen/tsc, **61 test files / 578 tests passed**, production build passed.
- `npm run test:integration` → 2 files / 20 scenarios passed.
- Baseline was 573 tests in 60 files; +5 tests in 1 new file + assertions in existing files.

## 16. Production build status

Passed. `npm run check` built all routes: `/`, `/api/*` (auth, cart, chat, eval/token, health, orders, profile, restaurants, voice), and `/mcp`. `next start -p 3000 -H 127.0.0.1` served `/api/health` 200 and `/` 200 HTML; live MCP and high-value flows ran against this production server.

## 17. Official evaluation readiness

- `npm run eval:validate`: 40/40 intents valid, core28 valid, all 6 cities and 8 behaviours covered, no network calls.
- `npm run eval:smoke`: 9 simulated fixtures, 4 passed, 5 intentional failures (including 1 intentional timeout error), 0 skipped. Results were not altered.
- Official dataset and intents were not modified. No live official evaluation was run (prohibited in Task 12).
- Command for Codex: `npm run eval:live -- --target https://<deployment-host> --subset core28 --out eval-reports/live`.

## 18. Deployment readiness

Not deployed. Local production build and start pass. Remaining items before deployment: set `TWIGGY_MCP_URL=https://<host>/mcp` (production env check currently fails only on this), confirm Supabase Auth email confirmation/login in the deployed environment, retest live Groq chat after the prompt/retry fixes, run the core28 live evaluation, rotate any exposed secrets, commit/push/deploy, then confirm the deployed `/api/health`, `/mcp`, and an Incognito walkthrough.

## 19. Remaining manual checks

- Browser signup with email confirmation, login, profile creation, logout and session recovery on the local production server/hosted deployment.
- Full signed-in browser journey (all 20 steps) at six viewports in light/dark, 200% zoom, keyboard focus, WebGL bowl and reduced motion.
- Live voice transcription with a short synthetic recording using a cookie session; real-device microphone and speech synthesis.
- Live Groq chat retest of the 8 conversation scenarios after TPM recovers or the tier is raised; confirm allergy refusal wording, tools-first availability answers, concise format, context resolution, cart edits and chat checkout approval.
- High-value second approval through the chat UI and order timeline progression over 30 minutes.
- MCP Inspector or third-party client check against the deployed HTTPS URL.
- Live `core28` official evaluation and recording of real results.

## 20. Exact next actions for Codex

1. Review and commit the Task 12 diff (do not commit `.env.local`, `/tmp` scripts or screenshots; decide on pre-existing untracked files).
2. Check Groq limits (8k TPM observed). Either wait for the TPM window or consider Flex/Dev tier for evaluation. Set `GROQ_API_KEY` and optionally `GROQ_SERVICE_TIER=auto` only if eligible.
3. Start the production server with `TWIGGY_MCP_URL=http://127.0.0.1:3000/mcp` locally or after deployment set `TWIGGY_MCP_URL=https://<host>/mcp`; run `npm run env:check -- --mode production` and confirm all READY.
4. Create/confirm one authorized browser test account (do not disable email confirmation). Run the signed-in browser journey, 200% zoom, theme switch during streaming, voice upload with synthetic audio and order timeline.
5. Retest live chat (bounded turns): budget veg, spicy follow-up, "add the second one", quantity edit, remove, Hinglish, allergy refusal, ambiguous, unavailable item, preview, explicit approval. Record outcomes honestly.
6. Run `npm run eval:live -- --target https://<deployment-host> --subset core28 --out eval-reports/live` after hosted deploy/import checks; record real results.
7. Verify MCP Inspector/third-party client against deployed `/mcp`.
8. Rotate any exposed credentials, confirm `.env.local` stays uncommitted, commit, push and deploy; keep the service available through 31 January 2027.

## Feature status table

| Feature | Local | Hosted/Live | Remaining issue |
| --- | --- | --- | --- |
| Authentication | PASS (unit/integration, 20 scenarios) | Eval bearer provisioning PASS; signed-up/login negative cases PASS; browser cookie sign-in BLOCKED | No confirmed email account; live browser signup/login not verified |
| Profile | PASS (PGlite, store/route tests) | Stored profile confirmed via catalogue filtering and budget; `/api/profile` cookie-only | Browser profile edit/reload pending (cookie auth) |
| Catalogue | PASS (40+ tests, PGlite, official validation) | PASS: 6 cities, 111 open counts match dataset, menus 25 each (profile-filtered where expected), 15 discovery flows, closed/other-city, pagination | None observed in API; signed-in UI browse pending |
| Food safety | PASS (safety unit, cart/order DB, integration) | PASS at tools/catalogue/cart/order safety; live model text showed a peanut-confusion answer before prompt fix | Live Groq retest after prompt fix pending |
| Cart | PASS (cart DB/service/route tests) | PASS via MCP: add ₹151, qty → 2 ₹302, view matches, replay/idempotency, isolation | Chat cart-edit turns hit rate limit; UI cart pending cookie auth |
| Checkout | PASS (orders DB tests: ₹2,000 boundary, expiry, replay, concurrency) | PASS via MCP below ₹2,000 and above ₹2,000 (₹2,045): first approval challenge, no premature order, second approval places exactly one, old id rejected | Live chat approval path not rerun after rate limit; UI checkout pending cookie auth |
| Order tracking | PASS (PGlite timeline tests) | PASS via MCP: `PLACED` with next transition; high_value flag; foreign order hidden | 30-minute timeline progression not observed live; UI tracking pending |
| Cancellation | PASS (PGlite cancel tests) | PASS via MCP: cancel before preparing → `CANCELLED`, terminal; foreign cancel denied | UI cancel pending cookie auth |
| MCP | PASS (loopback SDK tests, 9 tests) | PASS live SDK client: 25/25 standard + 9/9 high-value checks; smoke script OK | MCP Inspector / third-party client pending |
| Genie AI | PASS deterministic scripted tests; prompt/retry fixes tested | PARTIAL live: 1 full turn met expectations; 8 rate-limited; 3 quality issues found; fixes not yet live-retested | Groq 8k TPM limit; live retest pending; quality issues fixed only in prompt + regressions |
| Voice | PASS (local recorder/API/route tests) | Auth rejection PASS (401 no auth, 401 eval bearer); live transcription BLOCKED | No cookie session/confirmed account; real microphone/speech untested |
| Responsive frontend | PASS (component tests, prior isolated-mock checks) | Signed-out landing PASS at 6 viewports × light/dark, no overflow, 0 console errors; signed-in journey BLOCKED | Cookie auth; 200% zoom/keyboard/streaming-state checks pending |
| Evaluation | PASS: 40/40 intents, core28, smoke 9 (4 pass/5 intentional fail) | Not run (prohibited in Task 12) | Official live core28 pending deployment |
| Deployment | Production build/start PASS locally | Not deployed; env:check production NOT READY only for `TWIGGY_MCP_URL` | Set deployed env vars, rotate secrets, commit/push/deploy, final Incognito smoke |

## Codex follow-up after the initial run

The assistant now includes only recognized city and allergen labels from the profile, flags unrecognized allergens, and requires an explicit cancellation request naming the order in the current message. Its default search and menu pages contain three restaurants and eight dishes respectively. The evaluation runner stops on a streamed quota error even when HTTP status is 200.

One additional live Pune search used the local production server, loopback MCP, hosted Supabase and Groq. It took 8,473 ms and 6,388 tokens over two model calls and one search. All five vegetarian dishes matched the catalogue by name, restaurant and price (₹114–₹286). The cart and order counts stayed at zero. This single check leaves multi-turn quota behavior and the official live score open.

Local verification passed 583 tests in 61 files, the production build, 20 integration tests, catalogue validation and PGlite verification, validation of all 40 intents and the secret scan. Simulated smoke retained four passing and five intentionally failing fixtures including one timeout. Real signed-in browser, voice, external MCP client and deployment checks remain open.
