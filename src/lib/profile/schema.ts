import { z } from "zod";

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export const MAX_ALLERGENS = 20;
export const MAX_ALLERGEN_LENGTH = 50;
export const MAX_CITY_LENGTH = 100;
export const MAX_ADDRESS_LENGTH = 500;
export const MIN_BUDGET_INR = 1;
export const MAX_BUDGET_INR = 100_000;

export const dietSchema = z.enum(DIETS);

// Matches public.normalize_allergens in the SQL migration:
// trim, lowercase, remove duplicates and sort.
export function normalizeAllergenList(items: readonly string[]): string[] {
  const unique = new Set(items.map((item) => item.trim().toLowerCase()));
  return [...unique].sort();
}

// Everyday words for catalogue labels. Without this, an allergy to "wheat" or
// "prawns" would be stored but would never match a dish.
const CATALOGUE_LABEL_BY_WORD: Record<string, string> = {
  wheat: "gluten",
  maida: "gluten",
  lactose: "dairy",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  shrimps: "shellfish",
  crab: "shellfish",
  lobster: "shellfish",
  almond: "tree_nut",
  almonds: "tree_nut",
  cashew: "tree_nut",
  cashews: "tree_nut",
  hazelnut: "tree_nut",
  hazelnuts: "tree_nut",
  pistachio: "tree_nut",
  pistachios: "tree_nut",
  walnut: "tree_nut",
  walnuts: "tree_nut",
};

function toCatalogueLabels(items: readonly string[]): string[] {
  return normalizeAllergenList(
    items.map((item) => {
      const word = item.trim().toLowerCase();
      return Object.hasOwn(CATALOGUE_LABEL_BY_WORD, word) ? CATALOGUE_LABEL_BY_WORD[word] : word;
    }),
  );
}

export const allergensSchema = z
  .array(
    z
      .string()
      .trim()
      .min(1, "Allergen must not be empty.")
      .max(MAX_ALLERGEN_LENGTH, `Allergen must have at most ${MAX_ALLERGEN_LENGTH} characters.`),
  )
  .max(MAX_ALLERGENS, `Use at most ${MAX_ALLERGENS} allergens.`)
  .transform(toCatalogueLabels);

export const citySchema = z
  .string()
  .trim()
  .min(1, "City must not be empty.")
  .max(MAX_CITY_LENGTH, `City must have at most ${MAX_CITY_LENGTH} characters.`);

export const addressSchema = z
  .string()
  .trim()
  .min(1, "Address must not be empty.")
  .max(MAX_ADDRESS_LENGTH, `Address must have at most ${MAX_ADDRESS_LENGTH} characters.`);

export const budgetSchema = z
  .number()
  .int("Budget must be a whole number of INR.")
  .min(MIN_BUDGET_INR, `Budget must be at least ${MIN_BUDGET_INR} INR.`)
  .max(MAX_BUDGET_INR, `Budget must be at most ${MAX_BUDGET_INR} INR.`);

// Strict object: unknown keys such as id or userId are rejected, so a client
// can never send an owner id. Null clears a field; an omitted field stays.
export const profilePatchSchema = z
  .strictObject({
    city: citySchema.nullable().optional(),
    address: addressSchema.nullable().optional(),
    diet: dietSchema.nullable().optional(),
    allergens: allergensSchema.optional(),
    defaultBudgetInr: budgetSchema.nullable().optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0, {
    message: "Provide at least one profile field.",
  });

export type Diet = z.infer<typeof dietSchema>;
export type ProfilePatch = z.output<typeof profilePatchSchema>;

export const profileRowSchema = z.object({
  id: z.uuid(),
  city: z.string().nullable(),
  address: z.string().nullable(),
  diet: dietSchema.nullable(),
  allergens: z.array(z.string()),
  default_budget_inr: z.number().int().nullable(),
  updated_at: z.string().min(1),
});

export type ProfileRow = z.infer<typeof profileRowSchema>;

export type Profile = {
  id: string;
  city: string | null;
  address: string | null;
  diet: Diet | null;
  allergens: string[];
  defaultBudgetInr: number | null;
  updatedAt: string;
};

export function toProfile(row: ProfileRow): Profile {
  return {
    id: row.id,
    city: row.city,
    address: row.address,
    diet: row.diet,
    allergens: row.allergens,
    defaultBudgetInr: row.default_budget_inr,
    updatedAt: row.updated_at,
  };
}
