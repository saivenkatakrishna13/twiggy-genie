import { z } from "zod";
import { allergensSchema, budgetSchema, dietSchema } from "@/lib/profile/schema";
import {
  allergenLabelSchema,
  vegTypeSchema,
} from "@/lib/catalogue/schema";
import {
  dishIdSchema,
  expectedVersionSchema,
  idempotencyKeySchema,
  quantitySchema,
} from "@/lib/cart/schema";
import type {
  CartMutationResponse,
  CartView,
} from "@/lib/cart/schema";
import type {
  DishOutput,
  MenuResponse,
  SearchResponse,
} from "@/lib/catalogue/api-schema";
import {
  confirmationTokenSchema,
  orderIdSchema,
} from "@/lib/orders/schema";
import type {
  CancelOrderResponse,
  Order,
  PlaceOrderResponse,
  PreviewResponse,
} from "@/lib/orders/schema";

// Wire contracts for the eight MCP tools. Inputs are strict strict objects
// with snake_case fields. No owner id, price, discount or trusted state is
// accepted. Outputs are compact snake_case views of the commerce services.

const MAX_TEXT_LENGTH = 100;
const MAX_PRICE_INR = 100_000;

const trimmedText = z.string().trim().min(1).max(MAX_TEXT_LENGTH);
const integerRange = (min: number, max: number) =>
  z.number().int().min(min).max(max);

const baseSearchFields = {
  q: trimmedText.optional(),
  diet: dietSchema.optional(),
  vegetarian_only: z.boolean().optional(),
  exclude_allergens: allergensSchema.optional(),
  min_price_inr: integerRange(1, MAX_PRICE_INR).optional(),
  max_price_inr: integerRange(1, MAX_PRICE_INR).optional(),
  min_spice_level: integerRange(0, 5).optional(),
  max_eta_minutes: integerRange(0, 1000).optional(),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
  page: integerRange(1, 10_000).optional(),
};

function pairedCoordinates(
  value: { lat?: number; lng?: number },
  ctx: z.RefinementCtx,
) {
  if (value.lat !== undefined && value.lng === undefined) {
    ctx.addIssue({ code: "custom", path: ["lng"], message: "Provide lng with lat." });
  }
  if (value.lng !== undefined && value.lat === undefined) {
    ctx.addIssue({ code: "custom", path: ["lat"], message: "Provide lat with lng." });
  }
}

function priceRange(
  value: { min_price_inr?: number; max_price_inr?: number },
  ctx: z.RefinementCtx,
) {
  if (
    value.min_price_inr !== undefined &&
    value.max_price_inr !== undefined &&
    value.min_price_inr > value.max_price_inr
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["min_price_inr"],
      message: "min_price_inr must not be greater than max_price_inr.",
    });
  }
}

export const searchRestaurantsInputSchema = z
  .strictObject({
    ...baseSearchFields,
    cuisine: trimmedText.optional(),
    min_rating: z.number().finite().min(0).max(5).optional(),
    page_size: integerRange(1, 20).optional(),
  })
  .superRefine((value, ctx) => {
    pairedCoordinates(value, ctx);
    priceRange(value, ctx);
  });
export type SearchRestaurantsInput = z.output<typeof searchRestaurantsInputSchema>;

export const getMenuInputSchema = z
  .strictObject({
    restaurant_id: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .regex(/^[A-Za-z0-9_-]+$/, "Use a valid restaurant id."),
    ...baseSearchFields,
    page_size: integerRange(1, 50).optional(),
  })
  .superRefine((value, ctx) => {
    pairedCoordinates(value, ctx);
    priceRange(value, ctx);
  });
export type GetMenuInput = z.output<typeof getMenuInputSchema>;

export const addToCartToolInputSchema = z
  .strictObject({
    dish_id: dishIdSchema,
    quantity: quantitySchema.optional(),
    mode: z.enum(["add", "swap", "set_quantity", "remove"]).optional(),
    expected_version: expectedVersionSchema.optional(),
    idempotency_key: idempotencyKeySchema.optional(),
    restrictions: z
      .strictObject({
        diet: dietSchema.optional(),
        exclude_allergens: allergensSchema.optional(),
        vegetarian_only: z.boolean().optional(),
      })
      .optional(),
    explicit_budget_inr: budgetSchema.nullable().optional(),
  })
  .superRefine((value, ctx) => {
    const mode = value.mode ?? "add";
    if (mode === "set_quantity" && value.quantity === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["quantity"],
        message: "quantity is required when mode is set_quantity.",
      });
    }
    if (mode === "remove" && value.quantity !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["quantity"],
        message: "quantity is not used when mode is remove.",
      });
    }
  });
export type AddToCartToolInput = z.output<typeof addToCartToolInputSchema>;

export const emptyInputSchema = z.strictObject({});

export const placeOrderToolInputSchema = z.strictObject({
  confirmation_id: confirmationTokenSchema,
});
export type PlaceOrderToolInput = z.output<typeof placeOrderToolInputSchema>;

export const orderIdInputSchema = z.strictObject({
  order_id: orderIdSchema,
});
export type OrderIdInput = z.output<typeof orderIdInputSchema>;

// ---------- Output schemas (snake_case wire format) ----------

export const destinationOutputSchema = z.strictObject({
  source: z.enum(["coordinates", "city_centroid"]),
  approximate: z.boolean(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const budgetOutputSchema = z.strictObject({
  explicit_max_price_inr: z.number().int().min(1).nullable(),
  stored_default_budget_inr: z.number().int().min(1).nullable(),
  effective_max_price_inr: z.number().int().min(1).nullable(),
});

export const pageOutputSchema = z.strictObject({
  page: z.number().int().min(1),
  page_size: z.number().int().min(1),
  total: z.number().int().min(0),
  total_pages: z.number().int().min(0),
  has_next_page: z.boolean(),
});

export const dishToolSchema = z.strictObject({
  id: z.string().min(1),
  restaurant_id: z.string().min(1),
  name: z.string().min(1),
  veg_type: vegTypeSchema,
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(allergenLabelSchema),
  price_inr: z.number().int().min(1),
  prep_minutes: z.number().int().min(0),
  rating: z.number().min(0).max(5),
  eta_minutes: z.number().int().min(0),
});

export const restaurantSummarySchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  rating: z.number().min(0).max(5),
  price_band: z.number().int().min(1).max(4),
  is_open: z.boolean(),
  open_hours: z.string().min(1),
});

export const searchResultSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  rating: z.number().min(0).max(5),
  price_band: z.number().int().min(1).max(4),
  is_open: z.literal(true),
  open_hours: z.string().min(1),
  distance_km: z.number().min(0),
  eta_minutes: z.number().int().min(0),
  matching_dish_count: z.number().int().min(1),
  min_price_inr: z.number().int().min(1),
  max_price_inr: z.number().int().min(1),
  sample_dishes: z.array(dishToolSchema).min(1).max(5),
});

export const searchRestaurantsOutputSchema = z.strictObject({
  city: z.string().min(1),
  destination: destinationOutputSchema.nullable(),
  budget: budgetOutputSchema,
  results: z.array(searchResultSchema),
  page: pageOutputSchema,
});

export const getMenuOutputSchema = z.strictObject({
  restaurant: restaurantSummarySchema,
  status: z.enum(["open", "closed"]),
  orderable: z.boolean(),
  message: z.string().min(1),
  destination: destinationOutputSchema,
  budget: budgetOutputSchema,
  dishes: z.array(dishToolSchema),
  page: pageOutputSchema,
});

export const cartItemOutputSchema = z.strictObject({
  dish_id: z.string().min(1),
  restaurant_id: z.string().min(1),
  name: z.string().min(1),
  veg_type: vegTypeSchema,
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(allergenLabelSchema),
  unit_price_inr: z.number().int().min(1),
  quantity: z.number().int().min(1).max(99),
  line_total_inr: z.number().int().min(1),
  prep_minutes: z.number().int().min(0),
  rating: z.number().min(0).max(5),
  safe: z.boolean(),
  safety_reason: z
    .enum(["DIET_MISMATCH", "ALLERGEN_CONFLICT", "PROFILE_INCOMPLETE", "SAFETY_DATA_MISSING"])
    .nullable(),
});

export const cartWarningOutputSchema = z.strictObject({
  code: z.enum([
    "restaurant_closed",
    "outside_profile_city",
    "default_budget_exceeded",
    "explicit_cap_exceeded",
  ]),
  message: z.string().min(1),
});

export const cartOutputSchema = z.strictObject({
  version: z.number().int().min(0),
  restaurant: restaurantSummarySchema.nullable(),
  items: z.array(cartItemOutputSchema),
  total_units: z.number().int().min(0),
  subtotal_inr: z.number().int().min(0),
  total_inr: z.number().int().min(0),
  currency: z.literal("INR"),
  all_items_safe: z.boolean(),
  warnings: z.array(cartWarningOutputSchema),
  budget: z.strictObject({
    explicit_hard_cap_inr: z.number().int().min(1).nullable(),
    stored_default_budget_inr: z.number().int().min(1).nullable(),
    default_budget_exceeded: z.boolean(),
    explicit_cap_exceeded: z.boolean(),
  }),
  restrictions: z.strictObject({
    diet: dietSchema.nullable(),
    allergens: z.array(z.string()),
    vegetarian_only: z.boolean(),
  }),
});

export const viewCartOutputSchema = z.strictObject({
  cart: cartOutputSchema,
});

export const addToCartOutputSchema = z.strictObject({
  replayed: z.boolean(),
  cart: cartOutputSchema,
});

export const previewItemOutputSchema = z.strictObject({
  dish_id: z.string().min(1),
  name: z.string().min(1),
  veg_type: vegTypeSchema,
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(allergenLabelSchema),
  quantity: z.number().int().min(1).max(99),
  unit_price_inr: z.number().int().min(1),
  line_total_inr: z.number().int().min(1),
  prep_minutes: z.number().int().min(0),
});

export const estimatedDeliveryOutputSchema = z.strictObject({
  eta_minutes: z.number().int().min(0),
  travel_minutes: z.number().int().min(0),
  prep_minutes: z.number().int().min(0),
  distance_km: z.number().min(0),
  destination: destinationOutputSchema,
});

export const approvalOutputSchema = z.strictObject({
  required: z.boolean(),
  threshold_inr: z.number().int().min(1),
  warning: z.string().min(1).nullable(),
});

export const previewOrderOutputSchema = z.strictObject({
  confirmation_id: confirmationTokenSchema,
  expires_at: z.string().min(1),
  cart_version: z.number().int().min(1),
  restaurant: z.strictObject({
    id: z.string().min(1),
    name: z.string().min(1),
  }),
  items: z.array(previewItemOutputSchema).min(1),
  total_units: z.number().int().min(1),
  subtotal_inr: z.number().int().min(1),
  total_inr: z.number().int().min(1),
  currency: z.literal("INR"),
  budget: z.strictObject({
    explicit_hard_cap_inr: z.number().int().min(1).nullable(),
    stored_default_budget_inr: z.number().int().min(1).nullable(),
    default_budget_exceeded: z.boolean(),
    explicit_cap_exceeded: z.boolean(),
  }),
  warnings: z.array(cartWarningOutputSchema),
  estimated_delivery: estimatedDeliveryOutputSchema,
  approval: approvalOutputSchema,
});

export const orderItemOutputSchema = z.strictObject({
  dish_id: z.string().min(1),
  name: z.string().min(1),
  veg_type: vegTypeSchema,
  jain_friendly: z.boolean(),
  allergens: z.array(allergenLabelSchema),
  quantity: z.number().int().min(1).max(99),
  unit_price_inr: z.number().int().min(1),
  line_total_inr: z.number().int().min(1),
  prep_minutes: z.number().int().min(0),
});

export const orderTimelineOutputSchema = z.strictObject({
  placed_at: z.string().min(1),
  accepted_at: z.string().min(1),
  preparing_at: z.string().min(1),
  out_for_delivery_at: z.string().min(1),
  delivered_at: z.string().min(1),
  cancelled_at: z.string().min(1).nullable(),
  next_transition_at: z.string().min(1).nullable(),
});

export const orderOutputSchema = z.strictObject({
  id: orderIdSchema,
  restaurant: z.strictObject({
    id: z.string().min(1),
    name: z.string().min(1),
  }),
  status: z.enum([
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "CANCELLED",
  ]),
  total_units: z.number().int().min(1),
  subtotal_inr: z.number().int().min(1),
  total_inr: z.number().int().min(1),
  currency: z.literal("INR"),
  high_value: z.boolean(),
  second_approval_required: z.boolean(),
  second_approval_used: z.boolean(),
  estimated_delivery: estimatedDeliveryOutputSchema,
  timeline: orderTimelineOutputSchema,
  items: z.array(orderItemOutputSchema).min(1),
});

// The MCP SDK validates tool output schemas as object schemas, so the placed
// and second-approval shapes share one strict object with optional fields.
export const placeOrderOutputSchema = z.strictObject({
  status: z.enum(["placed", "confirmation_required"]),
  order: orderOutputSchema.optional(),
  confirmation_id: confirmationTokenSchema.optional(),
  expires_at: z.string().min(1).optional(),
  total_inr: z.number().int().min(1).optional(),
  currency: z.literal("INR").optional(),
  approval: approvalOutputSchema.optional(),
  message: z.string().min(1).optional(),
});

export const cancelOrderOutputSchema = z.strictObject({
  order: orderOutputSchema,
  already_cancelled: z.boolean(),
});

// ---------- Mappers from service types to wire types ----------

function mapDish(dish: DishOutput) {
  return {
    id: dish.id,
    restaurant_id: dish.restaurantId,
    name: dish.name,
    veg_type: dish.vegType,
    jain_friendly: dish.jainFriendly,
    spice_level: dish.spiceLevel,
    allergens: [...dish.allergens],
    price_inr: dish.priceInr,
    prep_minutes: dish.prepMinutes,
    rating: dish.rating,
    eta_minutes: dish.etaMinutes,
  };
}

function mapRestaurant(restaurant: CartView["restaurant"]) {
  if (!restaurant) {
    return null;
  }
  return {
    id: restaurant.id,
    name: restaurant.name,
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    rating: restaurant.rating,
    price_band: restaurant.priceBand,
    is_open: restaurant.isOpen,
    open_hours: restaurant.openHours,
  };
}

function mapDestination(destination: {
  source: "coordinates" | "city_centroid";
  approximate: boolean;
  lat: number;
  lng: number;
}) {
  return {
    source: destination.source,
    approximate: destination.approximate,
    lat: destination.lat,
    lng: destination.lng,
  };
}

function mapBudget(budget: {
  explicitMaxPriceInr: number | null;
  storedDefaultBudgetInr: number | null;
  effectiveMaxPriceInr: number | null;
}) {
  return {
    explicit_max_price_inr: budget.explicitMaxPriceInr,
    stored_default_budget_inr: budget.storedDefaultBudgetInr,
    effective_max_price_inr: budget.effectiveMaxPriceInr,
  };
}

function mapPage(page: {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
}) {
  return {
    page: page.page,
    page_size: page.pageSize,
    total: page.total,
    total_pages: page.totalPages,
    has_next_page: page.hasNextPage,
  };
}

export function mapSearchResponse(response: SearchResponse) {
  return {
    city: response.city,
    destination: response.destination ? mapDestination(response.destination) : null,
    budget: mapBudget(response.budget),
    results: response.results.map((result) => ({
      id: result.id,
      name: result.name,
      city: result.city,
      cuisine: result.cuisine,
      rating: result.rating,
      price_band: result.priceBand,
      is_open: result.isOpen,
      open_hours: result.openHours,
      distance_km: result.distanceKm,
      eta_minutes: result.etaMinutes,
      matching_dish_count: result.matchingDishCount,
      min_price_inr: result.minPriceInr,
      max_price_inr: result.maxPriceInr,
      sample_dishes: result.sampleDishes.map(mapDish),
    })),
    page: mapPage(response.page),
  };
}

export function mapMenuResponse(response: MenuResponse) {
  return {
    restaurant: {
      id: response.restaurant.id,
      name: response.restaurant.name,
      city: response.restaurant.city,
      cuisine: response.restaurant.cuisine,
      rating: response.restaurant.rating,
      price_band: response.restaurant.priceBand,
      is_open: response.restaurant.isOpen,
      open_hours: response.restaurant.openHours,
    },
    status: response.status,
    orderable: response.orderable,
    message: response.message,
    destination: mapDestination(response.destination),
    budget: mapBudget(response.budget),
    dishes: response.dishes.map(mapDish),
    page: mapPage(response.page),
  };
}

export function mapCartView(cart: CartView) {
  return {
    version: cart.version,
    restaurant: mapRestaurant(cart.restaurant),
    items: cart.items.map((item) => ({
      dish_id: item.dishId,
      restaurant_id: item.restaurantId,
      name: item.name,
      veg_type: item.vegType,
      jain_friendly: item.jainFriendly,
      spice_level: item.spiceLevel,
      allergens: [...item.allergens],
      unit_price_inr: item.unitPriceInr,
      quantity: item.quantity,
      line_total_inr: item.lineTotalInr,
      prep_minutes: item.prepMinutes,
      rating: item.rating,
      safe: item.safe,
      safety_reason: item.safetyReason,
    })),
    total_units: cart.totalUnits,
    subtotal_inr: cart.subtotalInr,
    total_inr: cart.totalInr,
    currency: cart.currency,
    all_items_safe: cart.allItemsSafe,
    warnings: cart.warnings.map((warning) => ({ code: warning.code, message: warning.message })),
    budget: {
      explicit_hard_cap_inr: cart.budget.explicitHardCapInr,
      stored_default_budget_inr: cart.budget.storedDefaultBudgetInr,
      default_budget_exceeded: cart.budget.defaultBudgetExceeded,
      explicit_cap_exceeded: cart.budget.explicitCapExceeded,
    },
    restrictions: {
      diet: cart.restrictions.diet,
      allergens: [...cart.restrictions.allergens],
      vegetarian_only: cart.restrictions.vegetarianOnly,
    },
  };
}

export function mapCartMutationResponse(response: CartMutationResponse) {
  return {
    replayed: response.replayed,
    cart: mapCartView(response.cart),
  };
}

function mapEstimatedDelivery(delivery: {
  etaMinutes: number;
  travelMinutes: number;
  prepMinutes: number;
  distanceKm: number;
  destination: {
    source: "city_centroid";
    approximate: true;
    lat: number;
    lng: number;
  };
}) {
  return {
    eta_minutes: delivery.etaMinutes,
    travel_minutes: delivery.travelMinutes,
    prep_minutes: delivery.prepMinutes,
    distance_km: delivery.distanceKm,
    destination: mapDestination(delivery.destination),
  };
}

export function mapPreviewResponse(preview: PreviewResponse) {
  return {
    confirmation_id: preview.confirmationId,
    expires_at: preview.expiresAt,
    cart_version: preview.cartVersion,
    restaurant: { id: preview.restaurant.id, name: preview.restaurant.name },
    items: preview.items.map((item) => ({
      dish_id: item.dishId,
      name: item.name,
      veg_type: item.vegType,
      jain_friendly: item.jainFriendly,
      spice_level: item.spiceLevel,
      allergens: [...item.allergens],
      quantity: item.quantity,
      unit_price_inr: item.unitPriceInr,
      line_total_inr: item.lineTotalInr,
      prep_minutes: item.prepMinutes,
    })),
    total_units: preview.totalUnits,
    subtotal_inr: preview.subtotalInr,
    total_inr: preview.totalInr,
    currency: preview.currency,
    budget: {
      explicit_hard_cap_inr: preview.budget.explicitHardCapInr,
      stored_default_budget_inr: preview.budget.storedDefaultBudgetInr,
      default_budget_exceeded: preview.budget.defaultBudgetExceeded,
      explicit_cap_exceeded: preview.budget.explicitCapExceeded,
    },
    warnings: preview.warnings.map((warning) => ({
      code: warning.code,
      message: warning.message,
    })),
    estimated_delivery: mapEstimatedDelivery(preview.estimatedDelivery),
    approval: {
      required: preview.approval.required,
      threshold_inr: preview.approval.thresholdInr,
      warning: preview.approval.warning,
    },
  };
}

export function mapOrder(order: Order) {
  return {
    id: order.id,
    restaurant: { id: order.restaurant.id, name: order.restaurant.name },
    status: order.status,
    total_units: order.totalUnits,
    subtotal_inr: order.subtotalInr,
    total_inr: order.totalInr,
    currency: order.currency,
    high_value: order.highValue,
    second_approval_required: order.secondApprovalRequired,
    second_approval_used: order.secondApprovalUsed,
    estimated_delivery: {
      eta_minutes: order.estimatedDelivery.etaMinutes,
      travel_minutes: order.estimatedDelivery.travelMinutes,
      prep_minutes: order.estimatedDelivery.prepMinutes,
      distance_km: order.estimatedDelivery.distanceKm,
      destination: mapDestination(order.estimatedDelivery.destination),
    },
    timeline: {
      placed_at: order.timeline.placedAt,
      accepted_at: order.timeline.acceptedAt,
      preparing_at: order.timeline.preparingAt,
      out_for_delivery_at: order.timeline.outForDeliveryAt,
      delivered_at: order.timeline.deliveredAt,
      cancelled_at: order.timeline.cancelledAt,
      next_transition_at: order.timeline.nextTransitionAt,
    },
    items: order.items.map((item) => ({
      dish_id: item.dishId,
      name: item.name,
      veg_type: item.vegType,
      jain_friendly: item.jainFriendly,
      allergens: [...item.allergens],
      quantity: item.quantity,
      unit_price_inr: item.unitPriceInr,
      line_total_inr: item.lineTotalInr,
      prep_minutes: item.prepMinutes,
    })),
  };
}

export function mapPlaceOrderResponse(response: PlaceOrderResponse) {
  if (response.status === "placed") {
    return { status: "placed" as const, order: mapOrder(response.order) };
  }
  return {
    status: "confirmation_required" as const,
    confirmation_id: response.confirmationId,
    expires_at: response.expiresAt,
    total_inr: response.totalInr,
    currency: response.currency,
    approval: {
      required: response.approval.required,
      threshold_inr: response.approval.thresholdInr,
      warning: response.approval.warning,
    },
    message: response.message,
  };
}

export function mapCancelOrderResponse(response: CancelOrderResponse) {
  return {
    order: mapOrder(response.order),
    already_cancelled: response.alreadyCancelled,
  };
}
