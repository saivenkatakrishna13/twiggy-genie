import { provisionEvalUser, type ProvisionResult } from "@/lib/eval/provision";
import { evalTokenRequestSchema } from "@/lib/eval/schema";
import { errorResponse, json, parseJsonBody, retryAfterHeaders } from "@/lib/http";

export const dynamic = "force-dynamic";

function failureResponse(result: Extract<ProvisionResult, { ok: false }>): Response {
  if (result.reason === "rate_limited") {
    return errorResponse(
      429,
      "rate_limited",
      "Too many requests. Try again later.",
      undefined,
      retryAfterHeaders(result.retryAfter),
    );
  }
  if (result.reason === "config") {
    return errorResponse(503, "eval_not_configured", "Evaluation access is not available.");
  }
  return errorResponse(503, "eval_unavailable", "Evaluation access is not available. Try again.");
}

// Public provisioning endpoint for judges. It never reads cookies or an existing
// session and creates a fresh isolated user for every valid request.
export async function POST(request: Request) {
  const parsed = await parseJsonBody(request, evalTokenRequestSchema);
  if (!parsed.ok) {
    return parsed.response;
  }

  const result = await provisionEvalUser(parsed.data);
  if (!result.ok) {
    return failureResponse(result);
  }

  // Exact success contract: one field only. No cookie, refresh token or user data.
  return json({ token: result.token }, 200);
}
