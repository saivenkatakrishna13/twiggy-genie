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

const MIGRATIONS = [
  "supabase/migrations/20261221000000_create_profiles.sql",
  "supabase/migrations/20261222000000_create_catalogue.sql",
  "supabase/migrations/20261223000000_create_cart.sql",
  "supabase/migrations/20261224000000_create_orders.sql",
  "supabase/migrations/20261225000000_create_chat.sql",
];

const VERIFY_SQL = "supabase/verification/verify_schema.sql";

type Row = { section: string; object_name: string; status: string; detail: string };

const databases: PGlite[] = [];
afterEach(async () => {
  while (databases.length > 0) {
    await databases.pop()!.close();
  }
});

async function migratedDb(): Promise<PGlite> {
  const db = new PGlite();
  databases.push(db);
  await db.exec(authFixture);
  for (const file of MIGRATIONS) {
    await db.exec(await readFile(file, "utf8"));
  }
  return db;
}

async function runVerification(db: PGlite): Promise<Row[]> {
  const sql = await readFile(VERIFY_SQL, "utf8");
  const result = await db.query<Row>(sql);
  return result.rows;
}

describe("read-only schema verification SQL", () => {
  it("keeps profile writes and ownership checks working after all migrations", async () => {
    const db = await migratedDb();
    const sql = await readFile("supabase/tests/profiles_rls.sql", "utf8");
    await db.exec(sql.replace(/^\\.*$/gm, ""));
  });

  it("reports every expected object as present after all five migrations", async () => {
    const db = await migratedDb();
    const rows = await runVerification(db);
    const missing = rows.filter((row) => row.status === "MISSING");
    expect(missing).toEqual([]);
    const summary = rows.find((row) => row.section === "summary");
    expect(summary?.status).toBe("OK");
    expect(summary?.detail).toContain("0 problem(s)");
    const sections = new Set(rows.map((row) => row.section));
    for (const section of [
      "table",
      "column",
      "index",
      "function",
      "trigger",
      "policy",
      "foreign_key",
      "permission",
    ]) {
      expect(sections.has(section)).toBe(true);
    }
  });

  it("detects missing objects and broadened permissions without modifying the database", async () => {
    const db = await migratedDb();
    await db.exec("drop policy orders_select_own on public.orders");
    await db.exec("grant execute on function public.order_snapshot_valid(jsonb) to authenticated");
    await db.exec("alter table public.chat_messages disable row level security");
    await db.exec("revoke select on table public.restaurants from authenticated");
    const rows = await runVerification(db);
    const missing = new Set(
      rows.filter((row) => row.status === "MISSING").map((row) => row.object_name),
    );
    expect(missing.has("orders.orders_select_own")).toBe(true);
    expect(missing.has("chat_messages")).toBe(true);
    expect(
      missing.has("authenticated EXECUTE order_snapshot_valid(jsonb)"),
    ).toBe(true);
    expect(missing.has("authenticated SELECT public.restaurants")).toBe(true);
    expect(rows.find((row) => row.section === "summary")?.status).toBe("MISSING");

    // The script itself performs no writes: the same report repeats.
    const again = await runVerification(db);
    expect(again.filter((row) => row.status === "MISSING").length).toBe(missing.size);
  });
});
