import { authenticateApiRequest } from "@/lib/auth/request";
import { orderFailureResponse } from "@/lib/orders/responses";
import { trackOrder } from "@/lib/orders/service";
import { json } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ orderId: string }> },
) {
  const auth = await authenticateApiRequest(request);
  if (!auth.ok) {
    return auth.response;
  }

  const { orderId } = await context.params;
  const result = await trackOrder(auth.supabase, auth.user.id, orderId);
  if (!result.ok) {
    return orderFailureResponse(result);
  }
  return json({ order: result.data });
}
