import { parseMenuQuery } from "@/lib/catalogue/api-schema";
import { authenticateCatalogueRequest } from "@/lib/catalogue/request-auth";
import { catalogueFailureResponse } from "@/lib/catalogue/responses";
import { getRestaurantMenu } from "@/lib/catalogue/service";
import { errorResponse, json } from "@/lib/http";

export const dynamic = "force-dynamic";

const RESTAURANT_ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

export async function GET(
  request: Request,
  context: { params: Promise<{ restaurantId: string }> },
) {
  const { restaurantId } = await context.params;

  const auth = await authenticateCatalogueRequest(request);
  if (!auth.ok) {
    return auth.response;
  }

  if (!RESTAURANT_ID_PATTERN.test(restaurantId)) {
    return errorResponse(404, "restaurant_not_found", "Restaurant was not found.");
  }

  const parsed = parseMenuQuery(new URL(request.url).searchParams);
  if (!parsed.ok) {
    return errorResponse(400, "validation_error", "Check the query parameters.", parsed.issues);
  }

  const result = await getRestaurantMenu(auth.supabase, auth.user.id, restaurantId, parsed.data);
  if (!result.ok) {
    return catalogueFailureResponse(result);
  }
  return json(result.data);
}
