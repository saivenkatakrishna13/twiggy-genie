import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { checkDishSafety, type UnsafeReason } from "@/lib/commerce/safety";
import { normalizeAllergenList, type Diet, type Profile } from "@/lib/profile/schema";
import { readProfile } from "@/lib/profile/store";
import {
  getDishById,
  getRestaurantById,
  listDishesByIds,
  type DishRecord,
  type RestaurantRecord,
} from "@/lib/catalogue/repository";
import { normalizeCity } from "@/lib/catalogue/normalize";
import { toDishSafety } from "@/lib/catalogue/safety-map";
import {
  MAX_CART_UNITS,
  MAX_LINE_QUANTITY,
  cartViewSchema,
  type AddCartItemInput,
  type CartItemView,
  type CartMutationResponse,
  type CartView,
  type MutateCartInput,
  type RestrictionsInput,
} from "./schema";
import {
  applyCartMutation,
  readCartState,
  type CartMutationRequest,
  type CartState,
} from "./store";

// Shared cart services used by HTTP routes and future MCP tools.
// Totals are always computed from trusted catalogue rows in integer INR.
// Writes are atomic in the database through apply_cart_mutation.

export type CartFailureCode =
  | "profile_not_found"
  | "profile_incomplete"
  | "dish_not_found"
  | "restaurant_not_found"
  | "restaurant_closed"
  | "out_of_city"
  | "unsafe_dish"
  | "restaurant_conflict"
  | "quantity_limit_exceeded"
  | "version_conflict"
  | "item_not_found"
  | "idempotency_conflict"
  | "budget_exceeded"
  | "invalid_request"
  | "unavailable";

export type CartFailureDetails = Record<string, string | number | string[]>;

export type CartFailure = {
  ok: false;
  code: CartFailureCode;
  message: string;
  details?: CartFailureDetails;
};

export type CartResult<T> = { ok: true; data: T } | CartFailure;

const MESSAGES: Record<CartFailureCode, string> = {
  profile_not_found: "No profile exists for this account. Complete your profile first.",
  profile_incomplete: "Add the missing profile fields before changing the cart.",
  dish_not_found: "Dish was not found.",
  restaurant_not_found: "Restaurant was not found.",
  restaurant_closed: "This restaurant is currently closed.",
  out_of_city: "This dish is outside your profile city.",
  unsafe_dish: "This dish does not meet your dietary or allergy requirements.",
  restaurant_conflict:
    "Your cart has items from another restaurant. Clear the cart or swap explicitly.",
  quantity_limit_exceeded: "The quantity limit for this cart was exceeded.",
  version_conflict: "The cart changed. Reload and try again.",
  item_not_found: "This item is not in your cart.",
  idempotency_conflict:
    "This idempotency key was already used for a different request.",
  budget_exceeded: "This cart total exceeds your explicit budget cap.",
  invalid_request: "Check the request fields.",
  unavailable: "Cart service is not available. Try again.",
};

function failure(code: CartFailureCode, details?: CartFailureDetails): CartFailure {
  return { ok: false, code, message: MESSAGES[code], ...(details ? { details } : {}) };
}

function dietRank(diet: Diet): number {
  switch (diet) {
    case "nonveg":
      return 0;
    case "eggetarian":
      return 1;
    case "veg":
      return 2;
    case "jain":
      return 3;
  }
}

type MergedRestrictions = {
  diet: Diet | null;
  allergens: string[];
  vegetarianOnly: boolean;
};

function mergeRestrictions(
  current: MergedRestrictions,
  incoming: RestrictionsInput | undefined,
): MergedRestrictions {
  let diet = current.diet;
  if (incoming?.diet && (diet === null || dietRank(incoming.diet) > dietRank(diet))) {
    diet = incoming.diet;
  }
  const allergens = normalizeAllergenList([
    ...current.allergens,
    ...(incoming?.excludeAllergens ?? []),
  ]);
  const vegetarianOnly = current.vegetarianOnly || incoming?.vegetarianOnly === true;
  return { diet, allergens, vegetarianOnly };
}

function normalizeRestrictions(
  incoming: RestrictionsInput | undefined,
): RestrictionsInput | undefined {
  if (!incoming) {
    return undefined;
  }
  return {
    diet: incoming.diet,
    excludeAllergens: incoming.excludeAllergens
      ? normalizeAllergenList(incoming.excludeAllergens)
      : undefined,
    vegetarianOnly: incoming.vegetarianOnly,
  };
}

function requestHash(input: {
  operation: string;
  dishId: string | null;
  quantity: number | null;
  expectedVersion: number | null;
  restrictions: RestrictionsInput | null;
  hasExplicitBudget: boolean;
  explicitBudgetInr: number | null;
}): string {
  const canonical = JSON.stringify({
    operation: input.operation,
    dishId: input.dishId,
    quantity: input.quantity,
    expectedVersion: input.expectedVersion,
    restrictions: input.restrictions
      ? {
          diet: input.restrictions.diet ?? null,
          excludeAllergens: input.restrictions.excludeAllergens ?? null,
          vegetarianOnly: input.restrictions.vegetarianOnly ?? null,
        }
      : null,
    hasExplicitBudget: input.hasExplicitBudget,
    explicitBudgetInr: input.hasExplicitBudget ? input.explicitBudgetInr : null,
  });
  return createHash("sha256").update(canonical).digest("hex");
}

function isDishSafeForRestrictions(
  dish: DishRecord,
  profile: Pick<Profile, "diet" | "allergens">,
  restrictions: MergedRestrictions,
): { safe: boolean; reason: UnsafeReason | null } {
  const decision = checkDishSafety(toDishSafety(dish), {
    profile: { diet: profile.diet, allergens: profile.allergens },
    request: { diet: restrictions.diet, allergens: restrictions.allergens },
  });
  if (!decision.safe) {
    return { safe: false, reason: decision.reason };
  }
  if (restrictions.vegetarianOnly && dish.veg_type !== "veg") {
    return { safe: false, reason: "DIET_MISMATCH" };
  }
  return { safe: true, reason: null };
}

async function buildCartView(
  supabase: SupabaseClient,
  profile: Profile,
  state: CartState,
): Promise<CartResult<CartView>> {
  let restaurant: RestaurantRecord | null = null;
  if (state.restaurantId) {
    const restaurantResult = await getRestaurantById(supabase, state.restaurantId);
    if (!restaurantResult.ok) {
      return failure("unavailable");
    }
    if (!restaurantResult.data) {
      return failure("restaurant_not_found");
    }
    restaurant = restaurantResult.data;
  }

  const dishesById = new Map<string, DishRecord>();
  if (state.items.length > 0) {
    const dishesResult = await listDishesByIds(
      supabase,
      state.items.map((item) => item.dishId),
    );
    if (!dishesResult.ok) {
      return failure("unavailable");
    }
    for (const dish of dishesResult.data) {
      dishesById.set(dish.id, dish);
    }
    for (const item of state.items) {
      if (!dishesById.has(item.dishId)) {
        return failure("unavailable");
      }
    }
  }

  const restrictions: MergedRestrictions = {
    diet: state.requestDiet,
    allergens: state.requestAllergens,
    vegetarianOnly: state.requestVegetarianOnly,
  };

  const items: CartItemView[] = [];
  const sortedItems = [...state.items].sort((a, b) =>
    a.dishId < b.dishId ? -1 : a.dishId > b.dishId ? 1 : 0,
  );
  for (const item of sortedItems) {
    const dish = dishesById.get(item.dishId)!;
    const safety = isDishSafeForRestrictions(dish, profile, restrictions);
    items.push({
      dishId: dish.id,
      restaurantId: dish.restaurant_id,
      name: dish.name,
      vegType: dish.veg_type,
      jainFriendly: dish.jain_friendly,
      spiceLevel: dish.spice_level,
      allergens: [...dish.allergens],
      unitPriceInr: dish.price,
      quantity: item.quantity,
      lineTotalInr: dish.price * item.quantity,
      prepMinutes: dish.prep_minutes,
      rating: dish.rating,
      safe: safety.safe,
      safetyReason: safety.reason,
    });
  }

  const totalUnits = items.reduce((sum, item) => sum + item.quantity, 0);
  const subtotalInr = items.reduce((sum, item) => sum + item.lineTotalInr, 0);
  const explicitHardCapInr = state.explicitBudgetInr;
  const storedDefaultBudgetInr = profile.defaultBudgetInr;
  const defaultBudgetExceeded =
    storedDefaultBudgetInr !== null && subtotalInr > storedDefaultBudgetInr;
  const explicitCapExceeded =
    explicitHardCapInr !== null && subtotalInr > explicitHardCapInr;

  const warnings: CartView["warnings"] = [];
  if (restaurant && !restaurant.isOpen) {
    warnings.push({
      code: "restaurant_closed",
      message: "This restaurant is currently closed.",
    });
  }
  if (
    restaurant &&
    profile.city &&
    normalizeCity(restaurant.city) !== normalizeCity(profile.city)
  ) {
    warnings.push({
      code: "outside_profile_city",
      message: "This restaurant is outside your profile city.",
    });
  }
  if (defaultBudgetExceeded) {
    warnings.push({
      code: "default_budget_exceeded",
      message: "Cart total is above your default budget.",
    });
  }
  if (explicitCapExceeded) {
    warnings.push({
      code: "explicit_cap_exceeded",
      message: "Cart total is above your explicit hard cap.",
    });
  }

  const view: CartView = {
    version: state.version,
    restaurant: restaurant
      ? {
          id: restaurant.id,
          name: restaurant.name,
          city: restaurant.city,
          cuisine: restaurant.cuisine,
          rating: restaurant.rating,
          priceBand: restaurant.priceBand,
          isOpen: restaurant.isOpen,
          openHours: restaurant.openHours,
        }
      : null,
    items,
    totalUnits,
    subtotalInr,
    totalInr: subtotalInr,
    currency: "INR",
    allItemsSafe: items.every((item) => item.safe),
    warnings,
    budget: {
      explicitHardCapInr,
      storedDefaultBudgetInr,
      defaultBudgetExceeded,
      explicitCapExceeded,
    },
    restrictions: {
      diet: state.requestDiet,
      allergens: [...state.requestAllergens],
      vegetarianOnly: state.requestVegetarianOnly,
    },
  };

  const parsed = cartViewSchema.safeParse(view);
  if (!parsed.success) {
    return failure("unavailable");
  }
  return { ok: true, data: parsed.data };
}

export async function viewCart(
  supabase: SupabaseClient,
  userId: string,
): Promise<CartResult<CartView>> {
  const profileResult = await readProfile(supabase, userId);
  if (!profileResult.ok) {
    return failure("unavailable");
  }
  if (!profileResult.data) {
    return failure("profile_not_found");
  }
  const stateResult = await readCartState(supabase, userId);
  if (!stateResult.ok) {
    return failure("unavailable");
  }
  return buildCartView(supabase, profileResult.data, stateResult.data);
}

function mapStoreRejection(result: Extract<Awaited<ReturnType<typeof applyCartMutation>>, { ok: false; reason: "rejected" }>): CartFailure {
  const code = result.code;
  switch (code) {
    case "profile_not_found":
      return failure("profile_not_found");
    case "profile_incomplete":
      return failure("profile_incomplete", {
        missingFields: result.missingFields?.length ? result.missingFields : ["diet", "city"],
      });
    case "dish_not_found":
      return failure("dish_not_found");
    case "item_not_found":
      return failure("item_not_found");
    case "restaurant_conflict":
      return failure("restaurant_conflict");
    case "restaurant_closed":
      return failure("restaurant_closed");
    case "out_of_city":
      return failure("out_of_city");
    case "unsafe_dish":
      return failure("unsafe_dish");
    case "quantity_limit_exceeded":
      return failure("quantity_limit_exceeded");
    case "version_conflict":
      return failure(
        "version_conflict",
        result.currentVersion !== undefined ? { currentVersion: result.currentVersion } : undefined,
      );
    case "idempotency_conflict":
      return failure("idempotency_conflict");
    case "budget_exceeded":
      return failure(
        "budget_exceeded",
        result.capInr !== undefined ? { capInr: result.capInr } : undefined,
      );
    case "invalid_quantity":
    case "invalid_budget":
    case "invalid_restrictions":
    case "invalid_operation":
    case "invalid_payload":
      return failure("invalid_request");
    default:
      return failure("unavailable");
  }
}

async function commitMutation(
  supabase: SupabaseClient,
  profile: Profile,
  request: CartMutationRequest,
): Promise<CartResult<CartMutationResponse>> {
  const storeResult = await applyCartMutation(supabase, request);
  if (!storeResult.ok) {
    if (storeResult.reason === "rejected") {
      return mapStoreRejection(storeResult);
    }
    return failure("unavailable");
  }

  const viewResult = await buildCartView(supabase, profile, storeResult.state);
  if (!viewResult.ok) {
    return viewResult;
  }
  return {
    ok: true,
    data: {
      cart: viewResult.data,
      replayed: storeResult.replayed,
    },
  };
}

export async function mutateCart(
  supabase: SupabaseClient,
  userId: string,
  input: MutateCartInput,
): Promise<CartResult<CartMutationResponse>> {
  const profileResult = await readProfile(supabase, userId);
  if (!profileResult.ok) {
    return failure("unavailable");
  }
  if (!profileResult.data) {
    return failure("profile_not_found");
  }
  const profile = profileResult.data;

  const stateResult = await readCartState(supabase, userId);
  if (!stateResult.ok) {
    return failure("unavailable");
  }
  const state = stateResult.data;

  const operation = input.action;
  let dishId: string | undefined;
  let quantity: number | undefined;
  let restrictionsInput: RestrictionsInput | undefined;
  let hasExplicitBudget = false;
  let explicitBudgetInr: number | null = null;

  switch (input.action) {
    case "add":
    case "swap":
      dishId = input.dishId;
      quantity = input.quantity ?? 1;
      restrictionsInput = input.restrictions;
      if (input.explicitBudgetInr !== undefined) {
        hasExplicitBudget = true;
        explicitBudgetInr = input.explicitBudgetInr;
      }
      break;
    case "set_quantity":
      dishId = input.dishId;
      quantity = input.quantity;
      restrictionsInput = input.restrictions;
      if (input.explicitBudgetInr !== undefined) {
        hasExplicitBudget = true;
        explicitBudgetInr = input.explicitBudgetInr;
      }
      break;
    case "remove":
      dishId = input.dishId;
      break;
    case "clear":
      break;
    case "set_budget":
      hasExplicitBudget = true;
      explicitBudgetInr = input.explicitBudgetInr;
      restrictionsInput = input.restrictions;
      break;
  }

  const normalizedRestrictions = normalizeRestrictions(restrictionsInput);
  const hash = requestHash({
    operation,
    dishId: dishId ?? null,
    quantity: quantity ?? null,
    expectedVersion: input.expectedVersion ?? null,
    restrictions: normalizedRestrictions ?? null,
    hasExplicitBudget,
    explicitBudgetInr: hasExplicitBudget ? explicitBudgetInr : null,
  });

  const request: CartMutationRequest = {
    operation,
    expectedVersion: input.expectedVersion ?? state.version,
    dishId,
    quantity,
    restrictions: normalizedRestrictions,
    hasExplicitBudget,
    explicitBudgetInr,
    idempotencyKey: input.idempotencyKey,
    requestHash: hash,
  };

  // A retry must reach the database replay check before any checks against
  // today's cart (e.g. a removed item is now missing, a cap is already met).
  // The RPC enforces the full mutation policy for every new request.
  if (input.idempotencyKey) {
    return commitMutation(supabase, profile, request);
  }

  const mergedRestrictions = mergeRestrictions(
    {
      diet: state.requestDiet,
      allergens: state.requestAllergens,
      vegetarianOnly: state.requestVegetarianOnly,
    },
    normalizedRestrictions,
  );
  if (mergedRestrictions.allergens.length > 20) {
    return failure("invalid_request");
  }

  const needsCompleteProfile = operation === "add" || operation === "swap";
  if (needsCompleteProfile) {
    const missing: string[] = [];
    if (!profile.diet) {
      missing.push("diet");
    }
    if (!profile.city || profile.city.trim().length === 0) {
      missing.push("city");
    }
    if (missing.length > 0) {
      return failure("profile_incomplete", { missingFields: missing });
    }
  }

  if (
    (operation === "remove" || operation === "set_quantity") &&
    dishId !== undefined &&
    !state.items.some((item) => item.dishId === dishId)
  ) {
    return failure("item_not_found");
  }

  const knownDishes = new Map<string, DishRecord>();
  if (state.items.length > 0) {
    const dishesResult = await listDishesByIds(
      supabase,
      state.items.map((item) => item.dishId),
    );
    if (!dishesResult.ok) {
      return failure("unavailable");
    }
    for (const dish of dishesResult.data) {
      knownDishes.set(dish.id, dish);
    }
    if (knownDishes.size !== new Set(state.items.map((item) => item.dishId)).size) {
      return failure("unavailable");
    }
  }

  let targetDish: DishRecord | null = null;
  if (dishId !== undefined && operation !== "remove") {
    const dishResult = await getDishById(supabase, dishId);
    if (!dishResult.ok) {
      return failure("unavailable");
    }
    targetDish = dishResult.data;
    if (!targetDish) {
      return failure(operation === "set_quantity" ? "item_not_found" : "dish_not_found");
    }
    knownDishes.set(targetDish.id, targetDish);
  }

  if (operation === "add" || operation === "swap" || operation === "set_quantity") {
    if (!targetDish) {
      return failure(operation === "set_quantity" ? "item_not_found" : "dish_not_found");
    }
    if (
      operation === "add" &&
      state.restaurantId !== null &&
      state.restaurantId !== targetDish.restaurant_id
    ) {
      return failure("restaurant_conflict", {
        currentRestaurantId: state.restaurantId,
        requestedRestaurantId: targetDish.restaurant_id,
      });
    }
    const restaurantResult = await getRestaurantById(supabase, targetDish.restaurant_id);
    if (!restaurantResult.ok) {
      return failure("unavailable");
    }
    const restaurant = restaurantResult.data;
    if (!restaurant) {
      return failure("restaurant_not_found");
    }
    if (!restaurant.isOpen) {
      return failure("restaurant_closed");
    }
    if (!profile.city || normalizeCity(profile.city) !== normalizeCity(restaurant.city)) {
      return failure("out_of_city");
    }
    const safety = isDishSafeForRestrictions(targetDish, profile, mergedRestrictions);
    if (!safety.safe) {
      return failure("unsafe_dish", { reason: safety.reason ?? "SAFETY_DATA_MISSING" });
    }
  }

  const prospective = new Map<string, number>();
  for (const item of state.items) {
    prospective.set(item.dishId, item.quantity);
  }
  if ((operation === "add" || operation === "swap") && dishId && quantity !== undefined) {
    if (operation === "swap") {
      prospective.clear();
      prospective.set(dishId, quantity);
    } else {
      const next = (prospective.get(dishId) ?? 0) + quantity;
      if (next > MAX_LINE_QUANTITY) {
        return failure("quantity_limit_exceeded");
      }
      prospective.set(dishId, next);
    }
  } else if (operation === "set_quantity" && dishId && quantity !== undefined) {
    prospective.set(dishId, quantity);
  } else if (operation === "remove" && dishId) {
    prospective.delete(dishId);
  } else if (operation === "clear") {
    prospective.clear();
  }

  const totalUnits = [...prospective.values()].reduce((sum, qty) => sum + qty, 0);
  if (totalUnits > MAX_CART_UNITS) {
    return failure("quantity_limit_exceeded");
  }

  let prospectiveTotal = 0;
  for (const [id, qty] of prospective) {
    let dish = knownDishes.get(id);
    if (!dish) {
      const dishResult = await getDishById(supabase, id);
      if (!dishResult.ok) {
        return failure("unavailable");
      }
      if (!dishResult.data) {
        return failure("dish_not_found");
      }
      dish = dishResult.data;
      knownDishes.set(id, dish);
    }
    prospectiveTotal += dish.price * qty;
  }

  const effectiveCap = hasExplicitBudget ? explicitBudgetInr : state.explicitBudgetInr;
  if (operation !== "remove" && effectiveCap !== null && prospectiveTotal > effectiveCap) {
    return failure("budget_exceeded", {
      capInr: effectiveCap,
      totalInr: prospectiveTotal,
    });
  }

  return commitMutation(supabase, profile, request);
}

export async function addToCart(
  supabase: SupabaseClient,
  userId: string,
  input: AddCartItemInput,
): Promise<CartResult<CartMutationResponse>> {
  return mutateCart(supabase, userId, {
    action: "add",
    dishId: input.dishId,
    quantity: input.quantity,
    expectedVersion: input.expectedVersion,
    idempotencyKey: input.idempotencyKey,
    restrictions: input.restrictions,
    explicitBudgetInr: input.explicitBudgetInr,
  });
}

type WithoutAction<T extends MutateCartInput> = Omit<T, "action">;

export async function setCartQuantity(
  supabase: SupabaseClient,
  userId: string,
  input: WithoutAction<Extract<MutateCartInput, { action: "set_quantity" }>>,
) {
  return mutateCart(supabase, userId, { action: "set_quantity", ...input });
}

export async function removeCartItem(
  supabase: SupabaseClient,
  userId: string,
  input: WithoutAction<Extract<MutateCartInput, { action: "remove" }>>,
) {
  return mutateCart(supabase, userId, { action: "remove", ...input });
}

export async function clearCart(
  supabase: SupabaseClient,
  userId: string,
  input: WithoutAction<Extract<MutateCartInput, { action: "clear" }>> = {},
) {
  return mutateCart(supabase, userId, { action: "clear", ...input });
}

export async function swapCartItem(
  supabase: SupabaseClient,
  userId: string,
  input: WithoutAction<Extract<MutateCartInput, { action: "swap" }>>,
) {
  return mutateCart(supabase, userId, { action: "swap", ...input });
}

export async function setCartBudget(
  supabase: SupabaseClient,
  userId: string,
  input: WithoutAction<Extract<MutateCartInput, { action: "set_budget" }>>,
) {
  return mutateCart(supabase, userId, { action: "set_budget", ...input });
}
