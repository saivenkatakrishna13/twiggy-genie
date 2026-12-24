# API and MCP reference

Base URL: `https://twiggy-genie-beta-ten.vercel.app`, or `http://localhost:3000` locally.

## Authentication

| Method | Used by | How |
| --- | --- | --- |
| Session cookie | Web app | `POST /api/auth/login` |
| Bearer token | Scripts, MCP clients, evaluation | `POST /api/eval/token`, then `Authorization: Bearer <token>` |

The catalogue, cart, order and chat routes accept either. `/mcp` accepts only a bearer token. Profile and voice need a session cookie. A rejected bearer token never falls back to a cookie.

### `POST /api/eval/token`

Creates a new isolated user. No login is needed. All four fields are required and unknown fields are rejected.

```json
{ "diet": "veg", "allergens": ["peanut"], "city": "Pune", "budget": 500 }
```

`diet` is `veg`, `jain`, `eggetarian` or `nonveg`. The response has exactly one field:

```json
{ "token": "<access token>" }
```

## MCP server

`POST /mcp`, Streamable HTTP, stateless. `GET` and `DELETE` return `405`. Requests with an unknown browser `Origin` return `403`.

| Tool | Input | Result |
| --- | --- | --- |
| `search_restaurants` | Optional filters | Open restaurants with safe matching dishes |
| `get_menu` | `restaurant_id`, optional filters | Safe dishes, availability and paging |
| `add_to_cart` | `dish_id`, optional `quantity`, `mode` | Updated cart |
| `view_cart` | none | Items, totals and warnings |
| `preview_order` | none | Itemised preview and `confirmation_id` |
| `place_order` | `confirmation_id` | The order, or a second approval above ₹2,000 |
| `track_order` | `order_id` | Status, ETA and timeline |
| `cancel_order` | `order_id` | Cancelled order, before preparation starts |

- `mode` is `add`, `swap`, `set_quantity` or `remove`.
- Filters are `q`, `diet`, `vegetarian_only`, `exclude_allergens`, `min_price_inr`, `max_price_inr`, `min_spice_level`, `max_eta_minutes`, `lat` with `lng`, `page` and `page_size`. Search also accepts `cuisine` and `min_rating`.
- Words such as `sweets`, `dessert` or `mithai` in `q` match dessert restaurants. Food words such as `biryani` match dishes, never restaurant names.
- Successful calls return `structuredContent`. Failures return `isError: true` with a JSON `error` containing a stable `code` and a safe `message`.

**Try it with MCP Inspector.** Run `npx @modelcontextprotocol/inspector`, choose *Streamable HTTP*, enter the `/mcp` URL and add the header `Authorization: Bearer <token>`. For example, call `get_menu` with `{"restaurant_id":"R001"}`, then `add_to_cart` with `{"dish_id":"D0001"}`. A dish that conflicts with the token's profile is refused.

**From this repository:**

```sh
MCP_URL=https://twiggy-genie-beta-ten.vercel.app/mcp MCP_TOKEN='<token>' npm run mcp:smoke
```

## Chat

### `POST /api/chat`

```json
{ "message": "spicy vegetarian under 300", "conversation_id": "<optional>", "message_id": "<optional>" }
```

`message` is 1–1,000 characters. Reusing a `message_id` returns the saved reply and does not repeat any action.

The response is a stream of JSON lines (`application/x-ndjson`):

| Event | Meaning |
| --- | --- |
| `conversation` | ID to send with the next message |
| `text_delta` | Part of the reply |
| `tool_start`, `tool_finish` | A tool ran, with `ok` when finished |
| `cart_summary` | Current cart |
| `preview` | Itemised order preview |
| `approval_required` | Approval question; `kind` is `order` or `high_value` |
| `order_status` | Order details and timeline |
| `error` | Safe `code` and `message`, sometimes `retry_after_seconds` |
| `end` | Usage and duration; `fallback_model_calls` appears when Gemini answered |

To approve, send `yes` in the same conversation. To cancel an order in chat, send `Cancel order <full order ID>`.

## HTTP routes

| Route | Purpose |
| --- | --- |
| `GET /api/health` | Liveness only |
| `POST /api/auth/signup`, `login`, `logout` | Account session |
| `GET`, `PUT /api/profile` | City, address, diet, allergens, default budget |
| `GET /api/restaurants` | Search |
| `GET /api/restaurants/{id}/menu` | Menu |
| `GET /api/cart` | Cart |
| `POST /api/cart/items` | Add a dish |
| `POST /api/cart/mutations` | `add`, `set_quantity`, `remove`, `clear`, `swap`, `set_budget` |
| `POST /api/orders/preview` | Create a preview, valid for five minutes |
| `POST /api/orders` | Place with `confirmationId` |
| `GET /api/orders`, `GET /api/orders/{id}` | Own orders |
| `POST /api/orders/{id}/cancel` | Cancel before preparation |
| `POST /api/voice/transcribe` | Audio up to 3 MB to text |

HTTP routes use camelCase (`maxPriceInr`); MCP tools use snake_case (`max_price_inr`). Search and menu use the signed-in user's profile. `maxPriceInr` is a hard limit, while the saved budget only affects ranking.

```sh
curl "$BASE/api/restaurants?q=dosa&maxPriceInr=300" -H "Authorization: Bearer $TOKEN"
```

## Errors

```json
{ "error": { "code": "version_conflict", "message": "..." } }
```

| Status | Typical codes |
| --- | --- |
| 400 | `validation_error`, `profile_incomplete` |
| 401 | `unauthenticated` |
| 403 | `forbidden_origin` |
| 404 | `restaurant_not_found`, `order_not_found` |
| 409 | `version_conflict`, `restaurant_conflict`, `restaurant_closed`, `budget_exceeded` |
| 422 | `unsafe_dish`, `out_of_city` |
| 429 | `rate_limited` |
| 503 | `auth_unavailable`, `catalogue_unavailable`, `eval_not_configured` |

Another user's order and a missing order both return `order_not_found`.
