import { errorResponse, json } from "@/lib/http";

export const CHECK_EMAIL_MESSAGE = "Check your email to confirm your account.";

type AuthErrorLike = {
  code?: string;
  status?: number;
};

function isRateLimited(error: AuthErrorLike): boolean {
  return (
    error.status === 429 ||
    error.code === "over_request_rate_limit" ||
    error.code === "over_email_send_rate_limit"
  );
}

export function signupFailure(error: AuthErrorLike): Response {
  const code = error.code ?? "";
  if (code === "user_already_exists" || code === "email_exists") {
    // Same response as a new signup, so the endpoint does not reveal accounts.
    return json({ status: "verification_required", message: CHECK_EMAIL_MESSAGE }, 202);
  }
  if (isRateLimited(error)) {
    return errorResponse(429, "rate_limited", "Too many requests. Try again later.");
  }
  if (code === "weak_password") {
    return errorResponse(400, "weak_password", "Choose a stronger password.");
  }
  if (code === "signup_disabled" || code === "email_provider_disabled") {
    return errorResponse(403, "signup_disabled", "New signups are not available.");
  }
  if (code === "email_address_invalid") {
    return errorResponse(400, "validation_error", "Enter a valid email address.");
  }
  if ((error.status ?? 0) >= 500) {
    return errorResponse(503, "auth_unavailable", "Account service is not available. Try again.");
  }
  console.warn("[auth] signup failed", { code: error.code ?? "unknown", status: error.status ?? 0 });
  return errorResponse(400, "signup_failed", "Could not create the account.");
}

export function loginFailure(error: AuthErrorLike): Response {
  if (error.code === "email_not_confirmed") {
    return errorResponse(403, "email_not_confirmed", "Confirm your email before signing in.");
  }
  if (isRateLimited(error)) {
    return errorResponse(429, "rate_limited", "Too many requests. Try again later.");
  }
  if ((error.status ?? 0) >= 500) {
    return errorResponse(503, "auth_unavailable", "Account service is not available. Try again.");
  }
  return errorResponse(401, "invalid_credentials", "Email or password is incorrect.");
}
