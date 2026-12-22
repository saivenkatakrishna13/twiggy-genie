import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeChatEvent, type ChatEvent } from "@/lib/chat/events";
import {
  cancelOrder,
  getMenu,
  loadCart,
  loadOrders,
  loadSession,
  logIn,
  logOut,
  mutateCart,
  placeOrder,
  previewOrder,
  searchRestaurants,
  signUp,
  streamChat,
  trackOrder,
  updateProfile,
} from "./api";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function stubFetch(
  handler: (url: string, init: RequestInit) => Response | Promise<Response>,
) {
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    return handler(url, init ?? {});
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("auth and session client", () => {
  it("sends signup and returns a verification-required result", async () => {
    const mock = stubFetch(() =>
      jsonResponse(
        { status: "verification_required", message: "Check your email to confirm your account." },
        202,
      ),
    );
    const result = await signUp("a@example.com", "password123");
    expect(result).toEqual({
      ok: true,
      data: {
        status: "verification_required",
        message: "Check your email to confirm your account.",
      },
    });
    const [url, init] = mock.mock.calls[0];
    expect(url).toBe("/api/auth/signup");
    expect(init?.method).toBe("POST");
    expect(init?.credentials).toBe("same-origin");
    expect(init?.headers).toEqual({ "content-type": "application/json" });
    expect(JSON.parse(String(init?.body))).toEqual({
      email: "a@example.com",
      password: "password123",
    });
  });

  it("returns server error messages for failed login and sign out", async () => {
    stubFetch(() =>
      jsonResponse(
        { error: { code: "invalid_credentials", message: "Email or password is incorrect." } },
        401,
      ),
    );
    const login = await logIn("a@example.com", "wrong-password");
    expect(login).toMatchObject({
      ok: false,
      status: 401,
      code: "invalid_credentials",
      message: "Email or password is incorrect.",
      details: [],
    });

    stubFetch(() => new Response(null, { status: 204 }));
    const logout = await logOut();
    expect(logout).toEqual({ ok: true, data: undefined });
  });

  it("recovers sessions from the profile route", async () => {
    stubFetch(() => jsonResponse({ error: { code: "unauthenticated", message: "Sign in." } }, 401));
    expect(await loadSession()).toEqual({ status: "signed_out" });

    const profile = {
      id: "11111111-1111-4111-8111-111111111111",
      city: "Pune",
      address: null,
      diet: "veg",
      allergens: [],
      defaultBudgetInr: 300,
      updatedAt: "2026-12-21T10:00:00.000Z",
    };
    stubFetch(() => jsonResponse({ profile }));
    expect(await loadSession()).toEqual({ status: "signed_in", profile });

    stubFetch(() =>
      jsonResponse({ error: { code: "profile_not_found", message: "Profile does not exist." } }, 404),
    );
    expect(await loadSession()).toEqual({ status: "signed_in", profile: null });

    stubFetch(() =>
      jsonResponse({ error: { code: "profile_read_failed", message: "Could not load the profile." } }, 500),
    );
    const unavailable = await loadSession();
    expect(unavailable.status).toBe("unavailable");
    if (unavailable.status === "unavailable") {
      expect(unavailable.error.code).toBe("profile_read_failed");
    }
  });

  it("updates the profile with a PUT and keeps field details on errors", async () => {
    const mock = stubFetch((url, init) => {
      if (url === "/api/profile" && !String(init.body ?? "").includes("200000")) {
        return jsonResponse({
          profile: {
            id: "11111111-1111-4111-8111-111111111111",
            city: "Mumbai",
            address: null,
            diet: "jain",
            allergens: ["peanut", "tree_nut"],
            defaultBudgetInr: 250,
            updatedAt: "2026-12-21T10:05:00.000Z",
          },
        });
      }
      return jsonResponse(
        {
          error: {
            code: "validation_error",
            message: "Check the request fields.",
            details: [{ path: "defaultBudgetInr", message: "Budget must be at most 100000 INR." }],
          },
        },
        400,
      );
    });

    const ok = await updateProfile({
      city: "Mumbai",
      address: null,
      diet: "jain",
      allergens: ["tree_nut", "peanut"],
      defaultBudgetInr: 250,
    });
    expect(ok.ok).toBe(true);
    const [url, init] = mock.mock.calls[0];
    expect(url).toBe("/api/profile");
    expect(init?.method).toBe("PUT");
    expect(JSON.parse(String(init?.body))).toEqual({
      city: "Mumbai",
      address: null,
      diet: "jain",
      allergens: ["tree_nut", "peanut"],
      defaultBudgetInr: 250,
    });

    const bad = await updateProfile({ defaultBudgetInr: 200_000 });
    expect(bad).toMatchObject({ ok: false, status: 400, code: "validation_error" });
    if (!bad.ok) {
      expect(bad.details).toEqual([
        { path: "defaultBudgetInr", message: "Budget must be at most 100000 INR." },
      ]);
    }
  });
});

describe("catalogue client", () => {
  it("builds search queries with only the supplied filters", async () => {
    const mock = stubFetch(() => jsonResponse({ results: [], city: "Pune" }));
    const result = await searchRestaurants({
      q: " dosa ",
      cuisine: "South Indian",
      minRating: 4,
      maxPriceInr: 300,
      maxEtaMinutes: 30,
      page: 2,
    });
    expect(result.ok).toBe(true);
    await searchRestaurants({ q: "   ", cuisine: "" });
    await searchRestaurants();

    expect(mock.mock.calls[0][0]).toBe(
      "/api/restaurants?q=dosa&cuisine=South+Indian&minRating=4&maxPriceInr=300&maxEtaMinutes=30&page=2",
    );
    expect(mock.mock.calls[1][0]).toBe("/api/restaurants");
    expect(mock.mock.calls[2][0]).toBe("/api/restaurants");
  });

  it("requests menus with an encoded restaurant id and paging", async () => {
    const mock = stubFetch(() => jsonResponse({ restaurant: { id: "R001" }, dishes: [] }));
    await getMenu("R001", { page: 2, pageSize: 10 });
    await getMenu("R 1");
    expect(mock.mock.calls[0][0]).toBe("/api/restaurants/R001/menu?page=2&pageSize=10");
    expect(mock.mock.calls[1][0]).toBe("/api/restaurants/R%201/menu");
  });
});

describe("cart and order client", () => {
  it("loads the cart and sends cart mutations with version and key", async () => {
    const mock = stubFetch((url, init) => {
      if (url === "/api/cart") return jsonResponse({ cart: { version: 3 } });
      if (init.method === "POST") {
        return jsonResponse(
          {
            error: {
              code: "version_conflict",
              message: "The cart changed. Reload and try again.",
              details: [{ path: "expectedVersion", message: "Current cart version is 4." }],
            },
          },
          409,
        );
      }
      return jsonResponse({ cart: { version: 4 }, replayed: false });
    });

    const cart = await loadCart();
    expect(cart).toEqual({ ok: true, data: { cart: { version: 3 } } });
    expect(mock.mock.calls[0][0]).toBe("/api/cart");

    const input = {
      action: "set_quantity" as const,
      dishId: "D0001",
      quantity: 2,
      expectedVersion: 3,
      idempotencyKey: "cart:key-1",
    };
    const conflict = await mutateCart(input);
    const [url, init] = mock.mock.calls[1];
    expect(url).toBe("/api/cart/mutations");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual(input);
    expect(conflict).toMatchObject({ ok: false, status: 409, code: "version_conflict" });
    if (!conflict.ok) {
      expect(conflict.details[0].message).toBe("Current cart version is 4.");
    }

    mock.mockImplementationOnce(async () =>
      jsonResponse({ cart: { version: 5 }, replayed: false }),
    );
    const ok = await mutateCart({ ...input, expectedVersion: 4, idempotencyKey: "cart:key-2" });
    expect(ok).toMatchObject({ ok: true, data: { replayed: false } });
  });

  it("previews, places, tracks, lists and cancels orders", async () => {
    const orderId = "22222222-2222-4222-8222-222222222222";
    const mock = stubFetch((url, init) => {
      if (url === "/api/orders/preview") return jsonResponse({ confirmationId: "confirmation-one" });
      if (url === "/api/orders" && init.method === "POST") {
        return jsonResponse({
          status: "confirmation_required",
          confirmationId: "confirmation-two",
          expiresAt: "2026-12-21T10:10:00.000Z",
          totalInr: 2500,
          currency: "INR",
          approval: { required: true, thresholdInr: 2000, warning: null },
          message: "This order is above the limit. Approve the charge.",
        });
      }
      if (url === "/api/orders") return jsonResponse({ orders: [{ id: orderId, status: "PLACED" }] });
      if (url === `/api/orders/${orderId}/cancel`) {
        return jsonResponse({ order: { id: orderId, status: "CANCELLED" }, alreadyCancelled: false });
      }
      if (url === `/api/orders/${orderId}`) {
        return jsonResponse({ order: { id: orderId, status: "ACCEPTED" } });
      }
      return jsonResponse({ error: { code: "order_not_found", message: "Order was not found." } }, 404);
    });

    const preview = await previewOrder();
    expect(preview).toEqual({ ok: true, data: { confirmationId: "confirmation-one" } });
    const previewCall = mock.mock.calls[0];
    expect(previewCall[0]).toBe("/api/orders/preview");
    expect(previewCall[1]?.method).toBe("POST");
    expect(previewCall[1]?.body).toBeUndefined();

    const firstPlace = await placeOrder("confirmation-one");
    expect(firstPlace).toMatchObject({
      ok: true,
      data: {
        status: "confirmation_required",
        confirmationId: "confirmation-two",
        totalInr: 2500,
      },
    });
    const placeCall = mock.mock.calls[1];
    expect(placeCall[0]).toBe("/api/orders");
    expect(JSON.parse(String(placeCall[1]?.body))).toEqual({ confirmationId: "confirmation-one" });

    const listed = await loadOrders();
    expect(listed.ok).toBe(true);
    const tracked = await trackOrder(orderId);
    expect(tracked).toEqual({ ok: true, data: { order: { id: orderId, status: "ACCEPTED" } } });
    const cancelled = await cancelOrder(orderId);
    expect(cancelled).toMatchObject({
      ok: true,
      data: { alreadyCancelled: false, order: { status: "CANCELLED" } },
    });
    const cancelCall = mock.mock.calls[mock.mock.calls.length - 1];
    expect(cancelCall[0]).toBe(`/api/orders/${orderId}/cancel`);
    expect(cancelCall[1]?.method).toBe("POST");
    expect(cancelCall[1]?.body).toBeUndefined();

    stubFetch(() =>
      jsonResponse({ error: { code: "confirmation_expired", message: "The confirmation expired." } }, 409),
    );
    const expired = await placeOrder("confirmation-two");
    expect(expired).toMatchObject({ ok: false, status: 409, code: "confirmation_expired" });
  });

  it("returns a network error when fetch rejects", async () => {
    stubFetch(() => Promise.reject(new Error("offline")));
    const result = await loadCart();
    expect(result).toMatchObject({ ok: false, status: 0, code: "network_error" });
  });
});

describe("chat streaming client", () => {
  const conversationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const events: ChatEvent[] = [
    { type: "conversation", conversation_id: conversationId },
    { type: "text_delta", text: "Hello " },
    { type: "tool_start", tool: "view_cart" },
    { type: "tool_finish", tool: "view_cart", ok: true },
    {
      type: "approval_required",
      kind: "order",
      total_inr: 250,
      question: 'Your order total is ₹250. Reply "yes" to place this order.',
    },
    {
      type: "end",
      conversation_id: conversationId,
      usage: { tool_calls: 1, model_calls: 1 },
      duration_ms: 120,
    },
  ];

  it("reads split NDJSON chunks and returns the conversation id", async () => {
    const payload = events.map(encodeChatEvent).join("");
    const encoder = new TextEncoder();
    const chunks: Uint8Array[] = [];
    for (let index = 0; index < payload.length; index += 17) {
      chunks.push(encoder.encode(payload.slice(index, index + 17)));
    }
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    });
    const mock = stubFetch(
      () => new Response(stream as unknown as BodyInit, { status: 200 }),
    );

    const received: ChatEvent[] = [];
    const result = await streamChat({
      message: "Show my cart",
      conversationId,
      messageId: "client:msg-1",
      onEvent: (event) => received.push(event),
    });

    expect(result).toEqual({ ok: true, conversationId });
    expect(received).toEqual(events);
    const [url, init] = mock.mock.calls[0];
    expect(url).toBe("/api/chat");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({ "content-type": "application/json" });
    expect(JSON.parse(String(init?.body))).toEqual({
      message: "Show my cart",
      conversation_id: conversationId,
      message_id: "client:msg-1",
    });
  });

  it("returns safe errors for rejected requests", async () => {
    stubFetch(() =>
      jsonResponse({ error: { code: "unauthenticated", message: "Sign in to continue." } }, 401),
    );
    const received: ChatEvent[] = [];
    const result = await streamChat({
      message: "Hi",
      onEvent: (event) => received.push(event),
    });
    expect(result).toMatchObject({
      ok: false,
      status: 401,
      code: "unauthenticated",
      message: "Sign in to continue.",
    });
    expect(received).toEqual([]);
  });

  it("reports aborted and interrupted streams", async () => {
    stubFetch(() => Promise.reject(new Error("aborted")));
    const controller = new AbortController();
    controller.abort();
    const aborted = await streamChat({
      message: "Hi",
      signal: controller.signal,
      onEvent: () => {},
    });
    expect(aborted).toMatchObject({ ok: false, code: "aborted" });

    const line = encodeChatEvent({ type: "conversation", conversation_id: conversationId });
    const encoder = new TextEncoder();
    let pulls = 0;
    const broken = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulls === 0) {
          pulls += 1;
          controller.enqueue(encoder.encode(`${line}\n`));
          return;
        }
        controller.error(new Error("connection lost"));
      },
    });
    stubFetch(() => new Response(broken as unknown as BodyInit, { status: 200 }));
    const received: ChatEvent[] = [];
    const interrupted = await streamChat({
      message: "Hi",
      onEvent: (event) => received.push(event),
    });
    expect(interrupted).toMatchObject({ ok: false, code: "stream_interrupted" });
    expect(received).toEqual([{ type: "conversation", conversation_id: conversationId }]);
  });
});
