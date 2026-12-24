# Task 17 production deployment check

Date: 24 December 2026. Target: https://twiggy-genie-beta-ten.vercel.app. Application revision: `a6afdfa`.

These checks were signed out. They created no account, called no AI model, wrote no cart or order and used no real credentials. Signed-in behavior on the deployed origin is **not** covered here.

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

## Not verified on the deployed origin

- Sign-up, email confirmation link, sign-in, session refresh and sign-out.
- Hosted catalogue, cart, preview, order, tracking and cancellation while signed in.
- A Genie reply. This is the check that proves `GROQ_API_KEY` and `TWIGGY_MCP_URL` are correct in Vercel; the signed-out checks above cannot.
- Evaluation token creation, which proves `SUPABASE_SECRET_KEY` is set.
- Authenticated `/mcp` with MCP Inspector or another independent client.
- Voice on a real device, screen readers and phone keyboard overlap.
- Rotation of credentials shared during development.

Follow section 7 of the [release checklist](RELEASE-CHECKLIST.md) for the signed-in walkthrough.
