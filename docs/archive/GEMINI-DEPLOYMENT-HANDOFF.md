# Twiggy Genie — deployment handoff for Gemini (Vercel)

Date: 24 December 2026. Prepared by Freebuff for a separate Gemini agent that will deploy the app to Vercel. This document contains names only — never paste secret values into docs, chat, commits or reports.

## 1. Repository and revision

- Repository: `saivenkatakrishna13/twiggy-genie`, branch `main`.
- Reviewed baseline at Task 15: commit `52c217e` (58 commits). Deploy the reviewed Task 16 revision on main. Compare its SHA with the release instruction before deployment.
- Framework: Next.js 16.5.3 (App Router), React 19, TypeScript 5.9. Build uses webpack (`next build --webpack`).
- Runtime in `/mcp`, `/api/chat`, `/api/voice/transcribe`: Node.js (`export const runtime = "nodejs"`). Keep all API routes on Node — not Edge.
- No new dependency was added in Task 16 (only `ai`, `@ai-sdk/groq`, `@modelcontextprotocol/sdk`, `@supabase/ssr`, `@supabase/supabase-js`, `three`, `zod` were already present).

## 2. Build settings

| Setting | Value |
| --- | --- |
| Install command | `npm ci` |
| Build command | `npm run build` |
| Start command | `npm run start` (Vercel uses Next.js preset) |
| Framework preset | Next.js |
| Node.js | 22.x (local Node 22.20.0 verified) |
| Output directory | `.next` (default) |

## 3. Environment variables (names only)

Set in Vercel Project Settings. Values come from the owner's private vault. Never paste values into chat or Git.

| Name | Scope | Required | Notes |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | public | yes | Supabase project URL (https) |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | public | yes | `sb_publishable_…` key; never the secret key |
| `SUPABASE_SECRET_KEY` | server only | yes for `/api/eval/token` | Enables isolated evaluation-user provisioning. Unset it after judging to disable public provisioning |
| `GROQ_API_KEY` | server only | yes | Chat and voice transcription |
| `GROQ_SERVICE_TIER` | server only | optional | Leave blank for standard tier; `auto` only if the project is Flex-eligible |
| `TWIGGY_MCP_URL` | server only | yes | Must be `https://<deployment-host>/mcp` on Vercel (loopback is the local default) |
| `MCP_TRUSTED_ORIGINS` | server only | optional | Comma-separated extra exact origins for `/mcp`; the deployment origin is trusted by default |
| `SUPABASE_DB_URL` | local scripts only | no | Not needed by the app runtime; omit from Vercel |

Local readiness check observed in Task 16 (via `node --env-file=.env.local --import tsx scripts/env-check.ts --mode production`, names only): every local variable is set and valid; all local/auth/chat/voice/mcp/eval features READY; production is NOT READY only because the local test adds a loopback MCP URL, which is expected off-Vercel. On Vercel, `TWIGGY_MCP_URL` must be HTTPS or the `production` mode check fails.

## 4. Supabase (hosted database already exists)

- **Do not rerun migrations.** Migrations 1–5 (`20261221000000_create_profiles.sql`, `20261222000000_create_catalogue.sql`, `20261223000000_create_cart.sql`, `20261224000000_create_orders.sql`, `20261225000000_create_chat.sql`) are already applied and verified (315 schema checks, 0 problems).
- **Do not reimport the catalogue.** The official dataset is already imported: 120 restaurants, 3,000 dishes, 111 open / 9 closed, six cities. Re-run only the read-only `npm run catalogue:verify:hosted` if a mismatch is suspected, and only with owner approval.
- Do not change database policies, grants or Auth settings. Do not disable email confirmation.
- Authentication: JSON routes `/api/auth/signup`, `/api/auth/login`, `/api/auth/logout` with Supabase cookie sessions. There is no OAuth callback route.
- Verify Supabase Auth URL Configuration against the HTTPS production origin. Report any mismatch and request approval before changing it.
- Keep one consistent hostname through sign-in, profile, cart and checkout (cookies are host-scoped).
- `/api/profile`, `/api/cart*`, `/api/orders*`, `/api/chat`, `/api/voice/transcribe` require the cookie session. `/mcp` requires a bearer token from `/api/eval/token`. Never publish tokens.

## 5. Groq and provider limits

- Model: `openai/gpt-oss-120b` (fixed in `src/lib/ai/groq.ts`; `EVAL_MODEL_NAME` in `src/lib/eval/report.ts` matches it). Do not silently swap models.
- Observed tier limit: 8,000 tokens per minute, remaining requests dropped to 15 during testing (historical observation only). Retry only happens before a stream starts, at most twice, waiting at most 30 s total (Task 16 live runs saw `Retry-After` 17–26 s). Never rotate keys to bypass limits.
- Do not expose the key in logs. Provider errors are mapped to safe codes only.
- Live evaluation requires explicit owner approval and budget caps. Task 16 added `--max-model-calls` and `--max-total-tokens` caps to the eval CLI.

## 6. Serverless considerations

- `/api/chat` streams NDJSON (`application/x-ndjson`). Serverless functions must support streaming responses; Vercel does for Node.js functions. Check the function duration limit covers: up to 60 s per turn, 40 s per model call, 15 s per tool call, 20 s for placement.
- `/mcp` is stateless Streamable HTTP: a fresh server and transport per POST; authenticated GET/DELETE return 405. No long-lived connection is required.
- No background workers, timers, cron jobs or WebSocket servers. Order tracking milestones are computed from stored timestamps by polling.
- Voice transcription throttling is process-local (6/min per user) and resets across instances. This is a known limitation, not a defect.
- No cross-user caching. Do not add one.

## 7. Deployment verification steps

1. Confirm the deployed revision includes the reviewed Task 16 commit.
2. Deploy with the environment variable names above. Trigger a fresh deployment after any env change.
3. `GET https://<host>/api/health` → 200 `{"status":"ok"}`.
4. `GET https://<host>/` → 200 HTML landing page; no console errors in an Incognito window.
5. Protected routes without auth → 401 for GET on `/api/profile`, `/api/cart`, `/api/restaurants` and same-origin POST to `/api/chat`.
6. `/mcp` with no bearer → 401 with `WWW-Authenticate: Bearer`; authenticated `GET /mcp` → 405 `Allow: POST`.
7. Only with separate approval for a new evaluation account, `POST https://<host>/api/eval/token` with a valid profile body → 200 with exactly one `token` key (do not print the token).
8. With authorization, complete a signed-in Incognito journey with a dedicated test account: signup/confirmation, login, profile (city, diet, allergen, budget), Browse and filters, Genie prompt `Budget ₹300 mein accha dinner suggest karo`, add to cart, quantity change, preview, explicit simulated order approval, Orders timeline, cancel before preparing, refresh persistence, sign out.
9. Check the above-₹2,000 path separately with a controlled cart: second confirmation prompt must appear before placement.
10. With provider budget approval, use the single live chat turn from step 8 on the deployed origin to confirm `TWIGGY_MCP_URL` works end-to-end (tool steps appear, no raw provider errors).
11. Optionally run the official evaluation against the deployed HTTPS origin only after owner approval, with pacing and the spend caps (see `docs/TASK-16-LIVE-VALIDATION.md`).
12. Keep `.env.local`, `data/`, `eval-reports/` and screenshots out of Git.

## 8. Rollback

- Vercel: promote the previous deployment (Instant Rollback / Deployments → Promote) — no database change is involved.
- No migrations were run in Task 16, so rollback needs no SQL.
- If a bad environment variable caused the failure, fix the variable and redeploy.
- If `/api/eval/token` is abused, unset `SUPABASE_SECRET_KEY` and redeploy; the route then returns 503 `eval_not_configured`.

## 9. Known unresolved blockers and status (as of Task 16 handoff)

- Official live evaluation is complete on the local production target with hosted Supabase and Groq: preflight 3/3 after fixes; `core28` 19/28 (67.9%) with 25 completed, 3 provider-rate-limit errors, 0 safety violations. See `docs/EVALUATION-RESULTS.md`. The deployed-origin evaluation has not run; Gemini may run it only after owner approval with pacing and caps.
- Hosted browser auth/order journey ran live with two confirmed dedicated accounts (assigned by the owner's approval): sign in, profile, browse/filter, add/quantity, preview, placed simulated order, timeline, cancel, refresh persistence, sign out, zero console errors. Email confirmation stays enabled.
- Live MCP verification passed locally against the deployed app code with hosted Supabase sessions: 8/8 tools, idempotency replay, confirmation replay, structured errors, unauthenticated 401, cross-account isolation. MCP Inspector / third-party client and a deployed `/mcp` endpoint are still not verified; do not mark deployed MCP complete until one exists.
- Voice testing was declined for Task 16; live transcription and real-device microphone checks remain unverified (manual checklist in `docs/TASK-16-LIVE-VALIDATION.md`).
- Model quality gap: for diet-only requests (`jain food, gluten free`) and unavailable-dish bulk orders (`order 10 paneer biryanis for the office`) the model still replies with safe alternatives instead of adding a dish and calling `preview_order`; prompt revisions reduced unnecessary clarifying questions but did not fully close this. Not a safety violation, but it lowers structured-evidence scores.
- Provider limits: 8k TPM and a small daily request allowance caused three `model_rate_limited` errors in core28; expected on Vercel with the same Groq tier. Consider a higher tier or judge-run scheduling.
- Use fresh credentials. Rotate any key shared in chat before deploying. Keep `.env.local` local.
- Chat history is not reloaded into the UI after a full page refresh (server stores turns; known limitation).

## 10. Do-not list for the deploying agent

- Do not rerun migrations or reimport the catalogue unless separately authorized and verified necessary.
- Do not create or change Supabase policies, triggers or Auth security settings.
- Do not disable email confirmation or add a demo login.
- Do not add paid services, payments, real orders or new infrastructure.
- Do not print, commit or paste environment values, tokens or cookies.
- Do not publish evaluation reports, screenshots or private logs.
