import { randomUUID } from "node:crypto";
import type { FakeDishRow, FakeHandler, FakeSupabaseState } from "./fake-supabase";

// In-memory commerce RPC emulation for the MCP wire integration test. The real
// SQL rules are covered by the PGlite tests in Tasks 04 and 05; this helpers
// lets the real MCP route, bearer auth, tools and commerce services run over a
// loopback HTTP server with isolated synthetic data and no external network.

type Snapshot = {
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

type Confirmation = {
  ownerId: string;
  snapshot: Snapshot;
  expiresAt: number;
  used: boolean;
  superseded: boolean;
  secondApproval: boolean;
};

type StoredOrder = {
  ownerId: string;
  id: string;
  restaurantId: string;
  restaurantName: string;
  totalUnits: number;
  subtotalInr: number;
  totalInr: number;
  highValue: boolean;
  secondApprovalUsed: boolean;
  etaMinutes: number;
  travelMinutes: number;
  prepMinutes: number;
  distanceKm: number;
  destination: Snapshot["destination"];
  placedMs: number;
  cancelledMs: number | null;
  items: {
    dish_id: string;
    name: string;
    veg_type: string;
    jain_friendly: boolean;
    allergens: string[];
    quantity: number;
    unit_price_inr: number;
    line_total_inr: number;
    prep_minutes: number;
  }[];
};

const MINUTE = 60_000;

function normalizeAllergens(items: unknown): string[] {
  if (!Array.isArray(items)) return [];
  return [...new Set(items.map((item) => String(item).trim().toLowerCase()))].sort();
}

function cartSnapshot(state: FakeSupabaseState, userId: string) {
  const cart = state.carts.get(userId);
  const items = cart
    ? state.cartItems
        .filter((item) => item.cart_id === cart.id && item.user_id === userId)
        .map((item) => ({ dish_id: item.dish_id, quantity: item.quantity }))
        .sort((a, b) => (a.dish_id < b.dish_id ? -1 : a.dish_id > b.dish_id ? 1 : 0))
    : [];
  return {
    cart_id: cart?.id ?? null,
    restaurant_id: cart?.restaurant_id ?? null,
    version: cart?.version ?? 0,
    explicit_budget_inr: cart?.explicit_budget_inr ?? null,
    request_diet: cart?.request_diet ?? null,
    request_allergens: cart ? [...cart.request_allergens] : [],
    request_vegetarian_only: cart?.request_vegetarian_only ?? false,
    items,
  };
}

function orderJson(order: StoredOrder, now = Date.now()) {
  const status = (() => {
    if (order.cancelledMs !== null) return "CANCELLED";
    const elapsed = now - order.placedMs;
    if (elapsed < 2 * MINUTE) return "PLACED";
    if (elapsed < 5 * MINUTE) return "ACCEPTED";
    if (elapsed < 15 * MINUTE) return "PREPARING";
    if (elapsed < 30 * MINUTE) return "OUT_FOR_DELIVERY";
    return "DELIVERED";
  })();
  const iso = (ms: number) => new Date(ms).toISOString();
  const nextTransitionAt =
    status === "PLACED"
      ? iso(order.placedMs + 2 * MINUTE)
      : status === "ACCEPTED"
        ? iso(order.placedMs + 5 * MINUTE)
        : status === "PREPARING"
          ? iso(order.placedMs + 15 * MINUTE)
          : status === "OUT_FOR_DELIVERY"
            ? iso(order.placedMs + 30 * MINUTE)
            : null;
  return {
    id: order.id,
    restaurant: { id: order.restaurantId, name: order.restaurantName },
    status,
    totalUnits: order.totalUnits,
    subtotalInr: order.subtotalInr,
    totalInr: order.totalInr,
    currency: "INR",
    highValue: order.highValue,
    secondApprovalRequired: order.highValue,
    secondApprovalUsed: order.secondApprovalUsed,
    estimatedDelivery: {
      etaMinutes: order.etaMinutes,
      travelMinutes: order.travelMinutes,
      prepMinutes: order.prepMinutes,
      distanceKm: order.distanceKm,
      destination: { ...order.destination },
    },
    timeline: {
      placedAt: iso(order.placedMs),
      acceptedAt: iso(order.placedMs + 2 * MINUTE),
      preparingAt: iso(order.placedMs + 5 * MINUTE),
      outForDeliveryAt: iso(order.placedMs + 15 * MINUTE),
      deliveredAt: iso(order.placedMs + 30 * MINUTE),
      cancelledAt: order.cancelledMs === null ? null : iso(order.cancelledMs),
      nextTransitionAt,
    },
    items: order.items.map((item) => ({
      dishId: item.dish_id,
      name: item.name,
      vegType: item.veg_type,
      jainFriendly: item.jain_friendly,
      allergens: [...item.allergens],
      quantity: item.quantity,
      unitPriceInr: item.unit_price_inr,
      lineTotalInr: item.line_total_inr,
      prepMinutes: item.prep_minutes,
    })),
  };
}

export function createMcpCommerceFake() {
  const confirmations = new Map<string, Confirmation>();
  const orders = new Map<string, StoredOrder>();
  const mutations = new Map<string, { hash: string; state: ReturnType<typeof cartSnapshot> }>();

  const cartMutation: FakeHandler = (context) => {
    if (!context.userId) {
      return Response.json({ ok: false, code: "unauthenticated" });
    }
    const state = context.state;
    const userId = context.userId;
    const body = (context.body ?? {}) as {
      p_operation?: string;
      p_payload?: Record<string, unknown>;
      p_idempotency_key?: string | null;
      p_request_hash?: string | null;
    };
    const operation = body.p_operation ?? "";
    const payload = body.p_payload ?? {};
    const expectedVersion = payload.expected_version;
    const current = cartSnapshot(state, userId);
    // Mirror apply_cart_mutation: the idempotency lookup runs before the
    // optimistic version check, so a retried request with the same key and
    // fingerprint replays the stored result even after the version moved.
    const key = body.p_idempotency_key ?? null;
    if (key) {
      const record = mutations.get(`${userId}:${key}`);
      if (record) {
        if (record.hash !== (body.p_request_hash ?? "")) {
          return Response.json({ ok: false, code: "idempotency_conflict" });
        }
        return Response.json({ ok: true, replayed: true, state: record.state });
      }
    }
    if (typeof expectedVersion !== "number" || expectedVersion !== current.version) {
      return Response.json({
        ok: false,
        code: "version_conflict",
        current_version: current.version,
      });
    }

    const existingCart = state.carts.get(userId);
    const cartId = existingCart?.id ?? randomUUID();
    let restaurantId: string | null = current.restaurant_id;
    let explicitBudget = current.explicit_budget_inr;
    let requestDiet = current.request_diet;
    let requestAllergens = [...current.request_allergens];
    let requestVegetarianOnly = current.request_vegetarian_only;
    const items = new Map<string, number>(
      current.items.map((item) => [item.dish_id, item.quantity]),
    );
    const dishId = typeof payload.dish_id === "string" ? payload.dish_id : undefined;
    const quantity = typeof payload.quantity === "number" ? payload.quantity : undefined;
    const restrictions = (payload.restrictions ?? {}) as {
      diet?: string;
      exclude_allergens?: string[];
      vegetarian_only?: boolean;
    };
    if (restrictions.diet) requestDiet = restrictions.diet;
    requestAllergens = normalizeAllergens([
      ...requestAllergens,
      ...(restrictions.exclude_allergens ?? []),
    ]);
    if (restrictions.vegetarian_only) requestVegetarianOnly = true;

    if (operation === "add" || operation === "swap" || operation === "set_quantity") {
      const dish = dishId ? state.dishes.get(dishId) : undefined;
      if (!dish) return Response.json({ ok: false, code: "dish_not_found" });
      if (operation === "add" && restaurantId !== null && restaurantId !== dish.restaurant_id) {
        return Response.json({ ok: false, code: "restaurant_conflict" });
      }
      if (operation === "set_quantity" && !items.has(dish.id)) {
        return Response.json({ ok: false, code: "item_not_found" });
      }
      const qty = quantity ?? 1;
      if (!Number.isInteger(qty) || qty < 1 || qty > 99) {
        return Response.json({ ok: false, code: "invalid_quantity" });
      }
      if (operation === "swap") {
        items.clear();
        restaurantId = dish.restaurant_id;
        items.set(dish.id, qty);
      } else if (operation === "set_quantity") {
        items.set(dish.id, qty);
      } else {
        restaurantId = dish.restaurant_id;
        const next = (items.get(dish.id) ?? 0) + qty;
        if (next > 99) return Response.json({ ok: false, code: "quantity_limit_exceeded" });
        items.set(dish.id, next);
      }
      const units = [...items.values()].reduce((sum, value) => sum + value, 0);
      if (units > 200) return Response.json({ ok: false, code: "quantity_limit_exceeded" });
    } else if (operation === "remove") {
      if (!dishId || !items.has(dishId)) {
        return Response.json({ ok: false, code: "item_not_found" });
      }
      items.delete(dishId);
    } else if (operation === "clear") {
      items.clear();
      restaurantId = null;
    } else if (operation === "set_budget") {
      explicitBudget =
        typeof payload.explicit_budget_inr === "number" ? payload.explicit_budget_inr : null;
    } else {
      return Response.json({ ok: false, code: "invalid_operation" });
    }

    if ("explicit_budget_inr" in payload && operation !== "set_budget") {
      explicitBudget =
        typeof payload.explicit_budget_inr === "number" ? payload.explicit_budget_inr : null;
    }
    if (items.size === 0) {
      restaurantId = null;
    }
    const total = [...items.entries()].reduce(
      (sum, [id, qty]) => sum + (state.dishes.get(id)?.price_inr ?? 0) * qty,
      0,
    );
    if (explicitBudget !== null && total > explicitBudget) {
      return Response.json({ ok: false, code: "budget_exceeded", cap_inr: explicitBudget });
    }

    const nextCart = {
      id: cartId,
      user_id: userId,
      restaurant_id: restaurantId,
      explicit_budget_inr: explicitBudget,
      request_diet: requestDiet,
      request_allergens: requestAllergens,
      request_vegetarian_only: requestVegetarianOnly,
      version: current.version + 1,
    };
    state.carts.set(userId, nextCart);
    const remaining = state.cartItems.filter((item) => item.cart_id !== cartId);
    for (const [id, qty] of items) {
      remaining.push({ cart_id: cartId, user_id: userId, dish_id: id, quantity: qty });
    }
    state.cartItems = remaining;

    const snapshot = cartSnapshot(state, userId);
    if (key) {
      mutations.set(`${userId}:${key}`, { hash: body.p_request_hash ?? "", state: snapshot });
    }
    return Response.json({ ok: true, replayed: false, state: snapshot });
  };

  const orderRpc: FakeHandler = (context) => {
    if (!context.userId) {
      return Response.json({ ok: false, code: "unauthenticated" });
    }
    const state = context.state;
    const userId = context.userId;
    const rpc = context.url.pathname.split("/").pop();
    const body = (context.body ?? {}) as Record<string, unknown>;

    if (rpc === "create_order_confirmation") {
      const tokenHash = body.p_token_hash;
      const snapshot = body.p_snapshot as Snapshot | undefined;
      if (typeof tokenHash !== "string" || !snapshot) {
        return Response.json({ ok: false, code: "invalid_payload" });
      }
      for (const confirmation of confirmations.values()) {
        if (confirmation.ownerId === userId && !confirmation.used && !confirmation.superseded) {
          confirmation.superseded = true;
        }
      }
      const expiresAt = Date.now() + 5 * MINUTE;
      confirmations.set(tokenHash, {
        ownerId: userId,
        snapshot,
        expiresAt,
        used: false,
        superseded: false,
        secondApproval: false,
      });
      return Response.json({
        ok: true,
        expires_at: new Date(expiresAt).toISOString(),
        total_inr: snapshot.total_inr,
      });
    }

    if (rpc === "place_order") {
      const tokenHash = body.p_token_hash;
      const newChallengeHash = body.p_new_challenge_hash;
      const confirmation = typeof tokenHash === "string" ? confirmations.get(tokenHash) : undefined;
      if (!confirmation || confirmation.ownerId !== userId) {
        return Response.json({ ok: false, code: "confirmation_invalid" });
      }
      if (confirmation.used) {
        return Response.json({ ok: false, code: "confirmation_used" });
      }
      if (confirmation.superseded) {
        return Response.json({ ok: false, code: "confirmation_stale" });
      }
      if (Date.now() > confirmation.expiresAt) {
        return Response.json({ ok: false, code: "confirmation_expired" });
      }
      const current = cartSnapshot(state, userId);
      if (current.version !== confirmation.snapshot.cart_version) {
        return Response.json({ ok: false, code: "cart_changed" });
      }
      const snapshot = confirmation.snapshot;
      for (const item of snapshot.items) {
        const dish = state.dishes.get(item.dish_id);
        if (!dish || dish.price_inr !== item.unit_price_inr) {
          return Response.json({ ok: false, code: "price_changed" });
        }
      }
      if (snapshot.total_inr > 2000 && !confirmation.secondApproval) {
        confirmation.used = true;
        const expiresAt = Date.now() + 5 * MINUTE;
        confirmations.set(String(newChallengeHash), {
          ownerId: userId,
          snapshot,
          expiresAt,
          used: false,
          superseded: false,
          secondApproval: true,
        });
        return Response.json({
          ok: true,
          status: "confirmation_required",
          total_inr: snapshot.total_inr,
          expires_at: new Date(expiresAt).toISOString(),
          high_value: true,
        });
      }
      confirmation.used = true;
      const restaurant = state.restaurants.get(snapshot.restaurant_id);
      if (!restaurant) {
        return Response.json({ ok: false, code: "restaurant_not_found" });
      }
      const orderId = randomUUID();
      const placedMs = Date.now();
      const items = snapshot.items
        .map((item) => {
          const dish = state.dishes.get(item.dish_id) as FakeDishRow | undefined;
          if (!dish) return null;
          return {
            dish_id: dish.id,
            name: dish.name,
            veg_type: dish.veg_type,
            jain_friendly: dish.jain_friendly,
            allergens: [...dish.allergens],
            quantity: item.quantity,
            unit_price_inr: item.unit_price_inr,
            line_total_inr: item.line_total_inr,
            prep_minutes: item.prep_minutes,
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
        .sort((a, b) => (a.dish_id < b.dish_id ? -1 : a.dish_id > b.dish_id ? 1 : 0));
      const order: StoredOrder = {
        ownerId: userId,
        id: orderId,
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        totalUnits: snapshot.total_units,
        subtotalInr: snapshot.total_inr,
        totalInr: snapshot.total_inr,
        highValue: snapshot.total_inr > 2000,
        secondApprovalUsed: confirmation.secondApproval,
        etaMinutes: snapshot.eta_minutes,
        travelMinutes: snapshot.travel_minutes,
        prepMinutes: snapshot.prep_minutes,
        distanceKm: snapshot.distance_km,
        destination: snapshot.destination,
        placedMs,
        cancelledMs: null,
        items,
      };
      orders.set(orderId, order);
      const cart = state.carts.get(userId);
      if (cart) {
        state.carts.set(userId, {
          ...cart,
          restaurant_id: null,
          version: cart.version + 1,
        });
        state.cartItems = state.cartItems.filter((item) => item.cart_id !== cart.id);
      }
      return Response.json({ ok: true, status: "placed", order: orderJson(order) });
    }

    if (rpc === "get_order") {
      const order = typeof body.p_order_id === "string" ? orders.get(body.p_order_id) : undefined;
      if (!order || order.ownerId !== userId) {
        return Response.json({ ok: false, code: "order_not_found" });
      }
      return Response.json({ ok: true, order: orderJson(order) });
    }

    if (rpc === "list_orders") {
      const own = [...orders.values()]
        .filter((order) => order.ownerId === userId)
        .sort((a, b) => b.placedMs - a.placedMs);
      return Response.json({
        ok: true,
        orders: own.map((order) => {
          const json = orderJson(order);
          return {
            id: json.id,
            restaurant: json.restaurant,
            status: json.status,
            totalUnits: json.totalUnits,
            totalInr: json.totalInr,
            currency: json.currency,
            placedAt: json.timeline.placedAt,
            nextTransitionAt: json.timeline.nextTransitionAt,
          };
        }),
      });
    }

    if (rpc === "cancel_order") {
      const order = typeof body.p_order_id === "string" ? orders.get(body.p_order_id) : undefined;
      if (!order || order.ownerId !== userId) {
        return Response.json({ ok: false, code: "order_not_found" });
      }
      if (order.cancelledMs !== null) {
        return Response.json({
          ok: true,
          already_cancelled: true,
          order: orderJson(order),
        });
      }
      if (Date.now() >= order.placedMs + 5 * MINUTE) {
        return Response.json({ ok: false, code: "cancel_not_allowed" });
      }
      order.cancelledMs = Date.now();
      return Response.json({
        ok: true,
        already_cancelled: false,
        order: orderJson(order),
      });
    }

    return Response.json({ ok: false, code: "invalid_payload" });
  };

  return { overrides: { cartMutation, orderRpc } };
}
