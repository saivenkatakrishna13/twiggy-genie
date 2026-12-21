import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  orderSchema,
  orderSummarySchema,
  type Order,
  type OrderSummary,
  type PlaceOrderResponse,
} from "./schema";

// Data boundary for orders. All reads and writes use narrow security-definer
// RPCs. Raw database errors and tokens are never logged.

export type OrderSnapshot = {
  cart_version: number;
  restaurant_id: string;
  total_units: number;
  total_inr: number;
  profile_diet: string;
  profile_city_normalized: string;
  profile_allergens: string[];
  request_diet: string | null;
  request_allergens: string[];
  request_vegetarian_only: boolean;
  prep_minutes: number;
  travel_minutes: number;
  eta_minutes: number;
  distance_km: number;
  destination: {
    source: "city_centroid";
    approximate: true;
    lat: number;
    lng: number;
  };
  items: {
    dish_id: string;
    quantity: number;
    unit_price_inr: number;
    line_total_inr: number;
    prep_minutes: number;
  }[];
};

export type CreateConfirmationResult =
  | { ok: true; expiresAt: string; totalInr: number }
  | { ok: false; reason: "rejected"; code: string }
  | { ok: false; reason: "unavailable" };

export type PlaceOrderStoreResult =
  | { ok: true; data: PlaceOrderResponse }
  | { ok: false; reason: "rejected"; code: string }
  | { ok: false; reason: "unavailable" };

export type GetOrderStoreResult =
  | { ok: true; order: Order }
  | { ok: false; reason: "rejected"; code: string }
  | { ok: false; reason: "unavailable" };

export type ListOrdersStoreResult =
  | { ok: true; orders: OrderSummary[] }
  | { ok: false; reason: "rejected"; code: string }
  | { ok: false; reason: "unavailable" };

export type CancelOrderStoreResult =
  | { ok: true; order: Order; alreadyCancelled: boolean }
  | { ok: false; reason: "rejected"; code: string }
  | { ok: false; reason: "unavailable" };

function logOrderError(operation: string, code: string | undefined): void {
  console.error(`Orders ${operation} failed`, { code: code ?? "unknown" });
}

function parseRejected(data: unknown): { ok: false; reason: "rejected"; code: string } | null {
  const parsed = z
    .object({ ok: z.literal(false), code: z.string().min(1) })
    .safeParse(data);
  if (!parsed.success) {
    return null;
  }
  return { ok: false, reason: "rejected", code: parsed.data.code };
}

const confirmationResultSchema = z.object({
  ok: z.literal(true),
  expires_at: z.string().min(1),
  total_inr: z.number().int().min(1),
});

export async function createOrderConfirmation(
  supabase: SupabaseClient,
  request: { tokenHash: string; cartVersion: number; snapshot: OrderSnapshot },
): Promise<CreateConfirmationResult> {
  try {
    const { data, error } = await supabase.rpc("create_order_confirmation", {
      p_token_hash: request.tokenHash,
      p_cart_version: request.cartVersion,
      p_snapshot: request.snapshot,
    });
    if (error) {
      logOrderError("confirmation", error.code);
      return { ok: false, reason: "unavailable" };
    }
    const rejected = parseRejected(data);
    if (rejected) {
      return rejected;
    }
    const parsed = confirmationResultSchema.safeParse(data);
    if (!parsed.success) {
      logOrderError("confirmation", "unexpected_result");
      return { ok: false, reason: "unavailable" };
    }
    return {
      ok: true,
      expiresAt: parsed.data.expires_at,
      totalInr: parsed.data.total_inr,
    };
  } catch {
    logOrderError("confirmation", "exception");
    return { ok: false, reason: "unavailable" };
  }
}

const secondApprovalRawSchema = z.object({
  ok: z.literal(true),
  status: z.literal("confirmation_required"),
  total_inr: z.number().int().min(1),
  expires_at: z.string().min(1),
});

const placedRawSchema = z.object({
  ok: z.literal(true),
  status: z.literal("placed"),
  order: orderSchema,
});

export async function placeOrderRpc(
  supabase: SupabaseClient,
  request: { tokenHash: string; newChallengeHash: string },
): Promise<PlaceOrderStoreResult> {
  try {
    const { data, error } = await supabase.rpc("place_order", {
      p_token_hash: request.tokenHash,
      p_new_challenge_hash: request.newChallengeHash,
    });
    if (error) {
      logOrderError("place", error.code);
      return { ok: false, reason: "unavailable" };
    }
    const rejected = parseRejected(data);
    if (rejected) {
      return rejected;
    }
    const placed = placedRawSchema.safeParse(data);
    if (placed.success) {
      return { ok: true, data: { status: "placed", order: placed.data.order } };
    }
    const second = secondApprovalRawSchema.safeParse(data);
    if (second.success) {
      // The service fills confirmationId with the raw token it generated; the
      // store never receives or logs the raw token.
      return {
        ok: true,
        data: {
          status: "confirmation_required",
          confirmationId: "server-token-placeholder-not-exposed",
          expiresAt: second.data.expires_at,
          totalInr: second.data.total_inr,
          currency: "INR",
          approval: {
            required: true,
            thresholdInr: 2000,
            warning:
              "This order total is above ₹2,000. Approve it again with the new confirmation id.",
          },
          message:
            "This order is above ₹2,000 and needs a second approval. Confirm again with the new confirmation id.",
        },
      };
    }
    logOrderError("place", "unexpected_result");
    return { ok: false, reason: "unavailable" };
  } catch {
    logOrderError("place", "exception");
    return { ok: false, reason: "unavailable" };
  }
}

const getOrderRawSchema = z.object({
  ok: z.literal(true),
  order: orderSchema,
});

export async function getOrderRpc(
  supabase: SupabaseClient,
  orderId: string,
): Promise<GetOrderStoreResult> {
  try {
    const { data, error } = await supabase.rpc("get_order", { p_order_id: orderId });
    if (error) {
      logOrderError("track", error.code);
      return { ok: false, reason: "unavailable" };
    }
    const rejected = parseRejected(data);
    if (rejected) {
      return rejected;
    }
    const parsed = getOrderRawSchema.safeParse(data);
    if (!parsed.success) {
      logOrderError("track", "unexpected_result");
      return { ok: false, reason: "unavailable" };
    }
    return { ok: true, order: parsed.data.order };
  } catch {
    logOrderError("track", "exception");
    return { ok: false, reason: "unavailable" };
  }
}

const listOrdersRawSchema = z.object({
  ok: z.literal(true),
  orders: z.array(orderSummarySchema),
});

export async function listOrdersRpc(
  supabase: SupabaseClient,
): Promise<ListOrdersStoreResult> {
  try {
    const { data, error } = await supabase.rpc("list_orders", {});
    if (error) {
      logOrderError("list", error.code);
      return { ok: false, reason: "unavailable" };
    }
    const rejected = parseRejected(data);
    if (rejected) {
      return rejected;
    }
    const parsed = listOrdersRawSchema.safeParse(data);
    if (!parsed.success) {
      logOrderError("list", "unexpected_result");
      return { ok: false, reason: "unavailable" };
    }
    return { ok: true, orders: parsed.data.orders };
  } catch {
    logOrderError("list", "exception");
    return { ok: false, reason: "unavailable" };
  }
}

const cancelRawSchema = z.object({
  ok: z.literal(true),
  already_cancelled: z.boolean(),
  order: orderSchema,
});

export async function cancelOrderRpc(
  supabase: SupabaseClient,
  orderId: string,
): Promise<CancelOrderStoreResult> {
  try {
    const { data, error } = await supabase.rpc("cancel_order", { p_order_id: orderId });
    if (error) {
      logOrderError("cancel", error.code);
      return { ok: false, reason: "unavailable" };
    }
    const rejected = parseRejected(data);
    if (rejected) {
      return rejected;
    }
    const parsed = cancelRawSchema.safeParse(data);
    if (!parsed.success) {
      logOrderError("cancel", "unexpected_result");
      return { ok: false, reason: "unavailable" };
    }
    return {
      ok: true,
      order: parsed.data.order,
      alreadyCancelled: parsed.data.already_cancelled,
    };
  } catch {
    logOrderError("cancel", "exception");
    return { ok: false, reason: "unavailable" };
  }
}
