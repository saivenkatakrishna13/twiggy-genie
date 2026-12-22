import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { importCatalogue, type ImportQueryClient } from "./import";
import { parseCatalogue, type Catalogue, type DishSource, type RestaurantSource } from "./schema";

const rolesFixture = `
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

function fixtureRestaurants(): RestaurantSource[] {
  return [
    {
      id: "R001",
      name: "Test Kitchen; DROP TABLE public.dishes; --",
      city: "Pune",
      cuisine: "North Indian",
      description: "Hostile text stays data.",
      lat: 18.52,
      lng: 73.85,
      rating: 4.5,
      open_hours: "18:00-02:00",
      is_open: true,
      price_band: 2,
    },
    {
      id: "R002",
      name: "Closed Kitchen",
      city: "Pune",
      cuisine: "South Indian",
      description: "",
      lat: 18.53,
      lng: 73.86,
      rating: 4.1,
      open_hours: "10:00-23:00",
      is_open: false,
      price_band: 1,
    },
  ];
}

function fixtureDishes(): DishSource[] {
  return [
    {
      id: "D0001",
      restaurant_id: "R001",
      name: "Mysore Masala Dosa",
      veg_type: "veg",
      jain_friendly: false,
      spice_level: 0,
      allergens: [],
      price: 343,
      prep_minutes: 10,
      rating: 4.1,
    },
    {
      id: "D0002",
      restaurant_id: "R002",
      name: "Egg Curry",
      veg_type: "egg",
      jain_friendly: false,
      spice_level: 5,
      allergens: ["egg", "dairy"],
      price: 180,
      prep_minutes: 20,
      rating: 4.0,
    },
  ];
}

function fixtureCatalogue(): Catalogue {
  return parseCatalogue(fixtureRestaurants(), fixtureDishes());
}

function adapter(db: PGlite): ImportQueryClient {
  return {
    async query<T = Record<string, unknown>>(text: string, params?: readonly unknown[]) {
      const result = await db.query<T>(text, params ? [...params] : undefined);
      return { rows: result.rows };
    },
  };
}

async function setupDb() {
  const db = new PGlite();
  await db.exec(rolesFixture);
  // Apply migrations in their real order: profiles (shared helpers) then catalogue.
  for (const file of [
    "supabase/migrations/20261221000000_create_profiles.sql",
    "supabase/migrations/20261222000000_create_catalogue.sql",
  ]) {
    await db.exec(await readFile(file, "utf8"));
  }
  return db;
}

beforeEach(() => {
  // Keep expected constraint failures quiet in test output.
});

afterEach(() => {});

describe("catalogue import on PostgreSQL (PGlite)", () => {
  it("imports twice idempotently and preserves IDs, zero spice and false flags", async () => {
    const db = await setupDb();
    try {
      const catalogue = fixtureCatalogue();
      const first = await importCatalogue(adapter(db), catalogue);
      expect(first).toEqual({ restaurants: 2, dishes: 2 });
      const counts = await db.query<{ restaurants: number; dishes: number }>(
        "select (select count(*)::int from public.restaurants) as restaurants, (select count(*)::int from public.dishes) as dishes",
      );
      expect(counts.rows[0]).toEqual({ restaurants: 2, dishes: 2 });

      const updated = parseCatalogue(
        fixtureRestaurants(),
        fixtureDishes().map((dish) => (dish.id === "D0001" ? { ...dish, price: 399 } : dish)),
      );
      const second = await importCatalogue(adapter(db), updated);
      expect(second).toEqual({ restaurants: 2, dishes: 2 });
      const after = await db.query<{ restaurants: number; dishes: number }>(
        "select (select count(*)::int from public.restaurants) as restaurants, (select count(*)::int from public.dishes) as dishes",
      );
      expect(after.rows[0]).toEqual({ restaurants: 2, dishes: 2 });

      const dish = await db.query<{
        restaurant_id: string;
        spice_level: number;
        jain_friendly: boolean;
        allergens: string[];
        price_inr: number;
      }>(
        "select restaurant_id, spice_level, jain_friendly, allergens, price_inr from public.dishes where id = 'D0001'",
      );
      expect(dish.rows[0]).toEqual({
        restaurant_id: "R001",
        spice_level: 0,
        jain_friendly: false,
        allergens: [],
        price_inr: 399,
      });

      const closed = await db.query<{ is_open: boolean; open_hours: string; name: string }>(
        "select is_open, open_hours, name from public.restaurants where id = 'R002'",
      );
      expect(closed.rows[0]).toEqual({
        is_open: false,
        open_hours: "10:00-23:00",
        name: "Closed Kitchen",
      });
      const hostile = await db.query<{ name: string }>(
        "select name from public.restaurants where id = 'R001'",
      );
      expect(hostile.rows[0].name).toBe("Test Kitchen; DROP TABLE public.dishes; --");
      const stillThere = await db.query<{ count: number }>(
        "select count(*)::int as count from public.dishes",
      );
      expect(stillThere.rows[0].count).toBe(2);
    } finally {
      await db.close();
    }
  });

  it("enforces catalogue checks and foreign keys", async () => {
    const db = await setupDb();
    try {
      await importCatalogue(adapter(db), fixtureCatalogue());
      const badStatements = [
        "insert into public.dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price_inr, prep_minutes, rating) values ('D9','R001','Bad','veg',false,6,'{}',100,10,4)",
        "insert into public.dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price_inr, prep_minutes, rating) values ('D9','R001','Bad','veg',false,-1,'{}',100,10,4)",
        "insert into public.dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price_inr, prep_minutes, rating) values ('D9','R001','Bad','veg',false,1,'{sesame}',100,10,4)",
        "insert into public.dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price_inr, prep_minutes, rating) values ('D9','R001','Bad','veg',false,1,'{}',0,10,4)",
        "insert into public.dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price_inr, prep_minutes, rating) values ('D9','R999','Bad','veg',false,1,'{}',100,10,4)",
        "insert into public.dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price_inr, prep_minutes, rating) values ('D9','R001','Bad','vegan',false,1,'{}',100,10,4)",
        "insert into public.restaurants (id, name, city, city_normalized, cuisine, description, lat, lng, rating, open_hours, is_open, price_band) values ('R9','Bad','Pune','pune','Test','',91,73,4,'10:00-23:00',true,2)",
        "insert into public.restaurants (id, name, city, city_normalized, cuisine, description, lat, lng, rating, open_hours, is_open, price_band) values ('R9','Bad','Pune','pune','Test','',18.5,73.8,4,'10:00-23:00',true,5)",
        "insert into public.restaurants (id, name, city, city_normalized, cuisine, description, lat, lng, rating, open_hours, is_open, price_band) values ('R9','Bad','Pune','pune','Test','',18.5,73.8,4,'18:00-18:00',true,2)",
      ];
      for (const sql of badStatements) {
        await expect(db.exec(sql), sql).rejects.toThrow();
      }
      await db.exec(
        "insert into public.dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price_inr, prep_minutes, rating) values ('D9','R001','Zero Spice','veg',false,0,'{}',100,10,4)",
      );
    } finally {
      await db.close();
    }
  });

  it("allows least-privilege reads and rejects client writes and anonymous reads", async () => {
    const db = await setupDb();
    try {
      await importCatalogue(adapter(db), fixtureCatalogue());

      await db.exec("begin");
      await db.exec("set local role authenticated");
      const restaurants = await db.query<{ count: number }>(
        "select count(*)::int as count from public.restaurants",
      );
      const dishes = await db.query<{ count: number }>(
        "select count(*)::int as count from public.dishes",
      );
      expect(restaurants.rows[0].count).toBe(2);
      expect(dishes.rows[0].count).toBe(2);
      await db.exec("rollback");

      // Each denial needs a fresh transaction. A failed statement aborts its transaction.
      for (const [role, sql] of [
        ["authenticated", "insert into public.restaurants (id, name, city, city_normalized, cuisine, description, lat, lng, rating, open_hours, is_open, price_band) values ('R9','Bad','Pune','pune','Test','',18.5,73.8,4,'10:00-23:00',true,2)"],
        ["authenticated", "update public.dishes set price_inr = 1 where id = 'D0001'"],
        ["authenticated", "delete from public.dishes where id = 'D0001'"],
        ["anon", "select count(*) from public.restaurants"],
        ["anon", "select count(*) from public.dishes"],
      ] as const) {
        await db.exec(`begin; set local role ${role}`);
        await expect(db.exec(sql), sql).rejects.toMatchObject({ code: "42501" });
        await db.exec("rollback");
      }
    } finally {
      await db.close();
    }
  });

  it("rejects existing catalogue rows that are not in the dataset and leaves them unchanged", async () => {
    const db = await setupDb();
    try {
      await db.exec(
        "insert into public.restaurants (id, name, city, city_normalized, cuisine, description, lat, lng, rating, open_hours, is_open, price_band) values ('R999','Legacy Place','Pune','pune','Test','',18.5,73.8,4,'10:00-23:00',true,2)",
      );
      await expect(importCatalogue(adapter(db), fixtureCatalogue())).rejects.toMatchObject({
        name: "CatalogueImportError",
        code: "CATALOGUE_UNEXPECTED_ROWS",
      });
      const counts = await db.query<{ restaurants: number; dishes: number }>(
        "select (select count(*)::int from public.restaurants) as restaurants, (select count(*)::int from public.dishes) as dishes",
      );
      expect(counts.rows[0]).toEqual({ restaurants: 1, dishes: 0 });
      const legacy = await db.query<{ id: string; name: string }>(
        "select id, name from public.restaurants",
      );
      expect(legacy.rows).toEqual([{ id: "R999", name: "Legacy Place" }]);
    } finally {
      await db.close();
    }
  });

  it("rolls back the whole import when read-back verification finds a mismatch", async () => {
    const db = await setupDb();
    try {
      const base = adapter(db);
      let tampered = false;
      const tampering: ImportQueryClient = {
        async query<T = Record<string, unknown>>(text: string, params?: readonly unknown[]) {
          const result = await base.query<T>(text, params);
          if (
            !tampered &&
            text.includes("from public.dishes") &&
            text.includes("allergens, price_inr")
          ) {
            tampered = true;
            const rows = result.rows.map((row, index) =>
              index === 0 ? { ...(row as object), price_inr: 1 } : row,
            ) as T[];
            return { rows };
          }
          return result;
        },
      };
      await expect(importCatalogue(tampering, fixtureCatalogue())).rejects.toMatchObject({
        name: "CatalogueImportError",
        code: "CATALOGUE_IMPORT_VERIFICATION_FAILED",
      });
      expect(tampered).toBe(true);
      const counts = await db.query<{ restaurants: number; dishes: number }>(
        "select (select count(*)::int from public.restaurants) as restaurants, (select count(*)::int from public.dishes) as dishes",
      );
      expect(counts.rows[0]).toEqual({ restaurants: 0, dishes: 0 });
    } finally {
      await db.close();
    }
  });

  it("rolls back the whole import on failure and leaves no partial catalogue", async () => {
    const db = await setupDb();
    try {
      await importCatalogue(adapter(db), fixtureCatalogue());
      const broken: Catalogue = {
        restaurants: [
          ...fixtureRestaurants(),
          { ...fixtureRestaurants()[0], id: "R003", name: "New Place" },
        ],
        dishes: [
          ...fixtureDishes(),
          { ...fixtureDishes()[0], id: "D0003", restaurant_id: "R999" },
        ],
      };
      await expect(importCatalogue(adapter(db), broken)).rejects.toMatchObject({ code: "23503" });

      const counts = await db.query<{ restaurants: number; dishes: number }>(
        "select (select count(*)::int from public.restaurants) as restaurants, (select count(*)::int from public.dishes) as dishes",
      );
      expect(counts.rows[0]).toEqual({ restaurants: 2, dishes: 2 });
      const r003 = await db.query<{ id: string }>("select id from public.restaurants where id = 'R003'");
      expect(r003.rows).toEqual([]);
      const price = await db.query<{ price_inr: number }>(
        "select price_inr from public.dishes where id = 'D0001'",
      );
      expect(price.rows[0].price_inr).toBe(343);

      const fresh = await setupDb();
      try {
        await expect(
          importCatalogue(adapter(fresh), {
            restaurants: [],
            dishes: [
              {
                ...fixtureDishes()[0],
                restaurant_id: "R999",
              },
            ],
          }),
        ).rejects.toThrow();
        const empty = await fresh.query<{ restaurants: number; dishes: number }>(
          "select (select count(*)::int from public.restaurants) as restaurants, (select count(*)::int from public.dishes) as dishes",
        );
        expect(empty.rows[0]).toEqual({ restaurants: 0, dishes: 0 });
      } finally {
        await fresh.close();
      }
    } finally {
      await db.close();
    }
  });
});
