import { signupSchema } from "@/lib/auth/schema";
import { CHECK_EMAIL_MESSAGE, signupFailure } from "@/lib/auth/responses";
import { errorResponse, json, parseJsonBody, rejectCrossSite } from "@/lib/http";
import { createRouteClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const crossSite = rejectCrossSite(request);
  if (crossSite) {
    return crossSite;
  }

  const parsed = await parseJsonBody(request, signupSchema);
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
    const { data, error } = await supabase.auth.signUp({
      email: parsed.data.email,
      password: parsed.data.password,
    });
    if (error) {
      return signupFailure(error);
    }
    if (data.session) {
      return json(
        {
          status: "signed_in",
          user: data.user
            ? { id: data.user.id, email: data.user.email ?? null }
            : null,
        },
        201,
      );
    }
    // Email confirmation is pending. No session cookie is set until verified.
    return json({ status: "verification_required", message: CHECK_EMAIL_MESSAGE }, 202);
  } catch {
    return errorResponse(503, "auth_unavailable", "Account service is not available. Try again.");
  }
}
