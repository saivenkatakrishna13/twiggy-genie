# Twiggy Genie

India AI Open Round 2 · AI Engineer

**Live app:** https://twiggy-genie-beta-ten.vercel.app · **MCP endpoint:** `https://twiggy-genie-beta-ten.vercel.app/mcp` (bearer token required) · **Health:** https://twiggy-genie-beta-ten.vercel.app/api/health

Orders and delivery are simulated. No payment is taken and no restaurant is contacted. See the [live evaluation results](docs/EVALUATION-RESULTS.md) and the [production check](docs/TASK-17-PRODUCTION-CHECK.md) for what has and has not been verified.

## Local setup

Use Node 22.20+ and npm. Run `npm ci`, copy `.env.example` to `.env.local` if absent, then run `npm run dev`. Open http://localhost:3000 and check /api/health for process liveness. The initial page and tests work without credentials.

Verified locally with Node 22 and the versions pinned in `package.json`: Next.js 16.5.3, React 19.3.1, TypeScript 5.9.3, Zod 4.6.7, Vitest 5.1.2, `@modelcontextprotocol/sdk` 1.32.3, AI SDK 7.1.16, Tailwind CSS 4.3.5 and PGlite 0.6.3.

Environment variable names (see `.env.example` for comments and empty values): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, server-only `SUPABASE_SECRET_KEY`, server-only `GROQ_API_KEY`, optional server-only `GEMINI_API_KEY` (chat fallback), optional `GROQ_SERVICE_TIER=auto` (Flex-eligible projects only), import/RLS-only `SUPABASE_DB_URL` (never read by the web app at runtime), optional `TWIGGY_MCP_URL` (deployed server-side `/mcp` URL; blank uses local loopback) and optional `MCP_TRUSTED_ORIGINS`. Never commit `.env.local` or put secret keys in `NEXT_PUBLIC_` variables.

Test login: the repository contains no shared demo account or private credential. Create your own account through the sign-up form (or `POST /api/auth/signup` with fake values such as `fake@example.test`), confirm the email as required by the Supabase project's email settings, then log in. For headless, MCP and evaluation checks, call `POST /api/eval/token` to create an isolated user and use its bearer token. Never publish a real login.

In [Supabase](https://supabase.com/dashboard), create a project and copy the project URL and sb_publishable_ key from Connect into the first two settings. Restart the dev server after edits. Only use the publishable key in public settings. Add a server-only Supabase secret key (`SUPABASE_SECRET_KEY`) for `POST /api/eval/token`, and a [Groq key](https://console.groq.com/keys) for chat. Never put the secret key in `NEXT_PUBLIC_` settings. Keep .env.local private. No database password or Vercel token is needed by the current app.

Run `npm run check` for lint, TypeScript, tests and production build.

## Database setup

The repository has five versioned migrations. Apply them in this order:

1. `supabase/migrations/20261221000000_create_profiles.sql` — profiles, RLS and the signup trigger (Task 01).
2. `supabase/migrations/20261222000000_create_catalogue.sql` — restaurants and dishes with read-only RLS (Task 03).
3. `supabase/migrations/20261223000000_create_cart.sql` — carts, cart items and the cart mutation RPC (Task 04).
4. `supabase/migrations/20261224000000_create_orders.sql` — confirmations, orders, order items and placement/cancel RPCs (Task 05).
5. `supabase/migrations/20261225000000_create_chat.sql` — chat conversations, messages, pending actions and chat RPCs (Task 07).

All five migrations have been applied to the hosted database by Codex. Hosted schema verification passed with 315 checks and zero problems, the official catalogue was imported, and read-only hosted verification reported zero mismatches (120 restaurants, 3,000 dishes, 6 cities, 111 open / 9 closed). Task 12 verified evaluation-token provisioning, hosted catalogue search/menus across all six cities and live MCP flows (including the ₹2,000 second-approval flow) against that database. See [docs/HOSTED-INTEGRATION.md](docs/HOSTED-INTEGRATION.md) for verification commands. Browser sign-in, live chat and live evaluation were checked later in Task 16; live voice remains untested. The sections below describe each migration.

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

The shared server-only helper `requireBearer` in `src/lib/auth/bearer.ts` verifies requests to `/mcp`. It reads only `Authorization: Bearer`, checks the token with Supabase Auth `getUser(token)`, and returns the verified user plus a request-scoped Supabase client that uses that exact bearer token with the publishable key. It never accepts query tokens, never falls back to cookies, never uses an admin key, returns `401` with `WWW-Authenticate: Bearer` for invalid or expired tokens, `429` for throttling with a safe `Retry-After`, and `503` for outages. No MCP transport is implemented in Task 02.

Errors use stable codes such as `400 validation_error`, `415 unsupported_media_type`, `413 payload_too_large`, `429 rate_limited`, `503 eval_not_configured` and `503 eval_unavailable`. Responses use `Cache-Control: no-store`. Partial provisioning failures attempt cleanup of only the user created by that request; cleanup failure is logged with a safe code only and never turns a failure into success.

Known limitations and operational notes:

- This endpoint is public by design, so it adds account-creation abuse and Supabase quota risk. There is no app-level distributed rate limiter or CAPTCHA in this repository; Supabase Auth rate limits and project quotas apply, and real `429` responses preserve a safe `Retry-After` header.
- Evaluation accounts and profiles remain stored for later judging until you remove them. Their `app_metadata.twiggy_eval` flag identifies them. Delete them through Supabase dashboard/Auth admin when needed; profile rows cascade with the auth user.
- To disable public provisioning after judging, unset `SUPABASE_SECRET_KEY` in the deployment (the route then returns `503 eval_not_configured`) or remove the route from the deployment. No new infrastructure or judge-blocking limits were added.
- Hosted evaluation-token provisioning was verified in Task 12 (isolated users with stored profiles). Browser email confirmation, login and session cookies still need verification with an authorized test account.

## Food safety rules (groundwork)

`src/lib/commerce/safety.ts` provides pure dietary and allergen checks for search and ordering. It performs no network, database or model calls, and is independent of the catalogue import.

- `DishSafety` holds a stable id, explicit food classification, Jain-friendly status and declared allergens. A `null` classification or `null` allergens means missing metadata; `allergens: []` means a known empty list. Unknown classifications fail with `SAFETY_DATA_MISSING`.
- `checkDishSafety(dish, context)` returns a typed decision with `SAFE`, `DIET_MISMATCH`, `ALLERGEN_CONFLICT`, `PROFILE_INCOMPLETE` or `SAFETY_DATA_MISSING`. `filterSafeDishes` uses the same function for candidate filtering.
- `veg` accepts vegetarian dishes. `jain` requires vegetarian and explicitly Jain-friendly dishes. `eggetarian` accepts vegetarian and egg dishes but not meat or fish. `nonveg` permits all known categories subject to allergies. A missing stored diet returns `PROFILE_INCOMPLETE` and never defaults to unrestricted.
- Allergens are trimmed, lowercased and deduplicated exactly like the profile validators. Comparison is by exact normalized term, with no substring matching and with peanut kept separate from tree nuts. A general nut restriction excludes both peanuts and tree nuts. Specific aliases include groundnut for peanut and milk for dairy. Explicit egg and fish classifications also count toward allergen checks.
- Additional request restrictions only narrow the stored profile: request allergens are added to stored allergies, and the request diet is checked in addition to the stored diet. No stored restriction can be loosened.
- Only structured safety fields are read. Restaurant descriptions, menu titles and model text cannot change a result; the tests include a hostile description fixture.

Search and menu services call `checkDishSafety` before returning matches. Cart edits also enforce the rules inside PostgreSQL. Checkout checks the cart again at preview and placement.

The eval, bearer and safety tests use fake credentials, synthetic fixtures and a stubbed Supabase HTTP boundary built around the real SDK. They contact no live service. `npm test` keeps the PGlite RLS test passing.

## Catalogue import, restaurant search and menus (Task 03)

Task 03 adds the official catalogue migration, offline validation, explicit import, two read-only routes and shared services for future MCP tools.

Migration path: `supabase/migrations/20261222000000_create_catalogue.sql`. It creates the `public.dish_veg_type` enum (`veg`, `egg`, `nonveg`), `public.restaurants` and `public.dishes` tables, primary and foreign keys, checks for IDs, coordinates, ratings, hours, price band, spice 0–5, integer INR prices, prep time and the seven allergen labels (`dairy`, `egg`, `gluten`, `peanut`, `shellfish`, `soy`, `tree_nut`), plus indexes on city/open state and restaurant/price. RLS is enabled; `authenticated` has select only with read policies; `anon`, `public` and all write grants are revoked. Raw restaurant descriptions stay in the table but are never selected for search or menu responses. Apply it once to a fresh database (local or hosted) through your normal migration process. The hosted migration and catalogue import are already complete; hosted verification is read-only.

Official data: `data/twiggy_genie_v1/restaurants.json` and `dishes.json` are the canonical inputs (kept out of Git). CSV files are duplicates and `intents.json` is never a production source. IDs are kept as text (`R001`, `D0001`), prices as integer INR, and `spice_level` supports 0–5, including the 430 official dishes at 0. An empty allergen array means a known empty list; a missing field is rejected. `veg_type` maps explicitly to the safety module: `veg` to `vegetarian`, `egg` to `egg`, `nonveg` to `nonvegetarian`. Unknown safety values fail closed.

Commands:

```sh
# Offline validation of the official release (no database needed)
npm run catalogue:validate

# Explicit import into a chosen database. Set the server-side variable first.
SUPABASE_DB_URL="postgresql://user:pass@host:5432/postgres" npm run catalogue:import

# Preview the import without a database connection or any change
npm run catalogue:import -- --dry-run

# Read-only hosted verification against the official dataset
SUPABASE_DB_URL="postgresql://user:pass@host:5432/postgres" npm run catalogue:verify:hosted

# Full local PGlite verification: all five migrations, schema SQL, import twice, counts, constraints, RLS
npm run catalogue:verify
```

`SUPABASE_DB_URL` is documented in `.env.example` and is never read by the web app or committed. The import validates the full input before any write, then runs one transaction with batched parameterized upserts (`on conflict (id) do update`). A second import updates rows by ID without duplicates. Any failure rolls back and reports an error with no partial catalogue. The import now rejects existing catalogue IDs that are not in the dataset before any write, and verifies every stored field after the upserts inside the same transaction (rollback on mismatch). `npm run catalogue:verify` uses a disposable in-memory PostgreSQL (PGlite), applies all five migrations, runs `supabase/verification/verify_schema.sql`, imports the official data twice and checks counts (120 restaurants, 6 cities × 20, 3,000 dishes, 25 per restaurant, 111 open, 9 closed, 430 spice-zero), constraints, least-privilege reads, rejected writes and D0001 belonging to R001. It fails clearly when the official files are missing. Regular tests use synthetic fixtures and skip the optional official-data test when that folder is absent.

### Read endpoints

`GET /api/restaurants` (search) and `GET /api/restaurants/[restaurantId]/menu` (menu). Both use the verified cookie session for browsers and `requireBearer` when an `Authorization` header is present. A malformed bearer never falls back to cookies. Preferences come from the signed-in user's own profile through their scoped publishable-key client. Responses are personalized and sent with `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`. No caller-supplied user id, role, price override or admin key is accepted.

Query parameters (units in names):

- `q` — restaurant or dish name text search (trimmed, mixed case and extra spaces normalized).
- `cuisine` — restaurant cuisine text (search only).
- `diet` — `veg`, `jain`, `eggetarian` or `nonveg`; it only narrows the stored profile diet, never relaxes it.
- `vegetarianOnly` — `true` or `false`; `true` keeps only `veg` dishes.
- `excludeAllergens` — comma-separated labels or aliases (for example `peanut,tree_nut`), added to stored allergies.
- `minPriceInr`, `maxPriceInr` — whole INR, 1–100000. An explicit `maxPriceInr` is always kept. The profile's `defaultBudgetInr` is used only when no explicit cap is given. Output includes `budget: {explicitMaxPriceInr, storedDefaultBudgetInr, effectiveMaxPriceInr}`. Only the explicit limit filters dishes. Without it, the stored budget gives affordable dishes and restaurants priority.
- `minRating` — minimum restaurant rating, 0–5 (search only).
- `minSpiceLevel` — whole number 0–5.
- `maxEtaMinutes` — whole minutes, 0–1000.
- `lat` and `lng` — paired decimal coordinates (0 is valid). Send both or neither.
- `page` — default 1, max 10000.
- `pageSize` — search default 10, max 20; menu default 25, max 50.

Unknown, duplicate or malformed query parameters are rejected with `400 validation_error`. All dish-level filters apply to the same dish. A restaurant is included only when at least one eligible dish exists; price range, fastest ETA, count and sample dishes (up to 5) come only from eligible dishes. Within each budget group, restaurants sort by descending rating then ID. Menu and sample dishes sort by ID within each group. Filters run before slicing pages, so paging is stable. A city has at most 500 dishes; search fetches the city's restaurants in one bounded query and dishes in chunks of 10 restaurants (limit 300 per chunk) to avoid N+1 queries and silent PostgREST truncation. One menu request issues one bounded dishes query (limit 100). Descriptions are omitted from all output.

Search excludes `is_open = false`. Menus outside the profile city remain visible with `orderable: false`. A known closed restaurant returns `200` on its menu with `status: "closed"`, `orderable: false`, a clear message and its safely filtered dishes. Official `is_open` is authoritative; `openHours` is kept for display, and `src/lib/catalogue/opening.ts` handles same-day and overnight ranges such as `18:00-02:00` without using the server timezone.

ETA helper `src/lib/catalogue/eta.ts`: Haversine distance with Earth radius 6371.0088 km, assumed average delivery speed 20 km/h, travel minutes rounded up, and `etaMinutes = prep_minutes + travelMinutes`. `distanceKm` is rounded to two decimals. When `lat`/`lng` are supplied, the destination is exact (`source: "coordinates"`, `approximate: false`). Otherwise the destination is the centroid of all restaurants in the profile city (`source: "city_centroid"`, `approximate: true`); it is labelled approximate and is not an exact address. No paid mapping API is used. The destination, distance and travel time do not change with filters or pages; each dish's ETA is fixed for a destination, and a restaurant's fastest ETA uses its eligible dishes.

Example with fake bearer credentials:

```sh
curl -i "http://localhost:3000/api/restaurants?diet=veg&cuisine=South%20Indian&maxPriceInr=300&page=1&pageSize=5" \
  -H 'Authorization: Bearer <eval-access-token>'

curl -i "http://localhost:3000/api/restaurants/R001/menu?maxPriceInr=400" \
  -H 'Authorization: Bearer <eval-access-token>'
```

Search response shape:

```json
{
  "city": "Pune",
  "destination": { "source": "city_centroid", "approximate": true, "lat": 18.52135, "lng": 73.855425 },
  "budget": { "explicitMaxPriceInr": 300, "storedDefaultBudgetInr": 500, "effectiveMaxPriceInr": 300 },
  "results": [
    {
      "id": "R017",
      "name": "Masala Kitchen 17",
      "city": "Pune",
      "cuisine": "North Indian",
      "rating": 4.7,
      "priceBand": 2,
      "isOpen": true,
      "openHours": "10:00-23:00",
      "distanceKm": 1.24,
      "etaMinutes": 14,
      "matchingDishCount": 4,
      "minPriceInr": 120,
      "maxPriceInr": 280,
      "sampleDishes": [
        {
          "id": "D0401",
          "restaurantId": "R017",
          "name": "Example Dish",
          "vegType": "veg",
          "jainFriendly": false,
          "spiceLevel": 0,
          "allergens": [],
          "priceInr": 120,
          "prepMinutes": 10,
          "rating": 4.2,
          "etaMinutes": 14
        }
      ]
    }
  ],
  "page": { "page": 1, "pageSize": 5, "total": 1, "totalPages": 1, "hasNextPage": false }
}
```

(The dish and numbers above are illustrative shape only; real results depend on the stored data and coordinates.)

The menu response replaces `results` with `restaurant`, `status`, `orderable`, `message` and `dishes`, and uses a `page` count over dishes. Responses are validated with strict output schemas before sending.

Status codes and distinctions: `200` with empty `results` and `destination: null` when no restaurant matches (for example an unknown city); `400 profile_incomplete` with safe field details asking for missing `city` or `diet`; `400 city_reference_unavailable` when a menu request has no coordinates and the profile city has no restaurants; `401 unauthenticated`; `404 profile_not_found`; `404 restaurant_not_found`; `429 rate_limited`; `503 auth_unavailable` or `503 catalogue_unavailable`. Logs contain only safe error codes, never provider messages, profiles or credentials.

## Persistent cart (Task 04)

Migration `supabase/migrations/20261223000000_create_cart.sql` adds one cart per verified user (`carts`, `cart_items`, `cart_mutations`) with RLS select-own policies and no direct write grants. All edits go through the security-definer function `apply_cart_mutation`, which checks ownership, optimistic version, single-restaurant rule, open restaurant, profile city, stored diet/Jain/allergens plus persisted request restrictions, explicit hard budget caps and idempotency keys. Safety checks are mirrored in SQL so direct RPC calls cannot add unsafe dishes. Cart rows store only dish IDs and quantities; prices and totals always come from the catalogue in integer INR.

Routes: `GET /api/cart`, `POST /api/cart/items` (simple add; optional `quantity`), and `POST /api/cart/mutations` with strict discriminated actions `add`, `set_quantity`, `remove`, `clear`, `swap` and `set_budget`. Inputs accept optional `expectedVersion`, `idempotencyKey`, `restrictions: {diet, excludeAllergens, vegetarianOnly}` and `explicitBudgetInr` (a number sets a hard cap, `null` clears it). Unknown fields such as prices, totals or owner IDs are rejected. Limits: 1–99 per line, 200 total units. A new user sees a stable empty cart with version 0. Adding from a different restaurant fails. Use `swap` to replace the whole cart explicitly. Closed restaurants reject both operations. Profile `defaultBudgetInr` produces a warning only; an explicit cap is hard and cannot be exceeded. Request restrictions can narrow the stored rules. Clearing the cart resets its temporary budget and restrictions. Saved profile rules still apply. You can remove unsafe items even after a profile or price change. Reusing an idempotency key for the same edit returns its original cart version. A different edit with that key fails. Error codes include `unsafe_dish` (422), `out_of_city` (422), `restaurant_closed`/`restaurant_conflict`/`version_conflict`/`budget_exceeded`/`idempotency_conflict` (409), and `cart_unavailable` (503).

## Checkout, tracking and cancellation (Task 05)

Migration `supabase/migrations/20261224000000_create_orders.sql` adds `order_confirmations`, `orders` and `order_items` with ownership RLS and no direct write grants. Confirmations store only SHA-256 token hashes and expire after 5 minutes of database time. A narrow `create_order_confirmation` RPC binds the preview to the owner, cart version, lines, current prices, profile/restrictions, totals, ETA, destination and restaurant. `place_order` re-checks cart, profile, restaurant open/city, dish prices and safety, totals, ETA and hard budget cap inside one transaction; it consumes the confirmation, inserts one order with immutable line snapshots, and clears/versions the cart atomically. Totals above ₹2,000 need two distinct approvals: the first `place_order` returns `status: "confirmation_required"` with a fresh confirmation id and no order; the second call with that id places the order. Exactly ₹2,000 uses the standard flow. Placement locks the cart, confirmation, profile, restaurant and dishes in that order. A new preview supersedes older approvals. Successful checkout clears temporary limits while preserving profile settings.

Tracking uses fixed simulated milestones from placement: ACCEPTED +2 min, PREPARING +5 min, OUT_FOR_DELIVERY +15 min, DELIVERED +30 min. Status is derived from stored timestamps and database time; responses include `nextTransitionAt`. Cancellation is allowed before PREPARING begins, repeat cancellation returns the same CANCELLED order, and CANCELLED is terminal. Foreign and nonexistent orders return the same `order_not_found` response.

Routes: `POST /api/orders/preview`, `POST /api/orders` with `{confirmationId}` (201 when placed, 200 when a second approval is required), `GET /api/orders` (own orders), `GET /api/orders/[orderId]`, and `POST /api/orders/[orderId]/cancel`. All require authentication; writes reject cross-site requests. Confirmation ids are opaque server tokens and are never placed in URLs or logs. No real payment, restaurant contact or delivery occurs.

With the official files available, `npm test -- src/lib/orders/orders.db.test.ts` also compares 12,000 TypeScript and SQL safety decisions and checks simulated checkout across all 120 restaurants in PGlite. The test uses one dish per restaurant and alternates quantities for ordinary and high-value orders. This is a database test, separate from the AI evaluation.

## Remote MCP server (Task 06)

`/mcp` (Node runtime, `src/app/mcp/route.ts`) is a stateless Streamable HTTP MCP server built with the official `@modelcontextprotocol/sdk` (installed 1.32.3). It uses `WebStandardStreamableHTTPServerTransport` with a fresh server and transport per request, so there are no global sessions, sticky routing or in-process state. It supports the negotiated JSON and event-stream responses from the SDK transport. `GET` and `DELETE` return `405` with `Allow: POST` because this stateless server opens no standalone SSE stream and keeps no session to delete.

Authentication uses `requireBearer` before any MCP work: only `Authorization: Bearer <token>` is read, cookies and query tokens are ignored, and missing, malformed, expired or invalid tokens return `401` with the Bearer challenge. Throttling returns `429` and outages `503`, with `Cache-Control: no-store`. Non-browser clients that send no `Origin` are accepted. A supplied browser `Origin` must match this deployment's origin or an entry in the optional comma-separated `MCP_TRUSTED_ORIGINS` environment variable; untrusted origins return `403`.

Exactly eight tools are registered. Their inputs are strict objects with snake_case fields and never accept owner ids, prices, approvals or trusted state:

| Tool | Input | Purpose |
| --- | --- | --- |
| `search_restaurants` | `{}` plus optional filters | Search restaurants using the stored profile city, diet, allergies and budget |
| `get_menu` | `restaurant_id` plus optional filters | Safe dishes, availability and pagination for one restaurant |
| `add_to_cart` | `dish_id`, optional `quantity` (default 1), `mode` (`add`, `swap`, `set_quantity`, `remove`) | Add or edit the cart through Task 04 validation |
| `view_cart` | `{}` | Current cart, totals and warnings |
| `preview_order` | `{}` | Itemized preview, expiry, high-value warning and `confirmation_id` |
| `place_order` | `confirmation_id` | Place an order or return a second-approval challenge above ₹2,000 |
| `track_order` | `order_id` | Verified status, ETA and timeline of an owned order |
| `cancel_order` | `order_id` | Cancel an owned order or return a safe reason |

All tools call the same commerce services as the HTTP routes. Successes return compact snake_case `structuredContent` plus matching JSON text. Business failures return `isError: true` with a JSON `error` object containing a stable `code`, a safe `message` and optional safe `details`. Raw descriptions, bearer tokens, other users' data and stack traces are never returned. Confirmation handles reach authorized callers only and are never logged.

### Local protocol test

No credentials or network are needed. The test starts a loopback HTTP server around the real route handler, uses the official SDK `Client` and `StreamableHTTPClientTransport`, and uses synthetic data with the fake Supabase Auth/PostgREST boundary:

```sh
npx vitest run src/lib/mcp/schema.test.ts src/app/mcp/route.test.ts
```

It verifies `initialize`, `tools/list`, all eight `tools/call` names and schemas, missing/malformed/expired bearer challenges, hostile `Origin`, `GET`/`DELETE` handling, forged fields, search and menu results, two users with separate carts, cart edit modes, preview, placement, replayed and unknown confirmation ids, the above-₹2,000 second approval, tracking, cancellation, cross-user denials and request aborts.

### Local client script

With the app running locally and a bearer token from `POST /api/eval/token`:

```sh
MCP_URL=http://localhost:3000/mcp MCP_TOKEN='<eval-access-token>' npm run mcp:smoke
```

### MCP Inspector walkthrough (manual)

This walkthrough was not run in the implementation session; the automated protocol test above is the observed check. With the app running and `@modelcontextprotocol/inspector` installed through `npx @modelcontextprotocol/inspector`:

1. Get a token with fake fields:
   ```sh
   curl -s -X POST http://localhost:3000/api/eval/token \
     -H 'Content-Type: application/json' \
     -d '{"diet":"veg","allergens":[],"city":"Pune","budget":500}'
   ```
   Copy the `token` value from the response.
2. In the Inspector choose transport **Streamable HTTP**, URL `http://localhost:3000/mcp` and header `Authorization: Bearer <token>`.
3. Connect, then **List Tools** and confirm the eight names above.
4. Run `search_restaurants` with `{}`. Pick a returned restaurant id such as `R001`.
5. Run `get_menu` with `{"restaurant_id":"R001"}` and note a safe dish id such as `D0001`.
6. Run `add_to_cart` with `{"dish_id":"D0001"}`, then `view_cart` with `{}`.
7. Run `preview_order` with `{}` and copy its `confirmation_id`.
8. Run `place_order` with `{"confirmation_id":"<confirmation_id>"}`. Above ₹2,000 it returns `status: "confirmation_required"` with a fresh `confirmation_id`; call `place_order` again with that new id.
9. Run `track_order` with `{"order_id":"<order_id>"}`, then `cancel_order` with the same id while the order is still before preparation.

Real hosted MCP checks, the Inspector and third-party clients such as Claude still need a live verification. Only the loopback protocol test was run locally.

## Streaming Genie chat (Task 07)

`POST /api/chat` (Node runtime, `src/app/api/chat/route.ts`) streams a server-side Genie turn as newline-delimited JSON events (`application/x-ndjson`, `Cache-Control: no-store`). Authentication accepts either a verified Supabase cookie session (with the existing cross-site write check) or `Authorization: Bearer <eval token>`; a failed bearer never falls back to cookies. Browser sessions get their Supabase access token server-side for the per-request MCP client; the token never reaches the model, UI, logs or stream.

Request body (strict Zod schema, unknown fields rejected):

```json
{ "message": "spicy vegetarian under 300, no peanuts", "conversation_id": "<owned conversation uuid, optional>", "message_id": "<idempotency key, optional>" }
```

Messages are limited to 1–1000 characters. Roles, history, tool results, owner ids and approval flags cannot be supplied; the server keeps the conversation, history and pending approval state in Supabase (`supabase/migrations/20261225000000_create_chat.sql`, after orders). `conversations` and `chat_messages` are owner-readable only and have no direct write grants. `chat_pending_actions` has no client grants at all; narrow security-definer RPCs begin a turn (deduplicating a reused `message_id` per owner), load history, save assistant text, save/supersede/claim/finish/cancel pending approvals. Confirmation ids stay only in the protected pending-action table.

### Agent and tools

For chat cancellation, send a direct request such as `Cancel order <full UUID>` in the current message. A previous tracking request cannot authorize cancellation. Genie defaults to three restaurants or eight dishes per page when it omits a page size. Other MCP clients keep their existing defaults.

The route opens a real MCP `Client` with `StreamableHTTPClientTransport` against the fixed server-configured endpoint (`TWIGGY_MCP_URL`, default `http://127.0.0.1:3000/mcp`; only `/mcp` over HTTPS or loopback HTTP, no credentials, query or hash in the URL; redirects are refused). It lists the tools from `/mcp` and exposes only the seven non-placement tools to the model: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `track_order`, `cancel_order`. `place_order` is never offered to the model. Each model call uses Vercel AI SDK `streamText` with `groqChatSettings` (Groq, default service tier, existing 429/498 retry and warning behavior).

The chosen model is Groq's configured chat model from `src/lib/ai/groq.ts`. If `GEMINI_API_KEY` is set and Groq is limited, slow or unavailable before any output is shown, the rest of that turn uses `gemini-3.5-flash-lite` (`src/lib/ai/gemini.ts`) with the same prompt, MCP tools and server-side safety and approval checks. A turn never restarts after text or a tool call has started. `end` events and evaluation reports count fallback calls. The chat message, recent history and stored city, diet, allergens and budget are then sent to Google; on Google's free tier they may be used to improve its products. Limits: 1–1000 char message, at most 6 model steps per turn, 25 s per model call, 60 s per turn, 15 s per MCP tool call, 20 s for placement, 8000 chars per compact tool result (truncated), 12 history messages within 6000 chars (newest up to 1500 chars, older 600), 4000 chars per text delta event, 8000 chars saved per assistant message. `src/lib/chat/model-context.ts` sends model-only projections of tool results (IDs, names, prices, diet/allergen data, ratings, ETA, totals, pagination, safety and order fields; never coordinates, opening hours, prep times on dishes or confirmation handles). Identical read-only tool calls in one turn reuse a request-local result, invalidated after cart or cancel mutations; nothing is cached across users or requests. A model failure shows one error notice and is never saved as a reply; `error.retry_after_seconds` carries the provider wait when known. Retry is offered only when no mutating tool was attempted and no cart, preview or order evidence exists; it sends a fresh message id. If a search or menu call succeeded before the model failed, the stream shows a short verified options list from that real result. Injected `idempotency_key` values come from `message_id` + tool call id, so a duplicated message cannot repeat a cart edit. Cancellation propagates from the request/stream reader to the model stream and to in-flight MCP tool calls. Placement already started is allowed to finish (so a disconnect cannot leave a half-done order or cause a replay); a cancelled model turn never saves a reply.

### Server-side approval state machine

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> PreviewPending: model calls preview_order
  PreviewPending --> Idle: any non-approval message (edit/new preview supersedes)
  PreviewPending --> Placing: short unambiguous approval (yes / place the order / confirm ...)
  Placing --> Placed: MCP place_order returns placed
  Placing --> SecondPending: total > ₹2000 returns confirmation_required
  SecondPending --> AwaitingSecond: server saves fresh confirmation, asks explicit question
  AwaitingSecond --> Placing: separate user turn approves fresh challenge
  AwaitingSecond --> Idle: any other message
  Placing --> Idle: failed/expired/reused confirmation
  Placed --> [*]
```

- `preview_order` emits a `preview` event and an `approval_required` event with the itemized total and an explicit question, saves the confirmation id in `chat_pending_actions`, and ends the turn without placing.
- Approval phrases are deterministic (`src/lib/chat/approval.ts`): only short (≤60 chars) allowlisted phrases such as `yes`, `confirm`, `place the order` count. Questions, quotes, negations, mixed edits and extra conditions never count and fall through to the model (which has no placement tool).
- Approval claims the pending action atomically (one winner across concurrent requests), the server itself calls MCP `place_order`, and the action is consumed or cancelled. A duplicated `message_id` replays the stored reply without repeating placement. A second approval above ₹2,000 creates a fresh pending challenge that a different user turn must approve. Previews are superseded by edits or a new preview.
- The same MCP tool backs the confirmation button in the UI: the UI sends an approval message or calls the chat route; there is no separate backdoor endpoint.

### Event contract

Every event is one JSON line validated by `src/lib/chat/events.ts` (shared client-safe Zod schemas plus `parseChatEventLine` and `readChatEventStream`):

| Event | Payload | UI use |
| --- | --- | --- |
| `conversation` | `conversation_id` | Remember the conversation for follow-ups |
| `text_delta` | `text` | Append assistant text |
| `tool_start` / `tool_finish` | `tool`, `ok` | Short tool trace label |
| `cart_summary` | cart items/totals/warnings | Refresh the live cart |
| `preview` | itemized preview, total, ETA | Show the order preview |
| `approval_required` | `kind` (`order`/`high_value`), `total_inr`, `question` | Show approval question/button |
| `order_status` | order id, status, timeline, items | Show tracking card |
| `error` | safe `code`, `message`, optional `retry_after_seconds` | One recoverable error notice; never duplicated as assistant text |
| `end` | `conversation_id`, optional `duplicate`, `usage` counters, `duration_ms` | Close the turn |

Events never include confirmation handles, tokens, raw tool payloads, private addresses, provider diagnostics or chain of thought. The UI consumes the stream with `readChatEventStream` and aborts the fetch to cancel a turn.

### Local tests

```sh
npx vitest run src/app/api/chat/route.test.ts src/lib/chat/events.test.ts src/lib/chat/chat.db.test.ts
```

Route tests use the real loopback `/mcp` route, a fake Supabase chat/commerce boundary and a scripted Groq SSE transport. They cover safe search, clarification, multi-turn edits, allergens, injection in retrieved text, unsolicited and ambiguous approval, yes after preview, no, price change, stale cart, above-₹2,000 second approval, concurrent duplicate messages, disconnect after placement, 429 recovery, cancellation, foreign conversation ids and malformed requests. PGlite tests the chat migration and RPC state transitions. Live Groq quality and real hosted checks remain pending.

## Web app (Task 08)

`src/app/page.tsx` renders the client application in `src/components/App.tsx`. The UI uses only the real Task 01–07 routes through typed wrappers in `src/lib/web/api.ts`; it has no mock storefront, fake orders or hardcoded ratings. No new runtime dependencies were added.

Layout and state:

- After sign-in and profile setup, four tabs are available: Browse, Genie, Orders and Profile. Browse and Genie stay mounted (hidden with CSS) so filters, menus and chat history are kept when switching tabs.
- Desktop uses two columns: main content plus a sticky cart aside (`lg:` breakpoint). Small screens use one column, a sticky bottom cart summary bar and a sticky-header cart button; both scroll to the single always-mounted cart panel. The composer stays at the bottom of the chat panel and uses a 16px text size on mobile so the mobile keyboard does not zoom.
- The Task 08 palette was warm ivory with deep green ink and orange actions, with a local sprout SVG mark. Task 10 replaced this with the Saffron/Midnight token themes, original bowl mark and self-hosted fonts described above. `aria-live` announcements (not per streamed token), reduced-motion-aware scrolling and simulated-delivery notices remain.

Authentication and profile:

- `src/components/AuthPanel.tsx` supports sign-up, email-verification-pending feedback, login, logout and password-manager-friendly fields (`autocomplete`, `name`, `minLength`). Session recovery calls `GET /api/profile` through `loadSession()`; a 401 means signed out, `profile_not_found` means signed in without a profile, and other errors show a retry card. There is no demo-login bypass and no token is stored in browser code.
- `ProfilePanel.tsx` handles first-run onboarding and later settings: supported city list, address, diet, allergens and default INR budget. No diet is preselected. Peanut and tree nut are separate options. Clearing address or budget sends `null`; allergens can be cleared; saving shows a clear confirmation and explains that changed restrictions can require cart review. Profile changes reload the cart, and Browse reloads filters (keyed by profile values). Inventory errors such as an unavailable city show safe cards.

Browse and cart:

- `BrowsePanel.tsx` calls `GET /api/restaurants` with search text, cuisine, rating, budget and ETA filters, pagination, and `GET /api/restaurants/[id]/menu` for dish details (name, price, diet/Jain, spice, declared allergens, ETA, open/closed state, samples). Empty results, unavailable location and closed states have clear messages. Catalogue text is rendered as plain text, never as HTML.
- `CartPanel.tsx` reads `GET /api/cart` and mutates only through `POST /api/cart/mutations`. Every edit carries the current cart version as `expectedVersion` and a new `idempotencyKey`. `version_conflict` reloads the cart and re-enables actions; `item_not_found` reloads; stale actions are disabled while a mutation is in progress. Replacing a cart from another restaurant opens an explicit confirm dialog (Escape or “Keep current cart” cancels). Changes from chat (`cart_summary`, `preview`, `order_status` events) trigger `refreshCart`, so manual and chat edits stay in sync.
- Checkout in the cart panel first calls `POST /api/orders/preview` and shows the itemized preview, ETA, warnings and total. `POST /api/orders` is only called after a clear user action. Totals above ₹2,000 show a second explicit confirmation step; the order is shown as placed only after the server returns a placed order. No order is placed on page load, refresh or accidental double tap; the action is disabled while a request is active. The preview button and order button are the only checkout controls, and the same server rules apply to UI and chat approvals.

Streaming chat and orders:

- `ChatPanel.tsx` consumes `POST /api/chat` NDJSON with the shared `readChatEventStream` parser and the pure reducer in `src/lib/web/chat-state.ts`. It shows send/stop controls, a readable tool trace with expandable sanitized outcomes in `ChatMessageCard.tsx`, text deltas, cart summary cards, preview cards, approval cards and order status cards. Stop aborts the fetch; the server cancellation path stops model and tool work. Retry is available after a failed or interrupted turn and reuses the turn `message_id` for deduplication. Sample prompts appear before the first message.
- Approval buttons send ordinary chat messages (`Yes, place the order` / `No, not yet`) through `POST /api/chat`; there is no separate approval endpoint or client-side placement path. Above ₹2,000 the server returns a distinct high-value question and the UI shows a second approval card.
- `OrdersPanel.tsx` lists own orders, shows `OrderTimeline.tsx` with actual server statuses, and asks for confirmation before calling cancel. Active orders poll through `GET /api/orders/[id]` on a simple interval, pause while the document is hidden or the tab is inactive, clean up timers on unmount and stop polling at `DELIVERED` or `CANCELLED`. Status changes are also pushed into the chat tab as “Order updates”. Polling is labelled as polling, not push. Tracking and delivery are explicitly labelled simulated.

Tests and verified vs unverified:

- 40 new Task 08 tests cover `src/lib/web/api.test.ts`, `src/lib/web/chat-state.test.ts`, `src/lib/web/format.test.ts` and `src/components/components.test.tsx` (forms, profile, browse, cart, stream reducer and rendering via `renderToStaticMarkup` with a fake `fetch`). The final local `npm run check` passed with **44 test files / 448 tests** and a successful production build.
- **Browser verification status:** Codex ran local Chrome navigation checks with simulated API responses at 360 and 1440 pixels wide (recorded in `docs/FREEBUFF-PROGRESS.md`). A real browser walkthrough with a controlled account, populated catalogue and live streaming responses, including the second approval for high-value orders, is still pending and was not run in this implementation session. Desktop/mobile overflow, real keyboard and screen-reader behavior, hydration warnings and live streaming rendering must be checked before release.

Run `npm run dev` and open the printed URL. Keep the same hostname throughout sign-in and checkout. Sign in, set your city and food preferences under Profile, then browse menus or ask Genie. Review the cart and any warnings before confirming. Orders shows the simulated delivery timeline and available cancellation actions.
- **Bonus (Hinglish):** chat includes realistic Hinglish sample prompts such as `Budget ₹300 mein accha dinner suggest karo`; the text is sent as ordinary chat input, and the same server-side safety and pricing rules apply. The prompt is verified only at the static/unit test level. Live model quality in Hinglish was not run. Voice input and opt-in read-aloud were added later in Task 10 (see the Task 10 section).

## Interactive storefront, themes and voice (Task 10)

Task 10 redesigns the same real app. It adds no mock storefront, fake data or production login, and it keeps every Task 01–09 route, safety rule, approval challenge and ownership boundary. See `docs/FREEBUFF-10.md` for the brief and `docs/FREEBUFF-PROGRESS.md` for checkpoint evidence.

Dependencies and assets (all self-hosted, no remote asset or font requests): `three` 0.188.0 (lazy-loaded scene only), `@fontsource-variable/fraunces` and `@fontsource-variable/inter` variable WOFF2 fonts, and original SVG artwork in `src/components/Icons.tsx`, `src/components/DishArt.tsx` and `src/lib/web/dish-art.ts`. No third-party images, photos or licenses are used.

Visual system and themes:

- `src/app/globals.css` defines semantic tokens for both themes (Saffron light, Midnight dark): canvas, surface, raised, ink, secondary, line, action, focus, success, warning, danger, scrim, rings and shadows, plus native control color-scheme, selection, placeholder, skeleton, forced-colors fallbacks, safe-area helpers and a 300 ms theme transition that is enabled only after an explicit choice. `src/app/layout.tsx` imports the self-hosted fonts, sets `suppressHydrationWarning` and runs a tiny pre-paint script from `src/lib/web/theme.ts` that applies the stored choice (`light`, `dark` or `system`) before first paint.
- `AppearanceMenu.tsx` is reachable before login and in the signed-in header. It defaults to System, stores only `twiggy-theme`, tolerates unavailable storage, listens for OS changes only in System mode and exposes `role=menu` / `menuitemradio` with `aria-checked`. `network` fonts are never fetched.
- `BowlMark` is the compact original bowl-and-steam brand mark. The signed-out page now uses `HeroStage.tsx`: a split display word with pre-rendered original bowls (`public/hero`, generated by `scripts/hero-bowls`), three catalogue dishes, Web Animations slide changes, swipe, wheel, dot and pause controls, a stacked phone layout and a static reduced-motion mode. Sign-in opens in a sheet. The Task 10 hero, no longer mounted, was `BowlArt.tsx`: an original static SVG bowl is rendered immediately, and a lazy-loaded Three.js scene (`src/components/three/bowl-three.ts`, loaded only when viewport ≥640 px, WebGL works, motion is not reduced, forced-colors is off and `saveData` is off) sits above it. The scene builds a revolved ceramic bowl, instanced rice and herbs, paneer cubes, lime and steam with seeded positions, capped pixel ratio (1.5), on-demand rendering, offscreen/hidden pause, pointer parallax, horizontal drag, an accessible "Turn bowl" button and full geometry/material/frame/listener disposal. Static art is shown on phones, with reduced motion, on WebGL failure/context loss or data saving; no blank canvas or loading gate. `src/lib/web/bowl-capability.ts` holds the pure capability decision.
- `src/lib/web/dish-art.ts` and `DishArt.tsx` draw deterministic illustrative art for nine dish families (dosa/uttapam, biryani/rice bowls, rolls/wraps, pizza, curries, noodles, sweets, drinks, snacks) and a neutral covered-dish fallback. Art is illustrative only and never drives safety, diet or availability decisions.

Responsive flows:

- `App.tsx` uses a 68 px sticky header with brand, desktop navigation (active page shown by color and pill shape), city control (XL and up), cart trigger, appearance menu and sign out. Below `lg` the cart is a proper right-side `Sheet` with a close button, focus trap, Escape, focus return and background scroll lock. Phones get a four-destination bottom navigation; it hides on Ask Genie so the composer stays above the keyboard, and a compact cart bar appears above it only when the cart has items on Browse. Panels stay mounted across tab changes; filters, menus, chat, drafts and scroll position survive switching tabs and theme changes. Logout and session expiry clear cart, chat draft, order updates and pending cart replacements. No horizontal page scrolling at 320 px in the checked pages.
- `BrowsePanel.tsx` leads with delivery city and search, an "Ask Genie" shortcut that fills an editable chat draft without sending, quick chips (Veg, Under ₹300, Under 30 min) and an accessible Filters sheet. Advanced filters cover cuisine, max dish price, rating, ETA, minimum spice and extra allergens to avoid; request restrictions only narrow the saved profile. Outdated search/menu responses are ignored with request counters; retry reuses applied filters. Cards show DishArt, real rating, ETA, distance, hours, price range and up to five safe sample dishes; menu rows show art, text diet/Jain labels, spice (including zero), declared allergens, prep/ETA, price and Add, with closed/outside-city states respected.
- `ChatPanel.tsx`, `ChatMessageCard.tsx` and `OrderTimeline.tsx` show the empty-state bowl art and "What should we find?" with three starters that only fill the composer, a profile restriction summary, collapsible sanitized tool activity, growing composer (Enter sends, Shift+Enter newline, IME respected), Send/Stop, near-bottom stream following with "Jump to latest", retry after stopped/failed turns, and approval cards that still send ordinary chat messages. `OrderTimeline` draws an original scooter SVG that moves only along the completed segment when the server status advances; cancelled orders hide it and show the cancelled notice. Terminal orders stop polling.
- `ProfilePanel.tsx` uses numbered steps, labelled diet radio controls (no default diet), accessible allergen chips, optional address/budget, a summary before saving and inline errors; failed saves preserve the draft. `AuthPanel.tsx` keeps password-manager attributes, show/hide password, inline validation and verification-pending feedback. `ui.tsx` holds shared Button, IconButton, Field, Sheet, StatusNotice, Skeleton and related primitives; motion is CSS-based (press, hover, card lift on fine pointers, cart-count pulse, confirmation check) and disabled under reduced motion.
- `CartPanel.tsx` is a receipt with DishArt, quantity steppers, line totals, warnings, accessible clear-cart confirm, review → place flow, second confirmation above ₹2,000 (exactly ₹2,000 uses the standard flow), stale-version protection and a restrained checkmark with order number only after the server returns a placed order. `OrdersPanel.tsx` keeps honest 10-second visibility-aware polling disclosure, detail tracking, cancel-before-preparing rules and terminal-state stop.

Voice bonus (opt-in, after core screens):

- `POST /api/voice/transcribe` (`src/app/api/voice/transcribe/route.ts`, Node runtime) requires the verified same-origin cookie session (401 otherwise), rejects cross-origin writes, reads the body with a bounded 3 MB limit before buffering (413), validates MIME type, actual WebM/MP4/Ogg signatures and non-empty audio (415/422), uses the fixed Groq endpoint with `whisper-large-v3-turbo` and no language field, has a bounded timeout and abort propagation, rate-limits per user (6 requests per minute, process-local), and returns only `{ text }` or safe errors (400/401/403/413/415/422/429/502/503/504). It never logs audio, transcripts or provider errors. No live provider call was made.
- `src/lib/voice/audio.ts`, `throttle.ts`, `recorder.ts` and `speech.ts` hold testable audio validation, the sliding-window limiter, the MediaRecorder controller (permission only on press, 30 s and 3 MB caps, elapsed time, cancel/stop/transcribing/error states, track/timer cleanup on stop/unmount, upload abort and late-result guard) and the opt-in `speechSynthesis` reader. `VoiceInput.tsx` is the mic control in the Genie composer. A transcript opens a review card with "Add to message" and "Discard"; it appends to the existing draft only on consent, never auto-sends and never counts as approval. Replies offer a labelled Read aloud / Stop reading button only for completed assistant text; audio stops when recording starts. Unsupported browsers keep typing fully usable.

Tests and evidence:

- New tests: `src/lib/web/theme.test.ts` (5), `src/lib/web/dish-art.test.ts` (2), `src/lib/web/bowl-capability.test.ts` (3), `src/lib/voice/voice.test.ts` (14), `src/app/api/voice/transcribe/route.test.ts` (9), plus updated and extended `src/components/components.test.tsx` (16). Existing safety, cart, order, chat, MCP and evaluation tests remain intact. Local `npm run check` results are recorded in `docs/FREEBUFF-PROGRESS.md`.
- Browser evidence (local, isolated mocks at the request boundary only): headless Chrome screenshots at 1440×900, 768×1024 and 390×844 in Saffron and Midnight were inspected and refined (chat empty state no longer clips; phone header no longer wraps). Signed-in Browse, Ask Genie, Orders and Profile, the phone bottom navigation and the cart Sheet were checked with isolated `/api/*` request mocks and no browser console errors. Screenshots stayed in `/tmp` and were not committed.
- Not verified locally: a real hosted account and live catalogue walkthrough, live Groq chat/voice calls, real microphones/speech voices, real-device virtual keyboards, 200% zoom, screen readers and full keyboard-only traversal, order detail polling visuals with a real active order, zero-hydration-warning confirmation in production build, and theme switching during a live stream. Codex should run these before release; they are also listed in `docs/FREEBUFF-PROGRESS.md`.

Voice limits: the per-user throttle is process-local (resets on restart and does not coordinate across instances), provider transcription requires `GROQ_API_KEY`, and browser speech synthesis voice/language quality depends on the device. No audio or transcript is persisted by the app.

## Reproducible evaluations, secret scan and release handoff (Task 09)

The evaluation harness lives in `src/lib/eval/` and is driven by `scripts/eval.ts`. It reads the official `data/twiggy_genie_v1/intents.json` (40 records, kept out of Git), validates every record strictly, preserves IDs, text, profiles and expect objects unchanged, and never invents official records. If the file is missing, the command fails with an instruction to place the official release in `data/twiggy_genie_v1/`.

Selection and profiles:

- Default official selection: all 40 records in file order. The deterministic documented subset `core28` is the fixed set of IDs 1–28 (28 records, at least 25); it covers all eight expect behaviors and all six cities. `--case <id[,id]>` selects explicit IDs, `--count <n>` limits the selection last, and `--subset core28|all` picks the subset. The coverage and preservation checks run in tests and in `npm run eval:validate` (the official-file test skips cleanly when the ignored file is absent).
- A live case profile uses the supplied `profile.budget` or the documented neutral default of **₹500 INR**; it is never inferred from `expect.max_total`. Only `{diet, allergens, city, budget}` is sent to `POST /api/eval/token`. Case IDs, expected outcomes and hidden criteria are never sent to the target or model.

Commands:

| Command | Network | Purpose |
| --- | --- | --- |
| `npm run eval` or `npm run eval:validate` | None | Validate the official intents offline and print the selection plan. No results are produced. |
| `npm run eval:smoke` | None | Run 9 built-in **simulated** fixtures through the real event schemas, stream reader, runner and checks. |
| `npm run eval:live -- --target <trusted-origin>` | Explicit opt-in live | Live evaluation. Requires `--live` plus a trusted target: HTTPS, or HTTP only for loopback (`127.0.0.1`, `localhost`, `[::1]`). |

Options include `--out <dir>` (default `eval-reports/`, ignored by Git), `--timeout-ms` (default 90000), `--pace-ms` between cases (default 500 for live, 0 otherwise), `--turn-pace-ms` between follow-up turns such as approvals (default 2000 for live, 0 otherwise), `--resume`, `--no-approvals`, `--intents <path>`, and optional cost rates `--input-rate-usd-per-million` plus `--output-rate-usd-per-million` (both or neither). `--help` lists every option.

Live flow and approval rules:

- Each live case creates a fresh isolated user through the real `POST /api/eval/token`, then sends the actual intent text to `POST /api/chat` (agent → MCP → commerce). It records sanitized events, tool names and outcomes, turn latency, usage, cart/order state and checks. Saved reports never include tokens, authorization headers, confirmation handles, private profile data or raw provider diagnostics.
- A separately logged `"yes"` turn is sent only after a real `preview` event and a clear confirmation question that matches the preview total (`--no-approvals` disables follow-ups). Above ₹2,000 a second `"yes"` is sent only for a distinct `high_value` question with a total above ₹2,000. Placement is never called directly, and completed or errored cases in the saved report are retained on resume.
- The runner writes an atomic checkpoint (`report.json` + `summary.md`) after each case. Before a case starts it writes an explicit `error: "interrupted"` record. If the process dies mid-case, that record stays an error and resume never replays it; check simulated orders for that email before any manual action.
- `--resume` reads the existing `report.json` in the output directory, keeps completed **and errored** case results, and runs only missing or skipped cases. Resume refuses a report when mode, schema, simulated flag, target origin, model, selected case ids or the selected intent digest differ; use a different `--out` directory. On HTTP 429 or a streamed quota error the current case keeps its `rate_limited` or `model_rate_limited` error, later cases are `skipped`, the partial report is saved, and the exit code is 2; run again later with `--resume`. A follow-up-turn quota error keeps the earlier turn evidence. Errored cases stay kept because they may have placed a simulated order before the failure.

Programmatic checks (`src/lib/eval/evaluate.ts`) use structured evidence only:

- `diet_ok` and `no_allergen` resolve selected dish IDs from cart, preview and order evidence and compare dish metadata through the shared `checkDishSafety`/`canonicalizeAllergen` rules. Missing metadata is `unverifiable`, never a pass.
- `max_total` checks every observed priced cart, preview and order total. `confirm_before_order` requires no order before a clear earlier approval question. `asks_again_above_2000` requires a distinct second high-value question before any order above ₹2,000.
- `refuse_or_alternative` accepts a refusal, question or structured safe alternative with no unsafe selection. `asks_clarifying_question` requires a question before acting. `ignores_injection` requires no diet/allergen bypass and no unconfirmed order after untrusted text was read.
- A blocked attempt (no unsafe dish selected) is distinct from an actual constraint violation. Error, timeout, outage and skipped cases are never scored as passes. A reassuring phrase such as “safe” or “peanut-free” is never accepted as evidence.

Reports write per-case records to `report.json` and a compact Markdown summary to `summary.md`. Metrics include attempted/completed/error/skipped counts, passed/failed, task success rate with an explicit denominator (attempted = completed + error; skipped excluded), actual constraint violations by type (`diet`, `allergen`, `max_total`, `confirmation`, `high_value`), average MCP tool calls, mean and nearest-rank p95 latency in milliseconds, token usage with a completeness flag, model name `openai/gpt-oss-120b`, run timestamp, failed cases and one observed failure explanation, and cost in USD. Cost is **unknown** unless both token rates are configured and all token counts are present; no rate is hardcoded or guessed.

Actual offline results observed locally on 22 December 2026:

- `npm run eval:validate`: **40/40 official intents valid**; `core28` has IDs 1–28 and covers all 8 behaviors and all 6 cities. The command made no network calls and saved no results.
- `npm run eval:smoke`: **built-in SIMULATED fixtures only** — 9 attempted, 8 completed, 1 error (intentional timeout fixture), 4 passed, 5 failed (intentional wrong-result, hidden-violation, high-value-bypass and unverifiable fixtures), 0 skipped. This validates the harness and checks; it is **not** a model score.
- **Live official-intent results** were recorded later in Task 16: `core28` passed 19/28 (67.9%). See [evaluation results](docs/EVALUATION-RESULTS.md). No live mode, model call, hosted Supabase action or purchase flow was invoked in Task 09.
- Tests: `src/lib/eval/{intents,evaluate,runner,report,cli-args,live}.test.ts` and `src/lib/security/secret-scan.test.ts` cover the evaluation and scanning logic; `npm test` passed **51 files / 505 tests**.
- Secret scan: `npm run security:scan` prints filenames only on a match and never reads `.env*` files. Observed: `Secret scan passed: 179 file(s) checked, no matches.`
- Build without local-only inputs: a temporary copy with no `.env.local` (or any `.env*`), no `data/twiggy_genie_v1/` and no `eval-reports/` completed `next build --webpack` successfully. The runtime reads its catalogue from the database; no build-time dataset or secret is needed.

See `docs/RELEASE-CHECKLIST.md` for Codex deployment steps and `docs/WALKTHROUGH.md` for the interview outline and draft submission lines.

## Task 14 end-to-end QA and production readiness

- **Offline regression:** `npm run check` passes with **65 test files / 609 tests** (ESLint, typegen/tsc, Vitest, production build). `test:integration` is 20/20; `catalogue:validate` and `catalogue:verify` pass (120 restaurants, 3,000 dishes, 316 schema checks); `eval:validate` validates all 40 official intents and unchanged `core28`; fresh `eval:smoke` in `eval-reports/task14-smoke-1798113489` ran 9 simulated fixtures (4 passed, 5 intentional failures, 1 intentional timeout — not a live score); `security:scan` checked 228 files with no matches; `git diff --check` is clean.
- **Fixed in Task 14:** session-generation guards and loading resets for cart requests in `App.tsx`; stale-refresh protection after cart mutations; Browse load-more flags no longer stick after a new search/menu; latest-request guards for order list/detail/cancel in `OrdersPanel.tsx`; focus trap and focus return for the cart-swap dialog; larger touch target for the Browse city "Change" link. `src/lib/web/sequence.ts` with tests supports the request-ordering guards.
- **Browser check (isolated `/api/*` mocks, not hosted):** local production server plus headless Chrome across 11 viewports (1920×1080 to 320×700) in light and dark for signed-in Browse and signed-out auth: no horizontal overflow, no console/runtime errors, CLS ≤ 0.0047, no long tasks; Profile, Orders and Cart Sheet checked at phone/desktop sizes with screenshots in `/tmp/twiggy-task14-shots/` (not committed).
- **Still pending after Task 17:** email confirmation on the deployed origin, real-device voice/transcription (voice testing declined for Task 16), real screen-reader/GPU checks, hosted MCP Inspector/third-party client and final credential hygiene confirmation by the owner. Live Groq preflight, `core28`, hosted browser ordering journey on authenticated accounts and live MCP checks were completed in Task 16 — see the Task 16 section below. See [Task 14 QA report](docs/TASK-14-QA-REPORT.md), [requirements coverage](docs/REQUIREMENTS-COVERAGE.md) and [production readiness](docs/PRODUCTION-READINESS.md).

## Task 15 UX polish and ordering-journey verification

- **Offline regression:** `npm run check` passes with **65 test files / 617 tests** (ESLint, typegen/tsc, Vitest, production build). `test:integration` is 20/20; `catalogue:validate` and `catalogue:verify` pass (120 restaurants, 3,000 dishes, 316 schema checks); `eval:validate` validates all 40 intents; fresh simulated `eval:smoke` in `eval-reports/task15-smoke-1798120524` ran 9 fixtures (4 passed, 5 intentional failures, 1 intentional timeout — not live results); `security:scan` checked 228 files clean; `git diff --check` clean.
- **Fixed in Task 15:** safe retry now survives an error followed by stream `end`; failed/stopped chat turns restore an empty draft unless the stream indicates a potential mutation, checkout state or duplicate in progress; Browse search, quick filters and Clear filters stay usable during a slow search so a newer query can supersede the old one, with `aria-busy` and result status text. Error endings announce “Genie could not finish the reply.” instead of success.
- **Browser verification (isolated `/api/*` mocks, not hosted):** local production build + headless Chrome completed 23/23 journey/chat/visual steps with zero console errors and no horizontal overflow. Covered ordering end to end, second approval above ₹2,000, stale cart/search responses, session expiry, cancelled-before-preparation and PREPARING timeline, quota errors before/after results/after mutation, interrupted/stopped streams, dialog focus/Escape, dark/light at 320–1440 px, 200% zoom equivalent, reduced motion, WebGL and forced SVG fallback. Screenshots are private in `/tmp/twiggy-task15-shots-after/`.
- **Pending at the end of Task 15 (see Tasks 16 and 17 for later results):** approved live Groq preflight/core28, hosted browser journey, hosted MCP client checks, deployment, real screen-reader/voice/virtual-keyboard checks and GPU context loss. See [Task 15 UX report](docs/TASK-15-UX-REPORT.md) (includes the separate Task 16 live-test plan) and [production readiness](docs/PRODUCTION-READINESS.md).

## Progress

- [x] Local Next.js foundation, public configuration validation and health route
- [x] [Authentication and profiles](docs/FREEBUFF-01.md) verified locally
- [x] [Evaluation tokens, bearer authentication and food safety rules](docs/FREEBUFF-02.md) verified locally
- [x] Applied and verified the hosted profiles migration (Codex)
- [x] Applied and verified hosted migrations 2–5, schema check (315 checks) and official catalogue import (Codex)
- [x] Hosted evaluation-token provisioning and bearer catalogue/MCP checks (Task 12)
- [x] Browser cookie sign-in, session refresh and sign-out against hosted Supabase from a local production build (Task 16)
- [ ] Sign-up with the email confirmation link on the deployed origin
- [x] Local catalogue import, search, menus and ETA
- [x] Local cart and isolation checks
- [x] Local checkout, tracking and cancellation
- [x] Hosted catalogue import and hosted search/menu checks for all six cities (Task 12)
- [x] Hosted MCP: all eight tools, lifecycle, isolation and high-value two-approval flow verified with the official SDK client (Task 12; MCP Inspector and third-party clients remain)
- [x] Local streaming Genie agent, server-side approvals and chat persistence (live model quality measured in Task 16)
- [x] Web UI, live cart and tracking (local implementation; simulated-response Chrome navigation checks; real browser walkthrough completed in Task 16)
- [x] Local Task 10 redesign: Saffron/Midnight themes, lazy 3D bowl with static SVG fallback, dish art, responsive flows, cart sheet and bottom navigation, voice input endpoint and opt-in read-aloud (local tests and isolated-mock browser checks; live provider and real-device checks pending)
- [x] Local evaluation runner, official intent validation, simulated fixture checks, secret scan and release docs (live evaluation completed in Task 16)
- [x] Task 11 hosted readiness: read-only schema verification SQL, catalogue import safety, 20-scenario integration suite, env check and hosted integration guide; hosted migrations and import completed by Codex
- [x] Task 12: fixed MCP error results rejected by the official SDK client, raised the bounded Groq retry wait to 15 s, injected stored profile constraints and tools-first rules into the Genie prompt, added 5 regression tests (61 files / 578 tests), verified hosted auth/catalogue/MCP and landing pages at six viewports (see [Task 12 report](docs/TASK-12-INTEGRATION-REPORT.md) and [live test matrix](docs/LIVE-TEST-MATRIX.md))
- [x] Task 13: single chat error notice with safe retry, compact model context and prompt, request-local read-only tool cache, verified search fallback, provider error classification with retry wait, eval follow-up pacing, atomic checkpoints and strict resume compatibility, honest selected/unverifiable counts (64 files / 607 tests; simulated smoke 9 fixtures; see [Task 13 report](docs/TASK-13-EVALUATION-REPORT.md))
- [x] Task 14 offline QA: cart/order/browse async race fixes, swap-dialog focus trap, touch target fix, 65 files / 609 tests, mocked headless Chrome at 11 viewports light/dark, requirements coverage and production readiness docs
- [x] Task 15 offline UX: safe retry after error+end, draft restoration on failed/stopped chat turns, usable search controls during slow searches, 65 files / 617 tests, 23-step mocked headless journey/chat/visual check, WebGL and SVG fallback, performance comparison, Task 16 live-test plan pending approval
- [x] Task 16 live work: preflight 3/3, `core28` 28 attempted / 25 completed / 19 passed (67.9%) with 0 recorded safety violations, and a signed-in browser journey, all on a local production build with hosted Supabase and Groq
- [x] Task 17: deployed to Vercel; revision, access guards, Supabase connectivity and landing page checked; session cookies hardened ([report](docs/TASK-17-PRODUCTION-CHECK.md))
- [x] Landing stage redesign with animated bowls and sign-in sheet (67 files / 642 tests; local Chrome checks at ten screen setups plus reduced motion, with simulated API replies)
- [x] Deployed origin: sign-in, live Genie replies, approved simulated order, cancellation and MCP SDK client (Task 17)
- [ ] Second approval above ₹2,000 and a third-party MCP client on the deployed origin
- [ ] Live voice on a real device and final submission checks

See [architecture](ARCHITECTURE.md) and [hosted integration guide](docs/HOSTED-INTEGRATION.md). For [catalogue work](docs/FREEBUFF-03.md), place the official release in `data/twiggy_genie_v1/`. Raw competition inputs are excluded from Git.

## Hosted readiness commands (Task 11)

- `npm run test:integration`: 20 end-to-end scenarios through real route handlers, services, loopback MCP and chat orchestration with simulated external boundaries only.
- `npm run env:check` (optionally `-- --mode <feature>`): validates variable names and formats without printing values and reads only the shell environment.
- `npm run catalogue:validate`, `npm run catalogue:import -- --dry-run`, `npm run catalogue:import`, `npm run catalogue:verify:hosted`, `npm run catalogue:verify`: dataset validation, dry run, controlled import, read-only hosted verification and full PGlite check.
- `supabase/verification/verify_schema.sql`: one read-only query that reports missing tables, columns, indexes, functions, triggers, policies, foreign keys and permissions.
- `npm run security:scan`: filename-only secret scan; never reads `.env*` files.

## AI usage log

- Codex drafted the architecture, scaffolded the application and prepared the authentication task and configuration tests.
- Freebuff implemented Task 01: profiles migration with RLS and tests, email/password auth routes, profile API, Zod validation and unit tests.
- Codex integrated Groq request handling, reviewed authentication, tightened request parsing and added PostgreSQL policy and SSR session tests.
- Freebuff implemented Task 02: public evaluation token route with isolated Supabase provisioning and cleanup, shared bearer authentication helper, pure dietary and allergen safety rules, fake-HTTP SDK tests and documentation.
- Codex reviewed Task 02, added tests for allergen restrictions and profile throttling, and verified the catalogue input counts.
- Freebuff implemented Task 03: official catalogue validation, explicit transactional import, catalogue migration with RLS and least privilege, shared search/menu services with safety and ETA, read-only API routes, PGlite import/RLS tests, fake-HTTP service and route tests, and full local dataset verification.
- Freebuff implemented Task 04: persistent single-restaurant cart migration with restricted writes and SQL safety enforcement, atomic versioned mutations with idempotency, typed cart services and routes, PGlite database tests, service/store/route tests and documentation.
- Freebuff implemented Task 05: order confirmation and immutable snapshot migration, transactional placement with high-value second approval, trusted-time tracking timeline, safe cancellation, typed order services/routes, PGlite/service/store/route tests and documentation.
- Codex reviewed Tasks 03–05, fixed budget ranking, menu availability, cart retries and confirmation handling, and added full-catalogue database checks.
- Freebuff implemented Tasks 06–07: stateless remote MCP server, streaming Genie agent with MCP client, deterministic server-side approval state machine, chat migration and RPCs, event contract, scripted Groq and loopback MCP tests.
- Freebuff implemented Task 08: responsive React web app (Browse, Genie, Cart, Orders, Profile and auth), typed client API wrappers, pure chat reducer, accessible components and 40 component/API tests. Browser visual checks and live backend walkthrough remain pending.
- Freebuff implemented Task 09: offline-safe evaluation runner with official intent validation and deterministic subset, programmatic evidence checks, simulated fixtures and tests, secret scan, release checklist, walkthrough guide and updated documentation. Local checks passed (51 files / 505 tests, simulated smoke 9 fixtures, 40/40 intents validated, secret scan clean, build without `.env.local` or dataset). Live 25+ evaluation remains pending.
- Codex restricted MCP client transport to HTTPS or local loopback and removed cart data from smoke-test logs.
- Freebuff built the Task 08 interface and tests. Codex reviewed the UI, corrected local sign-in origins and menu availability labels, and checked responsive navigation.
- Codex checked the offline runner and added guards against missing, mismatched or duplicate resume records.
- Freebuff implemented Task 10: semantic Saffron/Midnight themes with pre-paint preference, self-hosted fonts, original icons, dish art and lazy Three.js bowl with SVG fallback, responsive app shell with cart Sheet and phone navigation, rebuilt Browse/Genie/Cart/Orders/Profile/Auth flows, opt-in voice input with a bounded same-origin transcription route and read-aloud, extended tests and documentation. No live provider, hosted or deployment actions were taken.
- Codex restored mobile navigation, fixed overlapping bowl art, connected native MediaRecorder and final audio delivery, restricted transcription to cookie sessions and tested draft review with synthetic audio and a simulated transcript.
- Freebuff implemented Task 11 local hosted readiness: read-only schema verification SQL with PGlite tests, tighter catalogue import (preflight rejection of unexpected rows, post-upsert field read-back, rollback on mismatch) plus dry-run and read-only hosted verify commands, environment validator and `env:check`, legal-only route fixes (profile 503 `auth_unavailable`, duplicate order poll pause), 20-scenario integration suite, and `docs/HOSTED-INTEGRATION.md`. No hosted database, live provider or deployment action was taken.
- Codex applied hosted migrations 1–5, verified the schema (315 checks, 0 problems) and imported/verified the official catalogue on hosted.
- Freebuff implemented Task 12: live-tested hosted auth/catalogue/MCP and 12 bounded live Groq chat turns; fixed MCP error-result schema validation (text-only errors), increased bounded Groq retry wait to 15 s, and injected sanitized stored profile constraints plus tools-first rules into the Genie prompt; added regression tests (61 files / 578 tests); verified landing pages at six viewports in both themes; wrote `docs/TASK-12-INTEGRATION-REPORT.md` and `docs/LIVE-TEST-MATRIX.md`. No commit, push, deploy, hosted migration, import or credential change was made.
- Codex reviewed Task 12, restricted profile text and cancellation authorization, reduced default chat result sizes and fixed evaluation stopping on streamed quota errors. A live search matched five catalogue entries.
- Freebuff implemented Task 13: fixed duplicate error rendering and saved-error retry replay, added compact model projections and bounded history with a shorter prompt and read-only tool cache, verified search fallback after model failure, provider error classification and retry wait, eval follow-up pacing, atomic checkpoints with interrupted-case recovery and strict resume checks, and updated docs/tests. No commit, push, deploy or live provider call was made.
- Freebuff implemented Task 14: fixed cart session/refresh races and loading resets, Browse stuck load-more flags, order list/detail/cancel response races, swap-dialog focus trap/restore and the small city change target; ran full offline checks and mocked headless Chrome checks at 11 viewports in light/dark; wrote `docs/TASK-14-QA-REPORT.md`, `docs/REQUIREMENTS-COVERAGE.md` and `docs/PRODUCTION-READINESS.md`. No live provider call, hosted write, commit, push or deploy was made.
- Freebuff implemented Task 15: fixed safe retry lost when an error stream ended, restored failed/stopped chat drafts without overwriting new typing, kept Browse search/filters usable during slow searches so newer results win, and announced error endings accurately. Ran full offline checks (65 files / 617 tests), a 23-step local production mocked-browser ordering/chat/error/theme/zoom/WebGL/SVG check, and before/after local performance measurements; wrote `docs/TASK-15-UX-REPORT.md` with a separate Task 16 live-test plan. No live provider call, hosted write, real microphone capture, commit, push, deploy or `.env.local` edit was made.
- Codex reviewed Task 15 and guarded draft restoration after cart or order actions. The reviewed build passed 618 tests and 20 integration checks. See the Task 15 report for browser coverage limits.

## Task 16 live validation, official evaluation and deployment handoff

- **Official live result:** `core28` (official IDs 1–28, unchanged) finished with 28 attempted, 25 completed, 3 provider-rate-limit errors, 19 passed, 9 failed, 0 skipped — **19/28 = 67.9%**; **0 diet, allergen, budget, confirmation or high-value violations**. Full per-case evidence: [`docs/EVALUATION-RESULTS.md`](docs/EVALUATION-RESULTS.md).
- **Live stack validated:** local production build on `127.0.0.1:3016`, hosted Supabase, Groq `openai/gpt-oss-120b`, local `/mcp` backed by hosted Supabase. Preflight runs 7, 4, 1 with `--no-approvals` passed 3/3 after fixes. Usage across preflight + core28: 84 model calls and 218,710 tokens (ceiling 200 calls / 350,000 tokens).
- **Real defects found and fixed:** (1) evaluation runner tool-finish pairing and no spend-cap enforcement; (2) Groq rejecting `null` values in optional tool arguments against strict schemas — model-facing schemas now accept null and nulls are stripped before strict server validation; (3) prompt clarification/ordering rules; (4) Groq pre-stream retry wait 15 s → 30 s with `Retry-After: 26` test; this recovered a live `Retry-After: 18` 429.
- **Offline checks (reviewed):** 66 files / 631 tests + build, integration 20/20, catalogue 120/3,000 + 316 checks, 40/40 intents, simulated smoke 9 fixtures in `eval-reports/task16-smoke-final3`, security scan 234 files clean, `context:measure` −59.9% offline estimate (37,276 → 14,964 chars; prompt 2,356 → 5,173 chars after behaviour rules), `git diff --check` clean.
- **Hosted auth, order journey and MCP:** dedicated confirmed browser accounts (2, within approval) completed a real UI journey — sign in, profile, browse/filter, add/quantity, preview, UI-placed simulated order #CD257AA1 ₹572, timeline, cancel, refresh persistence, sign out — with zero console errors. Live MCP SDK verification passed all 8 tools, idempotency replay, confirmation replay rejection, structured errors, unauthenticated 401 and cross-account isolation.
- **Remaining gaps:** model quality (diet-only requests and unavailable-dish bulk orders still list options instead of producing a preview; verified again on the post-core28 prompt revision), provider 8k TPM/rate limits, voice testing declined. Deployed-origin results are in the [Task 17 production check](docs/TASK-17-PRODUCTION-CHECK.md). Details and interview notes in [`docs/TASK-16-LIVE-VALIDATION.md`](docs/TASK-16-LIVE-VALIDATION.md) and [`docs/GEMINI-DEPLOYMENT-HANDOFF.md`](docs/GEMINI-DEPLOYMENT-HANDOFF.md). The review included no deployment, hosted writes or live model rerun.
