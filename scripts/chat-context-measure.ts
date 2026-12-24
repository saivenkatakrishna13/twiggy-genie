import { buildModelHistory, projectToolResultForModel } from "../src/lib/chat/model-context";
import { buildSystemPrompt } from "../src/lib/chat/prompt";

// Reproducible, offline-size measurement for Task 13. All token counts are
// estimates using ceil(chars / 4); no provider call is made. The BEFORE prompt
// size was measured at commit 744e2f7 before the Task 13 prompt rewrite.

const BASELINE_PROMPT_CHARS = 2356;

function estTokens(chars: number): number {
  return Math.ceil(chars / 4);
}

function row(label: string, beforeChars: number, afterChars: number) {
  const saved = beforeChars > 0 ? ((beforeChars - afterChars) / beforeChars) * 100 : 0;
  return {
    metric: label,
    before_chars: beforeChars,
    after_chars: afterChars,
    before_est_tokens: estTokens(beforeChars),
    after_est_tokens: estTokens(afterChars),
    reduction_percent_est: Number(saved.toFixed(1)),
  };
}

const profile = { city: "Pune", diet: "veg", allergens: ["peanut"], defaultBudgetInr: 500 };
const promptBefore = BASELINE_PROMPT_CHARS;
const promptAfter = buildSystemPrompt(profile).length;

function dish(index: number) {
  return {
    id: `D20${String(index).padStart(2, "0")}`,
    restaurant_id: `R10${(index % 3) + 1}`,
    name: `Sample Dish ${index}`,
    veg_type: "veg",
    jain_friendly: true,
    spice_level: 2,
    allergens: index % 2 === 0 ? ["dairy"] : [],
    price_inr: 100 + index * 25,
    prep_minutes: 15,
    rating: 4.2,
    eta_minutes: 22,
  };
}

const searchRaw = {
  city: "Pune",
  destination: { source: "city_centroid", approximate: true, lat: 18.5204, lng: 73.8567 },
  budget: { explicit_max_price_inr: null, stored_default_budget_inr: 500, effective_max_price_inr: 500 },
  results: [1, 2, 3].map((restaurant) => ({
    id: `R10${restaurant}`,
    name: `Sample Restaurant ${restaurant}`,
    city: "Pune",
    cuisine: "North Indian",
    rating: 4.4,
    price_band: "mid",
    is_open: true,
    open_hours: "11:00-23:00",
    distance_km: 3.2,
    eta_minutes: 22,
    matching_dish_count: 8,
    min_price_inr: 120,
    max_price_inr: 280,
    sample_dishes: [0, 1, 2].map((offset) => dish(restaurant * 10 + offset)),
  })),
  page: { page: 1, page_size: 3, total: 3, total_pages: 1, has_next_page: false },
};

const menuRaw = {
  restaurant: {
    id: "R101",
    name: "Sample Restaurant 1",
    city: "Pune",
    cuisine: "North Indian",
    rating: 4.4,
    price_band: "mid",
    is_open: true,
    open_hours: "11:00-23:00",
  },
  status: "open",
  orderable: true,
  message: "Menu is available for ordering.",
  destination: { source: "city_centroid", approximate: true, lat: 18.5204, lng: 73.8567 },
  budget: { explicit_max_price_inr: null, stored_default_budget_inr: 500, effective_max_price_inr: 500 },
  dishes: Array.from({ length: 8 }, (_, index) => dish(index + 1)),
  page: { page: 1, page_size: 8, total: 25, total_pages: 4, has_next_page: true },
};

const previewRaw = {
  confirmation_id: "a".repeat(43),
  expires_at: "2026-12-24T10:00:00.000Z",
  cart_version: 2,
  restaurant: { id: "R101", name: "Sample Restaurant 1" },
  items: [
    {
      dish_id: "D2001",
      name: "Sample Dish 1",
      veg_type: "veg",
      jain_friendly: true,
      spice_level: 2,
      allergens: ["dairy"],
      quantity: 2,
      unit_price_inr: 125,
      line_total_inr: 250,
      prep_minutes: 15,
    },
  ],
  total_units: 2,
  subtotal_inr: 250,
  total_inr: 280,
  currency: "INR",
  budget: { explicit_hard_cap_inr: null, stored_default_budget_inr: 500, default_budget_exceeded: false, explicit_cap_exceeded: false },
  warnings: [{ code: "default_budget_exceeded", message: "Above your usual budget." }],
  estimated_delivery: {
    eta_minutes: 30,
    travel_minutes: 15,
    prep_minutes: 15,
    distance_km: 5,
    destination: { source: "city_centroid", approximate: true, lat: 18.5204, lng: 73.8567 },
  },
  approval: { required: false, threshold_inr: 2000, warning: null },
};

const rawSize = (value: unknown) => JSON.stringify(value).length;
const compactSize = (tool: string, value: Record<string, unknown>) =>
  JSON.stringify(projectToolResultForModel(tool, value)).length;

const rawHistory = Array.from({ length: 24 }, (_, index) => ({
  role: (index % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
  content: `turn ${index} ${"x".repeat(1200)}`,
}));
const historyBefore = rawHistory.reduce((sum, entry) => sum + Math.min(entry.content.length, 2000), 0);
const historyAfter = buildModelHistory(rawHistory).reduce((sum, entry) => sum + entry.content.length, 0);

const rows = [
  row("System prompt (Pune, veg, peanut, budget ₹500)", promptBefore, promptAfter),
  row("Search result (3 restaurants, 3 sample dishes each)", rawSize(searchRaw), compactSize("search_restaurants", searchRaw)),
  row("Menu result (8 dishes)", rawSize(menuRaw), compactSize("get_menu", menuRaw)),
  row("Preview result (1 line item)", rawSize(previewRaw), compactSize("preview_order", previewRaw)),
  row("Conversation history (24 messages, ~1.2k chars each)", historyBefore, historyAfter),
];
const totals = rows.reduce(
  (sum, entry) => ({
    before_chars: sum.before_chars + entry.before_chars,
    after_chars: sum.after_chars + entry.after_chars,
  }),
  { before_chars: 0, after_chars: 0 },
);
const totalRow = row("Total of listed model input pieces", totals.before_chars, totals.after_chars);

console.log("Task 13 model-context size measurement (offline, no network)");
console.log("Token estimates use ceil(chars / 4); they are estimates, not provider usage.");
console.table([...rows, totalRow]);
console.log(
  JSON.stringify(
    {
      method: "offline character counts with ceil(chars/4) token estimates",
      baseline_prompt_commit: "744e2f7",
      prompt_before_chars: promptBefore,
      prompt_after_chars: promptAfter,
      rows: [...rows, totalRow],
      note: "Tool schema count is unchanged; duplicate read-only tool calls inside a turn reuse a request-local result, so a repeated call costs no extra MCP calls on cache hits, though model tokens are still used.",
    },
    null,
    2,
  ),
);
