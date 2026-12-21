import { z } from "zod";
import { allergensSchema, budgetSchema, citySchema, dietSchema } from "@/lib/profile/schema";

// Exact competition contract: all four fields are required, no address and no
// identity or credential fields. Unknown keys such as id, role or password fail.
export const evalTokenRequestSchema = z.strictObject({
  diet: dietSchema,
  allergens: allergensSchema,
  city: citySchema,
  budget: budgetSchema,
});

export type EvalTokenInput = z.output<typeof evalTokenRequestSchema>;

// The public field is "budget"; the profile column is defaultBudgetInr.
export function toEvalProfilePatch(input: EvalTokenInput) {
  return {
    city: input.city,
    diet: input.diet,
    allergens: input.allergens,
    defaultBudgetInr: input.budget,
  };
}
