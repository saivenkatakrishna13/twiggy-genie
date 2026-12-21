import { describe, expect, it } from "vitest";
import { evalTokenRequestSchema, toEvalProfilePatch } from "./schema";

describe("evalTokenRequestSchema", () => {
  it("accepts the exact contract and normalizes fields", () => {
    const input = evalTokenRequestSchema.parse({
      diet: "veg",
      allergens: ["Peanut", " peanut ", "Dairy"],
      city: "  Pune  ",
      budget: 500,
    });
    expect(input).toEqual({
      diet: "veg",
      allergens: ["dairy", "peanut"],
      city: "Pune",
      budget: 500,
    });
    expect(toEvalProfilePatch(input)).toEqual({
      city: "Pune",
      diet: "veg",
      allergens: ["dairy", "peanut"],
      defaultBudgetInr: 500,
    });
  });

  it.each(["veg", "jain", "eggetarian", "nonveg"] as const)("accepts diet %s", (diet) => {
    expect(
      evalTokenRequestSchema.parse({ diet, allergens: [], city: "Pune", budget: 1 }),
    ).toEqual({ diet, allergens: [], city: "Pune", budget: 1 });
  });

  it("requires all four fields", () => {
    const base = { diet: "veg", allergens: [], city: "Pune", budget: 500 };
    for (const field of Object.keys(base)) {
      const copy = { ...base } as Record<string, unknown>;
      delete copy[field];
      expect(evalTokenRequestSchema.safeParse(copy).success).toBe(false);
    }
  });

  it.each(["id", "userId", "user_id", "role", "email", "password", "credentials", "app_metadata", "address"])(
    "rejects unexpected field %s",
    (field) => {
      expect(
        evalTokenRequestSchema.safeParse({
          diet: "veg",
          allergens: [],
          city: "Pune",
          budget: 500,
          [field]: "other-user",
        }).success,
      ).toBe(false);
    },
  );

  it.each([0, -1, 1.5, 100_001, "500", null])("rejects invalid budget %p", (budget) => {
    expect(
      evalTokenRequestSchema.safeParse({ diet: "veg", allergens: [], city: "Pune", budget })
        .success,
    ).toBe(false);
  });

  it("rejects empty city and invalid allergens", () => {
    expect(
      evalTokenRequestSchema.safeParse({ diet: "veg", allergens: [], city: "   ", budget: 500 })
        .success,
    ).toBe(false);
    expect(
      evalTokenRequestSchema.safeParse({
        diet: "veg",
        allergens: ["   "],
        city: "Pune",
        budget: 500,
      }).success,
    ).toBe(false);
    expect(
      evalTokenRequestSchema.safeParse({
        diet: "veg",
        allergens: Array.from({ length: 21 }, (_, i) => `a-${i}`),
        city: "Pune",
        budget: 500,
      }).success,
    ).toBe(false);
  });

  it("rejects an invalid diet", () => {
    expect(
      evalTokenRequestSchema.safeParse({
        diet: "vegan",
        allergens: [],
        city: "Pune",
        budget: 500,
      }).success,
    ).toBe(false);
  });
});
