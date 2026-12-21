import { loginSchema } from "@/lib/auth/schema";
import { loginFailure } from "@/lib/auth/responses";
import { errorResponse, json, parseJsonBody, rejectCrossSite } from "@/lib/http";
import { createRouteClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const crossSite = rejectCrossSite(request);
  if (crossSite) {
    return crossSite;
  }

  const parsed = await parseJsonBody(request, loginSchema);
  if (!parsed.ok) {
    return parsed.response;
  }

  let supabase;
  try {
    supabase = await createRouteClient();
  } catch {
    return errorResponse(500, "server_error", "Authentication service is not available.");
  }

  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: parsed.data.email,
      password: parsed.data.password,
    });
    if (error) {
      return loginFailure(error);
    }
    return json({
      status: "signed_in",
      user: data.user ? { id: data.user.id, email: data.user.email ?? null } : null,
    });
  } catch {
    return errorResponse(503, "auth_unavailable", "Account service is not available. Try again.");
  }
}
