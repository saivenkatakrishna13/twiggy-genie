import { Client } from "pg";
import { CATALOGUE_DIR, loadCatalogue } from "../src/lib/catalogue/loader";
import { importCatalogue } from "../src/lib/catalogue/import";
import { CatalogueValidationError } from "../src/lib/catalogue/schema";

async function main(): Promise<void> {
  const connectionString = process.env.SUPABASE_DB_URL;
  if (!connectionString || connectionString.trim().length === 0) {
    console.error(
      "SUPABASE_DB_URL is not set. Set it to the server-side PostgreSQL connection string of the target database.",
    );
    process.exitCode = 1;
    return;
  }

  let catalogue;
  try {
    const loaded = await loadCatalogue({ dir: CATALOGUE_DIR, verifyRelease: true });
    catalogue = loaded.catalogue;
  } catch (error) {
    if (error instanceof CatalogueValidationError) {
      console.error(error.message);
      for (const issue of error.issues.slice(0, 25)) {
        console.error(`- ${issue.path}: ${issue.message}`);
      }
    } else {
      console.error(error instanceof Error ? error.message : "Catalogue validation failed.");
    }
    process.exitCode = 1;
    return;
  }

  let connection: Client | undefined;
  let failure = "Could not connect to the catalogue database.";
  try {
    const client = new Client({ connectionString });
    connection = client;
    await client.connect();
    failure = "Catalogue import did not complete successfully. Check database state before retrying.";
    const summary = await importCatalogue(
      {
        async query<T = Record<string, unknown>>(text: string, params?: readonly unknown[]) {
          const result = await client.query(text, params ? [...params] : undefined);
          return { rows: result.rows as T[], rowCount: result.rowCount };
        },
      },
      catalogue,
    );
    failure = "Catalogue import committed, but the database counts could not be verified.";
    const restaurants = await client.query<{ count: number }>(
      "select count(*)::int as count from public.restaurants",
    );
    const dishes = await client.query<{ count: number }>(
      "select count(*)::int as count from public.dishes",
    );
    console.log("Catalogue import committed.");
    console.log(
      JSON.stringify(
        {
          imported: summary,
          database: {
            restaurants: restaurants.rows[0]?.count ?? 0,
            dishes: dishes.rows[0]?.count ?? 0,
          },
        },
        null,
        2,
      ),
    );
  } catch (error) {
    // Driver messages can contain connection details. Only print a PostgreSQL SQLSTATE.
    const code = (error as { code?: unknown } | null)?.code;
    const state = typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? code : null;
    console.error(state ? `${failure} (SQLSTATE ${state})` : failure);
    process.exitCode = 1;
  } finally {
    await connection?.end().catch(() => {});
  }
}

void main();
