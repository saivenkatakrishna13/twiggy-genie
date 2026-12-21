import { errorResponse, noContent, rejectCrossSite } from "@/lib/http";
import { createRouteClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const crossSite = rejectCrossSite(request);
  if (crossSite) {
    return crossSite;
  }

  let supabase;
  try {
    supabase = await createRouteClient();
  } catch {
    return errorResponse(500, "server_error", "Authentication service is not available.");
  }

  try {
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error?.status === 429) {
      return errorResponse(429, "rate_limited", "Too many requests. Try again later.");
    }
    if (error && error.name !== "AuthSessionMissingError") {
      return errorResponse(503, "auth_unavailable", "Could not confirm sign-out. Try again.");
    }
    // A missing or expired session is already signed out.
    return noContent();
  } catch {
    return errorResponse(503, "auth_unavailable", "Account service is not available. Try again.");
  }
}
