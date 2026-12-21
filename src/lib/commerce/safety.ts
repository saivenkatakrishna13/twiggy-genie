import { normalizeAllergenList, type Diet } from "@/lib/profile/schema";

// Pure food safety rules for future search, menu, cart and checkout services.
// This module has no network, database or model dependency.

export const KNOWN_FOOD_CLASSIFICATIONS = [
  "vegetarian",
  "egg",
  "nonvegetarian",
  "meat",
  "fish",
] as const;
export type KnownFoodClassification = (typeof KNOWN_FOOD_CLASSIFICATIONS)[number];
export type FoodClassification = KnownFoodClassification | "unknown";

// A null classification or null allergens means safety metadata is missing.
// An empty allergens array means the dish is known to have no declared allergens.
export type DishSafety = {
  id: string;
  classification: FoodClassification | null;
  jainFriendly: boolean | null;
  allergens: readonly string[] | null;
};

export type SafetyProfile = {
  diet: Diet | null;
  allergens: readonly string[];
};

export type SafetyRequestRestrictions = {
  diet?: Diet | null;
  allergens?: readonly string[];
};

export type SafetyContext = {
  profile: SafetyProfile;
  request?: SafetyRequestRestrictions;
};

export const SAFETY_REASONS = {
  safe: "SAFE",
  dietMismatch: "DIET_MISMATCH",
  allergenConflict: "ALLERGEN_CONFLICT",
  profileIncomplete: "PROFILE_INCOMPLETE",
  safetyDataMissing: "SAFETY_DATA_MISSING",
} as const;

export type SafetyReason = (typeof SAFETY_REASONS)[keyof typeof SAFETY_REASONS];
export type UnsafeReason = Exclude<SafetyReason, "SAFE">;

export type SafetyDecision =
  | { safe: true; dishId: string; reason: "SAFE" }
  | { safe: false; dishId: string; reason: UnsafeReason };

// Match whole labels only. A general nut restriction covers both catalogue
// categories until the user specifies a narrower restriction.
const ALLERGEN_ALIAS_GROUPS = [
  ["peanut", "peanuts", "groundnut", "groundnuts"],
  ["tree_nut", "tree_nuts", "tree nut", "tree nuts", "tree-nut", "tree-nuts", "treenut", "treenuts"],
  ["egg", "eggs"],
  ["dairy", "milk"],
  ["soy", "soya", "soybean", "soybeans"],
  ["sesame", "sesame seed", "sesame seeds"],
] as const;

const ALLERGEN_ALIASES: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>();
  for (const group of ALLERGEN_ALIAS_GROUPS) {
    const canonical = group[0];
    for (const term of group) {
      map.set(term, canonical);
    }
  }
  return map;
})();

export function canonicalizeAllergen(term: string): string {
  const normalized = term.trim().toLowerCase();
  if (normalized.length === 0) {
    return "";
  }
  return ALLERGEN_ALIASES.get(normalized) ?? normalized;
}

function isKnownClassification(value: unknown): value is KnownFoodClassification {
  return (
    typeof value === "string" &&
    (KNOWN_FOOD_CLASSIFICATIONS as readonly string[]).includes(value)
  );
}

function isDiet(value: unknown): value is Diet {
  return value === "veg" || value === "jain" || value === "eggetarian" || value === "nonveg";
}

function validAllergenList(items: readonly string[]): boolean {
  if (!Array.isArray(items)) {
    return false;
  }
  return items.every((item) => typeof item === "string" && item.trim().length > 0);
}

function canonicalAllergenSet(items: readonly string[]): Set<string> {
  const terms = new Set(normalizeAllergenList(items).map(canonicalizeAllergen));
  if (terms.has("nut") || terms.has("nuts")) {
    terms.add("peanut");
    terms.add("tree_nut");
  }
  return terms;
}

type NormalizedContext = {
  storedDiet: Diet;
  requestDiet: Diet | null;
  allergens: Set<string>;
};

function buildContext(context: SafetyContext): NormalizedContext | null {
  const { profile, request } = context;
  if (!profile || !isDiet(profile.diet)) {
    // Missing or invalid stored diet asks for clarification. Never default to unrestricted.
    return null;
  }
  if (!validAllergenList(profile.allergens)) {
    return null;
  }
  if (profile.allergens.length > 20) {
    return null;
  }

  let requestDiet: Diet | null = null;
  if (request && request.diet !== undefined && request.diet !== null) {
    if (!isDiet(request.diet)) {
      return null;
    }
    requestDiet = request.diet;
  }

  const allergens = canonicalAllergenSet(profile.allergens);
  if (request && request.allergens !== undefined) {
    if (!validAllergenList(request.allergens) || request.allergens.length > 20) {
      return null;
    }
    for (const term of canonicalAllergenSet(request.allergens)) {
      allergens.add(term);
    }
  }

  return { storedDiet: profile.diet, requestDiet, allergens };
}

function dietDecision(
  classification: KnownFoodClassification,
  jainFriendly: boolean | null,
  diet: Diet,
): UnsafeReason | "SAFE" {
  switch (diet) {
    case "nonveg":
      return "SAFE";
    case "eggetarian":
      return classification === "vegetarian" || classification === "egg"
        ? "SAFE"
        : SAFETY_REASONS.dietMismatch;
    case "veg":
      return classification === "vegetarian"
        ? "SAFE"
        : SAFETY_REASONS.dietMismatch;
    case "jain":
      if (classification !== "vegetarian") {
        return SAFETY_REASONS.dietMismatch;
      }
      if (jainFriendly === true) {
        return "SAFE";
      }
      return jainFriendly === false
        ? SAFETY_REASONS.dietMismatch
        : SAFETY_REASONS.safetyDataMissing;
    default:
      return SAFETY_REASONS.profileIncomplete;
  }
}

function evaluateDish(dish: DishSafety, context: NormalizedContext): UnsafeReason | "SAFE" {
  if (!dish || !isKnownClassification(dish.classification)) {
    return SAFETY_REASONS.safetyDataMissing;
  }
  if (dish.allergens === null || !validAllergenList(dish.allergens)) {
    return SAFETY_REASONS.safetyDataMissing;
  }

  const stored = dietDecision(dish.classification, dish.jainFriendly, context.storedDiet);
  if (stored !== "SAFE") {
    return stored;
  }
  if (context.requestDiet !== null) {
    const requested = dietDecision(dish.classification, dish.jainFriendly, context.requestDiet);
    if (requested !== "SAFE") {
      return requested;
    }
  }

  const dishAllergens = canonicalAllergenSet(dish.allergens);
  if (dish.classification === "egg") dishAllergens.add("egg");
  if (dish.classification === "fish") dishAllergens.add("fish");
  for (const allergen of dishAllergens) {
    if (context.allergens.has(allergen)) {
      return SAFETY_REASONS.allergenConflict;
    }
  }
  return "SAFE";
}

// Use this same function to check one requested dish and to filter candidates.
export function checkDishSafety(dish: DishSafety, context: SafetyContext): SafetyDecision {
  const normalized = buildContext(context);
  if (!normalized) {
    return { safe: false, dishId: dish.id, reason: SAFETY_REASONS.profileIncomplete };
  }
  const reason = evaluateDish(dish, normalized);
  if (reason === "SAFE") {
    return { safe: true, dishId: dish.id, reason: "SAFE" };
  }
  return { safe: false, dishId: dish.id, reason };
}

export function filterSafeDishes(
  dishes: readonly DishSafety[],
  context: SafetyContext,
): DishSafety[] {
  return dishes.filter((dish) => checkDishSafety(dish, context).safe);
}
