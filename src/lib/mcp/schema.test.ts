import { describe, expect, it } from "vitest";
import {
  addToCartToolInputSchema,
  getMenuInputSchema,
  placeOrderToolInputSchema,
  searchRestaurantsInputSchema,
} from "./schema";

// Strict MCP input contracts. Callers cannot supply owner ids, prices or
// trusted state, and snake_case wire fields map cleanly to the services.

describe("MCP tool input schemas", () => {
  it("accepts basic minimal inputs with snake_case filters", () => {
    expect(searchRestaurantsInputSchema.safeParse({}).success).toBe(true);
    const search = searchRestaurantsInputSchema.parse({
      diet: "veg",
      exclude_allergens: [" Nuts ", "dairy"],
      min_price_inr: 100,
      max_price_inr: 300,
      vegetarian_only: true,
      page_size: 5,
    });
    expect(search.exclude_allergens).toEqual(["dairy", "nuts"]);
    expect(getMenuInputSchema.safeParse({ restaurant_id: "R001" }).success).toBe(true);
    expect(addToCartToolInputSchema.safeParse({ dish_id: "D0001" }).success).toBe(true);
    expect(placeOrderToolInputSchema.safeParse({ confirmation_id: "a".repeat(43) }).success).toBe(
      true,
    );
  });

  it("rejects forged owner, price, approval and version fields", () => {
    const forged = [
      { dish_id: "D0001", user_id: "u-1" },
      { dish_id: "D0001", owner_id: "u-1" },
      { dish_id: "D0001", price_inr: 1 },
      { dish_id: "D0001", total_inr: 1 },
      { dish_id: "D0001", quantity: 0 },
      { dish_id: "D0001", quantity: 100 },
      { dish_id: "D0001", quantity: 1.5 },
      { dish_id: "D0001", idempotency_key: "bad key" },
    ];
    for (const input of forged) {
      expect(addToCartToolInputSchema.safeParse(input).success, JSON.stringify(input)).toBe(
        false,
      );
    }
    expect(
      searchRestaurantsInputSchema.safeParse({ max_price_inr: 100, price_inr: 1 }).success,
    ).toBe(false);
    expect(
      placeOrderToolInputSchema.safeParse({
        confirmation_id: "a".repeat(43),
        approved: true,
      }).success,
    ).toBe(false);
    expect(placeOrderToolInputSchema.safeParse({}).success).toBe(false);
  });

  it("requires paired coordinates, ordered prices and valid edit modes", () => {
    expect(searchRestaurantsInputSchema.safeParse({ lat: 18.52 }).success).toBe(false);
    expect(searchRestaurantsInputSchema.safeParse({ lng: 73.85 }).success).toBe(false);
    expect(
      searchRestaurantsInputSchema.safeParse({ lat: 18.52, lng: 73.85 }).success,
    ).toBe(true);
    expect(
      searchRestaurantsInputSchema.safeParse({ min_price_inr: 300, max_price_inr: 100 }).success,
    ).toBe(false);
    expect(
      addToCartToolInputSchema.safeParse({ dish_id: "D0001", mode: "set_quantity" }).success,
    ).toBe(false);
    expect(
      addToCartToolInputSchema.safeParse({ dish_id: "D0001", mode: "remove", quantity: 1 })
        .success,
    ).toBe(false);
    expect(
      addToCartToolInputSchema.safeParse({
        dish_id: "D0001",
        mode: "set_quantity",
        quantity: 2,
      }).success,
    ).toBe(true);
  });
});
