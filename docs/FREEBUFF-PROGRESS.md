# Twiggy Genie | Freebuff progress

Use this file for handoffs across sessions. Read docs/FREEBUFF-QUEUE.md first. Keep only concise technical notes. Do not record any tokens, credentials, customer data or raw model traces.

## Resume here

Tasks 01–12 completed. Codex applied all five hosted migrations (315 schema checks, 0 problems) and imported/verified the official catalogue. Task 12 verified hosted eval tokens, catalogue across six cities, live MCP (standard and high-value) and the signed-out landing page at six viewports. Pending: browser cookie sign-in/email confirmation, live voice, live Groq chat retest (8k TPM limit hit) and live core28 evaluation. See `docs/TASK-12-INTEGRATION-REPORT.md` and `docs/LIVE-TEST-MATRIX.md`.

| Task | Status | Last check | Next action |
| --- | --- | --- | --- |
| 03 Catalogue | LOCAL PASS | npm run check; catalogue validate/verify | None |
| 04 Cart | LOCAL PASS | npm run check; 46 cart tests; PGlite | None |
| 05 Orders | LOCAL PASS | npm run check; 29 order tests; PGlite | None |
| 06 MCP | LOCAL PASS | npm run check; 8 MCP protocol/schema tests; loopback SDK client | None |
| 07 Genie | LOCAL PASS | npm run check; 38 focused chat tests (16 route, 20 events, 2 PGlite) | None |
| 08 Web app | LOCAL PASS | UI, API helpers and Chrome smoke checks | Verify hosted sign-in and checkout |
| 09 Evals and release | LOCAL PASS | npm run check (51 files / 505 tests); 40/40 intents validated; simulated smoke 9 fixtures; secret scan clean; build without .env/data | Codex: hosted checks, live 25+ eval, commits |
| 10 Redesign, 3D, voice | LOCAL PASS (local only) | npm run check (56 files / 540 tests); Chrome screenshots with isolated mocks; eval:validate 40/40; eval:smoke 9 simulated; secret scan 199 files clean; git diff --check clean | Hosted and real-device checks |
| 11 Hosted readiness | HOSTED SETUP DONE (Codex); local checks pass | Migrations 1–5 applied; schema 315 checks 0 problems; catalogue imported + verified | Task 12 live checks |
| 12 Live integration and hardening | PARTIAL (hosted/MCP pass; live Groq rate-limited; cookie browser auth blocked) | `npm run check` (61 files / 578 tests); integration 20/20; live MCP 25/25 + high-value 9/9; 12 live chat turns | Codex: retest live chat, cookie browser/voice, core28 eval, deploy |

## Per-task handoff

Append a short section for each task. Include files changed, migration filenames in application order, tests run with counts, integration boundaries simulated, unresolved risks and the first exact next action. Use IN PROGRESS, LOCAL PASS, PARTIAL or BLOCKED. Keep previous sections.

## Task 07 | Genie

Status: LOCAL PASS.

- Migration: `supabase/migrations/20261225000000_create_chat.sql` (after orders). Adds `conversations`, `chat_messages`, `chat_pending_actions`; conversations/messages owner-readable only with no direct write grants; pending actions have no client grants. Narrow security-definer RPCs: begin turn with per-owner `message_id` dedup, history read, assistant save, pending save/supersede/claim/finish/cancel.
- Files: `src/lib/chat/{events,schema,approval,store,auth,service}.ts`, `src/lib/ai/mcp-client.ts`, `src/app/api/chat/route.ts`, `src/test/{chat-store-fake,scripted-groq}.ts`, tests `src/app/api/chat/route.test.ts` (15), `src/lib/chat/events.test.ts` (20), `src/lib/chat/chat.db.test.ts` (2). Patched `src/test/fake-supabase.ts` (chat history hook) and `src/test/mcp-commerce-fake.ts` (price_changed on placement). README/ARCHITECTURE updated.
- Behaviour: NDJSON events (`conversation`, `text_delta`, `tool_start`, `tool_finish`, `cart_summary`, `preview`, `approval_required`, `order_status`, `error`, `end`) from shared Zod schemas. Real MCP `StreamableHTTPClientTransport` per request to fixed `TWIGGY_MCP_URL`; model gets seven non-placement tools discovered from `/mcp`; `place_order` is server-only. Deterministic short allowlisted approval phrases claim a pending action atomically, then the server calls MCP `place_order`. Above ₹2,000 requires a separate second approval. Limits: 6 model steps, 25 s per model call, 60 s per turn, 15 s tool call, 20 s placement, 24 history messages, bounded result/text sizes.
- Cancellation: route stream `cancel()` and request abort propagate to the model stream and in-flight MCP tool calls. Fixed guard so an aborted turn returns before saving any fallback or partial reply. Placement already started is allowed to finish for durability; its completed reply is saved and the retry with the same `message_id` is deduplicated.
- Tests: focused 38 passed; `npm run check` passed (see task log), `git diff --check` clean. Simulated boundaries: fake Supabase Auth/PostgREST, loopback real `/mcp` handler, scripted Groq SSE. Not run: live Groq/hosted checks.
- Next action: Task 08 web app.

## Task 04 | Cart

Status: LOCAL PASS.

- Migration: `supabase/migrations/20261223000000_create_cart.sql` (after profiles and catalogue). Creates `carts`, `cart_items`, `cart_mutations`; RLS select-own only; no direct write grants; narrow security-definer `apply_cart_mutation` enforces ownership, version, quantities (1–99 per line, 200 total units), single restaurant, open restaurant, profile city, current diet/Jain/allergens/request restrictions, explicit hard cap, idempotency and atomic swaps. Safety helpers mirror `src/lib/commerce/safety.ts`.
- Services/routes: `src/lib/cart/{schema,store,service,responses}.ts`, `src/app/api/cart/{route,items/route,mutations/route}.ts`; shared auth helper `src/lib/auth/request.ts`; repository additions `getDishById`, `listDishesByIds`; fake Supabase cart read/RPC hooks for store tests.
- Behaviour: empty cart is version 0; explicit `explicitBudgetInr` is a hard cap, profile `defaultBudgetInr` is a warning only; request restrictions narrow the profile until clear or checkout; unsafe existing items are flagged in `viewCart`; removal/clear allowed while unsafe quantity edits are blocked. Stale explicit `expectedVersion` is rejected. Optional `idempotencyKey` replays the stored state and rejects conflicting reuse.
- Tests: `cart.db.test.ts` (PGlite, 12), `schema.test.ts` (5), `service.test.ts` (16), `store.test.ts` (4), `src/app/api/cart/route.test.ts` (9). `npm run check` passed; `git diff --check` clean. PGlite serializes transactions, so parallel stale writes are simulated with explicit old versions.
- Next action: Task 05 orders migration, services and tests.

## Task 06 | MCP

Status: LOCAL PASS.

- Files: `src/app/mcp/route.ts` (stateless Streamable HTTP endpoint, Node runtime), `src/lib/mcp/schema.ts` (strict snake_case tool inputs, output schemas and mappers), `src/lib/mcp/tools.ts` (all eight tools wired to existing commerce services), `scripts/mcp-client.ts` and `mcp:smoke` npm script, `src/test/mcp-commerce-fake.ts` (test-only in-memory RPC emulation), `src/app/mcp/route.test.ts`, `src/lib/mcp/schema.test.ts`, README/ARCHITECTURE notes.
- SDK: `@modelcontextprotocol/sdk` 1.32.3, `WebStandardStreamableHTTPServerTransport` and `StreamableHTTPClientTransport`. Fresh `McpServer` and transport per POST; streaming response body is wrapped so cleanup runs on completion, error or abort. `GET`/`DELETE` return `405 Allow: POST` after bearer auth; untrusted `Origin` returns `403`; no Origin is accepted for non-browser clients; optional `MCP_TRUSTED_ORIGINS` adds trusted origins.
- Tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`. Inputs are strict objects and reject owner ids, prices, approvals and unknown keys. Errors are structured `isError` results with stable codes and safe details. `place_order` output schema is one strict object with optional fields because the SDK validates object output schemas only. No migrations were added.
- Tests: schema tests (3) and loopback wire integration test (5) using the official SDK client over a real 127.0.0.1 HTTP server that calls the actual route handler with fake Auth/PostgREST network and synthetic data. Covered initialize, tools/list, all eight tools, bad/missing/expired bearer, hostile Origin, trusted same-origin, GET/DELETE 405, forged inputs, two users' separate carts, state across requests, cart edit modes, preview, placement, replayed/unknown confirmation ids, above-₹2,000 second approval, tracking, cancellation, cross-user denials and request aborts. `npm run check` and `git diff --check` passed. MCP Inspector and hosted/third-party clients were not run.
- Next action: Task 07 Genie agent.

## Task 05 | Orders

Status: LOCAL PASS.

- Migration: `supabase/migrations/20261224000000_create_orders.sql` (after cart). Creates `order_confirmations`, `orders`, `order_items`. RLS select-own on `orders`/`order_items`; no direct write grants; confirmations have no table grants and store only SHA-256 token hashes. Triggers protect order fields and block line updates. All reads/writes use narrow security-definer RPCs: `create_order_confirmation`, `place_order`, `get_order`, `list_orders`, `cancel_order`.
- Preview: re-reads profile, cart, restaurant, dishes and city centroid; rejects empty, incomplete, unsafe, closed, out-of-city, over-cap and unavailable carts. Confirmation expires in 5 minutes (database time), binds owner, cart version, lines, prices, profile/restrictions, totals, ETA and destination. New previews invalidate older active confirmations. Confirmation tokens are 32 random bytes (base64url); only hashes reach the database; tokens are not logged or put in URLs.
- Placement: transactional re-check of cart version/lines, restaurant open/city, profile/restrictions, current dish prices/safety, total, ETA and hard cap. Total > ₹2,000 requires two distinct approvals: first call persists a `second_approval` challenge and returns `confirmation_required` with no order; a second call with the fresh token creates one order, immutable line snapshots, consumes the confirmation and clears/versions the cart in one transaction. Exactly ₹2,000 uses the standard flow. Placement locks the cart and confirmation before taking shared locks on the profile, restaurant and dishes. Unique `orders.confirmation_id` and consumed checks prevent duplicate placement. `secondApprovalUsed` is server-set.
- Tracking/cancel: status derived in SQL from stored milestones and trusted `now()`: accepted +2 min, preparing +5 min, out for delivery +15 min, delivered +30 min. `nextTransitionAt` returned for polling. Cancel allowed before `preparing_at`; repeat cancel returns `CANCELLED` safely; CANCELLED is terminal. Foreign and nonexistent orders both return `order_not_found`.
- Services/routes: `src/lib/orders/{schema,store,service,responses}.ts`; `src/app/api/orders/preview/route.ts` (POST), `src/app/api/orders/route.ts` (GET list, POST place), `src/app/api/orders/[orderId]/route.ts` (GET track), `src/app/api/orders/[orderId]/cancel/route.ts` (POST cancel).
- Tests: `orders.db.test.ts` (PGlite, 13 with the official dataset), `service.test.ts` (9), `store.test.ts` (3), `src/app/api/orders/routes.test.ts` (4). Covers successful placement, ownership/role separation, missing/guessed/foreign/expired/replayed/superseded confirmations, cart edits and return, price/closure/profile/restriction/cap changes, zero items, ₹2,000 vs ₹2,001, duplicate first approval, rejected challenge, rollback via a simulated insert failure, repeated competing attempts, all status boundaries and cancellation conflicts.
- Concurrency note: PGlite runs on one connection and serializes transactions, so parallel attempts were exercised as repeated invocations plus database unique constraints and `FOR UPDATE` row locks; true parallel load was not run locally. `npm run check` and `git diff --check` passed.
- Next action: Task 06 MCP endpoint and interoperability tests.

## Task 08 | Web app

- Added responsive sign-in, browsing, Genie chat, cart, approvals, order tracking and profile editing.
- Checked local sign-in origin validation with empty requests. Chrome navigation checks used simulated API responses at 360 and 1440 pixels wide.
- Live authentication, populated cart checkout and hosted Genie still need end-to-end verification.

## Task 09 | Evals and release

Status: LOCAL PASS.

- Files: `src/lib/eval/{types,intents,evaluate,report,runner,target,live,simulated,cli-args}.ts`, `scripts/eval.ts`, `src/lib/security/secret-scan.ts`, `scripts/secret-scan.ts`, tests `src/lib/eval/{intents,evaluate,runner,report,cli-args,live}.test.ts` and `src/lib/security/secret-scan.test.ts`, docs `docs/RELEASE-CHECKLIST.md` and `docs/WALKTHROUGH.md`, plus README/ARCHITECTURE updates, `.gitignore` (`/eval-reports/`) and `package.json` scripts (`eval`, `eval:validate`, `eval:smoke`, `eval:live`, `security:scan`).
- Migration order (unchanged for release): `20261221000000_create_profiles.sql` → `20261222000000_create_catalogue.sql` → `20261223000000_create_cart.sql` → `20261224000000_create_orders.sql` → `20261225000000_create_chat.sql`. No new migration in Task 09.
- Runner: default offline plan (`npm run eval` / `eval:validate`); `eval:smoke` runs 9 built-in SIMULATED fixtures (not official records or a model score); `eval:live` requires explicit `--live --target <trusted-origin>` (HTTPS, or loopback HTTP only; credentials/path/query rejected). Official intents: 40/40 valid; deterministic subset `core28` = IDs 1–28 covers all 8 behaviors and 6 cities; live profile budget is supplied budget or neutral ₹500, never inferred from expect. Follow-up approval `"yes"` only after real preview + clear matching question; second `"yes"` only for a distinct high-value question above ₹2,000; no direct placement calls. Reports: `eval-reports/report.json` and `summary.md` (ignored); cost unknown unless rates supplied and token usage complete; error/timeout/skip/unverifiable never pass; resume keeps completed+errored results and runs only missing/skipped cases based on the saved report.
- Checks observed: `npm run check` passed (ESLint, typegen/tsc, **51 test files / 505 tests**, production build); `npm run catalogue:validate` and `npm run catalogue:verify` passed; `npm run eval:validate` passed (40/40 intents, no network); `npm run eval:smoke` completed with simulated fixtures (9 attempted, 8 completed, 1 intentional timeout error, 4 passed, 5 intentionally failed, 0 skipped); `npm run security:scan` passed (179 files checked, no matches; prints filenames only); `git diff --check` clean; a temporary copy with no `.env*`, no `data/twiggy_genie_v1/` and no `eval-reports/` built with `next build --webpack`.
- Simulated boundaries: fake Supabase Auth/PostgREST HTTP, loopback real `/mcp`, scripted Groq SSE, PGlite and built-in eval fixtures. Not run: live Groq, hosted Supabase/migrations/import, hosted MCP or Inspector/third-party clients, real browser walkthrough, live 25+ evaluation, deployment.
- Codex reran local checks and verified that resume retained all nine simulated results and rejected missing reports and mismatched targets.
- Next action: Codex applies migrations 2–5 and imports the catalogue on hosted, verifies auth/token/chat/MCP and a real browser walkthrough, runs `npm run eval:live -- --target https://<host> --subset core28 --out eval-reports/live`, records real results, rotates secrets before deployment and submits before 27 December 11:59 PM IST while keeping the service available through 31 January.

## Task 10 | Interactive storefront, chat and voice

Status: LOCAL PASS (local tests, build and isolated-mock browser checks only).

- Scope: app experience, tests and docs plus the narrow `POST /api/voice/transcribe` endpoint. No migration was added; migration order is unchanged. No hosted changes or deployment.
- Dependencies and assets: `three` 0.188.0 (lazy scene chunk), `@fontsource-variable/fraunces` and `@fontsource-variable/inter` (self-hosted WOFF2). All artwork is original inline SVG/Three.js geometry; no third-party images, fonts at runtime or remote assets.
- Files by feature:
  - Foundation/themes: `src/app/globals.css`, `src/app/layout.tsx`, `src/lib/web/theme.ts`, `src/components/AppearanceMenu.tsx`.
  - Artwork/3D: `src/components/Icons.tsx`, `src/components/DishArt.tsx`, `src/lib/web/dish-art.ts`, `src/lib/web/bowl-capability.ts`, `src/components/BowlArt.tsx`, `src/components/three/bowl-three.ts`.
  - Shared UI: `src/components/ui.tsx`, `src/components/AuthIcons.tsx`.
  - Screens: `src/components/App.tsx`, `AuthPanel.tsx`, `ProfilePanel.tsx`, `BrowsePanel.tsx`, `ChatPanel.tsx`, `ChatMessageCard.tsx`, `CartPanel.tsx`, `OrdersPanel.tsx`, `OrderTimeline.tsx`; `src/lib/web/api.ts` extended with `vegetarianOnly`, `minSpiceLevel` and `excludeAllergens` query support.
  - Voice: `src/lib/voice/{audio,throttle,recorder,speech}.ts`, `src/components/VoiceInput.tsx`, `src/app/api/voice/transcribe/route.ts`.
  - Tests: new `src/lib/web/theme.test.ts` (5), `src/lib/web/dish-art.test.ts` (2), `src/lib/web/bowl-capability.test.ts` (3), `src/lib/voice/voice.test.ts` (14), `src/app/api/voice/transcribe/route.test.ts` (9); updated `src/components/components.test.tsx` (16) for diet radios, empty-state starters, read-aloud control and timeline scooter position. Existing tests unchanged in intent and still passing.
  - Docs: `README.md`, `ARCHITECTURE.md`, `docs/FREEBUFF-PROGRESS.md`.
- Theme behaviour: `twiggy-theme` stores `light`, `dark` or `system` only; default is System. Pre-paint script in `layout.tsx` sets `data-theme` before first paint; `AppearanceMenu` uses `useSyncExternalStore` with a server snapshot to avoid hydration mismatch, listens to OS changes only in System mode, handles unavailable storage, and enables the 300 ms color transition only after an explicit choice. Forced colors and reduced motion are respected.
- 3D behaviour: static SVG always renders first. Lazy Three.js scene is allowed only at ≥640 px, with WebGL, without reduced motion/forced colors and without `saveData`. Scene renders on demand, caps pixel ratio at 1.5, pauses offscreen/hidden, disposes all resources, supports drag/parallax/"Turn bowl" keyboard control and pointer cancellation. Chrome rendered the scene with software WebGL. Physical GPU performance remains unverified.
- Voice limits: same-origin verified cookie session only; 3 MB cap before buffering; MIME + signature + non-empty validation; fixed Groq endpoint with `whisper-large-v3-turbo` and no language field; bounded timeout/abort; process-local sliding window 6/min per user (resets on restart, not shared across instances). Transcript requires "Add to message", appends to existing draft without sending, never counts as approval. Read-aloud is off by default and only offered on completed assistant text. No live Groq or microphone/speech API was called.
- Checks observed: `npm run check` passed (ESLint, `next typegen` + `tsc`, **56 test files / 540 tests**, production build with `/api/voice/transcribe` route); `git diff --check` clean; `npm run eval:validate` passed (40/40 intents, no network); `npm run eval:smoke` ran 9 simulated fixtures (4 passed, 5 intentional failures, 1 intentional timeout error, 0 skipped); `npm run security:scan` passed (`199 file(s) checked, no matches`).
- Browser/visual checks (isolated `/api/*` request mocks only at the browser boundary; app has no production mocks): headless Chrome captures inspected for signed-out 1440×900, 768×1024 and 390×844 in Saffron and Midnight; signed-in Browse, Ask Genie, Orders and Profile at 1440×900; phone Browse with bottom navigation and cart bar, cart Sheet, and phone Ask Genie. No browser console errors were recorded. Two issues found in the first pass were fixed: chat empty-state clipping behind the composer and the wrapped/cluttered phone header.
- Not verified / remaining: real hosted sign-in and live catalogue/chat walkthrough including mid-conversation theme switch during streaming; high-value second approval in live UI; order detail with a real active order and scooter transition; live Groq transcription and real microphone; speechSynthesis on real devices; 200% zoom; full keyboard-only and screen-reader traversal; virtual keyboard overlap; production-build hydration warnings; WebGL scene visual quality and context-loss fallback in a GPU browser. No performance measurement was taken.
- Next steps include hosted verification and real-device checks.
- Codex verified the production build at 320×700, 768×768 and 1024×768 in Chrome with mocked API responses. The browser recorded synthetic audio, stopped tracks on navigation without uploading, and preserved the draft until explicit transcript insertion. No chat message was sent. Software WebGL exercised rotation and context loss at both larger widths.

## Task 11 | Hosted integration readiness

Status: LOCAL PASS (local validation, hosted setup pending).

- Migration order unchanged: `20261221000000_create_profiles.sql` → `20261222000000_create_catalogue.sql` → `20261223000000_create_cart.sql` → `20261224000000_create_orders.sql` → `20261225000000_create_chat.sql`. Only migration 2 changed: it now limits execution of `normalize_allergens(text[])` and `allergens_are_valid(text[])` to `authenticated` for profile writes. Migration 2 must run after migration 1. No hosted migration was applied.
- Files created: `supabase/verification/verify_schema.sql` (single SELECT-only query returning section, object_name, status, detail and a summary row; 316 checks), `src/lib/db/schema-verification.test.ts`, `src/lib/catalogue/verify.ts`, `scripts/catalogue-verify-hosted.ts`, `src/lib/config/env.ts`, `src/lib/config/env.test.ts`, `scripts/env-check.ts`, `src/integration/{harness.ts,customer-flows.test.ts,genie-voice.test.ts}`, `docs/HOSTED-INTEGRATION.md`.
- Files changed: `src/lib/catalogue/import.ts` (preflight unexpected-row rejection, post-upsert read-back verification, rollback on mismatch, `CatalogueImportError`), `src/lib/catalogue/import.test.ts` (migration 1+2 setup, stale-row and mismatch rollback regression tests), `scripts/catalogue-import.ts` (`--dry-run`, safe SQLSTATE-only errors), `scripts/catalogue-verify.ts` (all five migrations + schema SQL), `src/app/api/profile/route.ts` (missing Supabase config returns 503 `auth_unavailable`), `src/app/api/profile/route.test.ts` (503 regression), `src/components/OrdersPanel.tsx` (list polling pauses only when the selected order is the sole active order), `src/test/mcp-commerce-fake.ts` (idempotency replay checked before version, matching SQL), `package.json` (`test:integration`, `catalogue:verify:hosted`, `env:check`), `.env.example`, `README.md`, `ARCHITECTURE.md`.
- Integration suite: `npm run test:integration` runs 20 scenarios against real route handlers, services, MCP route over loopback HTTP and chat orchestration. Simulated boundaries: fake Supabase Auth/PostgREST and RPC emulation, scripted Groq SSE, fake voice provider, fake browser recorder. No live Groq, hosted database or real order.
- Catalogue safety: dry-run needs no DB; controlled import validates the whole dataset, rejects existing IDs not in the dataset before any write, upserts in one transaction, compares every field on read-back and rolls back on any mismatch; repeat import is safe; `catalogue:verify:hosted` is read-only and reports counts plus up to 100 issues.
- Env check: pure validator with modes `all`, `local`, `auth`, `import`, `chat`, `voice`, `mcp`, `eval`, `production`; reports only names, presence and format issue; detects server-only secrets under `NEXT_PUBLIC_`; never reads `.env.local`.
- Final observed checks: `npm run check` passed (ESLint, typegen/tsc, **60 test files / 573 tests** = 540 original + 33 new, production build); `npm run test:integration` 2 files / 20 scenarios passed; `npm run catalogue:validate` passed (120 restaurants, 3,000 dishes, 25 per restaurant, 111 open / 9 closed, 430 spice-zero, 875 empty-allergen); `npm run catalogue:verify` passed (all five migrations, import twice, RLS/constraints, 316 schema checks, 0 missing); `npm run eval:validate` 40/40 intents; `npm run eval:smoke` 9 simulated fixtures (4 pass, 5 intentional fail, 1 intentional error); `npm run security:scan` passed (210 files, no matches); `npm run env:check` with empty env exits 1 and lists missing names only; `git diff --check` clean.
- Hosted setup was completed by Codex after Task 11: migrations 2–5 applied, schema verified (315 checks, 0 problems), catalogue imported and verified with zero mismatches. Task 12 then verified live auth/catalogue/MCP.
- Risks: live Groq quality after the prompt fix, hosted concurrency, real microphone and speech voices remain unverified; voice throttling is per Node process.

## Task 12 | Live integration and production hardening

Status: PARTIAL — hosted Supabase and MCP verified live; live Groq rate-limited; cookie-auth browser/voice blocked.

- Bugs fixed with regressions:
  - MCP error results no longer send `structuredContent` (the official SDK client validates it against the success output schema even when `isError` is true, turning business errors into `-32602` protocol errors). `src/lib/mcp/tools.ts`; route test helper updated; new regression test for business error after `tools/list`.
  - Groq bounded capacity retry wait raised from 5 s to 15 s (`src/lib/ai/groq.ts`) because the observed 8k TPM tier asks for ~12 s (`Retry-After: 12`). New mocked-timer regression test.
  - Genie system prompt now built by `src/lib/chat/prompt.ts` with sanitized stored profile constraints (city, diet, allergens, default budget; never address) plus tools-first, mandatory-allergy, context-resolution, concise-format and preview-only rules; `src/lib/chat/service.ts` loads the profile server-side for every model step. 3 new prompt tests + request assertion in chat route test.
- Hosted checks (Task 12): env readiness (all features READY; production missing only `TWIGGY_MCP_URL`); eval-token provisioning and strict validation; 401 boundaries and no cookie fallback; six-city catalogue counts (111 open) and menus matching dataset; 15 discovery flows; closed/other-city/pagination; MCP lifecycle 25/25 via official SDK client; high-value ₹2,045 two-approval flow 9/9; voice endpoint rejects missing auth and eval bearer; landing page at 6 viewports × light/dark with no overflow and 0 console errors.
- Live Groq (12-turn cap): turn 1 gave five real Pune veg dishes ≤ ₹300 with `search_restaurants`; 8 turns hit `model_rate_limited`/`model_unavailable`; 3 turns exposed quality issues (asked about peanuts despite stored allergy, asked for known profile facts, skipped availability search). Prompt fixed; live retest pending while TPM window recovers.
- Checks: `npm run check` (61 files / 578 tests, build OK); `test:integration` 20/20; `catalogue:validate`; `catalogue:verify` (316 schema checks); `catalogue:import -- --dry-run`; `eval:validate` 40/40; `eval:smoke` 9 simulated (4 pass / 5 intentional fail / 1 timeout); `security:scan` 212 files no matches; `git diff --check` clean.
- Docs: created `docs/TASK-12-INTEGRATION-REPORT.md`, `docs/LIVE-TEST-MATRIX.md`; updated README, ARCHITECTURE, HOSTED-INTEGRATION, RELEASE-CHECKLIST.
- Codex review passed 583 tests, the build and 20 integration tests. One subsequent live search returned five verified dishes. Broader reliability remains unverified. See docs/FREEBUFF-13.md for evaluation preparation and outstanding live checks.
