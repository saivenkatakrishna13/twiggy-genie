import { Client } from "pg";
import { CATALOGUE_DIR, loadCatalogue } from "../src/lib/catalogue/loader";
import { CatalogueImportError, importCatalogue } from "../src/lib/catalogue/import";
import { CatalogueValidationError, verifyV1Release } from "../src/lib/catalogue/schema";
import { verifyDatabaseCatalogue } from "../src/lib/catalogue/verify";

// Commands:
//   npm run catalogue:validate             validate dataset files only
//   npm run catalogue:import -- --dry-run  validate + summarize, no database access
//   npm run catalogue:import               controlled transactional import
//   npm run catalogue:verify:hosted        read-only comparison with hosted DB
//
// The whole dataset is validated before any database write. The import runs in
// one transaction, rejects unexpected existing catalogue ids, and reads every
// row back before commit. Any mismatch rolls back.

async function main(): Promise<void> {
  const dryRun = process.argv.slice(2).includes("--dry-run");
  const connectionString = process.env.SUPABASE_DB_URL;
  if (!dryRun && (!connectionString || connectionString.trim().length === 0)) {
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

  let summary;
  try {
    summary = verifyV1Release(catalogue);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Catalogue release check failed.");
    process.exitCode = 1;
    return;
  }

  if (dryRun) {
    console.log("Catalogue dry-run passed. No database connection was opened and nothing was written.");
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          validated: {
            restaurants: catalogue.restaurants.length,
            dishes: catalogue.dishes.length,
          },
          summary,
          expected: {
            restaurants: summary.restaurants,
            dishes: summary.dishes,
            cities: summary.cities,
            openRestaurants: summary.openRestaurants,
            closedRestaurants: summary.closedRestaurants,
            spiceZeroDishes: summary.spiceZeroDishes,
            emptyAllergenDishes: summary.emptyAllergenDishes,
            dishesPerRestaurantMin: summary.dishesPerRestaurantMin,
            dishesPerRestaurantMax: summary.dishesPerRestaurantMax,
          },
        },
        null,
        2,
      ),
    );
    return;
  }

  let connection: Client | undefined;
  let failure = "Could not connect to the catalogue database.";
  try {
    const client = new Client({ connectionString });
    connection = client;
    await client.connect();
    failure = "Catalogue import did not complete successfully. Check database state before retrying.";
    const imported = await importCatalogue(
      {
        async query<T = Record<string, unknown>>(text: string, params?: readonly unknown[]) {
          const result = await client.query(text, params ? [...params] : undefined);
          return { rows: result.rows as T[], rowCount: result.rowCount };
        },
      },
      catalogue,
    );
    failure = "Catalogue import could not be verified after commit.";
    const verification = await verifyDatabaseCatalogue(
      {
        async query<T = Record<string, unknown>>(text: string, params?: readonly unknown[]) {
          const result = await client.query(text, params ? [...params] : undefined);
          return { rows: result.rows as T[] };
        },
      },
      catalogue,
    );
    if (!verification.ok) {
      console.error(
        `Catalogue import committed but post-commit verification reported ${verification.issueCount} issue(s).`,
      );
      console.log(JSON.stringify({ ok: false, issues: verification.issues }, null, 2));
      process.exitCode = 1;
      return;
    }
    console.log("Catalogue import committed and verified.");
    console.log(
      JSON.stringify(
        {
          imported,
          verification: {
            ok: verification.ok,
            issueCount: verification.issueCount,
            expected: verification.expected,
            actual: verification.actual,
          },
        },
        null,
        2,
      ),
    );
  } catch (error) {
    // Driver messages can contain connection details. Only print safe details.
    if (error instanceof CatalogueImportError) {
      console.error(`${failure} ${error.code}: ${error.message}`);
      for (const issue of error.issues.slice(0, 10)) {
        console.error(`- ${issue}`);
      }
      process.exitCode = 1;
      return;
    }
    const code = (error as { code?: unknown } | null)?.code;
    const state = typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? code : null;
    console.error(state ? `${failure} (SQLSTATE ${state})` : failure);
    process.exitCode = 1;
  } finally {
    await connection?.end().catch(() => {});
  }
}

void main();
