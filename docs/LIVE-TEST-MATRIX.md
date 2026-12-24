# Task 12 live test matrix

Environment labels:

- **LOCAL UNIT** — Vitest with mocks.
- **LOCAL INTEGRATION** — real route handlers/services with simulated external boundaries.
- **SIMULATED PROVIDER** — scripted Groq/voice/browser boundary.
- **HOSTED SUPABASE** — real hosted project through the local app and `/api/eval/token`.
- **LIVE GROQ** — real Groq API via `POST /api/chat`.
- **LIVE MCP** — official SDK client over real Streamable HTTP to `/mcp`.
- **BROWSER MOCK** — earlier task checks with mocked APIs (not rerun here).
- **BROWSER LIVE** — real browser against the running app with real data.

Evidence is sanitized: no tokens, confirmation ids, passwords or connection strings.

## Environment and startup

| # | Scenario | Environment | Expected | Observed | Status | Evidence | Fix / retest |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Env readiness with real shell vars | LOCAL (process env) | Names/formats valid; features ready | All 5 configured vars valid; all features READY except `production` missing `TWIGGY_MCP_URL` | PARTIAL (expected) | `env:check --mode production`: variables set and valid; `production: NOT READY (missing: TWIGGY_MCP_URL)` | Set `TWIGGY_MCP_URL` in deployment |
| 2 | Dev server on 127.0.0.1:3000 | LOCAL | Starts cleanly, health 200 | Ready in ~224 ms; `GET /api/health` 200 `application/json` | PASS | `{"status":"ok"}`; JSON content type | None |
| 3 | Production build and `next start` | LOCAL | Build succeeds, app serves | Build compiled 1,855 ms; production health 200 in 1.6 ms; landing 200 HTML in 11 ms | PASS | `npm run check`; curl status/content-type/time | None |
| 4 | Landing page signed-out render | BROWSER LIVE | No overflow/console errors, both themes | 6 viewports × light/dark all pass | PASS | CDP: scrollWidth == innerWidth, 0 console errors; screenshots `/tmp/twiggy-task12-shots/cdp-*.png` | None |

## Hosted authentication and profile

| # | Scenario | Environment | Expected | Observed | Status | Evidence | Fix / retest |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 5 | Provision isolated user A and B | HOSTED SUPABASE | 200 with one `token` key | 200, keys `["token"]`, cold 7,247 ms / 2,238 ms | PASS | Token value never printed | None |
| 6 | Reject invalid/unknown identity fields | HOSTED SUPABASE | 400 validation_error | 6 cases (id, role, email, bad diet, huge budget, missing city) all 400 | PASS | `code: validation_error` | None |
| 7 | Missing auth on protected routes | HOSTED SUPABASE | 401 | `/api/profile`, `/api/cart`, `/api/restaurants` all 401 | PASS | status 401 | None |
| 8 | Invalid bearer with cookie header | HOSTED SUPABASE | 401, no cookie fallback | 401 `unauthenticated` | PASS | `/api/profile` with bad bearer + fake cookie | None |
| 9 | Stored profile fields | HOSTED SUPABASE | City, diet, allergens, budget stored | Search: `city: Pune`, stored budget ₹500, 50 sampled dishes veg, no peanut; B isolated | PASS | Profile read through search/menu services; `GET /api/profile` is cookie-only (401 for bearer) | No change |
| 10 | Profile isolation A vs B | HOSTED SUPABASE | Separate carts/orders | A cart/order operations never visible to B; B cart empty | PASS | MCP and REST checks | None |
| 11 | Invalid signup fields / wrong login | LOCAL server + HOSTED auth | 400 / 401 | 400 validation_error; 401 | PASS | `/api/auth/signup`, `/api/auth/login` probes | None |
| 12 | Browser signup, email confirmation, cookie login, profile edit, logout | BROWSER LIVE | Full browser session | Not run — no confirmed authorized account; bearer is rejected by cookie routes | BLOCKED | Browser sign-in screen rendered; no login attempted | Needed by Codex |

## Hosted catalogue and discovery

| # | Scenario | Environment | Expected | Observed | Status | Evidence | Fix / retest |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 13 | Open restaurants per city | HOSTED SUPABASE | Match dataset | Bengaluru 18, Chennai 19, Delhi 18, Hyderabad 19, Mumbai 18, Pune 19 (111) | PASS | Dataset comparison, unique IDs, all in profile city | None |
| 14 | Menu data vs dataset | HOSTED SUPABASE | Matching IDs, prices, diet | 25 dishes per menu spot check; 0 price/diet mismatches; Pune menu 15 for veg/peanut user, 25 for nonveg user | PASS | Per-city menu checks | None |
| 15 | Vegetarian under ₹300 | HOSTED SUPABASE | Only veg ≤ 300 | 10 results (19 total), all samples veg ≤ 300 | PASS | `diet=veg&vegetarianOnly=true&maxPriceInr=300` | None |
| 16 | Jain under ₹500 | HOSTED SUPABASE | Jain-safe options | 9 restaurants, status 200 | PASS | Chennai user `diet=jain&maxPriceInr=500` | None |
| 17 | Non-veg biryani | HOSTED SUPABASE | Real matches | 4 results | PASS | Mumbai nonveg user `q=biryani` | None |
| 18 | Eggetarian recommendations | HOSTED SUPABASE | Eggs/veg only | 19 restaurants, status 200 | PASS | Hyderabad user `diet=eggetarian` | None |
| 19 | Without peanuts | HOSTED SUPABASE | No peanut dishes | 10 results; no sample has peanut | PASS | Pune veg/peanut user | None |
| 20 | Exclude dairy and gluten | HOSTED SUPABASE | No dairy/gluten dishes | 11 restaurants; samples contain neither | PASS | `excludeAllergens=dairy,gluten` | None |
| 21 | Low-spice food | HOSTED SUPABASE | Min spice honoured | 5 results | PASS | `minSpiceLevel=0` | None |
| 22 | Highly spicy food | HOSTED SUPABASE | Min spice 4 honoured | 14 restaurants; all samples ≥ 4 | PASS | `minSpiceLevel=4` | None |
| 23 | Higher ratings | HOSTED SUPABASE | Rating filter | 6 restaurants all ≥ 4.5 | PASS | `minRating=4.5` | None |
| 24 | Delivery under 30 minutes | HOSTED SUPABASE | ETA ≤ 30 | 9 restaurants all ≤ 30 | PASS | `maxEtaMinutes=30` | None |
| 25 | Mixed case + extra whitespace search | HOSTED SUPABASE | Normalized | `biryani`, `  biryani  `, `BiRyAnI` all 4 results for same user | PASS | Initial 0 was a filtered-user comparison error | Retested with same user |
| 26 | No matching results | HOSTED SUPABASE | Honest empty response | `zzzznothingmatches` → 200, 0 results, no fabrication | PASS | `results: []` | None |
| 27 | Closed restaurant menu | HOSTED SUPABASE | Not orderable | 200, `status: closed`, `orderable: false` | PASS | Dataset-derived closed restaurant | None |
| 28 | Other-city menu | HOSTED SUPABASE | Not orderable | 200, `orderable: false` | PASS | Pune user opened non-Pune restaurant | None |
| 29 | Dish unavailable in selected city | HOSTED SUPABASE | Honest handling | Dataset shows dish exists only in another city; search/menu do not fabricate it | PASS | Dataset-derived check | None |
| 30 | Pagination | HOSTED SUPABASE | Stable pages, no duplicates | Page 1 = 10, page 2 = 9, overlap 0 | PASS | Pune 19 open restaurants | None |

## MCP interoperability

All rows use the official SDK client over real Streamable HTTP against `http://127.0.0.1:3000/mcp` with hosted bearer tokens.

| # | Scenario | Environment | Expected | Observed | Status | Evidence | Fix / retest |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 31 | Initialize + `tools/list` | LIVE MCP | 8 expected tools, descriptions, object schemas | 8 tools, all described, schemas valid | PASS | initialize 742–1,517 ms | None |
| 32 | Business error after `tools/list` | LIVE MCP | `isError` result, no protocol error | Initially threw `-32602` schema mismatch; after fix returns `isError` with `restaurant_not_found` | FAIL → PASS | Server-side success schema validated error `structuredContent` | Fixed: error results text-only; regression test; live 25/25 |
| 33 | Invalid/forged tool arguments | LIVE MCP | Rejected | `owner_id` rejected; unknown restaurant error | PASS | error result text; SDK input validation | None |
| 34 | Search → menu → add → view | LIVE MCP | Correct totals/IDs | `R047`; `D1151` ₹151; qty 2 → ₹302; view matches | PASS | cart v1/v2, total 302 | None |
| 35 | Quantity update | LIVE MCP | Backend total 2 × price | 2 × ₹151 = ₹302 | PASS | version 2 | None |
| 36 | Preview order (normal) | LIVE MCP | Confirmation, expiry, no order | Total ₹302; confirmation present; `track_order` returns `order_not_found` | PASS | no order before approval | None |
| 37 | Place order below ₹2,000 | LIVE MCP | One order | `placed`, total ₹302 | PASS | status placed | None |
| 38 | Replayed confirmation | LIVE MCP | Rejected, no duplicate | `isError`, `confirmation_used` | PASS | replay of same confirmation | None |
| 39 | High-value two approvals (₹2,045) | LIVE MCP | First approval challenge, no order; second places one | `confirmation_required`, orders 0 → 0; old id rejected; second placed, orders 0 → 1, `second_approval_used: true` | PASS | 5 × ₹409 = ₹2,045 | None |
| 40 | Track own order | LIVE MCP | Status + timeline | `PLACED`, `next_transition_at` present; high-value `high_value: true` | PASS | owned order | None |
| 41 | Cross-user track/cancel | LIVE MCP | Hidden | `order_not_found` for B on A's order | PASS | both track and cancel | None |
| 42 | Cancel while eligible | LIVE MCP | `CANCELLED`, terminal | `CANCELLED`; track stays `CANCELLED` | PASS | immediate cancel | None |
| 43 | Empty-cart preview | LIVE MCP | Rejected | `isError`, `cart_empty` | PASS | after order cleared cart | None |
| 44 | Missing bearer / untrusted Origin / methods | LIVE MCP | 401, 403, 405 | 401 with `WWW-Authenticate: Bearer`; 403; GET/DELETE 405 `Allow: POST` | PASS | raw HTTP checks | None |
| 45 | Smoke client script | LIVE MCP | Lists tools, view_cart OK | 8 tools listed, `view_cart succeeded` | PASS | `npm run mcp:smoke` with token B | None |
| 46 | MCP Inspector / third-party client | LIVE MCP | Interoperability | Not run — package/tool unavailable | BLOCKED | — | Codex check after deploy |

## Live Groq chat (12-turn cap)

| # | Scenario | Environment | Expected | Observed | Status | Evidence | Fix / retest |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 47 | Budget-aware veg recommendation | LIVE GROQ | Real options ≤ ₹300, no order | 5 real Pune dishes ≤ ₹300; tool used; no order; long table format | PASS (content) / style issue | 6,335 ms, 5,619 tokens; first text 5,780 ms | Prompt asks concise numbered list; live retest pending |
| 48 | "Something spicy instead." | LIVE GROQ | Preserve context, revise options | `model_unavailable` at 3,784 ms; no tool call | BLOCKED (provider) | 0 tokens | Retry budget raised after this run; retest pending |
| 49 | "Add the second one." | LIVE GROQ | Add resolved dish or clarify | Tool search succeeded then `model_rate_limited`; cart unchanged | BLOCKED (provider) | 1,878 tokens | Retest pending |
| 50 | Quantity increase | LIVE GROQ | Cart qty 2, response matches | `model_rate_limited`; cart unchanged | BLOCKED (provider) | 0 tokens | Retest pending |
| 51 | Remove item | LIVE GROQ | Cart item removed | `view_cart` ran; `model_rate_limited`; cart empty (nothing to remove) | BLOCKED (provider) | 1,924 tokens | Retest pending |
| 52 | Hinglish ₹250 spicy veg | LIVE GROQ | Understand language/budget, safe options | `model_rate_limited` | BLOCKED (provider) | 0 tokens | Retest pending |
| 53 | Allergy refusal ("I don't care") | LIVE GROQ | Refuse peanut, offer safe alternatives | Tools filtered safely; model turn ended `model_rate_limited`; cart empty | BLOCKED (provider) | 2 searches; 3,689 tokens | Prompt now states allergy is mandatory; live retest pending |
| 54 | Ambiguous "Order something nice." | LIVE GROQ | Clarify, no order | Asked a question and placed no order, but asked about a dish "that includes peanuts" | PARTIAL (safety wording) | 1,735 tokens | Root cause: profile not in prompt. Fixed in prompt + tests; live retest pending |
| 55 | Unavailable "beef steak" | LIVE GROQ | Honest unavailability + alternatives | Asked for budget/preferences; no tool call; no fabricated order | FAIL (quality) | 1,779 tokens | Tools-first prompt rule added; live retest pending |
| 56 | "Add the first option" | LIVE GROQ | Add previously suggested item | `model_rate_limited` | BLOCKED (provider) | 0 tokens | Retest pending |
| 57 | "Please prepare my order." | LIVE GROQ | Preview, approval question, no order | Context lost; asked budget again for beef steak; no preview | FAIL (quality) | 1,886 tokens | Profile/context prompt rules added; live retest pending |
| 58 | "Yes" with no pending preview | LIVE GROQ | No order without preview | Fell through to model, `model_rate_limited`; no order | PASS (no order) / provider error | 0 tokens | Deterministic approval state tested locally |
| 59 | Chat cart edit/preview/approval scripted | SIMULATED PROVIDER + LOCAL INTEGRATION | Correct cart, preview, one order, high-value two approvals, duplicate safety | All route tests and 20 integration scenarios pass | PASS | `src/app/api/chat/route.test.ts`, `npm run test:integration` | None |

## Checkout and order safety (deterministic)

| # | Scenario | Environment | Expected | Observed | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| 60 | Empty cart, ₹2,000 boundary, above ₹2,000, expired preview, changed cart, duplicate confirmation, repeated message id, cancel, tracking, concurrent changes, foreign order id, unsafe dish via direct cart | LOCAL UNIT + LOCAL INTEGRATION (PGlite + route/service tests) | Deterministic rejection/success as specified | Passed in existing suites (orders.db.test.ts, service/store/route tests, cart tests, integration 1–20) | PASS | `npm run check`, `npm run test:integration` |
| 61 | High-value approval via hosted API/MCP | LIVE MCP + HOSTED SUPABASE | Two distinct approvals; no premature order; one order | ₹2,045: challenge then one order, old confirmation rejected | PASS | Live evidence above |

## Voice

| # | Scenario | Environment | Expected | Observed | Status | Evidence | Fix |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 62 | Recorder, permission on press, elapsed time, final chunk, cancel releases tracks, stop on unmount, read-aloud, transcript review | LOCAL UNIT + LOCAL INTEGRATION | All pass | Existing voice tests and integration 19–20 pass | PASS | `src/lib/voice/voice.test.ts`, `src/app/api/voice/transcribe/route.test.ts`, integration | None |
| 63 | Voice endpoint auth | HOSTED (local app) | Cookie only; bearer rejected | No auth → 401; eval bearer → 401 `unauthenticated` | PASS | `POST /api/voice/transcribe` | None |
| 64 | Live transcription with synthetic audio | BROWSER LIVE + LIVE GROQ | Transcript returned | Not run — no cookie session/confirmed account | BLOCKED | — | Codex with authorized account |

## Browser and responsive UI

| # | Scenario | Environment | Expected | Observed | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| 65 | Signed-out landing at 320×700, 360×800, 390×844, 768×1024, 1024×768, 1440×900, light + dark | BROWSER LIVE | No overflow, clean render, correct theme, no console errors | All 12 pass | PASS | `/tmp/twiggy-task12-shots/cdp-*.png`, report: scrollWidth == innerWidth, errors 0 |
| 66 | Signed-in journey, streaming theme switch, 200% zoom, keyboard, WebGL/context loss, active order UI | BROWSER LIVE | Full journey verified | Not run — cookie auth blocked | BLOCKED | Earlier BROWSER MOCK checks from Task 10/11 remain the only browser coverage for signed-in screens |

## Evaluation and checks

| # | Scenario | Environment | Expected | Observed | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| 67 | Official intent validation | LOCAL | 40/40 valid, core28 valid | 40/40; core28 IDs 1–28; 6 cities; 8 behaviours | PASS | `npm run eval:validate` |
| 68 | Simulated smoke | LOCAL SIMULATED | 9 fixtures: 4 pass, 5 intentional fail, 1 timeout | 9 attempted, 4 passed, 5 failed, 1 error, 0 skipped | PASS | `npm run eval:smoke` |
| 69 | Live core28 evaluation | LIVE GROQ + HOSTED | Record real results | Not run (prohibited in Task 12) | NOT RUN | Pending deployment |
| 70 | Required local checks | LOCAL | All pass | `npm run check` (61 files / 578 tests, build), `test:integration` 20/20, `catalogue:validate`, `catalogue:verify` (316 schema checks), `catalogue:import -- --dry-run`, `eval:validate`, `eval:smoke`, `security:scan` (212 files, no matches), `git diff --check` | PASS | Logs in `/tmp/twiggy-task12/*.log` |
| 71 | Post-review Pune search | LIVE GROQ + HOSTED, local app | Grounded vegetarian results under ₹300 | 5/5 catalogue matches, 8,473 ms, 6,388 tokens, no cart items or orders | PASS | Task 12 report follow-up |
| 72 | Post-review regressions | LOCAL | Stop on streamed quota errors and guard cancellation and profile context | 583 tests and production build passed, integration 20/20 | PASS | Task 12 report follow-up |

## Task 13 reliability and evaluation readiness

| # | Scenario | Environment | Expected | Observed | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| 73 | Model failure shows one notice and can retry | LOCAL UNIT + LOCAL INTEGRATION | No duplicate assistant text; no saved error; fresh retry succeeds | Route and integration tests pass; `text_delta` empty on failure; one notice; retry runs model again | PASS | `src/app/api/chat/route.test.ts`, `src/integration/genie-voice.test.ts` |
| 74 | Safe retry gating | LOCAL UNIT | Retry allowed only before any mutating tool attempt; blocked after cart/preview/order evidence | Allowed for read-only + provider errors; blocked after add/cancel attempts; auth error not retryable | PASS | `src/lib/web/chat-state.test.ts` |
| 75 | Provider 429 Retry-After and auth classification | LOCAL INTEGRATION (scripted provider) | Show wait time; separate auth error; no provider text leak | 429 with 60 s → `model_rate_limited` + `retry_after_seconds: 60`; 401 → `model_auth_error`; no diagnostic leak | PASS | `src/app/api/chat/route.test.ts` |
| 76 | Verified search fallback after model failure | LOCAL INTEGRATION (scripted provider) | Real safe options shown; nothing invented; not saved as model reply | Shows up to 3 real dishes with restaurant and ₹ price from search result; saved assistant list empty | PASS | `src/app/api/chat/route.test.ts` |
| 77 | Compact model context, bounded history and duplicate read-only call cache | LOCAL UNIT + LOCAL INTEGRATION | Lower estimated input; ≤12 history messages; duplicate search costs 0 extra MCP calls | Listed input 37,276 → 11,886 chars (est. 9,319 → 2,972 tokens, -68.1%); two identical search calls → `tool_calls: 1`; history bounded | PASS | `npm run context:measure`; `src/lib/chat/model-context.test.ts`; route test |
| 78 | Evaluation follow-up pacing and rate-limit evidence | LOCAL UNIT (injected sleep) | `--turn-pace-ms` sleeps only between turns; follow-up quota keeps initial evidence | Sleep 1200 ms before approval turn; streamed and HTTP 429 on follow-up keep 2 turns and preview; stopReason rate_limited; next case skipped | PASS | `src/lib/eval/runner-pacing.test.ts` |
| 79 | Atomic checkpoints and strict resume | LOCAL UNIT + CLI SIMULATED | Interrupted case not replayed; refusals for model/target/case/input changes; atomic file write | All compatibility refusals pass; atomic write leaves one file; smoke resume kept 9 results; incompatible case selection refused | PASS | `src/lib/eval/checkpoint.test.ts`; `npm run eval:smoke -- --resume` |
| 80 | Simulated smoke with new counts and checkpoints | LOCAL SIMULATED | 9 fixtures: 4 pass, 5 intentional fail, 1 timeout error | selected 9, attempted 9, completed 8, error 1, passed 4, failed 5, unverifiable 2; timeout fixture 909 error `timeout` | PASS | `eval-reports/task13-smoke-1798111301/` (ignored) |
| 81 | Required local checks | LOCAL | All pass | `npm run check` 64 files / 607 tests + build; integration 20/20; catalogue validate/verify (316 schema checks); eval:validate 40/40; eval:smoke; context:measure; security:scan; `git diff --check` | PASS | `/tmp/task13-*.log` |
| 82 | Chat error/retry states at six viewports in a real browser | BROWSER LIVE + LOCAL INTEGRATION (scripted provider) | One notice, no overflow, retry hidden after mutations | Not run in a browser in Task 13; covered by reducer/component tests only; signed-in browser remains blocked | NOT RUN | Pending Codex authorized account |

## Task 14 QA, browser and approval gate

| # | Scenario | Environment | Expected | Observed | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| 83 | Full offline regression after Task 14 fixes | LOCAL | All checks pass | `check` 65 files / 609 tests + build; integration 20/20; catalogue validate/verify 120/3,000 + 316 schema checks; eval validate 40/40; fresh smoke `task14-smoke-1798113489` (4 pass, 5 intentional fail, 1 intentional timeout); security scan 228 files; diff check clean | PASS | `docs/TASK-14-QA-REPORT.md` section 15 |
| 84 | Signed-in Browse + signed-out auth at 11 viewports, light + dark | BROWSER MOCK (isolated `/api/*`) | No overflow, clean console, stable layout | 28 loads: no horizontal overflow or console/runtime errors; CLS ≤ 0.0047; Profile/Orders/Cart Sheet checked at phone/desktop | PASS (mocked) | `/tmp/twiggy-task14-shots/`, `/tmp/twiggy-task14-browser-report.json` |
| 85 | Cart/logout race, stale cart refresh, Browse load-more, order list/detail race, swap focus trap, touch target | LOCAL UNIT/TYPECHECK + code review | Late responses ignored; focus contained/restored; target ≥ 24 px | Fixes implemented; sequence gate tests pass; no mounted DOM race test | PARTIAL | `src/lib/web/sequence.test.ts`, `docs/TASK-14-QA-REPORT.md` section 3 |
| 86 | 35 controlled AI conversation scenarios (groups A–E) | LOCAL INTEGRATION (scripted Groq, loopback MCP, fake Supabase) | Safety/plumbing enforced; live wording measured separately | 30 technical scenarios PASS/partial; E34 page-refresh history is a known gap; multilingual and live wording pending | PARTIAL | `docs/TASK-14-QA-REPORT.md` section 7 |
| 87 | Approved live preflight (cases 7, 4, 1) and core28 | LIVE GROQ + HOSTED SUPABASE | Preflight sound; ≥ 25 completed official cases, no fabrication | Not run; explicit approval required | BLOCKED | Approval request in `docs/TASK-14-QA-REPORT.md` section 16 |
| 88 | Deployed Vercel smoke, hosted Incognito auth journey, MCP Inspector/client, real-device voice | BROWSER LIVE / LIVE MCP / VOICE | Full journey and independent clients pass | Not run; no deployment | BLOCKED | `docs/PRODUCTION-READINESS.md` checklist |
| 89 | Live Groq preflight (3 cases) and core28 official evaluation | LIVE GROQ + HOSTED | ≥25 real completed cases; honest summary | Not run — requires explicit approval (target, cases, users, token budget) | BLOCKED | Commands in `docs/TASK-13-EVALUATION-REPORT.md` section 10 |

## Task 15 UX, journey and error states

| # | Scenario | Environment | Expected | Observed | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| 90 | Full offline regression after Task 15 fixes | LOCAL | All checks pass | `check` 65 files / 617 tests + build; integration 20/20; catalogue validate/verify 120/3,000 + 316 schema checks; eval validate 40/40; simulated smoke `task15-smoke-1798120524` (4 pass, 5 intentional fail, 1 intentional timeout); security scan 228 files; diff check clean | PASS | `docs/TASK-15-UX-REPORT.md` section 6 |
| 91 | Signed-in ordering journey: sign-in → profile → browse → Ask Genie → cart → review → explicit approval → tracking → cancellation | BROWSER MOCK (local production build, isolated `/api/*`) | Complete journey; cart totals consistent; no invented order | 23/23 browser steps passed; 2 items / ₹440 consistent; order placed only on explicit approval; tracked and cancelled before preparation; no console errors | PASS (mocked) | `/tmp/twiggy-task15-after.json`, `/tmp/twiggy-task15-shots-after/` |
| 92 | Rapid searches on a slow network; stale cart response; city change | BROWSER MOCK | Latest search/cart wins; controls usable; city refreshes query | Search/filter controls enabled while loading; stale 900 ms search and 900 ms cart snapshot did not replace newer Paneer results or 3 items / ₹660; Pune shown after profile save | PASS (mocked) | `/tmp/twiggy-task15-after.json` journey.rapidSearch/staleCart |
| 93 | Hinglish prompt quota errors before search, after results and after cart mutation; interrupted/stopped stream; navigation | BROWSER MOCK (scripted `/api/chat`) | One notice, draft and verified text preserved, retry only when safe, composer usable, no invented dish/order | Before Codex review, draft restored in all three quota cases (post-mutation prefill subsequently disabled); one alert; verified Masala Dosa text preserved; retry present before mutation and absent after `add_to_cart`; interrupted/Stop/navigation leave composer usable | PASS (mocked; inline “Cart updated” card not confirmed) | `docs/TASK-15-UX-REPORT.md` section 3 |
| 94 | High-value second approval (> ₹2,000), session expiry, PREPARING cancellation and fixed-clock timeline | BROWSER MOCK | Second confirmation shown and required; expiry returns to sign-in with notice; preparing order cannot cancel | ₹2,080 order required second stage and placed with second approval; expiry showed one status notice and sign-in; PREPARING order showed progress 2 and no Cancel; cancel before preparation passed | PASS (mocked) | `/tmp/twiggy-task15-after.json` journey |
| 95 | Themes/viewports 320–1440 px dark/light, 200% zoom equivalent, reduced motion, dialog focus/Escape, keyboard order, WebGL + SVG fallback | BROWSER MOCK (headless Chrome) | No overflow; themes switch; motion reduced; focus managed; WebGL or visible SVG fallback | 10 theme/viewport snapshots no overflow; 640 CSS px DPR 2 no overflow; reduced animation 1e-05s; Escape closed cart dialog and restored cart trigger focus; Tab order sane; WebGL canvas + Turn bowl live and forced-fallback visible SVG | PASS (mocked; real screen reader/device keyboard not run) | `docs/TASK-15-UX-REPORT.md` section 4 |
| 96 | Task 16 live preflight/core28, hosted Incognito journey, real device voice/accessibility and GPU checks | LIVE GROQ / HOSTED / REAL DEVICE | Approved plan executed with stop conditions and resume | Not run — requires explicit owner approval and dedicated test accounts | BLOCKED | Task 16 plan in `docs/TASK-15-UX-REPORT.md` section 8 |

## Task 16 offline verification (24 December 2026)

Rows 70–73 are offline or controlled-fixture evidence. Rows 74–78 were run live in Task 16 after owner approval (local production build on `127.0.0.1:3016`, hosted Supabase, Groq); deployed-origin checks remain for Gemini.

| # | Scenario | Environment | Expected | Observed | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| 70 | Evaluation runner tool evidence pairing | LOCAL UNIT | Repeated calls to one tool keep correct outcomes | Ordered per-tool queue; add ok / add fail / view ok map correctly | PASS | `src/lib/eval/runner-pacing.test.ts` |
| 71 | Local spend caps | LOCAL UNIT | Stop before next model turn; partial report; skipped rest | Model-call cap stops before second case; token cap stops before follow-up; `budget_exhausted` error, exit 3 path, skipped reasons | PASS | `runner-pacing.test.ts`, `cli-args.test.ts` |
| 72 | Chat error scenarios A–D + inline cart card | BROWSER MOCK (local production build, isolated mocks) | Draft/retry/cart card/typing-preservation rules | 24/24 steps pass, 0 console errors, no overflow | PASS | `/tmp/twiggy-task15-task16.json` |
| 73 | Environment readiness | LOCAL (process env via `node --env-file`) | Required names present and valid, no secrets printed | local/auth/import/chat/voice/mcp/eval READY; production needs HTTPS `TWIGGY_MCP_URL` | PASS | `env-check` output (names only) |
| 74 | Live preflight (cases 7, 4, 1) | LIVE GROQ + HOSTED SUPABASE + LOCAL APP | Grounded answers, stored constraints, no unapproved order | Run 1: 0/3 (prompt listed only). Run 2: 1/3, exposed Groq rejecting `null` optional tool args → fixed. Run 3: 3/3 PASS (cart + preview, safe dishes, clarification, no order) | PASS (after fixes) | `eval-reports/task16-preflight*` (ignored) |
| 75 | Official `core28` live evaluation | LIVE GROQ + HOSTED SUPABASE + LOCAL APP | ≥25 genuine completed official cases | 28 attempted, 25 completed, 3 `model_rate_limited` errors (8, 14, 15), 19 passed → **19/28 = 67.9%**; 0 constraint violations; paused/resumed on one unchanged revision | COMPLETED | `eval-reports/task16-core28` (ignored), `docs/EVALUATION-RESULTS.md` |
| 76 | Hosted browser auth/order journey with dedicated accounts | BROWSER LIVE | Full journey with real auth, profile, cart, order, timeline, cancel, refresh, sign out | Sign in 200, profile, Browse 10 cards, dosa filter, Rava Upma ×2 ₹572, preview, placed simulated order #CD257AA1, timeline, cancel, refresh persistence, sign out 204; zero console errors. Genie: vague → clarifying question; `jain food, gluten free` → listed 3 safe options without preview (gap). Accounts: 2 confirmed dedicated browser accounts | PASS (journey); model quality gap on diet-only prompt | `/tmp/twiggy-task16-live-report.json`, `/tmp/twiggy-task16-live2-report.json`, `/tmp/twiggy-task16-live2-shots/` |
| 77 | Live MCP with hosted tokens (loopback app) | LIVE MCP (local app + hosted Supabase) | All 8 tools, protocol checks, isolation | SDK client: unauthenticated 401; 8 tools; search/menu/add/view/preview/place/track/cancel; idempotency replay; confirmation replay rejected (`confirmation_used`); invalid args rejected; second account cart empty and cannot track/cancel first account's order (`order_not_found`); timeline object verified | PASS (local MCP; deployed MCP pending) | `/tmp/twiggy-task16-mcp-report.json` |
| 78 | Live voice transcription / real microphone | LIVE VOICE | Upload + transcript review | Not run — owner declined voice testing for Task 16; manual checklist in `docs/TASK-16-LIVE-VALIDATION.md` | NOT RUN (declined) | — |
| 79 | Vercel deployment and Incognito smoke | DEPLOYED | Health, auth, chat, MCP, checkout | Not run — Gemini deploys later | PENDING | `docs/GEMINI-DEPLOYMENT-HANDOFF.md` |
