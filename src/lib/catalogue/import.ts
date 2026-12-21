import { normalizeCity } from "./normalize";
import type { Catalogue, DishSource, RestaurantSource } from "./schema";

// Transactional, idempotent import for the validated official catalogue.
// Every value is passed as a query parameter; SQL text is built only from
// fixed column lists. Works with a pg Client and with PGlite.

export type ImportQueryResult = {
  rows: unknown[];
  rowCount?: number | null;
};

export type ImportQueryClient = {
  query<T = Record<string, unknown>>(
    text: string,
    params?: readonly unknown[],
  ): Promise<{ rows: T[]; rowCount?: number | null }>;
};

export type ImportSummary = {
  restaurants: number;
  dishes: number;
};

const RESTAURANT_COLUMNS = [
  "id",
  "name",
  "city",
  "city_normalized",
  "cuisine",
  "description",
  "lat",
  "lng",
  "rating",
  "open_hours",
  "is_open",
  "price_band",
] as const;

const DISH_COLUMNS = [
  "id",
  "restaurant_id",
  "name",
  "veg_type",
  "jain_friendly",
  "spice_level",
  "allergens",
  "price_inr",
  "prep_minutes",
  "rating",
] as const;

const BATCH_SIZE = 100;

type Row = readonly unknown[];

function insertStatement(
  table: string,
  columns: readonly string[],
  rows: readonly Row[],
): { text: string; params: unknown[] } {
  const params: unknown[] = [];
  const tuples = rows.map((row) => {
    const placeholders = row.map((value) => {
      params.push(value);
      return `$${params.length}`;
    });
    return `(${placeholders.join(", ")})`;
  });
  const columnList = columns.join(", ");
  const updateList = columns
    .filter((column) => column !== "id")
    .map((column) => `${column} = excluded.${column}`)
    .join(", ");
  const text = `insert into public.${table} (${columnList}) values ${tuples.join(", ")} on conflict (id) do update set ${updateList}, updated_at = now()`;
  return { text, params };
}

function restaurantRow(restaurant: RestaurantSource): Row {
  return [
    restaurant.id,
    restaurant.name,
    restaurant.city,
    normalizeCity(restaurant.city),
    restaurant.cuisine,
    restaurant.description,
    restaurant.lat,
    restaurant.lng,
    restaurant.rating,
    restaurant.open_hours,
    restaurant.is_open,
    restaurant.price_band,
  ];
}

function dishRow(dish: DishSource): Row {
  return [
    dish.id,
    dish.restaurant_id,
    dish.name,
    dish.veg_type,
    dish.jain_friendly,
    dish.spice_level,
    dish.allergens,
    dish.price,
    dish.prep_minutes,
    dish.rating,
  ];
}

async function insertBatched(
  client: ImportQueryClient,
  table: string,
  columns: readonly string[],
  rows: readonly Row[],
): Promise<number> {
  let count = 0;
  for (let start = 0; start < rows.length; start += BATCH_SIZE) {
    const batch = rows.slice(start, start + BATCH_SIZE);
    const statement = insertStatement(table, columns, batch);
    await client.query(statement.text, statement.params);
    count += batch.length;
  }
  return count;
}

// The whole import runs in one transaction. Any failure rolls back so no
// partial catalogue is left behind.
export async function importCatalogue(
  client: ImportQueryClient,
  catalogue: Catalogue,
): Promise<ImportSummary> {
  await client.query("begin");
  try {
    const restaurants = await insertBatched(
      client,
      "restaurants",
      RESTAURANT_COLUMNS,
      catalogue.restaurants.map(restaurantRow),
    );
    const dishes = await insertBatched(
      client,
      "dishes",
      DISH_COLUMNS,
      catalogue.dishes.map(dishRow),
    );
    await client.query("commit");
    return { restaurants, dishes };
  } catch (error) {
    try {
      await client.query("rollback");
    } catch {
      // Keep the original import error.
    }
    throw error;
  }
}
