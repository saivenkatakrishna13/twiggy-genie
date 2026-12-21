import { describe, expect, it } from "vitest";
import { checkDishSafety } from "@/lib/commerce/safety";
import { toDishSafety, vegTypeToClassification } from "./safety-map";

describe("official veg_type to safety classification", () => {
  it("maps veg, egg and nonveg explicitly and rejects anything else", () => {
    expect(vegTypeToClassification("veg")).toBe("vegetarian");
    expect(vegTypeToClassification("egg")).toBe("egg");
    expect(vegTypeToClassification("nonveg")).toBe("nonvegetarian");
    expect(vegTypeToClassification("meat")).toBeNull();
    expect(vegTypeToClassification("vegan")).toBeNull();
    expect(vegTypeToClassification("")).toBeNull();
  });

  it("never guesses meat or fish and fails closed on unknown metadata", () => {
    const nonveg = toDishSafety({
      id: "D1",
      restaurant_id: "R1",
      name: "House Special",
      veg_type: "nonveg",
      jain_friendly: false,
      spice_level: 2,
      allergens: [],
      price: 200,
      prep_minutes: 10,
      rating: 4,
    });
    expect(nonveg.classification).toBe("nonvegetarian");
    expect(checkDishSafety(nonveg, { profile: { diet: "veg", allergens: [] } }).reason).toBe(
      "DIET_MISMATCH",
    );
    expect(checkDishSafety(nonveg, { profile: { diet: "eggetarian", allergens: [] } }).reason).toBe(
      "DIET_MISMATCH",
    );
    expect(checkDishSafety(nonveg, { profile: { diet: "jain", allergens: [] } }).reason).toBe(
      "DIET_MISMATCH",
    );
    expect(checkDishSafety(nonveg, { profile: { diet: "nonveg", allergens: [] } }).safe).toBe(true);

    const unknown = { ...nonveg, veg_type: "vegan" } as unknown as Parameters<typeof toDishSafety>[0];
    expect(checkDishSafety(toDishSafety(unknown), { profile: { diet: "nonveg", allergens: [] } }).reason).toBe(
      "SAFETY_DATA_MISSING",
    );
  });
});
