import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  CatalogueValidationError,
  parseCatalogue,
  verifyV1Release,
  type Catalogue,
  type CatalogueSummary,
} from "./schema";

export const CATALOGUE_DIR = "data/twiggy_genie_v1";
export const RESTAURANTS_FILE = "restaurants.json";
export const DISHES_FILE = "dishes.json";

export type CatalogueLoadOptions = {
  dir?: string;
  verifyRelease?: boolean;
};

export class CatalogueFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CatalogueFileError";
  }
}

async function readJsonFile(dir: string, filename: string): Promise<unknown> {
  const filePath = path.isAbsolute(dir) ? path.join(dir, filename) : path.resolve(process.cwd(), dir, filename);
  let text: string;
  try {
    text = await readFile(filePath, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      throw new CatalogueFileError(
        `Missing catalogue file: ${filePath}. Place the official twiggy_genie_v1 files in ${CATALOGUE_DIR}/.`,
      );
    }
    throw new CatalogueFileError(`Could not read catalogue file: ${filePath}.`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new CatalogueFileError(`Catalogue file is not valid JSON: ${filePath}.`);
  }
}

export async function loadCatalogue(
  options: CatalogueLoadOptions = {},
): Promise<{ catalogue: Catalogue; summary: CatalogueSummary | null }> {
  const dir = options.dir ?? CATALOGUE_DIR;
  const [restaurantsRaw, dishesRaw] = await Promise.all([
    readJsonFile(dir, RESTAURANTS_FILE),
    readJsonFile(dir, DISHES_FILE),
  ]);
  const catalogue = parseCatalogue(restaurantsRaw, dishesRaw);
  const summary = options.verifyRelease === false ? null : verifyV1Release(catalogue);
  return { catalogue, summary };
}

export { CatalogueValidationError };
