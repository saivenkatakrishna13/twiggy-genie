# Twiggy Genie

A food-ordering assistant that finds dishes matching your diet, allergies and budget, and never places an order without your approval. Use it as a web app, in chat (English or Hinglish), or from any MCP client.

Built for **India AI Open, Round 2 · AI Engineer (Build)**.

| | |
| --- | --- |
| **Live app** | https://twiggy-genie-beta-ten.vercel.app |
| **MCP endpoint** | `https://twiggy-genie-beta-ten.vercel.app/mcp` (Streamable HTTP, bearer token) |
| **Health** | https://twiggy-genie-beta-ten.vercel.app/api/health |
| **Docs** | [Architecture](ARCHITECTURE.md) · [API and MCP reference](docs/API.md) · [Evaluation results](docs/EVALUATION-RESULTS.md) · [Production check](docs/PRODUCTION-CHECK.md) |

Orders and delivery are **simulated**. No payment is taken and no restaurant is contacted.

## Try it in two minutes

**In the browser.** Open the live app and sign in with a [test login](#test-logins). In *Ask Genie*, try:

1. `Budget ₹300 mein accha dinner suggest karo` lists dishes and leaves the cart alone.
2. `Order the first one` shows an itemised preview and waits for your approval.
3. `Add sweets` explains when the current restaurant has none and offers real alternatives.

**From an MCP client or a script.** No account or email is needed:

```sh
BASE=https://twiggy-genie-beta-ten.vercel.app
TOKEN=$(curl -s -X POST $BASE/api/eval/token -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":300}' \
  | node -pe 'JSON.parse(require("fs").readFileSync(0)).token')

curl -N -X POST $BASE/api/chat -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"message":"a light dinner under 250"}'
```

## Test logins

**Web app.** Two shared demo accounts are ready to use:

| Email | Password | Profile |
| --- | --- | --- |
| `judge1@example.test` | `TwiggyJudge-2026` | Bengaluru, vegetarian, peanut allergy, ₹300 budget |
| `judge2@example.test` | `TwiggyJudge-2026` | Delhi, non-vegetarian, no allergies, ₹500 budget |

Anyone can use these accounts, so their cart, orders and profile may change. Do not save personal details in them. For a private session, create your own account.

**MCP and scripts.** Get a bearer token for a new isolated user. It works for `/mcp`, `/api/chat` and the catalogue, cart and order routes, and lasts about an hour:

```sh
curl -X POST https://twiggy-genie-beta-ten.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Pune","budget":500}'
# {"token":"..."}
```

## Feature status

| Feature | Status | Evidence |
| --- | --- | --- |
| Accounts, profile, per-user isolation | Working | Signed in, refreshed and signed out on the live site; row-level security tests |
| Browse, filters, menus, ETA | Working | 120 restaurants and 3,000 dishes imported and verified |
| Cart: one restaurant, versions, idempotency | Working | Service and SQL tests |
| Checkout, tracking, cancellation | Working | Order placed and cancelled on the live site |
| Second approval above ₹2,000 | Working | ₹2,860 order needed two approvals on the live site |
| Genie chat with live tools | Working | Suggestion, order and approval checked on the live site |
| Gemini fallback when Groq is limited | Working | Answered 5 calls during the live evaluation |
| MCP server, eight tools | Working | Official SDK client on the live endpoint; full order flow in MCP Inspector against a local server |
| Themes, phone layout, reduced motion | Working | Landing page in Chrome from 320 to 2560 px; signed-in screens with test data |
| Voice input | Working | English speech checked by the owner on the live site with a real microphone; Hinglish speech not checked |
| Read-aloud | **Partial** | Built and tested with mocks; not checked on a real device |
| Sign-up confirmation email | **Not verified** | Enabled in Supabase; the live link has not been checked end to end |
| Chat history after a page refresh | **Not built** | Messages are stored, but the chat panel starts empty |

## Evaluation

28 official intents (IDs 1–28), run end to end against the **live site** on 25 December with real models:

| Metric | Result |
| --- | --- |
| Task success | **20 of 28 (71.4%)** |
| Diet, allergen, budget or approval violations | **0** |
| Errors | 0 |
| Average MCP tool calls per case | 2.50 |
| Latency, mean / p95 | 3.2 s / 7.7 s |
| Estimated model cost | about $0.078 in total, $0.0028 per case |

Groq answered 62 model calls and the Gemini fallback answered 5. An earlier run on 24 December passed 19 of 28 (67.9%) with a mean latency of 11.7 s.

**Why 8 cases failed.** In four, Genie asked a question or listed options when it should have picked a dish. In three, the restaurant or food did not exist; Genie said so but did not preview an alternative. In one, the checker did not recognise a correct refusal, and it still counts as a failure. No failed case suggested an unsafe dish.

Every case, the cost assumptions and what changed between runs are in [Evaluation results](docs/EVALUATION-RESULTS.md).

```sh
npm run eval:validate   # check all 40 intents offline
npm run eval:smoke      # simulated fixtures: tests the evaluator, not the model
npm run eval:live -- --target https://twiggy-genie-beta-ten.vercel.app --subset core28 \
  --pace-ms 65000 --turn-pace-ms 15000 --out eval-reports/live
```

The live command creates one user per case and spends model quota.

## Local setup

Requires Node 22.20+ and npm.

```sh
git clone https://github.com/saivenkatakrishna13/twiggy-genie.git
cd twiggy-genie
npm ci
cp .env.example .env.local   # then fill in the values below
npm run dev                  # http://localhost:3000
```

The landing page and the test suite run without credentials.

| Variable | Needed for | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Everything signed in | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Everything signed in | Publishable key only |
| `GROQ_API_KEY` | Chat, voice | Server only |
| `GEMINI_API_KEY` | Chat fallback | Optional, server only |
| `SUPABASE_SECRET_KEY` | `/api/eval/token` | Server only |
| `TWIGGY_MCP_URL` | Deployed chat | `https://<host>/mcp`; blank uses `http://127.0.0.1:3000/mcp` |
| `MCP_TRUSTED_ORIGINS` | Browser MCP clients | Optional, comma-separated |
| `GROQ_SERVICE_TIER` | Flex-eligible Groq projects | Optional; `auto` or blank |
| `SUPABASE_DB_URL` | Import and verification scripts | Never used by the web app; do not deploy it |

`npm run env:check` validates names and formats in the current shell without printing values.

### Database

Apply the five files in `supabase/migrations/` in name order to a new Supabase project. Then place the official dataset in `data/twiggy_genie_v1/` (kept out of Git) and import it:

```sh
npm run catalogue:validate                          # offline
npm run catalogue:import -- --dry-run               # prints the plan
SUPABASE_DB_URL="postgresql://user:pass@host:5432/postgres" npm run catalogue:import
npm run catalogue:verify                            # full check in in-memory Postgres
```

The import runs in one transaction, compares every stored field and rolls back on any mismatch. Dataset IDs are never changed.

### Deploy

Import the repository into Vercel, set the variables above except `SUPABASE_DB_URL`, and set the Supabase Auth Site URL and Redirect URL to the deployed origin. `vercel.json` runs functions in Frankfurt, next to the database; change it if your database is elsewhere.

## Quality checks

```sh
npm run check              # lint, types, 671 tests in 68 files, production build
npm run test:integration   # real route handlers, services and MCP over loopback HTTP
npm run security:scan      # looks for secrets and prints file names only
```

Tests need no network or credentials. Supabase, Groq and Gemini are replaced at the HTTP boundary, and SQL runs in PGlite, an in-memory PostgreSQL.

## Known limits

- **Model quota.** The free Groq tier allows 100 requests a day, or roughly 40 messages across all users. After that Gemini answers, usually in 4–9 seconds.
- **Data sent to models.** Groq, and Gemini when it answers, receive the message, recent chat, city, diet, allergens and budget. The address is never sent. Google may use free-tier content to improve its products.
- **Allergens** come from the dataset's declared labels. This is not medical advice.
- **ETA** uses straight-line distance from the centre of the city's restaurants at 20 km/h, not a street address.
- **Public token endpoint.** `/api/eval/token` creates real users and relies on Supabase limits. Unset `SUPABASE_SECRET_KEY` to turn it off.

## AI usage log

AI tools wrote most of the code in this repository. The project owner set the goals, chose the direction, supplied accounts and keys, and approved live tests and releases.

| Dates | Tool | Work |
| --- | --- | --- |
| 21–24 Dec | Codex | Architecture draft, scaffold, Groq retry handling, hosted migrations and import, and review and fixes for most tasks |
| 21–24 Dec | Freebuff | Most features: auth, safety rules, catalogue, cart, orders, MCP server, chat agent, web app, voice and evaluation runner |
| 24 Dec | Gemini | Vercel deployment and environment setup |
| 24–25 Dec | Claude Code | Production checks, session-cookie hardening, landing page and dish renders, latency work, Gemini fallback, chat fixes and this documentation |

At runtime the app uses `openai/gpt-oss-120b` on Groq for chat, `gemini-3.5-flash-lite` as fallback and `whisper-large-v3-turbo` for voice.

**Mistakes caught by testing**

- An aborted chat turn could still save a partial reply. A regression test now covers it.
- Groq rejected `null` for optional tool arguments, which broke live chat although offline tests passed.
- Session cookies were readable by page scripts in production until a live check found it.
- "Add sweets" offered Rogan Josh, because no dish name contains the word "sweet".
- Searching "biryani" returned desserts from a shop called Biryani Express. Food words now match dishes, not shop names.
- Lower reasoning effort was faster but suggested a dish that is not in the catalogue, so it was rejected.

Task briefs, reviews and test reports from development are kept in [docs/archive](docs/archive/README.md).
