import { describe, expect, it } from "vitest";
import {
  addCartItemInputSchema,
  cartViewSchema,
  mutateCartInputSchema,
} from "./schema";

describe("cart input schemas", () => {
  it("accepts a simple add with only dishId and optional quantity", () => {
    expect(addCartItemInputSchema.parse({ dishId: "D0001" })).toEqual({ dishId: "D0001" });
    expect(
      addCartItemInputSchema.parse({
        dishId: " D0001 ",
        quantity: 10,
        expectedVersion: 0,
        idempotencyKey: "key-1",
        restrictions: { diet: "veg", excludeAllergens: [" Peanuts ", "nuts", "peanuts"], vegetarianOnly: true },
        explicitBudgetInr: 500,
      }),
    ).toMatchObject({
      dishId: "D0001",
      quantity: 10,
      explicitBudgetInr: 500,
      restrictions: { diet: "veg", excludeAllergens: ["nuts", "peanuts"], vegetarianOnly: true },
    });
  });

  it("rejects forged amounts, owners, roles and unknown fields", () => {
    const bad = [
      { dishId: "D0001", priceInr: 1 },
      { dishId: "D0001", totalInr: 1 },
      { dishId: "D0001", unitPrice: 1 },
      { dishId: "D0001", userId: "someone" },
      { dishId: "D0001", ownerId: "someone" },
      { dishId: "D0001", role: "admin" },
      { dishId: "D0001", restaurantId: "R999" },
      { dishId: "D0001", restricted: true },
      { dishId: "D0001", safe: true },
    ];
    for (const input of bad) {
      expect(addCartItemInputSchema.safeParse(input).success, JSON.stringify(input)).toBe(false);
    }
  });

  it("rejects invalid quantities, ids, keys and budgets", () => {
    for (const quantity of [0, -1, 1.5, 100, "2", null]) {
      expect(addCartItemInputSchema.safeParse({ dishId: "D0001", quantity }).success).toBe(false);
    }
    for (const dishId of ["", "   ", "bad id", "x".repeat(33), "D0001;drop"]) {
      expect(addCartItemInputSchema.safeParse({ dishId }).success).toBe(false);
    }
    for (const idempotencyKey of ["", "bad key", "x".repeat(101), "a/b"]) {
      expect(addCartItemInputSchema.safeParse({ dishId: "D0001", idempotencyKey }).success).toBe(false);
    }
    for (const explicitBudgetInr of [0, 100_001, 10.5, "500"]) {
      expect(addCartItemInputSchema.safeParse({ dishId: "D0001", explicitBudgetInr }).success).toBe(false);
    }
    expect(addCartItemInputSchema.safeParse({ dishId: "D0001", explicitBudgetInr: null }).success).toBe(true);
    expect(addCartItemInputSchema.safeParse({ dishId: "D0001", expectedVersion: -1 }).success).toBe(false);
  });

  it("validates mutation actions strictly", () => {
    expect(mutateCartInputSchema.safeParse({ action: "clear" }).success).toBe(true);
    expect(mutateCartInputSchema.safeParse({ action: "remove", dishId: "D0001" }).success).toBe(true);
    expect(
      mutateCartInputSchema.safeParse({ action: "set_quantity", dishId: "D0001", quantity: 2 }).success,
    ).toBe(true);
    expect(
      mutateCartInputSchema.safeParse({ action: "swap", dishId: "D0002", quantity: 2 }).success,
    ).toBe(true);
    expect(
      mutateCartInputSchema.safeParse({ action: "set_budget", explicitBudgetInr: 300 }).success,
    ).toBe(true);
    expect(
      mutateCartInputSchema.safeParse({ action: "set_budget", explicitBudgetInr: null }).success,
    ).toBe(true);
    expect(mutateCartInputSchema.safeParse({ action: "set_budget" }).success).toBe(false);
    expect(mutateCartInputSchema.safeParse({ action: "set_quantity", dishId: "D0001" }).success).toBe(false);
    expect(mutateCartInputSchema.safeParse({ action: "remove" }).success).toBe(false);
    expect(mutateCartInputSchema.safeParse({ action: "unknown", dishId: "D0001" }).success).toBe(false);
    expect(
      mutateCartInputSchema.safeParse({ action: "clear", quantity: 2 }).success,
    ).toBe(false);
    expect(
      mutateCartInputSchema.safeParse({ action: "clear", totalInr: 1 }).success,
    ).toBe(false);
    expect(
      mutateCartInputSchema.safeParse({ action: "set_budget", explicitBudgetInr: 100, priceInr: 1 }).success,
    ).toBe(false);
    expect(
      mutateCartInputSchema.safeParse({ action: "add", dishId: "D0001", restrictions: { extra: true } }).success,
    ).toBe(false);
  });

  it("keeps output schemas strict", () => {
    const valid = {
      version: 0,
      restaurant: null,
      items: [],
      totalUnits: 0,
      subtotalInr: 0,
      totalInr: 0,
      currency: "INR",
      allItemsSafe: true,
      warnings: [],
      budget: {
        explicitHardCapInr: null,
        storedDefaultBudgetInr: null,
        defaultBudgetExceeded: false,
        explicitCapExceeded: false,
      },
      restrictions: { diet: null, allergens: [], vegetarianOnly: false },
    };
    expect(cartViewSchema.safeParse(valid).success).toBe(true);
    expect(cartViewSchema.safeParse({ ...valid, description: "hidden" }).success).toBe(false);
    expect(cartViewSchema.safeParse({ ...valid, totalInr: -1 }).success).toBe(false);
  });
});
