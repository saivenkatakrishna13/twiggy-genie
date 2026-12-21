# Twiggy Genie

India AI Open Round 2 · AI Engineer

## Local setup

Use Node 22.20+ and npm. Run `npm ci`, copy `.env.example` to `.env.local` if absent, then run `npm run dev`. Open http://localhost:3000 and check /api/health for process liveness. The initial page and tests work without credentials.

In [Supabase](https://supabase.com/dashboard), create a project and copy the project URL and sb_publishable_ key from Connect into the first two settings. Restart the dev server after edits. Only use the publishable key in public settings. Later, add a server-only Supabase secret key for evaluation user creation and a [Groq key](https://console.groq.com/keys) for chat. Keep .env.local private. No database password or Vercel token is needed by the current app.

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

## Progress

- [x] Local Next.js foundation, public configuration validation and health route
- [x] [Authentication and profiles](docs/FREEBUFF-01.md) verified locally
- [ ] Hosted migration and live auth checks
- [ ] Official data import, commerce and isolation tests
- [ ] Remote MCP and confirmation checks
- [ ] Genie chat, live cart and tracking
- [ ] 25+ evaluations, deployment and submission checks

See [architecture](ARCHITECTURE.md). The official dataset is pending.

## AI usage log

- Codex drafted the architecture, scaffolded the application and prepared the authentication task and configuration tests.
- Freebuff implemented Task 01: profiles migration with RLS and tests, email/password auth routes, profile API, Zod validation and unit tests.
- Codex integrated Groq request handling, reviewed authentication, tightened request parsing and added PostgreSQL policy and SSR session tests.
