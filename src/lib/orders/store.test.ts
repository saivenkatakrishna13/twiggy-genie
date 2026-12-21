import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import {
  FAKE_PUBLISHABLE_KEY,
  FAKE_SECRET_KEY,
  createFakeSupabase,
  type FakeHandler,
} from "@/test/fake-supabase";
import { fakeClientForToken } from "@/test/catalogue-fixture";
import {
  cancelOrderRpc,
  createOrderConfirmation,
  getOrderRpc,
  listOrdersRpc,
  placeOrderRpc,
  type OrderSnapshot,
} from "./store";

const ORDER_ID = "11111111-1111-4111-8111-111111111111";

function orderJson() {
  return {
    id: ORDER_ID,
    restaurant: { id: "R101", name: "Spice Route" },
    status: "PLACED",
    totalUnits: 1,
    subtotalInr: 100,
    totalInr: 100,
    currency: "INR",
    highValue: false,
    secondApprovalRequired: false,
    secondApprovalUsed: false,
    estimatedDelivery: {
      etaMinutes: 20,
      travelMinutes: 10,
      prepMinutes: 10,
      distanceKm: 3.2,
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
        quantity: 1,
        unitPriceInr: 100,
        lineTotalInr: 100,
        prepMinutes: 10,
      },
    ],
  };
}

const snapshot: OrderSnapshot = {
  cart_version: 1,
  restaurant_id: "R101",
  total_units: 1,
  total_inr: 100,
  profile_diet: "veg",
  profile_city_normalized: "pune",
  profile_allergens: [],
  request_diet: null,
  request_allergens: [],
  request_vegetarian_only: false,
  prep_minutes: 10,
  travel_minutes: 10,
  eta_minutes: 20,
  distance_km: 3.2,
  destination: { source: "city_centroid", approximate: true, lat: 18.52, lng: 73.85 },
  items: [
    { dish_id: "D2001", quantity: 1, unit_price_inr: 100, line_total_inr: 100, prep_minutes: 10 },
  ],
};

function setup(rpcHandler?: FakeHandler) {
  const fake = createFakeSupabase({
    overrides: rpcHandler ? { orderRpc: rpcHandler } : {},
  });
  const user = fake.addUser({ email: "orders@example.test" });
  const token = "orders-token-1";
  fake.state.tokens.set(token, { userId: user.id, expiresAt: Date.now() + 600_000 });
  const client = fakeClientForToken(fake, token);
  return { fake, client, token, user };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("orders store", () => {
  it("calls confirmation and placement RPCs with hashed tokens only", async () => {
    let captured: unknown;
    const { fake, client, token } = setup((context) => {
      captured = context.body;
      if (context.url.pathname.endsWith("/create_order_confirmation")) {
        return Response.json({ ok: true, expires_at: "2026-12-21T10:05:00.000Z", total_inr: 100 });
      }
      if (context.url.pathname.endsWith("/place_order")) {
        return Response.json({ ok: true, status: "placed", order: orderJson() });
      }
      return undefined;
    });

    expect(
      await createOrderConfirmation(client, {
        tokenHash: "a".repeat(64),
        cartVersion: 1,
        snapshot,
      }),
    ).toEqual({ ok: true, expiresAt: "2026-12-21T10:05:00.000Z", totalInr: 100 });
    expect(captured).toEqual({
      p_token_hash: "a".repeat(64),
      p_cart_version: 1,
      p_snapshot: snapshot,
    });

    const placed = await placeOrderRpc(client, {
      tokenHash: "a".repeat(64),
      newChallengeHash: "b".repeat(64),
    });
    expect(placed).toEqual({ ok: true, data: { status: "placed", order: orderJson() } });
    expect(captured).toEqual({ p_token_hash: "a".repeat(64), p_new_challenge_hash: "b".repeat(64) });

    for (const call of fake.state.calls) {
      expect(JSON.stringify([...call.headers.entries()])).not.toContain(FAKE_SECRET_KEY);
      expect(call.headers.get("authorization")).toBe(`Bearer ${token}`);
      expect(call.headers.get("apikey")).toBe(FAKE_PUBLISHABLE_KEY);
    }
  });

  it("maps second-approval, tracking, listing and cancellation results", async () => {
    const { client } = setup((context) => {
      const name = context.url.pathname.split("/").pop();
      if (name === "place_order") {
        return Response.json({
          ok: true,
          status: "confirmation_required",
          total_inr: 2001,
          expires_at: "2026-12-21T10:10:00.000Z",
          high_value: true,
        });
      }
      if (name === "get_order") {
        return Response.json({ ok: true, order: orderJson() });
      }
      if (name === "list_orders") {
        return Response.json({
          ok: true,
          orders: [
            {
              id: ORDER_ID,
              restaurant: { id: "R101", name: "Spice Route" },
              status: "PLACED",
              totalUnits: 1,
              totalInr: 100,
              currency: "INR",
              placedAt: "2026-12-21T10:00:00.000Z",
              nextTransitionAt: "2026-12-21T10:02:00.000Z",
            },
          ],
        });
      }
      if (name === "cancel_order") {
        return Response.json({
          ok: true,
          already_cancelled: true,
          order: { ...orderJson(), status: "CANCELLED" },
        });
      }
      return undefined;
    });

    const second = await placeOrderRpc(client, {
      tokenHash: "a".repeat(64),
      newChallengeHash: "b".repeat(64),
    });
    expect(second).toMatchObject({
      ok: true,
      data: { status: "confirmation_required", totalInr: 2001, expiresAt: "2026-12-21T10:10:00.000Z" },
    });

    expect(await getOrderRpc(client, ORDER_ID)).toEqual({ ok: true, order: orderJson() });
    const listed = await listOrdersRpc(client);
    expect(listed.ok && listed.orders).toHaveLength(1);
    const cancelled = await cancelOrderRpc(client, ORDER_ID);
    expect(cancelled).toMatchObject({ ok: true, alreadyCancelled: true });
  });

  it("maps rejections, malformed results and outages to safe outcomes", async () => {
    const rejected = setup((context) => {
      if (context.url.pathname.endsWith("/create_order_confirmation")) {
        return Response.json({ ok: false, code: "cart_changed" });
      }
      if (context.url.pathname.endsWith("/place_order")) {
        return Response.json({ ok: false, code: "confirmation_used" });
      }
      return Response.json({ ok: false, code: "order_not_found" });
    });
    expect(
      await createOrderConfirmation(rejected.client, {
        tokenHash: "a".repeat(64),
        cartVersion: 1,
        snapshot,
      }),
    ).toEqual({ ok: false, reason: "rejected", code: "cart_changed" });
    expect(
      await placeOrderRpc(rejected.client, { tokenHash: "a".repeat(64), newChallengeHash: "b".repeat(64) }),
    ).toEqual({ ok: false, reason: "rejected", code: "confirmation_used" });
    expect(await getOrderRpc(rejected.client, ORDER_ID)).toEqual({
      ok: false,
      reason: "rejected",
      code: "order_not_found",
    });
    expect(await cancelOrderRpc(rejected.client, ORDER_ID)).toEqual({
      ok: false,
      reason: "rejected",
      code: "order_not_found",
    });
    expect(await listOrdersRpc(rejected.client)).toEqual({
      ok: false,
      reason: "rejected",
      code: "order_not_found",
    });

    const malformed = setup(() => Response.json({ ok: true, order: { id: "bad" } }));
    expect(await getOrderRpc(malformed.client, ORDER_ID)).toEqual({
      ok: false,
      reason: "unavailable",
    });
    const outage = setup(() =>
      Response.json({ code: "unavailable", message: "Provider diagnostic" }, { status: 500 }),
    );
    expect(
      await placeOrderRpc(outage.client, { tokenHash: "a".repeat(64), newChallengeHash: "b".repeat(64) }),
    ).toEqual({ ok: false, reason: "unavailable" });
  });
});
