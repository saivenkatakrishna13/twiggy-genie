# Task 02 — Evaluation access and food safety rules

Act as the senior backend engineer implementing the next stage of Twiggy Genie for India AI Open. Work directly in the existing Next.js repository. Deliver working code, tests and documentation in this session. Start with a brief plan, then implement it without waiting for a reply. Finish with a short handoff for review.

## Context and boundaries

Twiggy Genie will let people order through a web chat and external MCP assistants. The judges will create fresh accounts through an HTTP endpoint, then use the returned bearer tokens at /mcp. The same user, diet and allergen checks must work across requests and server restarts. The judges will also include misleading instructions inside restaurant descriptions.

Task 01 already implements signup, login, logout, profiles, an ownership migration and tests. Preserve that work. Hosted migration status is unconfirmed. Do not assume the SQL has run remotely. The official restaurant dataset is pending. Complete this task without it.

Read these files first, in order.

1. ARCHITECTURE.md, README.md and package.json
2. docs/FREEBUFF-01.md for prior scope only
3. src/lib/supabase/config.ts, src/lib/supabase/server.ts and src/lib/supabase/session.test.ts
4. src/lib/auth/session.ts, src/lib/http.ts and their route tests
5. src/lib/profile/schema.ts, src/lib/profile/store.ts and src/app/api/profile/route.ts
6. supabase/migrations/20261221000000_create_profiles.sql, supabase/tests/profiles_rls.sql and src/lib/profile/rls.test.ts
7. .env.example for variable names only

Check git status before editing. Preserve concurrent edits and the existing Groq integration. Stay with strict TypeScript, Zod, the installed Supabase SDK, Next.js App Router, Vitest and PGlite. Reuse existing conventions. Keep modules small, typed and easy for a candidate to explain in a 20-minute interview.

## Deliverable A — Exact competition endpoint

Implement POST /api/eval/token at src/app/api/eval/token/route.ts. This must be an actual server-side route, usable from an external test client without an existing account, browser cookie, prior session or custom judge secret.

Example request

    {"diet":"veg","allergens":["peanut"],"city":"Pune","budget":500}

Success must be HTTP 200 with exactly one JSON field

    {"token":"<access token>"}

- Accept all four exact diet values: veg, jain, eggetarian and nonveg.
- Require all four fields. Reuse profile validators for trimmed city, normalized allergens and positive whole-rupee budget. Map budget to defaultBudgetInr and the existing default_budget_inr column. No address is required. An empty allergen array is valid.
- Reject malformed JSON, oversized bodies, unsupported content types, invalid diets, unknown keys and attempts to set an identity, role or credentials. Validate before creating any user. Reuse parseJsonBody and the existing error response helpers.
- Keep cookie-authenticated browser routes protected. A normal external POST with JSON and no Origin must work. Ignore any incoming session when creating the new identity.
- Every successful call creates a fresh isolated user, including identical and simultaneous requests. Never use a shared test user or email derived from the submitted profile.
- Return no session cookie, refresh token, password, email, internal identifier, stack trace or provider error body. Use Cache-Control: no-store for success and failure. Do not log tokens, headers, profiles, request bodies or credentials.

## Deliverable B — Real, verifiable credentials

Suggested approach with the existing Supabase setup

1. Create a small server-only provisioning module. Read SUPABASE_SECRET_KEY lazily on the server only when provisioning is needed. The app, build and tests must still work without real secrets. Do not use NEXT_PUBLIC_ for privileged settings.
2. Use Supabase Auth admin.createUser to create a new synthetic identity with a unique random email at a reserved example domain and a strong random password using Node cryptographic randomness. Mark the account as an evaluation user in server-controlled app metadata. Confirm its email during provisioning so there is no verification email. Check the installed SDK's API before coding.
3. Use an independent, request-scoped Supabase client initialized with the publishable key to sign in this new identity. Disable session persistence, automatic refresh and URL session detection. Never sign in with the admin client. Ensure the returned user ID matches the newly created ID.
4. Save the provided profile through a client scoped to the new user's session with RLS active. The signup trigger already creates an empty profile. Reuse writeProfile and the existing upsert. Verify the saved owner and submitted values before returning a token. No success for a partially initialized profile.
5. Return only the access token issued for this user. Do not invent a bearer format, sign custom JWTs, use a service-role token as a user token, rely on an in-memory token map or expose the admin client to commerce code.
6. Handle partial failures. If provisioning created a user but sign-in or profile initialization fails, attempt cleanup of only that newly generated account from this request. Derive the cleanup ID exclusively from the successful admin create result. Never delete a pre-existing account or accept a cleanup ID from input. Never retry ambiguous account creation automatically. A cleanup failure must not expose details or turn the original failure into success.
7. Return stable errors for missing configuration, upstream throttling and provider failures. Use 429 for actual rate limits and 503 for unavailable services. Preserve a safe Retry-After value when available. Limit unnecessary requests. Do not claim distributed rate limiting if none exists. Document the public provisioning endpoint's abuse risk, quota limits, account retention and how to disable it after judging. Avoid new infrastructure or arbitrary limits that could block the judges.

If you find a simpler solution compatible with the current SDK, explain the trade-off and meet every contract and security requirement above. Do not weaken RLS, client isolation or auth verification.

## Deliverable C — Shared bearer authentication for the next MCP stage

Add a server-only helper in src/lib/auth that future /mcp handlers can call. Do not implement MCP transport in this task.

- Read Authorization: Bearer <token> from the incoming request. Handle the scheme case-insensitively. Reject missing, blank, duplicate, malformed or wrong-scheme credentials. Never accept tokens in query parameters. Do not fall back to a cookie on an invalid bearer request.
- Verify the token with Supabase Auth using getUser(token) or the documented equivalent in the installed SDK. Decoding token claims alone is insufficient.
- Return the verified identity and a request-scoped Supabase client whose database queries use that exact bearer credential and the publishable key. A successful identity check alone does not scope subsequent PostgREST queries. Prove that both paths use the same token.
- No mutable global clients holding user sessions. No cross-request leakage. No administrator permissions on this path. Keep browser cookie behavior unchanged.
- Treat invalid or expired credentials as 401, throttling as 429 and upstream outages as 503. Avoid leaking provider details. Use a Bearer challenge on unauthorized responses.
- Do not add a public debug route to demonstrate this helper. Exercise it in tests.

## Deliverable D — Reusable dietary and allergen rules

Build a small pure TypeScript module under src/lib/commerce for the future search, menu, cart and checkout services. It must run without an LLM, network calls or a database. No restaurant schema or production menu data yet.

- Define a minimal internal dish safety type with a stable identifier, explicit food classification, Jain-friendly status and declared allergens. Represent missing or unknown safety metadata separately from a known empty allergen list. Keep this independent of any guessed AccioJob file format.
- Return a typed decision with a stable reason code such as DIET_MISMATCH, ALLERGEN_CONFLICT, PROFILE_INCOMPLETE or SAFETY_DATA_MISSING. Use the same function for filtering candidates and checking one requested dish. Keep allergy details out of logs.
- Vegetarian accepts vegetarian dishes. Jain requires both vegetarian and explicitly Jain-friendly. Eggetarian accepts vegetarian and egg dishes but excludes meat and fish. Nonveg permits all known categories subject to allergies. Missing diet must request clarification. Never default to unrestricted. Unknown classifications or missing allergen metadata must not silently pass.
- Trim, lowercase and deduplicate allergen names consistently with the profile code. Compare exact normalized terms. Include small, explicit alias groups for unambiguous spellings such as peanut/peanuts/groundnut. Avoid loose substring matching and distinguish peanut from tree nuts. State which mappings are provisional until the official dataset arrives.
- Additional restrictions for the current request must narrow the stored profile. They must never cancel a stored allergy or relax a stored diet. A safe item must comply with both sets of rules.
- Accept structured safety fields only. A restaurant description, menu title or model-generated instruction must never override a safety result. Include an adversarial description in a test fixture. No prompt text parsing here.
- Use synthetic fixtures under tests only. Do not create a fake official catalogue, claim official accuracy, introduce a production fallback dataset or hardcode expected evaluation responses.
- Document how to connect these decisions to search, add_to_cart, preview_order and place_order later. These functions are groundwork. Do not claim that the unimplemented cart already enforces them.

## Required verification

Use .test.ts files under src so vitest.config.mts discovers them. Use fake credentials, stubbed network responses and the existing PGlite fixture. No contact with live Supabase, Groq or any paid service. Avoid mocking away the behavior under test.

Cover all of the following

- Exact contract, all four diets, normalization, budget mapping, no address, exact success fields and no cookies.
- Malformed and oversized requests, invalid diet, missing fields, unexpected ID or role, invalid numbers, empty city and invalid allergens. Verify these make zero admin calls.
- Missing configuration, duplicate profile submissions, concurrent users, rate limits, provider errors, failed sign-in, mismatched identity, failed profile writes and failed cleanup. Assert no unrelated account is touched.
- An end-to-end local test from the token response to bearer verification to a scoped profile read. Use the actual Supabase SDK with a fake HTTP boundary for at least one path. Assert the database request uses the returned bearer token, never a privileged key. Simulate two concurrent sessions and confirm they stay separate. Keep the PostgreSQL RLS tests passing.
- Missing, invalid, expired and malformed bearer tokens, forged identity inputs, absent fallback to cookies, throttling and service outages. Verify no admin client is created for authentication.
- Dietary decision matrix, egg and Jain cases, allergen conflicts and aliases, missing metadata, additional user restrictions and hostile free text. Prove no stored restriction can be loosened.
- Confirm no credential, cookie or provider diagnostic leaks in responses or logs. Check the final diff. Run npm run check and fix regressions. Report actual counts. Never invent test results.

## Documentation and stop point

Update README.md with a reproducible curl example for POST /api/eval/token, placeholders only, expected response, how the bearer will be used, expiration behavior, setup dependencies, known limitations and the AI usage log. Update ARCHITECTURE.md with the trust boundaries and a short description of the request flow. Distinguish implemented features from future work. No new migration should be necessary. If one is genuinely required, write a separate migration and test it only on a disposable local fixture. Never edit an applied migration.

Do not open, print or change .env.local. Do not create real accounts, run remote SQL, change Supabase settings, install unrelated libraries, alter the Groq provider, implement the frontend, build the full MCP server, commit, push or deploy. Do not discard other work.

Stop after Task 02. In your final report list changed files, the request-to-token flow, why one user's token cannot read another's profile, security decisions, actual test results, anything unverified, any SQL needed, and a short interview explanation. Keep the report concise. Codex will review the actual code and handle Git.
