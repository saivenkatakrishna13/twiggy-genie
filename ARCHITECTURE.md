# Twiggy Genie

Proposed design for Round 2. Update this document as each stage passes review.

## Request flow

- One Next.js App Router project on Vercel serves the React chat, live cart and Node.js route handlers.
- Supabase Auth identifies the signed-in user. POST /api/chat streams Groq responses and tool events through the Vercel AI SDK. Keep credentials and confirmation IDs out of model output.
- Genie and external assistants use the same eight tools at /mcp over Streamable HTTP with the official TypeScript SDK. Use a stateless server and verify the bearer token on every request.
- MCP handlers and commerce API routes call the same server-side commerce functions. These functions enforce ownership, diet, allergens, opening hours and price rules. Treat catalogue text as untrusted data.
- POST /api/eval/token creates an isolated user from the supplied profile and returns a bearer token for that user only. Support the four specified diets. Keep privileged keys server-side.

## Groq capacity handling

Set one fresh server-side `GROQ_API_KEY` in the deployment environment. When implementing the chat handler, import `groqChatSettings` from `@/lib/ai/groq` and spread it into `streamText` alongside the messages, tools and request abort signal.

Standard service is the default. Only set `GROQ_SERVICE_TIER=auto` for projects eligible for [Flex capacity](https://console.groq.com/docs/service-tiers). On HTTP 429, the server logs one warning per model call with the available retry and quota headers. The transport retries only HTTP 429 and 498 before a stream starts. It respects Retry-After, waits at most five seconds in total and retries at most twice. If capacity is still unavailable, surface a temporary error. Never replay a tool or order to recover a chat stream.

## Storage and ordering

Use Supabase Postgres for restaurants, dishes, profiles, carts, cart items, confirmations, orders, order items and chat history. Import the supplied data by stable ID. Apply row-level security to user data. Derive user identity from verified credentials.

1. search_restaurants and get_menu filter by city, diet, allergens, cuisine, rating, price and ETA. Estimate travel from distance and add prep time.
2. add_to_cart validates each item. view_cart reads current totals. Clarify ambiguous requests before making changes. Version carts and invalidate previews on edits.
3. preview_order returns the priced cart and a short-lived, single-use confirmation ID bound to user and cart version. Genie shows the preview and waits for explicit approval. Require a second approval above ₹2,000.
4. place_order atomically rechecks the cart, profile, availability, total and approvals, consumes the confirmation and creates an order with item price snapshots. Reject missing, expired, reused or mismatched confirmations.
5. track_order computes PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED from stored timestamps. cancel_order persists cancellation when eligible. Poll for updates so no permanent background process is needed.

## Implementation and review

Freebuff implements one stage at a time. Stop after each stage for Codex review. Report changed files, test commands, results and remaining risks. Never commit secrets, deploy or push without instruction.

1. Set up Next.js, TypeScript, Tailwind, linting and tests. Build account and profile migrations first. Inspect the actual data before designing catalogue migrations. Add a repeatable seed and verify counts.
2. Implement auth, profiles, eval tokens and commerce. Test cross-user access, unsafe dishes, closed restaurants and order transitions.
3. Implement all eight MCP tools. Exercise a real client and test stale, replayed, concurrent and cross-user confirmations.
4. Build streaming chat, tool trace and cart. Test multi-turn edits, explicit approvals and malicious menu text.
5. Run at least 25 supplied intents. Record success, violations, mean tool calls, latency and cost. Update README with setup, test access, results, features and AI usage. Verify the deployed link in incognito and test remote MCP. Keep service available through January 31.
