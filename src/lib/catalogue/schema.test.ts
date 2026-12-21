import { describe, expect, it } from "vitest";
import {
  CatalogueValidationError,
  parseCatalogue,
  verifyV1Release,
  type Catalogue,
} from "./schema";

function restaurant(overrides: Record<string, unknown> = {}) {
  return {
    id: "R001",
    name: "Test Kitchen",
    city: "Pune",
    cuisine: "North Indian",
    description: "Fresh food.",
    lat: 18.52,
    lng: 73.85,
    rating: 4.5,
    open_hours: "10:00-23:00",
    is_open: true,
    price_band: 2,
    ...overrides,
  };
}

function dish(overrides: Record<string, unknown> = {}) {
  return {
    id: "D0001",
    restaurant_id: "R001",
    name: "Paneer Tikka",
    veg_type: "veg",
    jain_friendly: false,
    spice_level: 0,
    allergens: [],
    price: 200,
    prep_minutes: 15,
    rating: 4.2,
    ...overrides,
  };
}

function validationIssues(fn: () => unknown) {
  try {
    fn();
  } catch (error) {
    if (error instanceof CatalogueValidationError) {
      return error.issues;
    }
    throw error;
  }
  throw new Error("Expected CatalogueValidationError");
}

describe("parseCatalogue", () => {
  it("preserves IDs, zero spice, false flags, prices and an empty allergen list", () => {
    const catalogue = parseCatalogue(
      [restaurant({ id: "R001", is_open: false, open_hours: "18:00-02:00" })],
      [dish({ id: "D0001", spice_level: 0, jain_friendly: false, allergens: [], price: 343 })],
    );
    expect(catalogue.restaurants[0].id).toBe("R001");
    expect(catalogue.restaurants[0].is_open).toBe(false);
    expect(catalogue.dishes[0]).toMatchObject({
      id: "D0001",
      restaurant_id: "R001",
      spice_level: 0,
      jain_friendly: false,
      allergens: [],
      price: 343,
    });
    expect(parseCatalogue([restaurant({ id: "R001" })], [dish({ veg_type: "egg", jain_friendly: true, spice_level: 5 })]).dishes[0]).toMatchObject({
      veg_type: "egg",
      jain_friendly: true,
      spice_level: 5,
    });
    expect(parseCatalogue([restaurant()], [dish({ veg_type: "nonveg" })])).toBeTruthy();
  });

  it("rejects duplicate restaurant and dish IDs with field paths", () => {
    const restaurantIssues = validationIssues(() =>
      parseCatalogue([restaurant(), restaurant({ name: "Copy" })], [dish()]),
    );
    expect(restaurantIssues).toContainEqual({
      path: "restaurants[1].id",
      message: expect.stringContaining("Duplicate restaurant id"),
    });

    const dishIssues = validationIssues(() =>
      parseCatalogue([restaurant()], [dish(), dish({ name: "Copy" })]),
    );
    expect(dishIssues).toContainEqual({
      path: "dishes[1].id",
      message: expect.stringContaining("Duplicate dish id"),
    });
  });

  it("rejects orphan dishes with the field path", () => {
    const issues = validationIssues(() =>
      parseCatalogue([restaurant()], [dish({ id: "D0002", restaurant_id: "R999" })]),
    );
    expect(issues).toContainEqual({
      path: "dishes[0].restaurant_id",
      message: 'Unknown restaurant id "R999".',
    });
  });

  it("rejects missing allergens and unknown allergen labels", () => {
    const missing = dish();
    delete (missing as Record<string, unknown>).allergens;
    const missingIssues = validationIssues(() => parseCatalogue([restaurant()], [missing]));
    expect(missingIssues.some((issue) => issue.path === "dishes[0].allergens")).toBe(true);

    const unknownIssues = validationIssues(() =>
      parseCatalogue([restaurant()], [dish({ allergens: ["sesame"] })]),
    );
    expect(unknownIssues.some((issue) => issue.path.startsWith("dishes[0].allergens"))).toBe(true);

    const notArrayIssues = validationIssues(() =>
      parseCatalogue([restaurant()], [dish({ allergens: "peanut" })]),
    );
    expect(notArrayIssues.some((issue) => issue.path === "dishes[0].allergens")).toBe(true);
  });

  it("rejects malformed safety metadata and invalid spice values", () => {
    for (const bad of ["vegan", "meat", "", null]) {
      const issues = validationIssues(() =>
        parseCatalogue([restaurant()], [dish({ veg_type: bad })]),
      );
      expect(issues.some((issue) => issue.path === "dishes[0].veg_type")).toBe(true);
    }
    for (const bad of [-1, 6, 1.5, "2", null]) {
      const issues = validationIssues(() =>
        parseCatalogue([restaurant()], [dish({ spice_level: bad })]),
      );
      expect(issues.some((issue) => issue.path === "dishes[0].spice_level")).toBe(true);
    }
    const issues = validationIssues(() =>
      parseCatalogue([restaurant()], [dish({ jain_friendly: "false" as unknown as boolean })]),
    );
    expect(issues.some((issue) => issue.path === "dishes[0].jain_friendly")).toBe(true);
  });

  it("rejects invalid coordinates, ratings, hours, booleans and non-integer prices", () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ lat: 91 }, "restaurants[0].lat"],
      [{ lat: -91 }, "restaurants[0].lat"],
      [{ lng: 181 }, "restaurants[0].lng"],
      [{ lat: "18.5" as unknown as number }, "restaurants[0].lat"],
      [{ rating: 6 }, "restaurants[0].rating"],
      [{ price_band: 5 }, "restaurants[0].price_band"],
      [{ open_hours: "10:00" }, "restaurants[0].open_hours"],
      [{ open_hours: "24:00-23:00" }, "restaurants[0].open_hours"],
      [{ open_hours: "18:00-18:00" }, "restaurants[0].open_hours"],
      [{ is_open: "yes" as unknown as boolean }, "restaurants[0].is_open"],
      [{ name: "   " }, "restaurants[0].name"],
      [{ extra: true }, "restaurants[0].extra"],
    ];
    for (const [override, path] of cases) {
      const issues = validationIssues(() =>
        parseCatalogue([restaurant(override)], [dish()]),
      );
      expect(issues.some((issue) => issue.path === path)).toBe(true);
    }
    for (const [override, path] of [
      [{ price: 0 }, "dishes[0].price"],
      [{ price: 10.5 }, "dishes[0].price"],
      [{ prep_minutes: -1 }, "dishes[0].prep_minutes"],
      [{ restaurant_id: "" }, "dishes[0].restaurant_id"],
      [{ unknown: 1 }, "dishes[0].unknown"],
    ] as [Record<string, unknown>, string][]) {
      const issues = validationIssues(() =>
        parseCatalogue([restaurant()], [dish(override)]),
      );
      expect(issues.some((issue) => issue.path === path)).toBe(true);
    }
  });

  it("rejects non-array top-level inputs instead of skipping records", () => {
    const issues = validationIssues(() => parseCatalogue({}, []));
    expect(issues).toContainEqual({ path: "restaurants", message: "Expected a JSON array." });
  });
});

describe("verifyV1Release", () => {
  it("fails with clear release checks for synthetic data", () => {
    const catalogue = parseCatalogue([restaurant()], [dish()]);
    const issues = validationIssues(() => verifyV1Release(catalogue));
    expect(issues.some((issue) => issue.path === "restaurants" && issue.message.includes("120"))).toBe(true);
    expect(issues.some((issue) => issue.path === "dishes" && issue.message.includes("3000"))).toBe(true);
    expect(issues.some((issue) => issue.message.includes("430"))).toBe(true);
  });

  it("reports non-v1 id formats with field paths", () => {
    const catalogue: Catalogue = parseCatalogue(
      [restaurant({ id: "X1" })],
      [dish({ id: "Y1", restaurant_id: "X1" })],
    );
    const issues = validationIssues(() => verifyV1Release(catalogue));
    expect(issues.some((issue) => issue.path === "restaurants[0].id")).toBe(true);
    expect(issues.some((issue) => issue.path === "dishes[0].id")).toBe(true);
  });
});
