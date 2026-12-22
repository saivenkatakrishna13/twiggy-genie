import { Client } from "pg";
import { CATALOGUE_DIR, loadCatalogue } from "../src/lib/catalogue/loader";
import { CatalogueValidationError } from "../src/lib/catalogue/schema";
import { verifyDatabaseCatalogue, type CatalogueVerification } from "../src/lib/catalogue/verify";

// Read-only hosted catalogue verification. Connects with SUPABASE_DB_URL and
// only runs SELECT statements. Never writes to the database.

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
  try {
    const client = new Client({ connectionString });
    connection = client;
    await client.connect();
    const verification: CatalogueVerification = await verifyDatabaseCatalogue(
      {
        async query<T = Record<string, unknown>>(text: string, params?: readonly unknown[]) {
          const result = await client.query(text, params ? [...params] : undefined);
          return { rows: result.rows as T[] };
        },
      },
      catalogue,
    );
    console.log(verification.ok ? "Hosted catalogue verification passed." : "Hosted catalogue verification failed.");
    console.log(
      JSON.stringify(
        {
          ok: verification.ok,
          issueCount: verification.issueCount,
          expected: verification.expected,
          actual: verification.actual,
          issues: verification.issues,
        },
        null,
        2,
      ),
    );
    if (!verification.ok) {
      process.exitCode = 1;
    }
  } catch (error) {
    // Driver messages can contain connection details. Only print a PostgreSQL SQLSTATE.
    const code = (error as { code?: unknown } | null)?.code;
    const state = typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? code : null;
    console.error(
      state
        ? `Read-only catalogue verification could not complete (SQLSTATE ${state}).`
        : "Read-only catalogue verification could not complete. Check database connectivity and schema.",
    );
    process.exitCode = 1;
  } finally {
    await connection?.end().catch(() => {});
  }
}

void main();
