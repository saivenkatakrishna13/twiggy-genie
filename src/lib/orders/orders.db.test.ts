import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { checkDishSafety } from "@/lib/commerce/safety";
import { toDishSafety } from "@/lib/catalogue/safety-map";
import { importCatalogue } from "@/lib/catalogue/import";
import { CATALOGUE_DIR, RESTAURANTS_FILE, DISHES_FILE, loadCatalogue } from "@/lib/catalogue/loader";
import type { Diet } from "@/lib/profile/schema";
import { orderSchema } from "./schema";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import {
  cityCentroid,
  haversineKm,
  roundDistanceKm,
  travelMinutesForDistance,
} from "@/lib/catalogue/eta";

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
  "supabase/migrations/20261224000000_create_orders.sql",
];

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

type RpcOut = Record<string, unknown> & { ok?: boolean; code?: string };

const databases: PGlite[] = [];

afterEach(async () => {
  while (databases.length > 0) {
    await databases.pop()!.close();
  }
});

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

async function setupDatabase(): Promise<PGlite> {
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
  await db.query(
    "update public.profiles set city = 'Pune', diet = 'veg', allergens = $1::text[] where id in ($2, $3)",
    [[], USER_A, USER_B],
  );

  return db;
}

async function setupDb(): Promise<PGlite> {
  const db = await setupDatabase();
  const restaurants = [
    ["R001", "Open Kitchen", "Pune", "pune", "North Indian", 18.52, 73.85, 4.5, true, 2],
    ["R002", "Closed Kitchen", "Pune", "pune", "North Indian", 18.53, 73.86, 4.2, false, 2],
    ["R003", "South Kitchen", "Pune", "pune", "South Indian", 18.54, 73.87, 4.4, true, 1],
  ];
  for (const [id, name, city, cityNormalized, cuisine, lat, lng, rating, isOpen, priceBand] of restaurants) {
    await db.query(
      `insert into public.restaurants
        (id, name, city, city_normalized, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
       values ($1, $2, $3, $4, $5, '', $6, $7, $8, '10:00-23:00', $9, $10)`,
      [id, name, city, cityNormalized, cuisine, lat, lng, rating, isOpen, priceBand],
    );
  }

  const dishes: [string, string, string, string, boolean, number, string[], number, number][] = [
    ["D0001", "R001", "Veg Plain", "veg", false, 0, [], 100, 10],
    ["D0002", "R001", "Jain Paneer", "veg", true, 1, ["dairy"], 200, 15],
    ["D0003", "R001", "Chicken Curry", "nonveg", false, 4, [], 150, 20],
    ["D0004", "R001", "Royal Platter", "veg", false, 1, [], 1200, 25],
    ["D0005", "R001", "Paneer Special", "veg", false, 1, ["dairy"], 700, 20],
    ["D0006", "R001", "Peanut Chaat", "veg", true, 1, ["peanut"], 80, 5],
    ["D0020", "R003", "Dosa", "veg", false, 1, ["dairy"], 90, 10],
  ];
  for (const [id, restaurantId, name, vegType, jain, spice, allergens, price, prep] of dishes) {
    await db.query(
      `insert into public.dishes
        (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price_inr, prep_minutes, rating)
       values ($1, $2, $3, $4::public.dish_veg_type, $5, $6, $7::text[], $8, $9, 4.2)`,
      [id, restaurantId, name, vegType, jain, spice, allergens, price, prep],
    );
  }
  return db;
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

async function cartAdd(db: PGlite, userId: string, dishId: string, quantity = 1) {
  const cart = await db.query<{ version: number }>(
    "select version from public.carts where user_id = $1",
    [userId],
  );
  const version = cart.rows[0]?.version ?? 0;
  return asAuthenticated(db, userId, async () => {
    const result = await db.query<{ result: RpcOut }>(
      "select public.apply_cart_mutation('add', $1::jsonb, null, null) as result",
      [JSON.stringify({ expected_version: version, dish_id: dishId, quantity })],
    );
    return result.rows[0].result;
  });
}

async function buildSnapshot(
  db: PGlite,
  userId: string,
  overrides: Partial<Snapshot> = {},
): Promise<Snapshot> {
  const cart = await db.query<{
    id: string;
    restaurant_id: string;
    version: number;
    request_diet: string | null;
    request_allergens: string[];
    request_vegetarian_only: boolean;
  }>(
    "select id, restaurant_id, version, request_diet, request_allergens, request_vegetarian_only from public.carts where user_id = $1",
    [userId],
  );
  const c = cart.rows[0];
  const items = await db.query<{ dish_id: string; quantity: number }>(
    "select dish_id, quantity from public.cart_items where cart_id = $1 order by dish_id",
    [c.id],
  );
  const profile = await db.query<{ diet: string; city: string; allergens: string[] }>(
    "select diet, city, allergens from public.profiles where id = $1",
    [userId],
  );
  const restaurant = await db.query<{
    id: string;
    lat: number;
    lng: number;
    city_normalized: string;
  }>("select id, lat, lng, city_normalized from public.restaurants where id = $1", [
    c.restaurant_id,
  ]);
  const r = restaurant.rows[0];
  const cityRows = await db.query<{ lat: number; lng: number }>(
    "select lat, lng from public.restaurants where city_normalized = $1",
    [r.city_normalized],
  );
  const centroid = cityCentroid(cityRows.rows)!;
  const rawDistance = haversineKm(r, centroid);
  const distanceKm = roundDistanceKm(rawDistance);
  const travelMinutes = travelMinutesForDistance(rawDistance);

  const snapshotItems: Snapshot["items"] = [];
  let total = 0;
  let units = 0;
  let maxPrep = 0;
  for (const item of items.rows) {
    const dish = await db.query<{ price_inr: number; prep_minutes: number }>(
      "select price_inr, prep_minutes from public.dishes where id = $1",
      [item.dish_id],
    );
    const d = dish.rows[0];
    snapshotItems.push({
      dish_id: item.dish_id,
      quantity: item.quantity,
      unit_price_inr: d.price_inr,
      line_total_inr: d.price_inr * item.quantity,
      prep_minutes: d.prep_minutes,
    });
    total += d.price_inr * item.quantity;
    units += item.quantity;
    maxPrep = Math.max(maxPrep, d.prep_minutes);
  }

  return {
    cart_version: c.version,
    restaurant_id: c.restaurant_id,
    total_units: units,
    total_inr: total,
    profile_diet: profile.rows[0].diet,
    profile_city_normalized: profile.rows[0].city.trim().toLowerCase(),
    profile_allergens: profile.rows[0].allergens,
    request_diet: c.request_diet,
    request_allergens: c.request_allergens,
    request_vegetarian_only: c.request_vegetarian_only,
    prep_minutes: maxPrep,
    travel_minutes: travelMinutes,
    eta_minutes: maxPrep + travelMinutes,
    distance_km: distanceKm,
    destination: {
      source: "city_centroid",
      approximate: true,
      lat: centroid.lat,
      lng: centroid.lng,
    },
    items: snapshotItems,
    ...overrides,
  };
}

async function createConfirmation(
  db: PGlite,
  userId: string,
  token: string,
  snapshot: Snapshot,
): Promise<RpcOut> {
  return asAuthenticated(db, userId, async () => {
    const result = await db.query<{ result: RpcOut }>(
      "select public.create_order_confirmation($1, $2, $3::jsonb) as result",
      [tokenHash(token), snapshot.cart_version, JSON.stringify(snapshot)],
    );
    return result.rows[0].result;
  });
}

async function place(
  db: PGlite,
  userId: string,
  token: string,
  newToken = "new-challenge-" + token,
): Promise<RpcOut> {
  return asAuthenticated(db, userId, async () => {
    const result = await db.query<{ result: RpcOut }>(
      "select public.place_order($1, $2) as result",
      [tokenHash(token), tokenHash(newToken)],
    );
    return result.rows[0].result;
  });
}

async function previewAndPlace(db: PGlite, userId: string, token: string) {
  const snapshot = await buildSnapshot(db, userId);
  const confirmation = await createConfirmation(db, userId, token, snapshot);
  expect(confirmation.ok).toBe(true);
  const placed = await place(db, userId, token);
  return placed;
}

async function readOrder(db: PGlite, userId: string, orderId: string): Promise<RpcOut> {
  return asAuthenticated(db, userId, async () => {
    const result = await db.query<{ result: RpcOut }>(
      "select public.get_order($1) as result",
      [orderId],
    );
    return result.rows[0].result;
  });
}

async function cancel(db: PGlite, userId: string, orderId: string): Promise<RpcOut> {
  return asAuthenticated(db, userId, async () => {
    const result = await db.query<{ result: RpcOut }>(
      "select public.cancel_order($1) as result",
      [orderId],
    );
    return result.rows[0].result;
  });
}

async function listOrders(db: PGlite, userId: string): Promise<RpcOut> {
  return asAuthenticated(db, userId, async () => {
    const result = await db.query<{ result: RpcOut }>(
      "select public.list_orders() as result",
    );
    return result.rows[0].result;
  });
}

async function countOrders(db: PGlite): Promise<number> {
  const result = await db.query<{ count: string }>("select count(*) from public.orders");
  return Number(result.rows[0].count);
}

describe("orders permissions and ownership", () => {
  it("restricts direct writes, enforces own-row reads and least privilege", async () => {
    const db = await setupDb();
    await cartAdd(db, USER_A, "D0001");
    const placed = await previewAndPlace(db, USER_A, "order-token-1");
    expect(placed.ok).toBe(true);
    const order = placed.order as { id: string };
    expect(order.id).toBeTruthy();

    // B cannot read A's order or items, and cannot update or delete them.
    const bRead = await asAuthenticated(db, USER_B, () =>
      db.query("select id from public.orders"),
    );
    expect(bRead.rows).toEqual([]);
    const bItems = await asAuthenticated(db, USER_B, () =>
      db.query("select dish_id from public.order_items"),
    );
    expect(bItems.rows).toEqual([]);
    await expect(
      asAuthenticated(db, USER_A, () =>
        db.query("update public.orders set total_inr = 1 where id = $1", [order.id]),
      ),
    ).rejects.toThrow();
    await expect(
      asAuthenticated(db, USER_A, () =>
        db.query("delete from public.order_items where order_id = $1", [order.id]),
      ),
    ).rejects.toThrow();
    await expect(
      asAuthenticated(db, USER_A, () =>
        db.query(
          "insert into public.orders (user_id, confirmation_id, restaurant_id, restaurant_name, total_units, subtotal_inr, total_inr, eta_minutes, travel_minutes, distance_km, prep_minutes, destination_source, destination_approximate, destination_lat, destination_lng, high_value, placed_at, accepted_at, preparing_at, out_for_delivery_at, delivered_at) values ($1, gen_random_uuid(), 'R001', 'X', 1, 100, 100, 1, 0, 1, 1, 'city_centroid', true, 1, 1, false, now(), now(), now(), now(), now())",
          [USER_A],
        ),
      ),
    ).rejects.toThrow();
    await expect(
      asAuthenticated(db, USER_A, () => db.query("select * from public.order_confirmations")),
    ).rejects.toThrow();
    await expect(
      asAnon(db, () => db.query("select id from public.orders")),
    ).rejects.toThrow();

    const privileges = await db.query<{
      create_anon: boolean;
      create_auth: boolean;
      select_auth: boolean;
    }>(`
      select
        has_function_privilege('anon', 'public.place_order(text, text)', 'execute') as create_anon,
        has_function_privilege('authenticated', 'public.place_order(text, text)', 'execute') as create_auth,
        has_function_privilege('authenticated', 'public.get_order(uuid)', 'execute') as select_auth
    `);
    expect(privileges.rows[0]).toEqual({
      create_anon: false,
      create_auth: true,
      select_auth: true,
    });

    // Protected fields and immutable items reject updates even for the owner role.
    await expect(
      db.query("update public.orders set total_inr = 1 where id = $1", [order.id]),
    ).rejects.toThrow(/immutable/);
    await expect(
      db.query("update public.order_items set quantity = 5 where order_id = $1", [order.id]),
    ).rejects.toThrow(/immutable/);
  });
});

describe("confirmation preview and standard placement", () => {
  it("places one order with snapshots, clears the cart and isolates tracking", async () => {
    const db = await setupDb();
    await cartAdd(db, USER_A, "D0001", 2);
    const placed = await previewAndPlace(db, USER_A, "token-standard-1");
    expect(placed.ok).toBe(true);
    expect(placed.status).toBe("placed");
    const order = placed.order as Record<string, unknown> & {
      id: string;
      items: { dishId: string; quantity: number; unitPriceInr: number }[];
      timeline: Record<string, string | null>;
      status: string;
      secondApprovalUsed: boolean;
    };
    expect(order.status).toBe("PLACED");
    expect(order.secondApprovalUsed).toBe(false);
    expect(order.items).toEqual([
      expect.objectContaining({ dishId: "D0001", quantity: 2, unitPriceInr: 100 }),
    ]);
    expect(order.timeline.nextTransitionAt).toBe(order.timeline.acceptedAt);
    expect(await countOrders(db)).toBe(1);

    // Cart is cleared and versioned in the same transaction.
    const cart = await db.query<{
      version: number;
      restaurant_id: string | null;
    }>("select version, restaurant_id from public.carts where user_id = $1", [USER_A]);
    expect(cart.rows[0]).toEqual({ version: 2, restaurant_id: null });
    const items = await db.query<{ count: string }>(
      "select count(*) from public.cart_items ci join public.carts c on c.id = ci.cart_id where c.user_id = $1",
      [USER_A],
    );
    expect(Number(items.rows[0].count)).toBe(0);

    // Catalogue edits do not change order history snapshots.
    await db.query("update public.dishes set price_inr = 999, name = 'Renamed' where id = 'D0001'");
    const tracked = await readOrder(db, USER_A, order.id);
    expect(tracked.ok).toBe(true);
    const trackedOrder = tracked.order as {
      items: { name: string; unitPriceInr: number }[];
    };
    expect(trackedOrder.items[0]).toMatchObject({ name: "Veg Plain", unitPriceInr: 100 });

    // Ownership: foreign and nonexistent orders return the same missing result.
    const foreign = await readOrder(db, USER_B, order.id);
    const missing = await readOrder(db, USER_B, "ffffffff-ffff-4fff-8fff-ffffffffffff");
    expect(foreign).toEqual({ ok: false, code: "order_not_found" });
    expect(missing).toEqual({ ok: false, code: "order_not_found" });

    const bList = await listOrders(db, USER_B);
    expect(bList).toEqual({ ok: true, orders: [] });
    const aList = await listOrders(db, USER_A);
    expect(aList.ok).toBe(true);
    expect((aList.orders as { id: string }[])[0].id).toBe(order.id);
  });

  it("rejects incomplete snapshots without superseding a valid preview", async () => {
    const db = await setupDb();
    await cartAdd(db, USER_A, "D0001");
    const snapshot = await buildSnapshot(db, USER_A);
    expect((await createConfirmation(db, USER_A, "valid", snapshot)).ok).toBe(true);

    for (const key of ["profile_allergens", "request_diet", "total_inr", "eta_minutes"]) {
      const missing = structuredClone(snapshot);
      Reflect.deleteProperty(missing, key);
      expect(await createConfirmation(db, USER_A, key, missing)).toEqual({
        ok: false, code: "invalid_payload",
      });
    }
    const missingPrice = structuredClone(snapshot);
    Reflect.deleteProperty(missingPrice.items[0], "unit_price_inr");
    expect(await createConfirmation(db, USER_A, "missing-price", missingPrice)).toEqual({
      ok: false, code: "invalid_payload",
    });
    const mismatchedPrice = structuredClone(snapshot);
    mismatchedPrice.items[0].unit_price_inr++;
    expect(await createConfirmation(db, USER_A, "wrong-price", mismatchedPrice)).toEqual({
      ok: false, code: "price_changed",
    });

    // Only one pending approval is allowed, even if a second writer attempts
    // to insert one without first invalidating the previous row.
    await expect(db.query(
      `insert into public.order_confirmations
         (user_id, token_hash, cart_version, snapshot, total_inr, expires_at)
       select user_id, $1, cart_version, snapshot, total_inr, expires_at
       from public.order_confirmations where user_id = $2`,
      [tokenHash("other"), USER_A],
    )).rejects.toThrow(/order_confirmations_active_idx/);
    expect((await place(db, USER_A, "valid")).ok).toBe(true);

    // Revalidate stored snapshots at placement, even if a field was lost.
    await cartAdd(db, USER_A, "D0001");
    const next = await buildSnapshot(db, USER_A);
    expect((await createConfirmation(db, USER_A, "later", next)).ok).toBe(true);
    await db.query(
      "update public.order_confirmations set snapshot = snapshot - 'distance_km' where token_hash = $1",
      [tokenHash("later")],
    );
    expect(await place(db, USER_A, "later")).toEqual({ ok: false, code: "confirmation_invalid" });
    expect(await countOrders(db)).toBe(1);
  });

  it("resets the completed cart's limits while retaining saved profile restrictions", async () => {
    const db = await setupDb();
    await db.query("update public.profiles set allergens = array['peanut'] where id = $1", [USER_A]);
    await asAuthenticated(db, USER_A, () => db.query(
      "select public.apply_cart_mutation('add', $1::jsonb, null, null)",
      [JSON.stringify({
        expected_version: 0, dish_id: "D0001", explicit_budget_inr: 100,
        restrictions: { diet: "veg", vegetarian_only: true, exclude_allergens: ["dairy"] },
      })],
    ));
    const first = await previewAndPlace(db, USER_A, "one-time-limits");
    expect(first.status).toBe("placed");
    const cleared = await db.query(
      `select request_diet, request_allergens, request_vegetarian_only, explicit_budget_inr
       from public.carts where user_id = $1`,
      [USER_A],
    );
    expect(cleared.rows[0]).toEqual({
      request_diet: null, request_allergens: [], request_vegetarian_only: false, explicit_budget_inr: null,
    });
    expect((await cartAdd(db, USER_A, "D0002")).ok).toBe(true);
    expect(await cartAdd(db, USER_A, "D0006")).toMatchObject({ ok: false, code: "unsafe_dish" });
  });

  it("checks expiry at placement even when a transaction began before expiry", async () => {
    const db = await setupDb();
    await cartAdd(db, USER_A, "D0001");
    const snapshot = await buildSnapshot(db, USER_A);
    const hash = tokenHash("deadline");
    expect((await createConfirmation(db, USER_A, "deadline", snapshot)).ok).toBe(true);
    await db.exec("begin");
    try {
      await db.query("update public.order_confirmations set expires_at = now() + interval '1 millisecond' where token_hash = $1", [hash]);
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [USER_A]);
      await db.exec("set local role authenticated");
      await db.query("select pg_sleep(0.01)");
      const placed = await db.query<{ result: RpcOut }>(
        "select public.place_order($1, $2) as result", [hash, tokenHash("next")],
      );
      expect(placed.rows[0].result).toEqual({ ok: false, code: "confirmation_expired" });
    } finally {
      await db.exec("rollback");
    }
  });

  it("rejects missing, guessed, foreign, expired, replayed and superseded confirmations", async () => {
    const db = await setupDb();
    await cartAdd(db, USER_A, "D0001");
    const snapshot = await buildSnapshot(db, USER_A);

    const created = await createConfirmation(db, USER_A, "token-a-1", snapshot);
    expect(created.ok).toBe(true);

    expect(await place(db, USER_A, "guessed-token-value-123456")).toEqual({
      ok: false,
      code: "confirmation_invalid",
    });
    expect(await place(db, USER_B, "token-a-1")).toEqual({
      ok: false,
      code: "confirmation_invalid",
    });
    expect(await countOrders(db)).toBe(0);
    expect(
      (await db.query<{ version: number }>("select version from public.carts where user_id = $1", [USER_A]))
        .rows[0].version,
    ).toBe(1);

    // Superseded by a newer preview.
    const newer = await createConfirmation(db, USER_A, "token-a-2", snapshot);
    expect(newer.ok).toBe(true);
    expect(await place(db, USER_A, "token-a-1")).toEqual({
      ok: false,
      code: "confirmation_stale",
    });

    // Expired confirmation.
    await db.query(
      "update public.order_confirmations set expires_at = now() - interval '1 second' where token_hash = $1",
      [tokenHash("token-a-2")],
    );
    expect(await place(db, USER_A, "token-a-2")).toEqual({
      ok: false,
      code: "confirmation_expired",
    });
    expect(await countOrders(db)).toBe(0);

    // Fresh confirmation places once; replay is rejected.
    const fresh = await createConfirmation(db, USER_A, "token-a-3", snapshot);
    expect(fresh.ok).toBe(true);
    const placed = await place(db, USER_A, "token-a-3");
    expect(placed.ok).toBe(true);
    expect(await place(db, USER_A, "token-a-3")).toEqual({
      ok: false,
      code: "confirmation_used",
    });
    expect(await countOrders(db)).toBe(1);
  });

  it("rechecks cart, price, closure, profile, restrictions and zero items", async () => {
    const db = await setupDb();

    // Cart edited away and returned to the same lines still invalidates the
    // preview because the cart version moved.
    await cartAdd(db, USER_A, "D0001");
    let snapshot = await buildSnapshot(db, USER_A);
    expect((await createConfirmation(db, USER_A, "token-edit", snapshot)).ok).toBe(true);
    await asAuthenticated(db, USER_A, async () => {
      await db.query("select public.apply_cart_mutation('remove', '{\"expected_version\":1,\"dish_id\":\"D0001\"}'::jsonb, null, null)");
      await db.query("select public.apply_cart_mutation('add', '{\"expected_version\":2,\"dish_id\":\"D0001\"}'::jsonb, null, null)");
    });
    expect(await place(db, USER_A, "token-edit")).toEqual({
      ok: false,
      code: "cart_changed",
    });
    expect(await countOrders(db)).toBe(0);

    // Zero items: preview rejects; stale confirmation rejects.
    await asAuthenticated(db, USER_A, async () => {
      await db.query("select public.apply_cart_mutation('clear', '{\"expected_version\":3}'::jsonb, null, null)");
    });
    expect(await createConfirmation(db, USER_A, "token-empty", snapshot)).toEqual({
      ok: false, code: "cart_empty",
    });

    // Price change after preview.
    await cartAdd(db, USER_A, "D0001");
    snapshot = await buildSnapshot(db, USER_A);
    expect((await createConfirmation(db, USER_A, "token-price", snapshot)).ok).toBe(true);
    await db.query("update public.dishes set price_inr = 110 where id = 'D0001'");
    expect(await place(db, USER_A, "token-price")).toEqual({
      ok: false,
      code: "price_changed",
    });
    await db.query("update public.dishes set price_inr = 100 where id = 'D0001'");
    // Restaurant closure.
    expect((await createConfirmation(db, USER_A, "token-closed", snapshot)).ok).toBe(true);
    await db.query("update public.restaurants set is_open = false where id = 'R001'");
    expect(await place(db, USER_A, "token-closed")).toEqual({
      ok: false,
      code: "restaurant_closed",
    });
    await db.query("update public.restaurants set is_open = true where id = 'R001'");

    // Profile diet change.
    expect((await createConfirmation(db, USER_A, "token-diet", snapshot)).ok).toBe(true);
    await db.query("update public.profiles set diet = 'jain' where id = $1", [USER_A]);
    const dietResult = await place(db, USER_A, "token-diet");
    expect(dietResult.ok).toBe(false);
    expect(["profile_changed", "unsafe_dish"]).toContain(dietResult.code);
    await db.query("update public.profiles set diet = 'veg' where id = $1", [USER_A]);

    // Profile allergy change.
    expect((await createConfirmation(db, USER_A, "token-allergy", snapshot)).ok).toBe(true);
    await db.query("update public.profiles set allergens = ARRAY['peanut']::text[] where id = $1", [USER_A]);
    expect(await place(db, USER_A, "token-allergy")).toEqual({
      ok: false,
      code: "profile_changed",
    });
    await db.query("update public.profiles set allergens = ARRAY[]::text[] where id = $1", [USER_A]);

    // Cart request restriction change.
    expect((await createConfirmation(db, USER_A, "token-restrict", snapshot)).ok).toBe(true);
    await asAuthenticated(db, USER_A, async () => {
      const version = (await db.query<{ version: number }>("select version from public.carts where user_id = $1", [USER_A])).rows[0].version;
      await db.query(
        "select public.apply_cart_mutation('set_budget', $1::jsonb, null, null)",
        [JSON.stringify({ expected_version: version, explicit_budget_inr: 150, restrictions: { vegetarian_only: true } })],
      );
    });
    expect(await place(db, USER_A, "token-restrict")).toEqual({
      ok: false,
      code: "cart_changed",
    });

    // A restriction changed without moving the cart version is still caught by
    // the profile/request binding comparison.
    const restrictSnapshot = await buildSnapshot(db, USER_A);
    expect((await createConfirmation(db, USER_A, "token-restrict-direct", restrictSnapshot)).ok).toBe(true);
    await db.query("update public.carts set request_vegetarian_only = false where user_id = $1", [USER_A]);
    expect(await place(db, USER_A, "token-restrict-direct")).toEqual({
      ok: false,
      code: "profile_changed",
    });

    // Budget cap lowered after preview.
    await asAuthenticated(db, USER_A, async () => {
      const version = (await db.query<{ version: number }>("select version from public.carts where user_id = $1", [USER_A])).rows[0].version;
      await db.query(
        "select public.apply_cart_mutation('set_budget', $1::jsonb, null, null)",
        [JSON.stringify({ expected_version: version, explicit_budget_inr: 50 })],
      );
    });
    // The newer confirmation superseded the earlier one.
    expect(await place(db, USER_A, "token-restrict")).toEqual({
      ok: false,
      code: "confirmation_stale",
    });
    expect(await countOrders(db)).toBe(0);

    // The hard cap is re-checked at placement even when the cart version and
    // prices match the preview (simulated by lowering the stored cap directly).
    await asAuthenticated(db, USER_A, async () => {
      const version = (await db.query<{ version: number }>("select version from public.carts where user_id = $1", [USER_A])).rows[0].version;
      await db.query(
        "select public.apply_cart_mutation('set_budget', $1::jsonb, null, null)",
        [JSON.stringify({ expected_version: version, explicit_budget_inr: null })],
      );
    });
    const capped = await buildSnapshot(db, USER_A);
    expect((await createConfirmation(db, USER_A, "token-cap", capped)).ok).toBe(true);
    await db.query("update public.carts set explicit_budget_inr = 50 where user_id = $1", [USER_A]);
    expect(await place(db, USER_A, "token-cap")).toMatchObject({
      ok: false,
      code: "budget_exceeded",
      cap_inr: 50,
    });
    expect(await countOrders(db)).toBe(0);
  });
});

describe("high-value second approval", () => {
  it("treats exactly ₹2,000 as standard and ₹2,001 as needing a second distinct approval", async () => {
    const db = await setupDb();

    // Exactly 2000: 2 x 1000? Use D0004 1200 + 4 x D0002 200 = 2000 requires
    // same restaurant R001; veg profile allows both (dairy no allergy).
    await cartAdd(db, USER_A, "D0004", 1);
    await asAuthenticated(db, USER_A, async () => {
      await db.query(
        "select public.apply_cart_mutation('add', '{\"expected_version\":1,\"dish_id\":\"D0002\",\"quantity\":4}'::jsonb, null, null)",
      );
    });
    const exact = await previewAndPlace(db, USER_A, "token-2000");
    expect(exact.ok).toBe(true);
    expect(exact.status).toBe("placed");
    const exactOrder = exact.order as { totalInr: number; highValue: boolean; secondApprovalUsed: boolean };
    expect(exactOrder).toMatchObject({ totalInr: 2000, highValue: false, secondApprovalUsed: false });

    // 2001 total: D0005 700 + D0004 1200 + D0006 80 = 1980; not enough. Use
    // 1200 + 700 + 2 x 90? 90 dish D0020 is other restaurant. Build 2001:
    // 3 x D0005 (2100) too high; use D0004 1200 + D0005 700 + D0001 100 = 2000.
    // Add 1 x D0006 80 -> 2080. Instead set D0001 price to 101 for 2001.
    await db.query("update public.dishes set price_inr = 101 where id = 'D0001'");
    await cartAdd(db, USER_A, "D0004", 1);
    await cartAdd(db, USER_A, "D0005", 1);
    await cartAdd(db, USER_A, "D0001", 1);
    const snapshot = await buildSnapshot(db, USER_A);
    expect(snapshot.total_inr).toBe(2001);
    expect((await createConfirmation(db, USER_A, "token-2001", snapshot)).ok).toBe(true);

    const first = await place(db, USER_A, "token-2001", "token-2001-second");
    expect(first).toMatchObject({ ok: true, status: "confirmation_required", high_value: true, total_inr: 2001 });
    expect(await countOrders(db)).toBe(1); // only the first order
    const cartBeforeSecond = await db.query<{ version: number; restaurant_id: string | null }>(
      "select version, restaurant_id from public.carts where user_id = $1",
      [USER_A],
    );
    expect(cartBeforeSecond.rows[0].restaurant_id).toBe("R001");

    // Duplicate initial request cannot act as the second approval.
    expect(await place(db, USER_A, "token-2001", "token-should-not-be-used")).toEqual({
      ok: false,
      code: "confirmation_used",
    });
    expect(await countOrders(db)).toBe(1);

    // A rejected/guessed second challenge changes nothing.
    expect(await place(db, USER_A, "token-guessed-second")).toEqual({
      ok: false,
      code: "confirmation_invalid",
    });
    expect(await countOrders(db)).toBe(1);

    const second = await place(db, USER_A, "token-2001-second");
    expect(second.ok).toBe(true);
    expect(second.status).toBe("placed");
    const highOrder = second.order as {
      totalInr: number;
      highValue: boolean;
      secondApprovalUsed: boolean;
    };
    expect(highOrder).toMatchObject({ totalInr: 2001, highValue: true, secondApprovalUsed: true });
    expect(await countOrders(db)).toBe(2);

    // Replaying the second challenge does not create another order.
    expect(await place(db, USER_A, "token-2001-second")).toEqual({
      ok: false,
      code: "confirmation_used",
    });
    expect(await countOrders(db)).toBe(2);

    const cleared = await db.query<{ version: number; restaurant_id: string | null }>(
      "select version, restaurant_id from public.carts where user_id = $1",
      [USER_A],
    );
    expect(cleared.rows[0].restaurant_id).toBeNull();
    const unique = await db.query<{ count: string }>(
      "select count(*) from public.orders where confirmation_id = (select id from public.order_confirmations where token_hash = $1)",
      [tokenHash("token-2001-second")],
    );
    expect(Number(unique.rows[0].count)).toBe(1);

    // Database unique constraint also rejects a duplicated confirmation link.
    await expect(
      db.query(
        `insert into public.orders
          (user_id, confirmation_id, restaurant_id, restaurant_name, total_units, subtotal_inr, total_inr,
           eta_minutes, travel_minutes, distance_km, prep_minutes, destination_source,
           destination_approximate, destination_lat, destination_lng, high_value,
           placed_at, accepted_at, preparing_at, out_for_delivery_at, delivered_at)
         select user_id, confirmation_id, restaurant_id, restaurant_name, total_units, subtotal_inr, total_inr,
           eta_minutes, travel_minutes, distance_km, prep_minutes, destination_source,
           destination_approximate, destination_lat, destination_lng, high_value,
           placed_at, accepted_at, preparing_at, out_for_delivery_at, delivered_at
         from public.orders where confirmation_id = (select id from public.order_confirmations where token_hash = $1)`,
        [tokenHash("token-2001-second")],
      ),
    ).rejects.toThrow();
  });
});

describe("transaction rollback and concurrency behaviour", () => {
  it("rolls back order creation when a write fails and keeps cart and confirmation intact", async () => {
    const db = await setupDb();
    await cartAdd(db, USER_A, "D0001");
    const snapshot = await buildSnapshot(db, USER_A);
    expect((await createConfirmation(db, USER_A, "token-rollback", snapshot)).ok).toBe(true);
    await db.exec(`
      create function public.test_fail_order_insert() returns trigger language plpgsql as $$
      begin
        raise exception 'simulated insert failure' using errcode = 'check_violation';
      end;
      $$;
      create trigger test_fail_order_insert before insert on public.orders
      for each row execute function public.test_fail_order_insert();
    `);

    await expect(place(db, USER_A, "token-rollback")).rejects.toThrow(/simulated insert failure/);

    const orders = await countOrders(db);
    expect(orders).toBe(0);
    const cart = await db.query<{ version: number; restaurant_id: string | null }>(
      "select version, restaurant_id from public.carts where user_id = $1",
      [USER_A],
    );
    expect(cart.rows[0]).toEqual({ version: 1, restaurant_id: "R001" });
    const items = await db.query<{ count: string }>(
      "select count(*) from public.cart_items ci join public.carts c on c.id = ci.cart_id where c.user_id = $1",
      [USER_A],
    );
    expect(Number(items.rows[0].count)).toBe(1);
    const confirmation = await db.query<{ consumed_at: string | null }>(
      "select consumed_at from public.order_confirmations where token_hash = $1",
      [tokenHash("token-rollback")],
    );
    expect(confirmation.rows[0].consumed_at).toBeNull();

    await db.exec("drop trigger test_fail_order_insert on public.orders");
    const retried = await place(db, USER_A, "token-rollback");
    expect(retried.ok).toBe(true);
    expect(await countOrders(db)).toBe(1);
  });

  it("creates one order under repeated competing placement attempts", async () => {
    const db = await setupDb();
    await cartAdd(db, USER_A, "D0001");
    const snapshot = await buildSnapshot(db, USER_A);
    expect((await createConfirmation(db, USER_A, "token-race", snapshot)).ok).toBe(true);

    // PGlite serializes transactions on one connection, so competing attempts
    // are exercised as repeated invocations against the consumed confirmation.
    const results = [];
    for (let i = 0; i < 3; i += 1) {
      results.push(await place(db, USER_A, "token-race"));
    }
    expect(results.filter((r) => r.ok === true)).toHaveLength(1);
    expect(results.slice(1).every((r) => r.code === "confirmation_used")).toBe(true);
    expect(await countOrders(db)).toBe(1);
    const cart = await db.query<{ version: number; restaurant_id: string | null }>(
      "select version, restaurant_id from public.carts where user_id = $1",
      [USER_A],
    );
    expect(cart.rows[0]).toEqual({ version: 2, restaurant_id: null });
  });
});

describe("tracking timeline and cancellation", () => {
  async function placeOne(db: PGlite, token: string): Promise<string> {
    await cartAdd(db, USER_A, "D0001");
    const placed = await previewAndPlace(db, USER_A, token);
    expect(placed.ok).toBe(true);
    return (placed.order as { id: string }).id;
  }

  it("derives status before, at and after every transition and exposes next transition time", async () => {
    const db = await setupDb();
    const orderId = await placeOne(db, "token-status");
    await db.exec("alter table public.orders disable trigger orders_protect_fields");

    async function setTimeline(sqlExpr: string, param = "0 seconds") {
      await db.query(
        `update public.orders set
           placed_at = now() - interval '10 minutes',
           accepted_at = now() + $1::interval,
           preparing_at = now() + $1::interval + interval '3 minutes',
           out_for_delivery_at = now() + $1::interval + interval '13 minutes',
           delivered_at = now() + $1::interval + interval '28 minutes'
         where id = $2`,
        [param, orderId],
      );
      void sqlExpr;
    }

    // Before accepted.
    await setTimeline("", "+5 seconds");
    let tracked = await readOrder(db, USER_A, orderId);
    let order = tracked.order as { status: string; timeline: Record<string, string | null> };
    expect(order.status).toBe("PLACED");
    expect(order.timeline.nextTransitionAt).toBe(order.timeline.acceptedAt);

    // At accepted boundary.
    await db.query(
      `update public.orders set
         placed_at = now() - interval '2 minutes',
         accepted_at = now(),
         preparing_at = now() + interval '3 minutes',
         out_for_delivery_at = now() + interval '13 minutes',
         delivered_at = now() + interval '28 minutes'
       where id = $1`,
      [orderId],
    );
    tracked = await readOrder(db, USER_A, orderId);
    order = tracked.order as { status: string; timeline: Record<string, string | null> };
    expect(order.status).toBe("ACCEPTED");
    expect(order.timeline.nextTransitionAt).toBe(order.timeline.preparingAt);

    // Before preparing.
    await db.query(
      `update public.orders set preparing_at = now() + interval '5 seconds' where id = $1`,
      [orderId],
    );
    expect((await readOrder(db, USER_A, orderId)).order && (await readOrder(db, USER_A, orderId))).toBeTruthy();
    order = (await readOrder(db, USER_A, orderId)).order as typeof order;
    expect(order.status).toBe("ACCEPTED");

    // At preparing boundary.
    await db.query(
      `update public.orders set preparing_at = now(), out_for_delivery_at = now() + interval '10 minutes' where id = $1`,
      [orderId],
    );
    order = (await readOrder(db, USER_A, orderId)).order as typeof order;
    expect(order.status).toBe("PREPARING");
    expect(order.timeline.nextTransitionAt).toBe(order.timeline.outForDeliveryAt);

    // After out-for-delivery starts.
    await db.query(
      `update public.orders set out_for_delivery_at = now(), delivered_at = now() + interval '15 minutes' where id = $1`,
      [orderId],
    );
    order = (await readOrder(db, USER_A, orderId)).order as typeof order;
    expect(order.status).toBe("OUT_FOR_DELIVERY");
    expect(order.timeline.nextTransitionAt).toBe(order.timeline.deliveredAt);

    // At delivered boundary.
    await db.query(
      `update public.orders set delivered_at = now() where id = $1`,
      [orderId],
    );
    order = (await readOrder(db, USER_A, orderId)).order as typeof order;
    expect(order.status).toBe("DELIVERED");
    expect(order.timeline.nextTransitionAt).toBeNull();
  });

  it("cancels before preparation, keeps CANCELLED terminal and makes repeats safe", async () => {
    const db = await setupDb();
    const orderId = await placeOne(db, "token-cancel");

    // Foreign and missing orders share the same privacy-preserving response.
    expect(await cancel(db, USER_B, orderId)).toEqual({ ok: false, code: "order_not_found" });
    expect(await cancel(db, USER_B, "ffffffff-ffff-4fff-8fff-ffffffffffff")).toEqual({
      ok: false,
      code: "order_not_found",
    });

    const cancelled = await cancel(db, USER_A, orderId);
    expect(cancelled.ok).toBe(true);
    expect(cancelled.already_cancelled).toBe(false);
    const cancelledOrder = cancelled.order as {
      status: string;
      timeline: { cancelledAt: string | null; nextTransitionAt: string | null };
    };
    expect(cancelledOrder.status).toBe("CANCELLED");
    expect(cancelledOrder.timeline.cancelledAt).toBeTruthy();
    expect(cancelledOrder.timeline.nextTransitionAt).toBeNull();

    const repeated = await cancel(db, USER_A, orderId);
    expect(repeated.ok).toBe(true);
    expect(repeated.already_cancelled).toBe(true);
    expect((repeated.order as { status: string }).status).toBe("CANCELLED");

    // A second order cannot be cancelled at or after preparation starts.
    const secondId = await placeOne(db, "token-cancel-late");
    await db.exec("alter table public.orders disable trigger orders_protect_fields");
    await db.query(
      `update public.orders set
         placed_at = now() - interval '10 minutes',
         accepted_at = now() - interval '8 minutes',
         preparing_at = now(),
         out_for_delivery_at = now() + interval '10 minutes',
         delivered_at = now() + interval '25 minutes'
       where id = $1`,
      [secondId],
    );
    expect(await cancel(db, USER_A, secondId)).toEqual({
      ok: false,
      code: "cancel_not_allowed",
    });
    const stillPrep = await readOrder(db, USER_A, secondId);
    expect((stillPrep.order as { status: string }).status).toBe("PREPARING");
    expect((stillPrep.order as { timeline: { cancelledAt: string | null } }).timeline.cancelledAt).toBeNull();
  });
});

// The competition files are deliberately excluded from Git. With them present,
// exercise the same migrations and checkout path across the whole release.
const hasRelease = [RESTAURANTS_FILE, DISHES_FILE].every((file) =>
  existsSync(`${CATALOGUE_DIR}/${file}`),
);

it.skipIf(!hasRelease)("checks safety parity and checkout in all six official cities", async () => {
  const db = await setupDatabase();
  const { catalogue } = await loadCatalogue();
  await importCatalogue({
    query: <T>(text: string, params?: readonly unknown[]) => db.query<T>(text, [...(params ?? [])]),
  }, catalogue);

  const safety = await db.query<{ id: string; diet: Diet; safe: boolean }>(`
    select d.id, p.diet, public.cart_dish_is_safe(
      d.veg_type, d.jain_friendly, d.allergens, p.diet, array['nuts','milk'],
      'eggetarian', array['eggs','soya'], false
    ) as safe
    from public.dishes d cross join unnest(enum_range(null::public.diet_type)) as p(diet)
  `);
  const dishes = new Map(catalogue.dishes.map((dish) => [dish.id, dish]));
  expect(safety.rows).toHaveLength(12000);
  const mismatches = safety.rows.filter(({ id, diet, safe }) =>
    checkDishSafety(toDishSafety(dishes.get(id)!), {
      profile: { diet, allergens: ["nuts", "milk"] },
      request: { diet: "eggetarian", allergens: ["eggs", "soya"] },
    }).safe !== safe,
  );
  expect(mismatches).toEqual([]);

  let placed = 0;
  let challenges = 0;
  for (const restaurant of catalogue.restaurants) {
    await db.query("update profiles set city = $1, diet = 'nonveg' where id = $2", [restaurant.city, USER_A]);
    const dish = catalogue.dishes.find((item) => item.restaurant_id === restaurant.id)!;
    const quantity = placed % 2 ? Math.ceil(2001 / dish.price) : 1;
    const add = await cartAdd(db, USER_A, dish.id, quantity);
    if (!restaurant.is_open) {
      expect(add.code).toBe("restaurant_closed");
      continue;
    }
    expect(add.ok, restaurant.id).toBe(true);
    const token = `test-preview-${restaurant.id}`;
    let result = await previewAndPlace(db, USER_A, token);
    if (dish.price * quantity > 2000) {
      expect(result.status).toBe("confirmation_required");
      challenges++;
      result = await place(db, USER_A, "new-challenge-" + token);
    }
    expect(result.status, restaurant.id).toBe("placed");
    const order = orderSchema.parse(result.order);
    expect(order.totalInr).toBe(dish.price * quantity);
    expect(orderSchema.parse((await cancel(db, USER_A, order.id)).order).status).toBe("CANCELLED");
    placed++;
  }
  expect(placed).toBe(111);
  expect(challenges).toBe(55);
  expect(await countOrders(db)).toBe(placed);
}, 30_000);
