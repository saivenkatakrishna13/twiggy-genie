import { normalizeCity } from "./normalize";
import type { Catalogue, DishSource, RestaurantSource } from "./schema";

// Read-only comparison between the validated official dataset and the rows
// actually stored in public.restaurants / public.dishes. Used inside the
// import transaction (rollback on mismatch) and by the hosted verification
// script (never writes).

export type CatalogueQueryClient = {
  query<T = Record<string, unknown>>(
    text: string,
    params?: readonly unknown[],
  ): Promise<{ rows: T[] }>;
};

export type CatalogueCounts = {
  restaurants: number;
  dishes: number;
  cities: Record<string, number>;
  openRestaurants: number;
  closedRestaurants: number;
  spiceZeroDishes: number;
  emptyAllergenDishes: number;
  dishesPerRestaurantMin: number;
  dishesPerRestaurantMax: number;
};

export type CatalogueVerification = {
  ok: boolean;
  issueCount: number;
  issues: string[];
  expected: CatalogueCounts;
  actual: CatalogueCounts;
};

type RestaurantRow = {
  id: string;
  name: string;
  city: string;
  city_normalized: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
};

type DishRow = {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price_inr: number;
  prep_minutes: number;
  rating: number;
};

const MAX_ISSUES = 100;

function summarize(
  restaurants: readonly { id: string; city: string; is_open: boolean }[],
  dishes: readonly {
    restaurant_id: string;
    spice_level: number;
    allergens: readonly string[];
  }[],
): CatalogueCounts {
  const cities: Record<string, number> = {};
  let openRestaurants = 0;
  let closedRestaurants = 0;
  for (const restaurant of restaurants) {
    const key = restaurant.city;
    cities[key] = (cities[key] ?? 0) + 1;
    if (restaurant.is_open) openRestaurants += 1;
    else closedRestaurants += 1;
  }
  const sortedCities: Record<string, number> = {};
  for (const key of Object.keys(cities).sort((a, b) => a.localeCompare(b))) {
    sortedCities[key] = cities[key];
  }

  const dishCounts = new Map<string, number>();
  let spiceZeroDishes = 0;
  let emptyAllergenDishes = 0;
  for (const dish of dishes) {
    dishCounts.set(dish.restaurant_id, (dishCounts.get(dish.restaurant_id) ?? 0) + 1);
    if (dish.spice_level === 0) spiceZeroDishes += 1;
    if (dish.allergens.length === 0) emptyAllergenDishes += 1;
  }
  let min = 0;
  let max = 0;
  if (restaurants.length > 0) {
    min = Number.POSITIVE_INFINITY;
    for (const restaurant of restaurants) {
      const count = dishCounts.get(restaurant.id) ?? 0;
      min = Math.min(min, count);
      max = Math.max(max, count);
    }
  }

  return {
    restaurants: restaurants.length,
    dishes: dishes.length,
    cities: sortedCities,
    openRestaurants,
    closedRestaurants,
    spiceZeroDishes,
    emptyAllergenDishes,
    dishesPerRestaurantMin: min,
    dishesPerRestaurantMax: max,
  };
}

export function summarizeCatalogue(catalogue: Catalogue): CatalogueCounts {
  return summarize(catalogue.restaurants, catalogue.dishes);
}

function normalizeAllergensList(items: readonly string[]): string[] {
  return items.map((item) => item.trim().toLowerCase()).sort();
}

function numbersEqual(left: unknown, right: number): boolean {
  return typeof left === "number" && Number.isFinite(left) && Math.abs(left - right) < 1e-9;
}

function compareRestaurant(
  expected: RestaurantSource,
  actual: RestaurantRow,
  push: (issue: string) => void,
): void {
  const fields: [string, boolean][] = [
    ["name", actual.name === expected.name],
    ["city", actual.city === expected.city],
    ["city_normalized", actual.city_normalized === normalizeCity(expected.city)],
    ["cuisine", actual.cuisine === expected.cuisine],
    ["description", actual.description === expected.description],
    ["lat", numbersEqual(actual.lat, expected.lat)],
    ["lng", numbersEqual(actual.lng, expected.lng)],
    ["rating", numbersEqual(actual.rating, expected.rating)],
    ["open_hours", actual.open_hours === expected.open_hours],
    ["is_open", actual.is_open === expected.is_open],
    ["price_band", actual.price_band === expected.price_band],
  ];
  for (const [field, same] of fields) {
    if (!same) {
      push(`restaurant ${expected.id}.${field}: stored value differs from dataset`);
    }
  }
}

function compareDish(
  expected: DishSource,
  actual: DishRow,
  push: (issue: string) => void,
): void {
  const storedAllergens = Array.isArray(actual.allergens)
    ? normalizeAllergensList(actual.allergens)
    : [];
  const expectedAllergens = normalizeAllergensList(expected.allergens);
  const fields: [string, boolean][] = [
    ["restaurant_id", actual.restaurant_id === expected.restaurant_id],
    ["name", actual.name === expected.name],
    ["veg_type", actual.veg_type === expected.veg_type],
    ["jain_friendly", actual.jain_friendly === expected.jain_friendly],
    ["spice_level", actual.spice_level === expected.spice_level],
    [
      "allergens",
      storedAllergens.length === expectedAllergens.length &&
        storedAllergens.every((item, index) => item === expectedAllergens[index]),
    ],
    ["price_inr", actual.price_inr === expected.price],
    ["prep_minutes", actual.prep_minutes === expected.prep_minutes],
    ["rating", numbersEqual(actual.rating, expected.rating)],
  ];
  for (const [field, same] of fields) {
    if (!same) {
      push(`dish ${expected.id}.${field}: stored value differs from dataset`);
    }
  }
}

export async function verifyDatabaseCatalogue(
  client: CatalogueQueryClient,
  catalogue: Catalogue,
): Promise<CatalogueVerification> {
  const restaurantResult = await client.query<RestaurantRow>(
    `select id, name, city, city_normalized, cuisine, description, lat, lng,
            rating, open_hours, is_open, price_band
       from public.restaurants
      order by id`,
  );
  const dishResult = await client.query<DishRow>(
    `select id, restaurant_id, name, veg_type, jain_friendly, spice_level,
            allergens, price_inr, prep_minutes, rating
       from public.dishes
      order by id`,
  );

  let issueCount = 0;
  const issues: string[] = [];
  const push = (issue: string) => {
    issueCount += 1;
    if (issues.length < MAX_ISSUES) {
      issues.push(issue);
    }
  };

  const expectedRestaurants = new Map(catalogue.restaurants.map((row) => [row.id, row]));
  const actualRestaurants = new Map(restaurantResult.rows.map((row) => [row.id, row]));
  for (const [id, expected] of expectedRestaurants) {
    const actual = actualRestaurants.get(id);
    if (!actual) {
      push(`restaurant ${id}: missing from database`);
      continue;
    }
    compareRestaurant(expected, actual, push);
  }
  for (const id of actualRestaurants.keys()) {
    if (!expectedRestaurants.has(id)) {
      push(`restaurant ${id}: unexpected row not present in the official dataset`);
    }
  }

  const expectedDishes = new Map(catalogue.dishes.map((row) => [row.id, row]));
  const actualDishes = new Map(dishResult.rows.map((row) => [row.id, row]));
  for (const [id, expected] of expectedDishes) {
    const actual = actualDishes.get(id);
    if (!actual) {
      push(`dish ${id}: missing from database`);
      continue;
    }
    compareDish(expected, actual, push);
  }
  for (const id of actualDishes.keys()) {
    if (!expectedDishes.has(id)) {
      push(`dish ${id}: unexpected row not present in the official dataset`);
    }
  }

  return {
    ok: issueCount === 0,
    issueCount,
    issues,
    expected: summarizeCatalogue(catalogue),
    actual: summarize(restaurantResult.rows, dishResult.rows),
  };
}
