import { describe, expect, it } from "vitest";
import {
  MODEL_HISTORY_LIMIT,
  MODEL_HISTORY_TOTAL_CHARS,
  buildModelHistory,
  buildVerifiedFallback,
  projectToolResultForModel,
} from "./model-context";

describe("cart replacement note", () => {
  const data = { results: [{ id: "R201", name: "Spice Kitchen", sample_dishes: [] }] };
  const project = (cartRestaurantId: string | null | undefined, value = data) =>
    projectToolResultForModel("search_restaurants", value, cartRestaurantId);

  it("warns only when every result is outside the restaurant already in the cart", () => {
    expect(project("R073").cart_note).toContain("replaces the current cart");
    expect(project("R201").cart_note).toBeUndefined();
    expect(project(null).cart_note).toBeUndefined();
    expect(project(undefined).cart_note).toBeUndefined();
    expect(project("R073", { results: [] }).cart_note).toBeUndefined();
  });
});

function dish(id: string, name: string, price: number, allergens: string[] = []) {
  return {
    id,
    restaurant_id: "R101",
    name,
    veg_type: "veg",
    jain_friendly: true,
    spice_level: 2,
    allergens,
    price_inr: price,
    prep_minutes: 15,
    rating: 4.2,
    eta_minutes: 16,
  };
}

const searchData = {
  city: "Pune",
  destination: { source: "city_centroid", approximate: true, lat: 18.5204, lng: 73.8567 },
  budget: {
    explicit_max_price_inr: null,
    stored_default_budget_inr: 500,
    effective_max_price_inr: 500,
  },
  results: Array.from({ length: 3 }, (_, index) => ({
    id: `R10${index + 1}`,
    name: `Spice Route ${index + 1}`,
    city: "Pune",
    cuisine: "North Indian",
    rating: 4.5,
    price_band: "mid",
    is_open: true,
    open_hours: "11:00-23:00",
    distance_km: 3.2,
    eta_minutes: 22,
    matching_dish_count: 8,
    min_price_inr: 120,
    max_price_inr: 280,
    sample_dishes: [
      dish(`D20${index}1`, "Paneer Tikka", 200, ["dairy"]),
      dish(`D20${index}2`, "Masala Dosa", 120),
    ],
  })),
  page: { page: 1, page_size: 3, total: 3, total_pages: 1, has_next_page: false },
};

describe("model-facing tool projections", () => {
  it("strips coordinates, hours and repeated metadata from search results", () => {
    const compact = projectToolResultForModel("search_restaurants", searchData);
    const rawText = JSON.stringify(searchData);
    const compactText = JSON.stringify(compact);
    expect(compactText.length).toBeLessThan(rawText.length * 0.8);
    expect(compactText).not.toContain("destination");
    expect(compactText).not.toContain("open_hours");
    expect(compactText).not.toContain("prep_minutes");
    expect(compactText).not.toContain("lat");
    const results = compact.results as Record<string, unknown>[];
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({
      id: "R101",
      name: "Spice Route 1",
      rating: 4.5,
      eta_minutes: 22,
      min_price_inr: 120,
      matching_dish_count: 8,
    });
    expect((results[0].sample_dishes as Record<string, unknown>[])[0]).toMatchObject({
      id: "D2001",
      name: "Paneer Tikka",
      price_inr: 200,
      veg_type: "veg",
      jain_friendly: true,
      allergens: ["dairy"],
    });
    expect(compact.page).toMatchObject({ page_size: 3, has_next_page: false });
  });

  it("never sends a confirmation handle or expiry to the model for previews", () => {
    const data = {
      confirmation_id: "a".repeat(43),
      expires_at: "2026-12-24T10:00:00.000Z",
      cart_version: 2,
      restaurant: { id: "R101", name: "Spice Route" },
      items: [
        {
          dish_id: "D2011",
          name: "Paneer Tikka",
          veg_type: "veg",
          jain_friendly: true,
          spice_level: 2,
          allergens: ["dairy"],
          quantity: 2,
          unit_price_inr: 200,
          line_total_inr: 400,
          prep_minutes: 15,
        },
      ],
      total_units: 2,
      subtotal_inr: 400,
      total_inr: 430,
      currency: "INR",
      budget: { explicit_hard_cap_inr: null, stored_default_budget_inr: 500, default_budget_exceeded: false, explicit_cap_exceeded: false },
      warnings: [{ code: "default_budget_exceeded", message: "Above your usual budget." }],
      estimated_delivery: {
        eta_minutes: 30,
        travel_minutes: 15,
        prep_minutes: 15,
        distance_km: 5,
        destination: { source: "city_centroid", approximate: true, lat: 18.5, lng: 73.8 },
      },
      approval: { required: false, threshold_inr: 2000, warning: null },
    };
    const compact = projectToolResultForModel("preview_order", data);
    const text = JSON.stringify(compact);
    expect(text).not.toContain("confirmation_id");
    expect(text).not.toContain("expires_at");
    expect(text).not.toContain("lat");
    expect(compact).toMatchObject({
      cart_version: 2,
      total_units: 2,
      subtotal_inr: 400,
      total_inr: 430,
      approval: { required: false, threshold_inr: 2000 },
    });
    expect(compact.note).toContain("never show or invent a confirmation id");
  });

  it("keeps cart version, safety fields and warnings while dropping display-only fields", () => {
    const data = {
      replayed: false,
      cart: {
        version: 4,
        restaurant: { id: "R101", name: "Spice Route", city: "Pune", cuisine: "North Indian", rating: 4.5, price_band: "mid", is_open: true, open_hours: "11-23" },
        items: [
          {
            dish_id: "D2011",
            restaurant_id: "R101",
            name: "Paneer Tikka",
            veg_type: "veg",
            jain_friendly: true,
            spice_level: 2,
            allergens: ["dairy"],
            unit_price_inr: 200,
            quantity: 1,
            line_total_inr: 200,
            prep_minutes: 15,
            rating: 4.2,
            safe: true,
            safety_reason: null,
          },
        ],
        total_units: 1,
        subtotal_inr: 200,
        total_inr: 230,
        currency: "INR",
        all_items_safe: true,
        warnings: [{ code: "default_budget_exceeded", message: "Above budget." }],
        budget: { explicit_hard_cap_inr: null, stored_default_budget_inr: 500, default_budget_exceeded: false, explicit_cap_exceeded: false },
        restrictions: { diet: "veg", allergens: ["peanut"], vegetarian_only: false },
      },
    };
    const compact = projectToolResultForModel("add_to_cart", data);
    const text = JSON.stringify(compact);
    expect(compact.replayed).toBe(false);
    expect(compact.cart).toMatchObject({
      version: 4,
      total_units: 1,
      total_inr: 230,
      all_items_safe: true,
      warnings: [{ code: "default_budget_exceeded", message: "Above budget." }],
      budget: { stored_default_budget_inr: 500, default_budget_exceeded: false },
    });
    expect(text).toContain('"safe":true');
    expect(text).not.toContain("open_hours");
    expect(text).not.toContain("prep_minutes");
    expect(text).not.toContain("restaurant_id");
  });

  it("compacts order tracking/cancellation and drops unknown confirmation fields", () => {
    const order = {
      id: "22222222-2222-4222-8222-222222222222",
      restaurant: { id: "R101", name: "Spice Route" },
      status: "PLACED",
      total_units: 1,
      subtotal_inr: 200,
      total_inr: 230,
      currency: "INR",
      high_value: false,
      second_approval_required: false,
      second_approval_used: false,
      estimated_delivery: { eta_minutes: 25, travel_minutes: 10, prep_minutes: 15, distance_km: 2, destination: { source: "city_centroid", approximate: true, lat: 18.5, lng: 73.8 } },
      timeline: { placed_at: "t1", accepted_at: "t2", preparing_at: "t3", out_for_delivery_at: "t4", delivered_at: "t5", cancelled_at: null, next_transition_at: "t2" },
      items: [{ dish_id: "D2011", name: "Paneer Tikka", veg_type: "veg", jain_friendly: true, allergens: [], quantity: 1, unit_price_inr: 200, line_total_inr: 200, prep_minutes: 15 }],
    };
    const tracked = projectToolResultForModel("track_order", order);
    expect(tracked).toMatchObject({ id: order.id, status: "PLACED", total_inr: 230, estimated_delivery: { eta_minutes: 25 } });
    expect(JSON.stringify(tracked)).not.toContain("lat");
    const cancelled = projectToolResultForModel("cancel_order", { order: { ...order, status: "CANCELLED" }, already_cancelled: true });
    expect(cancelled).toMatchObject({ already_cancelled: true, order: { status: "CANCELLED" } });
    const unknown = projectToolResultForModel("something_else", { confirmation_id: "secret-handle", ok: true });
    expect(JSON.stringify(unknown)).not.toContain("confirmation_id");
  });
});

describe("model-facing conversation history", () => {
  it("keeps the newest messages within a bounded budget and resolves recent references", () => {
    const history = Array.from({ length: 30 }, (_, index) => ({
      role: (index % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: `message ${index} ${"x".repeat(1200)}`,
    }));
    const trimmed = buildModelHistory(history);
    expect(trimmed.length).toBeLessThanOrEqual(MODEL_HISTORY_LIMIT);
    expect(trimmed[trimmed.length - 1].content).toContain("message 29");
    expect(trimmed.reduce((sum, entry) => sum + entry.content.length, 0)).toBeLessThanOrEqual(
      MODEL_HISTORY_TOTAL_CHARS,
    );
    expect(trimmed[0].role).toBe("user");
    expect(trimmed.every((entry) => entry.content.length <= 1500)).toBe(true);
  });

  it("keeps short recent context intact", () => {
    const history = [
      { role: "user" as const, content: "Suggest three dinner options." },
      { role: "assistant" as const, content: "1. Paneer Tikka\n2. Masala Dosa\n3. Dal Tadka" },
      { role: "user" as const, content: "Add the second one." },
    ];
    expect(buildModelHistory(history)).toEqual(history);
  });
});

describe("verified fallback from read-only tool results", () => {
  it("lists only verified safe options and never invents content", () => {
    const fallback = buildVerifiedFallback("search_restaurants", searchData);
    expect(fallback).toContain("Verified options from the menu search");
    expect(fallback).toContain("1. Paneer Tikka — Spice Route 1 — ₹200");
    expect(fallback).toContain("2. Masala Dosa — Spice Route 1 — ₹120");
    expect(fallback).toContain("3. Paneer Tikka — Spice Route 2 — ₹200");
    expect(fallback!.split("\n")).toHaveLength(4);
    expect(buildVerifiedFallback("generate_fake", searchData)).toBeNull();
    expect(buildVerifiedFallback("search_restaurants", { results: [] })).toBeNull();
  });
});
