import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authMock = vi.hoisted(() => ({ authenticateApiRequest: vi.fn() }));
const serviceMock = vi.hoisted(() => ({
  previewOrder: vi.fn(),
  placeOrder: vi.fn(),
  trackOrder: vi.fn(),
  listOrders: vi.fn(),
  cancelOrder: vi.fn(),
}));

vi.mock("@/lib/auth/request", () => authMock);
vi.mock("@/lib/orders/service", () => serviceMock);

import { POST as previewPost } from "./preview/route";
import { GET as ordersGet, POST as ordersPost } from "./route";
import { GET as orderGet } from "./[orderId]/route";
import { POST as cancelPost } from "./[orderId]/cancel/route";

const ORDER_ID = "11111111-1111-4111-8111-111111111111";
const supabase = { name: "client" };

const order = {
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

const preview = {
  confirmationId: "a".repeat(43),
  expiresAt: "2026-12-21T10:05:00.000Z",
  cartVersion: 1,
  restaurant: { id: "R101", name: "Spice Route" },
  items: [],
  totalUnits: 1,
  subtotalInr: 100,
  totalInr: 100,
  currency: "INR",
  budget: {
    explicitHardCapInr: null,
    storedDefaultBudgetInr: null,
    defaultBudgetExceeded: false,
    explicitCapExceeded: false,
  },
  warnings: [],
  estimatedDelivery: order.estimatedDelivery,
  approval: { required: false, thresholdInr: 2000, warning: null },
};

function postRequest(body: unknown, contentType = "application/json", headers?: HeadersInit) {
  return new Request("http://localhost:3000/api/orders", {
    method: "POST",
    headers: { "content-type": contentType, ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  authMock.authenticateApiRequest.mockResolvedValue({
    ok: true,
    user: { id: "user-1", email: "u@example.test" },
    supabase,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("order HTTP routes", () => {
  it("requires auth and same-origin writes", async () => {
    authMock.authenticateApiRequest.mockResolvedValueOnce({
      ok: false,
      response: Response.json({ error: { code: "unauthorized" } }, { status: 401 }),
    });
    const unauth = await previewPost(
      new Request("http://localhost:3000/api/orders/preview", { method: "POST" }),
    );
    expect(unauth.status).toBe(401);

    const crossSite = await previewPost(
      new Request("http://localhost:3000/api/orders/preview", {
        method: "POST",
        headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
      }),
    );
    expect(crossSite.status).toBe(403);
    expect(serviceMock.previewOrder).not.toHaveBeenCalled();
  });

  it("returns a preview with no-store headers", async () => {
    serviceMock.previewOrder.mockResolvedValue({ ok: true, data: preview });
    const response = await previewPost(
      new Request("http://localhost:3000/api/orders/preview", { method: "POST" }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(preview);
    expect(serviceMock.previewOrder).toHaveBeenCalledWith(supabase, "user-1");
  });

  it("lists, places, tracks and cancels orders with strict inputs", async () => {
    serviceMock.listOrders.mockResolvedValue({ ok: true, data: [] });
    const listed = await ordersGet(new Request("http://localhost:3000/api/orders"));
    expect(listed.status).toBe(200);
    expect(await listed.json()).toEqual({ orders: [] });

    serviceMock.placeOrder.mockResolvedValue({ ok: true, data: { status: "placed", order } });
    const placed = await ordersPost(postRequest({ confirmationId: "a".repeat(43) }));
    expect(placed.status).toBe(201);
    expect(await placed.json()).toEqual({ status: "placed", order });
    expect(serviceMock.placeOrder).toHaveBeenCalledWith(supabase, "user-1", {
      confirmationId: "a".repeat(43),
    });

    serviceMock.placeOrder.mockResolvedValueOnce({
      ok: true,
      data: {
        status: "confirmation_required",
        confirmationId: "b".repeat(43),
        expiresAt: "2026-12-21T10:10:00.000Z",
        totalInr: 2001,
        currency: "INR",
        approval: { required: true, thresholdInr: 2000, warning: "High value." },
        message: "Approve again.",
      },
    });
    const second = await ordersPost(postRequest({ confirmationId: "a".repeat(43) }));
    expect(second.status).toBe(200);
    expect((await second.json()).status).toBe("confirmation_required");

    const wrongType = await ordersPost(postRequest({ confirmationId: "a".repeat(43) }, "text/plain"));
    expect(wrongType.status).toBe(415);
    const extra = await ordersPost(postRequest({ confirmationId: "a".repeat(43), approved: true }));
    expect(extra.status).toBe(400);
    expect(await extra.json()).toMatchObject({ error: { code: "validation_error" } });

    serviceMock.trackOrder.mockResolvedValue({ ok: true, data: order });
    const tracked = await orderGet(
      new Request(`http://localhost:3000/api/orders/${ORDER_ID}`),
      { params: Promise.resolve({ orderId: ORDER_ID }) },
    );
    expect(tracked.status).toBe(200);
    expect(await tracked.json()).toEqual({ order });
    expect(serviceMock.trackOrder).toHaveBeenCalledWith(supabase, "user-1", ORDER_ID);

    serviceMock.cancelOrder.mockResolvedValue({
      ok: true,
      data: { order: { ...order, status: "CANCELLED" }, alreadyCancelled: false },
    });
    const cancelled = await cancelPost(
      new Request(`http://localhost:3000/api/orders/${ORDER_ID}/cancel`, { method: "POST" }),
      { params: Promise.resolve({ orderId: ORDER_ID }) },
    );
    expect(cancelled.status).toBe(200);
    expect((await cancelled.json()).alreadyCancelled).toBe(false);
  });

  it("maps order failures to safe status codes including the same missing response", async () => {
    serviceMock.trackOrder.mockResolvedValueOnce({
      ok: false,
      code: "order_not_found",
      message: "Order was not found.",
    });
    const missing = await orderGet(
      new Request(`http://localhost:3000/api/orders/${ORDER_ID}`),
      { params: Promise.resolve({ orderId: ORDER_ID }) },
    );
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({
      error: { code: "order_not_found", message: "Order was not found." },
    });

    for (const [code, status] of [
      ["confirmation_invalid", 404],
      ["confirmation_used", 409],
      ["confirmation_expired", 409],
      ["confirmation_stale", 409],
      ["cart_changed", 409],
      ["profile_changed", 409],
      ["price_changed", 409],
      ["cart_unsafe", 400],
      ["out_of_city", 422],
      ["unsafe_dish", 422],
      ["cancel_not_allowed", 409],
      ["unavailable", 503],
    ] as const) {
      serviceMock.cancelOrder.mockResolvedValueOnce({
        ok: false,
        code,
        message: "Safe message.",
      });
      const response = await cancelPost(
        new Request(`http://localhost:3000/api/orders/${ORDER_ID}/cancel`, { method: "POST" }),
        { params: Promise.resolve({ orderId: ORDER_ID }) },
      );
      expect(response.status).toBe(status);
      const body = await response.json();
      expect(body.error.message).toBe("Safe message.");
      expect(JSON.stringify(body)).not.toContain("Provider diagnostic");
    }
  });
});
