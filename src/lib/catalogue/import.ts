import { normalizeCity } from "./normalize";
import type { Catalogue, DishSource, RestaurantSource } from "./schema";
import { verifyDatabaseCatalogue } from "./verify";

// Transactional, idempotent import for the validated official catalogue.
// Every value is passed as a query parameter; SQL text is built only from
// fixed column lists. Works with a pg Client and with PGlite.
//
// Safety rules:
// - no row is ever deleted or fabricated;
// - after the upserts, every row is read back inside the same transaction and
//   compared with the dataset. Missing rows, unexpected existing rows
//   (including stale catalogue ids), or changed values abort the transaction
//   so the database is left exactly as it was.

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

export class CatalogueImportError extends Error {
  readonly code: string;
  readonly issues: string[];

  constructor(code: string, message: string, issues: string[] = []) {
    super(message);
    this.name = "CatalogueImportError";
    this.code = code;
    this.issues = issues;
  }
}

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

async function preflightCatalogue(
  client: ImportQueryClient,
  catalogue: Catalogue,
): Promise<void> {
  const restaurantResult = await client.query<{ id: string }>(
    "select id from public.restaurants order by id",
  );
  const dishResult = await client.query<{ id: string }>(
    "select id from public.dishes order by id",
  );
  const knownRestaurants = new Set(catalogue.restaurants.map((row) => row.id));
  const knownDishes = new Set(catalogue.dishes.map((row) => row.id));
  const staleRestaurants = restaurantResult.rows
    .map((row) => row.id)
    .filter((id) => !knownRestaurants.has(id));
  const staleDishes = dishResult.rows
    .map((row) => row.id)
    .filter((id) => !knownDishes.has(id));
  if (staleRestaurants.length > 0 || staleDishes.length > 0) {
    const details = [
      ...(staleRestaurants.length > 0
        ? [`restaurants: ${staleRestaurants.slice(0, 10).join(", ")}`]
        : []),
      ...(staleDishes.length > 0 ? [`dishes: ${staleDishes.slice(0, 10).join(", ")}`] : []),
    ];
    throw new CatalogueImportError(
      "CATALOGUE_UNEXPECTED_ROWS",
      `The database contains catalogue ids that are not in the dataset (${details.join("; ")}). Nothing was changed. Remove or reconcile those rows manually before importing.`,
      [...staleRestaurants.map((id) => `restaurant ${id}: unexpected row`),
        ...staleDishes.map((id) => `dish ${id}: unexpected row`)],
    );
  }
}

// The whole import runs in one transaction. Any failure, including a failed
// read-back verification, rolls back so no partial or inconsistent catalogue
// is left behind.
export async function importCatalogue(
  client: ImportQueryClient,
  catalogue: Catalogue,
): Promise<ImportSummary> {
  await client.query("begin");
  try {
    await preflightCatalogue(client, catalogue);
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
    const verification = await verifyDatabaseCatalogue(client, catalogue);
    if (!verification.ok) {
      throw new CatalogueImportError(
        "CATALOGUE_IMPORT_VERIFICATION_FAILED",
        `Catalogue import verification failed with ${verification.issueCount} issue(s); rolled back.`,
        verification.issues,
      );
    }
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
