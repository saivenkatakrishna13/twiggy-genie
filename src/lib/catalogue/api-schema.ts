import { z } from "zod";
import { DIETS } from "@/lib/profile/schema";
import { ALLERGEN_LABELS, VEG_TYPES } from "./schema";
import type { FieldIssue } from "@/lib/http";

// Strict query-string contracts and strict response schemas for the
// restaurant search and menu endpoints. Shared with future MCP tools.

export const SEARCH_PAGE_SIZE_DEFAULT = 10;
export const SEARCH_PAGE_SIZE_MAX = 20;
export const MENU_PAGE_SIZE_DEFAULT = 25;
export const MENU_PAGE_SIZE_MAX = 50;
export const MAX_PAGE = 10_000;
export const SAMPLE_DISH_LIMIT = 5;

const MAX_TEXT_LENGTH = 100;
const MAX_ALLERGENS = 20;
const MAX_ALLERGEN_LENGTH = 50;
const MIN_PRICE_INR = 1;
const MAX_PRICE_INR = 100_000;
const MAX_ETA_MINUTES = 1000;

const trimmedText = (max: number) =>
  z.string().trim().min(1, "Must not be empty.").max(max);

const integerParam = (min: number, max: number) =>
  z
    .string()
    .regex(/^\d+$/, "Must be a whole number.")
    .transform((value) => Number(value))
    .pipe(z.number().int().min(min).max(max));

const decimalParam = (min: number, max: number) =>
  z
    .string()
    .regex(/^-?\d+(\.\d+)?$/, "Must be a number.")
    .transform((value) => Number(value))
    .pipe(z.number().finite().min(min).max(max));

const booleanParam = z.enum(["true", "false"], {
  message: "Use true or false.",
}).transform((value) => value === "true");

const allergenListParam = z
  .string()
  .transform((raw, ctx) => {
    const parts = raw.split(",").map((part) => part.trim());
    if (parts.some((part) => part.length === 0)) {
      ctx.addIssue({ code: "custom", message: "Use a comma-separated list of allergens." });
      return z.NEVER;
    }
    if (parts.length > MAX_ALLERGENS) {
      ctx.addIssue({ code: "custom", message: `Use at most ${MAX_ALLERGENS} allergens.` });
      return z.NEVER;
    }
    if (parts.some((part) => part.length > MAX_ALLERGEN_LENGTH)) {
      ctx.addIssue({ code: "custom", message: `Each allergen must have at most ${MAX_ALLERGEN_LENGTH} characters.` });
      return z.NEVER;
    }
    if (parts.some((part) => /[\r\n]/.test(part))) {
      ctx.addIssue({ code: "custom", message: "Allergen contains invalid characters." });
      return z.NEVER;
    }
    return parts;
  });

const latParam = decimalParam(-90, 90);
const lngParam = decimalParam(-180, 180);

const baseQueryShape = {
  q: trimmedText(MAX_TEXT_LENGTH).optional(),
  diet: z.enum(DIETS).optional(),
  vegetarianOnly: booleanParam.optional(),
  excludeAllergens: allergenListParam.optional(),
  minPriceInr: integerParam(MIN_PRICE_INR, MAX_PRICE_INR).optional(),
  maxPriceInr: integerParam(MIN_PRICE_INR, MAX_PRICE_INR).optional(),
  minSpiceLevel: integerParam(0, 5).optional(),
  maxEtaMinutes: integerParam(0, MAX_ETA_MINUTES).optional(),
  lat: latParam.optional(),
  lng: lngParam.optional(),
  page: integerParam(1, MAX_PAGE).optional(),
};

function pairedCoordinates(
  value: { lat?: number; lng?: number },
  ctx: z.RefinementCtx,
): void {
  if (value.lat !== undefined && value.lng === undefined) {
    ctx.addIssue({ code: "custom", path: ["lng"], message: "Provide lng together with lat." });
  }
  if (value.lng !== undefined && value.lat === undefined) {
    ctx.addIssue({ code: "custom", path: ["lat"], message: "Provide lat together with lng." });
  }
}

function priceRange(
  value: { minPriceInr?: number; maxPriceInr?: number },
  ctx: z.RefinementCtx,
): void {
  if (
    value.minPriceInr !== undefined &&
    value.maxPriceInr !== undefined &&
    value.minPriceInr > value.maxPriceInr
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["minPriceInr"],
      message: "minPriceInr must not be greater than maxPriceInr.",
    });
  }
}

const searchQuerySchema = z
  .object({
    ...baseQueryShape,
    cuisine: trimmedText(MAX_TEXT_LENGTH).optional(),
    minRating: decimalParam(0, 5).optional(),
    pageSize: integerParam(1, SEARCH_PAGE_SIZE_MAX).optional(),
  })
  .superRefine((value, ctx) => {
    pairedCoordinates(value, ctx);
    priceRange(value, ctx);
  });

const menuQuerySchema = z
  .object({
    ...baseQueryShape,
    pageSize: integerParam(1, MENU_PAGE_SIZE_MAX).optional(),
  })
  .superRefine((value, ctx) => {
    pairedCoordinates(value, ctx);
    priceRange(value, ctx);
  });

export type SearchQuery = z.output<typeof searchQuerySchema> & {
  page: number;
  pageSize: number;
};
export type MenuQuery = z.output<typeof menuQuerySchema> & {
  page: number;
  pageSize: number;
};

const SEARCH_KEYS = new Set([
  "q",
  "cuisine",
  "diet",
  "vegetarianOnly",
  "excludeAllergens",
  "minPriceInr",
  "maxPriceInr",
  "minRating",
  "minSpiceLevel",
  "maxEtaMinutes",
  "lat",
  "lng",
  "page",
  "pageSize",
]);

const MENU_KEYS = new Set([
  "q",
  "diet",
  "vegetarianOnly",
  "excludeAllergens",
  "minPriceInr",
  "maxPriceInr",
  "minSpiceLevel",
  "maxEtaMinutes",
  "lat",
  "lng",
  "page",
  "pageSize",
]);

function collectQuery(
  searchParams: URLSearchParams,
  allowed: ReadonlySet<string>,
): { ok: true; raw: Record<string, string> } | { ok: false; issues: FieldIssue[] } {
  const raw: Record<string, string> = {};
  const issues: FieldIssue[] = [];
  for (const key of new Set(searchParams.keys())) {
    if (!allowed.has(key)) {
      issues.push({ path: key, message: "Unknown query parameter." });
      continue;
    }
    const values = searchParams.getAll(key);
    if (values.length > 1) {
      issues.push({ path: key, message: "Provide this parameter only once." });
      continue;
    }
    raw[key] = values[0];
  }
  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, raw };
}

function toFieldIssues(issues: z.core.$ZodIssue[]): FieldIssue[] {
  return issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.map(String).join(".") : "(query)",
    message: issue.message,
  }));
}

export type QueryParseResult<T> =
  | { ok: true; data: T }
  | { ok: false; issues: FieldIssue[] };

export function parseSearchQuery(searchParams: URLSearchParams): QueryParseResult<SearchQuery> {
  const collected = collectQuery(searchParams, SEARCH_KEYS);
  if (!collected.ok) {
    return collected;
  }
  const parsed = searchQuerySchema.safeParse(collected.raw);
  if (!parsed.success) {
    return { ok: false, issues: toFieldIssues(parsed.error.issues) };
  }
  return {
    ok: true,
    data: {
      ...parsed.data,
      page: parsed.data.page ?? 1,
      pageSize: parsed.data.pageSize ?? SEARCH_PAGE_SIZE_DEFAULT,
    },
  };
}

export function parseMenuQuery(searchParams: URLSearchParams): QueryParseResult<MenuQuery> {
  const collected = collectQuery(searchParams, MENU_KEYS);
  if (!collected.ok) {
    return collected;
  }
  const parsed = menuQuerySchema.safeParse(collected.raw);
  if (!parsed.success) {
    return { ok: false, issues: toFieldIssues(parsed.error.issues) };
  }
  return {
    ok: true,
    data: {
      ...parsed.data,
      page: parsed.data.page ?? 1,
      pageSize: parsed.data.pageSize ?? MENU_PAGE_SIZE_DEFAULT,
    },
  };
}

// Response contracts. Descriptions are not part of any output schema.

export const destinationSchema = z
  .strictObject({
    source: z.enum(["coordinates", "city_centroid"]),
    approximate: z.boolean(),
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
  })
  .refine((value) => value.approximate === (value.source === "city_centroid"), {
    message: "Only a city centroid destination is approximate.",
  });

export const dishOutputSchema = z.strictObject({
  id: z.string().min(1),
  restaurantId: z.string().min(1),
  name: z.string().min(1),
  vegType: z.enum(VEG_TYPES),
  jainFriendly: z.boolean(),
  spiceLevel: z.number().int().min(0).max(5),
  allergens: z.array(z.enum(ALLERGEN_LABELS)),
  priceInr: z.number().int().min(1),
  prepMinutes: z.number().int().min(0),
  rating: z.number().min(0).max(5),
  etaMinutes: z.number().int().min(0),
});

export const restaurantOutputSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  rating: z.number().min(0).max(5),
  priceBand: z.number().int().min(1).max(4),
  isOpen: z.boolean(),
  openHours: z.string().min(1),
});

export const paginationSchema = z.strictObject({
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1),
  total: z.number().int().min(0),
  totalPages: z.number().int().min(0),
  hasNextPage: z.boolean(),
});

export const budgetSchema = z.strictObject({
  explicitMaxPriceInr: z.number().int().min(1).nullable(),
  storedDefaultBudgetInr: z.number().int().min(1).nullable(),
  effectiveMaxPriceInr: z.number().int().min(1).nullable(),
});

export const searchResultSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  rating: z.number().min(0).max(5),
  priceBand: z.number().int().min(1).max(4),
  isOpen: z.literal(true),
  openHours: z.string().min(1),
  distanceKm: z.number().min(0),
  etaMinutes: z.number().int().min(0),
  matchingDishCount: z.number().int().min(1),
  minPriceInr: z.number().int().min(1),
  maxPriceInr: z.number().int().min(1),
  sampleDishes: z.array(dishOutputSchema).min(1).max(SAMPLE_DISH_LIMIT),
});

export const searchResponseSchema = z.strictObject({
  city: z.string().min(1),
  destination: destinationSchema.nullable(),
  budget: budgetSchema,
  results: z.array(searchResultSchema),
  page: paginationSchema,
});

export const menuResponseSchema = z.strictObject({
  restaurant: restaurantOutputSchema,
  status: z.enum(["open", "closed"]),
  orderable: z.boolean(),
  message: z.string().min(1),
  destination: destinationSchema,
  budget: budgetSchema,
  dishes: z.array(dishOutputSchema),
  page: paginationSchema,
});

export type DishOutput = z.infer<typeof dishOutputSchema>;
export type SearchResult = z.infer<typeof searchResultSchema>;
export type SearchResponse = z.infer<typeof searchResponseSchema>;
export type MenuResponse = z.infer<typeof menuResponseSchema>;
