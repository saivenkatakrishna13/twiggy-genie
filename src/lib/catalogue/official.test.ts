import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CATALOGUE_DIR, DISHES_FILE, RESTAURANTS_FILE, loadCatalogue } from "./loader";

const officialDir = path.resolve(process.cwd(), CATALOGUE_DIR);
const hasOfficialData =
  existsSync(path.join(officialDir, RESTAURANTS_FILE)) &&
  existsSync(path.join(officialDir, DISHES_FILE));

// Regular CI keeps passing when the ignored official folder is absent.
// The full local verification also runs through `npm run catalogue:verify`.
describe.skipIf(!hasOfficialData)("official twiggy_genie_v1 dataset", () => {
  it("validates the full official release and preserves R001, D0001 and spice 0", async () => {
    const { catalogue, summary } = await loadCatalogue({ dir: CATALOGUE_DIR, verifyRelease: true });
    expect(summary).not.toBeNull();
    expect(summary).toMatchObject({
      restaurants: 120,
      dishes: 3000,
      openRestaurants: 111,
      closedRestaurants: 9,
      spiceZeroDishes: 430,
      dishesPerRestaurantMin: 25,
      dishesPerRestaurantMax: 25,
    });
    expect(Object.keys(summary!.cities).sort()).toEqual([
      "Bengaluru",
      "Chennai",
      "Delhi",
      "Hyderabad",
      "Mumbai",
      "Pune",
    ]);
    expect(Object.values(summary!.cities).every((count) => count === 20)).toBe(true);

    const r001 = catalogue.restaurants.find((restaurant) => restaurant.id === "R001");
    expect(r001).toBeTruthy();
    expect(r001?.is_open).toBe(true);
    const d0001 = catalogue.dishes.find((dish) => dish.id === "D0001");
    expect(d0001).toBeTruthy();
    expect(d0001?.restaurant_id).toBe("R001");
    expect(catalogue.dishes.filter((dish) => dish.spice_level === 0)).toHaveLength(430);
    expect(catalogue.dishes.every((dish) => /^D\d{4}$/.test(dish.id))).toBe(true);
    expect(catalogue.restaurants.every((restaurant) => /^R\d{3}$/.test(restaurant.id))).toBe(true);
  });
});
