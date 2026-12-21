# Twiggy Genie | Freebuff progress

Use this file for handoffs across sessions. Read docs/FREEBUFF-QUEUE.md first. Keep only concise technical notes. Do not record any tokens, credentials, customer data or raw model traces.

## Resume here

Tasks 01–04 passed local review. Only the profiles migration has been verified on the hosted database. Hosted commerce checks are pending.

| Task | Status | Last check | Next action |
| --- | --- | --- | --- |
| 03 Catalogue | LOCAL PASS | npm run check; catalogue validate/verify | None |
| 04 Cart | LOCAL PASS | npm run check; 46 cart tests; PGlite | None |
| 05 Orders | Pending | — | Read docs/FREEBUFF-05.md |
| 06 MCP | Pending | — | Read docs/FREEBUFF-06.md |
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
