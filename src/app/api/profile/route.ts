import { requireUser } from "@/lib/auth/session";
import { errorResponse, json, parseJsonBody, rejectCrossSite } from "@/lib/http";
import { profilePatchSchema } from "@/lib/profile/schema";
import { readProfile, writeProfile, type StoreFailureReason } from "@/lib/profile/store";
import { createRouteClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

async function createClient() {
  try {
    return await createRouteClient();
  } catch {
    return null;
  }
}

function readFailure(reason: StoreFailureReason): Response {
  if (reason === "forbidden") {
    return errorResponse(403, "forbidden", "You cannot access this profile.");
  }
  return errorResponse(500, "profile_read_failed", "Could not load the profile.");
}

function writeFailure(reason: StoreFailureReason): Response {
  if (reason === "forbidden") {
    return errorResponse(403, "forbidden", "You cannot change this profile.");
  }
  if (reason === "invalid") {
    return errorResponse(400, "invalid_profile", "Profile values are not valid.");
  }
  return errorResponse(500, "profile_write_failed", "Could not save the profile.");
}

export async function GET() {
  const supabase = await createClient();
  if (!supabase) {
    return errorResponse(503, "auth_unavailable", "Authentication service is not available. Try again.");
  }

  const auth = await requireUser(supabase);
  if (!auth.ok) {
    return auth.response;
  }

  const result = await readProfile(supabase, auth.user.id);
  if (!result.ok) {
    return readFailure(result.reason);
  }
  if (!result.data) {
    return errorResponse(404, "profile_not_found", "Profile does not exist.");
  }
  return json({ profile: result.data });
}

export async function PUT(request: Request) {
  const crossSite = rejectCrossSite(request);
  if (crossSite) {
    return crossSite;
  }

  const supabase = await createClient();
  if (!supabase) {
    return errorResponse(503, "auth_unavailable", "Authentication service is not available. Try again.");
  }

  const auth = await requireUser(supabase);
  if (!auth.ok) {
    return auth.response;
  }

  const parsed = await parseJsonBody(request, profilePatchSchema);
  if (!parsed.ok) {
    return parsed.response;
  }

  // The owner id comes only from the verified session.
  const result = await writeProfile(supabase, auth.user.id, parsed.data);
  if (!result.ok) {
    return writeFailure(result.reason);
  }
  return json({ profile: result.data });
}
