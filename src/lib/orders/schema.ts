import { z } from "zod";
import { allergenLabelSchema, vegTypeSchema } from "@/lib/catalogue/schema";
import { cartBudgetSchema, cartWarningSchema, MAX_LINE_QUANTITY } from "@/lib/cart/schema";

// Shared order contracts for preview, placement, tracking, listing and
// cancellation. All money values are integer INR.

export const HIGH_VALUE_THRESHOLD_INR = 2000;
export const CONFIRMATION_TTL_SECONDS = 300;
export const ORDER_TIMELINE_MINUTES = {
  accepted: 2,
  preparing: 5,
  outForDelivery: 15,
  delivered: 30,
} as const;

export const ORDER_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

// Opaque server token: 32 random bytes encoded as base64url (43 chars).
export const confirmationTokenSchema = z
  .string()
  .min(20, "Confirmation id is required.")
  .max(128, "Confirmation id is too long.")
  .regex(/^[A-Za-z0-9_-]+$/, "Use a valid confirmation id.");

export const orderIdSchema = z.uuid("Use a valid order id.");

export const placeOrderInputSchema = z.strictObject({
  confirmationId: confirmationTokenSchema,
});

export type PlaceOrderInput = z.output<typeof placeOrderInputSchema>;

export const orderItemSchema = z.strictObject({
  dishId: z.string().min(1),
  name: z.string().min(1),
  vegType: vegTypeSchema,
  jainFriendly: z.boolean(),
  allergens: z.array(allergenLabelSchema),
  quantity: z.number().int().min(1).max(MAX_LINE_QUANTITY),
  unitPriceInr: z.number().int().min(1),
  lineTotalInr: z.number().int().min(1),
  prepMinutes: z.number().int().min(0),
});
export type OrderItem = z.output<typeof orderItemSchema>;

export const orderRestaurantSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
});

export const orderDestinationSchema = z.strictObject({
  source: z.literal("city_centroid"),
  approximate: z.literal(true),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const orderEstimatedDeliverySchema = z.strictObject({
  etaMinutes: z.number().int().min(0),
  travelMinutes: z.number().int().min(0),
  prepMinutes: z.number().int().min(0),
  distanceKm: z.number().min(0),
  destination: orderDestinationSchema,
});

export const orderTimelineSchema = z.strictObject({
  placedAt: z.string().min(1),
  acceptedAt: z.string().min(1),
  preparingAt: z.string().min(1),
  outForDeliveryAt: z.string().min(1),
  deliveredAt: z.string().min(1),
  cancelledAt: z.string().min(1).nullable(),
  nextTransitionAt: z.string().min(1).nullable(),
});

export const orderSchema = z
  .strictObject({
    id: orderIdSchema,
    restaurant: orderRestaurantSchema,
    status: z.enum(ORDER_STATUSES),
    totalUnits: z.number().int().min(1),
    subtotalInr: z.number().int().min(1),
    totalInr: z.number().int().min(1),
    currency: z.literal("INR"),
    highValue: z.boolean(),
    secondApprovalRequired: z.boolean(),
    secondApprovalUsed: z.boolean(),
    estimatedDelivery: orderEstimatedDeliverySchema,
    timeline: orderTimelineSchema,
    items: z.array(orderItemSchema).min(1),
  })
  .refine((order) => order.totalInr === order.subtotalInr, {
    message: "Order totals must match.",
  })
  .refine(
    (order) =>
      order.totalUnits === order.items.reduce((sum, item) => sum + item.quantity, 0) &&
      order.totalInr === order.items.reduce((sum, item) => sum + item.lineTotalInr, 0),
    { message: "Order lines must match the order totals." },
  );
export type Order = z.output<typeof orderSchema>;

export const orderSummarySchema = z.strictObject({
  id: orderIdSchema,
  restaurant: orderRestaurantSchema,
  status: z.enum(ORDER_STATUSES),
  totalUnits: z.number().int().min(1),
  totalInr: z.number().int().min(1),
  currency: z.literal("INR"),
  placedAt: z.string().min(1),
  nextTransitionAt: z.string().min(1).nullable(),
});
export type OrderSummary = z.output<typeof orderSummarySchema>;

export const previewItemSchema = z.strictObject({
  dishId: z.string().min(1),
  name: z.string().min(1),
  vegType: vegTypeSchema,
  jainFriendly: z.boolean(),
  spiceLevel: z.number().int().min(0).max(5),
  allergens: z.array(allergenLabelSchema),
  quantity: z.number().int().min(1).max(MAX_LINE_QUANTITY),
  unitPriceInr: z.number().int().min(1),
  lineTotalInr: z.number().int().min(1),
  prepMinutes: z.number().int().min(0),
});
export type PreviewItem = z.output<typeof previewItemSchema>;

export const previewApprovalSchema = z.strictObject({
  required: z.boolean(),
  thresholdInr: z.literal(HIGH_VALUE_THRESHOLD_INR),
  warning: z.string().min(1).nullable(),
});

export const previewResponseSchema = z.strictObject({
  confirmationId: confirmationTokenSchema,
  expiresAt: z.string().min(1),
  cartVersion: z.number().int().min(1),
  restaurant: orderRestaurantSchema,
  items: z.array(previewItemSchema).min(1),
  totalUnits: z.number().int().min(1),
  subtotalInr: z.number().int().min(1),
  totalInr: z.number().int().min(1),
  currency: z.literal("INR"),
  budget: cartBudgetSchema,
  warnings: z.array(cartWarningSchema),
  estimatedDelivery: orderEstimatedDeliverySchema,
  approval: previewApprovalSchema,
});
export type PreviewResponse = z.output<typeof previewResponseSchema>;

export const placedOrderResponseSchema = z.strictObject({
  status: z.literal("placed"),
  order: orderSchema,
});

export const secondApprovalResponseSchema = z.strictObject({
  status: z.literal("confirmation_required"),
  confirmationId: confirmationTokenSchema,
  expiresAt: z.string().min(1),
  totalInr: z.number().int().min(1),
  currency: z.literal("INR"),
  approval: previewApprovalSchema,
  message: z.string().min(1),
});

export const placeOrderResponseSchema = z.discriminatedUnion("status", [
  placedOrderResponseSchema,
  secondApprovalResponseSchema,
]);
export type PlaceOrderResponse = z.output<typeof placeOrderResponseSchema>;

export const cancelOrderResponseSchema = z.strictObject({
  order: orderSchema,
  alreadyCancelled: z.boolean(),
});
export type CancelOrderResponse = z.output<typeof cancelOrderResponseSchema>;

export const listOrdersResponseSchema = z.strictObject({
  orders: z.array(orderSummarySchema),
});
