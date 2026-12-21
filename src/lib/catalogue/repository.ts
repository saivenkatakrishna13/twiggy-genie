import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { allergenLabelSchema, vegTypeSchema, type DishSource } from "./schema";

// Catalogue reads through the caller's scoped Supabase client with the
// publishable key only. Columns exclude raw restaurant descriptions.
// Queries are bounded and split so PostgREST row limits cannot truncate a city.

const RESTAURANT_COLUMNS =
  "id, name, city, cuisine, lat, lng, rating, open_hours, is_open, price_band";
const DISH_COLUMNS =
  "id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price_inr, prep_minutes, rating";

const CITY_RESTAURANT_LIMIT = 200;
const RESTAURANT_ID_CHUNK = 10;
const CHUNK_DISH_LIMIT = 300;
const MENU_DISH_LIMIT = 100;

const restaurantRowSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string().min(1),
  is_open: z.boolean(),
  price_band: z.number().int(),
});

const dishRowSchema = z.object({
  id: z.string().min(1),
  restaurant_id: z.string().min(1),
  name: z.string().min(1),
  veg_type: vegTypeSchema,
  jain_friendly: z.boolean(),
  spice_level: z.number().int(),
  allergens: z.array(allergenLabelSchema),
  price_inr: z.number().int(),
  prep_minutes: z.number().int(),
  rating: z.number(),
});

export type RestaurantRecord = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
};

export type DishRecord = DishSource;

export type RepositoryResult<T> =
  | { ok: true; data: T }
  | { ok: false; reason: "unavailable" };

function logCatalogueError(operation: string, code: string | undefined): void {
  console.error(`Catalogue ${operation} failed`, { code: code ?? "unknown" });
}

function toRestaurant(row: z.infer<typeof restaurantRowSchema>): RestaurantRecord {
  return {
    id: row.id,
    name: row.name,
    city: row.city,
    cuisine: row.cuisine,
    lat: row.lat,
    lng: row.lng,
    rating: row.rating,
    openHours: row.open_hours,
    isOpen: row.is_open,
    priceBand: row.price_band,
  };
}

function toDish(row: z.infer<typeof dishRowSchema>): DishRecord {
  return {
    id: row.id,
    restaurant_id: row.restaurant_id,
    name: row.name,
    veg_type: row.veg_type,
    jain_friendly: row.jain_friendly,
    spice_level: row.spice_level,
    allergens: row.allergens,
    price: row.price_inr,
    prep_minutes: row.prep_minutes,
    rating: row.rating,
  };
}

function parseRows<T, R>(
  rows: unknown,
  schema: z.ZodType<T>,
  map: (row: T) => R,
  operation: string,
): RepositoryResult<R[]> {
  if (!Array.isArray(rows)) {
    logCatalogueError(operation, "unexpected_shape");
    return { ok: false, reason: "unavailable" };
  }
  const mapped: R[] = [];
  for (const row of rows) {
    const parsed = schema.safeParse(row);
    if (!parsed.success) {
      logCatalogueError(operation, "unexpected_row");
      return { ok: false, reason: "unavailable" };
    }
    mapped.push(map(parsed.data));
  }
  return { ok: true, data: mapped };
}

export async function listCityRestaurants(
  supabase: SupabaseClient,
  cityNormalized: string,
): Promise<RepositoryResult<RestaurantRecord[]>> {
  try {
    const { data, error } = await supabase
      .from("restaurants")
      .select(RESTAURANT_COLUMNS)
      .eq("city_normalized", cityNormalized)
      .order("id", { ascending: true })
      .limit(CITY_RESTAURANT_LIMIT);
    if (error) {
      logCatalogueError("restaurant_list", error.code);
      return { ok: false, reason: "unavailable" };
    }
    return parseRows(data, restaurantRowSchema, toRestaurant, "restaurant_list");
  } catch {
    logCatalogueError("restaurant_list", "exception");
    return { ok: false, reason: "unavailable" };
  }
}

export async function getRestaurantById(
  supabase: SupabaseClient,
  restaurantId: string,
): Promise<RepositoryResult<RestaurantRecord | null>> {
  try {
    const { data, error } = await supabase
      .from("restaurants")
      .select(RESTAURANT_COLUMNS)
      .eq("id", restaurantId)
      .maybeSingle();
    if (error) {
      logCatalogueError("restaurant_get", error.code);
      return { ok: false, reason: "unavailable" };
    }
    if (!data) {
      return { ok: true, data: null };
    }
    const parsed = restaurantRowSchema.safeParse(data);
    if (!parsed.success) {
      logCatalogueError("restaurant_get", "unexpected_row");
      return { ok: false, reason: "unavailable" };
    }
    return { ok: true, data: toRestaurant(parsed.data) };
  } catch {
    logCatalogueError("restaurant_get", "exception");
    return { ok: false, reason: "unavailable" };
  }
}

export async function listDishesForRestaurants(
  supabase: SupabaseClient,
  restaurantIds: readonly string[],
): Promise<RepositoryResult<DishRecord[]>> {
  const all: DishRecord[] = [];
  try {
    for (let start = 0; start < restaurantIds.length; start += RESTAURANT_ID_CHUNK) {
      const chunk = restaurantIds.slice(start, start + RESTAURANT_ID_CHUNK);
      const { data, error } = await supabase
        .from("dishes")
        .select(DISH_COLUMNS)
        .in("restaurant_id", chunk)
        .order("id", { ascending: true })
        .limit(CHUNK_DISH_LIMIT);
      if (error) {
        logCatalogueError("dish_list", error.code);
        return { ok: false, reason: "unavailable" };
      }
      const parsed = parseRows(data, dishRowSchema, toDish, "dish_list");
      if (!parsed.ok) {
        return parsed;
      }
      all.push(...parsed.data);
    }
    return { ok: true, data: all };
  } catch {
    logCatalogueError("dish_list", "exception");
    return { ok: false, reason: "unavailable" };
  }
}

export async function getDishById(
  supabase: SupabaseClient,
  dishId: string,
): Promise<RepositoryResult<DishRecord | null>> {
  try {
    const { data, error } = await supabase
      .from("dishes")
      .select(DISH_COLUMNS)
      .eq("id", dishId)
      .maybeSingle();
    if (error) {
      logCatalogueError("dish_get", error.code);
      return { ok: false, reason: "unavailable" };
    }
    if (!data) {
      return { ok: true, data: null };
    }
    const parsed = dishRowSchema.safeParse(data);
    if (!parsed.success) {
      logCatalogueError("dish_get", "unexpected_row");
      return { ok: false, reason: "unavailable" };
    }
    return { ok: true, data: toDish(parsed.data) };
  } catch {
    logCatalogueError("dish_get", "exception");
    return { ok: false, reason: "unavailable" };
  }
}

const DISH_ID_CHUNK = 100;
const DISH_ID_CHUNK_LIMIT = 300;

export async function listDishesByIds(
  supabase: SupabaseClient,
  dishIds: readonly string[],
): Promise<RepositoryResult<DishRecord[]>> {
  const all: DishRecord[] = [];
  const uniqueIds = [...new Set(dishIds)].sort();
  try {
    for (let start = 0; start < uniqueIds.length; start += DISH_ID_CHUNK) {
      const chunk = uniqueIds.slice(start, start + DISH_ID_CHUNK);
      const { data, error } = await supabase
        .from("dishes")
        .select(DISH_COLUMNS)
        .in("id", chunk)
        .order("id", { ascending: true })
        .limit(DISH_ID_CHUNK_LIMIT);
      if (error) {
        logCatalogueError("dish_ids", error.code);
        return { ok: false, reason: "unavailable" };
      }
      const parsed = parseRows(data, dishRowSchema, toDish, "dish_ids");
      if (!parsed.ok) {
        return parsed;
      }
      all.push(...parsed.data);
    }
    return { ok: true, data: all };
  } catch {
    logCatalogueError("dish_ids", "exception");
    return { ok: false, reason: "unavailable" };
  }
}

export async function listDishesForRestaurant(
  supabase: SupabaseClient,
  restaurantId: string,
): Promise<RepositoryResult<DishRecord[]>> {
  try {
    const { data, error } = await supabase
      .from("dishes")
      .select(DISH_COLUMNS)
      .eq("restaurant_id", restaurantId)
      .order("id", { ascending: true })
      .limit(MENU_DISH_LIMIT);
    if (error) {
      logCatalogueError("dish_menu", error.code);
      return { ok: false, reason: "unavailable" };
    }
    return parseRows(data, dishRowSchema, toDish, "dish_menu");
  } catch {
    logCatalogueError("dish_menu", "exception");
    return { ok: false, reason: "unavailable" };
  }
}
