import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { CATALOGUE_DIR, loadCatalogue } from "../src/lib/catalogue/loader";
import { importCatalogue, type ImportQueryClient } from "../src/lib/catalogue/import";

// Full local verification on a disposable in-memory PostgreSQL (PGlite):
// apply both migrations, import the official dataset twice and check counts,
// constraints, RLS and least-privilege reads.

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

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`Verification failed: ${message}`);
  }
}

async function snapshot(db: PGlite) {
  const counts = await db.query<{
    restaurants: number;
    dishes: number;
    open_restaurants: number;
    closed_restaurants: number;
    spice_zero: number;
    cities: number;
  }>(`
    select
      (select count(*)::int from public.restaurants) as restaurants,
      (select count(*)::int from public.dishes) as dishes,
      (select count(*)::int from public.restaurants where is_open) as open_restaurants,
      (select count(*)::int from public.restaurants where not is_open) as closed_restaurants,
      (select count(*)::int from public.dishes where spice_level = 0) as spice_zero,
      (select count(distinct city_normalized)::int from public.restaurants) as cities
  `);
  return counts.rows[0];
}

async function main(): Promise<void> {
  const { catalogue } = await loadCatalogue({ dir: CATALOGUE_DIR, verifyRelease: true });
  const db = new PGlite();
  try {
    await db.exec(authFixture);
    for (const migration of [
      "supabase/migrations/20261221000000_create_profiles.sql",
      "supabase/migrations/20261222000000_create_catalogue.sql",
      "supabase/migrations/20261223000000_create_cart.sql",
      "supabase/migrations/20261224000000_create_orders.sql",
      "supabase/migrations/20261225000000_create_chat.sql",
    ]) {
      await db.exec(await readFile(migration, "utf8"));
    }
    const schemaChecks = await db.query<{ status: string }>(
      await readFile("supabase/verification/verify_schema.sql", "utf8"),
    );
    const schemaProblems = schemaChecks.rows.filter((row) => row.status === "MISSING");
    assert(schemaProblems.length === 0, "schema verification SQL reports no missing objects");

    const client: ImportQueryClient = {
      async query<T = Record<string, unknown>>(text: string, params?: readonly unknown[]) {
        const result = await db.query<T>(text, params ? [...params] : undefined);
        return { rows: result.rows };
      },
    };

    const first = await importCatalogue(client, catalogue);
    const firstSnapshot = await snapshot(db);
    const second = await importCatalogue(client, catalogue);
    const secondSnapshot = await snapshot(db);

    assert(first.restaurants === 120 && first.dishes === 3000, "first import counts");
    assert(second.restaurants === 120 && second.dishes === 3000, "second import counts");
    assert(
      JSON.stringify(firstSnapshot) === JSON.stringify(secondSnapshot),
      "second import must not duplicate rows",
    );
    assert(firstSnapshot.restaurants === 120, "120 restaurants");
    assert(firstSnapshot.dishes === 3000, "3000 dishes");
    assert(firstSnapshot.cities === 6, "6 cities");
    assert(firstSnapshot.open_restaurants === 111, "111 open restaurants");
    assert(firstSnapshot.closed_restaurants === 9, "9 closed restaurants");
    assert(firstSnapshot.spice_zero === 430, "430 dishes with spice level 0");

    const perCity = await db.query<{ city: string; count: number }>(
      "select city, count(*)::int as count from public.restaurants group by city order by city",
    );
    assert(perCity.rows.length === 6, "six city rows");
    for (const row of perCity.rows) {
      assert(row.count === 20, `20 restaurants in ${row.city}`);
    }
    const perRestaurant = await db.query<{ min_count: number; max_count: number }>(
      "select min(c)::int as min_count, max(c)::int as max_count from (select restaurant_id, count(*) as c from public.dishes group by restaurant_id) t",
    );
    assert(
      perRestaurant.rows[0]?.min_count === 25 && perRestaurant.rows[0]?.max_count === 25,
      "25 dishes per restaurant",
    );

    const relation = await db.query<{ restaurant_id: string; price_inr: number; spice_level: number }>(
      "select restaurant_id, price_inr, spice_level from public.dishes where id = 'D0001'",
    );
    assert(relation.rows[0]?.restaurant_id === "R001", "D0001 belongs to R001");
    const firstRestaurant = await db.query<{ id: string; is_open: boolean }>(
      "select id, is_open from public.restaurants where id = 'R001'",
    );
    assert(firstRestaurant.rows[0]?.is_open === true, "R001 is open");

    // Constraint checks: bad spice, bad allergen and bad coordinates fail.
    for (const [label, sql] of [
      ["spice out of range", "insert into public.dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price_inr, prep_minutes, rating) values ('D9991','R001','Bad','veg',false,6,'{}',100,10,4)"],
      ["unknown allergen", "insert into public.dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price_inr, prep_minutes, rating) values ('D9992','R001','Bad','veg',false,1,'{sesame}',100,10,4)"],
      ["invalid coordinates", "insert into public.restaurants (id, name, city, city_normalized, cuisine, description, lat, lng, rating, open_hours, is_open, price_band) values ('R999','Bad','Pune','pune','Test','',91,73,4,'10:00-23:00',true,2)"],
      ["missing restaurant reference", "insert into public.dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price_inr, prep_minutes, rating) values ('D9993','R999','Bad','veg',false,1,'{}',100,10,4)"],
    ] as const) {
      let failed = false;
      try {
        await db.exec(sql);
      } catch {
        failed = true;
      }
      assert(failed, `constraint must reject ${label}`);
    }

    // Least-privilege reads and rejected client writes.
    await db.exec("begin");
    await db.exec("set local role authenticated");
    const readable = await db.query<{ count: number }>(
      "select count(*)::int as count from public.restaurants",
    );
    assert(readable.rows[0]?.count === 120, "authenticated reads restaurants");
    const readableDishes = await db.query<{ count: number }>(
      "select count(*)::int as count from public.dishes",
    );
    assert(readableDishes.rows[0]?.count === 3000, "authenticated reads dishes");
    await db.exec("rollback");

    for (const [role, sql] of [
      ["authenticated", "insert into public.restaurants (id, name, city, city_normalized, cuisine, description, lat, lng, rating, open_hours, is_open, price_band) values ('R998','Bad','Pune','pune','Test','',18.5,73.8,4,'10:00-23:00',true,2)"],
      ["authenticated", "update public.dishes set price_inr = 1 where id = 'D0001'"],
      ["authenticated", "delete from public.dishes where id = 'D0001'"],
      ["anon", "select count(*) from public.restaurants"],
      ["anon", "select count(*) from public.dishes"],
    ] as const) {
      await db.exec(`begin; set local role ${role}`);
      let denied = false;
      try {
        await db.exec(sql);
      } catch (error) {
        denied = (error as { code?: string }).code === "42501";
      } finally {
        await db.exec("rollback");
      }
      assert(denied, `${role} must receive insufficient_privilege for ${sql}`);
    }

    console.log("Catalogue PGlite verification passed.");
    console.log(
      JSON.stringify(
        {
          firstImport: first,
          secondImport: second,
          afterFirstImport: firstSnapshot,
          afterSecondImport: secondSnapshot,
          cities: Object.fromEntries(perCity.rows.map((row) => [row.city, row.count])),
          dishesPerRestaurant: perRestaurant.rows[0] ?? null,
          relation: relation.rows[0] ?? null,
          schemaChecks: schemaChecks.rows.length,
        },
        null,
        2,
      ),
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Catalogue verification failed.");
    process.exitCode = 1;
  } finally {
    await db.close();
  }
}

void main();
