import { describe, expect, it } from "vitest";
import { profilePatchSchema } from "./schema";

describe("profilePatchSchema", () => {
  it("accepts a complete profile and normalizes fields", () => {
    const result = profilePatchSchema.parse({
      city: "  Pune  ",
      address: "  1 Test Road  ",
      diet: "veg",
      allergens: ["Nuts", " dairy ", "nuts", "Dairy"],
      defaultBudgetInr: 500,
    });
    expect(result).toEqual({
      city: "Pune",
      address: "1 Test Road",
      diet: "veg",
      allergens: ["dairy", "nuts"],
      defaultBudgetInr: 500,
    });
  });

  it.each(["veg", "jain", "eggetarian", "nonveg"] as const)("accepts diet %s", (diet) => {
    expect(profilePatchSchema.parse({ diet })).toEqual({ diet });
  });

  it("allows incomplete onboarding without assuming a diet", () => {
    expect(profilePatchSchema.parse({ city: "Pune" })).toEqual({ city: "Pune" });
    expect(profilePatchSchema.parse({ address: null, diet: null })).toEqual({
      address: null,
      diet: null,
    });
  });

  it("rejects an unknown diet", () => {
    expect(profilePatchSchema.safeParse({ diet: "vegan" }).success).toBe(false);
  });

  it("stores common allergy words under the catalogue label they belong to", () => {
    expect(
      profilePatchSchema.parse({ allergens: ["Wheat", "prawns", "Shrimp", "cashews", "lactose"] }),
    ).toEqual({ allergens: ["dairy", "gluten", "shellfish", "tree_nut"] });
    expect(profilePatchSchema.parse({ allergens: ["nuts", "mustard"] })).toEqual({
      allergens: ["mustard", "nuts"],
    });
  });

  it("accepts an empty allergen list to clear it", () => {
    expect(profilePatchSchema.parse({ allergens: [] })).toEqual({ allergens: [] });
  });

  it.each([
    ["empty", { allergens: [""] }],
    ["whitespace", { allergens: ["   "] }],
    ["too long", { allergens: ["a".repeat(51)] }],
    ["too many", { allergens: Array.from({ length: 21 }, (_, i) => `item-${i}`) }],
    ["not strings", { allergens: [123] }],
  ])("rejects invalid allergens: %s", (_name, body) => {
    expect(profilePatchSchema.safeParse(body).success).toBe(false);
  });

  it("accepts allergen boundaries", () => {
    expect(profilePatchSchema.safeParse({ allergens: ["a".repeat(50)] }).success).toBe(true);
    expect(
      profilePatchSchema.safeParse({
        allergens: Array.from({ length: 20 }, (_, i) => `item-${i}`),
      }).success,
    ).toBe(true);
  });

  it.each([
    ["empty", { city: "" }],
    ["whitespace", { city: "   " }],
    ["over 100 characters", { city: "a".repeat(101) }],
    ["blank address", { address: "   " }],
    ["over 500 characters", { address: "a".repeat(501) }],
  ])("rejects invalid text fields: %s", (_name, body) => {
    expect(profilePatchSchema.safeParse(body).success).toBe(false);
  });

  it("accepts text field boundaries", () => {
    expect(profilePatchSchema.safeParse({ city: "a".repeat(100) }).success).toBe(true);
    expect(profilePatchSchema.safeParse({ address: "a".repeat(500) }).success).toBe(true);
  });

  it.each([0, -1, 1.5, 100_001, "500"]) ("rejects invalid budget %p", (budget) => {
    expect(profilePatchSchema.safeParse({ defaultBudgetInr: budget }).success).toBe(false);
  });

  it("accepts budget boundaries and null", () => {
    expect(profilePatchSchema.parse({ defaultBudgetInr: 1 }).defaultBudgetInr).toBe(1);
    expect(profilePatchSchema.parse({ defaultBudgetInr: 100_000 }).defaultBudgetInr).toBe(100_000);
    expect(profilePatchSchema.parse({ defaultBudgetInr: null }).defaultBudgetInr).toBeNull();
  });

  it("rejects an empty patch", () => {
    expect(profilePatchSchema.safeParse({}).success).toBe(false);
  });

  it.each(["id", "userId", "user_id", "default_budget_inr", "updatedAt"])(
    "rejects unknown field %s",
    (field) => {
      const result = profilePatchSchema.safeParse({ city: "Pune", [field]: "other-user" });
      expect(result.success).toBe(false);
    },
  );
});
