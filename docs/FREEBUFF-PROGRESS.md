# Twiggy Genie | Freebuff progress

Use this file for handoffs across sessions. Read docs/FREEBUFF-QUEUE.md first. Keep only concise technical notes. Do not record any tokens, credentials, customer data or raw model traces.

## Resume here

Tasks 01–05 passed local review. Only the profiles migration has been verified on the hosted database. Hosted commerce checks are pending.

| Task | Status | Last check | Next action |
| --- | --- | --- | --- |
| 03 Catalogue | LOCAL PASS | npm run check; catalogue validate/verify | None |
| 04 Cart | LOCAL PASS | npm run check; 46 cart tests; PGlite | None |
| 05 Orders | LOCAL PASS | npm run check; 29 order tests; PGlite | None |
| 06 MCP | LOCAL PASS | npm run check; 8 MCP protocol/schema tests; loopback SDK client | None |
| 07 Genie | Pending | — | Read docs/FREEBUFF-07.md |
| 08 Web app | Pending | — | Read docs/FREEBUFF-08.md |
| 09 Evals and release | Pending | — | Read docs/FREEBUFF-09.md |

## Per-task handoff

Append a short section for each task. Include files changed, migration filenames in application order, tests run with counts, integration boundaries simulated, unresolved risks and the first exact next action. Use IN PROGRESS, LOCAL PASS, PARTIAL or BLOCKED. Keep previous sections.

## Task 04 | Cart

Status: LOCAL PASS.

- Migration: `supabase/migrations/20261223000000_create_cart.sql` (after profiles and catalogue). Creates `carts`, `cart_items`, `cart_mutations`; RLS select-own only; no direct write grants; narrow security-definer `apply_cart_mutation` enforces ownership, version, quantities (1–99 per line, 200 total units), single restaurant, open restaurant, profile city, current diet/Jain/allergens/request restrictions, explicit hard cap, idempotency and atomic swaps. Safety helpers mirror `src/lib/commerce/safety.ts`.
- Services/routes: `src/lib/cart/{schema,store,service,responses}.ts`, `src/app/api/cart/{route,items/route,mutations/route}.ts`; shared auth helper `src/lib/auth/request.ts`; repository additions `getDishById`, `listDishesByIds`; fake Supabase cart read/RPC hooks for store tests.
- Behaviour: empty cart is version 0; explicit `explicitBudgetInr` is a hard cap, profile `defaultBudgetInr` is a warning only; request restrictions narrow the profile until clear or checkout; unsafe existing items are flagged in `viewCart`; removal/clear allowed while unsafe quantity edits are blocked. Stale explicit `expectedVersion` is rejected. Optional `idempotencyKey` replays the stored state and rejects conflicting reuse.
- Tests: `cart.db.test.ts` (PGlite, 12), `schema.test.ts` (5), `service.test.ts` (16), `store.test.ts` (4), `src/app/api/cart/route.test.ts` (9). `npm run check` passed; `git diff --check` clean. PGlite serializes transactions, so parallel stale writes are simulated with explicit old versions.
- Next action: Task 05 orders migration, services and tests.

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

## Task 06 | MCP

Status: LOCAL PASS.

- Files: `src/app/mcp/route.ts` (stateless Streamable HTTP endpoint, Node runtime), `src/lib/mcp/schema.ts` (strict snake_case tool inputs, output schemas and mappers), `src/lib/mcp/tools.ts` (all eight tools wired to existing commerce services), `scripts/mcp-client.ts` and `mcp:smoke` npm script, `src/test/mcp-commerce-fake.ts` (test-only in-memory RPC emulation), `src/app/mcp/route.test.ts`, `src/lib/mcp/schema.test.ts`, README/ARCHITECTURE notes.
- SDK: `@modelcontextprotocol/sdk` 1.32.3, `WebStandardStreamableHTTPServerTransport` and `StreamableHTTPClientTransport`. Fresh `McpServer` and transport per POST; streaming response body is wrapped so cleanup runs on completion, error or abort. `GET`/`DELETE` return `405 Allow: POST` after bearer auth; untrusted `Origin` returns `403`; no Origin is accepted for non-browser clients; optional `MCP_TRUSTED_ORIGINS` adds trusted origins.
- Tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`. Inputs are strict objects and reject owner ids, prices, approvals and unknown keys. Errors are structured `isError` results with stable codes and safe details. `place_order` output schema is one strict object with optional fields because the SDK validates object output schemas only. No migrations were added.
- Tests: schema tests (3) and loopback wire integration test (5) using the official SDK client over a real 127.0.0.1 HTTP server that calls the actual route handler with fake Auth/PostgREST network and synthetic data. Covered initialize, tools/list, all eight tools, bad/missing/expired bearer, hostile Origin, trusted same-origin, GET/DELETE 405, forged inputs, two users' separate carts, state across requests, cart edit modes, preview, placement, replayed/unknown confirmation ids, above-₹2,000 second approval, tracking, cancellation, cross-user denials and request aborts. `npm run check` and `git diff --check` passed. MCP Inspector and hosted/third-party clients were not run.
- Next action: Task 07 Genie agent.
