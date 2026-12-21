# Twiggy Genie

India AI Open Round 2 · AI Engineer

## Local setup

Use Node 22.20+ and npm. Run `npm ci`, copy `.env.example` to `.env.local` if absent, then run `npm run dev`. Open http://localhost:3000 and check /api/health for process liveness. The initial page and tests work without credentials.

In [Supabase](https://supabase.com/dashboard), create a project and copy the project URL and sb_publishable_ key from Connect into the first two settings. Restart the dev server after edits. Only use the publishable key in public settings. Add a server-only Supabase secret key (`SUPABASE_SECRET_KEY`) for `POST /api/eval/token`, and a [Groq key](https://console.groq.com/keys) for chat. Never put the secret key in `NEXT_PUBLIC_` settings. Keep .env.local private. No database password or Vercel token is needed by the current app.

Run `npm run check` for lint, TypeScript, tests and production build.

## Database setup

Task 01 adds one versioned migration: `supabase/migrations/20261221000000_create_profiles.sql`.

For a disposable local Supabase stack, install the Supabase CLI and Docker. Run `supabase init` once if the project has no `supabase/config.toml`. The reset below recreates the local database and applies migrations.

```sh
supabase start
supabase db reset
```

For hosted Supabase, review the migration and run it once in SQL Editor. The migration creates the following objects.

- `public.profiles` keyed by `auth.users.id` with `on delete cascade`.
- `public.diet_type` enum: `veg`, `jain`, `eggetarian`, `nonveg`.
- Normalized `allergens text[]` (trim, lowercase, deduplicate, sort), `city`, `address`, `default_budget_inr` (whole INR, 1–100000) and timestamps. All profile fields are nullable or default empty, so incomplete onboarding works and no diet is assumed. Future evaluation users can omit an address by leaving `address` null; add it later when needed.
- A signup trigger that creates an empty profile row for each new `auth.users` row.
- Row-level security with select, insert and update policies for the owner only. Anonymous callers have no table privileges. Users have no delete grant; deletion follows the auth user cascade.

## Ownership and RLS test

`npm test` runs the migration and the SQL test in a fresh in-memory PostgreSQL instance (PGlite). The fixture supplies the Auth table, roles and JWT subject function. Another test exercises the Supabase SSR SDK with a simulated cookie jar and Auth responses. These tests run without credentials. Hosted email confirmation, browser cookies and the deployed database still need a live smoke test.

`supabase/tests/profiles_rls.sql` is a repeatable, transactional SQL test. It creates fake `auth.users` rows inside one transaction and checks that user A:

- reads only their own profile,
- cannot read or update user B's profile,
- cannot insert a profile for another user id,
- cannot move their own row to another user id,
- can update their own row with normalized allergens,
- cannot access profiles as the anonymous role.

The script rolls back all fixtures at the end. Run it only on a disposable local Supabase database that has the migration applied:

```sh
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f supabase/tests/profiles_rls.sql
```

Or set `SUPABASE_DB_URL` to that local URL and run `npm run test:rls` for the separate psql check.

## Auth and profile API

All request bodies are JSON. Responses use `Cache-Control: no-store`. Writes reject cross-site requests by comparing `Origin` with the request origin and checking `Sec-Fetch-Site`. User identity always comes from the verified Supabase cookie session; ids in a request body are rejected. User routes use only the publishable key.

Sign up (fake values):

```sh
curl -i -X POST http://localhost:3000/api/auth/signup \
  -H 'Content-Type: application/json' \
  -H 'Origin: http://localhost:3000' \
  -d '{"email":"fake@example.test","password":"fake-password-123"}'
```

Returns `202 {"status":"verification_required","message":"Check your email to confirm your account."}` when email confirmation is on. Returns `201 {"status":"signed_in","user":{...}}` when confirmation is off. Known duplicate-account errors also receive the pending response. After confirming the email, log in with the password.

Log in and keep the session cookies:

```sh
curl -i -c /tmp/twiggy.cookies -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -H 'Origin: http://localhost:3000' \
  -d '{"email":"fake@example.test","password":"fake-password-123"}'
```

Read the profile:

```sh
curl -i -b /tmp/twiggy.cookies http://localhost:3000/api/profile
```

Update the profile (`PUT` accepts a partial patch; null clears a field; omit a field to keep it; send `[]` to clear allergens):

```sh
curl -i -b /tmp/twiggy.cookies -X PUT http://localhost:3000/api/profile \
  -H 'Content-Type: application/json' \
  -H 'Origin: http://localhost:3000' \
  -d '{"city":"Pune","address":"1 Test Road","diet":"veg","allergens":["Nuts"," dairy ","nuts"],"defaultBudgetInr":500}'
```

Response:

```json
{
  "profile": {
    "id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "city": "Pune",
    "address": "1 Test Road",
    "diet": "veg",
    "allergens": ["dairy", "nuts"],
    "defaultBudgetInr": 500,
    "updatedAt": "2026-12-21T00:00:00.000Z"
  }
}
```

Log out:

```sh
curl -i -b /tmp/twiggy.cookies -X POST http://localhost:3000/api/auth/logout \
  -H 'Origin: http://localhost:3000'
```

A successful logout returns `204` and clears this browser session. Other devices stay signed in.

Errors have a stable shape, for example `401 {"error":{"code":"unauthenticated","message":"Sign in to continue."}}`. Validation errors return `400` with safe field details and never echo raw input values.

## Evaluation token API

Task 02 adds `POST /api/eval/token` at `src/app/api/eval/token/route.ts`. No new database migration is needed: it uses the Task 01 `profiles` table, RLS policies and signup trigger.

Setup dependencies:

- Apply the Task 01 migration once per fresh database. The current hosted project already has the profiles table, three ownership policies, RLS and the signup trigger.
- Set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and the server-only `SUPABASE_SECRET_KEY`. The app, build and tests still work when the secret is missing; the endpoint returns `503` until it is configured.
- Use Supabase email/password Auth. The endpoint needs no judge secret, cookie or prior account.

Reproducible example with fake values and no browser session. No `Origin` header is needed:

```sh
curl -i -X POST http://localhost:3000/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Pune","budget":500}'
```

Expected success response has exactly one field and no cookie:

```json
{"token":"<supabase-access-token>"}
```

`diet` accepts `veg`, `jain`, `eggetarian` and `nonveg`. All four fields are required; `allergens: []` is valid and no address is needed. The request uses strict validation: unknown keys such as `id`, `role`, `email` or `password` are rejected before any account is created. The budget becomes the profile `defaultBudgetInr` value and stored `default_budget_inr` column.

Each successful call creates a new isolated user with a random email at the reserved `eval.example.test` domain, a random strong password, confirmed email and server-side `app_metadata` marking (`twiggy_eval`, `twiggy_role: "evaluation"`). The saved profile is written through a publishable-key client scoped to that user's access token, with RLS active. The response never includes a cookie, refresh token, password, email, internal id, stack trace or provider message.

The returned bearer token is a normal Supabase access token. Future `/mcp` handlers will send it as `Authorization: Bearer <token>`. Expiration uses the Supabase project's access-token lifetime (one hour by default). No refresh token is returned and no server-side token map is used; when a token expires or is rejected with `401`, the client requests a new token from `POST /api/eval/token`. Tokens remain valid until expiry or account deletion.

The shared server-only helper `requireBearer` in `src/lib/auth/bearer.ts` is ready for the future `/mcp` stage. It reads only `Authorization: Bearer`, checks the token with Supabase Auth `getUser(token)`, and returns the verified user plus a request-scoped Supabase client that uses that exact bearer token with the publishable key. It never accepts query tokens, never falls back to cookies, never uses an admin key, returns `401` with `WWW-Authenticate: Bearer` for invalid or expired tokens, `429` for throttling with a safe `Retry-After`, and `503` for outages. No MCP transport is implemented in Task 02.

Errors use stable codes such as `400 validation_error`, `415 unsupported_media_type`, `413 payload_too_large`, `429 rate_limited`, `503 eval_not_configured` and `503 eval_unavailable`. Responses use `Cache-Control: no-store`. Partial provisioning failures attempt cleanup of only the user created by that request; cleanup failure is logged with a safe code only and never turns a failure into success.

Known limitations and operational notes:

- This endpoint is public by design, so it adds account-creation abuse and Supabase quota risk. There is no app-level distributed rate limiter or CAPTCHA in this repository; Supabase Auth rate limits and project quotas apply, and real `429` responses preserve a safe `Retry-After` header.
- Evaluation accounts and profiles remain stored for later judging until you remove them. Their `app_metadata.twiggy_eval` flag identifies them. Delete them through Supabase dashboard/Auth admin when needed; profile rows cascade with the auth user.
- To disable public provisioning after judging, unset `SUPABASE_SECRET_KEY` in the deployment (the route then returns `503 eval_not_configured`) or remove the route from the deployment. No new infrastructure or judge-blocking limits were added.
- Live evaluation provisioning and email settings still need verification.

## Food safety rules (groundwork)

`src/lib/commerce/safety.ts` provides pure dietary and allergen checks for the future search, menu, cart and checkout services. It performs no network, database or model calls, and is independent of the catalogue import.

- `DishSafety` holds a stable id, explicit food classification, Jain-friendly status and declared allergens. A `null` classification or `null` allergens means missing metadata; `allergens: []` means a known empty list. Unknown classifications fail with `SAFETY_DATA_MISSING`.
- `checkDishSafety(dish, context)` returns a typed decision with `SAFE`, `DIET_MISMATCH`, `ALLERGEN_CONFLICT`, `PROFILE_INCOMPLETE` or `SAFETY_DATA_MISSING`. `filterSafeDishes` uses the same function for candidate filtering.
- `veg` accepts vegetarian dishes. `jain` requires vegetarian and explicitly Jain-friendly dishes. `eggetarian` accepts vegetarian and egg dishes but not meat or fish. `nonveg` permits all known categories subject to allergies. A missing stored diet returns `PROFILE_INCOMPLETE` and never defaults to unrestricted.
- Allergens are trimmed, lowercased and deduplicated exactly like the profile validators. Comparison is by exact normalized term, with no substring matching and with peanut kept separate from tree nuts. A general nut restriction excludes both peanuts and tree nuts. Specific aliases include groundnut for peanut and milk for dairy. Explicit egg and fish classifications also count toward allergen checks.
- Additional request restrictions only narrow the stored profile: request allergens are added to stored allergies, and the request diet is checked in addition to the stored diet. No stored restriction can be loosened.
- Only structured safety fields are read. Restaurant descriptions, menu titles and model text cannot change a result; the tests include a hostile description fixture.

Future integration (not implemented yet): search and menu reads filter candidates with `filterSafeDishes`; `add_to_cart`, `preview_order` and `place_order` call `checkDishSafety` server-side with the stored profile plus any current request restrictions before changing a cart or order. The cart and checkout services do not exist yet, so they do not enforce these rules today.

The eval, bearer and safety tests use fake credentials, synthetic fixtures and a stubbed Supabase HTTP boundary built around the real SDK. They contact no live service. `npm test` keeps the PGlite RLS test passing.

## Progress

- [x] Local Next.js foundation, public configuration validation and health route
- [x] [Authentication and profiles](docs/FREEBUFF-01.md) verified locally
- [x] [Evaluation tokens, bearer authentication and food safety rules](docs/FREEBUFF-02.md) verified locally
- [x] Applied and verified the hosted profiles migration
- [ ] Live auth and evaluation token checks
- [ ] Official data import, commerce and isolation tests
- [ ] Remote MCP and confirmation checks
- [ ] Genie chat, live cart and tracking
- [ ] 25+ evaluations, deployment and submission checks

See [architecture](ARCHITECTURE.md). For [catalogue work](docs/FREEBUFF-03.md), place the official release in `data/twiggy_genie_v1/`. Raw competition inputs are excluded from Git.

## AI usage log

- Codex drafted the architecture, scaffolded the application and prepared the authentication task and configuration tests.
- Freebuff implemented Task 01: profiles migration with RLS and tests, email/password auth routes, profile API, Zod validation and unit tests.
- Codex integrated Groq request handling, reviewed authentication, tightened request parsing and added PostgreSQL policy and SSR session tests.
- Freebuff implemented Task 02: public evaluation token route with isolated Supabase provisioning and cleanup, shared bearer authentication helper, pure dietary and allergen safety rules, fake-HTTP SDK tests and documentation.
- Codex reviewed Task 02, added tests for allergen restrictions and profile throttling, and verified the catalogue input counts.
