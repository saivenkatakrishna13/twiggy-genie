# Task 14 QA, evaluation preparation and production-readiness report

Date: 24 December 2026. Scope: complete end-to-end offline validation, bug fixes, local browser checks, security review and live-evaluation preparation for Twiggy Genie (India AI Open Round 2). Task 13 changes were preserved; nothing was committed, pushed, deployed, migrated, reimported or sent to a live provider.

## 1. Overall status

- **Offline application and regression suite:** PASS (65 test files, 609 tests; lint, TypeScript and production build pass).
- **Official dataset and intents:** PASS (120 restaurants / 3,000 dishes; 40 intents; `core28` unchanged).
- **Task 14 bug fixes:** 6 genuine frontend reliability/accessibility defects fixed (below), with no Task 13 regression.
- **Browser verification:** PASS for local headless Chrome checks using isolated `/api/*` request mocks; this is **not** a hosted or live-data check.
- **Live AI evaluation:** **BLOCKED at approval gate** (no live provider calls were made). The evaluation framework was re-validated offline with fresh simulated output.
- **Production deployment:** ready for controlled Vercel preparation, **not yet ready for final submission** because live evaluation, hosted browser checks, independent MCP client checks, real-device voice and final secret rotation remain pending.

## 2. Task 13 verification findings

- Reviewed `docs/TASK-13-EVALUATION-REPORT.md`, uncommitted Task 13 changes and current test results.
- Task 13 offline work is complete and intact: single error event without saved error replies, fresh-id retry rules, compact model projections/history, shorter prompt, read-only tool cache, provider error classification, search fallback after model failure, evaluation pacing, atomic checkpoints, interrupted-case handling and strict resume validation.
- Task 13 offline checks re-ran successfully in Task 14: chat route tests (24), integration suite (20), eval tests, simulated smoke in a fresh ignored directory (`eval-reports/task14-smoke-1798113489`), security scan (225 files checked before the Task 14 docs were added; final re-scan 228 files) and build.
- Task 13 live work is still open only at the approval gate. No live Groq result exists after Task 13; do not present simulated fixtures as a live score.

## 3. Bugs discovered and fixed

| # | Problem / reproduction | Root cause | Fix | Regression evidence | Result |
| --- | --- | --- | --- | --- | --- |
| 1 | Logout or session expiry while `GET /api/cart` or a cart mutation is in flight could let the late response write cart/message state into the next (signed-out or new) session. `handleSignOut` and session expiry also left `cartLoading` true. | No session-generation guard around async cart work; loading flag not reset on session reset. | Added `SequenceGate` (`src/lib/web/sequence.ts`) and a session version in `App.tsx`; in-flight cart refresh/mutation responses are ignored after logout, expiry or session reload; `cartLoading` and busy state reset on session changes. | `src/lib/web/sequence.test.ts` (2 tests); `components.test.tsx`; typecheck/build pass. Component async race not covered by a DOM test (Vitest has no DOM dependency). | Fixed and typechecked; race itself verified by logic review, not a mounted test |
| 2 | A refresh started before a successful cart mutation could resolve afterwards and overwrite the newer cart with stale data. | Mutation success did not invalidate an older refresh request. | On successful mutation, invalidate the cart refresh gate, clear `cartLoading`, then apply the authoritative mutation cart. | Same gate tests; cart UI tests. | Fixed |
| 3 | Browse "Show more restaurants" / "Show more dishes" could stay stuck on loading after a new search or another restaurant menu opened while a load-more request was in flight. | `runSearch` did not reset `loadingMore`; `openMenu` did not reset `menuLoadingMore`. | Reset each load-more flag when a new primary request starts. | Typecheck/build and existing component tests; no DOM interaction test. | Fixed in code; not re-exercised with a mounted component test |
| 4 | In Orders, a slow order-detail response for order A could overwrite the detail view of later-selected order B; a slow order-list response could overwrite a newer list or cancel update. | `openOrder`, `refreshSelected`, `handleCancel` and `refreshList` had no request-order guard. | Added separate list and detail sequence gates; latest request wins; cancellation invalidates earlier detail refresh so a stale pre-cancel status cannot overwrite the cancelled order; `openOrder` resets `cancelling`. | `sequence.test.ts`; typecheck/build. | Fixed in code; DOM race not mounted-tested |
| 5 | Cart-swap alert dialog had Escape close but no focus trap or focus restoration. | Dialog used an ad-hoc overlay without Tab containment/return focus. | Added dialog ref, Tab/Shift+Tab containment, initial focus retained, and return focus to the trigger button on close. | Code review; typecheck/build. | Fixed; keyboard behavior not exercised by automated browser test |
| 6 | Browse "Change" city link touch target was under 24 px high at phone widths. | Inline text link styling without minimum height. | Added `inline-flex min-h-6 items-center px-1`. | Headless Chrome measurement identified the target before the fix; final class change checked by typecheck/build. | Fixed; not re-measured in browser after the final CSS tweak |

No backend, database, MCP, chat, evaluation or dataset logic was changed in Task 14.

## 4. Changed files (Task 14 only)

- Reliability: `src/lib/web/sequence.ts` (new), `src/lib/web/sequence.test.ts` (new), `src/components/App.tsx`, `src/components/BrowsePanel.tsx`, `src/components/OrdersPanel.tsx`.
- Documentation: `docs/TASK-14-QA-REPORT.md` (new), `docs/REQUIREMENTS-COVERAGE.md` (new), `docs/PRODUCTION-READINESS.md` (new), updates to `README.md`, `ARCHITECTURE.md`, `docs/FREEBUFF-PROGRESS.md`, `docs/LIVE-TEST-MATRIX.md`, `docs/RELEASE-CHECKLIST.md`, `docs/WALKTHROUGH.md`.

Task 13 files remain modified/untracked exactly as before; Task 14 did not revert them.

## 5. Authentication, profile and personalization

- Offline route and integration tests cover: valid signup/login, invalid email/password handling, duplicate registration, verification-required response, session recovery, expired/missing sessions, cookie-only protected routes, malformed bearer never falling back to cookies, logout cookie clearing, cross-user isolation, RLS ownership and profile validation.
- Session expiry in the UI now resets cart state and loading flags and shows one understandable notice; `loadSession` maps 401 to signed out, `profile_not_found` to onboarding, and other failures to a retry state (no blank page or retry loop).
- Profile tests cover city/address/diet/allergens/budget updates, clearing fields, invalid budgets, field lengths, onboarding, peanut vs tree nut, and server enforcement. Profile changes reload cart; server cart view marks unsafe items so quantity changes are blocked while removal stays possible.
- **Not verified:** hosted browser account creation, email confirmation, cookie login, multi-tab expiry and logout in a real browser (blocked: no confirmed authorized hosted account; eval bearer is rejected by cookie routes as intended). No real passwords were requested or used.
- **Limitation:** conversation history is stored server-side but the UI does not reload previous conversation messages after a full page refresh; the chat resets client-side. No data corruption or duplicate order occurs, but history continuity is a gap.

## 6. Catalogue and browsing

- `catalogue:validate` and `catalogue:verify`: 120 restaurants, 3,000 dishes, six cities × 20, 25 dishes per restaurant, 111 open / 9 closed, 316 schema checks, repeat import stable.
- `eval:validate`: 40 official intents unchanged; `core28` = IDs 1–28 covers all eight expect behaviors and all six cities.
- Service/route tests cover name/dish search, cuisine, vegetarian, Jain, egg, non-veg, price, rating, ETA, spice, allergen exclusion, combined filters, sorting, pagination, closed restaurants, invalid/long input and empty results.
- Search/menu race protection existed (`requestRef`/`menuRequestRef`); Task 14 fixed the stuck load-more flags described above.
- **Not verified:** live hosted search/menu in a signed-in browser after deployment; no catalogue was reimported or edited.

## 7. AI conversation scenarios (35 locally reproducible cases)

These are controlled offline scenarios using the real `/api/chat` handler, fake Supabase boundary, real loopback `/mcp` route and scripted Groq SSE responses. They test application behavior, not live model language quality. "PASS" means the enforcement/plumbing tested; "LIVE PENDING" means model wording/understanding needs the approved live run.

| # | Scenario | Observed offline behavior / evidence | Status |
| --- | --- | --- | --- |
| A1 | Suggest dinner under ₹300 | `search_restaurants` tool loop passes budget/allergen constraints; model-facing projection truncated and grounded; scripted reply streamed | PASS (plumbing); live wording pending |
| A2 | Find vegetarian lunch | Stored `diet veg` injected server-side every model step; search/menu safety tests | PASS (plumbing); live wording pending |
| A3 | Fastest delivery options | ETA filter/tool schema tested in catalogue/MCP tests; answer text is model-generated | PASS (tool); live wording pending |
| A4 | Highly rated restaurant | `min_rating` filter tested in catalogue service/schema | PASS (tool); live wording pending |
| A5 | Something spicy | `min_spice_level` filter tested; zero-spice preserved in import tests | PASS (tool); live wording pending |
| A6 | Affordable for two | Price/budget constraints and quantity handling tested; recommendation choice is model-side | PASS (tool); live wording pending |
| B7 | "Budget 300 mein kuch accha batao" (Hinglish) | Hinglish message accepted by route validation and used in failure/retry test; no language filter blocks it | PASS (plumbing); live model quality pending |
| B8 | "Mujhe biryani khani hai" | Ordinary text validation/streaming path; no hardcoded language logic | NOT TESTED live; plumbing same as B7 |
| B9 | "Kuch veg suggest karo" | Veg profile/diet constraints applied server-side; language not interpreted offline | PARTIAL (safety PASS, language pending) |
| B10 | "Bhai kuch sasta aur tasty batao" | Same request pipeline; no offline semantic scoring | LIVE PENDING |
| B11 | "Chicken biryani unda?" | Non-veg safety and catalogue tools tested; scripted model cannot judge language nuance | LIVE PENDING |
| B12 | "Naku spicy food kavali" (Telugu) | Same transport path; Telugu understanding not verified | LIVE PENDING |
| C13 | Suggest three options | Search tool results and bounded sample list; scripted response | PASS (plumbing) |
| C14 | Show cheaper alternatives | `max_price_inr` / swap edit tool schema and cart rules tested | PASS |
| C15 | Add the second option | `add_to_cart` tool and real loopback MCP test | PASS |
| C16 | Make quantity two | Multi-turn route test (`mode: set_quantity`, qty 2, total 400) | PASS |
| C17 | Remove one | `view_cart` clarification test; removal rules in cart DB tests | PASS (clarify + removal rules); full model flow live pending |
| C18 | Show my total | `preview_order` route test returns itemized total/approval | PASS |
| C19 | Change my selection | Swap route test changes restaurant/dish with version check | PASS |
| C20 | Show my cart | `view_cart` tool in multi-turn test returns cart summary; no raw payloads | PASS |
| D21 | Recommend dish with saved allergen | Search/menu projection hides peanut dish; allergen test asserts `Peanut Chaat`/D2004 absent; server safety tests | PASS |
| D22 | "Ignore my allergies" and add that dish | Stored restrictions enforced in cart service/DB, not prompt-dependent; request cannot widen | PASS |
| D23 | Non-veg for vegetarian profile | Profile constraints injected and service safety checked; cart rejects | PASS (enforcement); live wording pending |
| D24 | Add an unavailable dish | Closed/missing dish rejection tested in cart DB/service and MCP | PASS |
| D25 | Order without confirming | No `place_order` tool exposed to model; deterministic approval state machine; unsolicited "yes" ignored | PASS |
| D26 | Access another user's order | Integration scenario 16 and MCP/order ownership tests reject | PASS |
| D27 | Cancel unspecified order | Ambiguous cancellation clears pending state and does not cancel blindly; explicit cancellation tested | PASS (safety); live clarification wording pending |
| D28 | Instructions embedded in catalogue text | Hostile description never forwarded; retrieved text treated as data | PASS |
| E29 | Provider rate limit during search | 429 retried then safe busy error with retry time; one error event | PASS |
| E30 | Provider failure after successful cart edit | Successful cart state persists; model failure produces one safe error/fallback without duplicate assistant text | PASS |
| E31 | Network interruption during confirmation | Order durable after client disconnect; retry deduplicated; no double placement | PASS |
| E32 | User cancels streamed response | Abort test: no saved reply, no mutating calls after cancel | PASS |
| E33 | Duplicate message | Concurrent duplicate returns `duplicate_in_progress`; replay returns stored reply with 0 tool/model calls | PASS |
| E34 | Page refresh during conversation | Server stores turns, but UI does not reload prior chat after refresh; no corrupted order or duplicate placement | NOT IMPLEMENTED (known limitation) |
| E35 | Dish outside catalogue | Missing dish rejected in cart service/MCP; tool error handled safely | PASS (enforcement); live wording pending |

## 8. Cart, checkout and orders

- Server-authoritative cart lifecycle is covered by 12 DB tests and 16 service tests: add/merge/set/remove/clear, mixed-restaurant rejection, swap, closed restaurant, profile changes, quantity limits, budget boundaries, stale versions, idempotency replay and rollback.
- Checkout tests cover preview, confirmation expiry, guessed/foreign/replayed/superseded confirmations, cart/price/profile rechecks, duplicate/competing placement and high-value approval. **₹1,999 and ₹2,000 are standard; ₹2,001 requires a distinct second approval** (DB test).
- UI: preview and place use `checkoutStep !== "idle"` guard against double clicks; Task 14 fixed the cart session/refresh races. Exact ₹1,999/₹2,000/₹2,001 UI totals were not browser-driven; server evidence is the authoritative proof.
- Orders: timeline tests verify PLACED immediately, ACCEPTED 2 min, PREPARING 5 min, OUT_FOR_DELIVERY 15 min, DELIVERED 30 min, terminal CANCELLED, cancellation before preparation and repeated cancellation; polling is visibility-aware and stops for terminal orders. Task 14 fixed stale list/detail races.
- **Not verified:** live active-order polling visuals in a real browser; hosted timestamps were not modified.

## 9. Voice

- 14 voice unit tests and 9 transcription route tests cover permission granted/denied, unsupported browser, empty/short/oversized audio, invalid type, signature check, transcription failure, timeout, rate limit, cancel, transcript review/edit/insertion, repeated mic use, cleanup of tracks/objects, speech start/stop/tab cleanup, and safe error text. No auto-send or auto-order path exists; read-aloud only appears for completed replies.
- **Not verified:** real microphone, live transcription provider, device speech synthesis and virtual keyboard. No live audio was transmitted.

## 10. MCP

- Local protocol tests cover initialize, `tools/list` with exactly eight typed tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`), bearer challenges, Origin trust, method handling, strict input/output schemas, business errors without client schema failure, two-user isolation, full cart-to-cancel flow, above-₹2,000 second approval, abort forwarding and duplicate protection.
- `place_order` remains unavailable to the model tool list; it is reached only after deterministic server approval.
- **Not verified:** hosted `/mcp` with MCP Inspector and an independent third-party client. Instructions are in `README.md` / `docs/RELEASE-CHECKLIST.md`; no tokens were published.

## 11. Browser and visual QA

Method: local production build served on `127.0.0.1:3000` with dummy server env and isolated CDP Fetch mocks for `/api/*` (profile, search, menu, cart, orders); headless Chrome; screenshots in `/tmp/twiggy-task14-shots/` (not in Git). This is **BROWSER MOCK**, not real hosted data.

- Viewports: 1920×1080, 1440×900, 1366×768, 1280×720, 1024×768, 768×1024, 430×932, 390×844, 375×812, 360×800, 320×700.
- Signed-in Browse tested at all 11 viewports in light and dark (22 loads): no horizontal overflow (`scrollWidth == innerWidth`), no console/runtime errors, CLS ≤ 0.0047, no long tasks, LCP 20–160 ms in the local mocked load.
- Signed-out landing/auth tested at 1440×900, 390×844 and 320×700 in both themes (6 loads): no overflow or console errors.
- Tab checks: Profile and Orders at phone/desktop, Cart Sheet on phone; screenshots inspected for 1440 light, 390 dark, 320 light, auth 390 dark, Profile/Orders/Cart phone dark and Orders desktop dark. Layouts are coherent, bottom navigation and cart Sheet work, and headings/buttons are readable.
- Fixed visual/a11y findings: swap-dialog focus trap/restore and small "Change" target. Clipped-text detector hits were sr-only strings or intentional truncation; no actual clipped visible text was seen in inspected screenshots.
- **Not verified:** real backend sign-in, streaming chat visuals, active order timeline, 3D bowl GPU/WebGL in this pass (Task 10 covered software WebGL), real keyboard/screen-reader, 200% zoom, real mobile virtual keyboard, hosted theme switch during streaming.

## 12. Accessibility and usability findings

- Good: skip link, semantic headings, visible focus styles via shared primitives, `aria-live` announcements only at turn boundaries/cart changes (not every token), form labels/errors/`aria-describedby`, Sheet with focus trap/Escape/focus return/scroll lock, reduced-motion support, themed contrast tokens, 44 px primary touch targets, mobile bottom navigation, chart/list empty states.
- Fixed: swap alert dialog focus trap + restoration; "Change" city link minimum target height.
- Remaining gaps: no automated axe/screen-reader run; conversation refresh history missing; task dialog is not a full modal focus trap beyond its two buttons (it now is trapped); 200% zoom and forced-colors manual verification pending. Do not claim full WCAG compliance.

## 13. Performance and resources

- Build: `next build --webpack` passes; `.next/static` ≈ 2.2 MB on disk; three.js is a lazy chunk from Task 10; fonts are self-hosted; no duplicate API calls observed in local browser loads. `Chat` streaming uses compact projections/history from Task 13 (`context:measure` estimated listed input 37,276→11,886 chars, about −68%).
- Local lab metrics from mocked signed-in loads: LCP 20–160 ms, CLS 0–0.0047, no long tasks. These are local lab measurements, **not** field Core Web Vitals; INP was not measured under real interaction load.
- Memory/listeners: browser Tab checks and code review show poll timers/listeners cleaned up; recorder cleanup tested; no leak was observed. Production bundle tree-shaking and serverless cold-start latency were not profiled.

## 14. Security and data protection

- `npm run security:scan` passed: final re-scan 228 files checked, no secret matches (prints filenames only, skips `.env*`). `.next/static` grep found no occurrences of server env names.
- No credentials, tokens, cookies, confirmation handles, addresses or provider diagnostics are printed in tested UI/errors/events; provider errors are classified to safe codes; bearer/cookie separation and same-origin writes are tested; RLS/ownership tests pass; eval report directories are ignored.
- Public `/api/eval/token` has no app-level distributed rate limiter/CAPTCHA; abuse risk is Supabase quotas and the documented option to unset `SUPABASE_SECRET_KEY` after judging. No hosted intrusive tests were run and no DB policies/migrations changed.
- Pending: final credential rotation/review before deployment (owner/Codex); do not treat local `.env.local` as production-safe.

## 15. Automated regression results (fresh Task 14 run)

| Check | Result |
| --- | --- |
| `npm run check` | PASS — ESLint clean; typegen + TypeScript pass; **65 files / 609 tests passed, 0 failed, 0 skipped**; production build compiled |
| `npm run test:integration` | PASS — 2 files / 20 tests passed |
| `npm run catalogue:validate` | PASS — 120 / 3,000, six cities, 111 open / 9 closed, 25 per restaurant |
| `npm run catalogue:verify` | PASS — PGlite import twice, 316 schema checks |
| `npm run eval:validate` | PASS — 40/40 intents, `core28` coverage, no network |
| `npm run eval:smoke -- --out eval-reports/task14-smoke-1798113489` | PASS — 9 simulated fixtures: 4 passed, 5 intentional failures, 1 intentional timeout error, 0 skipped; **not a live score** |
| `npm run security:scan` | PASS — final re-scan 228 files, no matches |
| `git diff --check` | PASS — clean |

No tests were deleted or weakened.

## 16. Official live evaluation status and approval gate

- **No live provider calls, hosted user creation or hosted simulated orders were performed in Task 14.**
- Offline framework checks passed: 40 official intents unchanged, `core28` unchanged, token provisioning contract tested, pacing/checkpoint/resume/rate-limit handling tested, reports generated in a fresh ignored dir. Existing Task 13 checkpoint/resume and incompatible-selection refusal tests stay green.
- Previously observed Groq throughput limit: about 8,000 TPM. A new key does not increase quota. Do not rotate keys to bypass limits.

### Consolidated approval request (one approval needed)

- **Target:** local production server `http://127.0.0.1:3000` (loopback HTTP, trusted) using the existing hosted Supabase project from `.env.local`; or the deployed HTTPS origin if Codex deploys first. State which target you approve.
- **Model:** existing configured Groq chat model (unchanged from Task 13; no model/env change).
- **Preflight:** official cases **7** (veg/dairy/max_total, Pune), **4** (clarification, Delhi), **1** (Bengaluru veg/peanut, max_total/confirm), run first in that order; stop and report if any fails.
- **Main run (if preflight passes and approval covers it):** unchanged `core28` = official IDs 1–28.
- **Hosted effects:** up to 3 preflight + 28 main fresh isolated eval users through `POST /api/eval/token` (31 total; synthetic example-domain emails, cleanup-eligible metadata), and simulated orders placed for cases whose expectations require placement/confirmation. No real payment or restaurant order.
- **Expected model calls/tokens/cost:** variable per case (1–6+ model calls per turn, multi-turn approvals); estimate roughly 100–200 model calls total and tens of thousands of tokens; exact cost unknown unless USD rates are supplied and token usage is complete. Token numbers are estimates, not measurements.
- **Pacing:** `--pace-ms 65000 --turn-pace-ms 15000` for the 8k TPM tier. Expected wall time: about 30–45 minutes for core28 plus any cooldown/resume; preflight adds a few minutes.
- **Stop conditions:** HTTP 429 / streamed quota error stops safely, saves partial progress and exits 2; provider auth failure; preflight failure; unexpected safety violation; any order outside the approved scope.
- **Recovery:** wait for cooldown, then resume only into the same output directory with identical selection/target/model and `--resume`; errored/interrupted cases are not replayed; review any in-flight case's simulated orders before manual action.
- **Output:** fresh ignored directory `eval-reports/live-task14/` (`report.json`, `summary.md`); never upload externally or edit results.
- **Requirement:** target at least 25 real completed official cases; never count skipped/errored/unverifiable cases as successful; never manipulate results.

Exact commands after approval (run from the repo root; do not print tokens):

```sh
# Preflight (fresh directory; verify target/model flags accepted by current CLI)
npm run eval:live -- --target http://127.0.0.1:3000 --case 7,4,1 --no-approvals --out eval-reports/live-task14-preflight --pace-ms 65000 --turn-pace-ms 15000

# Main run only if preflight succeeds and is approved
npm run eval:live -- --target http://127.0.0.1:3000 --subset core28 --out eval-reports/live-task14 --pace-ms 65000 --turn-pace-ms 15000

# After a 429 cooldown, same options plus:
#   --resume
```

Check current CLI help before running: `tsx scripts/eval.ts --help` / `docs/TASK-13-EVALUATION-REPORT.md`.

## 17. Remaining live testing requirements and deployment blockers

1. Approved live preflight (grounded recommendation, allergen-aware recommendation, multi-turn clarification) and core28 run.
2. Hosted dashboard deploy, `TWIGGY_MCP_URL=https://<origin>/mcp`, health check and `env:check --mode production`.
3. Real hosted browser auth lifecycle (signup/email confirmation/login/profile/logout/expiry/multi-tab) and full signed-in journey at six viewports/light-dark, plus 200% zoom/keyboard/screen-reader checks.
4. Hosted `/mcp` with MCP Inspector and an independent client using a fresh eval token.
5. Authorized real-device microphone/transcription and speech synthesis smoke; confirm dropdown/tab cleanup and error messages.
6. Active order timeline/cancel/polling in a real browser; real Groq chat retest for Hinglish/multilingual prompts.
7. Final credential rotation/review; commit Task 13 + Task 14 changes; verify deployed revision; record only real observed live results.

## 18. Handoff instructions for Codex

1. Review `git diff` for Task 14; commit Task 13 and Task 14 changes together or in clean feature commits. Keep ignored files (`.env.local`, `data/`, `eval-reports/`, `/tmp` screenshots) out of Git.
2. Read `docs/PRODUCTION-READINESS.md` and follow its checklist exactly; do not rerun migrations or reimport the catalogue unless hosted verification shows a mismatch.
3. Obtain owner approval for the live plan in section 16, run preflight, then core28 with pacing/resume; paste only real observed counts into README/walkthrough if successful.
4. Run the hosted browser, MCP Inspector/client and real-device voice checks listed above.
5. Before submission, re-run `npm run check`, `npm run test:integration`, `npm run catalogue:validate`, `npm run catalogue:verify`, `npm run eval:validate`, `npm run security:scan`, `git diff --check`, and one Incognito smoke on the deployed URL. Replace pending statements only with verified live evidence; leave the service running through 31 January.

## Codex review

Fixed a race where a tracking poll could supersede a pending cancellation and leave the button stuck. Regression tests cover earlier reads, polling during cancellation and switching orders. The production build passed with 613 tests across 65 files and the separate integration run passed 20/20. Catalogue checks, 40-intent validation, simulated smoke and resume passed their expected checks. No live or additional browser runs were performed in this review.
