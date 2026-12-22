# Twiggy Genie

Proposed design for Round 2. Update this document as each stage passes review.

## Request flow

- One Next.js App Router project on Vercel serves the React chat, live cart and Node.js route handlers.
- Supabase Auth identifies the signed-in user. POST /api/chat streams Groq responses and tool events through the Vercel AI SDK. Keep credentials and confirmation IDs out of model output.
- Genie and external assistants use the same eight tools at /mcp over Streamable HTTP with the official TypeScript SDK. Use a stateless server and verify the bearer token on every request.
- MCP handlers and commerce API routes call the same server-side commerce functions. These functions enforce ownership, diet, allergens, opening hours and price rules. Treat catalogue text as untrusted data.
- POST /api/eval/token creates an isolated user from the supplied profile and returns a bearer token for that user only. Support the four specified diets. Keep privileged keys server-side. Implemented in Task 02.

## Groq capacity handling

Set one fresh server-side `GROQ_API_KEY` in the deployment environment. When implementing the chat handler, import `groqChatSettings` from `@/lib/ai/groq` and spread it into `streamText` alongside the messages, tools and request abort signal.

Standard service is the default. Only set `GROQ_SERVICE_TIER=auto` for projects eligible for [Flex capacity](https://console.groq.com/docs/service-tiers). On HTTP 429, the server logs one warning per model call with the available retry and quota headers. The transport retries only HTTP 429 and 498 before a stream starts. It respects Retry-After, waits at most five seconds in total and retries at most twice. If capacity is still unavailable, surface a temporary error. Never replay a tool or order to recover a chat stream.

## Trust boundaries (implemented in Tasks 01–05)

- Browser routes `/api/auth/*` and `/api/profile`: cookie session verified with Supabase Auth on every protected request. Writes reject cross-site requests. User identity comes only from the verified session; ids in bodies are rejected. These routes use the publishable key only.
- Evaluation provisioning `POST /api/eval/token`: public, with no cookie session and no required `Origin`. Strict Zod validation and body limits run before any privileged work. `SUPABASE_SECRET_KEY` is server-only and read lazily per provisioning request. The admin client creates one new isolated user only; sign-in and profile writes use separate publishable-key clients scoped to that new user's token, with RLS active. Cleanup uses only the id returned by that request's successful create call. Success returns only the access token with `Cache-Control: no-store`; logs contain safe codes only.
- Bearer helper `requireBearer` for `/mcp`: reads only `Authorization: Bearer`, verifies the token through Supabase Auth `getUser(token)`, and returns the verified user plus a request-scoped Supabase client using that exact token and the publishable key for database queries. It never accepts query tokens, never falls back to cookies, and never uses the admin key. Unauthorized responses use a Bearer challenge; throttling is `429`, outages `503`.
- Profile rows: RLS allows only authenticated owners to select, insert or update rows where `auth.uid() = id`, with both existing-row and new-row checks. Anonymous roles and deletes are denied; deletion follows the auth user cascade.
- Food safety rules `src/lib/commerce/safety.ts`: pure deterministic code with no LLM, network or database. Only structured safety fields are read; descriptions, menu titles and model text cannot change a decision. Missing metadata and missing diet fail closed. Request restrictions only narrow stored diet and allergies.
- Catalogue reads `GET /api/restaurants` and `GET /api/restaurants/[restaurantId]/menu`: same cookie-or-bearer authentication as above (malformed bearer never falls back to cookies). Profile reads and catalogue reads use the same scoped publishable-key client with RLS; no admin key is used. Catalogue tables allow authenticated select only. Raw restaurant descriptions are never selected. All dish-level filters (diet, allergies, price, spice, ETA, text) apply to the same dish; results, prices, samples and fastest ETA use eligible dishes only. Responses are private, no-store and validated with strict schemas.
- Catalogue import `npm run catalogue:import`: validates the full official JSON offline first, then runs one transaction with parameterized batched upserts. Database credentials come only from server-side `SUPABASE_DB_URL`, which the web app never reads. Any failure rolls back. `npm run catalogue:verify` runs the same import logic twice on PGlite with both migrations, counts, constraints, RLS and rejected writes.
- ETA `src/lib/catalogue/eta.ts`: pure Haversine distance (Earth radius 6371.0088 km), assumed 20 km/h delivery speed, rounded-up travel minutes, `prep_minutes + travel`. Coordinates are used when both `lat` and `lng` are sent; otherwise the centroid of all restaurants in the profile city is used and marked approximate. No paid mapping API, no server-timezone dependency.
- Cart tables `carts`, `cart_items`, `cart_mutations`: RLS select-own only; authenticated users have no insert/update/delete grants. Every mutation calls the narrow security-definer `apply_cart_mutation` RPC, which checks `auth.uid()`, version, quantities, single restaurant, open state, city, diet/Jain/allergen rules (mirrored in SQL), explicit hard cap and idempotency. Cart rows never store prices; totals come from the catalogue in integer INR. Per-cart restrictions narrow the stored profile rules until the cart is cleared or checked out. A retry with the same key and edit returns the saved version before applying any new edit. Profile change makes unsafe items visible in `viewCart` while removal/clear stays possible.
- Checkout tables `order_confirmations`, `orders`, `order_items`: RLS select-own on orders and items; no write grants; confirmations have no grants and store token hashes only. Security-definer RPCs validate ownership and trusted DB time. `place_order` locks the cart, confirmation, profile, restaurant and dishes in that order, re-checks all trusted values, consumes the confirmation, creates one order with immutable snapshots and clears/versions the cart in one transaction. High-value totals (> ₹2,000) need two distinct confirmations; the second-approval flag is server-set. Order tracking derives status from stored milestones + DB `now()`; cancellation uses the database clock after locking the order row and succeeds only before `preparing_at`. A partial unique index limits active confirmations to one per user.
- MCP endpoint `/mcp` (Task 06): stateless Streamable HTTP with the official SDK, a fresh server and transport per request, `requireBearer` auth before any MCP work, trusted Origin checks, `POST` only (`GET`/`DELETE` return `405 Allow: POST`). Exactly eight strict snake_case tools call `searchRestaurants`, `getRestaurantMenu`, `addToCart`, `mutateCart`, `viewCart`, `previewOrder`, `placeOrder`, `trackOrder` and `cancelOrder` directly. Business failures are structured `isError` tool results with stable codes; no raw descriptions, tokens or stack traces are returned.
- Streaming Genie chat `POST /api/chat` (Task 07): cookie session or `Authorization: Bearer`; a bad bearer never falls back to cookies. Strict body only accepts a bounded new text message, optional owned conversation id and optional idempotency message id. The server opens one MCP client per request with the verified user's access token against a fixed server-configured `/mcp` URL (redirects refused); the token never reaches the model, UI or stream. The model gets only the seven non-placement MCP tools discovered from `/mcp`; `place_order` is server-only. Deterministic approval phrases claim one pending action atomically and the server calls MCP `place_order` itself; above ₹2,000 a fresh confirmation challenge needs a different user turn. Cancelled turns never save a reply, and placement already started is allowed to finish so a disconnect cannot lead to a duplicate order. Events are sanitized NDJSON validated by shared client-safe Zod schemas and contain no confirmation handles, tokens, private addresses or provider diagnostics.
- Chat storage (Task 07): `conversations`, `chat_messages`, `chat_pending_actions` in `supabase/migrations/20261225000000_create_chat.sql`. Conversation/message rows are owner-readable only with no direct write grants; pending actions have no client grants. Narrow security-definer RPCs handle turn start with per-owner message-id deduplication, history reads, assistant saves, pending-action save/supersede/claim/finish/cancel. Confirmation ids exist only in protected pending state.
- The web app loads the cookie session through the profile API. The React shell coordinates browse, chat, cart, orders and profile panels. Typed clients in `src/lib/web` consume HTTP responses and chat events. The server owns safety decisions, prices and order approvals.

## Evaluation token request flow (implemented)

1. `POST /api/eval/token` reads JSON with `parseJsonBody` (content type, size limit, strict schema, all four fields, no identity or credential keys). On validation failure it returns a safe error before any Supabase call.
2. The route calls the server-only provisioning module. It reads public Supabase settings and `SUPABASE_SECRET_KEY` lazily; missing settings return `503 eval_not_configured`.
3. The admin client creates one user with a random reserved-domain email, crypto-random password, confirmed email and server-side evaluation metadata. Creation is not retried.
4. A separate request-scoped publishable-key client signs in that new identity with session persistence, refresh and URL detection disabled. The returned user id must match the created id.
5. A client scoped to that user's access token writes the profile through the existing RLS-protected `writeProfile` upsert. Saved owner and values are verified.
6. Any failure after creation attempts cleanup of only the newly created id. Cleanup failure is logged with a safe code and keeps the original failure.
7. Success returns exactly `{"token":"<access-token>"}` with no cookie, refresh token, email, internal id or provider detail. Future `/mcp` calls pass it as `Authorization: Bearer` to `requireBearer`; expiration uses the project's Supabase access-token lifetime and the client requests a new token when rejected with `401`.

## Storage and ordering

Use Supabase Postgres for restaurants, dishes, profiles, carts, cart items, confirmations, orders, order items and chat history. Import the supplied data by stable ID. Apply row-level security to user data. Derive user identity from verified credentials.

1. search_restaurants and get_menu filter by city, diet, allergens, cuisine, rating, price and ETA. Estimate travel from distance and add prep time.
2. add_to_cart validates each item. view_cart reads current totals. Clarify ambiguous requests before making changes. Version carts and invalidate previews on edits.
3. preview_order returns the priced cart and a short-lived, single-use confirmation ID bound to user and cart version. Genie shows the preview and waits for explicit approval. Require a second approval above ₹2,000.
4. place_order atomically rechecks the cart, profile, availability, total and approvals, consumes the confirmation and creates an order with item price snapshots. Reject missing, expired, reused or mismatched confirmations.
5. track_order computes PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED from stored timestamps. cancel_order persists cancellation when eligible. Poll for updates so no permanent background process is needed.

## Implemented and future scope

Tasks 01–05 cover auth, profiles, evaluation tokens, dietary rules and the catalogue. Task 04 adds a persistent cart. Task 05 adds checkout, simulated delivery and cancellation. Commerce checks so far use local data.

Remaining work includes hosted catalogue import, evaluations and deployment. Tasks 06–07 added the remote MCP server and streaming chat locally.

Catalogue trade-offs: the city reference point is an approximate restaurant centroid, not an address; delivery speed is a documented constant (20 km/h) and distance is straight-line; a venue's fastest ETA depends on its eligible dishes while the destination, distance and per-dish travel time stay fixed for a given destination; search fetches a city's bounded catalogue (at most 500 dishes) rather than a global query.

## Implementation and review

Freebuff implements one stage at a time. Stop after each stage for Codex review. Report changed files, test commands, results and remaining risks. Never commit secrets, deploy or push without instruction.

1. Set up Next.js, TypeScript, Tailwind, linting and tests. Build account and profile migrations first. Inspect the actual data before designing catalogue migrations. Add a repeatable seed and verify counts.
2. Implement auth, profiles, eval tokens and commerce. Test cross-user access, unsafe dishes, closed restaurants and order transitions.
3. Implement all eight MCP tools. Exercise a real client and test stale, replayed, concurrent and cross-user confirmations.
4. Build streaming chat, tool trace and cart. Test multi-turn edits, explicit approvals and malicious menu text.
5. Run at least 25 supplied intents. Record success, violations, mean tool calls, latency and cost. Update README with setup, test access, results, features and AI usage. Verify the deployed link in incognito and test remote MCP. Keep service available through January 31.
