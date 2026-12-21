import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createRouteClient: vi.fn() }));
vi.mock("@/lib/cart/service", () => ({
  viewCart: vi.fn(),
  addToCart: vi.fn(),
  mutateCart: vi.fn(),
}));
import { createRouteClient } from "@/lib/supabase/server";
import { addToCart, mutateCart, viewCart } from "@/lib/cart/service";
import type { CartFailure } from "@/lib/cart/service";
import { fakeClientForToken, setupCatalogueFake } from "@/test/catalogue-fixture";
import { GET } from "./route";
import { POST as postItem } from "./items/route";
import { POST as postMutation } from "./mutations/route";

const EMPTY_CART = {
  version: 0,
  restaurant: null,
  items: [],
  totalUnits: 0,
  subtotalInr: 0,
  totalInr: 0,
  currency: "INR" as const,
  allItemsSafe: true,
  warnings: [],
  budget: {
    explicitHardCapInr: null,
    storedDefaultBudgetInr: null,
    defaultBudgetExceeded: false,
    explicitCapExceeded: false,
  },
  restrictions: { diet: null, allergens: [], vegetarianOnly: false },
};

function getRequest(options: { token?: string; headers?: Record<string, string> } = {}) {
  const headers = new Headers(options.headers);
  if (options.token) headers.set("authorization", `Bearer ${options.token}`);
  return new Request("https://twiggy.example/api/cart", { headers });
}

function postRequest(
  path: string,
  body: unknown,
  options: { token?: string; headers?: Record<string, string>; rawBody?: string } = {},
) {
  const headers = new Headers({
    "content-type": "application/json",
    ...options.headers,
  });
  if (options.token) headers.set("authorization", `Bearer ${options.token}`);
  return new Request(`https://twiggy.example${path}`, {
    method: "POST",
    headers,
    body: options.rawBody ?? JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GET /api/cart", () => {
  it("returns the private cart for bearer and cookie sessions", async () => {
    const fake = setupCatalogueFake();
    vi.mocked(viewCart).mockResolvedValue({ ok: true, data: EMPTY_CART as never });

    const bearer = await GET(getRequest({ token: fake.token }));
    expect(bearer.status).toBe(200);
    expect(bearer.headers.get("cache-control")).toBe("no-store");
    expect(await bearer.json()).toEqual({ cart: EMPTY_CART });
    expect(viewCart).toHaveBeenCalledWith(expect.anything(), fake.userId);
    expect(createRouteClient).not.toHaveBeenCalled();
    for (const call of fake.fake.state.calls) {
      expect(call.path.startsWith("/auth/v1/admin")).toBe(false);
    }

    vi.mocked(createRouteClient).mockResolvedValue(fakeClientForToken(fake.fake, fake.token) as never);
    const cookie = await GET(getRequest({ headers: { cookie: "sb-access-token=valid" } }));
    expect(cookie.status).toBe(200);
    expect(createRouteClient).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed bearer without cookie fallback and handles auth failures", async () => {
    const fake = setupCatalogueFake();
    vi.mocked(createRouteClient).mockResolvedValue(fakeClientForToken(fake.fake, fake.token) as never);
    const malformed = await GET(
      getRequest({ headers: { authorization: "Basic abc", cookie: "sb-access-token=valid" } }),
    );
    expect(malformed.status).toBe(401);
    expect(createRouteClient).not.toHaveBeenCalled();
    expect(viewCart).not.toHaveBeenCalled();

    vi.mocked(createRouteClient).mockRejectedValue(new Error("Check the Supabase project URL secret"));
    const missingConfig = await GET(getRequest());
    expect(missingConfig.status).toBe(503);
    const text = await missingConfig.text();
    expect(text).toContain("auth_unavailable");
    expect(text).not.toContain("secret");
    expect(viewCart).not.toHaveBeenCalled();
  });

  it("maps service failures safely", async () => {
    const fake = setupCatalogueFake();
    const failures: [CartFailure, number, string][] = [
      [{ ok: false, code: "profile_not_found", message: "No profile exists for this account. Complete your profile first." }, 404, "profile_not_found"],
      [{ ok: false, code: "profile_incomplete", message: "Add missing fields.", details: { missingFields: ["city"] } }, 400, "profile_incomplete"],
      [{ ok: false, code: "unavailable", message: "Cart service is not available. Try again." }, 503, "cart_unavailable"],
    ];
    for (const [failure, status, code] of failures) {
      vi.mocked(viewCart).mockResolvedValue(failure);
      const response = await GET(getRequest({ token: fake.token }));
      expect(response.status).toBe(status);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const body = (await response.json()) as { error: { code: string; details?: { path: string }[] } };
      expect(body.error.code).toBe(code);
      if (code === "profile_incomplete") {
        expect(body.error.details?.map((detail) => detail.path)).toEqual(["city"]);
      }
    }
  });
});

describe("POST /api/cart/items", () => {
  it("adds a dish for the verified user with strict body validation", async () => {
    const fake = setupCatalogueFake();
    vi.mocked(addToCart).mockResolvedValue({
      ok: true,
      data: { cart: EMPTY_CART as never, replayed: false },
    });
    const response = await postItem(
      postRequest("/api/cart/items", { dishId: "D0001", quantity: 2 }, { token: fake.token }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ cart: EMPTY_CART, replayed: false });
    expect(addToCart).toHaveBeenCalledWith(expect.anything(), fake.userId, {
      dishId: "D0001",
      quantity: 2,
    });
  });

  it("rejects forged amounts, unknown fields, invalid quantities, malformed JSON and wrong content type", async () => {
    const fake = setupCatalogueFake();
    const badBodies: unknown[] = [
      { dishId: "D0001", priceInr: 1 },
      { dishId: "D0001", totalInr: 1 },
      { dishId: "D0001", userId: fake.userId },
      { dishId: "D0001", quantity: 0 },
      { dishId: "D0001", quantity: 100 },
      { dishId: "D0001", quantity: 1.5 },
      { dishId: "D0001", idempotencyKey: "bad key" },
      {},
    ];
    for (const body of badBodies) {
      const response = await postItem(postRequest("/api/cart/items", body, { token: fake.token }));
      expect(response.status, JSON.stringify(body)).toBe(400);
      const parsed = (await response.json()) as { error: { code: string } };
      expect(parsed.error.code).toBe("validation_error");
    }
    const malformed = await postItem(
      postRequest("/api/cart/items", null, { token: fake.token, rawBody: "{" }),
    );
    expect(malformed.status).toBe(400);
    const wrongType = await postItem(
      postRequest("/api/cart/items", { dishId: "D0001" }, {
        token: fake.token,
        headers: { "content-type": "text/plain" },
      }),
    );
    expect(wrongType.status).toBe(415);
    expect(addToCart).not.toHaveBeenCalled();
  });

  it("rejects cross-site writes and bad bearer headers before any service call", async () => {
    const fake = setupCatalogueFake();
    vi.mocked(createRouteClient).mockResolvedValue(fakeClientForToken(fake.fake, fake.token) as never);
    const crossSite = await postItem(
      postRequest(
        "/api/cart/items",
        { dishId: "D0001" },
        { headers: { origin: "https://evil.example", cookie: "sb-access-token=valid" } },
      ),
    );
    expect(crossSite.status).toBe(403);
    expect(createRouteClient).not.toHaveBeenCalled();
    expect(addToCart).not.toHaveBeenCalled();

    const badBearer = await postItem(
      postRequest(
        "/api/cart/items",
        { dishId: "D0001" },
        { headers: { authorization: "Basic abc", cookie: "sb-access-token=valid" } },
      ),
    );
    expect(badBearer.status).toBe(401);
    expect(createRouteClient).not.toHaveBeenCalled();
    expect(addToCart).not.toHaveBeenCalled();
  });

  it("maps cart failures to safe status codes", async () => {
    const fake = setupCatalogueFake();
    const cases: [CartFailure, number, string][] = [
      [{ ok: false, code: "unsafe_dish", message: "This dish does not meet your dietary or allergy requirements." }, 422, "unsafe_dish"],
      [{ ok: false, code: "restaurant_closed", message: "This restaurant is currently closed." }, 409, "restaurant_closed"],
      [{ ok: false, code: "out_of_city", message: "This dish is outside your profile city." }, 422, "out_of_city"],
      [{ ok: false, code: "restaurant_conflict", message: "Your cart has items from another restaurant. Clear the cart or swap explicitly." }, 409, "restaurant_conflict"],
      [{ ok: false, code: "version_conflict", message: "The cart changed. Reload and try again.", details: { currentVersion: 3 } }, 409, "version_conflict"],
      [{ ok: false, code: "budget_exceeded", message: "This cart total exceeds your explicit budget cap.", details: { capInr: 200 } }, 409, "budget_exceeded"],
      [{ ok: false, code: "idempotency_conflict", message: "This idempotency key was already used for a different request." }, 409, "idempotency_conflict"],
      [{ ok: false, code: "dish_not_found", message: "Dish was not found." }, 404, "dish_not_found"],
      [{ ok: false, code: "item_not_found", message: "This item is not in your cart." }, 404, "item_not_found"],
      [{ ok: false, code: "quantity_limit_exceeded", message: "The quantity limit for this cart was exceeded." }, 400, "quantity_limit_exceeded"],
      [{ ok: false, code: "unavailable", message: "Cart service is not available. Try again." }, 503, "cart_unavailable"],
    ];
    for (const [failure, status, code] of cases) {
      vi.mocked(addToCart).mockResolvedValue(failure);
      const response = await postItem(postRequest("/api/cart/items", { dishId: "D0001" }, { token: fake.token }));
      expect(response.status, code).toBe(status);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const body = (await response.json()) as { error: { code: string; message: string } };
      expect(body.error.code).toBe(code);
      expect(body.error.message).not.toContain("Provider");
    }
    const versionFailed = cases.find(([, , code]) => code === "version_conflict")![0];
    vi.mocked(addToCart).mockResolvedValue(versionFailed);
    const response = await postItem(postRequest("/api/cart/items", { dishId: "D0001" }, { token: fake.token }));
    const body = (await response.json()) as { error: { details?: { path: string }[] } };
    expect(body.error.details?.[0].path).toBe("expectedVersion");
  });
});

describe("POST /api/cart/mutations", () => {
  it("accepts strict mutations and rejects unknown actions and forged fields", async () => {
    const fake = setupCatalogueFake();
    vi.mocked(mutateCart).mockResolvedValue({
      ok: true,
      data: { cart: EMPTY_CART as never, replayed: false },
    });
    const ok = await postMutation(
      postRequest(
        "/api/cart/mutations",
        { action: "set_quantity", dishId: "D0001", quantity: 3, expectedVersion: 1 },
        { token: fake.token },
      ),
    );
    expect(ok.status).toBe(200);
    expect(mutateCart).toHaveBeenCalledWith(expect.anything(), fake.userId, {
      action: "set_quantity",
      dishId: "D0001",
      quantity: 3,
      expectedVersion: 1,
    });

    for (const body of [
      { action: "unknown", dishId: "D0001" },
      { action: "clear", totalInr: 1 },
      { action: "set_budget", explicitBudgetInr: 100, priceInr: 1 },
      { action: "set_quantity", dishId: "D0001" },
      { action: "set_budget" },
    ]) {
      const response = await postMutation(postRequest("/api/cart/mutations", body, { token: fake.token }));
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
    expect(mutateCart).toHaveBeenCalledTimes(1);

    const crossSite = await postMutation(
      postRequest(
        "/api/cart/mutations",
        { action: "clear" },
        { token: fake.token, headers: { origin: "https://evil.example" } },
      ),
    );
    expect(crossSite.status).toBe(403);
  });

  it("requires authentication and maps profile/incomplete failures", async () => {
    const fake = setupCatalogueFake();
    vi.mocked(createRouteClient).mockResolvedValue(fakeClientForToken(fake.fake, "bad-token") as never);
    const unauth = await postMutation(postRequest("/api/cart/mutations", { action: "clear" }));
    expect(unauth.status).toBe(401);

    vi.mocked(mutateCart).mockResolvedValue({
      ok: false,
      code: "profile_incomplete",
      message: "Add the missing profile fields before changing the cart.",
      details: { missingFields: ["city", "diet"] },
    });
    const response = await postMutation(
      postRequest("/api/cart/mutations", { action: "add", dishId: "D0001" }, { token: fake.token }),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string; details: { path: string }[] } };
    expect(body.error.code).toBe("profile_incomplete");
    expect(body.error.details.map((detail) => detail.path)).toEqual(["city", "diet"]);
  });
});
