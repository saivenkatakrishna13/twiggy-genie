import { z } from "zod";
import { parseOpenHours } from "./opening";

// Official catalogue schemas. Text is preserved exactly. IDs are kept as text
// so leading zeroes are never lost.

export const ALLERGEN_LABELS = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
] as const;

export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;

export const allergenLabelSchema = z.enum(ALLERGEN_LABELS);
export const vegTypeSchema = z.enum(VEG_TYPES);

export type AllergenLabel = z.infer<typeof allergenLabelSchema>;
export type VegType = z.infer<typeof vegTypeSchema>;

const MIN_PRICE_INR = 1;
const MAX_PRICE_INR = 100_000;

export const openHoursSchema = z
  .string()
  .trim()
  .refine((value) => parseOpenHours(value) !== null, {
    message: "Use HH:MM-HH:MM with valid times and different start and end.",
  });

export const restaurantSourceSchema = z.strictObject({
  id: z.string().trim().min(1, "Restaurant id is required.").max(32),
  name: z.string().trim().min(1, "Restaurant name is required.").max(200),
  city: z.string().trim().min(1, "City is required.").max(100),
  cuisine: z.string().trim().min(1, "Cuisine is required.").max(100),
  description: z.string().max(2000),
  lat: z.number().finite().min(-90, "Latitude must be at least -90.").max(90, "Latitude must be at most 90."),
  lng: z.number().finite().min(-180, "Longitude must be at least -180.").max(180, "Longitude must be at most 180."),
  rating: z.number().finite().min(0, "Rating must be at least 0.").max(5, "Rating must be at most 5."),
  open_hours: openHoursSchema,
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

export const dishSourceSchema = z.strictObject({
  id: z.string().trim().min(1, "Dish id is required.").max(32),
  restaurant_id: z.string().trim().min(1, "Restaurant id is required.").max(32),
  name: z.string().trim().min(1, "Dish name is required.").max(200),
  veg_type: vegTypeSchema,
  jain_friendly: z.boolean(),
  spice_level: z
    .number()
    .int("Spice level must be a whole number.")
    .min(0, "Spice level must be at least 0.")
    .max(5, "Spice level must be at most 5."),
  // An empty array is a known empty list. A missing field is rejected.
  allergens: z.array(allergenLabelSchema).max(ALLERGEN_LABELS.length),
  price: z.number().int("Price must be whole INR.").min(MIN_PRICE_INR).max(MAX_PRICE_INR),
  prep_minutes: z.number().int("Prep time must be whole minutes.").min(0).max(300),
  rating: z.number().finite().min(0, "Rating must be at least 0.").max(5, "Rating must be at most 5."),
});

export type RestaurantSource = z.infer<typeof restaurantSourceSchema>;
export type DishSource = z.infer<typeof dishSourceSchema>;

export type CatalogueIssue = {
  path: string;
  message: string;
};

export class CatalogueValidationError extends Error {
  readonly issues: CatalogueIssue[];

  constructor(message: string, issues: CatalogueIssue[] = []) {
    super(message);
    this.name = "CatalogueValidationError";
    this.issues = issues;
  }
}

function zodIssues(prefix: string, issues: z.core.$ZodIssue[]): CatalogueIssue[] {
  const output: CatalogueIssue[] = [];
  for (const issue of issues) {
    if (issue.code === "unrecognized_keys") {
      const keys = (issue as { keys?: unknown }).keys;
      if (Array.isArray(keys)) {
        for (const key of keys) {
          output.push({ path: `${prefix}.${String(key)}`, message: "Unexpected field." });
        }
        continue;
      }
    }
    const path = issue.path.length > 0 ? issue.path.map(String).join(".") : "(item)";
    output.push({ path: `${prefix}.${path}`, message: issue.message });
  }
  return output;
}

export type Catalogue = {
  restaurants: RestaurantSource[];
  dishes: DishSource[];
};

function parseList<Schema extends z.ZodType>(
  input: unknown,
  name: string,
  schema: Schema,
  issues: CatalogueIssue[],
): z.output<Schema>[] {
  if (!Array.isArray(input)) {
    issues.push({ path: name, message: "Expected a JSON array." });
    return [];
  }
  const output: z.output<Schema>[] = [];
  for (let index = 0; index < input.length; index += 1) {
    const parsed = schema.safeParse(input[index]);
    if (!parsed.success) {
      issues.push(...zodIssues(`${name}[${index}]`, parsed.error.issues));
      continue;
    }
    output.push(parsed.data);
  }
  return output;
}

function checkDuplicates(
  items: readonly { id: string }[],
  name: string,
  label: string,
  issues: CatalogueIssue[],
): void {
  const seen = new Map<string, number>();
  for (let index = 0; index < items.length; index += 1) {
    const id = items[index].id;
    const first = seen.get(id);
    if (first !== undefined) {
      issues.push({
        path: `${name}[${index}].id`,
        message: `Duplicate ${label} id "${id}" (first seen at ${name}[${first}]).`,
      });
    } else {
      seen.set(id, index);
    }
  }
}

// Validate complete input before any write. Never silently skip records.
export function parseCatalogue(restaurantsInput: unknown, dishesInput: unknown): Catalogue {
  const issues: CatalogueIssue[] = [];
  const restaurants = parseList(restaurantsInput, "restaurants", restaurantSourceSchema, issues);
  const dishes = parseList(dishesInput, "dishes", dishSourceSchema, issues);

  if (Array.isArray(restaurantsInput)) {
    checkDuplicates(restaurants, "restaurants", "restaurant", issues);
  }
  if (Array.isArray(dishesInput)) {
    checkDuplicates(dishes, "dishes", "dish", issues);
  }

  const restaurantIds = new Set(restaurants.map((restaurant) => restaurant.id));
  for (let index = 0; index < dishes.length; index += 1) {
    const dish = dishes[index];
    if (!restaurantIds.has(dish.restaurant_id)) {
      issues.push({
        path: `dishes[${index}].restaurant_id`,
        message: `Unknown restaurant id "${dish.restaurant_id}".`,
      });
    }
  }

  if (issues.length > 0) {
    throw new CatalogueValidationError(
      `Catalogue validation failed with ${issues.length} issue(s).`,
      issues,
    );
  }
  return { restaurants, dishes };
}

export type CatalogueSummary = {
  restaurants: number;
  dishes: number;
  cities: Record<string, number>;
  openRestaurants: number;
  closedRestaurants: number;
  spiceZeroDishes: number;
  dishesPerRestaurantMin: number;
  dishesPerRestaurantMax: number;
  emptyAllergenDishes: number;
};

const V1_RESTAURANT_COUNT = 120;
const V1_DISH_COUNT = 3000;
const V1_CITY_COUNT = 6;
const V1_RESTAURANTS_PER_CITY = 20;
const V1_DISHES_PER_RESTAURANT = 25;
const V1_OPEN_COUNT = 111;
const V1_CLOSED_COUNT = 9;
const V1_SPICE_ZERO_COUNT = 430;

// Release-specific checks for twiggy_genie_v1, kept separate from the general
// parser so synthetic fixtures can test the parser without v1 counts.
export function verifyV1Release(catalogue: Catalogue): CatalogueSummary {
  const issues: CatalogueIssue[] = [];
  const { restaurants, dishes } = catalogue;

  if (restaurants.length !== V1_RESTAURANT_COUNT) {
    issues.push({ path: "restaurants", message: `Expected ${V1_RESTAURANT_COUNT} restaurants, found ${restaurants.length}.` });
  }
  if (dishes.length !== V1_DISH_COUNT) {
    issues.push({ path: "dishes", message: `Expected ${V1_DISH_COUNT} dishes, found ${dishes.length}.` });
  }

  const cityCounts = new Map<string, number>();
  const openCounts = { open: 0, closed: 0 };
  const restaurantById = new Map<string, RestaurantSource>();
  for (let index = 0; index < restaurants.length; index += 1) {
    const restaurant = restaurants[index];
    if (!/^R\d{3}$/.test(restaurant.id)) {
      issues.push({ path: `restaurants[${index}].id`, message: `Expected id like R001, found "${restaurant.id}".` });
    }
    if (restaurantById.has(restaurant.id)) {
      issues.push({ path: `restaurants[${index}].id`, message: `Duplicate restaurant id "${restaurant.id}".` });
    }
    restaurantById.set(restaurant.id, restaurant);
    cityCounts.set(restaurant.city, (cityCounts.get(restaurant.city) ?? 0) + 1);
    if (restaurant.is_open) {
      openCounts.open += 1;
    } else {
      openCounts.closed += 1;
    }
  }

  if (cityCounts.size !== V1_CITY_COUNT) {
    issues.push({ path: "restaurants", message: `Expected ${V1_CITY_COUNT} cities, found ${cityCounts.size}.` });
  }
  for (const [city, count] of cityCounts) {
    if (count !== V1_RESTAURANTS_PER_CITY) {
      issues.push({ path: "restaurants", message: `Expected ${V1_RESTAURANTS_PER_CITY} restaurants in ${city}, found ${count}.` });
    }
  }
  if (openCounts.open !== V1_OPEN_COUNT) {
    issues.push({ path: "restaurants", message: `Expected ${V1_OPEN_COUNT} open restaurants, found ${openCounts.open}.` });
  }
  if (openCounts.closed !== V1_CLOSED_COUNT) {
    issues.push({ path: "restaurants", message: `Expected ${V1_CLOSED_COUNT} closed restaurants, found ${openCounts.closed}.` });
  }

  const dishCounts = new Map<string, number>();
  const dishIds = new Set<string>();
  let spiceZero = 0;
  let emptyAllergens = 0;
  for (let index = 0; index < dishes.length; index += 1) {
    const dish = dishes[index];
    if (!/^D\d{4}$/.test(dish.id)) {
      issues.push({ path: `dishes[${index}].id`, message: `Expected id like D0001, found "${dish.id}".` });
    }
    if (dishIds.has(dish.id)) {
      issues.push({ path: `dishes[${index}].id`, message: `Duplicate dish id "${dish.id}".` });
    }
    dishIds.add(dish.id);
    if (!restaurantById.has(dish.restaurant_id)) {
      issues.push({ path: `dishes[${index}].restaurant_id`, message: `Unknown restaurant id "${dish.restaurant_id}".` });
    }
    dishCounts.set(dish.restaurant_id, (dishCounts.get(dish.restaurant_id) ?? 0) + 1);
    if (dish.spice_level === 0) {
      spiceZero += 1;
    }
    if (dish.allergens.length === 0) {
      emptyAllergens += 1;
    }
  }

  if (spiceZero !== V1_SPICE_ZERO_COUNT) {
    issues.push({ path: "dishes", message: `Expected ${V1_SPICE_ZERO_COUNT} dishes with spice_level 0, found ${spiceZero}.` });
  }
  let minDishes = Number.POSITIVE_INFINITY;
  let maxDishes = 0;
  for (const restaurant of restaurants) {
    const count = dishCounts.get(restaurant.id) ?? 0;
    minDishes = Math.min(minDishes, count);
    maxDishes = Math.max(maxDishes, count);
    if (count !== V1_DISHES_PER_RESTAURANT) {
      issues.push({
        path: `restaurants[${restaurant.id}]`,
        message: `Expected ${V1_DISHES_PER_RESTAURANT} dishes, found ${count}.`,
      });
    }
  }

  const firstRestaurant = restaurantById.get("R001");
  if (!firstRestaurant) {
    issues.push({ path: "restaurants", message: "Restaurant R001 is missing." });
  }
  const firstDish = dishes.find((dish) => dish.id === "D0001");
  if (!firstDish) {
    issues.push({ path: "dishes", message: "Dish D0001 is missing." });
  } else if (firstDish.restaurant_id !== "R001") {
    issues.push({
      path: "dishes[D0001].restaurant_id",
      message: `D0001 must belong to R001, found "${firstDish.restaurant_id}".`,
    });
  }
  if (firstRestaurant && firstRestaurant.is_open !== true) {
    issues.push({ path: "restaurants[R001].is_open", message: "R001 must be open in v1." });
  }

  if (issues.length > 0) {
    throw new CatalogueValidationError(
      `Official v1 release check failed with ${issues.length} issue(s).`,
      issues,
    );
  }

  const cities: Record<string, number> = {};
  for (const [city, count] of [...cityCounts.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    cities[city] = count;
  }
  return {
    restaurants: restaurants.length,
    dishes: dishes.length,
    cities,
    openRestaurants: openCounts.open,
    closedRestaurants: openCounts.closed,
    spiceZeroDishes: spiceZero,
    dishesPerRestaurantMin: minDishes === Number.POSITIVE_INFINITY ? 0 : minDishes,
    dishesPerRestaurantMax: maxDishes,
    emptyAllergenDishes: emptyAllergens,
  };
}
