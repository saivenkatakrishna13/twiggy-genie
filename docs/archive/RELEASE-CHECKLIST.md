# Twiggy Genie release checklist (for Codex)

Use this list for hosted setup, deployment and submission. Freebuff worked locally only: it did not commit, push, deploy, run hosted SQL, call Groq or modify Supabase. Check items as you verify them; do not claim an unverified check.

## Deadlines and rules

- Submission deadline: **27 December 2026, 11:59 PM IST**. Submit before the deadline; do not submit from an agent session unless the owner explicitly asks.
- Keep the deployed service available **through 31 January 2027** (availability requirement through 31 January).
- Public repository with a genuine, incremental commit history. Do not backdate commits, fabricate authors or rewrite history to look earlier.
- Never publish private logins, credentials, `.env.local`, the ignored `data/twiggy_genie_v1/` folder or `eval-reports/`.
- Do not claim uptime, live evaluation scores or hosted checks that were not actually observed.

## 1. Migrations (apply in this order)

Local paths under `supabase/migrations/`. All five migrations are already applied and verified on the hosted project by Codex (schema verification: 315 checks, zero problems), and the official catalogue is imported and verified (120 restaurants, 3,000 dishes, 111 open / 9 closed, zero mismatches). Do not re-run them. For a fresh database, apply once each in this order:

1. `20261221000000_create_profiles.sql` — profiles, RLS, signup trigger (already hosted).
2. `20261222000000_create_catalogue.sql` — restaurants, dishes, read-only RLS.
3. `20261223000000_create_cart.sql` — carts, cart items, mutations, `apply_cart_mutation`.
4. `20261224000000_create_orders.sql` — confirmations, orders, order items, placement/tracking/cancel RPCs.
5. `20261225000000_create_chat.sql` — chat conversations, messages, pending actions, chat RPCs.

Do not edit an applied migration. On a blank disposable local database, `supabase start && supabase db reset` or the PGlite checks below must pass. After applying to hosted, verify tables, RLS policies and RPC grants in the Supabase dashboard; keep the service-role/secret key server-only.

## 2. Seed, validation and local verification commands

Run from the project root with the official release placed in `data/twiggy_genie_v1/` (ignored by Git; never commit it):

```sh
npm ci
npm run check                 # ESLint, next typegen + tsc, Vitest (65 files / 609 tests), production build
npm run catalogue:validate    # official JSON offline validation
SUPABASE_DB_URL="<hosted-or-local-db-url>" npm run catalogue:import   # explicit transactional import
npm run catalogue:verify      # PGlite: both migrations, import twice, counts, RLS, constraints
npm run eval:validate         # validate all 40 official intents offline; core28 coverage
npm run eval:smoke            # 9 built-in SIMULATED fixtures; not a live model score
npm run security:scan         # prints filenames only on a match; skips .env* files
git diff --check
```

Expected catalogue counts after import: 120 restaurants (6 cities × 20), 3,000 dishes (25 per restaurant), 111 open, 9 closed, 430 spice-zero dishes, 875 dishes with an empty allergen list. `npm run catalogue:import` uses `SUPABASE_DB_URL` only; the web app never reads that variable.

The production build was verified in a temporary copy with **no `.env*` files and no `data/` directory** (`next build --webpack` passed). The runtime reads its catalogue from Postgres. Do not copy `.env.local` into the repository or build artifacts.

## 3. Vercel project settings

- Build command: `npm run build`; install command: `npm ci`; Node.js 22.20+.
- Framework preset: Next.js. App Router. Node runtime for `/api/chat`, `/mcp`, `/api/eval/token` and other API routes (already declared in route files).
- Set environment variables in Vercel (names only; never paste values into chat, docs or commits):
  - `NEXT_PUBLIC_SUPABASE_URL`
  - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
  - `SUPABASE_SECRET_KEY` (server only; required for `/api/eval/token`)
  - `GROQ_API_KEY` (server only; required for chat)
  - `GROQ_SERVICE_TIER` — leave unset/blank for standard tier; set `auto` only for Flex-eligible projects
  - `TWIGGY_MCP_URL` — set to `https://<deployment-host>/mcp` for the deployed chat agent (must be HTTPS `/mcp`; loopback is the local default)
  - `MCP_TRUSTED_ORIGINS` — optional comma-separated browser origins allowed by `/mcp`; the deployment origin is allowed by default
  - `SUPABASE_DB_URL` — not needed by the app runtime; use only for import/RLS commands
- Trigger a fresh deployment after changing environment variables. Confirm the deployment URL serves `/api/health`.

## 4. Secrets and credential rotation (before deployment)

- Rotate any real credential that was ever shared, pasted, logged or committed: Supabase secret/service key, Groq API key, database password. Revoke the old value after updating Vercel/.env.local. Freebuff never read or modified `.env.local`.
- Confirm no `SUPABASE_SECRET_KEY`, `GROQ_API_KEY`, `SUPABASE_DB_URL` or service-role JWT uses a `NEXT_PUBLIC_` name or appears in client bundles/source.
- Run `npm run security:scan`; it must report no matches (observed locally: 179 files checked, no matches).
- Keep `.env.local` out of Git. For the public repository, publish only `.env.example` placeholders.
- Evaluation accounts created by `/api/eval/token` are marked with `app_metadata.twiggy_eval`; clean them up through Supabase Auth admin/dashboard when judging ends. To disable public provisioning after judging, unset `SUPABASE_SECRET_KEY` or remove the route from the deployment.

## 5. Supabase Auth and redirect checks

- Confirm email/password provider is enabled.
- Authentication uses JSON API routes (`/api/auth/signup`, `/api/auth/login`, `/api/auth/logout`) and cookie sessions. There is no OAuth callback route. In Supabase Auth URL Configuration, set the Site URL to the deployment origin and add the deployment origin (and `http://localhost:3000` for local work) to allowed Redirect URLs so confirmation links return to the site.
- Keep the same hostname through sign-in, profile, cart and checkout; cookies are host-scoped.
- Check sign-up with verification pending, confirmation email delivery (or documented disabled-confirmation setting), login, session recovery after refresh and logout. There is no demo-login bypass.
- Check that Supabase Auth rate limits apply to `POST /api/eval/token` and that a real 429 returns a safe `Retry-After`; configure project quotas appropriate for judging.

## 6. Paid-provider quotas and capacity

- Groq: confirm `openai/gpt-oss-120b` is available on the project tier; set `GROQ_SERVICE_TIER=auto` only if Flex is enabled. Chat retries only HTTP 429/498 before a stream starts, waits at most 30 s total and at most twice; it never replays a tool/order. Task 16 observed 8,000 TPM and `Retry-After` 17–26 s, plus a small daily request allowance; monitor Groq rate-limit headers and quota for the evaluation window.
- Supabase: check Auth rate limits, database size, connection limits and project pause/usage limits for the judging window.
- Vercel: check function timeouts match chat limits (turn limit 60 s, model call 40 s, tool 15 s, placement 20 s). Vercel Hobby/Pro limits may require adjusting nothing in code if within existing limits; verify.
- No paid mapping API, payment gateway or courier service is used. Deliveries and orders are simulated.

## 7. Hosted functional verification (Incognito walkthrough)

Use an Incognito/private window against the deployed URL (or a controlled staging deployment) with a populated hosted catalogue:

1. Open the deployment and `/api/health`; confirm the public landing page renders without console errors.
2. Sign up with a fresh email; confirm the pending message and email link if confirmation is on; log in; confirm the session survives refresh.
3. Complete Profile: city, address, diet, allergens (check peanut and tree nut separately), budget. Save and reload to confirm persistence and confirmation feedback.
4. Browse: filter by cuisine/text, rating, budget and ETA; open a menu; verify closed/unavailable/empty states and that no raw HTML/description is rendered as markup.
5. Cart: add from Browse, change quantity, remove and clear; add from another restaurant and confirm the replace dialog; check stale-conflict reload and disabled actions.
6. Genie chat: send an English prompt and the Hinglish sample prompt `Budget ₹300 mein accha dinner suggest karo`; verify streamed text, readable tool trace, stop button, safe retry, preview card and that no order is placed without explicit approval. Verify a normal budget order asks once and a > ₹2,000 order asks a second distinct question before placement.
7. Orders: confirm placed order appears, timeline progresses by polling, polling pauses when the tab is hidden and stops at DELIVERED/CANCELLED; cancel asks for confirmation; status changes appear in chat updates. Confirm simulated-delivery disclosure is visible.
8. Test at desktop width and at **360 px** mobile width: no horizontal overflow, sticky cart bar works, composer is usable above the keyboard, focus outlines are visible, keyboard navigation works, no hydration warnings or console errors, reduced-motion setting is respected.
9. Sign out; confirm protected routes reject access and session recovery returns to signed-out state.

Record the browser/version, viewport sizes and any defects. The only browser checks run so far were local Chrome navigation checks with simulated API responses at 360 and 1440 px by Codex; a live walkthrough is still pending.

## 8. Real MCP client checks

- Use the hosted HTTPS URL `https://<deployment-host>/mcp` with `Authorization: Bearer <eval-token>` and transport **Streamable HTTP**. Run the MCP Inspector steps in README (`npx @modelcontextprotocol/inspector`) and verify the exact eight tool names: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
- Exercise: search → menu → add → view cart → preview → place (and second approval > ₹2,000) → track → cancel before preparation. Check structured `isError` responses for stale/replayed/foreign confirmation ids and missing/malformed bearer tokens. Check `GET`/`DELETE` return `405 Allow: POST` and a hostile browser `Origin` returns `403`.
- Optionally test a third-party MCP client (for example Claude or another SDK client) with the same bearer header. Observed locally so far: loopback SDK protocol/route tests only; hosted and third-party clients remain pending.

## 9. Live evaluation (25+ official intents)

Only after hosted deployment, catalogue import and token provisioning work:

```sh
# Safe check first: validates all 40 intents offline, no network
npm run eval:validate

# Optional 3-case preflight first (grounded search, stored restriction, clarification)
npm run eval:live -- --target https://<deployment-host> --case 7,4,1 --no-approvals --pace-ms 65000 --turn-pace-ms 15000 --out eval-reports/task13-preflight

# Explicit live run against the deployed origin. Default selects all 40; core28 selects IDs 1-28 (28 records).
npm run eval:live -- --target https://<deployment-host> --subset core28 --pace-ms 65000 --turn-pace-ms 15000 --out eval-reports/task13-core28

# Optional cost estimate: supply both current provider rates (USD per million tokens) or cost stays "unknown"
npm run eval:live -- --target https://<deployment-host> --subset core28 --pace-ms 65000 --turn-pace-ms 15000 --out eval-reports/task13-core28 \
  --input-rate-usd-per-million <current-input-rate> --output-rate-usd-per-million <current-output-rate>
```

- Live mode creates one isolated user per case through the real `/api/eval/token`, sends only the actual intent text and a logged approval `"yes"` after a real preview and clear question, and records sanitized events, tool names, cart/order state, latency, token usage and programmatic checks.
- `--pace-ms 65000` spaces cases; `--turn-pace-ms 15000` spaces follow-up approval turns (default 2000 for live). On rate limit (HTTP 429 or a streamed quota error), the run saves a partial report and exits 2; re-run with `--resume` in the same directory and with the same selection after cooldown. Resume refuses a changed target, model, selected cases or inputs. Errored/interrupted cases are never replayed. Checkpoints are written atomically before and after every case.
- Review `eval-reports/live/summary.md` and `report.json`. Look for actual constraint violations (`diet`, `allergen`, `max_total`, `confirmation`, `high_value`), failed/unverifiable cases and unknown cost. Do not edit results by hand. Copy the real observed summary into README (replace the pending live statement) only after running it; never infer budgets, fabricate scores or present simulated fixtures as live results.
- The required **25+ live end-to-end official-intent results are still pending**. The only offline results are the 9 built-in SIMULATED fixtures (4 passed, 5 intentionally failed, 1 intentional timeout fixture).

## 10. Submission and repository hygiene

- Commit the Task 09 changes on a genuine branch/history with normal messages; keep `.env.local`, `eval-reports/`, `data/twiggy_genie_v1/`, `node_modules/`, `.next/` and local screenshots out of Git.
- Ensure the public repository shows the README setup, migration order, env **names**, test-login procedure (no private credentials), token example, MCP Inspector steps, app walkthrough, feature status with verified vs pending items, eval commands and actual offline results labelled simulated.
- Keep the three draft submission lines in `docs/WALKTHROUGH.md` truthful; edit them only to reflect verified behavior before submitting. Do not submit from an agent session without the owner's instruction.
- Before submitting, re-run `npm run check`, `git diff --check`, `npm run security:scan` and one final Incognito smoke. Leave the deployed service running and monitored through January 31.

## Task 14 QA follow-up (24 December 2026)

- Local checks re-ran green after Task 14 fixes: 65 files / 609 tests, integration 20/20, catalogue validate/verify (120 / 3,000; 316 schema checks), eval validate 40/40, fresh simulated smoke `eval-reports/task14-smoke-1798113489`, security scan 228 files clean, `git diff --check` clean.
- Mocked headless Chrome checks (isolated `/api/*` mocks, not hosted) passed at 11 viewports in light/dark with no overflow or console errors; screenshots are in `/tmp/twiggy-task14-shots/` and are not committed.
- Read `docs/TASK-14-QA-REPORT.md`, `docs/REQUIREMENTS-COVERAGE.md` and `docs/PRODUCTION-READINESS.md` before deployment. Do not deploy until the approval-gated live plan in the QA report is reviewed.

## Known pending items (as of 24 December 2026, after Task 14)

- Set `TWIGGY_MCP_URL` in the deployment; local `env:check --mode production` fails only on this.
- Hosted browser cookie sign-up/login with email confirmation, profile edit, logout and session recovery (Task 12 could not verify without an authorized account).
- Live Groq chat retest after Task 13 fixes: compact projections/history, shorter prompt, single error notice, retry wait and verified search fallback are tested offline only. The 8k TPM tier still applies; use the preflight then core28 with pacing and `--resume` after cooldown. Explicit approval is required before live calls.
- Live voice transcription with a cookie session and short synthetic audio; real microphone/speech synthesis on devices.
- Full signed-in browser walkthrough at six viewports in light/dark, 200% zoom, theme switch during streaming, WebGL and active order timeline.
- Hosted `/mcp` with MCP Inspector and a third-party client (live SDK client checks passed).
- Live 25+ official-intent evaluation with real recorded results.
- Final credential rotation and secret review before deployment.
- Confirm Task 15 is included, verify the deployed revision, then run the final Incognito smoke and record real core28 results (preflight first).
- Live evaluation command reminder: `npm run eval:live -- --target <origin> --case 7,4,1 --no-approvals --out eval-reports/live-task14-preflight --pace-ms 65000 --turn-pace-ms 15000`, then `--subset core28 --out eval-reports/live-task14 ...`; add `--resume` after cooldown only in the same directory/selection.

## Task 15 UX follow-up (24 December 2026)

- Offline checks re-ran green after Task 15 fixes: 65 files / 617 tests + build, integration 20/20, catalogue validate/verify (120 / 3,000; 316 schema checks), eval validate 40/40, simulated smoke `eval-reports/task15-smoke-1798120524`, security scan 228 files clean, `git diff --check` clean.
- Mocked browser journey completed 23/23 steps on a local production build with isolated `/api/*` mocks: ordering, second approval, stale search/cart, session expiry, quota error states, interrupted/stopped streams, dialog focus/Escape, themes at 320–1440 px, 200% zoom equivalent, reduced motion, WebGL and SVG fallback. No live/hosted check ran.
- Task 15 builds on `668296b`. See `docs/TASK-15-UX-REPORT.md` for defects, evidence, remaining gaps and the separate Task 16 live-test plan.

## Task 16 note (24 December 2026)

- Final offline checks pass (66 files / 631 tests, integration 20/20, catalogue 120/3,000 + 316 schema checks, eval validate 40/40, simulated smoke 9 fixtures in `eval-reports/task16-smoke-final3`, security scan 234 files clean, diff check clean). Controlled browser regression passed 24/24 steps including the inline cart card and provider-failure scenarios.
- Evaluation runner supports `--max-model-calls <n>` and `--max-total-tokens <n>`; the live runs used them. Pass remaining caps on every resume within the owner's approval; the run stops before the next model turn and exits 3 at a cap.
- Live results: preflight 3/3 after fixing Groq `null` optional-argument rejection; `core28` 19/28 (67.9%) with 25 completed, 3 provider-rate-limit errors, 0 safety violations; preflight + core28 usage 84 model calls / 218,710 tokens. Hosted browser journey and live MCP SDK checks passed on the local production app with hosted Supabase. Raw reports stay in ignored `eval-reports/`.
- Before deployment: Gemini deploys the reviewed Task 16 revision with `docs/GEMINI-DEPLOYMENT-HANDOFF.md`; confirm exposed credentials were replaced; do not rerun migrations or reimport the catalogue; do not paste secrets.
- Known gaps: prompt-quality issue on diet-only and unavailable-dish bulk requests (lists options instead of preview), local `/mcp` only (deployed endpoint and Inspector pending), voice declined, deployed-origin smoke tests pending.
