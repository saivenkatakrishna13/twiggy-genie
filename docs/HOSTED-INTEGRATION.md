# Hosted integration guide

This guide covers the steps to connect Twiggy Genie to a hosted Supabase project and verify it with real data. It does not contain credentials. Never commit `.env.local` or paste keys into docs, tickets or chat.

## Current state

- Verified on hosted in earlier tasks: only the profiles migration (`20261221000000_create_profiles.sql`). Confirm this with the read-only schema check below before you apply anything.
- Not yet applied on hosted: catalogue (with the updated function revokes), cart, orders and chat migrations. Hosted catalogue import, hosted auth/MCP/live evaluation and a real browser walkthrough are also pending.
- Verified locally: all 540 original tests plus the new Task 11 tests; catalogue validation and PGlite verification; simulated evaluation fixtures; secret scan.

## Required environment variables

`npm run env:check` validates names and formats and prints no values. It reads only the current shell environment, never `.env.local`.

| Variable | Scope | Needed for | Format |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | browser-safe | local, auth, chat, voice, mcp, eval, production | `https://<project>.supabase.co`, no query or fragment |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | browser-safe | same as URL | starts with `sb_publishable_` |
| `SUPABASE_SECRET_KEY` | server-only | eval, production | Supabase secret key, never the publishable key |
| `GROQ_API_KEY` | server-only | chat, voice, production | Groq API key, not a placeholder |
| `GROQ_SERVICE_TIER` | server-only | optional | `auto` or empty (Flex-eligible projects only) |
| `SUPABASE_DB_URL` | server-only | catalogue import, hosted verification, optional RLS check | `postgres://` or `postgresql://` connection URL; never used by the web app at runtime |
| `TWIGGY_MCP_URL` | server-only | production chat | `https://<host>/mcp`; `http://` loopback is allowed only outside production |
| `MCP_TRUSTED_ORIGINS` | server-only | optional | comma-separated origins with no path, query or fragment |

Run the check per feature:

```sh
npm run env:check                      # all variables + every feature status
npm run env:check -- --mode auth
npm run env:check -- --mode chat
npm run env:check -- --mode production # also requires https for URLs
```

`all` fails (exit 1) when any configured value is malformed, when a server-only secret is placed in a `NEXT_PUBLIC_` variable, or when the base Supabase configuration is missing. It reports other features as NOT READY without failing the default check.

## Migration order (hosted)

Apply in this exact order through your normal migration process (Supabase SQL Editor or CLI). Each file is idempotent only as a whole first-time apply; do not re-run a migration that already succeeded without reading it.

1. `supabase/migrations/20261221000000_create_profiles.sql` (already applied on hosted)
2. `supabase/migrations/20261222000000_create_catalogue.sql` — limits execution of the shared helper functions `normalize_allergens(text[])` and `allergens_are_valid(text[])` to `authenticated` for profile writes; these functions come from migration 1, so migration 1 must exist first.
3. `supabase/migrations/20261223000000_create_cart.sql`
4. `supabase/migrations/20261224000000_create_orders.sql`
5. `supabase/migrations/20261225000000_create_chat.sql`

The repository does not apply hosted migrations. This task did not change the hosted database.

## Schema verification (read-only)

`supabase/verification/verify_schema.sql` is one SELECT-only statement. It returns `(section, object_name, status, detail)` rows and a final `summary` row. It checks tables, columns, indexes, functions, triggers, policies, foreign keys and permissions, including whether extra execute grants were added to shared helper functions.

Run it on hosted as a read-only query in SQL Editor or with `psql`:

```sh
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/verification/verify_schema.sql
```

Any row with `status = 'MISSING'` (or a summary of `MISSING`) means the hosted schema does not match the migrations. The SQL never changes data or schema. Locally, `npm run catalogue:verify` applies all five migrations to PGlite and runs the same query (316 checks, 0 missing).

## Catalogue commands

The official dataset stays in `data/twiggy_genie_v1/` (ignored by Git). Never edit it. Never fabricate rows.

```sh
# 1. Offline validation of the official dataset (no database, no network)
npm run catalogue:validate

# 2. Preview only. No database connection is used or changed.
npm run catalogue:import -- --dry-run

# 3. Controlled import into the chosen database (only when you are ready)
SUPABASE_DB_URL="$YOUR_DB_URL" npm run catalogue:import

# 4. Read-only hosted verification against the official dataset
SUPABASE_DB_URL="$YOUR_DB_URL" npm run catalogue:verify:hosted

# 5. Full local PGlite verification: all 5 migrations, schema SQL, import twice, counts, RLS, constraints
npm run catalogue:verify
```

Import safety behaviour:

- The whole dataset is validated before any write. Duplicate IDs and invalid references are rejected.
- IDs and values are preserved exactly, including zero spice values, false flags and empty allergen lists.
- Existing catalogue IDs that are not in the dataset abort the import before any change (`CATALOGUE_UNEXPECTED_ROWS`). The import never deletes rows and never invents them. Reconcile such rows manually first.
- The import runs in one transaction. After the upserts it reads every restaurant and dish back inside the same transaction and compares every field with the dataset. Any mismatch rolls back the whole import.
- A repeated import is safe: rows are upserted by ID without duplicates.
- `catalogue:verify:hosted` only runs SELECT statements. It reports expected and actual counts and at most 100 issues, and exits 1 on any difference. It never writes.

Expected official dataset totals: 120 restaurants, 3,000 dishes, 6 cities × 20 restaurants (Bengaluru, Mumbai, Delhi, Hyderabad, Pune, Chennai), 25 dishes per restaurant, 111 open and 9 closed restaurants, 430 dishes with spice level 0, 875 dishes with no allergens, R001 open, D0001 belongs to R001.

## Hosted checks after migrations and import

1. Run `verify_schema.sql` and confirm no `MISSING` rows.
2. Run `npm run catalogue:verify:hosted` and confirm `"ok": true` and matching counts.
3. Auth: sign up, log in, save a profile and reload. Confirm protected routes return 401 without a session, and that a missing Supabase configuration returns 503 `auth_unavailable` on `/api/profile`.
4. Commerce: search restaurants, open a menu, add to cart, preview, place an order, track it and cancel it. Confirm a foreign order returns 404 `order_not_found`. Confirm totals above ₹2,000 need a distinct second approval.
5. MCP: call `/mcp` with a bearer token from a trusted origin or non-browser client. Confirm all eight tools work and untrusted browser origins are rejected. In chat, confirm the model is never offered `place_order`.
6. Chat and voice: confirm streaming, approval text, rate-limit retry and voice transcription work with real keys. Never place a real order without explicit approval.
7. Live evaluation: run `npm run eval:live -- --target https://<host> --subset core28 --out eval-reports/live` only when you intend to create evaluation users and orders. Record real results only.
8. Browser: walk through sign-in, browse, Genie, cart, orders and profile on a real hosted URL.

## Task 11 integration suite

`npm run test:integration` runs 20 end-to-end scenarios against the real route handlers, services, MCP route over loopback HTTP and chat orchestration. Only external boundaries are simulated: Supabase HTTP, Groq SSE, the voice provider and browser media. No live provider, hosted database or real order is used.

Scenarios 1–16 cover signup/login/session recovery, profile isolation, vegetarian/Jain/allergen safety, explicit budget caps, closed restaurants, cross-restaurant cart conflicts and swaps, quantity updates, stale versions and idempotent retries, normal and high-value approvals, duplicate submission, cancellation, tracking and cross-user denials. Scenarios 17–20 cover Genie search → add → preview → yes ordering through MCP, aborted streaming, rate-limit retries and safe voice provider failure with typed chat still working.

## Troubleshooting and recovery

- `env:check` reports NOT READY: set the listed variable names in the deployment or local shell. The command never shows values.
- `verify_schema.sql` shows missing objects: check migration order and whether the migration was applied to the same project as the keys in `.env.local`.
- Import fails with `CATALOGUE_UNEXPECTED_ROWS`: existing rows have IDs that are not in the official dataset. Inspect them manually; the import changed nothing.
- Import fails with `CATALOGUE_IMPORT_VERIFICATION_FAILED`: the transaction rolled back. Check the listed issues against the dataset and database triggers, then run the import again.
- Hosted verification fails: compare expected and actual counts in the JSON report. Run the import only after reviewing the issues.
- A user sees 503 `auth_unavailable`: Supabase URL or publishable key is missing in that deployment.
- Chat is busy (`model_rate_limited`): wait and retry; the assistant saves a safe error reply and never places an order.
- Voice returns `voice_unavailable`: check `GROQ_API_KEY` and provider status; the customer can type instead.
- Recovery: since every database change is either a full transaction or a read-only query, re-running the verification commands is always safe.

## Local vs hosted checklist

| Check | Local | Hosted |
| --- | --- | --- |
| `npm run check` | Done in Task 11 | Not applicable |
| `npm run test:integration` | 20 scenarios pass | Not applicable |
| `npm run env:check` | Synthetic environment only | Run with real deployment variables |
| Migrations 1–5 | PGlite applies all five | Codex must apply 2–5 (migration 2 includes the updated revokes) |
| Schema SQL check | Passes in PGlite (316 checks) | Codex must run it |
| Catalogue import and verify | Passes on PGlite | Codex must run import then read-only verify |
| Auth, cart, orders, chat, voice, MCP | Covered by local tests with simulated boundaries | Codex must run with real keys and browser |
| Live 25+ evaluation | Simulated fixtures only | Codex must run and record real results |

## Exact next actions for Codex

1. Apply migrations 2–5 in order to hosted Supabase (migration 2 keeps authenticated profile validation working).
2. Run `supabase/verification/verify_schema.sql` on hosted and confirm no `MISSING` rows.
3. Export the server-side variables in your shell (never commit them) and run `npm run env:check -- --mode production`.
4. Run `npm run catalogue:import -- --dry-run`, then `SUPABASE_DB_URL=... npm run catalogue:import`, then `SUPABASE_DB_URL=... npm run catalogue:verify:hosted`.
5. Run hosted auth, commerce, MCP, chat, voice and browser checks from the list above.
6. Run the live evaluation with explicit opt-in and record real results.
7. Rotate any secrets exposed during setup and confirm `.env.local` stays uncommitted.
