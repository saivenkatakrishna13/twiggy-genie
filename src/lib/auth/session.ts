import type { SupabaseClient } from "@supabase/supabase-js";
import { errorResponse } from "@/lib/http";

export type VerifiedUser = {
  id: string;
  email: string | null;
};

// Verify the cookie session with Supabase Auth on every protected request.
// getUser() refreshes an expired access token and writes the new cookies
// through the route client. It never trusts a role or id from the client.
export async function requireUser(
  supabase: SupabaseClient,
): Promise<{ ok: true; user: VerifiedUser } | { ok: false; response: Response }> {
  try {
    const { data, error } = await supabase.auth.getUser();
    if (!error && data.user) {
      return { ok: true, user: { id: data.user.id, email: data.user.email ?? null } };
    }
    if (error?.status === 429) {
      return {
        ok: false,
        response: errorResponse(429, "rate_limited", "Too many requests. Try again later."),
      };
    }
    if (error && (error.status ?? 0) >= 500) {
      return {
        ok: false,
        response: errorResponse(
          503,
          "auth_unavailable",
          "Could not verify your session. Try again.",
        ),
      };
    }
    return {
      ok: false,
      response: errorResponse(401, "unauthenticated", "Sign in to continue."),
    };
  } catch {
    return {
      ok: false,
      response: errorResponse(
        503,
        "auth_unavailable",
        "Could not verify your session. Try again.",
      ),
    };
  }
}
