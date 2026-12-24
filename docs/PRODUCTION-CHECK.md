# Production check

Date: 24 December 2026. Target: https://twiggy-genie-beta-ten.vercel.app. Initial application revision: `a6afdfa`; cookie fix: `e7b2bce`.

The first two sections were checked signed out, with no account, model call, cart or order. The signed-in run is recorded separately below.

## Deployed revision

- GitHub reports a successful Vercel deployment for `a6afdfa`.
- A clean clone of that commit was built locally and compared with the files served in production. The stylesheet matches once generated font file hashes are masked. The page script differs only in one bundler module number. Production serves the reviewed application code.

## Observed production results

| Check | Result |
| --- | --- |
| `GET /` | 200 |
| `GET /api/health` | 200 `{"status":"ok"}` (liveness only) |
| `GET /api/profile`, `/api/cart`, `/api/restaurants`, `/api/orders` without a session | 401 |
| `POST /api/chat`, `/api/voice/transcribe` without a session | 401 |
| `GET /mcp` without a bearer | 401 with `WWW-Authenticate: Bearer` |
| `POST /mcp` with an invalid bearer | 401, not the 503 used when Supabase configuration is missing or unreachable |
| `POST /mcp` from an untrusted browser origin | 403 |
| `POST /api/auth/login` for a nonexistent user | 401 `invalid_credentials`, so the deployment reaches Supabase Auth |
| `POST /api/auth/login` from another origin | 403 |
| `POST /api/eval/token` with an empty body | 400, no user created |
| Chrome landing page at 1440 px light and 360 px dark | Rendered, no horizontal overflow; the only console message was the expected signed-out 401 from `/api/profile` |
| Downloaded landing HTML and page script | No Groq, Supabase secret or database URL patterns found |

Vercel documents a 300 s default function duration with fluid compute, which is on by default for new projects. A chat turn is limited to 60 s, so no `maxDuration` override was added. The project's own setting was not inspected.

## Local checks on the same revision

`npm run check` (66 files / 631 tests, lint, types, production build), `test:integration` 20/20, `catalogue:validate`, `catalogue:verify` (316 schema checks), `eval:validate` 40/40, `security:scan` and `git diff --check` all passed.

## Signed-in production run

The owner approved one test account, up to three Genie messages and one simulated order. All of it ran on the deployed origin in Chrome with a new profile. The account came from the public evaluation token route.

| Check | Result |
| --- | --- |
| `POST /api/eval/token` | 200 with only `token`; one account created |
| Authenticated `GET` and `DELETE /mcp` | 405 with `Allow: POST` |
| MCP SDK client | Listed all eight tools; `search_restaurants` and `view_cart` succeeded |
| Sign in, refresh, sign out | Session survived refresh; sign-out removed the cookies and profile returned 401 |
| Genie: `Budget ₹300 mein accha dinner suggest karo` | Three vegetarian dishes at ₹286 without the profile's peanut allergen, matching the official dataset; cart unchanged; 5.9 s, 7,040 tokens |
| Genie: `Order 1 Idli Sambar from Chaat Hub 1 for me` | Cart and ₹286 preview with an approval question; no order existed before approval; 13.5 s, 8,667 tokens |
| Approval button | One order placed for ₹286 without a model call |
| Cancellation | Cancelled within the allowed window through the signed-in API, not the Orders page button; still cancelled after refresh |
| Orders page | Cancelled order and timeline shown, no cancel button, no overflow at 360 px |

One page load timed out before the second message was sent. The next six health checks passed and the cause was not established. No message or order was repeated.

### Defect found and fixed

Session cookies were readable by page scripts and lacked the `Secure` flag. `e7b2bce` sets `HttpOnly` always and `Secure` for HTTPS requests, with regression tests (66 files / 633 tests). A repeat sign-in on the deployed fix confirmed both flags, refresh persistence, protected reads and sign-out.

## Changes since that run

Released on 25 December. After each release, the public pages, access guards and sign-in endpoint were checked on the live site. The chat changes were tested in code and by replaying conversations with real models against the official Bengaluru menus, and then by the live evaluation below.

- New landing page with sign-in in a side panel. Checked on the live site at desktop and phone sizes.
- Functions moved to Frankfurt, next to the database. Extra time per database trip fell from about 470 ms to about 50 ms.
- Gemini answers when Groq is limited or unavailable.
- "Sweets" and similar words find desserts, unavailable additions are explained, and suggestions cannot change the cart.
- Two judge accounts sign in, browse, survive a refresh and sign out on the live site.
- The owner confirmed English voice input on the live site with a real microphone.
- The official evaluation ran on the live site: 28 cases, 20 passed, no violations. Case 5 reached the second approval above ₹2,000. See [Evaluation results](EVALUATION-RESULTS.md).

## Not verified on the deployed origin

- Sign-up form and email confirmation link.
- The Orders page cancel button.
- MCP Inspector on the live endpoint. On 25 December it completed the full flow against a local server with the official dataset: eight tools with input and output schemas, menu, cart, preview, order, tracking and cancellation, and refusal of invented and reused confirmation IDs, a peanut dish and a closed restaurant.
- Hinglish voice input, read-aloud on a real device, screen readers and phone keyboard overlap.
- Rotation of credentials shared during development.

The site has no favicon, so browsers log one harmless 404 for `/favicon.ico`.
