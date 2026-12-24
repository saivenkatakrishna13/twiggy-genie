# Task 14 production readiness review

> **Update, 24 December 2026:** the app is now deployed and live evaluation has run. Current status is in the [Task 17 production check](TASK-17-PRODUCTION-CHECK.md) and [evaluation results](EVALUATION-RESULTS.md). The sections below record the state before deployment.

This review prepares the existing Next.js app for a later Vercel deployment. Nothing was deployed, committed or pushed. The deployment itself remains a Codex step.

## Current readiness summary

- Local production build: **PASS** (`npm run check` includes `next build --webpack`).
- Local production server smoke: **PASS** (`next start` on `127.0.0.1:3000`; `GET /api/health` returned 200 `{"status":"ok"}`).
- Local production browser smoke with isolated `/api/*` mocks: **PASS for layout/console checks only** (not a hosted or live-provider result).
- Hosted deployment: **NOT RUN**. Several checks below need the deployed HTTPS origin and explicit approval for live provider calls.
- Overall status: **READY FOR CONTROLLED DEPLOYMENT PREP; NOT YET READY FOR FINAL SUBMISSION** because live evaluation, hosted browser checks, independent MCP client checks and secret rotation remain open.

## Runtime and framework compatibility

| Item | Finding | Action for Codex |
| --- | --- | --- |
| Next.js | 16.5.3, App Router; `next build --webpack` passes | Use the lockfile and the same Node version family used locally (Node 22.x observed) |
| Node runtime | `/mcp`, `/api/chat`, `/api/voice/transcribe` explicitly set `runtime = "nodejs"`; other API routes rely on Route Handler defaults | Keep all API routes on the Node.js runtime, not Edge |
| Streaming | `/api/chat` returns `application/x-ndjson`; dynamic route | Confirm Vercel function timeout covers provider retries + tool calls; consider a larger `maxDuration` if the plan allows |
| MCP client | Server calls `TWIGGY_MCP_URL` with bounded tool timeouts (15 s list, 20 s calls) | Set `TWIGGY_MCP_URL=https://<deployed-origin>/mcp`; do not use loopback in production |
| Health endpoint | `/api/health` is liveness only; it does not test Supabase or Groq | Use it for basic uptime; add no secret/config details |
| Static assets | Self-hosted fonts and local SVG/Three.js chunks only; no remote images or runtime font fetch | Keep build output and `.next` out of Git |
| Client bundle | `.next/static` is about 2.2 MB on disk in the local build; no server env variable names found in `.next/static` | Recheck after any client dependency change |

## Required environment variables (names only)

Set these in Vercel Project Settings. Never paste values into chat, docs, reports or Git.

| Name | Where used | Required for | Notes |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Browser/server Supabase client | Auth, data | Public by design |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Browser/server Supabase client | Auth, data | Public by design; never use secret key here |
| `SUPABASE_SECRET_KEY` | Server only | `/api/eval/token` provisioning, readiness checks | Must stay server-only. Unset it after judging if public provisioning should be disabled |
| `GROQ_API_KEY` | Server only | Chat and voice transcription | Rotate before deployment if exposed; do not rotate to bypass rate limits |
| `GROQ_SERVICE_TIER` | Server only, optional | Flex tier only if eligible | Leave blank for standard tier |
| `TWIGGY_MCP_URL` | Server only | Chat tool loop and production readiness | Set to deployed `https://<origin>/mcp`; local `env:check --mode production` fails without it |
| `MCP_TRUSTED_ORIGINS` | Server only, optional | Extra browser origins for `/mcp` | Comma-separated exact origins; do not add wildcards |
| `SUPABASE_DB_URL` | Local scripts only | Imports/hosted verify/RLS test | Not needed by the deployed runtime; keep out of Vercel if unused |

Run `npm run env:check -- --mode production` with the real shell environment before deploy. It prints names/formats only.

## Authentication, cookies and redirects

- Browser routes (`/api/profile`, `/api/cart*`, `/api/orders*`, `/api/chat`, `/api/voice/transcribe`) require the Supabase cookie session; `/mcp` uses bearer tokens; `/api/eval/token` is public by competition contract.
- Cookie writes are delegated to the installed Supabase SSR client (`createServerClient` with Next `cookies()`); the app sets only `HttpOnly` and, over HTTPS, `Secure`. **Verified on the deployed HTTPS origin in Task 17**, after `src/lib/supabase/server.ts` was changed to set the flags, that session cookies include `Secure`, `HttpOnly` and an appropriate `SameSite` policy, and that login/logout set and clear them correctly.
- Same-origin write checks (`isSameOrigin`) compare the request origin to the request URL and reject cross-site `Sec-Fetch-Site`/`Origin`. Behind Vercel, confirm requests keep the public `https://<domain>` host and origin; do not add a hardcoded domain.
- In Supabase Auth settings, add the deployed HTTPS origin (and any preview origins you actually use) to the Site URL / Redirect URLs allow-list. Email confirmation must return to the deployed origin. No production domain is hardcoded in this repo.
- `/api/eval/token` creates isolated Supabase users and depends on Supabase Auth quotas. There is no distributed app-level rate limiter or CAPTCHA. Decide whether to unset `SUPABASE_SECRET_KEY` after judging; the route then returns `503 eval_not_configured`.

## Serverless and provider limits

- **Groq rate limit:** the observed tier was about 8,000 TPM. A new API key does not increase quota. Chat is bounded with compact projections/history, but a long conversation can still hit 429; the UI shows a safe wait message. Live evaluation must keep `--pace-ms` / `--turn-pace-ms` pacing.
- **Voice transcription throttling:** the sliding window is process-local and resets on restart; it is not shared across serverless instances. Document this as a known limitation; no new infrastructure was added.
- **Function duration:** chat can perform model calls plus up to several MCP tool calls (each with a bounded timeout). Set/verify the platform timeout and test one live chat on the deployed origin.
- **Memory:** no large server caches. MCP discovery is per request/transport; no global mutable user state. Do not introduce cross-user caching.
- **Database connectivity:** app uses Supabase HTTPS APIs, not direct Postgres. `SUPABASE_DB_URL` is only for scripts. Verify project pause/restore state before judging.
- **Delivery and tracking:** simulated milestones are derived from stored timestamps; no background worker is required.

## Pre-deployment checklist for Codex

1. Verify the intended release revision includes Tasks 13–15. Keep `data/twiggy_genie_v1/`, `eval-reports/`, screenshots and `.env.local` out of Git.
2. Confirm migrations 1–5 have been applied to the hosted project in order and the official catalogue has been imported and verified (do not rerun migrations or import unnecessarily).
3. Set the Vercel environment variables from the table above, including `TWIGGY_MCP_URL=https://<deployed-origin>/mcp`. Run `npm run env:check -- --mode production`.
4. Configure Supabase Auth redirect URLs for the deployed origin and verify email confirmation delivery.
5. Deploy and check `GET https://<origin>/api/health`.
6. Verify unauthenticated protected routes return 401; verify `/api/eval/token` returns exactly one `token` field for a valid judge profile; never print the token.
7. Complete a real Incognito browser journey on the deployed origin: signup/confirmation, login, profile, city browse, menu, Genie stream, cart, preview, place order, track, cancel, logout, refresh/session expiry.
8. Test `/mcp` with MCP Inspector and one independent client using a freshly provisioned bearer token. Do not use hosted credentials in unapproved third-party services.
9. Run one approved live Groq preflight (cases 7, 4, 1), then the unchanged `core28` with pacing and `--resume` on 429; record only observed results.
10. Rotate any credential that may have been exposed in local screenshots/logs before final submission; keep `.env.local` unchanged locally unless the owner authorizes rotation.
11. Keep the deployed service running and monitored through the availability window; do not submit without checking that README/walkthrough claims still match observed live behavior.

## Known deployment blockers

| Blocker | Why it blocks | Owner/action |
| --- | --- | --- |
| No live official-intent evaluation yet | Submission requires at least 25 real completed official cases; offline/simulated results do not count | Owner approval, then Codex runs preflight + core28 |
| Hosted browser auth flow not verified | Cookie account creation/confirmation and signed-in walkthrough remain untested in a real browser | Codex with authorized hosted test account |
| Independent MCP client not tested on hosted URL | Local SDK/loopback tests pass, but hosted HTTPS/Inspector compatibility is unconfirmed | Codex |
| Real microphone / live transcription and device speech voices not tested | Voice is optional but claimed in UI; only mocks are verified | Codex on a real device with approval |
| `TWIGGY_MCP_URL` missing in local production mode check | Chat tool calls need the deployed MCP URL | Set in Vercel |
| Confirm release revision includes Task 15 | Deployment must use a reviewed commit; Task 15 adds the chat retry/draft and Browse loading fixes | Codex |
| Final credential rotation/review | Any credential hygiene issue must be closed before submission | Owner/Codex |
| Real-device accessibility and 200% zoom checks not done | Local mocked browser checks cannot prove screen-reader or zoom behavior | Codex manual pass |

## Task 15 follow-up (24 December 2026)

- Task 15 offline checks pass (65 files / 617 tests, integration 20/20, catalogue 120/3,000 + 316 schema checks, eval validate 40/40, simulated smoke 9 fixtures, security scan 228 files, diff check clean). See `docs/TASK-15-UX-REPORT.md`.
- Fixed: retry lost after `error` + `end`, draft lost on quota/transport/stop failures, and disabled search/filter controls during slow searches. No live/hosted/deployment check ran. The Task 16 live-test plan in `docs/TASK-15-UX-REPORT.md` section 8 needs owner approval before execution.
- Remaining manual checks before submission: deployed Incognito journey, real screen-reader and phone keyboard checks, browser zoom menu, WebGL GPU context loss, hosted live preflight/core28, credential rotation.

## Task 16 follow-up (24 December 2026)

- Final offline checks green: 66 files / 631 tests + build, integration 20/20, catalogue 120/3,000 + 316 schema checks, eval validate 40/40, simulated smoke in `eval-reports/task16-smoke-final3`, context:measure −59.9% offline estimate (37,276 → 14,964 chars), security scan 234 files clean, `git diff --check` clean.
- Evaluation runner hardened: accurate tool-finish pairing and local `--max-model-calls` / `--max-total-tokens` caps enforced before each model turn (exit 3, partial report, remaining cases skipped).
- Controlled browser regression passed 24/24 steps: provider failure before/after search, after cart mutation (inline Cart updated card confirmed), and typing during a failing stream. No app defect found.
- Live preflight cases 7, 4, 1 passed 3/3 after fixing Groq rejection of `null` optional tool arguments (`src/lib/chat/tool-schema.ts`). Official `core28`: 28 attempted, 25 completed, 19 passed (19/28 = 67.9%), 3 `model_rate_limited` errors, 0 safety violations; 68 model calls / 181,042 tokens. Preflight + core28 total 84 calls / 218,710 tokens, inside the approved 200 / 350,000 ceiling.
- Groq reliability: pre-stream retry wait raised to 30 s and model-call timeout to 40 s; recovered a live `Retry-After: 18` 429. Provider daily request allowance and 8k TPM remain deployment sizing constraints.
- Hosted auth and live UI journey verified with two confirmed dedicated browser accounts (sign in, profile, browse/filter, cart quantity, preview, placed simulated order, timeline, cancel, refresh, sign out; zero console errors). Live MCP SDK verification passed all 8 tools, replay protection, errors and cross-account isolation on the local app with hosted Supabase.
- Environment names/formats valid locally; production mode needs an HTTPS `TWIGGY_MCP_URL` on Vercel. Voice was declined for Task 16; deployed Vercel checks, MCP Inspector and a prompt-quality gap (diet-only and unavailable-dish bulk requests list options instead of previewing) remain. See `docs/TASK-16-LIVE-VALIDATION.md`, `docs/EVALUATION-RESULTS.md` and `docs/GEMINI-DEPLOYMENT-HANDOFF.md`.
