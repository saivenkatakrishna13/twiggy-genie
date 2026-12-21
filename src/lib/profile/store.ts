import type { SupabaseClient } from "@supabase/supabase-js";
import { profileRowSchema, toProfile, type Profile, type ProfilePatch } from "./schema";

const PROFILE_COLUMNS = "id, city, address, diet, allergens, default_budget_inr, updated_at";

export type StoreFailureReason = "forbidden" | "invalid" | "unavailable";

export type StoreResult<T> =
  | { ok: true; data: T }
  | { ok: false; reason: StoreFailureReason };

function classifyError(code: string | undefined): StoreFailureReason {
  if (code === "42501") {
    return "forbidden";
  }
  if (code === "23514" || code === "23502" || code === "23503" || code === "22P02") {
    return "invalid";
  }
  return "unavailable";
}

function logDatabaseError(operation: string, code: string | undefined): void {
  console.error(`Profile ${operation} failed`, { code: code ?? "unknown" });
}

// RLS also filters by auth.uid(), so passing a foreign user id returns null.
export async function readProfile(
  supabase: SupabaseClient,
  userId: string,
): Promise<StoreResult<Profile | null>> {
  const { data, error } = await supabase
    .from("profiles")
    .select(PROFILE_COLUMNS)
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    logDatabaseError("read", error.code);
    return { ok: false, reason: classifyError(error.code) };
  }
  if (!data) {
    return { ok: true, data: null };
  }

  const parsed = profileRowSchema.safeParse(data);
  if (!parsed.success) {
    console.error("Profile row has an unexpected shape");
    return { ok: false, reason: "unavailable" };
  }
  return { ok: true, data: toProfile(parsed.data) };
}

// The owner id always comes from the verified session, never from the body.
export async function writeProfile(
  supabase: SupabaseClient,
  userId: string,
  patch: ProfilePatch,
): Promise<StoreResult<Profile>> {
  const row: Record<string, unknown> = { id: userId };
  if (patch.city !== undefined) {
    row.city = patch.city;
  }
  if (patch.address !== undefined) {
    row.address = patch.address;
  }
  if (patch.diet !== undefined) {
    row.diet = patch.diet;
  }
  if (patch.allergens !== undefined) {
    row.allergens = patch.allergens;
  }
  if (patch.defaultBudgetInr !== undefined) {
    row.default_budget_inr = patch.defaultBudgetInr;
  }

  const { data, error } = await supabase
    .from("profiles")
    .upsert(row, { onConflict: "id" })
    .select(PROFILE_COLUMNS)
    .single();

  if (error) {
    logDatabaseError("write", error.code);
    return { ok: false, reason: classifyError(error.code) };
  }

  const parsed = profileRowSchema.safeParse(data);
  if (!parsed.success) {
    console.error("Profile row has an unexpected shape");
    return { ok: false, reason: "unavailable" };
  }
  return { ok: true, data: toProfile(parsed.data) };
}
