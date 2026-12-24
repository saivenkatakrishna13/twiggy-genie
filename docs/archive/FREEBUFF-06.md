# Task 06 | Remote MCP server and interoperability tests

Read docs/FREEBUFF-QUEUE.md, the progress file, src/lib/auth/bearer.ts and all commerce service types. Build the actual competition MCP endpoint with the official TypeScript SDK. Inspect installed versions and types before coding. This is a networking and tool contract task. Reuse the commerce logic instead of rebuilding it.

## Transport

- Expose exactly /mcp on the Next.js Node runtime. Use the official SDK's stateless Streamable HTTP server transport compatible with Web Request/Response and the installed SDK. Use per-request server and transport instances or another verified isolation-safe arrangement. Preserve initialization, notifications, listTools and callTool behavior. Support negotiated JSON and event-stream responses. Handle optional GET and DELETE according to the protocol version, returning the correct unsupported-method response when appropriate. Do not substitute stdio, legacy SSE or a custom REST tool switch.
- Authenticate using requireBearer before protected MCP work. Missing or malformed token, expired token and invalid user must not reach tools. Preserve the Bearer challenge and distinct 401, 429 and 503 outcomes. No cookies or admin key as an MCP authentication shortcut. Accept legitimate non-browser clients that send no Origin. Validate any supplied browser Origin against explicitly trusted origins. Reject untrusted origins. No wildcard credentials, arbitrary target forwarding, query-string tokens or logging secrets.
- Prevent cross-user leakage in concurrent calls. Bind handlers to the verified request user and scoped database session. Never allow input schemas to supply user IDs or trusted state. Keep the streaming transport alive until the response is complete. Clean up on finish and abort. Avoid global sessions, sticky routing and persistent in-process state.

## Exact public tool contract

Register these eight names, with typed input and output schemas, short descriptions, structured results and an interoperable text representation. Reuse strict schemas and providers from Tasks 03–05. Use snake_case for documented wire fields. Map to internal names at the boundary. No extra required fields when a tool's basic form is sufficient.

| Tool | Basic input and result |
| --- | --- |
| search_restaurants | Accept {} using stored city/preferences, plus optional supported search filters. Return matching restaurants, stable IDs, bounded safe dish examples, price and ETA. |
| get_menu | Accept restaurant_id such as R001. Return safe, structured dish IDs and attributes with availability and pagination. |
| add_to_cart | Accept dish_id such as D0001 and optional quantity default 1. Support explicit edit modes using Task 04's validation. Return updated cart or a safe rejection. |
| view_cart | Accept {}. Return current user's cart, quantities, totals and warnings. |
| preview_order | Accept {}. Return itemized preview, total, expiry, high-value warning and confirmation_id. |
| place_order | Require confirmation_id. Return an order ID and status or an explicit second-approval challenge for high values. No placement on preview or invalid request. |
| track_order | Require order_id. Return verified current status, ETA and timeline of an owned order. |
| cancel_order | Require order_id. Return cancellation result or a safe reason the transition is unavailable. |

Return business failures as structured, model-readable tool errors using the SDK convention. Include stable machine codes. Distinguish empty results, invalid inputs, errors and required human decisions. Keep state-changing tool annotations truthful. Use no raw restaurant descriptions, bearer tokens, other users' data or stack traces. Confirmation handles must reach authorized callers but not logs, chat transcript or unrelated tools. Keep tool outputs compact for the Groq context window.

## Prove interoperability

- Write an executable local integration test using the official SDK client and Streamable HTTP transport against the actual server handler. A loopback test server with isolated data and fake Auth network is acceptable. Never expose a test bypass in production. Exercise initialize, tools/list, tools/call and errors through the wire. Unit-calling the registered functions alone is insufficient.
- Verify all eight names, schemas, missing/invalid bearer challenges, hostile Origin, bad inputs, valid search/menu, two users with distinct carts, preview, high-value challenge, missing and replayed ID rejection, placement, tracking and cancellation. Demonstrate attempted cross-user accesses fail. Prove state persists across separate HTTP requests. Forward aborts safely.
- Include a manual MCP Inspector walkthrough in README using POST /api/eval/token and Authorization: Bearer <token>. Use placeholders, the exact endpoint and a valid example sequence. Include a tested local client script or automated test command with no real keys. Never claim Inspector, Claude or remote interoperability unless actually observed.
- Run the focused protocol suite, npm run check and git diff --check. Record the SDK version, tests, transport choices and any remaining live checks. Continue according to the queue.
