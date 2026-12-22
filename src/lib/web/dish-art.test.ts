import { describe, expect, it } from "vitest";
import { DISH_FAMILY_LABELS, dishFamily } from "./dish-art";

describe("dish illustration families", () => {
  it("maps representative dish names to all eight families plus fallback", () => {
    expect(dishFamily("Masala Dosa")).toBe("dosa");
    expect(dishFamily("Veg Hyderabadi Biryani")).toBe("rice");
    expect(dishFamily("Paneer Kathi Roll")).toBe("roll");
    expect(dishFamily("Farmhouse Pizza")).toBe("pizza");
    expect(dishFamily("Paneer Butter Masala")).toBe("curry");
    expect(dishFamily("Veg Hakka Noodles")).toBe("noodles");
    expect(dishFamily("Gulab Jamun")).toBe("sweets");
    expect(dishFamily("Masala Chai")).toBe("drinks");
    expect(dishFamily("Chef Special Combo")).toBe("fallback");
    expect(dishFamily("")).toBe("fallback");
  });

  it("has a label for every family and is deterministic", () => {
    const names = ["Masala Dosa", "Veg Biryani", "Chai", "Gulab Jamun"];
    for (const name of names) {
      expect(dishFamily(name)).toBe(dishFamily(name));
      expect(DISH_FAMILY_LABELS[dishFamily(name)].length).toBeGreaterThan(0);
    }
  });
});
