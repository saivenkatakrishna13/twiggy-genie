import { authenticateApiRequest } from "@/lib/auth/request";
import { orderFailureResponse } from "@/lib/orders/responses";
import { cancelOrder } from "@/lib/orders/service";
import { json, rejectCrossSite } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ orderId: string }> },
) {
  const crossSite = rejectCrossSite(request);
  if (crossSite) {
    return crossSite;
  }

  const auth = await authenticateApiRequest(request);
  if (!auth.ok) {
    return auth.response;
  }

  const { orderId } = await context.params;
  const result = await cancelOrder(auth.supabase, auth.user.id, orderId);
  if (!result.ok) {
    return orderFailureResponse(result);
  }
  return json(result.data);
}
