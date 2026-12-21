import { CATALOGUE_DIR, loadCatalogue } from "../src/lib/catalogue/loader";
import { CatalogueValidationError } from "../src/lib/catalogue/schema";

async function main(): Promise<void> {
  try {
    const { summary } = await loadCatalogue({ dir: CATALOGUE_DIR, verifyRelease: true });
    console.log("Catalogue validation passed.");
    console.log(JSON.stringify(summary, null, 2));
  } catch (error) {
    if (error instanceof CatalogueValidationError) {
      console.error(error.message);
      for (const issue of error.issues.slice(0, 25)) {
        console.error(`- ${issue.path}: ${issue.message}`);
      }
      if (error.issues.length > 25) {
        console.error(`... and ${error.issues.length - 25} more issue(s).`);
      }
    } else {
      console.error(error instanceof Error ? error.message : "Catalogue validation failed.");
    }
    process.exitCode = 1;
  }
}

void main();
