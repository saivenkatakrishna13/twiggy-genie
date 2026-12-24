import { describe, expect, it } from "vitest";
import {
  addToCartToolInputSchema,
  orderIdInputSchema,
  searchRestaurantsInputSchema,
} from "@/lib/mcp/schema";
import { stripNullValues, toModelToolInputSchema } from "./tool-schema";

describe("model-facing tool schema", () => {
  it("accepts null for optional search arguments that Groq rejected before", () => {
    const schema = toModelToolInputSchema(searchRestaurantsInputSchema);
    const parsed = schema.safeParse({
      q: null,
      vegetarian_only: null,
      cuisine: null,
      max_eta_minutes: null,
      min_spice_level: null,
    });
    expect(parsed.success).toBe(true);
  });

  it("accepts null optional fields and nested restrictions for add_to_cart", () => {
    const schema = toModelToolInputSchema(addToCartToolInputSchema);
    expect(schema.safeParse({ dish_id: "D001", quantity: null, restrictions: null }).success).toBe(true);
    expect(
      schema.safeParse({ dish_id: "D001", restrictions: { diet: null, exclude_allergens: null } }).success,
    ).toBe(true);
  });

  it("keeps required arguments required", () => {
    const schema = toModelToolInputSchema(orderIdInputSchema);
    expect(schema.safeParse({ order_id: null }).success).toBe(false);
    expect(schema.safeParse({}).success).toBe(false);
    expect(schema.safeParse({ order_id: "00000000-0000-0000-0000-000000000000" }).success).toBe(true);
  });

  it("strips nulls recursively so strict server validation passes", () => {
    const searchArgs = { q: null, cuisine: "North Indian", max_eta_minutes: null };
    expect(stripNullValues(searchArgs)).toEqual({ cuisine: "North Indian" });
    expect(searchRestaurantsInputSchema.safeParse(stripNullValues(searchArgs)).success).toBe(true);
    const cartArgs = {
      dish_id: "D001",
      quantity: null,
      restrictions: { diet: null, exclude_allergens: null, vegetarian_only: null },
    };
    expect(stripNullValues(cartArgs)).toEqual({ dish_id: "D001" });
    expect(addToCartToolInputSchema.safeParse(stripNullValues(cartArgs)).success).toBe(true);
  });

  it("still rejects invalid types and unknown keys", () => {
    const schema = toModelToolInputSchema(searchRestaurantsInputSchema);
    expect(schema.safeParse({ max_eta_minutes: "soon" }).success).toBe(false);
    expect(schema.safeParse({ unknown_field: true }).success).toBe(false);
  });
});
