import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const storeMocks = vi.hoisted(() => ({
  createOrderConfirmation: vi.fn(),
  placeOrderRpc: vi.fn(),
  getOrderRpc: vi.fn(),
  listOrdersRpc: vi.fn(),
  cancelOrderRpc: vi.fn(),
}));

vi.mock("./store", () => storeMocks);

import { createHash } from "node:crypto";
import { setupCatalogueFake } from "@/test/catalogue-fixture";
import { SYNTHETIC_RESTAURANTS } from "@/test/catalogue-fixture";
import { cityCentroid, haversineKm, roundDistanceKm, travelMinutesForDistance } from "@/lib/catalogue/eta";
import {
  cancelOrder,
  listOrders,
  placeOrder,
  previewOrder,
  trackOrder,
} from "./service";

const ORDER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ORDER_ID = "22222222-2222-4222-8222-222222222222";

function makeOrder(overrides: Record<string, unknown> = {}) {
  const base = {
    id: ORDER_ID,
    restaurant: { id: "R101", name: "Spice Route" },
    status: "PLACED",
    totalUnits: 2,
    subtotalInr: 400,
    totalInr: 400,
    currency: "INR",
    highValue: false,
    secondApprovalRequired: false,
    secondApprovalUsed: false,
    estimatedDelivery: {
      etaMinutes: 26,
      travelMinutes: 11,
      prepMinutes: 15,
      distanceKm: 3.66,
      destination: { source: "city_centroid", approximate: true, lat: 18.52, lng: 73.85 },
    },
    timeline: {
      placedAt: "2026-12-21T10:00:00.000Z",
      acceptedAt: "2026-12-21T10:02:00.000Z",
      preparingAt: "2026-12-21T10:05:00.000Z",
      outForDeliveryAt: "2026-12-21T10:15:00.000Z",
      deliveredAt: "2026-12-21T10:30:00.000Z",
      cancelledAt: null,
      nextTransitionAt: "2026-12-21T10:02:00.000Z",
    },
    items: [
      {
        dishId: "D2001",
        name: "Paneer Tikka",
        vegType: "veg",
        jainFriendly: true,
        allergens: ["dairy"],
        quantity: 2,
        unitPriceInr: 200,
        lineTotalInr: 400,
        prepMinutes: 15,
      },
    ],
  };
  return { ...base, ...overrides };
}

function setupCart(cart?: {
  version?: number;
  restaurantId?: string | null;
  explicitBudgetInr?: number | null;
  requestDiet?: string | null;
  requestAllergens?: string[];
  requestVegetarianOnly?: boolean;
  items?: { dishId: string; quantity: number }[];
  profile?: Record<string, unknown>;
}) {
  const ctx = setupCatalogueFake();
  const storedProfile = ctx.fake.state.profiles.get(ctx.userId)!;
  const profilePatch = cart?.profile ?? {};
  if ("city" in profilePatch) storedProfile.city = profilePatch.city as string | null;
  if ("allergens" in profilePatch) storedProfile.allergens = profilePatch.allergens as string[];
  if ("defaultBudgetInr" in profilePatch) {
    storedProfile.default_budget_inr = profilePatch.defaultBudgetInr as number | null;
  }
  const version = cart?.version ?? 3;
  ctx.fake.setCart({
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    user_id: ctx.userId,
    restaurant_id: cart?.restaurantId === undefined ? "R101" : cart.restaurantId,
    explicit_budget_inr: cart?.explicitBudgetInr ?? null,
    request_diet: cart?.requestDiet ?? null,
    request_allergens: cart?.requestAllergens ?? [],
    request_vegetarian_only: cart?.requestVegetarianOnly ?? false,
    version,
  });
  const items = cart?.items ?? [
    { dishId: "D2001", quantity: 2 },
    { dishId: "D2004", quantity: 1 },
  ];
  for (const item of items) {
    ctx.fake.addCartItem({
      cart_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      user_id: ctx.userId,
      dish_id: item.dishId,
      quantity: item.quantity,
    });
  }
  storeMocks.createOrderConfirmation.mockImplementation(async (_client, request) => ({
    ok: true,
    expiresAt: "2026-12-21T10:05:00.000Z",
    totalInr: request.snapshot.total_inr,
  }));
  return ctx;
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("previewOrder", () => {
  it("builds a trusted itemized preview, binds the snapshot and keeps the raw token out of the store", async () => {
    const ctx = setupCart();
    const result = await previewOrder(ctx.client, ctx.userId);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const preview = result.data;
    expect(preview.confirmationId).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(preview.cartVersion).toBe(3);
    expect(preview.totalUnits).toBe(3);
    expect(preview.subtotalInr).toBe(490);
    expect(preview.totalInr).toBe(490);
    expect(preview.currency).toBe("INR");
    expect(preview.restaurant).toEqual({ id: "R101", name: "Spice Route" });
    expect(preview.items.map((item) => [item.dishId, item.quantity, item.lineTotalInr])).toEqual([
      ["D2001", 2, 400],
      ["D2004", 1, 90],
    ]);
    expect(preview.approval).toEqual({ required: false, thresholdInr: 2000, warning: null });
    expect(preview.warnings).toEqual([]);

    const centroid = cityCentroid(SYNTHETIC_RESTAURANTS)!;
    const restaurant = SYNTHETIC_RESTAURANTS.find((r) => r.id === "R101")!;
    const rawDistance = haversineKm(
      { lat: restaurant.lat, lng: restaurant.lng },
      centroid,
    );
    expect(preview.estimatedDelivery).toEqual({
      etaMinutes: 15 + travelMinutesForDistance(rawDistance),
      travelMinutes: travelMinutesForDistance(rawDistance),
      prepMinutes: 15,
      distanceKm: roundDistanceKm(rawDistance),
      destination: {
        source: "city_centroid",
        approximate: true,
        lat: centroid.lat,
        lng: centroid.lng,
      },
    });

    expect(storeMocks.createOrderConfirmation).toHaveBeenCalledTimes(1);
    const [, request] = storeMocks.createOrderConfirmation.mock.calls[0];
    expect(request.tokenHash).toHaveLength(64);
    expect(JSON.stringify(request)).not.toContain(preview.confirmationId);
    expect(request.tokenHash).toBe(
      createHash("sha256").update(preview.confirmationId).digest("hex"),
    );
    expect(request.cartVersion).toBe(3);
    expect(request.snapshot).toMatchObject({
      cart_version: 3,
      restaurant_id: "R101",
      total_units: 3,
      total_inr: 490,
      profile_diet: "veg",
      profile_city_normalized: "pune",
      profile_allergens: [],
      request_diet: null,
      request_allergens: [],
      request_vegetarian_only: false,
      items: [
        { dish_id: "D2001", quantity: 2, unit_price_inr: 200, line_total_inr: 400 },
        { dish_id: "D2004", quantity: 1, unit_price_inr: 90, line_total_inr: 90 },
      ],
    });
  });

  it("handles the ₹2,000 boundary, high-value warning and default-budget warning", async () => {
    const exact = setupCart({ items: [{ dishId: "D2001", quantity: 10 }] });
    const exactPreview = await previewOrder(exact.client, exact.userId);
    expect(exactPreview.ok && exactPreview.data.totalInr).toBe(2000);
    expect(exactPreview.ok && exactPreview.data.approval.required).toBe(false);

    const high = setupCart({
      items: [{ dishId: "D2001", quantity: 1 }],
      profile: { defaultBudgetInr: 1500 },
    });
    high.fake.state.dishes.get("D2001")!.price_inr = 2001;
    const highPreview = await previewOrder(high.client, high.userId);
    expect(highPreview.ok).toBe(true);
    if (!highPreview.ok) return;
    expect(highPreview.data.totalInr).toBe(2001);
    expect(highPreview.data.approval.required).toBe(true);
    expect(highPreview.data.approval.warning).toContain("2,000");
    expect(highPreview.data.warnings).toEqual([
      expect.objectContaining({ code: "default_budget_exceeded" }),
    ]);
  });

  it("rejects empty, incomplete, unsafe, closed, out-of-city and over-cap carts", async () => {
    const empty = setupCart({ items: [] });
    expect(await previewOrder(empty.client, empty.userId)).toMatchObject({
      ok: false,
      code: "cart_empty",
    });

    const incomplete = setupCart({ profile: { city: null } });
    expect(await previewOrder(incomplete.client, incomplete.userId)).toMatchObject({
      ok: false,
      code: "profile_incomplete",
      details: { missingFields: ["city"] },
    });

    const unsafe = setupCart({ profile: { allergens: ["dairy"] } });
    expect(await previewOrder(unsafe.client, unsafe.userId)).toMatchObject({
      ok: false,
      code: "cart_unsafe",
      details: { unsafeDishIds: ["D2001"] },
    });

    const unsafeRequest = setupCart({ requestAllergens: ["peanut"] });
    expect(await previewOrder(unsafeRequest.client, unsafeRequest.userId)).toMatchObject({
      ok: false,
      code: "cart_unsafe",
      details: { unsafeDishIds: ["D2004"] },
    });

    const closed = setupCart({ restaurantId: "R103", items: [{ dishId: "D2015", quantity: 1 }] });
    expect(await previewOrder(closed.client, closed.userId)).toMatchObject({
      ok: false,
      code: "restaurant_closed",
    });

    const city = setupCart({ profile: { city: "Mumbai" } });
    expect(await previewOrder(city.client, city.userId)).toMatchObject({
      ok: false,
      code: "out_of_city",
    });

    const capped = setupCart({ explicitBudgetInr: 100 });
    expect(await previewOrder(capped.client, capped.userId)).toMatchObject({
      ok: false,
      code: "budget_exceeded",
      details: { capInr: 100, totalInr: 490 },
    });

    expect(storeMocks.createOrderConfirmation).not.toHaveBeenCalled();
  });

  it("maps store rejection and outage without leaking details", async () => {
    const ctx = setupCart();
    storeMocks.createOrderConfirmation.mockResolvedValueOnce({
      ok: false,
      reason: "rejected",
      code: "cart_changed",
    });
    expect(await previewOrder(ctx.client, ctx.userId)).toMatchObject({ ok: false, code: "cart_changed" });
    storeMocks.createOrderConfirmation.mockResolvedValueOnce({ ok: false, reason: "unavailable" });
    expect(await previewOrder(ctx.client, ctx.userId)).toMatchObject({ ok: false, code: "unavailable" });
  });
});

describe("placeOrder", () => {
  it("hashes the confirmation and returns a placed order", async () => {
    const ctx = setupCart();
    const order = makeOrder();
    storeMocks.placeOrderRpc.mockResolvedValue({
      ok: true,
      data: { status: "placed", order },
    });
    const result = await placeOrder(ctx.client, ctx.userId, {
      confirmationId: "a".repeat(43),
    });
    expect(result).toEqual({ ok: true, data: { status: "placed", order } });
    const [, request] = storeMocks.placeOrderRpc.mock.calls[0];
    expect(request.tokenHash).toBe(createHash("sha256").update("a".repeat(43)).digest("hex"));
    expect(request.newChallengeHash).toHaveLength(64);
  });

  it("returns a fresh confirmation id bound to the generated challenge hash for high-value orders", async () => {
    const ctx = setupCart();
    storeMocks.placeOrderRpc.mockResolvedValue({
      ok: true,
      data: {
        status: "confirmation_required",
        confirmationId: "server-token-placeholder-not-exposed",
        expiresAt: "2026-12-21T10:10:00.000Z",
        totalInr: 2001,
        currency: "INR",
        approval: {
          required: true,
          thresholdInr: 2000,
          warning: "This order total is above ₹2,000. Approve it again with the new confirmation id.",
        },
        message: "Second approval needed.",
      },
    });
    const result = await placeOrder(ctx.client, ctx.userId, {
      confirmationId: "b".repeat(43),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.status).toBe("confirmation_required");
    if (result.data.status !== "confirmation_required") return;
    expect(result.data.confirmationId).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.data.confirmationId).not.toBe("b".repeat(43));
    expect(result.data.totalInr).toBe(2001);
    const [, request] = storeMocks.placeOrderRpc.mock.calls[0];
    expect(request.newChallengeHash).toBe(
      createHash("sha256").update(result.data.confirmationId).digest("hex"),
    );
  });

  it("maps rejected and failed placement results and rejects malformed input", async () => {
    const ctx = setupCart();
    for (const [code, expected] of [
      ["confirmation_used", "confirmation_used"],
      ["confirmation_invalid", "confirmation_invalid"],
      ["confirmation_expired", "confirmation_expired"],
      ["confirmation_stale", "confirmation_stale"],
      ["price_changed", "price_changed"],
      ["restaurant_closed", "restaurant_closed"],
      ["budget_exceeded", "budget_exceeded"],
    ] as const) {
      storeMocks.placeOrderRpc.mockResolvedValueOnce({
        ok: false,
        reason: "rejected",
        code,
      });
      expect(
        await placeOrder(ctx.client, ctx.userId, { confirmationId: "c".repeat(43) }),
      ).toMatchObject({ ok: false, code: expected });
    }
    storeMocks.placeOrderRpc.mockResolvedValueOnce({ ok: false, reason: "unavailable" });
    expect(
      await placeOrder(ctx.client, ctx.userId, { confirmationId: "c".repeat(43) }),
    ).toMatchObject({ ok: false, code: "unavailable" });

    const callsBefore = storeMocks.placeOrderRpc.mock.calls.length;
    expect(
      await placeOrder(ctx.client, ctx.userId, { confirmationId: "short" }),
    ).toMatchObject({ ok: false, code: "invalid_request" });
    expect(storeMocks.placeOrderRpc).toHaveBeenCalledTimes(callsBefore);
  });
});

describe("tracking, listing and cancellation", () => {
  it("tracks own orders and returns the same missing result for foreign and nonexistent ids", async () => {
    const ctx = setupCart();
    const order = makeOrder();
    storeMocks.getOrderRpc.mockResolvedValueOnce({ ok: true, order });
    expect(await trackOrder(ctx.client, ctx.userId, ORDER_ID)).toEqual({ ok: true, data: order });

    for (const id of [ORDER_ID, OTHER_ORDER_ID]) {
      storeMocks.getOrderRpc.mockResolvedValueOnce({
        ok: false,
        reason: "rejected",
        code: "order_not_found",
      });
      expect(await trackOrder(ctx.client, ctx.userId, id)).toMatchObject({
        ok: false,
        code: "order_not_found",
      });
    }

    const callsBefore = storeMocks.getOrderRpc.mock.calls.length;
    expect(await trackOrder(ctx.client, ctx.userId, "not-an-order-id")).toMatchObject({
      ok: false,
      code: "invalid_request",
    });
    expect(storeMocks.getOrderRpc).toHaveBeenCalledTimes(callsBefore);
  });

  it("lists own orders and cancels safely", async () => {
    const ctx = setupCart();
    const order = makeOrder();
    const summary = {
      id: ORDER_ID,
      restaurant: order.restaurant,
      status: "PLACED",
      totalUnits: 2,
      totalInr: 400,
      currency: "INR",
      placedAt: order.timeline.placedAt,
      nextTransitionAt: order.timeline.nextTransitionAt,
    };
    storeMocks.listOrdersRpc.mockResolvedValueOnce({ ok: true, orders: [summary] });
    expect(await listOrders(ctx.client, ctx.userId)).toEqual({ ok: true, data: [summary] });

    const cancelled = makeOrder({
      status: "CANCELLED",
      timeline: { ...order.timeline, cancelledAt: "2026-12-21T10:01:00.000Z", nextTransitionAt: null },
    });
    storeMocks.cancelOrderRpc.mockResolvedValueOnce({
      ok: true,
      order: cancelled,
      alreadyCancelled: false,
    });
    expect(await cancelOrder(ctx.client, ctx.userId, ORDER_ID)).toEqual({
      ok: true,
      data: { order: cancelled, alreadyCancelled: false },
    });

    storeMocks.cancelOrderRpc.mockResolvedValueOnce({
      ok: false,
      reason: "rejected",
      code: "cancel_not_allowed",
    });
    expect(await cancelOrder(ctx.client, ctx.userId, ORDER_ID)).toMatchObject({
      ok: false,
      code: "cancel_not_allowed",
    });
    expect(await cancelOrder(ctx.client, ctx.userId, "bad-id")).toMatchObject({
      ok: false,
      code: "invalid_request",
    });

    storeMocks.listOrdersRpc.mockResolvedValueOnce({ ok: false, reason: "unavailable" });
    expect(await listOrders(ctx.client, ctx.userId)).toMatchObject({
      ok: false,
      code: "unavailable",
    });
  });
});
