import { parseSearchQuery } from "@/lib/catalogue/api-schema";
import { authenticateCatalogueRequest } from "@/lib/catalogue/request-auth";
import { catalogueFailureResponse } from "@/lib/catalogue/responses";
import { searchRestaurants } from "@/lib/catalogue/service";
import { errorResponse, json } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await authenticateCatalogueRequest(request);
  if (!auth.ok) {
    return auth.response;
  }

  const parsed = parseSearchQuery(new URL(request.url).searchParams);
  if (!parsed.ok) {
    return errorResponse(400, "validation_error", "Check the query parameters.", parsed.issues);
  }

  const result = await searchRestaurants(auth.supabase, auth.user.id, parsed.data);
  if (!result.ok) {
    return catalogueFailureResponse(result);
  }
  return json(result.data);
}
