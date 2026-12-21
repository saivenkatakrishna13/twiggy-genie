import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import {
  FAKE_PUBLISHABLE_KEY,
  FAKE_SECRET_KEY,
  FAKE_SUPABASE_URL,
  createFakeSupabase,
  type FakeHandler,
} from "@/test/fake-supabase";
import { fakeClientForToken } from "@/test/catalogue-fixture";
import { applyCartMutation, readCartState } from "./store";

const CART_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function setup(rpcHandler?: FakeHandler) {
  const fake = createFakeSupabase({
    overrides: rpcHandler ? { cartMutation: rpcHandler } : {},
  });
  const user = fake.addUser({ email: "cart@example.test" });
  const token = "cart-token-1";
  fake.state.tokens.set(token, { userId: user.id, expiresAt: Date.now() + 600_000 });
  const client = fakeClientForToken(fake, token);
  return { fake, user, client, token };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("cart store reads", () => {
  it("returns an empty cart state when the user has no cart and isolates users", async () => {
    const { fake, user, client } = setup();
    const empty = await readCartState(client, user.id);
    expect(empty).toEqual({
      ok: true,
      data: {
        cartId: null,
        restaurantId: null,
        version: 0,
        explicitBudgetInr: null,
        requestDiet: null,
        requestAllergens: [],
        requestVegetarianOnly: false,
        items: [],
      },
    });

    fake.setCart({
      id: CART_ID,
      user_id: user.id,
      restaurant_id: "R101",
      explicit_budget_inr: 300,
      request_diet: "veg",
      request_allergens: ["peanut"],
      request_vegetarian_only: true,
      version: 2,
    });
    fake.addCartItem({ cart_id: CART_ID, user_id: user.id, dish_id: "D2004", quantity: 1 });
    fake.addCartItem({ cart_id: CART_ID, user_id: user.id, dish_id: "D2001", quantity: 2 });

    const other = fake.addUser({ email: "other@example.test" });
    const otherToken = "cart-token-other";
    fake.state.tokens.set(otherToken, { userId: other.id, expiresAt: Date.now() + 600_000 });
    const otherClient = fakeClientForToken(fake, otherToken);
    const otherState = await readCartState(otherClient, other.id);
    expect(otherState.ok && otherState.data.version).toBe(0);

    const state = await readCartState(client, user.id);
    expect(state).toEqual({
      ok: true,
      data: {
        cartId: CART_ID,
        restaurantId: "R101",
        version: 2,
        explicitBudgetInr: 300,
        requestDiet: "veg",
        requestAllergens: ["peanut"],
        requestVegetarianOnly: true,
        items: [
          { dishId: "D2001", quantity: 2 },
          { dishId: "D2004", quantity: 1 },
        ],
      },
    });
  });

  it("fails closed on malformed cart rows", async () => {
    const { fake, user, client } = setup();
    fake.setCart({
      id: CART_ID,
      user_id: user.id,
      restaurant_id: null,
      explicit_budget_inr: null,
      request_diet: null,
      request_allergens: [],
      request_vegetarian_only: false,
      version: 0,
    });
    expect(await readCartState(client, user.id)).toEqual({ ok: false, reason: "unavailable" });
  });
});

describe("cart store mutations", () => {
  it("sends only expected RPC parameters and maps a successful state", async () => {
    let capturedBody: unknown;
    const { fake, user, client, token } = setup((context) => {
      capturedBody = context.body;
      return Response.json({
        ok: true,
        replayed: false,
        state: {
          cart_id: CART_ID,
          restaurant_id: "R101",
          version: 1,
          explicit_budget_inr: 250,
          request_diet: "veg",
          request_allergens: ["peanuts"],
          request_vegetarian_only: true,
          items: [
            { dish_id: "D0001", quantity: 2 },
            { dish_id: "D0002", quantity: 1 },
          ],
        },
      });
    });

    const result = await applyCartMutation(client, {
      operation: "add",
      expectedVersion: 0,
      dishId: "D0001",
      quantity: 2,
      restrictions: { diet: "veg", excludeAllergens: ["peanuts"], vegetarianOnly: true },
      hasExplicitBudget: true,
      explicitBudgetInr: 250,
      idempotencyKey: "key-1",
      requestHash: "hash-1",
    });

    expect(capturedBody).toEqual({
      p_operation: "add",
      p_payload: {
        expected_version: 0,
        dish_id: "D0001",
        quantity: 2,
        explicit_budget_inr: 250,
        restrictions: {
          diet: "veg",
          exclude_allergens: ["peanuts"],
          vegetarian_only: true,
        },
      },
      p_idempotency_key: "key-1",
      p_request_hash: "hash-1",
    });
    expect(result).toEqual({
      ok: true,
      replayed: false,
      state: {
        cartId: CART_ID,
        restaurantId: "R101",
        version: 1,
        explicitBudgetInr: 250,
        requestDiet: "veg",
        requestAllergens: ["peanuts"],
        requestVegetarianOnly: true,
        items: [
          { dishId: "D0001", quantity: 2 },
          { dishId: "D0002", quantity: 1 },
        ],
      },
    });

    const rpcCall = fake.state.calls.find(
      (call) => call.path === "/rest/v1/rpc/apply_cart_mutation",
    );
    expect(rpcCall?.method).toBe("POST");
    expect(rpcCall?.headers.get("authorization")).toBe(`Bearer ${token}`);
    expect(rpcCall?.headers.get("apikey")).toBe(FAKE_PUBLISHABLE_KEY);
    for (const call of fake.state.calls) {
      const headers = JSON.stringify([...call.headers.entries()]);
      expect(headers).not.toContain(FAKE_SECRET_KEY);
    }
    expect(user.id).toBeTruthy();
  });

  it("maps rejected results with safe fields and handles outages or malformed responses", async () => {
    const rejectedHandler: FakeHandler = () =>
      Response.json({
        ok: false,
        code: "version_conflict",
        current_version: 4,
        missing_fields: ["city"],
        cap_inr: 100,
      });
    const rejected = setup(rejectedHandler);
    expect(
      await applyCartMutation(rejected.client, {
        operation: "clear",
        expectedVersion: 2,
        hasExplicitBudget: false,
        explicitBudgetInr: null,
        requestHash: "hash",
      }),
    ).toEqual({
      ok: false,
      reason: "rejected",
      code: "version_conflict",
      currentVersion: 4,
      missingFields: ["city"],
      capInr: 100,
    });

    const malformed = setup(() => Response.json({ ok: "yes" }));
    expect(
      await applyCartMutation(malformed.client, {
        operation: "clear",
        expectedVersion: 0,
        hasExplicitBudget: false,
        explicitBudgetInr: null,
        requestHash: "hash",
      }),
    ).toEqual({ ok: false, reason: "unavailable" });

    const outage = setup(() =>
      Response.json({ code: "unavailable", message: "Provider diagnostic: outage" }, { status: 500 }),
    );
    expect(
      await applyCartMutation(outage.client, {
        operation: "clear",
        expectedVersion: 0,
        hasExplicitBudget: false,
        explicitBudgetInr: null,
        requestHash: "hash",
      }),
    ).toEqual({ ok: false, reason: "unavailable" });

    const noOverride = setup();
    expect(
      await applyCartMutation(noOverride.client, {
        operation: "clear",
        expectedVersion: 0,
        hasExplicitBudget: false,
        explicitBudgetInr: null,
        requestHash: "hash",
      }),
    ).toEqual({ ok: false, reason: "unavailable" });
    expect(FAKE_SUPABASE_URL).toContain("test.supabase.co");
  });
});
