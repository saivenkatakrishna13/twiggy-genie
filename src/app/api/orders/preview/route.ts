import { authenticateApiRequest } from "@/lib/auth/request";
import { orderFailureResponse } from "@/lib/orders/responses";
import { previewOrder } from "@/lib/orders/service";
import { json, rejectCrossSite } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const crossSite = rejectCrossSite(request);
  if (crossSite) {
    return crossSite;
  }

  const auth = await authenticateApiRequest(request);
  if (!auth.ok) {
    return auth.response;
  }

  const result = await previewOrder(auth.supabase, auth.user.id);
  if (!result.ok) {
    return orderFailureResponse(result);
  }
  return json(result.data);
}
