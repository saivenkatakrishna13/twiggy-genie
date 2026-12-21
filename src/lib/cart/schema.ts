import { z } from "zod";
import { allergensSchema, budgetSchema, dietSchema } from "@/lib/profile/schema";
import { restaurantOutputSchema } from "@/lib/catalogue/api-schema";
import { ALLERGEN_LABELS, VEG_TYPES } from "@/lib/catalogue/schema";

// Strict cart input and output contracts shared by routes, services and MCP.

export const MAX_LINE_QUANTITY = 99;
export const MAX_CART_UNITS = 200;

export const dishIdSchema = z
  .string()
  .trim()
  .min(1, "Dish id is required.")
  .max(32)
  .regex(/^[A-Za-z0-9_-]+$/, "Use a valid dish id.");

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(1, "Idempotency key must not be empty.")
  .max(100)
  .regex(/^[A-Za-z0-9_.:-]+$/, "Use letters, digits, dot, colon, underscore or hyphen.");

export const expectedVersionSchema = z.number().int().min(0).max(2_000_000_000);

export const quantitySchema = z
  .number()
  .int("Quantity must be a whole number.")
  .min(1, "Quantity must be at least 1.")
  .max(MAX_LINE_QUANTITY, `Use at most ${MAX_LINE_QUANTITY} units per line.`);

export const restrictionsInputSchema = z.strictObject({
  diet: dietSchema.optional(),
  excludeAllergens: allergensSchema.optional(),
  vegetarianOnly: z.boolean().optional(),
});

export type RestrictionsInput = z.output<typeof restrictionsInputSchema>;

const commonEditFields = {
  expectedVersion: expectedVersionSchema.optional(),
  idempotencyKey: idempotencyKeySchema.optional(),
  restrictions: restrictionsInputSchema.optional(),
  explicitBudgetInr: budgetSchema.nullable().optional(),
};

export const addCartItemInputSchema = z.strictObject({
  dishId: dishIdSchema,
  quantity: quantitySchema.optional(),
  ...commonEditFields,
});

export type AddCartItemInput = z.output<typeof addCartItemInputSchema>;

export const mutateCartInputSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("add"),
    dishId: dishIdSchema,
    quantity: quantitySchema.optional(),
    ...commonEditFields,
  }),
  z.strictObject({
    action: z.literal("set_quantity"),
    dishId: dishIdSchema,
    quantity: quantitySchema,
    ...commonEditFields,
  }),
  z.strictObject({
    action: z.literal("remove"),
    dishId: dishIdSchema,
    expectedVersion: expectedVersionSchema.optional(),
    idempotencyKey: idempotencyKeySchema.optional(),
  }),
  z.strictObject({
    action: z.literal("clear"),
    expectedVersion: expectedVersionSchema.optional(),
    idempotencyKey: idempotencyKeySchema.optional(),
  }),
  z.strictObject({
    action: z.literal("swap"),
    dishId: dishIdSchema,
    quantity: quantitySchema.optional(),
    ...commonEditFields,
  }),
  z.strictObject({
    action: z.literal("set_budget"),
    explicitBudgetInr: budgetSchema.nullable(),
    expectedVersion: expectedVersionSchema.optional(),
    idempotencyKey: idempotencyKeySchema.optional(),
    restrictions: restrictionsInputSchema.optional(),
  }),
]);

export type MutateCartInput = z.output<typeof mutateCartInputSchema>;

export const safetyReasonOutputSchema = z.enum([
  "DIET_MISMATCH",
  "ALLERGEN_CONFLICT",
  "PROFILE_INCOMPLETE",
  "SAFETY_DATA_MISSING",
]);

export const cartItemViewSchema = z
  .strictObject({
    dishId: z.string().min(1),
    restaurantId: z.string().min(1),
    name: z.string().min(1),
    vegType: z.enum(VEG_TYPES),
    jainFriendly: z.boolean(),
    spiceLevel: z.number().int().min(0).max(5),
    allergens: z.array(z.enum(ALLERGEN_LABELS)),
    unitPriceInr: z.number().int().min(1),
    quantity: z.number().int().min(1).max(MAX_LINE_QUANTITY),
    lineTotalInr: z.number().int().min(1),
    prepMinutes: z.number().int().min(0),
    rating: z.number().min(0).max(5),
    safe: z.boolean(),
    safetyReason: safetyReasonOutputSchema.nullable(),
  })
  .refine((item) => item.safe === (item.safetyReason === null), {
    message: "Safe items must not have a failure reason.",
  });

export type CartItemView = z.output<typeof cartItemViewSchema>;

export const cartWarningSchema = z.strictObject({
  code: z.enum([
    "restaurant_closed",
    "outside_profile_city",
    "default_budget_exceeded",
    "explicit_cap_exceeded",
  ]),
  message: z.string().min(1),
});

export const cartBudgetSchema = z.strictObject({
  explicitHardCapInr: z.number().int().min(1).nullable(),
  storedDefaultBudgetInr: z.number().int().min(1).nullable(),
  defaultBudgetExceeded: z.boolean(),
  explicitCapExceeded: z.boolean(),
});

export const cartRestrictionsSchema = z.strictObject({
  diet: dietSchema.nullable(),
  allergens: z.array(z.string()),
  vegetarianOnly: z.boolean(),
});

export const cartViewSchema = z.strictObject({
  version: z.number().int().min(0),
  restaurant: restaurantOutputSchema.nullable(),
  items: z.array(cartItemViewSchema),
  totalUnits: z.number().int().min(0),
  subtotalInr: z.number().int().min(0),
  totalInr: z.number().int().min(0),
  currency: z.literal("INR"),
  allItemsSafe: z.boolean(),
  warnings: z.array(cartWarningSchema),
  budget: cartBudgetSchema,
  restrictions: cartRestrictionsSchema,
});

export type CartView = z.output<typeof cartViewSchema>;

export const cartResponseSchema = z.strictObject({
  cart: cartViewSchema,
});

export const cartMutationResponseSchema = z.strictObject({
  cart: cartViewSchema,
  replayed: z.boolean(),
});

export type CartMutationResponse = z.output<typeof cartMutationResponseSchema>;
