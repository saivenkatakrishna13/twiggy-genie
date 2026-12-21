import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { checkDishSafety } from "@/lib/commerce/safety";
import { normalizeAllergenList, type Diet } from "@/lib/profile/schema";
import { readProfile } from "@/lib/profile/store";
import { readCartState, type CartState } from "@/lib/cart/store";
import {
  getRestaurantById,
  listCityRestaurants,
  listDishesByIds,
  type DishRecord,
  type RestaurantRecord,
} from "@/lib/catalogue/repository";
import { normalizeCity } from "@/lib/catalogue/normalize";
import { toDishSafety } from "@/lib/catalogue/safety-map";
import {
  cityCentroid,
  haversineKm,
  roundDistanceKm,
  travelMinutesForDistance,
} from "@/lib/catalogue/eta";
import {
  HIGH_VALUE_THRESHOLD_INR,
  cancelOrderResponseSchema,
  orderIdSchema,
  placeOrderInputSchema,
  placeOrderResponseSchema,
  previewResponseSchema,
  type CancelOrderResponse,
  type Order,
  type OrderSummary,
  type PlaceOrderInput,
  type PlaceOrderResponse,
  type PreviewResponse,
} from "./schema";
import {
  cancelOrderRpc,
  createOrderConfirmation,
  getOrderRpc,
  listOrdersRpc,
  placeOrderRpc,
  type OrderSnapshot,
} from "./store";

// Shared order services used by HTTP routes and future MCP tools. All totals
// come from trusted catalogue rows in integer INR. Preview re-checks the whole
// cart, profile and catalogue; placement re-checks the same values inside the
// database transaction before it creates any order row.

export type OrderFailureCode =
  | "profile_not_found"
  | "profile_incomplete"
  | "cart_empty"
  | "cart_unsafe"
  | "restaurant_not_found"
  | "restaurant_closed"
  | "out_of_city"
  | "city_reference_unavailable"
  | "budget_exceeded"
  | "confirmation_invalid"
  | "confirmation_used"
  | "confirmation_expired"
  | "confirmation_stale"
  | "cart_changed"
  | "profile_changed"
  | "price_changed"
  | "dish_not_found"
  | "unsafe_dish"
  | "order_not_found"
  | "cancel_not_allowed"
  | "invalid_request"
  | "unavailable";

export type OrderFailureDetails = Record<string, string | number | string[]>;

export type OrderFailure = {
  ok: false;
  code: OrderFailureCode;
  message: string;
  details?: OrderFailureDetails;
};

export type OrderResult<T> = { ok: true; data: T } | OrderFailure;

const MESSAGES: Record<OrderFailureCode, string> = {
  profile_not_found: "No profile exists for this account. Complete your profile first.",
  profile_incomplete: "Add the missing profile fields before checkout.",
  cart_empty: "Your cart is empty.",
  cart_unsafe:
    "Your cart has items that do not meet your dietary or allergy requirements. Remove them before checkout.",
  restaurant_not_found: "Restaurant was not found.",
  restaurant_closed: "This restaurant is currently closed.",
  out_of_city: "This restaurant is outside your profile city.",
  city_reference_unavailable:
    "A delivery estimate is not available for your city right now.",
  budget_exceeded: "This order total exceeds your explicit budget cap.",
  confirmation_invalid: "This confirmation is not valid. Request a new order preview.",
  confirmation_used:
    "This confirmation was already used. Request a new order preview.",
  confirmation_expired: "This confirmation expired. Request a new order preview.",
  confirmation_stale:
    "This order preview is no longer current. Request a new order preview.",
  cart_changed: "Your cart changed after the preview. Request a new order preview.",
  profile_changed:
    "Your profile or dietary restrictions changed after the preview. Request a new order preview.",
  price_changed:
    "A dish price changed after the preview. Request a new order preview.",
  dish_not_found: "A dish in your cart is no longer available. Update your cart.",
  unsafe_dish:
    "A dish no longer meets your dietary or allergy requirements. Update your cart.",
  order_not_found: "Order was not found.",
  cancel_not_allowed: "Orders can be cancelled only before preparation begins.",
  invalid_request: "Check the request fields.",
  unavailable: "Order service is not available. Try again.",
};

function failure(code: OrderFailureCode, details?: OrderFailureDetails): OrderFailure {
  return { ok: false, code, message: MESSAGES[code], ...(details ? { details } : {}) };
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function newConfirmationToken(): string {
  return randomBytes(32).toString("base64url");
}

const HIGH_VALUE_WARNING =
  "This order total is above ₹2,000 and needs a second approval after the first confirmation.";

function mapRejectedCode(code: string): OrderFailureCode {
  switch (code) {
    case "profile_not_found":
      return "profile_not_found";
    case "profile_incomplete":
      return "profile_incomplete";
    case "cart_empty":
      return "cart_empty";
    case "restaurant_not_found":
      return "restaurant_not_found";
    case "restaurant_closed":
      return "restaurant_closed";
    case "out_of_city":
      return "out_of_city";
    case "city_reference_unavailable":
      return "city_reference_unavailable";
    case "budget_exceeded":
      return "budget_exceeded";
    case "confirmation_invalid":
    case "unauthenticated":
      return "confirmation_invalid";
    case "confirmation_used":
      return "confirmation_used";
    case "confirmation_expired":
      return "confirmation_expired";
    case "confirmation_stale":
      return "confirmation_stale";
    case "cart_changed":
      return "cart_changed";
    case "profile_changed":
      return "profile_changed";
    case "price_changed":
      return "price_changed";
    case "dish_not_found":
      return "dish_not_found";
    case "unsafe_dish":
      return "unsafe_dish";
    case "order_not_found":
      return "order_not_found";
    case "cancel_not_allowed":
      return "cancel_not_allowed";
    case "invalid_payload":
    case "invalid_request":
      return "invalid_request";
    default:
      return "unavailable";
  }
}

function isDishSafeForCart(
  dish: DishRecord,
  profile: { diet: Diet; allergens: readonly string[] },
  state: CartState,
): boolean {
  const decision = checkDishSafety(toDishSafety(dish), {
    profile: { diet: profile.diet, allergens: profile.allergens },
    request: { diet: state.requestDiet, allergens: state.requestAllergens },
  });
  if (!decision.safe) {
    return false;
  }
  if (state.requestVegetarianOnly && dish.veg_type !== "veg") {
    return false;
  }
  return true;
}

function sortItems(state: CartState): CartState["items"] {
  return [...state.items].sort((a, b) =>
    a.dishId < b.dishId ? -1 : a.dishId > b.dishId ? 1 : 0,
  );
}

async function loadPreviewContext(
  supabase: SupabaseClient,
  userId: string,
): Promise<
  | {
      ok: true;
      profile: { diet: string; city: string; allergens: readonly string[]; defaultBudgetInr: number | null };
      state: CartState;
      restaurant: RestaurantRecord;
      dishesById: Map<string, DishRecord>;
    }
  | OrderFailure
> {
  const profileResult = await readProfile(supabase, userId);
  if (!profileResult.ok) {
    return failure("unavailable");
  }
  const profile = profileResult.data;
  if (!profile) {
    return failure("profile_not_found");
  }
  const missingFields: string[] = [];
  if (!profile.diet) missingFields.push("diet");
  if (!profile.city || profile.city.trim().length === 0) missingFields.push("city");
  if (missingFields.length > 0 || !profile.diet || !profile.city) {
    return failure("profile_incomplete", { missingFields });
  }

  const stateResult = await readCartState(supabase, userId);
  if (!stateResult.ok) {
    return failure("unavailable");
  }
  const state = stateResult.data;
  if (state.items.length === 0 || !state.restaurantId) {
    return failure("cart_empty");
  }

  const restaurantResult = await getRestaurantById(supabase, state.restaurantId);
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
  if (normalizeCity(restaurant.city) !== normalizeCity(profile.city)) {
    return failure("out_of_city");
  }

  const dishesResult = await listDishesByIds(
    supabase,
    state.items.map((item) => item.dishId),
  );
  if (!dishesResult.ok) {
    return failure("unavailable");
  }
  const dishesById = new Map<string, DishRecord>();
  for (const dish of dishesResult.data) {
    dishesById.set(dish.id, dish);
  }
  for (const item of state.items) {
    const dish = dishesById.get(item.dishId);
    if (!dish || dish.restaurant_id !== restaurant.id) {
      return failure("dish_not_found");
    }
  }

  return {
    ok: true,
    profile: {
      diet: profile.diet,
      city: profile.city,
      allergens: profile.allergens,
      defaultBudgetInr: profile.defaultBudgetInr,
    },
    state,
    restaurant,
    dishesById,
  };
}

export async function previewOrder(
  supabase: SupabaseClient,
  userId: string,
): Promise<OrderResult<PreviewResponse>> {
  const context = await loadPreviewContext(supabase, userId);
  if (!context.ok) {
    return context;
  }
  const { profile, state, restaurant, dishesById } = context;

  const sortedItems = sortItems(state);
  const unsafeDishIds = sortedItems
    .filter((item) => {
      const dish = dishesById.get(item.dishId)!;
      return !isDishSafeForCart(
        dish,
        { diet: profile.diet as Diet, allergens: profile.allergens },
        state,
      );
    })
    .map((item) => item.dishId);
  if (unsafeDishIds.length > 0) {
    return failure("cart_unsafe", { unsafeDishIds });
  }

  const totalUnits = sortedItems.reduce((sum, item) => sum + item.quantity, 0);
  const subtotalInr = sortedItems.reduce(
    (sum, item) => sum + dishesById.get(item.dishId)!.price * item.quantity,
    0,
  );

  if (state.explicitBudgetInr !== null && subtotalInr > state.explicitBudgetInr) {
    return failure("budget_exceeded", {
      capInr: state.explicitBudgetInr,
      totalInr: subtotalInr,
    });
  }

  const cityRestaurants = await listCityRestaurants(supabase, normalizeCity(profile.city));
  if (!cityRestaurants.ok) {
    return failure("unavailable");
  }
  const destination = cityCentroid(cityRestaurants.data);
  if (!destination) {
    return failure("city_reference_unavailable");
  }
  const rawDistance = haversineKm(restaurant, destination);
  const distanceKm = roundDistanceKm(rawDistance);
  const travelMinutes = travelMinutesForDistance(rawDistance);
  const prepMinutes = Math.max(
    ...sortedItems.map((item) => dishesById.get(item.dishId)!.prep_minutes),
  );
  const etaMinutes = prepMinutes + travelMinutes;
  const estimatedDelivery = {
    etaMinutes,
    travelMinutes,
    prepMinutes,
    distanceKm,
    destination: {
      source: "city_centroid" as const,
      approximate: true as const,
      lat: destination.lat,
      lng: destination.lng,
    },
  };

  const highValue = subtotalInr > HIGH_VALUE_THRESHOLD_INR;
  const defaultBudgetExceeded =
    profile.defaultBudgetInr !== null && subtotalInr > profile.defaultBudgetInr;

  const warnings: PreviewResponse["warnings"] = [];
  if (defaultBudgetExceeded) {
    warnings.push({
      code: "default_budget_exceeded",
      message: "Order total is above your default budget.",
    });
  }

  const snapshot: OrderSnapshot = {
    cart_version: state.version,
    restaurant_id: restaurant.id,
    total_units: totalUnits,
    total_inr: subtotalInr,
    profile_diet: profile.diet,
    profile_city_normalized: normalizeCity(profile.city),
    profile_allergens: normalizeAllergenList(profile.allergens),
    request_diet: state.requestDiet,
    request_allergens: normalizeAllergenList(state.requestAllergens),
    request_vegetarian_only: state.requestVegetarianOnly,
    prep_minutes: prepMinutes,
    travel_minutes: travelMinutes,
    eta_minutes: etaMinutes,
    distance_km: distanceKm,
    destination: estimatedDelivery.destination,
    items: sortedItems.map((item) => {
      const dish = dishesById.get(item.dishId)!;
      return {
        dish_id: dish.id,
        quantity: item.quantity,
        unit_price_inr: dish.price,
        line_total_inr: dish.price * item.quantity,
        prep_minutes: dish.prep_minutes,
      };
    }),
  };

  const confirmationId = newConfirmationToken();
  const stored = await createOrderConfirmation(supabase, {
    tokenHash: sha256(confirmationId),
    cartVersion: state.version,
    snapshot,
  });
  if (!stored.ok) {
    if (stored.reason === "rejected") {
      return failure(mapRejectedCode(stored.code));
    }
    return failure("unavailable");
  }
  if (stored.totalInr !== subtotalInr) {
    return failure("price_changed");
  }

  const preview: PreviewResponse = {
    confirmationId,
    expiresAt: stored.expiresAt,
    cartVersion: state.version,
    restaurant: { id: restaurant.id, name: restaurant.name },
    items: sortedItems.map((item) => {
      const dish = dishesById.get(item.dishId)!;
      return {
        dishId: dish.id,
        name: dish.name,
        vegType: dish.veg_type,
        jainFriendly: dish.jain_friendly,
        spiceLevel: dish.spice_level,
        allergens: [...dish.allergens],
        quantity: item.quantity,
        unitPriceInr: dish.price,
        lineTotalInr: dish.price * item.quantity,
        prepMinutes: dish.prep_minutes,
      };
    }),
    totalUnits,
    subtotalInr,
    totalInr: subtotalInr,
    currency: "INR",
    budget: {
      explicitHardCapInr: state.explicitBudgetInr,
      storedDefaultBudgetInr: profile.defaultBudgetInr,
      defaultBudgetExceeded,
      explicitCapExceeded: false,
    },
    warnings,
    estimatedDelivery,
    approval: {
      required: highValue,
      thresholdInr: HIGH_VALUE_THRESHOLD_INR,
      warning: highValue ? HIGH_VALUE_WARNING : null,
    },
  };

  const parsed = previewResponseSchema.safeParse(preview);
  if (!parsed.success) {
    return failure("unavailable");
  }
  return { ok: true, data: parsed.data };
}

export async function placeOrder(
  supabase: SupabaseClient,
  userId: string,
  input: PlaceOrderInput,
): Promise<OrderResult<PlaceOrderResponse>> {
  const parsedInput = placeOrderInputSchema.safeParse(input);
  if (!parsedInput.success) {
    return failure("invalid_request");
  }
  const tokenHash = sha256(parsedInput.data.confirmationId);
  const newChallengeToken = newConfirmationToken();
  const newChallengeHash = sha256(newChallengeToken);

  const result = await placeOrderRpc(supabase, {
    tokenHash,
    newChallengeHash,
  });
  if (!result.ok) {
    if (result.reason === "rejected") {
      return failure(mapRejectedCode(result.code));
    }
    return failure("unavailable");
  }

  if (result.data.status === "confirmation_required") {
    const response: PlaceOrderResponse = {
      ...result.data,
      confirmationId: newChallengeToken,
    };
    const parsed = placeOrderResponseSchema.safeParse(response);
    if (!parsed.success) {
      return failure("unavailable");
    }
    return { ok: true, data: parsed.data };
  }

  const parsed = placeOrderResponseSchema.safeParse(result.data);
  if (!parsed.success) {
    return failure("unavailable");
  }
  return { ok: true, data: parsed.data };
}

export async function trackOrder(
  supabase: SupabaseClient,
  userId: string,
  orderId: string,
): Promise<OrderResult<Order>> {
  const parsedId = orderIdSchema.safeParse(orderId);
  if (!parsedId.success) {
    return failure("invalid_request");
  }
  const result = await getOrderRpc(supabase, parsedId.data);
  if (!result.ok) {
    if (result.reason === "rejected") {
      return failure(mapRejectedCode(result.code));
    }
    return failure("unavailable");
  }
  return { ok: true, data: result.order };
}

export async function listOrders(
  supabase: SupabaseClient,
  userId: string,
): Promise<OrderResult<OrderSummary[]>> {
  void userId;
  const result = await listOrdersRpc(supabase);
  if (!result.ok) {
    if (result.reason === "rejected") {
      return failure(mapRejectedCode(result.code));
    }
    return failure("unavailable");
  }
  return { ok: true, data: result.orders };
}

export async function cancelOrder(
  supabase: SupabaseClient,
  userId: string,
  orderId: string,
): Promise<OrderResult<CancelOrderResponse>> {
  void userId;
  const parsedId = orderIdSchema.safeParse(orderId);
  if (!parsedId.success) {
    return failure("invalid_request");
  }
  const result = await cancelOrderRpc(supabase, parsedId.data);
  if (!result.ok) {
    if (result.reason === "rejected") {
      return failure(mapRejectedCode(result.code));
    }
    return failure("unavailable");
  }
  const response = cancelOrderResponseSchema.safeParse({
    order: result.order,
    alreadyCancelled: result.alreadyCancelled,
  });
  if (!response.success) {
    return failure("unavailable");
  }
  return { ok: true, data: response.data };
}
