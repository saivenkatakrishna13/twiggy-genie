import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseBearerToken, requireBearer } from "@/lib/auth/bearer";
import { requireUser, type VerifiedUser } from "@/lib/auth/session";
import { errorResponse } from "@/lib/http";
import { createRouteClient } from "@/lib/supabase/server";

// Chat authentication. A bearer header is verified with requireBearer and
// never falls back to cookies. Browser requests use the verified Supabase
// cookie session, then read that same user's access token server-side for the
// MCP client. The token never reaches the model, UI or event stream.

export type ChatAuthResult =
  | { ok: true; user: VerifiedUser; supabase: SupabaseClient; accessToken: string }
  | { ok: false; response: Response };

export async function authenticateChatRequest(request: Request): Promise<ChatAuthResult> {
  if (request.headers.has("authorization")) {
    const bearer = await requireBearer(request);
    if (!bearer.ok) {
      return bearer;
    }
    const parsed = parseBearerToken(request);
    if (!parsed.ok) {
      return {
        ok: false,
        response: errorResponse(401, "unauthenticated", "Send a valid bearer token.", undefined, {
          "www-authenticate": 'Bearer realm="twiggy-genie"',
        }),
      };
    }
    return {
      ok: true,
      user: bearer.user,
      supabase: bearer.supabase,
      accessToken: parsed.token,
    };
  }

  let supabase;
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
  try {
    const { data, error } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (
      error ||
      typeof token !== "string" ||
      token.length === 0 ||
      data.session?.user?.id !== auth.user.id
    ) {
      return {
        ok: false,
        response: errorResponse(401, "unauthenticated", "Sign in to continue."),
      };
    }
    return { ok: true, user: auth.user, supabase, accessToken: token };
  } catch {
    return {
      ok: false,
      response: errorResponse(401, "unauthenticated", "Sign in to continue."),
    };
  }
}
