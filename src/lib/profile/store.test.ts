import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readProfile, writeProfile } from "./store";

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const ROW = {
  id: USER_ID,
  city: "Pune",
  address: null,
  diet: "veg" as const,
  allergens: ["nuts"],
  default_budget_inr: 500,
  updated_at: "2026-12-21T00:00:00.000Z",
};

afterEach(() => {
  vi.restoreAllMocks();
});

function readClient(result: { data: unknown; error: unknown }) {
  const maybeSingle = vi.fn().mockResolvedValue(result);
  const eq = vi.fn().mockReturnValue({ maybeSingle });
  const select = vi.fn().mockReturnValue({ eq });
  const from = vi.fn().mockReturnValue({ select });
  return { client: { from } as unknown as SupabaseClient, from, select, eq, maybeSingle };
}

function writeClient(result: { data: unknown; error: unknown }) {
  const single = vi.fn().mockResolvedValue(result);
  const select = vi.fn().mockReturnValue({ single });
  const upsert = vi.fn().mockReturnValue({ select });
  const from = vi.fn().mockReturnValue({ upsert });
  return { client: { from } as unknown as SupabaseClient, from, upsert, select, single };
}

describe("readProfile", () => {
  it("queries by id and maps the row to the API shape", async () => {
    const fake = readClient({ data: ROW, error: null });
    const result = await readProfile(fake.client, USER_ID);

    expect(fake.from).toHaveBeenCalledWith("profiles");
    expect(fake.select).toHaveBeenCalledWith(
      "id, city, address, diet, allergens, default_budget_inr, updated_at",
    );
    expect(fake.eq).toHaveBeenCalledWith("id", USER_ID);
    expect(result).toEqual({
      ok: true,
      data: {
        id: USER_ID,
        city: "Pune",
        address: null,
        diet: "veg",
        allergens: ["nuts"],
        defaultBudgetInr: 500,
        updatedAt: "2026-12-21T00:00:00.000Z",
      },
    });
  });

  it("returns null when no row is visible", async () => {
    const fake = readClient({ data: null, error: null });
    await expect(readProfile(fake.client, OTHER_ID)).resolves.toEqual({ ok: true, data: null });
  });

  it("maps RLS and database failures", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const forbidden = readClient({ data: null, error: { code: "42501" } });
    await expect(readProfile(forbidden.client, USER_ID)).resolves.toEqual({
      ok: false,
      reason: "forbidden",
    });

    const unavailable = readClient({ data: null, error: { code: "08006" } });
    await expect(readProfile(unavailable.client, USER_ID)).resolves.toEqual({
      ok: false,
      reason: "unavailable",
    });

    const malformed = readClient({ data: { ...ROW, id: "not-a-uuid" }, error: null });
    await expect(readProfile(malformed.client, USER_ID)).resolves.toEqual({
      ok: false,
      reason: "unavailable",
    });
  });
});

describe("writeProfile", () => {
  it("sends the owner id from the argument and maps column names", async () => {
    const fake = writeClient({ data: ROW, error: null });
    const result = await writeProfile(fake.client, USER_ID, {
      city: "Pune",
      diet: "veg",
      allergens: ["nuts"],
      defaultBudgetInr: 500,
    });

    expect(fake.from).toHaveBeenCalledWith("profiles");
    expect(fake.upsert).toHaveBeenCalledWith(
      {
        id: USER_ID,
        city: "Pune",
        diet: "veg",
        allergens: ["nuts"],
        default_budget_inr: 500,
      },
      { onConflict: "id" },
    );
    expect(fake.select).toHaveBeenCalledWith(
      "id, city, address, diet, allergens, default_budget_inr, updated_at",
    );
    expect(result.ok).toBe(true);
  });

  it("sends only fields present in the patch and allows clearing values", async () => {
    const fake = writeClient({ data: { ...ROW, diet: null }, error: null });
    await writeProfile(fake.client, USER_ID, { diet: null });

    expect(fake.upsert).toHaveBeenCalledWith({ id: USER_ID, diet: null }, { onConflict: "id" });
  });

  it("maps constraint and RLS failures", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const invalid = writeClient({ data: null, error: { code: "23514" } });
    await expect(writeProfile(invalid.client, USER_ID, { city: "Pune" })).resolves.toEqual({
      ok: false,
      reason: "invalid",
    });

    const forbidden = writeClient({ data: null, error: { code: "42501" } });
    await expect(writeProfile(forbidden.client, USER_ID, { city: "Pune" })).resolves.toEqual({
      ok: false,
      reason: "forbidden",
    });
  });
});
