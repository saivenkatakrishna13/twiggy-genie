import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { safeRetryAfter } from "@/lib/http";
import { writeProfile } from "@/lib/profile/store";
import { normalizeAllergenList } from "@/lib/profile/schema";
import { getProvisioningConfig } from "./config";
import { toEvalProfilePatch, type EvalTokenInput } from "./schema";

const EVAL_EMAIL_DOMAIN = "eval.example.test";

export type ProvisionFailureReason = "config" | "rate_limited" | "unavailable";

export type ProvisionResult =
  | { ok: true; token: string }
  | { ok: false; reason: ProvisionFailureReason; retryAfter?: string };

type ErrorLike = {
  code?: string;
  status?: number;
  name?: string;
};

function readErrorCode(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const value = (error as ErrorLike).code;
    if (typeof value === "string" && value.length > 0) {
      return value;
    }
  }
  return "unknown";
}

function readErrorStatus(error: unknown): number {
  if (typeof error === "object" && error !== null) {
    const value = (error as ErrorLike).status;
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
  }
  return 0;
}

function logFailure(stage: string, error?: unknown): void {
  // Log only the stage and safe codes. Never log email, password, token, body or provider text.
  console.error("[eval] provisioning failed", {
    stage,
    code: readErrorCode(error),
    status: readErrorStatus(error),
  });
}

function isRateLimited(error: unknown): boolean {
  const status = readErrorStatus(error);
  const code = readErrorCode(error);
  return (
    status === 429 ||
    code === "over_request_rate_limit" ||
    code === "over_email_send_rate_limit"
  );
}

function failureFrom(error: unknown, retryAfter: string | undefined): ProvisionResult {
  if (isRateLimited(error)) {
    return { ok: false, reason: "rate_limited", retryAfter };
  }
  return { ok: false, reason: "unavailable" };
}

// Capture a safe Retry-After from an actual 429 response. The SDK error object
// does not expose response headers, so the request-scoped fetch keeps it.
function createRetryAfterFetch() {
  let retryAfter: string | undefined;
  let lastStatus: number | undefined;
  const fetchImpl: typeof fetch = async (input, init) => {
    const response = await fetch(input, init);
    lastStatus = response.status;
    if (response.status === 429) {
      const value = safeRetryAfter(response.headers.get("retry-after"));
      if (value) {
        retryAfter = value;
      }
    }
    return response;
  };
  return {
    fetch: fetchImpl,
    value: () => retryAfter,
    status: () => lastStatus,
  };
}

async function cleanupCreatedUser(
  admin: SupabaseClient,
  createdId: string,
  stage: string,
): Promise<void> {
  // The cleanup id comes only from the successful createUser result for this request.
  try {
    const { error } = await admin.auth.admin.deleteUser(createdId);
    if (error) {
      console.error("[eval] provisioning cleanup failed", {
        stage,
        code: readErrorCode(error),
        status: readErrorStatus(error),
      });
    }
  } catch (error) {
    console.error("[eval] provisioning cleanup failed", {
      stage,
      code: readErrorCode(error),
      status: readErrorStatus(error),
    });
  }
}

function readCreatedUserId(data: unknown): string | null {
  if (typeof data !== "object" || data === null) {
    return null;
  }
  const user = (data as { user?: unknown }).user;
  if (typeof user !== "object" || user === null) {
    return null;
  }
  const id = (user as { id?: unknown }).id;
  return typeof id === "string" && id.length > 0 ? id : null;
}

function sameList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

export async function provisionEvalUser(input: EvalTokenInput): Promise<ProvisionResult> {
  const config = getProvisioningConfig();
  if (!config) {
    console.error("[eval] provisioning not configured");
    return { ok: false, reason: "config" };
  }

  const retryAfter = createRetryAfterFetch();
  const admin = createClient(config.url, config.secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: retryAfter.fetch },
  });
  const signInClient = createClient(config.url, config.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: retryAfter.fetch },
  });

  // Fresh random identity for every request. Identical or concurrent requests never share a user.
  const email = `eval-${randomUUID()}@${EVAL_EMAIL_DOMAIN}`;
  const password = randomBytes(48).toString("base64url");

  let createdId: string | null = null;
  try {
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: { twiggy_eval: true, twiggy_role: "evaluation" },
    });
    if (error) {
      logFailure("create_user", error);
      return failureFrom(error, retryAfter.value());
    }
    createdId = readCreatedUserId(data);
    if (!createdId) {
      // Ambiguous result: do not guess an id to delete and do not retry.
      logFailure("create_user", { code: "missing_user_id" });
      return { ok: false, reason: "unavailable" };
    }
  } catch (error) {
    // Network or SDK failure during creation is ambiguous. Never delete or retry here.
    logFailure("create_user", error);
    return failureFrom(error, retryAfter.value());
  }

  const failAfterCreate = async (
    stage: string,
    error: unknown,
    result?: ProvisionResult,
  ): Promise<ProvisionResult> => {
    // Keep the first failure's Retry-After value even if cleanup later fails.
    const retryAfterValue = retryAfter.value();
    await cleanupCreatedUser(admin, createdId, stage);
    logFailure(stage, error);
    return result ?? failureFrom(error, retryAfterValue);
  };

  let accessToken: string;
  try {
    // Sign in with an independent publishable-key client, never the admin client.
    const { data, error } = await signInClient.auth.signInWithPassword({ email, password });
    if (error) {
      return failAfterCreate("sign_in", error);
    }
    if (!data.session?.access_token || !data.user || data.user.id !== createdId) {
      return failAfterCreate("sign_in", { code: "identity_mismatch" }, {
        ok: false,
        reason: "unavailable",
      });
    }
    if (data.session.user && data.session.user.id !== createdId) {
      return failAfterCreate("sign_in", { code: "identity_mismatch" }, {
        ok: false,
        reason: "unavailable",
      });
    }
    accessToken = data.session.access_token;
  } catch (error) {
    return failAfterCreate("sign_in", error);
  }

  const userClient = createClient(config.url, config.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      headers: { Authorization: `Bearer ${accessToken}` },
      fetch: retryAfter.fetch,
    },
  });

  try {
    // RLS is active on this client: the profile row must belong to the new user id.
    const patch = toEvalProfilePatch(input);
    const saved = await writeProfile(userClient, createdId, patch);
    if (!saved.ok) {
      if (retryAfter.status() === 429) {
        return failAfterCreate("profile_write", { status: 429 });
      }
      return failAfterCreate("profile_write", { code: saved.reason }, {
        ok: false,
        reason: "unavailable",
      });
    }

    const profile = saved.data;
    const verified =
      profile.id === createdId &&
      profile.city === input.city &&
      profile.address === null &&
      profile.diet === input.diet &&
      sameList(normalizeAllergenList(profile.allergens), input.allergens) &&
      profile.defaultBudgetInr === input.budget;

    if (!verified) {
      return failAfterCreate("profile_verify", { code: "profile_mismatch" }, {
        ok: false,
        reason: "unavailable",
      });
    }
  } catch (error) {
    return failAfterCreate("profile_write", error);
  }

  return { ok: true, token: accessToken };
}
