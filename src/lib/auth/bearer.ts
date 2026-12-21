import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { errorResponse, safeRetryAfter } from "@/lib/http";
import { getPublicConfig } from "@/lib/supabase/config";
import type { VerifiedUser } from "./session";

const MAX_TOKEN_LENGTH = 4096;
const BEARER_PATTERN = /^Bearer[ \t]+([A-Za-z0-9\-._~+/]+=*)$/i;

export type BearerTokenResult = { ok: true; token: string } | { ok: false };

// Parse only the Authorization header. Query parameters and cookies are never read.
export function parseBearerToken(request: Request): BearerTokenResult {
  const header = request.headers.get("authorization");
  if (!header) {
    return { ok: false };
  }
  const match = BEARER_PATTERN.exec(header);
  if (!match) {
    return { ok: false };
  }
  const token = match[1];
  if (token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
    return { ok: false };
  }
  return { ok: true, token };
}

function unauthorizedResponse(): Response {
  return errorResponse(
    401,
    "unauthenticated",
    "Send a valid bearer token.",
    undefined,
    { "www-authenticate": 'Bearer realm="twiggy-genie"' },
  );
}

function rateLimitedResponse(retryAfter: string | undefined): Response {
  return errorResponse(
    429,
    "rate_limited",
    "Too many requests. Try again later.",
    undefined,
    retryAfter ? { "retry-after": retryAfter } : undefined,
  );
}

function unavailableResponse(): Response {
  return errorResponse(503, "auth_unavailable", "Authentication service is not available. Try again.");
}

type ErrorLike = {
  code?: string;
  status?: number;
};

function isRateLimited(error: ErrorLike | null): boolean {
  return (
    error?.status === 429 ||
    error?.code === "over_request_rate_limit" ||
    error?.code === "over_email_send_rate_limit"
  );
}

export type BearerAuthResult =
  | { ok: true; user: VerifiedUser; supabase: SupabaseClient }
  | { ok: false; response: Response };

// Verify a bearer token for future /mcp handlers. The returned client uses the
// exact bearer token for database queries and only the publishable key. No admin
// client, cookie session or mutable global client is used on this path.
export async function requireBearer(request: Request): Promise<BearerAuthResult> {
  const parsed = parseBearerToken(request);
  if (!parsed.ok) {
    return { ok: false, response: unauthorizedResponse() };
  }

  let publicConfig: { url: string; key: string };
  try {
    publicConfig = getPublicConfig();
  } catch {
    return { ok: false, response: unavailableResponse() };
  }

  let retryAfter: string | undefined;
  const fetchImpl: typeof fetch = async (input, init) => {
    const response = await fetch(input, init);
    if (response.status === 429) {
      const value = safeRetryAfter(response.headers.get("retry-after"));
      if (value) {
        retryAfter = value;
      }
    }
    return response;
  };

  const supabase = createClient(publicConfig.url, publicConfig.key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      headers: { Authorization: `Bearer ${parsed.token}` },
      fetch: fetchImpl,
    },
  });

  try {
    const { data, error } = await supabase.auth.getUser(parsed.token);
    if (error) {
      if (isRateLimited(error)) {
        return { ok: false, response: rateLimitedResponse(retryAfter) };
      }
      const status = error.status ?? 0;
      if (status === 0 || status >= 500) {
        return { ok: false, response: unavailableResponse() };
      }
      return { ok: false, response: unauthorizedResponse() };
    }
    if (!data.user || typeof data.user.id !== "string" || data.user.id.length === 0) {
      return { ok: false, response: unauthorizedResponse() };
    }
    // Return identity only from the verified Supabase user, never from token claims or input.
    return {
      ok: true,
      user: { id: data.user.id, email: data.user.email ?? null },
      supabase,
    };
  } catch {
    return { ok: false, response: unavailableResponse() };
  }
}
