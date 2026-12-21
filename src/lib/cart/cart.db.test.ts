import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";

const authFixture = `
  create role authenticated;
  create role anon;
  create schema auth;
  grant usage on schema auth to authenticated, anon;
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
  $$;
  create table auth.users (
    instance_id uuid, id uuid primary key, aud text, role text, email text,
    encrypted_password text, email_confirmed_at timestamptz,
    raw_app_meta_data jsonb, raw_user_meta_data jsonb,
    created_at timestamptz, updated_at timestamptz
  );
`;

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const MIGRATIONS = [
  "supabase/migrations/20261221000000_create_profiles.sql",
  "supabase/migrations/20261222000000_create_catalogue.sql",
  "supabase/migrations/20261223000000_create_cart.sql",
];

type RpcResult =
  | { ok: true; replayed: boolean; state: CartSnapshot }
  | { ok: false; code: string; current_version?: number; cap_inr?: number; missing_fields?: string[] };

type CartSnapshot = {
  cart_id: string | null;
  restaurant_id: string | null;
  version: number;
  explicit_budget_inr: number | null;
  request_diet: string | null;
  request_allergens: string[];
  request_vegetarian_only: boolean;
  items: { dish_id: string; quantity: number }[];
};

const databases: PGlite[] = [];

afterEach(async () => {
  while (databases.length > 0) {
    await databases.pop()!.close();
  }
});

async function setupDb(): Promise<PGlite> {
  const db = new PGlite();
  databases.push(db);
  await db.exec(authFixture);
  for (const file of MIGRATIONS) {
    await db.exec(await readFile(file, "utf8"));
  }
  for (const userId of [USER_A, USER_B]) {
    await db.query("insert into auth.users (id, email) values ($1, $2)", [
      userId,
      `${userId.slice(0, 4)}@example.test`,
    ]);
  }
  await setProfile(db, USER_A, { city: "Pune", diet: "veg", allergens: [] });
  await setProfile(db, USER_B, { city: "Pune", diet: "veg", allergens: [] });

  const restaurants = [
    ["R001", "Open Kitchen", "Pune", "pune", "North Indian", 18.52, 73.85, 4.5, true, 2],
    ["R002", "Closed Kitchen", "Pune", "pune", "North Indian", 18.53, 73.86, 4.2, false, 2],
    ["R003", "South Kitchen", "Pune", "pune", "South Indian", 18.54, 73.87, 4.4, true, 1],
    ["R004", "Bengaluru Kitchen", "Bengaluru", "bengaluru", "South Indian", 12.97, 77.59, 4.3, true, 1],
  ];
  for (const [id, name, city, cityNormalized, cuisine, lat, lng, rating, isOpen, priceBand] of restaurants) {
    await db.query(
      `insert into public.restaurants
        (id, name, city, city_normalized, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
       values ($1, $2, $3, $4, $5, '', $6, $7, $8, '10:00-23:00', $9, $10)`,
      [id, name, city, cityNormalized, cuisine, lat, lng, rating, isOpen, priceBand],
    );
  }

  const dishes: [string, string, string, string, boolean, number, string[], number][] = [
    ["D0001", "R001", "Veg Plain", "veg", false, 0, [], 100],
    ["D0002", "R001", "Jain Paneer", "veg", true, 1, ["dairy"], 200],
    ["D0003", "R001", "Chicken Curry", "nonveg", false, 4, [], 150],
    ["D0004", "R001", "Egg Curry", "egg", false, 2, ["egg"], 120],
    ["D0005", "R001", "Peanut Chaat", "veg", true, 1, ["peanut"], 80],
    ["D0006", "R001", "Cashew Curry", "veg", true, 2, ["tree_nut"], 90],
    ["D0007", "R001", "Soy Dairy Curry", "veg", true, 2, ["soy", "dairy"], 110],
    ["D0008", "R001", "Royal Platter", "veg", false, 1, [], 1200],
    ["D0009", "R001", "Paneer Special", "veg", false, 1, ["dairy"], 700],
    ["D0010", "R002", "Closed Special", "veg", true, 1, [], 100],
    ["D0020", "R003", "Dosa", "veg", false, 1, ["dairy"], 90],
    ["D0030", "R004", "Bengaluru Dosa", "veg", false, 1, [], 60],
  ];
  for (const [id, restaurantId, name, vegType, jain, spice, allergens, price] of dishes) {
    await db.query(
      `insert into public.dishes
        (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price_inr, prep_minutes, rating)
       values ($1, $2, $3, $4::public.dish_veg_type, $5, $6, $7::text[], $8, 10, 4.2)`,
      [id, restaurantId, name, vegType, jain, spice, allergens, price],
    );
  }
  return db;
}

async function setProfile(
  db: PGlite,
  userId: string,
  profile: { city: string | null; diet: string | null; allergens: string[]; defaultBudgetInr?: number | null },
) {
  await db.query(
    "update public.profiles set city = $1, diet = $2::public.diet_type, allergens = $3::text[], default_budget_inr = $4 where id = $5",
    [profile.city, profile.diet, profile.allergens, profile.defaultBudgetInr ?? null, userId],
  );
}

async function asAuthenticated<T>(
  db: PGlite,
  userId: string,
  fn: () => Promise<T>,
): Promise<T> {
  await db.exec("begin");
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    await db.exec("set local role authenticated");
    const result = await fn();
    await db.exec("commit");
    return result;
  } catch (error) {
    await db.exec("rollback").catch(() => {});
    throw error;
  }
}

async function asAnon<T>(db: PGlite, fn: () => Promise<T>): Promise<T> {
  await db.exec("begin");
  try {
    await db.exec("set local role anon");
    const result = await fn();
    await db.exec("commit");
    return result;
  } catch (error) {
    await db.exec("rollback").catch(() => {});
    throw error;
  }
}

async function rpc(
  db: PGlite,
  userId: string,
  operation: string,
  payload: Record<string, unknown>,
  key: string | null = null,
  hash: string | null = null,
): Promise<RpcResult> {
  return asAuthenticated(db, userId, async () => {
    const result = await db.query<{ result: RpcResult }>(
      "select public.apply_cart_mutation($1, $2::jsonb, $3, $4) as result",
      [operation, JSON.stringify(payload), key, hash ?? (key ? "hash-default" : null)],
    );
    return result.rows[0].result;
  });
}

async function readCart(db: PGlite, userId: string) {
  return asAuthenticated(db, userId, async () => {
    const carts = await db.query<{
      id: string;
      restaurant_id: string | null;
      version: number;
      explicit_budget_inr: number | null;
      request_diet: string | null;
      request_allergens: string[];
      request_vegetarian_only: boolean;
    }>(
      "select id, restaurant_id, version, explicit_budget_inr, request_diet, request_allergens, request_vegetarian_only from public.carts where user_id = $1",
      [userId],
    );
    const cart = carts.rows[0] ?? null;
    if (!cart) {
      return { cart: null, items: [] as { dish_id: string; quantity: number }[] };
    }
    const items = await db.query<{ dish_id: string; quantity: number }>(
      "select dish_id, quantity from public.cart_items where cart_id = $1 order by dish_id",
      [cart.id],
    );
    return { cart, items: items.rows };
  });
}

describe("cart database permissions and ownership", () => {
  it("enforces own-row reads, least privilege and rejects direct writes and anonymous access", async () => {
    const db = await setupDb();
    const added = await rpc(db, USER_A, "add", { expected_version: 0, dish_id: "D0001" });
    expect(added.ok).toBe(true);

    const a = await readCart(db, USER_A);
    expect(a.cart?.restaurant_id).toBe("R001");
    expect(a.items).toEqual([{ dish_id: "D0001", quantity: 1 }]);

    const b = await readCart(db, USER_B);
    expect(b).toEqual({ cart: null, items: [] });

    const bCarts = await asAuthenticated(db, USER_B, () =>
      db.query("select id from public.carts"),
    );
    expect(bCarts.rows).toEqual([]);
    const bItems = await asAuthenticated(db, USER_B, () =>
      db.query("select dish_id from public.cart_items"),
    );
    expect(bItems.rows).toEqual([]);

    await expect(
      asAuthenticated(db, USER_A, () =>
        db.query("insert into public.carts (user_id) values ($1)", [USER_A]),
      ),
    ).rejects.toThrow();
    await expect(
      asAuthenticated(db, USER_A, () =>
        db.query("update public.carts set version = 99 where user_id = $1", [USER_A]),
      ),
    ).rejects.toThrow();
    await expect(
      asAuthenticated(db, USER_A, () =>
        db.query("delete from public.cart_items where user_id = $1", [USER_A]),
      ),
    ).rejects.toThrow();
    await expect(
      asAuthenticated(db, USER_A, () =>
        db.query("insert into public.cart_items (cart_id, user_id, dish_id, quantity) values ($1, $2, 'D0002', 5)", [
          a.cart!.id,
          USER_A,
        ]),
      ),
    ).rejects.toThrow();
    await expect(
      asAuthenticated(db, USER_A, () =>
        db.query("select * from public.cart_mutations"),
      ),
    ).rejects.toThrow();
    await expect(
      asAnon(db, () => db.query("select id from public.carts")),
    ).rejects.toThrow();
    await expect(
      asAnon(db, () =>
        db.query("select public.apply_cart_mutation('clear', '{\"expected_version\":0}'::jsonb)"),
      ),
    ).rejects.toThrow();

    const privileges = await db.query<{ func: string; anon: boolean; authenticated: boolean }>(`
      select
        has_function_privilege('anon', 'public.apply_cart_mutation(text, jsonb, text, text)', 'execute') as anon,
        has_function_privilege('authenticated', 'public.apply_cart_mutation(text, jsonb, text, text)', 'execute') as authenticated
    `);
    expect(privileges.rows[0]).toEqual({ anon: false, authenticated: true });

    const unchanged = await readCart(db, USER_A);
    expect(unchanged.cart?.version).toBe(1);
    expect(unchanged.items).toEqual([{ dish_id: "D0001", quantity: 1 }]);
  });

  it("denies direct function calls that try to bypass safety or ownership checks", async () => {
    const db = await setupDb();
    const unsafe = await rpc(db, USER_A, "add", { expected_version: 0, dish_id: "D0003" });
    expect(unsafe).toEqual({ ok: false, code: "unsafe_dish" });
    const noAuth = await db.query<{ result: RpcResult }>(
      "select public.apply_cart_mutation('add', '{\"expected_version\":0,\"dish_id\":\"D0001\"}'::jsonb, null, 'h') as result",
    );
    expect(noAuth.rows[0].result).toEqual({ ok: false, code: "unauthenticated" });
    const cart = await readCart(db, USER_A);
    expect(cart).toEqual({ cart: null, items: [] });
  });
});

describe("cart lifecycle and validation", () => {
  it("supports add, merge, set, remove, clear and stable empty results", async () => {
    const db = await setupDb();
    const emptyClear = await rpc(db, USER_A, "clear", { expected_version: 0 });
    expect(emptyClear).toMatchObject({
      ok: true,
      replayed: false,
      state: { version: 0, restaurant_id: null, items: [] },
    });

    const first = await rpc(db, USER_A, "add", { expected_version: 0, dish_id: "D0001" });
    expect(first.ok && first.state).toMatchObject({
      version: 1,
      restaurant_id: "R001",
      items: [{ dish_id: "D0001", quantity: 1 }],
    });
    const merged = await rpc(db, USER_A, "add", { expected_version: 1, dish_id: "D0001", quantity: 2 });
    expect(merged.ok && merged.state.items).toEqual([{ dish_id: "D0001", quantity: 3 }]);
    expect(merged.ok && merged.state.version).toBe(2);

    const set = await rpc(db, USER_A, "set_quantity", {
      expected_version: 2,
      dish_id: "D0001",
      quantity: 5,
    });
    expect(set.ok && set.state.items).toEqual([{ dish_id: "D0001", quantity: 5 }]);
    expect(set.ok && set.state.version).toBe(3);

    const removed = await rpc(db, USER_A, "remove", { expected_version: 3, dish_id: "D0001" });
    expect(removed.ok && removed.state).toMatchObject({
      version: 4,
      restaurant_id: null,
      items: [],
    });

    await rpc(db, USER_A, "add", { expected_version: 4, dish_id: "D0001" });
    const cleared = await rpc(db, USER_A, "clear", { expected_version: 5 });
    expect(cleared.ok && cleared.state).toMatchObject({
      version: 6,
      restaurant_id: null,
      items: [],
    });
    const stored = await readCart(db, USER_A);
    expect(stored.cart?.version).toBe(6);
    expect(stored.items).toEqual([]);
  });

  it("rejects mixed restaurants, closed restaurants, out-of-city dishes and missing dishes without changes", async () => {
    const db = await setupDb();
    await rpc(db, USER_A, "add", { expected_version: 0, dish_id: "D0001" });

    expect(
      await rpc(db, USER_A, "add", { expected_version: 1, dish_id: "D0020" }),
    ).toEqual({ ok: false, code: "restaurant_conflict" });
    expect(
      await rpc(db, USER_A, "swap", { expected_version: 1, dish_id: "D0010" }),
    ).toEqual({ ok: false, code: "restaurant_closed" });
    expect(
      await rpc(db, USER_A, "swap", { expected_version: 1, dish_id: "D0030" }),
    ).toEqual({ ok: false, code: "out_of_city" });
    expect(
      await rpc(db, USER_A, "add", { expected_version: 1, dish_id: "D9999" }),
    ).toEqual({ ok: false, code: "dish_not_found" });
    expect(
      await rpc(db, USER_A, "set_quantity", { expected_version: 1, dish_id: "D0002", quantity: 2 }),
    ).toEqual({ ok: false, code: "item_not_found" });
    expect(
      await rpc(db, USER_A, "remove", { expected_version: 1, dish_id: "D0002" }),
    ).toEqual({ ok: false, code: "item_not_found" });

    const unchanged = await readCart(db, USER_A);
    expect(unchanged.cart?.version).toBe(1);
    expect(unchanged.items).toEqual([{ dish_id: "D0001", quantity: 1 }]);

    const swapped = await rpc(db, USER_A, "swap", {
      expected_version: 1,
      dish_id: "D0020",
      quantity: 2,
    });
    expect(swapped.ok && swapped.state).toMatchObject({
      version: 2,
      restaurant_id: "R003",
      items: [{ dish_id: "D0020", quantity: 2 }],
    });

    await db.query("update public.restaurants set is_open = false where id = 'R003'");
    expect(
      await rpc(db, USER_A, "add", { expected_version: 2, dish_id: "D0020" }),
    ).toEqual({ ok: false, code: "restaurant_closed" });
    expect(
      await rpc(db, USER_A, "set_quantity", { expected_version: 2, dish_id: "D0020", quantity: 3 }),
    ).toEqual({ ok: false, code: "restaurant_closed" });
    const removed = await rpc(db, USER_A, "remove", { expected_version: 2, dish_id: "D0020" });
    expect(removed.ok && removed.state.version).toBe(3);
    expect(removed.ok && removed.state.restaurant_id).toBeNull();
  });

  it("enforces stored diet, egg, Jain, allergen aliases and request-only restrictions", async () => {
    const db = await setupDb();

    // Vegetarian with a peanut allergy.
    await setProfile(db, USER_A, { city: "Pune", diet: "veg", allergens: ["peanut"] });
    expect(await rpc(db, USER_A, "add", { expected_version: 0, dish_id: "D0003" })).toEqual({
      ok: false,
      code: "unsafe_dish",
    });
    expect(await rpc(db, USER_A, "add", { expected_version: 0, dish_id: "D0004" })).toEqual({
      ok: false,
      code: "unsafe_dish",
    });
    expect(await rpc(db, USER_A, "add", { expected_version: 0, dish_id: "D0005" })).toEqual({
      ok: false,
      code: "unsafe_dish",
    });
    const dairyAllowed = await rpc(db, USER_A, "add", { expected_version: 0, dish_id: "D0002" });
    expect(dairyAllowed.ok).toBe(true);
    const clear1 = await rpc(db, USER_A, "clear", { expected_version: 1 });
    expect(clear1.ok && clear1.state.version).toBe(2);
    const treeNutAllowed = await rpc(db, USER_A, "add", { expected_version: 2, dish_id: "D0006" });
    expect(treeNutAllowed.ok).toBe(true);
    const clear2 = await rpc(db, USER_A, "clear", { expected_version: 3 });
    expect(clear2.ok).toBe(true);

    // Request-only allergen stored on the cart, including uppercase aliases.
    const withRestriction = await rpc(db, USER_A, "add", {
      expected_version: 4,
      dish_id: "D0001",
      restrictions: { exclude_allergens: [" NUTS "] },
    });
    expect(withRestriction.ok).toBe(true);
    expect(withRestriction.ok && withRestriction.state.request_allergens).toEqual(["nuts"]);
    expect(
      await rpc(db, USER_A, "add", { expected_version: 5, dish_id: "D0006" }),
    ).toEqual({ ok: false, code: "unsafe_dish" });
    expect(
      await rpc(db, USER_A, "add", {
        expected_version: 5,
        dish_id: "D0005",
        restrictions: { exclude_allergens: [" GroundNuts "] },
      }),
    ).toEqual({ ok: false, code: "unsafe_dish" });

    // Jain requires vegetarian and jain-friendly food.
    await setProfile(db, USER_A, { city: "Pune", diet: "jain", allergens: [] });
    await rpc(db, USER_A, "clear", { expected_version: 5 });
    expect(await rpc(db, USER_A, "add", { expected_version: 6, dish_id: "D0001" })).toEqual({
      ok: false,
      code: "unsafe_dish",
    });
    await rpc(db, USER_A, "add", {
      expected_version: 6,
      dish_id: "D0002",
      restrictions: { exclude_allergens: [] },
    });
    const afterJain = await readCart(db, USER_A);
    expect(afterJain.cart?.request_diet).toBeNull();
    expect(afterJain.cart?.request_allergens).toEqual([]);

    // Eggetarian versus egg and nonveg, plus request narrowing.
    await setProfile(db, USER_A, { city: "Pune", diet: "eggetarian", allergens: [] });
    const cartJ = await readCart(db, USER_A);
    await rpc(db, USER_A, "clear", { expected_version: cartJ.cart!.version });
    const cartJ2 = await readCart(db, USER_A);
    expect(
      await rpc(db, USER_A, "add", {
        expected_version: cartJ2.cart!.version,
        dish_id: "D0003",
      }),
    ).toEqual({ ok: false, code: "unsafe_dish" });
    const eggAllowed = await rpc(db, USER_A, "add", {
      expected_version: cartJ2.cart!.version,
      dish_id: "D0004",
    });
    expect(eggAllowed.ok).toBe(true);
    const cartEgg = await readCart(db, USER_A);
    await rpc(db, USER_A, "clear", { expected_version: cartEgg.cart!.version });
    const cartClear = await readCart(db, USER_A);
    expect(
      await rpc(db, USER_A, "add", {
        expected_version: cartClear.cart!.version,
        dish_id: "D0004",
        restrictions: { vegetarian_only: true },
      }),
    ).toEqual({ ok: false, code: "unsafe_dish" });

    // Stored veg diet cannot be relaxed by a request for nonveg.
    await setProfile(db, USER_A, { city: "Pune", diet: "veg", allergens: [] });
    await rpc(db, USER_A, "clear", { expected_version: cartClear.cart!.version + 0 });
    const finalCart = await readCart(db, USER_A);
    expect(
      await rpc(db, USER_A, "add", {
        expected_version: finalCart.cart?.version ?? 0,
        dish_id: "D0003",
        restrictions: { diet: "nonveg" },
      }),
    ).toEqual({ ok: false, code: "unsafe_dish" });
  });

  it("handles profile changes by blocking unsafe quantity changes while allowing removal", async () => {
    const db = await setupDb();
    const added = await rpc(db, USER_A, "add", { expected_version: 0, dish_id: "D0002" });
    expect(added.ok).toBe(true);

    await setProfile(db, USER_A, { city: "Pune", diet: "veg", allergens: ["dairy"] });
    expect(
      await rpc(db, USER_A, "set_quantity", { expected_version: 1, dish_id: "D0002", quantity: 2 }),
    ).toEqual({ ok: false, code: "unsafe_dish" });
    const unchanged = await readCart(db, USER_A);
    expect(unchanged.cart?.version).toBe(1);
    expect(unchanged.items).toEqual([{ dish_id: "D0002", quantity: 1 }]);

    const removed = await rpc(db, USER_A, "remove", { expected_version: 1, dish_id: "D0002" });
    expect(removed.ok).toBe(true);
    const after = await readCart(db, USER_A);
    expect(after.items).toEqual([]);
  });

  it("validates quantities and supports at least 10 units with bounded totals", async () => {
    const db = await setupDb();
    await setProfile(db, USER_A, { city: "Pune", diet: "nonveg", allergens: [] });

    for (const bad of [0, -1, 1.5, "2", 100, null]) {
      expect(
        await rpc(db, USER_A, "add", { expected_version: 0, dish_id: "D0001", quantity: bad }),
      ).toEqual({ ok: false, code: "invalid_quantity" });
    }

    const ten = await rpc(db, USER_A, "add", { expected_version: 0, dish_id: "D0001", quantity: 10 });
    expect(ten.ok && ten.state.items).toEqual([{ dish_id: "D0001", quantity: 10 }]);
    const overLine = await rpc(db, USER_A, "add", {
      expected_version: 1,
      dish_id: "D0001",
      quantity: 90,
    });
    expect(overLine).toEqual({ ok: false, code: "quantity_limit_exceeded" });
    const unchanged = await readCart(db, USER_A);
    expect(unchanged.cart?.version).toBe(1);
    expect(unchanged.items).toEqual([{ dish_id: "D0001", quantity: 10 }]);

    const cart1 = await readCart(db, USER_A);
    await rpc(db, USER_A, "clear", { expected_version: cart1.cart!.version });
    const cart2 = await readCart(db, USER_A);
    const a = await rpc(db, USER_A, "add", {
      expected_version: cart2.cart!.version,
      dish_id: "D0001",
      quantity: 99,
    });
    expect(a.ok).toBe(true);
    const b = await rpc(db, USER_A, "add", {
      expected_version: (cart2.cart!.version) + 1,
      dish_id: "D0002",
      quantity: 99,
    });
    expect(b.ok).toBe(true);
    const c = await rpc(db, USER_A, "add", {
      expected_version: (cart2.cart!.version) + 2,
      dish_id: "D0003",
      quantity: 3,
    });
    expect(c).toEqual({ ok: false, code: "quantity_limit_exceeded" });
    const final = await readCart(db, USER_A);
    expect(final.cart?.version).toBe((cart2.cart!.version) + 2);
    expect(final.items).toEqual([
      { dish_id: "D0001", quantity: 99 },
      { dish_id: "D0002", quantity: 99 },
    ]);
  });

  it("enforces explicit caps at exact boundaries, revised budgets, forged amounts and above-2000 totals", async () => {
    const db = await setupDb();
    await setProfile(db, USER_A, {
      city: "Pune",
      diet: "veg",
      allergens: [],
      defaultBudgetInr: 100,
    });

    // Default budget is a preference only and never blocks the database mutation.
    const capped = await rpc(db, USER_A, "add", {
      expected_version: 0,
      dish_id: "D0002",
      explicit_budget_inr: 200,
    });
    expect(capped.ok).toBe(true);
    expect(capped.ok && capped.state.explicit_budget_inr).toBe(200);

    expect(
      await rpc(db, USER_A, "add", { expected_version: 1, dish_id: "D0001" }),
    ).toEqual({ ok: false, code: "budget_exceeded", cap_inr: 200 });

    const raised = await rpc(db, USER_A, "set_budget", {
      expected_version: 1,
      explicit_budget_inr: 300,
    });
    expect(raised.ok && raised.state.version).toBe(2);
    const added = await rpc(db, USER_A, "add", { expected_version: 2, dish_id: "D0001" });
    expect(added.ok && added.state.version).toBe(3);
    expect(
      await rpc(db, USER_A, "set_budget", { expected_version: 3, explicit_budget_inr: 250 }),
    ).toEqual({ ok: false, code: "budget_exceeded", cap_inr: 250 });
    const lowered = await rpc(db, USER_A, "set_budget", {
      expected_version: 3,
      explicit_budget_inr: null,
    });
    expect(lowered.ok && lowered.state.explicit_budget_inr).toBeNull();

    // Above 2000 remains available; a separate approval rule is Task 05.
    const royal = await rpc(db, USER_A, "add", {
      expected_version: 4,
      dish_id: "D0008",
      quantity: 2,
      price_inr: 1,
      total_inr: 1,
    });
    expect(royal.ok).toBe(true);
    const snap = await readCart(db, USER_A);
    expect(snap.items).toEqual([
      { dish_id: "D0001", quantity: 1 },
      { dish_id: "D0002", quantity: 1 },
      { dish_id: "D0008", quantity: 2 },
    ]);
    expect(snap.cart?.version).toBe(5);
  });

  it("saves restrictions on a new cart and clears request settings without changing the profile", async () => {
    const db = await setupDb();
    await setProfile(db, USER_A, { city: "Pune", diet: "veg", allergens: ["peanut"] });
    const request = await rpc(db, USER_A, "set_budget", {
      expected_version: 0,
      explicit_budget_inr: null,
      restrictions: { diet: "jain", exclude_allergens: ["dairy"], vegetarian_only: true },
    });
    expect(request).toMatchObject({
      ok: true,
      state: { version: 1, request_diet: "jain", request_allergens: ["dairy"], request_vegetarian_only: true },
    });
    expect(await rpc(db, USER_A, "add", { expected_version: 1, dish_id: "D0002" }))
      .toMatchObject({ ok: false, code: "unsafe_dish" });
    expect(await rpc(db, USER_A, "add", { expected_version: 1, dish_id: "D0006", explicit_budget_inr: 90 }))
      .toMatchObject({ ok: true });
    expect(await rpc(db, USER_A, "clear", { expected_version: 2 })).toMatchObject({
      ok: true,
      state: {
        version: 3, items: [], explicit_budget_inr: null, request_diet: null,
        request_allergens: [], request_vegetarian_only: false,
      },
    });
    for (const dishId of ["D0003", "D0005"]) {
      expect(await rpc(db, USER_A, "add", { expected_version: 3, dish_id: dishId }))
        .toMatchObject({ ok: false, code: "unsafe_dish" });
    }
    expect(await rpc(db, USER_A, "add", { expected_version: 3, dish_id: "D0002" }))
      .toMatchObject({ ok: true });
  });

  it("permits removal after a price increase and keeps enforcing the cap on additions", async () => {
    const db = await setupDb();
    await rpc(db, USER_A, "add", { expected_version: 0, dish_id: "D0001", explicit_budget_inr: 300 });
    await rpc(db, USER_A, "add", { expected_version: 1, dish_id: "D0002" });
    await db.exec("update public.dishes set price_inr = 350 where id = 'D0001'");
    expect(await rpc(db, USER_A, "remove", { expected_version: 2, dish_id: "D0002" })).toMatchObject({
      ok: true,
      state: { version: 3, explicit_budget_inr: 300, items: [{ dish_id: "D0001", quantity: 1 }] },
    });
    expect(await rpc(db, USER_A, "add", { expected_version: 3, dish_id: "D0002" }))
      .toMatchObject({ ok: false, code: "budget_exceeded" });
  });

  it("rejects stale versions, keeps state on failures and replays idempotent mutations", async () => {
    const db = await setupDb();
    const first = await rpc(db, USER_A, "add", { expected_version: 0, dish_id: "D0001" }, "k1", "h1");
    expect(first.ok && first.replayed).toBe(false);
    expect(first.ok && first.state.version).toBe(1);

    // Duplicate retry with the same key and request hash returns the same state.
    const retry = await rpc(db, USER_A, "add", { expected_version: 0, dish_id: "D0001" }, "k1", "h1");
    expect(retry.ok).toBe(true);
    expect(retry.ok && retry.replayed).toBe(true);
    expect(retry.ok && retry.state.version).toBe(1);
    expect(retry.ok && retry.state.items).toEqual([{ dish_id: "D0001", quantity: 1 }]);

    expect(
      await rpc(db, USER_A, "add", { expected_version: 1, dish_id: "D0001", quantity: 2 }, "k1", "h2"),
    ).toEqual({ ok: false, code: "idempotency_conflict" });
    expect(
      await rpc(db, USER_A, "clear", { expected_version: 1 }, "k1", "h1"),
    ).toEqual({ ok: false, code: "idempotency_conflict" });

    // A service retry can infer a newer cart version. A changed edit cannot
    // reuse the key even if a direct caller supplies the original fingerprint.
    expect(await rpc(db, USER_A, "add", { expected_version: 1, dish_id: "D0001" }, "k1", "h1"))
      .toMatchObject({ ok: true, replayed: true, state: { version: 1 } });
    expect(await rpc(db, USER_A, "add", { expected_version: 1, dish_id: "D0002" }, "k1", "h1"))
      .toEqual({ ok: false, code: "idempotency_conflict" });

    // A different user can reuse the same key.
    const other = await rpc(db, USER_B, "add", { expected_version: 0, dish_id: "D0002" }, "k1", "h1");
    expect(other.ok && other.replayed).toBe(false);
    expect(other.ok && other.state.version).toBe(1);

    // Simulated stale write (PGlite serializes transactions): explicit old version is rejected.
    const stale = await rpc(db, USER_A, "add", { expected_version: 0, dish_id: "D0002" });
    expect(stale).toEqual({ ok: false, code: "version_conflict", current_version: 1 });

    const rejected = await rpc(db, USER_A, "add", { expected_version: 1, dish_id: "D0003" });
    expect(rejected).toEqual({ ok: false, code: "unsafe_dish" });
    const stored = await readCart(db, USER_A);
    expect(stored.cart?.version).toBe(1);
    expect(stored.items).toEqual([{ dish_id: "D0001", quantity: 1 }]);
  });

  it("preserves existing lines when a swap fails and allows removal after closure", async () => {
    const db = await setupDb();
    await setProfile(db, USER_A, { city: "Pune", diet: "veg", allergens: ["peanut"] });
    await rpc(db, USER_A, "add", { expected_version: 0, dish_id: "D0001" });

    const failedSwap = await rpc(db, USER_A, "swap", {
      expected_version: 1,
      dish_id: "D0005",
      quantity: 3,
    });
    expect(failedSwap).toEqual({ ok: false, code: "unsafe_dish" });
    const unchanged = await readCart(db, USER_A);
    expect(unchanged.cart?.version).toBe(1);
    expect(unchanged.items).toEqual([{ dish_id: "D0001", quantity: 1 }]);

    const successfulSwap = await rpc(db, USER_A, "swap", {
      expected_version: 1,
      dish_id: "D0002",
      quantity: 2,
    });
    expect(successfulSwap.ok && successfulSwap.state).toMatchObject({
      version: 2,
      restaurant_id: "R001",
      items: [{ dish_id: "D0002", quantity: 2 }],
    });
  });
});
