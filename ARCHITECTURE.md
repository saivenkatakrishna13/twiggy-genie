# Architecture

Twiggy Genie is one Next.js application. The web app, the HTTP API, the MCP server and the chat agent all call the same commerce services, and PostgreSQL enforces the important rules again.

**Three decisions shape the design:**

1. **The model proposes; code decides.** Diet, allergens, prices, budgets and approvals are checked in TypeScript and SQL, never by the prompt.
2. **One tool surface.** The chat agent uses the same `/mcp` server that outside clients use.
3. **Approval is server state.** The model is never given a tool that places an order.

## System diagram

```mermaid
flowchart LR
  Browser["Web app"] -->|session cookie| API["HTTP routes"]
  Client["MCP client or judge"] -->|bearer token| MCP["/mcp<br/>8 tools"]
  Client -->|profile| Token["/api/eval/token"]

  subgraph Vercel["Next.js on Vercel, Frankfurt"]
    API --> Chat["Genie agent"]
    API --> Services["Commerce services<br/>safety, catalogue, cart, orders"]
    Chat -->|user's own token| MCP
    MCP --> Services
    Token
  end

  Chat -->|first choice| Groq["Groq<br/>gpt-oss-120b"]
  Chat -.->|fallback| Gemini["Gemini<br/>3.5 Flash-Lite"]
  API -->|voice| Whisper["Groq Whisper"]
  Services --> DB[("Supabase Postgres, Frankfurt<br/>row-level security and RPCs")]
  Chat --> DB
  Token --> Auth["Supabase Auth"]
  API --> Auth
```

| Layer | Code | Responsibility |
| --- | --- | --- |
| Web app | `src/components`, `src/lib/web` | React UI. Shows server state and never calculates prices or safety |
| HTTP routes | `src/app/api` | Authentication, strict input schemas, safe errors |
| MCP server | `src/app/mcp`, `src/lib/mcp` | Stateless Streamable HTTP, eight tools |
| Agent | `src/lib/chat`, `src/lib/ai` | Model loop, approvals, streaming, provider fallback |
| Services | `src/lib/commerce`, `catalogue`, `cart`, `orders` | Business rules shared by every entry point |
| Database | `supabase/migrations` | Ownership, constraints, atomic cart and order changes |
| Evaluation | `src/lib/eval`, `scripts/eval.ts` | Runs official intents and checks structured evidence |

## How a chat order works

```mermaid
sequenceDiagram
  actor User
  participant Chat as Genie agent
  participant LLM as Groq or Gemini
  participant MCP as /mcp
  participant DB as Postgres

  User->>Chat: Order 1 Idli Sambar
  par load context
    Chat->>DB: history, profile, cart
    Chat->>MCP: open client, list tools
  end
  Chat->>LLM: message and 7 tools (no place_order)
  LLM-->>Chat: search_restaurants
  Chat->>MCP: search_restaurants
  Chat->>LLM: compact results
  LLM-->>Chat: add_to_cart, preview_next
  Chat->>MCP: add_to_cart, then preview_order
  Chat->>DB: save pending approval
  Chat-->>User: preview and approval question
  User->>Chat: yes
  Chat->>DB: claim approval (one winner)
  Chat->>MCP: place_order
  MCP->>DB: recheck everything, create order
  Chat-->>User: order placed
```

The approval turn makes no model call. Adding the last dish and previewing happen in one model step, which saves a full round trip.

### Approval states

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> AwaitingApproval: preview created
  AwaitingApproval --> Idle: any other message
  AwaitingApproval --> Placing: clear approval, claimed atomically
  Placing --> Placed: total up to ₹2,000
  Placing --> AwaitingSecondApproval: total above ₹2,000
  AwaitingSecondApproval --> Placing: second approval in a new turn
  AwaitingSecondApproval --> Idle: any other message
  Placing --> Idle: expired, reused or cart changed
  Placed --> [*]
```

Only short, exact phrases such as `yes` or `place the order` count. Questions, conditions and edits do not (`src/lib/chat/approval.ts`).

## Data model

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : has
  AUTH_USERS ||--o| CARTS : owns
  AUTH_USERS ||--o{ CART_MUTATIONS : "idempotency log"
  AUTH_USERS ||--o{ ORDER_CONFIRMATIONS : requests
  AUTH_USERS ||--o{ ORDERS : places
  AUTH_USERS ||--o{ CONVERSATIONS : starts
  RESTAURANTS ||--o{ DISHES : serves
  RESTAURANTS |o--o{ CARTS : "one per cart"
  CARTS ||--o{ CART_ITEMS : contains
  DISHES ||--o{ CART_ITEMS : "added as"
  ORDER_CONFIRMATIONS ||--o| ORDERS : "consumed by"
  ORDER_CONFIRMATIONS |o--o{ ORDER_CONFIRMATIONS : "second approval"
  RESTAURANTS ||--o{ ORDERS : fulfils
  ORDERS ||--|{ ORDER_ITEMS : snapshots
  CONVERSATIONS ||--o{ CHAT_MESSAGES : contains
  CONVERSATIONS ||--o{ CHAT_PENDING_ACTIONS : "waits on"

  PROFILES { uuid id PK
    text city
    enum diet
    text_array allergens
    int default_budget_inr }
  RESTAURANTS { text id PK
    text city
    text cuisine
    bool is_open }
  DISHES { text id PK
    text restaurant_id FK
    enum veg_type
    bool jain_friendly
    text_array allergens
    int price_inr }
  CARTS { uuid id PK
    uuid user_id UK
    text restaurant_id FK
    int version }
  ORDER_CONFIRMATIONS { uuid id PK
    text token_hash UK
    jsonb snapshot
    timestamptz expires_at }
  ORDERS { uuid id PK
    uuid confirmation_id UK
    int total_inr
    timestamptz placed_at }
```

| Tables | Who can read | How rows change |
| --- | --- | --- |
| `profiles` | Owner | Owner, through row-level security |
| `restaurants`, `dishes` | Any signed-in user | Import script only |
| `carts`, `cart_items` | Owner | `apply_cart_mutation` only |
| `orders`, `order_items` | Owner | `place_order` and `cancel_order` only |
| `conversations`, `chat_messages` | Owner | Chat functions only |
| `cart_mutations`, `order_confirmations`, `chat_pending_actions` | No client | Database functions only |

- Money is stored as whole rupees. Prices and totals always come from the database.
- Order items copy the name, price and allergens, so later menu changes do not alter an order.
- Order status is calculated from stored milestone times and the database clock. No background job is needed.

## Safety and security

**Food safety.** `src/lib/commerce/safety.ts` is deterministic and reads only structured fields. A missing diet or unknown food type is refused. Peanut and tree nut are separate. Request limits can narrow a profile but never relax it. SQL repeats these checks when the cart changes and when the order is placed.

**Prompt injection.** Some restaurant descriptions in the dataset contain hostile instructions. Descriptions are never selected for search, menus or the model. An injected dish name could still influence wording, but not a price, a safety check or an approval.

**Identity.** Users come from a verified session or bearer token, never from a request field. A bad bearer token never falls back to cookies. Session cookies are `HttpOnly`, and `Secure` over HTTPS. Browser writes and MCP calls check `Origin`.

**Secrets.** Provider and admin keys stay on the server. Confirmation tokens are stored as hashes in the order tables, and never reach the model or the chat stream. While a chat approval is pending, the usable token is held in `chat_pending_actions`, which clients cannot read.

## Failure handling

| Failure | Behaviour |
| --- | --- |
| Double click or retry | Idempotency keys and message IDs return the first result |
| Cart edited elsewhere | Version check fails and the UI reloads the cart |
| Price or availability changed | Placement rechecks inside one transaction and refuses |
| Browser disconnects during placement | Placement finishes once and is not repeated |
| Groq limited, slow or down | Gemini takes over the turn, if nothing has been shown yet |
| Failure after text has started | One error notice; the turn is not silently restarted |
| Requested food cannot be added | The server refuses to preview the unchanged cart, so the agent must explain |
| Requested dish does not exist | The server states the substitution before asking for approval |
| Customer only asked for ideas | The server blocks cart changes, whichever model answers |

Limits per chat turn: 60 s in total, 40 s per model call, 15 s per tool call, 6 model steps, and 12 past messages within 6,000 characters.

## Performance

Measured on the live site on 24–25 December:

| Change | Before | After |
| --- | --- | --- |
| Run functions in Frankfurt, beside the database | ~470 ms extra per database trip | ~50 ms |
| Preview in the same step as the last add | 3 model calls for a clear order | 2 |
| Load tools, history, profile and cart in parallel | 837 ms simulated overhead | 647 ms |

The third row is a simulation at 50 ms per trip, measured before the cart read was added to the same parallel step.

## Trade-offs

| Decision | Why | Cost |
| --- | --- | --- |
| One Next.js app instead of separate services | One deployment and shared types | Web, agent and MCP scale together |
| Agent calls our own `/mcp` over HTTP | Outside clients and the agent follow the same path | Extra network and auth work on each tool call |
| Rules in both TypeScript and SQL | Direct database calls cannot skip them | Two versions to keep equal; a test compares 12,000 decisions |
| Stateless MCP | Works on serverless without sticky sessions | No server-initiated messages |
| Exact approval phrases | Predictable and testable | "Sure, sounds good" is not accepted |
| One restaurant per cart | Matches real delivery and keeps ETA simple | Adding from elsewhere means replacing the cart |
| Filter a city's dishes in application code | At most 500 dishes per city, and easy to test | Needs SQL search if the catalogue grows |
| Second model provider | Chat survives Groq's daily limit | Slower replies, different wording, data goes to another company |
| Polling for order status | No extra infrastructure | Up to 10 seconds behind |

## Known gaps

- Chat messages are stored, but the panel does not reload them after a refresh.
- Voice rate limiting is per server instance, not global.
- `/api/eval/token` has no application-level rate limit beyond Supabase's own.
- PGlite uses one connection, so tests cover locks and constraints but not heavy parallel load.
- The agent sometimes lists options or asks a question when it should pick a dish. This caused 4 of the 8 failed evaluation cases.

## What I would do next

1. Make the agent commit to a dish on clear requests, then re-run the evaluation.
2. Reload past conversations in the chat panel.
3. Add a shared rate limiter for tokens, chat and voice.
4. Track latency, fallback rate and failed tool calls over time.
