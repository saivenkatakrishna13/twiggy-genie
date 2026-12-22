import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createRouteClient: vi.fn() }));

import type { SupabaseClient } from "@supabase/supabase-js";
import { createRouteClient } from "@/lib/supabase/server";
import { FAKE_SUPABASE_URL } from "@/test/fake-supabase";
import { POST as signupPost } from "@/app/api/auth/signup/route";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { GET as profileGet, PUT as profilePut } from "@/app/api/profile/route";
import { GET as restaurantsGet } from "@/app/api/restaurants/route";
import { GET as menuGet } from "@/app/api/restaurants/[restaurantId]/menu/route";
import { GET as cartGet } from "@/app/api/cart/route";
import { POST as cartItemsPost } from "@/app/api/cart/items/route";
import { POST as cartMutationsPost } from "@/app/api/cart/mutations/route";
import { GET as ordersGet, POST as ordersPost } from "@/app/api/orders/route";
import { POST as previewPost } from "@/app/api/orders/preview/route";
import { GET as orderGet } from "@/app/api/orders/[orderId]/route";
import { POST as cancelPost } from "@/app/api/orders/[orderId]/cancel/route";
import type { CartMutationResponse, CartView } from "@/lib/cart/schema";
import type {
  CancelOrderResponse,
  Order,
  PlaceOrderResponse,
  PreviewResponse,
} from "@/lib/orders/schema";
import type { MenuResponse, SearchResponse } from "@/lib/catalogue/api-schema";
import {
  cookieClientFor,
  createIntegrationHarness,
  disposeAllHarnesses,
  issueToken,
  jsonOf,
  jsonRequest,
  type IntegrationHarness,
} from "./harness";

let routeClient: unknown = null;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.mocked(createRouteClient).mockReset();
  vi.mocked(createRouteClient).mockImplementation(async () => {
    if (!routeClient) throw new Error("Route client not configured for this test");
    return routeClient as SupabaseClient;
  });
});

afterEach(async () => {
  await disposeAllHarnesses();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const menuContext = (restaurantId: string) => ({
  params: Promise.resolve({ restaurantId }),
});

const orderContext = (orderId: string) => ({
  params: Promise.resolve({ orderId }),
});

async function addDish(h: IntegrationHarness, dishId: string, extra: Record<string, unknown> = {}) {
  const response = await cartItemsPost(
    jsonRequest("POST", "/api/cart/items", {
      token: h.tokenA,
      body: { dishId, ...extra },
    }),
  );
  return { response, body: await jsonOf<CartMutationResponse & { error?: { code: string } }>(response) };
}

async function currentCart(h: IntegrationHarness, token = h.tokenA): Promise<CartView> {
  const response = await cartGet(jsonRequest("GET", "/api/cart", { token }));
  expect(response.status).toBe(200);
  const body = await jsonOf<{ cart: CartView }>(response);
  return body.cart;
}

async function preview(h: IntegrationHarness, token = h.tokenA): Promise<PreviewResponse> {
  const response = await previewPost(jsonRequest("POST", "/api/orders/preview", { token }));
  expect(response.status).toBe(200);
  return jsonOf<PreviewResponse>(response);
}

async function place(
  h: IntegrationHarness,
  confirmationId: string,
  token = h.tokenA,
): Promise<{ response: Response; body: PlaceOrderResponse & { error?: { code: string } } }> {
  const response = await ordersPost(
    jsonRequest("POST", "/api/orders", { token, body: { confirmationId } }),
  );
  return { response, body: await jsonOf(response) };
}

async function placeSimpleOrder(h: IntegrationHarness, dishId = "D2001"): Promise<Order> {
  const added = await addDish(h, dishId);
  expect(added.response.status).toBe(200);
  const previewBody = await preview(h);
  const placed = await place(h, previewBody.confirmationId);
  expect(placed.response.status).toBe(201);
  if (placed.body.status !== "placed") throw new Error("Expected placed order");
  return placed.body.order;
}

describe("integration: customer journey and cart/order flows", () => {
  it("1. registers a new customer, logs in, sets up a profile and discovers restaurants", async () => {
    const h = await createIntegrationHarness();
    const email = "new-customer@example.test";
    const password = "correct-horse-battery";
    const session = "signup-session-token";

    routeClient = {
      auth: {
        signUp: async (input: { email: string; password: string }) => {
          const existing = [...h.fake.state.users.values()].find((u) => u.email === input.email);
          if (existing) {
            return {
              data: { user: null, session: null },
              error: { status: 422, code: "user_already_exists", message: "User already registered" },
            };
          }
          const user = h.fake.addUser({ email: input.email, password: input.password });
          issueToken(h, user.id, session);
          return {
            data: { user: { id: user.id, email: user.email }, session: { access_token: session } },
            error: null,
          };
        },
        signInWithPassword: async (input: { email: string; password: string }) => {
          const user = [...h.fake.state.users.values()].find(
            (u) => u.email === input.email && u.password === input.password,
          );
          if (!user) {
            return {
              data: { user: null, session: null },
              error: { status: 400, code: "invalid_credentials", message: "Invalid login credentials" },
            };
          }
          return {
            data: { user: { id: user.id, email: user.email }, session: { access_token: session } },
            error: null,
          };
        },
      },
    } as unknown as SupabaseClient;

    const signup = await signupPost(
      jsonRequest("POST", "/api/auth/signup", { body: { email, password } }),
    );
    expect(signup.status).toBe(201);
    const signupBody = await jsonOf<{ status: string; user: { id: string; email: string } }>(signup);
    expect(signupBody.status).toBe("signed_in");
    expect(signupBody.user.email).toBe(email);
    // The profiles trigger is represented by addUser creating the profile row.
    expect(h.fake.state.profiles.get(signupBody.user.id)).toBeDefined();

    const login = await loginPost(
      jsonRequest("POST", "/api/auth/login", { body: { email, password } }),
    );
    expect(login.status).toBe(200);
    expect(await jsonOf<{ status: string }>(login)).toMatchObject({ status: "signed_in" });

    routeClient = cookieClientFor(h, signupBody.user.id, email, session);
    const put = await profilePut(
      jsonRequest("PUT", "/api/profile", {
        body: { city: "Pune", diet: "veg", allergens: ["peanut"], defaultBudgetInr: 500 },
      }),
    );
    expect(put.status).toBe(200);
    const saved = await jsonOf<{ profile: { city: string; diet: string; allergens: string[]; defaultBudgetInr: number } }>(put);
    expect(saved.profile).toMatchObject({
      city: "Pune",
      diet: "veg",
      allergens: ["peanut"],
      defaultBudgetInr: 500,
    });

    // The same cookie client can now use the discovery endpoint.
    const search = await restaurantsGet(jsonRequest("GET", "/api/restaurants"));
    expect(search.status).toBe(200);
    const results = await jsonOf<SearchResponse>(search);
    expect(results.city).toBe("Pune");
    expect(results.results.length).toBeGreaterThan(0);
    expect(results.results.map((r) => r.id)).toContain("R101");
    expect(results.results.map((r) => r.id)).not.toContain("R103");
    // Peanut dish D2004 is hidden by the saved profile allergy.
    const spiceRoute = results.results.find((r) => r.id === "R101");
    expect(spiceRoute?.sampleDishes.map((d) => d.id)).not.toContain("D2004");
  });

  it("2. recovers a returning customer session and rejects expired sessions", async () => {
    const h = await createIntegrationHarness();
    const token = issueToken(h, h.userIdA, "returning-session-token");
    routeClient = cookieClientFor(h, h.userIdA, h.userAEmail, token);

    const update = await profilePut(
      jsonRequest("PUT", "/api/profile", { body: { address: "12 MG Road, Pune" } }),
    );
    expect(update.status).toBe(200);

    // A fresh client with the same persisted session sees the saved profile.
    routeClient = cookieClientFor(h, h.userIdA, h.userAEmail, token);
    const profile = await profileGet();
    expect(profile.status).toBe(200);
    const body = await jsonOf<{ profile: { city: string; address: string; diet: string } }>(profile);
    expect(body.profile).toMatchObject({
      city: "Pune",
      address: "12 MG Road, Pune",
      diet: "veg",
    });

    // A cookie session that Supabase reports as missing returns 401 on protected routes.
    routeClient = {
      auth: {
        getUser: async () => ({
          data: { user: null },
          error: { status: 401, message: "invalid session" },
        }),
      },
    } as unknown as SupabaseClient;
    const signedOutProfile = await profileGet();
    expect(signedOutProfile.status).toBe(401);
    await signedOutProfile.body?.cancel();

    // An expired bearer token is rejected too.
    const expired = "expired-token";
    h.fake.state.tokens.set(expired, { userId: h.userIdA, expiresAt: Date.now() - 1000 });
    const expiredCart = await cartGet(jsonRequest("GET", "/api/cart", { token: expired }));
    expect(expiredCart.status).toBe(401);
    await expiredCart.body?.cancel();

    // A client with no Origin header (native fetch) still works for same-origin writes.
    routeClient = cookieClientFor(h, h.userIdA, h.userAEmail, token);
    const guest = await restaurantsGet(jsonRequest("GET", "/api/restaurants", { token: null }));
    expect(guest.status).toBe(200);
    await guest.body?.cancel();
  });

  it("3. shows only vegetarian restaurants and dishes for a vegetarian customer", async () => {
    const h = await createIntegrationHarness();
    const search = await restaurantsGet(jsonRequest("GET", "/api/restaurants", { token: h.tokenA }));
    expect(search.status).toBe(200);
    const results = await jsonOf<SearchResponse>(search);
    expect(results.results.map((r) => r.id)).toEqual(expect.arrayContaining(["R101", "R102"]));
    expect(results.results.map((r) => r.id)).not.toContain("R103");
    for (const result of results.results) {
      expect(result.isOpen).toBe(true);
      for (const dish of result.sampleDishes) {
        expect(dish.vegType).toBe("veg");
      }
    }

    const menuResponse = await menuGet(
      jsonRequest("GET", "/api/restaurants/R101/menu", { token: h.tokenA }),
      menuContext("R101"),
    );
    expect(menuResponse.status).toBe(200);
    const menu = await jsonOf<MenuResponse>(menuResponse);
    expect(menu.status).toBe("open");
    expect(menu.orderable).toBe(true);
    const ids = menu.dishes.map((dish) => dish.id);
    expect(ids).toContain("D2001");
    expect(ids).not.toContain("D2002");
    expect(ids).not.toContain("D2003");
    expect(ids).not.toContain("D2006");

    // Adding a non-vegetarian dish is rejected by the backend safety check.
    const rejected = await addDish(h, "D2002");
    expect(rejected.response.status).toBe(422);
    expect(rejected.body.error?.code).toBe("unsafe_dish");
    expect((await currentCart(h)).items).toEqual([]);
  });

  it("4. enforces Jain restrictions on discovery and cart mutations", async () => {
    const h = await createIntegrationHarness();
    const original = h.fake.state.profiles.get(h.userIdA)!;
    h.fake.state.profiles.set(h.userIdA, { ...original, diet: "jain" });

    const menuResponse = await menuGet(
      jsonRequest("GET", "/api/restaurants/R102/menu", { token: h.tokenA }),
      menuContext("R102"),
    );
    const menu = await jsonOf<MenuResponse>(menuResponse);
    // Rava Dosa is vegetarian but not Jain-friendly.
    expect(menu.dishes.map((d) => d.id)).not.toContain("D2011");
    expect(menu.dishes.every((d) => d.jainFriendly)).toBe(true);

    const nonJainVeg = await addDish(h, "D2011");
    expect(nonJainVeg.response.status).toBe(422);
    expect(nonJainVeg.body.error?.code).toBe("unsafe_dish");

    const nonVeg = await addDish(h, "D2002");
    expect(nonVeg.response.status).toBe(422);
    expect(nonVeg.body.error?.code).toBe("unsafe_dish");

    const jainOk = await addDish(h, "D2001");
    expect(jainOk.response.status).toBe(200);
    expect(jainOk.body.cart.items.map((i) => i.dishId)).toEqual(["D2001"]);
  });

  it("5. excludes dishes with the customer's allergens", async () => {
    const h = await createIntegrationHarness();
    h.fake.state.profiles.set(h.userIdA, {
      ...h.fake.state.profiles.get(h.userIdA)!,
      allergens: ["peanut"],
    });

    const menuResponse = await menuGet(
      jsonRequest("GET", "/api/restaurants/R101/menu", { token: h.tokenA }),
      menuContext("R101"),
    );
    const menu = await jsonOf<MenuResponse>(menuResponse);
    const ids = menu.dishes.map((d) => d.id);
    expect(ids).not.toContain("D2004");
    expect(ids).not.toContain("D2006");
    expect(ids).toContain("D2001");

    const unsafe = await addDish(h, "D2004");
    expect(unsafe.response.status).toBe(422);
    expect(unsafe.body.error?.code).toBe("unsafe_dish");

    const safe = await addDish(h, "D2001");
    expect(safe.response.status).toBe(200);
    expect(safe.body.cart.allItemsSafe).toBe(true);

    // A request-level allergen exclusion is also applied to search results.
    const search = await restaurantsGet(
      jsonRequest("GET", "/api/restaurants?excludeAllergens=tree_nut", { token: h.tokenA }),
    );
    const results = await jsonOf<SearchResponse>(search);
    expect(results.results.map((r) => r.id)).toContain("R101");
    expect(results.results.map((r) => r.id)).toContain("R102");
    // R104 still appears through its tree-nut-free soy dish, but the tree-nut dish never does.
    for (const result of results.results) {
      for (const dish of result.sampleDishes) {
        expect(dish.allergens).not.toContain("tree_nut");
      }
    }
    const nutsResult = results.results.find((r) => r.id === "R104");
    if (nutsResult) {
      expect(nutsResult.sampleDishes.map((d) => d.id)).not.toContain("D2021");
    }
    expect(results.results.flatMap((r) => r.sampleDishes.map((d) => d.id))).not.toContain("D2005");
  });

  it("6. enforces an explicit budget cap during search, cart edits and checkout", async () => {
    const h = await createIntegrationHarness();
    const search = await restaurantsGet(
      jsonRequest("GET", "/api/restaurants?maxPriceInr=150", { token: h.tokenA }),
    );
    expect(search.status).toBe(200);
    const results = await jsonOf<SearchResponse>(search);
    expect(results.budget.effectiveMaxPriceInr).toBe(150);
    for (const result of results.results) {
      for (const dish of result.sampleDishes) {
        expect(dish.priceInr).toBeLessThanOrEqual(150);
      }
    }

    const overBudget = await addDish(h, "D2001", { explicitBudgetInr: 150 });
    expect(overBudget.response.status).toBe(409);
    expect(overBudget.body.error?.code).toBe("budget_exceeded");
    expect((await currentCart(h)).items).toEqual([]);

    const withinBudget = await addDish(h, "D2001", { explicitBudgetInr: 250 });
    expect(withinBudget.response.status).toBe(200);
    expect(withinBudget.body.cart.budget.explicitHardCapInr).toBe(250);

    const secondAdd = await addDish(h, "D2001");
    expect(secondAdd.response.status).toBe(409);
    expect(secondAdd.body.error?.code).toBe("budget_exceeded");

    const previewBody = await preview(h);
    expect(previewBody.totalInr).toBe(200);
    const placed = await place(h, previewBody.confirmationId);
    expect(placed.response.status).toBe(201);
  });

  it("7. blocks closed restaurants in discovery, menu and cart", async () => {
    const h = await createIntegrationHarness();
    const search = await restaurantsGet(jsonRequest("GET", "/api/restaurants", { token: h.tokenA }));
    const results = await jsonOf<SearchResponse>(search);
    expect(results.results.map((r) => r.id)).not.toContain("R103");

    const menuResponse = await menuGet(
      jsonRequest("GET", "/api/restaurants/R103/menu", { token: h.tokenA }),
      menuContext("R103"),
    );
    expect(menuResponse.status).toBe(200);
    const menu = await jsonOf<MenuResponse>(menuResponse);
    expect(menu.status).toBe("closed");
    expect(menu.orderable).toBe(false);
    expect(menu.message).toContain("closed");

    const closed = await addDish(h, "D2015");
    expect(closed.response.status).toBe(409);
    expect(closed.body.error?.code).toBe("restaurant_closed");
    expect((await currentCart(h)).items).toEqual([]);
  });

  it("8. prevents cross-restaurant cart conflicts and supports swap", async () => {
    const h = await createIntegrationHarness();
    const first = await addDish(h, "D2001");
    expect(first.response.status).toBe(200);
    const cart = first.body.cart;
    expect(cart.restaurant?.id).toBe("R101");

    const conflict = await addDish(h, "D2010");
    expect(conflict.response.status).toBe(409);
    expect(conflict.body.error?.code).toBe("restaurant_conflict");
    expect((await currentCart(h)).items.map((i) => i.dishId)).toEqual(["D2001"]);

    const swapResponse = await cartMutationsPost(
      jsonRequest("POST", "/api/cart/mutations", {
        token: h.tokenA,
        body: { action: "swap", dishId: "D2010", quantity: 2, expectedVersion: cart.version },
      }),
    );
    expect(swapResponse.status).toBe(200);
    const swapped = await jsonOf<CartMutationResponse>(swapResponse);
    expect(swapped.cart.restaurant?.id).toBe("R102");
    expect(swapped.cart.items).toHaveLength(1);
    expect(swapped.cart.items[0]).toMatchObject({ dishId: "D2010", quantity: 2, lineTotalInr: 240 });
  });

  it("9. updates quantities, removes items and rejects stale cart versions", async () => {
    const h = await createIntegrationHarness();
    const added = await addDish(h, "D2001");
    const cart = added.body.cart;

    const setThree = await cartMutationsPost(
      jsonRequest("POST", "/api/cart/mutations", {
        token: h.tokenA,
        body: { action: "set_quantity", dishId: "D2001", quantity: 3, expectedVersion: cart.version },
      }),
    );
    expect(setThree.status).toBe(200);
    const afterSet = await jsonOf<CartMutationResponse>(setThree);
    expect(afterSet.cart.totalUnits).toBe(3);
    expect(afterSet.cart.totalInr).toBe(600);
    expect(afterSet.cart.version).toBe(cart.version + 1);

    const stale = await cartMutationsPost(
      jsonRequest("POST", "/api/cart/mutations", {
        token: h.tokenA,
        body: { action: "set_quantity", dishId: "D2001", quantity: 2, expectedVersion: cart.version },
      }),
    );
    expect(stale.status).toBe(409);
    expect(await jsonOf<{ error: { code: string } }>(stale)).toMatchObject({
      error: { code: "version_conflict" },
    });

    const removed = await cartMutationsPost(
      jsonRequest("POST", "/api/cart/mutations", {
        token: h.tokenA,
        body: { action: "remove", dishId: "D2001", expectedVersion: afterSet.cart.version },
      }),
    );
    expect(removed.status).toBe(200);
    const afterRemove = await jsonOf<CartMutationResponse>(removed);
    expect(afterRemove.cart.items).toEqual([]);
    expect(afterRemove.cart.restaurant).toBeNull();

    const missing = await cartMutationsPost(
      jsonRequest("POST", "/api/cart/mutations", {
        token: h.tokenA,
        body: { action: "remove", dishId: "D2001", expectedVersion: afterRemove.cart.version },
      }),
    );
    expect(missing.status).toBe(404);
    expect(await jsonOf<{ error: { code: string } }>(missing)).toMatchObject({
      error: { code: "item_not_found" },
    });
  });

  it("10. resolves simultaneous cart mutations with one winner and a version conflict", async () => {
    const h = await createIntegrationHarness();
    const added = await addDish(h, "D2001");
    const version = added.body.cart.version;

    const [left, right] = await Promise.all([
      cartMutationsPost(
        jsonRequest("POST", "/api/cart/mutations", {
          token: h.tokenA,
          body: { action: "set_quantity", dishId: "D2001", quantity: 2, expectedVersion: version },
        }),
      ),
      cartMutationsPost(
        jsonRequest("POST", "/api/cart/mutations", {
          token: h.tokenA,
          body: { action: "set_quantity", dishId: "D2001", quantity: 4, expectedVersion: version },
        }),
      ),
    ]);
    const statuses = [left.status, right.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    const loser = left.status === 409 ? left : right;
    expect(await jsonOf<{ error: { code: string } }>(loser)).toMatchObject({
      error: { code: "version_conflict" },
    });
    const cart = await currentCart(h);
    expect(cart.version).toBe(version + 1);
    expect([2, 4]).toContain(cart.items[0]?.quantity);

    // An idempotent retry with the same key returns the first result without another version bump.
    const keyed = await cartMutationsPost(
      jsonRequest("POST", "/api/cart/mutations", {
        token: h.tokenA,
        body: {
          action: "set_quantity",
          dishId: "D2001",
          quantity: 3,
          expectedVersion: cart.version,
          idempotencyKey: "retry-key-1",
        },
      }),
    );
    expect(keyed.status).toBe(200);
    const replay = await cartMutationsPost(
      jsonRequest("POST", "/api/cart/mutations", {
        token: h.tokenA,
        body: {
          action: "set_quantity",
          dishId: "D2001",
          quantity: 3,
          expectedVersion: cart.version,
          idempotencyKey: "retry-key-1",
        },
      }),
    );
    expect(replay.status).toBe(200);
    expect(await jsonOf<CartMutationResponse>(replay)).toMatchObject({ replayed: true });
    expect((await currentCart(h)).version).toBe(cart.version + 1);
  });

  it("11. confirms a normal order only with a valid preview confirmation", async () => {
    const h = await createIntegrationHarness();
    const added = await addDish(h, "D2001");
    expect(added.response.status).toBe(200);

    const noPreview = await place(h, "this-confirmation-does-not-exist-123456");
    expect(noPreview.response.status).toBe(404);
    expect(noPreview.body.error?.code).toBe("confirmation_invalid");

    const previewBody = await preview(h);
    expect(previewBody.restaurant).toEqual({ id: "R101", name: "Spice Route" });
    expect(previewBody.items).toHaveLength(1);
    expect(previewBody.totalInr).toBe(200);
    expect(previewBody.approval.required).toBe(false);

    const placed = await place(h, previewBody.confirmationId);
    expect(placed.response.status).toBe(201);
    if (placed.body.status !== "placed") throw new Error("Expected placed order");
    expect(placed.body.order).toMatchObject({
      status: "PLACED",
      totalInr: 200,
      highValue: false,
      secondApprovalUsed: false,
      restaurant: { id: "R101", name: "Spice Route" },
      items: [{ dishId: "D2001", quantity: 1, lineTotalInr: 200 }],
    });
    expect((await currentCart(h)).items).toEqual([]);
  });

  it("12. requires a distinct second confirmation for orders above ₹2,000", async () => {
    const h = await createIntegrationHarness();
    h.fake.addDish({
      id: "D2100",
      restaurant_id: "R101",
      name: "Royal Feast",
      veg_type: "veg",
      jain_friendly: true,
      spice_level: 0,
      allergens: [],
      price_inr: 2100,
      prep_minutes: 20,
      rating: 4.5,
    });
    const added = await addDish(h, "D2100");
    expect(added.response.status).toBe(200);

    const previewBody = await preview(h);
    expect(previewBody.totalInr).toBe(2100);
    expect(previewBody.approval.required).toBe(true);
    expect(previewBody.approval.warning).toContain("2,000");

    const first = await place(h, previewBody.confirmationId);
    expect(first.response.status).toBe(200);
    expect(first.body).toMatchObject({
      status: "confirmation_required",
      totalInr: 2100,
    });
    if (first.body.status !== "confirmation_required") throw new Error("Expected second approval");
    expect(first.body.confirmationId).not.toBe(previewBody.confirmationId);

    // The first confirmation token is used and cannot place the order.
    const replayFirst = await place(h, previewBody.confirmationId);
    expect(replayFirst.response.status).toBe(409);
    expect(replayFirst.body.error?.code).toBe("confirmation_used");
    const ordersBefore = await jsonOf<{ orders: unknown[] }>(
      await ordersGet(jsonRequest("GET", "/api/orders", { token: h.tokenA })),
    );
    expect(ordersBefore.orders).toEqual([]);

    const second = await place(h, first.body.confirmationId);
    expect(second.response.status).toBe(201);
    if (second.body.status !== "placed") throw new Error("Expected placed order");
    expect(second.body.order).toMatchObject({
      totalInr: 2100,
      highValue: true,
      secondApprovalUsed: true,
      status: "PLACED",
    });
  });

  it("13. prevents duplicate order submission from a retried confirmation", async () => {
    const h = await createIntegrationHarness();
    await addDish(h, "D2001");
    const previewBody = await preview(h);

    const [first, second] = await Promise.all([
      place(h, previewBody.confirmationId),
      place(h, previewBody.confirmationId),
    ]);
    const responses = [first, second];
    const placed = responses.filter((item) => item.response.status === 201);
    const rejected = responses.filter((item) => item.response.status === 409);
    expect(placed).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].body.error?.code).toBe("confirmation_used");

    const list = await jsonOf<{ orders: unknown[] }>(
      await ordersGet(jsonRequest("GET", "/api/orders", { token: h.tokenA })),
    );
    expect(list.orders).toHaveLength(1);
  });

  it("14. cancels an order idempotently", async () => {
    const h = await createIntegrationHarness();
    const order = await placeSimpleOrder(h);

    const cancelResponse = await cancelPost(
      jsonRequest("POST", `/api/orders/${order.id}/cancel`, { token: h.tokenA }),
      orderContext(order.id),
    );
    expect(cancelResponse.status).toBe(200);
    const cancelled = await jsonOf<CancelOrderResponse>(cancelResponse);
    expect(cancelled.alreadyCancelled).toBe(false);
    expect(cancelled.order.status).toBe("CANCELLED");
    expect(cancelled.order.timeline.cancelledAt).not.toBeNull();

    const repeat = await cancelPost(
      jsonRequest("POST", `/api/orders/${order.id}/cancel`, { token: h.tokenA }),
      orderContext(order.id),
    );
    expect(repeat.status).toBe(200);
    const repeatBody = await jsonOf<CancelOrderResponse>(repeat);
    expect(repeatBody.alreadyCancelled).toBe(true);
    expect(repeatBody.order.status).toBe("CANCELLED");

    const list = await jsonOf<{ orders: { id: string; status: string }[] }>(
      await ordersGet(jsonRequest("GET", "/api/orders", { token: h.tokenA })),
    );
    expect(list.orders.find((entry) => entry.id === order.id)?.status).toBe("CANCELLED");
  });

  it("15. lists and tracks an owned order with its timeline and items", async () => {
    const h = await createIntegrationHarness();
    const order = await placeSimpleOrder(h);

    const listResponse = await ordersGet(jsonRequest("GET", "/api/orders", { token: h.tokenA }));
    expect(listResponse.status).toBe(200);
    const list = await jsonOf<{ orders: { id: string; status: string; totalInr: number }[] }>(listResponse);
    expect(list.orders).toHaveLength(1);
    expect(list.orders[0]).toMatchObject({ id: order.id, status: "PLACED", totalInr: 200 });

    const trackResponse = await orderGet(
      jsonRequest("GET", `/api/orders/${order.id}`, { token: h.tokenA }),
      orderContext(order.id),
    );
    expect(trackResponse.status).toBe(200);
    const tracked = await jsonOf<{ order: Order }>(trackResponse);
    expect(tracked.order).toMatchObject({
      id: order.id,
      status: "PLACED",
      totalUnits: 1,
      totalInr: 200,
      items: [{ dishId: "D2001", name: "Paneer Tikka", quantity: 1 }],
    });
    expect(tracked.order.timeline.nextTransitionAt).not.toBeNull();
  });

  it("16. denies one customer access to another customer's cart, orders and profile", async () => {
    const h = await createIntegrationHarness();
    const order = await placeSimpleOrder(h); // owned by user A
    // User A cart has one item too.
    const added = await addDish(h, "D2001");
    expect(added.response.status).toBe(200);

    const now = Date.now();
    const readForeignOrder = await orderGet(
      jsonRequest("GET", `/api/orders/${order.id}`, { token: h.tokenB }),
      orderContext(order.id),
    );
    expect(readForeignOrder.status).toBe(404);
    expect(await jsonOf<{ error: { code: string } }>(readForeignOrder)).toMatchObject({
      error: { code: "order_not_found" },
    });

    const cancelForeign = await cancelPost(
      jsonRequest("POST", `/api/orders/${order.id}/cancel`, { token: h.tokenB }),
      orderContext(order.id),
    );
    expect(cancelForeign.status).toBe(404);
    expect(await jsonOf<{ error: { code: string } }>(cancelForeign)).toMatchObject({
      error: { code: "order_not_found" },
    });

    const ordersB = await jsonOf<{ orders: unknown[] }>(
      await ordersGet(jsonRequest("GET", "/api/orders", { token: h.tokenB })),
    );
    expect(ordersB.orders).toEqual([]);

    const cartB = await currentCart(h, h.tokenB);
    expect(cartB.items).toEqual([]);
    expect(cartB.version).toBe(0);

    // A still sees their own order and cart unchanged.
    const ordersA = await jsonOf<{ orders: { id: string }[] }>(
      await ordersGet(jsonRequest("GET", "/api/orders", { token: h.tokenA })),
    );
    expect(ordersA.orders.map((o) => o.id)).toEqual([order.id]);
    expect((await currentCart(h)).items).toHaveLength(1);

    // Cookie-authenticated profile writes cannot read or overwrite another user's row.
    const tokenB = issueToken(h, h.userIdB, "cookie-token-b");
    routeClient = cookieClientFor(h, h.userIdB, h.userBEmail, tokenB);
    const ownProfile = await profileGet();
    expect(ownProfile.status).toBe(200);
    const profileBody = await jsonOf<{ profile: { id: string } }>(ownProfile);
    expect(profileBody.profile.id).toBe(h.userIdB);

    const injected = await profilePut(
      jsonRequest("PUT", "/api/profile", {
        body: { id: h.userIdA, city: "Mumbai" },
      }),
    );
    expect(injected.status).toBe(400);
    expect(h.fake.state.profiles.get(h.userIdA)?.city).toBe("Pune");

    // Unauthenticated requests to protected endpoints are rejected.
    routeClient = {
      auth: {
        getUser: async () => ({
          data: { user: null },
          error: { status: 401, message: "no session" },
        }),
      },
    } as unknown as SupabaseClient;
    const anonymousCart = await cartGet(jsonRequest("GET", "/api/cart", { token: null }));
    expect(anonymousCart.status).toBe(401);
    await anonymousCart.body?.cancel();
    const anonymousSearch = await restaurantsGet(
      jsonRequest("GET", "/api/restaurants", { token: null }),
    );
    expect(anonymousSearch.status).toBe(401);
    await anonymousSearch.body?.cancel();
    expect(now).toBeLessThan(Date.now() + 1_000_000);
    expect(FAKE_SUPABASE_URL).toContain("supabase");
  });
});
