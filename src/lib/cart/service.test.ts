import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  state: {
    cartId: null as string | null,
    restaurantId: null as string | null,
    version: 0,
    explicitBudgetInr: null as number | null,
    requestDiet: null as "veg" | "jain" | "eggetarian" | "nonveg" | null,
    requestAllergens: [] as string[],
    requestVegetarianOnly: false,
    items: [] as { dishId: string; quantity: number }[],
  },
  idem: new Map<string, { operation: string; hash: string; state: unknown }>(),
  calls: [] as Record<string, unknown>[],
  unavailable: false,
  readUnavailable: false,
  nextReject: null as Record<string, unknown> | null,
  dishRestaurant: {
    D2001: "R101",
    D2002: "R101",
    D2003: "R101",
    D2004: "R101",
    D2005: "R101",
    D2006: "R101",
    D2010: "R102",
    D2011: "R102",
    D2015: "R103",
    D2020: "R104",
    D2021: "R104",
    D2022: "R104",
    D2023: "R104",
    D2024: "R104",
  } as Record<string, string>,
}));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/cart/store", () => ({
  readCartState: vi.fn(async () => {
    if (h.unavailable || h.readUnavailable) {
      return { ok: false, reason: "unavailable" };
    }
    return { ok: true, data: structuredClone(h.state) };
  }),
  applyCartMutation: vi.fn(async (_supabase: unknown, request: Record<string, unknown>) => {
    if (h.unavailable) {
      return { ok: false, reason: "unavailable" };
    }
    h.calls.push(structuredClone(request));
    if (h.nextReject) {
      const reject = h.nextReject;
      h.nextReject = null;
      return reject;
    }
    const idempotencyKey = request.idempotencyKey as string | undefined;
    if (idempotencyKey) {
      const existing = h.idem.get(idempotencyKey);
      if (existing) {
        if (existing.operation !== request.operation || existing.hash !== request.requestHash) {
          return { ok: false, reason: "rejected", code: "idempotency_conflict" };
        }
        return { ok: true, replayed: true, state: structuredClone(existing.state) };
      }
    }
    if (request.expectedVersion !== h.state.version) {
      return {
        ok: false,
        reason: "rejected",
        code: "version_conflict",
        currentVersion: h.state.version,
      };
    }
    const next = structuredClone(h.state);
    next.version += 1;
    next.cartId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const operation = request.operation as string;
    const dishId = request.dishId as string | undefined;
    const quantity = request.quantity as number | undefined;
    if (operation === "add" && dishId && quantity !== undefined) {
      if (!next.restaurantId) next.restaurantId = h.dishRestaurant[dishId];
      const existing = next.items.find((item) => item.dishId === dishId);
      if (existing) existing.quantity += quantity;
      else next.items.push({ dishId, quantity });
    } else if (operation === "swap" && dishId && quantity !== undefined) {
      next.restaurantId = h.dishRestaurant[dishId];
      next.items = [{ dishId, quantity }];
    } else if (operation === "set_quantity" && dishId && quantity !== undefined) {
      const existing = next.items.find((item) => item.dishId === dishId);
      if (existing) existing.quantity = quantity;
    } else if (operation === "remove" && dishId) {
      next.items = next.items.filter((item) => item.dishId !== dishId);
      if (next.items.length === 0) next.restaurantId = null;
    } else if (operation === "clear") {
      next.items = [];
      next.restaurantId = null;
      next.explicitBudgetInr = null;
      next.requestDiet = null;
      next.requestAllergens = [];
      next.requestVegetarianOnly = false;
    }
    const restrictions = request.restrictions as
      | { diet?: typeof next.requestDiet; excludeAllergens?: string[]; vegetarianOnly?: boolean }
      | undefined;
    if (restrictions) {
      if (restrictions.diet) {
        const rank = { nonveg: 0, eggetarian: 1, veg: 2, jain: 3 } as const;
        if (!next.requestDiet || rank[restrictions.diet] > rank[next.requestDiet]) {
          next.requestDiet = restrictions.diet;
        }
      }
      if (restrictions.excludeAllergens) {
        next.requestAllergens = [
          ...new Set([...next.requestAllergens, ...restrictions.excludeAllergens]),
        ].sort();
      }
      if (restrictions.vegetarianOnly === true) {
        next.requestVegetarianOnly = true;
      }
    }
    if (request.hasExplicitBudget) {
      next.explicitBudgetInr = request.explicitBudgetInr as number | null;
    }
    h.state = next;
    if (idempotencyKey) {
      h.idem.set(idempotencyKey, {
        operation,
        hash: request.requestHash as string,
        state: structuredClone(next),
      });
    }
    return { ok: true, replayed: false, state: structuredClone(next) };
  }),
}));

import { setupCatalogueFake } from "@/test/catalogue-fixture";
import {
  addToCart,
  clearCart,
  mutateCart,
  removeCartItem,
  setCartBudget,
  setCartQuantity,
  swapCartItem,
  viewCart,
} from "./service";

function resetStore(initial: Partial<typeof h.state> = {}) {
  h.state = {
    cartId: null,
    restaurantId: null,
    version: 0,
    explicitBudgetInr: null,
    requestDiet: null,
    requestAllergens: [],
    requestVegetarianOnly: false,
    items: [],
    ...initial,
  };
  h.idem.clear();
  h.calls = [];
  h.unavailable = false;
  h.readUnavailable = false;
  h.nextReject = null;
}

beforeEach(() => {
  resetStore();
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("viewCart", () => {
  it("returns a stable empty cart for a new user and uses profile budget defaults", async () => {
    const fake = setupCatalogueFake({ profile: { default_budget_inr: 500 } });
    const first = await viewCart(fake.client, fake.userId);
    const second = await viewCart(fake.client, fake.userId);
    expect(first).toEqual(second);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.data).toMatchObject({
      version: 0,
      restaurant: null,
      items: [],
      totalUnits: 0,
      subtotalInr: 0,
      totalInr: 0,
      currency: "INR",
      allItemsSafe: true,
      warnings: [],
      budget: {
        explicitHardCapInr: null,
        storedDefaultBudgetInr: 500,
        defaultBudgetExceeded: false,
        explicitCapExceeded: false,
      },
      restrictions: { diet: null, allergens: [], vegetarianOnly: false },
    });
  });

  it("computes integer totals from trusted catalogue prices and warns about default budgets", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg", default_budget_inr: 100 } });
    resetStore({
      cartId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      restaurantId: "R101",
      version: 3,
      items: [
        { dishId: "D2004", quantity: 1 },
        { dishId: "D2001", quantity: 2 },
      ],
    });
    const result = await viewCart(fake.client, fake.userId);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.items.map((item) => item.dishId)).toEqual(["D2001", "D2004"]);
    expect(result.data.items[0]).toMatchObject({
      dishId: "D2001",
      restaurantId: "R101",
      unitPriceInr: 200,
      quantity: 2,
      lineTotalInr: 400,
      safe: true,
      safetyReason: null,
    });
    expect(result.data.items[1]).toMatchObject({ dishId: "D2004", unitPriceInr: 90, lineTotalInr: 90 });
    expect(result.data).toMatchObject({
      totalUnits: 3,
      subtotalInr: 490,
      totalInr: 490,
      allItemsSafe: true,
      restaurant: { id: "R101", isOpen: true },
      budget: {
        explicitHardCapInr: null,
        storedDefaultBudgetInr: 100,
        defaultBudgetExceeded: true,
        explicitCapExceeded: false,
      },
    });
    expect(result.data.warnings.map((warning) => warning.code)).toEqual([
      "default_budget_exceeded",
    ]);
  });

  it("flags closed restaurants and out-of-city carts without hiding safely priced items", async () => {
    const fake = setupCatalogueFake({ profile: { city: "Delhi", diet: "veg" } });
    resetStore({
      cartId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      restaurantId: "R103",
      version: 1,
      items: [{ dishId: "D2015", quantity: 1 }],
    });
    const result = await viewCart(fake.client, fake.userId);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const codes = result.data.warnings.map((warning) => warning.code);
    expect(codes).toContain("restaurant_closed");
    expect(codes).toContain("outside_profile_city");
    expect(result.data.restaurant).toMatchObject({ id: "R103", isOpen: false });
    expect(result.data.subtotalInr).toBe(100);
  });

  it("detects newly unsafe items after profile changes and applies stored request restrictions", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg", allergens: ["dairy"] } });
    resetStore({
      cartId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      restaurantId: "R101",
      version: 2,
      items: [
        { dishId: "D2001", quantity: 1 },
        { dishId: "D2002", quantity: 1 },
        { dishId: "D2003", quantity: 1 },
        { dishId: "D2004", quantity: 1 },
        { dishId: "D2005", quantity: 1 },
      ],
    });
    const result = await viewCart(fake.client, fake.userId);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const byId = new Map(result.data.items.map((item) => [item.dishId, item]));
    expect(byId.get("D2002")).toMatchObject({ safe: false, safetyReason: "DIET_MISMATCH" });
    expect(byId.get("D2003")).toMatchObject({ safe: false, safetyReason: "DIET_MISMATCH" });
    expect(byId.get("D2001")).toMatchObject({ safe: false, safetyReason: "ALLERGEN_CONFLICT" });
    expect(byId.get("D2004")).toMatchObject({ safe: true, safetyReason: null });
    expect(byId.get("D2005")).toMatchObject({ safe: false, safetyReason: "ALLERGEN_CONFLICT" });
    expect(result.data.allItemsSafe).toBe(false);

    h.state.requestDiet = "jain";
    h.state.requestAllergens = ["peanut"];
    h.state.requestVegetarianOnly = true;
    const restricted = await viewCart(fake.client, fake.userId);
    expect(restricted.ok).toBe(true);
    if (!restricted.ok) return;
    const restrictedById = new Map(restricted.data.items.map((item) => [item.dishId, item]));
    expect(restrictedById.get("D2004")).toMatchObject({ safe: false, safetyReason: "ALLERGEN_CONFLICT" });
    expect(restrictedById.get("D2002")).toMatchObject({ safe: false, safetyReason: "DIET_MISMATCH" });
    expect(restrictedById.get("D2003")).toMatchObject({ safe: false, safetyReason: "DIET_MISMATCH" });
    expect(restricted.data.restrictions).toEqual({
      diet: "jain",
      allergens: ["peanut"],
      vegetarianOnly: true,
    });
  });

  it("maps missing profile and unavailable reads to typed failures", async () => {
    const fake = setupCatalogueFake();
    fake.fake.state.profiles.delete(fake.userId);
    expect(await viewCart(fake.client, fake.userId)).toMatchObject({
      ok: false,
      code: "profile_not_found",
    });

    const fake2 = setupCatalogueFake();
    h.readUnavailable = true;
    expect(await viewCart(fake2.client, fake2.userId)).toMatchObject({
      ok: false,
      code: "unavailable",
    });
  });
});

describe("addToCart and mutation prechecks", () => {
  it("supports simple add with default quantity and merge, then removal and clear", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg" } });
    const added = await addToCart(fake.client, fake.userId, { dishId: "D2001" });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.data.replayed).toBe(false);
    expect(added.data.cart).toMatchObject({
      version: 1,
      totalUnits: 1,
      subtotalInr: 200,
      restaurant: { id: "R101" },
    });
    expect(h.calls[0]).toMatchObject({ operation: "add", dishId: "D2001", quantity: 1 });

    const merged = await addToCart(fake.client, fake.userId, { dishId: "D2001", quantity: 2 });
    expect(merged.ok && merged.data.cart).toMatchObject({ version: 2, totalUnits: 3, subtotalInr: 600 });

    const set = await setCartQuantity(fake.client, fake.userId, { dishId: "D2001", quantity: 4 });
    expect(set.ok && set.data.cart).toMatchObject({ version: 3, totalUnits: 4, subtotalInr: 800 });

    const removed = await removeCartItem(fake.client, fake.userId, { dishId: "D2001" });
    expect(removed.ok && removed.data.cart).toMatchObject({
      version: 4,
      items: [],
      restaurant: null,
      totalUnits: 0,
      subtotalInr: 0,
    });

    await addToCart(fake.client, fake.userId, { dishId: "D2001" });
    const cleared = await clearCart(fake.client, fake.userId);
    expect(cleared.ok && cleared.data.cart).toMatchObject({
      version: 6,
      items: [],
      restaurant: null,
      allItemsSafe: true,
    });
  });

  it("rejects incomplete profiles, missing dishes, closed restaurants and out-of-city dishes before any write", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg" } });
    fake.profile.diet = null;
    expect(await addToCart(fake.client, fake.userId, { dishId: "D2001" })).toMatchObject({
      ok: false,
      code: "profile_incomplete",
      details: { missingFields: ["diet"] },
    });
    fake.profile.diet = "veg";
    fake.profile.city = null;
    expect(await addToCart(fake.client, fake.userId, { dishId: "D2001" })).toMatchObject({
      ok: false,
      code: "profile_incomplete",
      details: { missingFields: ["city"] },
    });
    fake.profile.city = "Pune";

    expect(await addToCart(fake.client, fake.userId, { dishId: "D9999" })).toMatchObject({
      ok: false,
      code: "dish_not_found",
    });
    expect(await addToCart(fake.client, fake.userId, { dishId: "D2015" })).toMatchObject({
      ok: false,
      code: "restaurant_closed",
    });
    fake.profile.city = "Mumbai";
    expect(await addToCart(fake.client, fake.userId, { dishId: "D2001" })).toMatchObject({
      ok: false,
      code: "out_of_city",
    });
    expect(h.calls).toEqual([]);
    expect(h.state.version).toBe(0);
    expect(h.state.items).toEqual([]);
  });

  it("rejects mixed restaurants without deleting existing lines", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg" } });
    resetStore({
      cartId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      restaurantId: "R102",
      version: 1,
      items: [{ dishId: "D2010", quantity: 1 }],
    });
    const conflict = await addToCart(fake.client, fake.userId, { dishId: "D2001" });
    expect(conflict).toMatchObject({ ok: false, code: "restaurant_conflict" });
    expect(h.calls).toEqual([]);
    expect(h.state).toMatchObject({
      version: 1,
      restaurantId: "R102",
      items: [{ dishId: "D2010", quantity: 1 }],
    });

    const swapped = await swapCartItem(fake.client, fake.userId, { dishId: "D2001", quantity: 1 });
    expect(swapped.ok && swapped.data.cart).toMatchObject({
      version: 2,
      restaurant: { id: "R101" },
      items: [{ dishId: "D2001", quantity: 1 }],
    });
  });

  it("enforces safety for stored profiles, request-only allergens and unsafe swaps", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg", allergens: [] } });
    expect(await addToCart(fake.client, fake.userId, { dishId: "D2002" })).toMatchObject({
      ok: false,
      code: "unsafe_dish",
      details: { reason: "DIET_MISMATCH" },
    });
    expect(await addToCart(fake.client, fake.userId, { dishId: "D2003" })).toMatchObject({
      ok: false,
      code: "unsafe_dish",
      details: { reason: "DIET_MISMATCH" },
    });
    expect(
      await addToCart(fake.client, fake.userId, {
        dishId: "D2004",
        restrictions: { excludeAllergens: [" Peanuts "] },
      }),
    ).toMatchObject({ ok: false, code: "unsafe_dish", details: { reason: "ALLERGEN_CONFLICT" } });
    expect(h.calls).toEqual([]);

    // Existing request restrictions stay active on later edits.
    resetStore({
      cartId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      restaurantId: "R101",
      version: 1,
      requestAllergens: ["peanut"],
      items: [{ dishId: "D2001", quantity: 1 }],
    });
    expect(await addToCart(fake.client, fake.userId, { dishId: "D2004" })).toMatchObject({
      ok: false,
      code: "unsafe_dish",
      details: { reason: "ALLERGEN_CONFLICT" },
    });

    // An unsafe replacement never deletes the previous item.
    const failedSwap = await swapCartItem(fake.client, fake.userId, { dishId: "D2002", quantity: 2 });
    expect(failedSwap).toMatchObject({ ok: false, code: "unsafe_dish" });
    expect(h.calls).toEqual([]);
    expect(h.state.items).toEqual([{ dishId: "D2001", quantity: 1 }]);
    expect(h.state.version).toBe(1);
  });

  it("allows removal and rejects quantity changes for an item that became unsafe after a profile change", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg", allergens: [] } });
    resetStore({
      cartId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      restaurantId: "R101",
      version: 1,
      items: [{ dishId: "D2001", quantity: 1 }],
    });
    fake.profile.allergens = ["dairy"];
    const blocked = await setCartQuantity(fake.client, fake.userId, { dishId: "D2001", quantity: 2 });
    expect(blocked).toMatchObject({ ok: false, code: "unsafe_dish" });
    expect(h.calls).toEqual([]);
    expect(h.state).toMatchObject({ version: 1, items: [{ dishId: "D2001", quantity: 1 }] });

    const removed = await removeCartItem(fake.client, fake.userId, { dishId: "D2001" });
    expect(removed.ok && removed.data.cart).toMatchObject({ version: 2, items: [], restaurant: null });
  });

  it("treats the stored default budget as a warning and an explicit cap as a hard boundary", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg", default_budget_inr: 100 } });

    const warningOnly = await addToCart(fake.client, fake.userId, { dishId: "D2001" });
    expect(warningOnly.ok).toBe(true);
    if (warningOnly.ok) {
      expect(warningOnly.data.cart.budget).toMatchObject({
        explicitHardCapInr: null,
        storedDefaultBudgetInr: 100,
        defaultBudgetExceeded: true,
      });
      expect(warningOnly.data.cart.warnings.map((w) => w.code)).toContain("default_budget_exceeded");
    }
    await clearCart(fake.client, fake.userId);

    const tooLow = await addToCart(fake.client, fake.userId, {
      dishId: "D2001",
      explicitBudgetInr: 150,
    });
    expect(tooLow).toMatchObject({
      ok: false,
      code: "budget_exceeded",
      details: { capInr: 150, totalInr: 200 },
    });
    expect(h.calls).toHaveLength(2); // warningOnly add + clear only

    const exact = await addToCart(fake.client, fake.userId, {
      dishId: "D2001",
      explicitBudgetInr: 200,
    });
    expect(exact.ok).toBe(true);
    if (exact.ok) {
      expect(exact.data.cart.budget).toMatchObject({
        explicitHardCapInr: 200,
        explicitCapExceeded: false,
      });
      expect(exact.data.cart.warnings.map((w) => w.code)).toContain("default_budget_exceeded");
    }

    expect(
      await addToCart(fake.client, fake.userId, { dishId: "D2004", quantity: 1, explicitBudgetInr: 200 }),
    ).toMatchObject({ ok: false, code: "budget_exceeded" });

    const raised = await setCartBudget(fake.client, fake.userId, { explicitBudgetInr: 300 });
    expect(raised.ok && raised.data.cart.budget.explicitHardCapInr).toBe(300);
    const added = await addToCart(fake.client, fake.userId, { dishId: "D2004" });
    expect(added.ok && added.data.cart.subtotalInr).toBe(290);
    const lowered = await setCartBudget(fake.client, fake.userId, { explicitBudgetInr: 250 });
    expect(lowered).toMatchObject({ ok: false, code: "budget_exceeded" });
    const clearedCap = await setCartBudget(fake.client, fake.userId, { explicitBudgetInr: null });
    expect(clearedCap.ok && clearedCap.data.cart.budget.explicitHardCapInr).toBeNull();
  });

  it("keeps totals above 2000 available with valid quantities", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "nonveg" } });
    const added = await addToCart(fake.client, fake.userId, { dishId: "D2002", quantity: 10 });
    expect(added.ok && added.data.cart.subtotalInr).toBe(3000);
    expect(added.ok && added.data.cart.totalUnits).toBe(10);
  });

  it("replays an exact-cap addition and a removal before checking the changed cart", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg" } });
    const add = { dishId: "D2001", explicitBudgetInr: 200, idempotencyKey: "at-cap" };
    const remove = { dishId: add.dishId, idempotencyKey: "remove" };
    expect(await addToCart(fake.client, fake.userId, add)).toMatchObject({
      ok: true, data: { replayed: false, cart: { version: 1, totalInr: 200 } },
    });
    expect(await addToCart(fake.client, fake.userId, add)).toMatchObject({
      ok: true, data: { replayed: true, cart: { version: 1, totalInr: 200 } },
    });
    expect(await removeCartItem(fake.client, fake.userId, remove)).toMatchObject({
      ok: true, data: { replayed: false, cart: { version: 2, items: [] } },
    });
    expect(await removeCartItem(fake.client, fake.userId, remove)).toMatchObject({
      ok: true, data: { replayed: true, cart: { version: 2, items: [] } },
    });
    expect(h.state).toMatchObject({ version: 2, items: [] });
  });

  it("allows removal even if catalogue price increases leave the remaining cart over cap", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg" } });
    resetStore({
      cartId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      restaurantId: "R101",
      version: 2,
      explicitBudgetInr: 150,
      items: [{ dishId: "D2001", quantity: 1 }, { dishId: "D2004", quantity: 1 }],
    });
    expect(await removeCartItem(fake.client, fake.userId, { dishId: "D2004" })).toMatchObject({
      ok: true,
      data: { cart: { totalInr: 200, version: 3, budget: { explicitCapExceeded: true } } },
    });
  });

  it("handles idempotent retries, conflicting reuse and stale versions", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg" } });
    const first = await addToCart(fake.client, fake.userId, {
      dishId: "D2001",
      idempotencyKey: "key-1",
    });
    expect(first.ok && first.data.replayed).toBe(false);
    expect(first.ok && first.data.cart).toMatchObject({ version: 1, totalUnits: 1 });

    const retry = await addToCart(fake.client, fake.userId, {
      dishId: "D2001",
      idempotencyKey: "key-1",
    });
    expect(retry.ok).toBe(true);
    if (retry.ok) {
      expect(retry.data.replayed).toBe(true);
      expect(retry.data.cart).toMatchObject({ version: 1, totalUnits: 1 });
    }

    const conflict = await addToCart(fake.client, fake.userId, {
      dishId: "D2001",
      quantity: 2,
      idempotencyKey: "key-1",
    });
    expect(conflict).toMatchObject({ ok: false, code: "idempotency_conflict" });

    const stale = await mutateCart(fake.client, fake.userId, {
      action: "add",
      dishId: "D2001",
      expectedVersion: 0,
      idempotencyKey: "key-2",
    });
    expect(stale).toMatchObject({ ok: false, code: "version_conflict" });
    expect(h.state).toMatchObject({ version: 1, items: [{ dishId: "D2001", quantity: 1 }] });
  });

  it("maps store rejections and outages to safe typed failures", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg" } });

    h.nextReject = { ok: false, reason: "rejected", code: "version_conflict", currentVersion: 5 };
    expect(await addToCart(fake.client, fake.userId, { dishId: "D2001" })).toMatchObject({
      ok: false,
      code: "version_conflict",
      details: { currentVersion: 5 },
    });

    h.nextReject = { ok: false, reason: "rejected", code: "budget_exceeded", capInr: 50 };
    expect(await addToCart(fake.client, fake.userId, { dishId: "D2001" })).toMatchObject({
      ok: false,
      code: "budget_exceeded",
      details: { capInr: 50 },
    });

    h.nextReject = { ok: false, reason: "rejected", code: "invalid_restrictions" };
    expect(await addToCart(fake.client, fake.userId, { dishId: "D2001" })).toMatchObject({
      ok: false,
      code: "invalid_request",
    });

    h.unavailable = true;
    expect(await addToCart(fake.client, fake.userId, { dishId: "D2001" })).toMatchObject({
      ok: false,
      code: "unavailable",
    });

    h.unavailable = false;
    expect(await removeCartItem(fake.client, fake.userId, { dishId: "D2001" })).toMatchObject({
      ok: false,
      code: "item_not_found",
    });
  });
});
