import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { DIETS, type Diet } from "@/lib/profile/schema";

// Data boundary for carts. Reads use the caller's scoped client with RLS.
// Writes go only through the narrow apply_cart_mutation database function.

export type CartItemState = {
  dishId: string;
  quantity: number;
};

export type CartState = {
  cartId: string | null;
  restaurantId: string | null;
  version: number;
  explicitBudgetInr: number | null;
  requestDiet: Diet | null;
  requestAllergens: string[];
  requestVegetarianOnly: boolean;
  items: CartItemState[];
};

export function emptyCartState(): CartState {
  return {
    cartId: null,
    restaurantId: null,
    version: 0,
    explicitBudgetInr: null,
    requestDiet: null,
    requestAllergens: [],
    requestVegetarianOnly: false,
    items: [],
  };
}

export type CartReadResult =
  | { ok: true; data: CartState }
  | { ok: false; reason: "unavailable" };

export type CartMutationOperation =
  | "add"
  | "set_quantity"
  | "remove"
  | "clear"
  | "swap"
  | "set_budget";

export type CartMutationRequest = {
  operation: CartMutationOperation;
  expectedVersion: number;
  dishId?: string;
  quantity?: number;
  restrictions?: {
    diet?: Diet;
    excludeAllergens?: string[];
    vegetarianOnly?: boolean;
  };
  hasExplicitBudget: boolean;
  explicitBudgetInr: number | null;
  idempotencyKey?: string;
  requestHash: string;
};

export type CartMutationStoreResult =
  | { ok: true; replayed: boolean; state: CartState }
  | {
      ok: false;
      reason: "rejected";
      code: string;
      currentVersion?: number;
      missingFields?: string[];
      capInr?: number;
    }
  | { ok: false; reason: "unavailable" };

const cartRowSchema = z.object({
  id: z.uuid(),
  restaurant_id: z.string().min(1).nullable(),
  explicit_budget_inr: z.number().int().min(1).nullable(),
  request_diet: z.enum(DIETS).nullable(),
  request_allergens: z.array(z.string()),
  request_vegetarian_only: z.boolean(),
  version: z.number().int().min(1),
});

const cartItemRowSchema = z.object({
  dish_id: z.string().min(1),
  quantity: z.number().int().min(1).max(99),
});

const cartStateSchema = z.object({
  cart_id: z.uuid().nullable(),
  restaurant_id: z.string().min(1).nullable(),
  version: z.number().int().min(0),
  explicit_budget_inr: z.number().int().min(1).nullable(),
  request_diet: z.enum(DIETS).nullable(),
  request_allergens: z.array(z.string()),
  request_vegetarian_only: z.boolean(),
  items: z.array(
    z.object({
      dish_id: z.string().min(1),
      quantity: z.number().int().min(1).max(99),
    }),
  ),
});

const rpcResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    replayed: z.boolean(),
    state: cartStateSchema,
  }),
  z.object({
    ok: z.literal(false),
    code: z.string().min(1),
    current_version: z.number().int().min(0).optional(),
    missing_fields: z.array(z.string()).optional(),
    cap_inr: z.number().int().min(1).optional(),
  }),
]);

function toCartState(row: z.infer<typeof cartStateSchema>): CartState {
  return {
    cartId: row.cart_id,
    restaurantId: row.restaurant_id,
    version: row.version,
    explicitBudgetInr: row.explicit_budget_inr,
    requestDiet: row.request_diet,
    requestAllergens: [...row.request_allergens],
    requestVegetarianOnly: row.request_vegetarian_only,
    items: row.items
      .map((item) => ({ dishId: item.dish_id, quantity: item.quantity }))
      .sort((a, b) => (a.dishId < b.dishId ? -1 : a.dishId > b.dishId ? 1 : 0)),
  };
}

function logCartError(operation: string, code: string | undefined): void {
  console.error(`Cart ${operation} failed`, { code: code ?? "unknown" });
}

export async function readCartState(
  supabase: SupabaseClient,
  userId: string,
): Promise<CartReadResult> {
  try {
    const { data, error } = await supabase
      .from("carts")
      .select(
        "id, restaurant_id, explicit_budget_inr, request_diet, request_allergens, request_vegetarian_only, version",
      )
      .eq("user_id", userId)
      .maybeSingle();
    if (error) {
      logCartError("read", error.code);
      return { ok: false, reason: "unavailable" };
    }
    if (!data) {
      return { ok: true, data: emptyCartState() };
    }
    const row = cartRowSchema.safeParse(data);
    if (!row.success) {
      logCartError("read", "unexpected_row");
      return { ok: false, reason: "unavailable" };
    }

    const itemsResult = await supabase
      .from("cart_items")
      .select("dish_id, quantity")
      .eq("cart_id", row.data.id)
      .order("dish_id", { ascending: true })
      .limit(200);
    if (itemsResult.error) {
      logCartError("items_read", itemsResult.error.code);
      return { ok: false, reason: "unavailable" };
    }
    if (!Array.isArray(itemsResult.data)) {
      logCartError("items_read", "unexpected_shape");
      return { ok: false, reason: "unavailable" };
    }
    const items: CartItemState[] = [];
    for (const item of itemsResult.data) {
      const parsed = cartItemRowSchema.safeParse(item);
      if (!parsed.success) {
        logCartError("items_read", "unexpected_row");
        return { ok: false, reason: "unavailable" };
      }
      items.push({ dishId: parsed.data.dish_id, quantity: parsed.data.quantity });
    }

    return {
      ok: true,
      data: {
        cartId: row.data.id,
        restaurantId: row.data.restaurant_id,
        version: row.data.version,
        explicitBudgetInr: row.data.explicit_budget_inr,
        requestDiet: row.data.request_diet,
        requestAllergens: [...row.data.request_allergens],
        requestVegetarianOnly: row.data.request_vegetarian_only,
        items,
      },
    };
  } catch {
    logCartError("read", "exception");
    return { ok: false, reason: "unavailable" };
  }
}

export async function applyCartMutation(
  supabase: SupabaseClient,
  request: CartMutationRequest,
): Promise<CartMutationStoreResult> {
  const payload: Record<string, unknown> = {
    expected_version: request.expectedVersion,
  };
  if (request.dishId !== undefined) {
    payload.dish_id = request.dishId;
  }
  if (request.quantity !== undefined) {
    payload.quantity = request.quantity;
  }
  if (request.hasExplicitBudget) {
    payload.explicit_budget_inr = request.explicitBudgetInr;
  }
  if (request.restrictions) {
    const restrictions: Record<string, unknown> = {};
    if (request.restrictions.diet !== undefined) {
      restrictions.diet = request.restrictions.diet;
    }
    if (request.restrictions.excludeAllergens !== undefined) {
      restrictions.exclude_allergens = request.restrictions.excludeAllergens;
    }
    if (request.restrictions.vegetarianOnly !== undefined) {
      restrictions.vegetarian_only = request.restrictions.vegetarianOnly;
    }
    if (Object.keys(restrictions).length > 0) {
      payload.restrictions = restrictions;
    }
  }

  try {
    const { data, error } = await supabase.rpc("apply_cart_mutation", {
      p_operation: request.operation,
      p_payload: payload,
      p_idempotency_key: request.idempotencyKey ?? null,
      p_request_hash: request.requestHash,
    });
    if (error) {
      logCartError("mutation", error.code);
      return { ok: false, reason: "unavailable" };
    }
    const parsed = rpcResultSchema.safeParse(data);
    if (!parsed.success) {
      logCartError("mutation", "unexpected_result");
      return { ok: false, reason: "unavailable" };
    }
    if (parsed.data.ok) {
      return {
        ok: true,
        replayed: parsed.data.replayed,
        state: toCartState(parsed.data.state),
      };
    }
    return {
      ok: false,
      reason: "rejected",
      code: parsed.data.code,
      currentVersion: parsed.data.current_version,
      missingFields: parsed.data.missing_fields,
      capInr: parsed.data.cap_inr,
    };
  } catch {
    logCartError("mutation", "exception");
    return { ok: false, reason: "unavailable" };
  }
}
