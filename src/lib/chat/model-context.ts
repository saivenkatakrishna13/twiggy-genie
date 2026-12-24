// Pure helpers that bound and compact what the Genie model sees. The public
// MCP protocol and the structured UI/evidence events keep their full shape;
// only model-facing text is reduced here.

export const MODEL_HISTORY_LIMIT = 12;
export const MODEL_HISTORY_TOTAL_CHARS = 6000;
export const MODEL_HISTORY_LATEST_CHARS = 1500;
export const MODEL_HISTORY_OLDER_CHARS = 600;

export type RawHistoryMessage = { role: "user" | "assistant"; content: string };
export type ModelHistoryMessage = { role: "user" | "assistant"; content: string };

// Keep the newest messages within a character budget. The newest message is
// allowed more room because it is the current request or latest suggestion
// list (for example "add the second one"). Older turns are clipped, never
// dropped from the middle, so recent references stay resolvable.
export function buildModelHistory(history: readonly RawHistoryMessage[]): ModelHistoryMessage[] {
  const kept = history.slice(-MODEL_HISTORY_LIMIT);
  const selected: (ModelHistoryMessage | undefined)[] = new Array(kept.length);
  let remaining = MODEL_HISTORY_TOTAL_CHARS;
  for (let index = kept.length - 1; index >= 0 && remaining > 0; index--) {
    const entry = kept[index];
    const cap = index === kept.length - 1 ? MODEL_HISTORY_LATEST_CHARS : MODEL_HISTORY_OLDER_CHARS;
    const content = entry.content.trim().slice(0, Math.min(cap, remaining));
    if (content.length === 0) continue;
    selected[index] = { role: entry.role, content };
    remaining -= content.length;
  }
  const built = selected.filter((entry): entry is ModelHistoryMessage => entry !== undefined);
  while (built.length > 1 && built[0].role === "assistant") built.shift();
  return built;
}

type JsonRecord = Record<string, unknown>;

function record(value: unknown): JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}

function list(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.map(record) : [];
}

function pick(source: JsonRecord, keys: readonly string[]): JsonRecord {
  const out: JsonRecord = {};
  for (const key of keys) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

const DISH_FIELDS = [
  "id",
  "name",
  "price_inr",
  "veg_type",
  "jain_friendly",
  "allergens",
  "spice_level",
  "rating",
  "eta_minutes",
] as const;

function compactDish(dish: JsonRecord): JsonRecord {
  return pick(dish, DISH_FIELDS);
}

function compactRestaurant(value: unknown): JsonRecord | null {
  if (typeof value !== "object" || value === null) return null;
  return pick(record(value), ["id", "name", "cuisine", "rating"]);
}

function compactBudget(value: unknown): JsonRecord {
  const budget = record(value);
  return {
    ...(budget.effective_max_price_inr !== undefined
      ? { effective_max_price_inr: budget.effective_max_price_inr }
      : {}),
    ...(budget.stored_default_budget_inr !== undefined
      ? { stored_default_budget_inr: budget.stored_default_budget_inr }
      : {}),
    ...(budget.explicit_hard_cap_inr !== undefined
      ? { explicit_hard_cap_inr: budget.explicit_hard_cap_inr }
      : {}),
    ...(budget.default_budget_exceeded !== undefined
      ? { default_budget_exceeded: budget.default_budget_exceeded }
      : {}),
    ...(budget.explicit_cap_exceeded !== undefined
      ? { explicit_cap_exceeded: budget.explicit_cap_exceeded }
      : {}),
  };
}

function compactWarnings(value: unknown): JsonRecord[] {
  return list(value).map((warning) => ({ code: warning.code, message: warning.message }));
}

function compactCart(value: unknown): JsonRecord {
  const cart = record(value);
  return {
    version: cart.version,
    restaurant: compactRestaurant(cart.restaurant),
    items: list(cart.items).map((item) =>
      pick(item, [
        "dish_id",
        "name",
        "quantity",
        "unit_price_inr",
        "line_total_inr",
        "veg_type",
        "jain_friendly",
        "allergens",
        "safe",
        "safety_reason",
      ]),
    ),
    total_units: cart.total_units,
    subtotal_inr: cart.subtotal_inr,
    total_inr: cart.total_inr,
    all_items_safe: cart.all_items_safe,
    warnings: compactWarnings(cart.warnings),
    budget: compactBudget(cart.budget),
    restrictions: pick(record(cart.restrictions), ["diet", "allergens", "vegetarian_only"]),
  };
}

function compactOrder(value: unknown): JsonRecord {
  const order = record(value);
  const delivery = record(order.estimated_delivery);
  return {
    id: order.id,
    restaurant: compactRestaurant(order.restaurant),
    status: order.status,
    total_units: order.total_units,
    total_inr: order.total_inr,
    high_value: order.high_value,
    second_approval_used: order.second_approval_used,
    estimated_delivery: pick(delivery, ["eta_minutes", "travel_minutes", "prep_minutes"]),
    timeline: pick(record(order.timeline), [
      "placed_at",
      "accepted_at",
      "preparing_at",
      "out_for_delivery_at",
      "delivered_at",
      "cancelled_at",
      "next_transition_at",
    ]),
    items: list(order.items).map((item) =>
      pick(item, ["dish_id", "name", "quantity", "unit_price_inr", "line_total_inr"]),
    ),
  };
}

// Compact model-facing projection per tool. Preserves identifiers, names,
// prices, availability, diet/allergen metadata, ratings, ETA, quantities,
// cart version, fees/totals, pagination, order status and safety flags.
// Confirmation handles and provider-only metadata never go to the model.
export function projectToolResultForModel(
  toolName: string,
  data: JsonRecord,
  cartRestaurantId?: string | null,
): JsonRecord {
  switch (toolName) {
    case "search_restaurants":
      return {
        city: data.city,
        budget: compactBudget(data.budget),
        results: list(data.results).map((result) => ({
          ...pick(result, [
            "id",
            "name",
            "cuisine",
            "rating",
            "eta_minutes",
            "min_price_inr",
            "max_price_inr",
            "matching_dish_count",
          ]),
          sample_dishes: list(result.sample_dishes).map(compactDish),
        })),
        ...(cartRestaurantId &&
        list(data.results).length > 0 &&
        list(data.results).every((result) => result.id !== cartRestaurantId)
          ? {
              cart_note:
                "None of these are from the restaurant in the cart. When listing them, you must tell the customer that choosing one replaces the current cart.",
            }
          : {}),
        page: pick(record(data.page), [
          "page",
          "page_size",
          "total",
          "total_pages",
          "has_next_page",
        ]),
      };
    case "get_menu":
      return {
        restaurant: compactRestaurant(data.restaurant),
        status: data.status,
        orderable: data.orderable,
        message: data.message,
        budget: compactBudget(data.budget),
        dishes: list(data.dishes).map(compactDish),
        page: pick(record(data.page), [
          "page",
          "page_size",
          "total",
          "total_pages",
          "has_next_page",
        ]),
      };
    case "add_to_cart":
      return { replayed: data.replayed, cart: compactCart(data.cart) };
    case "view_cart":
      return { cart: compactCart(data.cart) };
    case "preview_order": {
      const delivery = record(data.estimated_delivery);
      const approval = record(data.approval);
      return {
        cart_version: data.cart_version,
        restaurant: compactRestaurant(data.restaurant),
        items: list(data.items).map((item) =>
          pick(item, [
            "dish_id",
            "name",
            "quantity",
            "unit_price_inr",
            "line_total_inr",
            "veg_type",
            "jain_friendly",
            "allergens",
          ]),
        ),
        total_units: data.total_units,
        subtotal_inr: data.subtotal_inr,
        total_inr: data.total_inr,
        warnings: compactWarnings(data.warnings),
        estimated_delivery: pick(delivery, [
          "eta_minutes",
          "travel_minutes",
          "prep_minutes",
          "distance_km",
        ]),
        approval: pick(approval, ["required", "threshold_inr", "warning"]),
        note: "Approval is handled by the server. Ask the user to confirm; never show or invent a confirmation id.",
      };
    }
    case "track_order":
      return compactOrder(data);
    case "cancel_order":
      return {
        order: compactOrder(data.order),
        already_cancelled: data.already_cancelled,
      };
    default: {
      // Defensive fallback: never forward confirmation handles to the model.
      const { confirmation_id: _confirmationId, ...rest } = data;
      void _confirmationId;
      return rest;
    }
  }
}

// Build a short, accurate summary from verified search/menu results. Used only
// when the model fails after a successful read-only tool call, so the user can
// still see real safe options without inventing an assistant reply.
export function buildVerifiedFallback(toolName: string, data: JsonRecord): string | null {
  const options: string[] = [];
  const push = (dish: JsonRecord, restaurantName: unknown) => {
    if (options.length >= 3) return;
    const name = typeof dish.name === "string" ? dish.name : "";
    const price = typeof dish.price_inr === "number" ? dish.price_inr : null;
    const place = typeof restaurantName === "string" ? restaurantName : "";
    if (!name || price === null || !place) return;
    options.push(`${options.length + 1}. ${name} — ${place} — ₹${price}`);
  };
  if (toolName === "search_restaurants") {
    for (const result of list(data.results)) {
      for (const dish of list(result.sample_dishes)) push(dish, result.name);
    }
  } else if (toolName === "get_menu") {
    const name = record(data.restaurant).name;
    for (const dish of list(data.dishes)) push(dish, name);
  }
  if (options.length === 0) return null;
  return `Verified options from the menu search:\n${options.join("\n")}`;
}

export const READ_ONLY_MODEL_TOOLS = new Set([
  "search_restaurants",
  "get_menu",
  "view_cart",
  "track_order",
]);

export const MUTATING_MODEL_TOOLS = new Set([
  "add_to_cart",
  "preview_order",
  "cancel_order",
  "place_order",
]);
