import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

// Emulate only Supabase's Auth schema and JWT subject. PostgreSQL itself
// executes the migration, permissions, triggers, checks and RLS policies.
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

it("enforces profile ownership and rolls back the SQL fixtures", async () => {
  const db = new PGlite();
  try {
    const migration = await readFile("supabase/migrations/20261221000000_create_profiles.sql", "utf8");
    const tests = await readFile("supabase/tests/profiles_rls.sql", "utf8");
    await db.exec(authFixture);
    await db.exec(migration);
    // Only psql understands these two client-side commands.
    await db.exec(tests.replace(/^\\(?:set|echo) .+$/gm, ""));
    expect((await db.query("select id from auth.users")).rows).toEqual([]);
  } finally {
    await db.close();
  }
}, 20000);
