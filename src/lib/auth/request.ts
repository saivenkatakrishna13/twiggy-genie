import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireBearer, type BearerAuthResult } from "@/lib/auth/bearer";
import { requireUser, type VerifiedUser } from "@/lib/auth/session";
import { errorResponse } from "@/lib/http";
import { createRouteClient } from "@/lib/supabase/server";

export type ApiAuthResult =
  | { ok: true; user: VerifiedUser; supabase: SupabaseClient }
  | { ok: false; response: Response };

// When an Authorization header is present, only the bearer path is used.
// A malformed bearer never falls back to a cookie session.
export async function authenticateApiRequest(
  request: Request,
): Promise<ApiAuthResult> {
  if (request.headers.has("authorization")) {
    const bearer: BearerAuthResult = await requireBearer(request);
    return bearer;
  }

  let supabase: Awaited<ReturnType<typeof createRouteClient>>;
  try {
    supabase = await createRouteClient();
  } catch {
    return {
      ok: false,
      response: errorResponse(
        503,
        "auth_unavailable",
        "Authentication service is not available. Try again.",
      ),
    };
  }
  const auth = await requireUser(supabase);
  if (!auth.ok) {
    return auth;
  }
  return { ok: true, user: auth.user, supabase };
}
