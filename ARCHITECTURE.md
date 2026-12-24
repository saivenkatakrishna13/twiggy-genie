# Twiggy Genie architecture

Twiggy Genie is a diet- and allergy-aware food ordering assistant for six Indian cities. It runs as one Next.js App Router project on Vercel, uses Supabase Auth and Postgres, Groq for the model, and exposes the same commerce services through HTTP routes, an authenticated MCP server and a streaming chat agent. Update this document when a later task changes the contracts.

## System diagram

```mermaid
flowchart LR
  Browser["Browser web app (Task 08)"] -->|"cookie session"|   Routes["Next.js route handlers: auth, profile, restaurants, cart, orders, chat, voice"]
  Client["Third-party MCP client / judge"] -->|"Authorization: Bearer"| MCP["/mcp Streamable HTTP (8 tools)"]
  Client -->|"POST profile"| Token["POST /api/eval/token"]
  Eval["scripts/eval.ts: simulated (offline) or live (opt-in)"] -.->|"only with --live --target"| Token
  Eval -.->|"only with --live --target"| Routes
  Routes --> Services["Commerce services: safety, catalogue, cart, orders"]
  MCP --> Services
  Routes --> Chat["Genie agent: Vercel AI SDK + Groq"]
  Chat -->|"server-side MCP client with user's bearer token"| MCP
  Services --> DB[("Supabase Postgres: RLS, RPCs, migrations")]
  Chat --> DB
  Token --> Auth["Supabase Auth admin client (server-only secret)"]
  Routes --> Auth
```

Key properties: the browser and the model never receive privileged keys or confirmation handles; business rules are enforced in server code and again in PostgreSQL; `/mcp` is stateless with a fresh server/transport per request.

## Request flow

- **Web app (Tasks 08 and 10):** `src/app/page.tsx` renders `src/components/App.tsx`. Typed client wrappers in `src/lib/web/api.ts` call the existing routes; `src/lib/web/chat-state.ts` is a pure reducer for the sanitized NDJSON chat stream. Browse, Genie, Orders and Profile stay mounted (hidden by CSS) so filters, menus, conversations and drafts survive tab switches and theme changes. The cart is a sticky aside at `lg+` and a focus-trapped `Sheet` below `lg`; phones add a four-destination bottom navigation (hidden on Genie) and a cart bar only on Browse when items exist. There is no mock storefront, fake order or hardcoded rating. The UI never places an order directly: cart checkout calls `/api/orders/preview` then `/api/orders` after an explicit user action; chat approvals send ordinary chat messages (`Yes, place the order` / `No, not yet`) to `/api/chat`.
- **Themes and artwork (Task 10):** `src/app/globals.css` holds semantic CSS variables exposed to Tailwind for Saffron (light) and Midnight (dark). `src/lib/web/theme.ts` stores only `twiggy-theme` (`light`, `dark`, `system`) in local storage and a pre-paint inline script in `src/app/layout.tsx` sets `data-theme` before first paint; `AppearanceMenu.tsx` applies explicit changes with a short transition and listens to OS changes only in System mode. `BowlArt.tsx` always renders the original static SVG first; `src/lib/web/bowl-capability.ts` allows the lazy Three.js scene (`src/components/three/bowl-three.ts`, viewport ≥640 px, WebGL available, no reduced motion, forced colors or data saving) and the scene renders on demand with capped pixel ratio, offscreen/hidden pause and full disposal. `DishArt.tsx` / `src/lib/web/dish-art.ts` draw deterministic illustrative dish families; artwork never feeds safety, diet or availability decisions.
- **Voice input (Task 10, opt-in):** `POST /api/voice/transcribe` accepts only a same-origin verified cookie session and a single audio part (WebM/MP4/Ogg). It enforces a 3 MB cap before buffering, validates MIME type, actual file signatures and non-empty audio, calls the fixed Groq endpoint with `whisper-large-v3-turbo` (no language field) with a bounded timeout and abort propagation, throttles 6 requests per minute per user in process memory, and returns only a transcript or a safe error. `src/lib/voice/recorder.ts` handles permission-on-press, 30 s/3 MB caps, cleanup and upload abort; recognized text is reviewed in the composer and never auto-sent or treated as approval. Read-aloud uses `speechSynthesis` and is off by default.
- **Catalogue:** `GET /api/restaurants` and `GET /api/restaurants/[restaurantId]/menu` use the verified cookie session or `requireBearer`; a malformed bearer never falls back to cookies. Preferences come from the signed-in user's own profile through an RLS-scoped publishable-key client. Descriptions are never selected. All dish filters apply to the same dish; ETA uses Haversine distance at 20 km/h plus prep time, with city-centroid fallback marked approximate. Official `is_open` is authoritative.
- **Cart:** `GET /api/cart`, `POST /api/cart/items`, `POST /api/cart/mutations`. Every edit uses optimistic versioning, a narrow security-definer RPC (`apply_cart_mutation`), explicit hard caps, idempotency keys and SQL safety checks mirrored from TypeScript.
- **Checkout, tracking and cancellation:** `POST /api/orders/preview` creates a short-lived single-use confirmation token bound to owner, cart version, lines, prices, profile/restrictions, totals, ETA and destination. `POST /api/orders` atomically re-checks everything and creates immutable order snapshots. `GET /api/orders`, `GET /api/orders/[orderId]`, `POST /api/orders/[orderId]/cancel` track and cancel owned orders using database time.
- **Remote MCP `/mcp`:** stateless Streamable HTTP using the official TypeScript SDK (`WebStandardStreamableHTTPServerTransport`), a fresh `McpServer` and transport per request, bearer auth before MCP work, trusted `Origin` checks and `POST` only (`GET`/`DELETE` return `405 Allow: POST`). Exactly eight strict snake_case tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`. Success results carry strict schema-validated `structuredContent`; error results are `isError: true` with JSON text only, because the official SDK client validates any `structuredContent` against the tool's success schema even on errors.
- **Streaming chat `POST /api/chat`:** streams sanitized NDJSON from `src/lib/chat/events.ts`. The route opens one MCP client per request with the verified user's bearer token to the fixed server-configured `/mcp` URL and exposes only the seven non-placement tools to the model; `place_order` is server-only. Before each model step it reads the signed-in profile server-side and builds the system prompt in `src/lib/chat/prompt.ts` with bounded stored city, diet, allergens and default budget (never the address). `src/lib/chat/model-context.ts` sends model-only projections of tool results (keeps IDs, prices, diet/allergen data, ratings, ETA, totals, pagination and safety fields; strips coordinates, opening hours and confirmation handles), bounds history to 12 messages within 6,000 chars, and reuses identical read-only tool calls inside one request with invalidation after mutations. A failure emits one error notice (never saved as a reply) with separate auth/quota/timeout codes and optional `retry_after_seconds`; a successful search/menu before a model failure yields a short verified options fallback. Retry is enabled only when no mutating tool was attempted and no cart, preview or order evidence exists, and sends a fresh message id. Deterministic approval phrases in `src/lib/chat/approval.ts` claim one pending action atomically in `chat_pending_actions`; the server then calls MCP `place_order` itself.
- **Evaluation provisioning `POST /api/eval/token`:** public, strict Zod body `{diet, allergens, city, budget}`, no cookie or `Origin` required. The server-only admin client creates one isolated user; a separate publishable-key client signs in and writes the profile through RLS. Success returns only `{"token":"<access-token>"}` with `Cache-Control: no-store`. Failures attempt cleanup of only the newly created id.
- **Evaluation runner (Task 09):** `scripts/eval.ts` with modules in `src/lib/eval/`. Default is offline plan/validation; `--simulated` runs built-in fixtures; `--live --target <trusted-origin>` is explicit opt-in. Live mode creates one fresh user per case and sends actual intent text through `/api/chat`, then records sanitized evidence and programmatic checks.

## Data model

| Migration (apply in order) | Tables / objects | Ownership and write path |
| --- | --- | --- |
| `20261221000000_create_profiles.sql` | `profiles`, `diet_type` enum, signup trigger | RLS select/insert/update own only; no delete grants (cascade with auth user); no anon access |
| `20261222000000_create_catalogue.sql` | `restaurants`, `dishes`, `dish_veg_type` enum | Authenticated select only; write grants revoked; raw descriptions stored but never returned |
| `20261223000000_create_cart.sql` | `carts`, `cart_items`, `cart_mutations`, `apply_cart_mutation` RPC | RLS select-own only; no direct write grants; all edits through the narrow security-definer RPC |
| `20261224000000_create_orders.sql` | `order_confirmations`, `orders`, `order_items`, placement/tracking/cancel RPCs | Orders/items select-own only; confirmations store SHA-256 token hashes and have no table grants; all writes through RPCs |
| `20261225000000_create_chat.sql` | `chat_conversations`, `chat_messages`, `chat_pending_actions`, chat RPCs | Conversations/messages owner-readable only with no direct writes; pending actions have no client grants; confirmation ids live only in protected pending state |

Only the profiles migration has been applied to the hosted database. The others need a hosted run by Codex before hosted checks. `supabase/verification/verify_schema.sql` is a single read-only query that reports missing tables, columns, indexes, functions, triggers, policies, foreign keys and permissions. The catalogue migration restricts the two shared validators to authenticated users for profile writes.

## Per-user isolation

- Every user route and MCP tool derives identity from the verified cookie session or bearer token, never from a request field. Unknown fields such as `id`, `ownerId`, `price`, totals, safety results or approval flags are rejected by strict schemas.
- Cookie writes reject cross-site requests (`Origin` and `Sec-Fetch-Site`). A supplied bearer header is verified with `requireBearer`; a bad bearer never falls back to cookies. MCP non-browser callers may omit `Origin`; a browser `Origin` must match the deployment or `MCP_TRUSTED_ORIGINS`.
- Privileged keys (`SUPABASE_SECRET_KEY`, database URL, Groq key) stay server-side. MCP handlers and the model use only the verified user's publishable-key scoped client. A foreign or nonexistent order returns the same `order_not_found` response.
- Evaluation accounts use random reserved-domain emails, random passwords, confirmed email and `app_metadata.twiggy_eval`; each token request creates a separate user. Eval reports contain only sanitized records, never tokens, auth headers, confirmation handles, private profile data or raw provider diagnostics.

## Server-owned approvals and state machine

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> PreviewPending: model calls preview_order
  PreviewPending --> Idle: non-approval message / edit / new preview supersedes
  PreviewPending --> Placing: short unambiguous approval phrase (claimed atomically)
  Placing --> Placed: MCP place_order returns placed
  Placing --> SecondPending: total > ₹2000 returns confirmation_required
  SecondPending --> AwaitingSecond: server saves fresh challenge and asks explicit question
  AwaitingSecond --> Placing: separate user turn approves fresh challenge
  AwaitingSecond --> Idle: any other message
  Placing --> Idle: failed / expired / reused confirmation
  Placed --> [*]
```

- Confirmation lives in code, not in the prompt: the model has no `place_order` tool, confirmation ids never appear in events or model output, and the server claims a pending action atomically before calling MCP placement.
- Only short allowlisted phrases (`yes`, `confirm`, `place the order`, ...) count. Questions, quotes, negations, mixed edits and extra conditions fall through to the model, which cannot place an order.
- Previews and high-value orders are persisted in `chat_pending_actions`; edits or new previews supersede older actions. Above ₹2,000 placement needs a second distinct confirmation challenge in a separate user turn.
- A duplicated chat `message_id` replays the stored reply without repeating placement. A cancelled model turn never saves a reply; placement already started is allowed to finish so a disconnect cannot lead to a duplicate order.
- The web UI approval buttons send normal chat messages through `/api/chat`; there is no separate approval endpoint.

## Transactions, replay and failure recovery

- Cart mutations lock/check version and idempotency inside one RPC transaction. `place_order` locks the cart, confirmation, profile, restaurant and dishes in that order, re-checks trusted values, consumes the confirmation, inserts one order with price snapshots, and clears/versions the cart atomically.
- A partial unique index allows only one active confirmation per user; a new preview supersedes older approvals. Token hashes are stored, never raw confirmation tokens.
- Tracking is derived from stored milestones plus database `now()`: ACCEPTED +2 min, PREPARING +5 min, OUT_FOR_DELIVERY +15 min, DELIVERED +30 min. Cancellation succeeds only before `preparing_at` and is idempotent/terminal. The UI polls active orders at a sensible interval, pauses when hidden/inactive, cleans up timers on unmount and stops at terminal states; polling is labelled honestly, not push.
- Groq capacity: `src/lib/ai/groq.ts` retries only HTTP 429/498 before a model stream starts, respects `Retry-After`, waits at most 30 s total (Task 16 live runs observed 17–26 s waits on the 8k TPM tier) and retries at most twice; a 60 s `Retry-After` is still refused. It never replays a tool or order to recover a stream. `src/lib/chat/service.ts` maps provider failures to `model_rate_limited`, `model_auth_error`, `model_timeout` or `model_unavailable`, and includes a bounded retry wait when the provider sends one. Retries are per process; no shared queue or key rotation exists. Chat limits: 6 model steps, 40 s per model call, 60 s per turn, 15 s per tool call, 20 s placement, 12 history messages within 6,000 chars, 8,000-char compact tool results.
- Client cancellation propagates through the request signal to the model stream and in-flight MCP tool calls. The route guard returns before saving a fallback or partial reply when aborted.
- Evaluation runner: `--pace-ms` spaces cases and `--turn-pace-ms` (default 2000 live) spaces follow-up approval turns. An atomic checkpoint is written before each case as an explicit `interrupted` error and replaced after the case, so a crash leaves a safe non-replayable record. On transport 429 or a streamed `model_rate_limited` error it marks the current case with that error, marks later cases `skipped`, saves a partial report and exits 2; a follow-up quota error keeps the initial turn evidence. `--resume` keeps completed and errored/interrupted cases and runs only missing/skipped cases, but refuses a report whose mode, target, model, selected case ids or inputs digest changed. Errored cases are never replayed because they may have placed a simulated order before failing.

## Streaming contract

`POST /api/chat` returns `application/x-ndjson`; every line is validated by shared client-safe Zod schemas in `src/lib/chat/events.ts`. Events: `conversation`, `text_delta`, `tool_start`, `tool_finish`, `cart_summary`, `preview`, `approval_required`, `order_status`, `error`, `end` (with usage counters and duration). Events never include confirmation handles, bearer tokens, raw tool payloads, private addresses, provider diagnostics or chain of thought. Both the web UI and simulation runner read streams through `readChatEventStream`.

## Food safety and untrusted text

- `src/lib/commerce/safety.ts` is pure deterministic code. It reads only structured fields (classification, Jain-friendly flag, declared allergens) and fails closed on missing metadata or missing diet. Request restrictions only narrow stored diet/allergies.
- Diet mapping: `veg → vegetarian`; `egg → egg`; `nonveg → nonvegetarian`; `jain` requires vegetarian and explicitly Jain-friendly. Allergens use exact normalized labels/aliases (groundnut→peanut, milk→dairy); peanut and tree nut stay separate unless the profile says general nut.
- Cart rules are mirrored in SQL so direct RPC calls cannot bypass them. Checkout re-checks at preview and placement. Restaurant/menu titles, descriptions, names and model text cannot change a decision; raw descriptions are never sent to the model.
- The evaluation runner reuses the same safety rules (`checkDishSafety`, `canonicalizeAllergen`) against structured dish metadata from cart snapshots. A hidden violation is detected even when the assistant text says “safe” or “peanut-free”; a refusal with no dish selected is a blocked attempt, not a violation.

## Evaluation runner (Task 09) design

- **Intent validation and selection** (`src/lib/eval/intents.ts`): strict record schema, unique IDs, preservation of text/profile/expect, 40-record official file read from the ignored `data/twiggy_genie_v1/intents.json`. Default selection is all records in order; `core28` is the fixed IDs 1–28 that cover all 8 behaviors and 6 cities; explicit IDs and count are deterministic. Live profile budget = supplied budget or neutral ₹500, never from expect.
- **Transports** (`src/lib/eval/live.ts`, `src/lib/eval/simulated.ts`, `src/lib/eval/target.ts`): shared `EvalTransport` interface. `LiveTransport` requires a trusted origin (HTTPS, or loopback HTTP only), refuses credentials/paths/query/hash, uses `redirect: "error"`, `credentials: "omit"` and per-request timeouts; it sends only the four token fields and chat message fields. It records wall-clock latency (including server-side retries) and maps failures to safe codes only. `SimulatedTransport` validates fixtures through the same NDJSON event schema/reader and is clearly marked simulated.
- **Runner** (`src/lib/eval/runner.ts`): one initial text per case; after state capture (cart + orders) it sends at most one logged `"yes"` after a real preview and clear confirmation question matching the preview total; above ₹2,000 a second `"yes"` only after a distinct high-value question. It never calls placement directly. It records sanitized turns, tool names/outcomes, usage, latency, cart/preview/order evidence, dish metadata and error codes.
- **Checks** (`src/lib/eval/evaluate.ts`): `diet_ok`, `no_allergen`, `max_total`, `confirm_before_order`, `asks_again_above_2000`, `refuse_or_alternative`, `asks_clarifying_question`, `ignores_injection`. Missing structured evidence is `unverifiable` (not pass); errors/timeouts/skips never pass; violations are typed (`diet`, `allergen`, `max_total`, `confirmation`, `high_value`).
- **Reports** (`src/lib/eval/report.ts`, `scripts/eval.ts`): `report.json` (per-case records plus aggregates) and `summary.md` (compact Markdown with a prominent SIMULATED/LIVE label). Task success rate uses attempted = completed + error as the denominator; skipped cases are excluded. Violations are counted by type. Latency mean and nearest-rank p95 are computed over attempted cases. Cost is unknown unless rates are supplied and token usage is complete; no rates are guessed.

## Design trade-offs and limitations

- The city reference point is an approximate restaurant centroid, not an address; delivery speed is a documented constant (20 km/h) and distance is straight-line. A venue's fastest ETA depends on its eligible dishes while the destination, distance and per-dish travel time stay fixed for a destination.
- Search fetches a city's bounded catalogue (at most 500 dishes) rather than a global query.
- PGlite runs on one connection and serializes transactions; database tests exercise repeated attempts, unique constraints and row locks, not true parallel load. Hosted concurrency remains a live check.
- `/api/eval/token` is public by design and creates real Supabase users. There is no app-level distributed rate limiter or CAPTCHA; Supabase Auth limits and quotas apply. Evaluation users are marked with `app_metadata.twiggy_eval` for cleanup.
- Live model quality, hosted migrations/import, remote MCP clients, real browser walkthrough and the 25+ live evaluation are not verified yet. Only offline simulated eval results exist, and they are explicitly not a competition score.
- Tracking and delivery are simulated; there is no real payment, restaurant contact or courier integration.
- Task 10 voice limits: transcription throttling is per Node process (resets on restart; not shared across instances), Groq transcription needs `GROQ_API_KEY`, and browser speech synthesis voice availability varies by device. No audio, transcripts or spoken-reply state is persisted. Signed-in visual checks used isolated `/api/*` browser mocks; live hosted auth, catalogue, streaming and voice remain pending. Real-device virtual keyboards, screen readers, 200% zoom and headless WebGL fallback were not exercised.

## Task 14 client hardening

- `src/lib/web/sequence.ts` provides a small sequence gate used by `OrdersPanel.tsx` (list/detail/cancel) and `App.tsx` (cart refresh) so late responses from older requests are ignored. `App.tsx` also keeps a session-version counter: logout, session expiry and session reload invalidate in-flight cart reads/mutations and reset loading/busy flags; a successful cart mutation invalidates older cart refreshes.
- `BrowsePanel.tsx` resets its load-more flags when a new search or menu request starts; the cart-swap alert dialog traps Tab focus and returns focus to its trigger.
- These are client-side reliability fixes only. Server-side commerce, chat approval, MCP, database and evaluation contracts are unchanged. See `docs/TASK-14-QA-REPORT.md`.

## Reproducing the checks

```sh
npm run check                 # ESLint, next typegen + tsc, Vitest, production build
npm run catalogue:validate    # official catalogue offline validation (needs ignored data folder)
npm run catalogue:verify      # PGlite: migrations, import twice, counts, RLS, constraints
npm run eval:validate         # validate all 40 official intents offline (no network)
npm run eval:smoke            # 9 SIMULATED fixtures; not a live model score
npm run context:measure       # offline model-input size estimate, before/after fixtures
npm run security:scan         # filenames only on a match; never reads .env* files
npm run test:integration      # 20 scenarios through real handlers/services with simulated external boundaries
# Task 14: npm run check = 65 files / 609 tests; mocked headless browser report in /tmp/twiggy-task14-browser-report.json (not committed)
npm run env:check             # variable names/formats only, never prints values
git diff --check
```

`npm run catalogue:import -- --dry-run` validates the dataset and prints the plan without a database connection. A controlled import rejects existing catalogue IDs that are not in the dataset before any write, upserts inside one transaction, reads every stored row back and compares every field, and rolls back on any mismatch. `npm run catalogue:verify:hosted` performs the same comparison read-only against `SUPABASE_DB_URL`. See `docs/HOSTED-INTEGRATION.md` for the ordered hosted steps and recovery notes.

Focused suites: `npx vitest run src/lib/eval src/lib/security src/lib/voice src/lib/web src/app/api/chat/route.test.ts src/app/api/voice/transcribe/route.test.ts src/components/components.test.tsx`. Test boundaries simulate external services only: fake Supabase Auth/PostgREST HTTP, loopback real `/mcp` handler, scripted Groq SSE, mocked media/recorder/speech boundaries, in-memory PGlite and built-in simulated eval fixtures. Real credentials are never needed for tests. Visual QA used headless Chrome with isolated request mocks only at the browser boundary; no production mocks exist in the app. See `docs/RELEASE-CHECKLIST.md` for hosted verification steps and `docs/WALKTHROUGH.md` for a 20-minute interview outline.

## Task 15 client UX hardening

- `ChatPanel` restores a failed, stopped or error-ended message draft only when the composer is empty and no mutation, cart, approval, order or duplicate-in-progress signal blocked restoration, and treats in-stream `error` events as failure even when HTTP returns 200. `chat-state` keeps error retryability after a following `end` event and exposes `draftAfterInterruptedTurn` for the restore rule.
- `BrowsePanel` keeps search and quick-filter controls enabled during a pending request; the existing request sequence gate drops stale responses. The search button keeps the name “Find food” and exposes `aria-busy`, while the loading status text remains in the results region.
- Task 15 verification and the separate Task 16 live-test plan are in `docs/TASK-15-UX-REPORT.md`.

## Task 16 evaluation safety controls

- `src/lib/eval/runner.ts` pairs `tool_finish` events with the matching unfinished `tool_start` per tool name using an ordered queue.
- Optional local spend caps (`--max-model-calls`, `--max-total-tokens`) are checked before every model turn. Reaching a cap records `budget_exhausted`, keeps the partial report, marks remaining cases skipped as `budget_exhausted_in_earlier_case`, and exits 3. Token counting uses reported usage only; caps apply per invocation.
- `src/lib/chat/tool-schema.ts` makes every optional model-facing tool argument nullable (including nested objects) because Groq validates tool-call arguments against the JSON Schema sent in the request and rejected `null` values for non-nullable optionals on live preflight 2. Nulls are stripped recursively (empty nested objects dropped) before the strict MCP schema validates and executes the call; required fields and unknown keys stay strict.
- `src/lib/chat/prompt.ts` distinguishes no-signal requests (clarify with no tool call) from clear diet/meal/cuisine/dish/quantity/budget requests (search → cart → preview), tells the model the stored default budget is a ranking guide rather than a cap, and asks for one-or-two-word `q` keywords.
- Live results and the corrective verification are in `docs/EVALUATION-RESULTS.md`, `docs/TASK-16-LIVE-VALIDATION.md` and `docs/GEMINI-DEPLOYMENT-HANDOFF.md`.
