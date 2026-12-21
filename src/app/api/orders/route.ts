import { authenticateApiRequest } from "@/lib/auth/request";
import { orderFailureResponse } from "@/lib/orders/responses";
import { placeOrderInputSchema } from "@/lib/orders/schema";
import { listOrders, placeOrder } from "@/lib/orders/service";
import { json, parseJsonBody, rejectCrossSite } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await authenticateApiRequest(request);
  if (!auth.ok) {
    return auth.response;
  }

  const result = await listOrders(auth.supabase, auth.user.id);
  if (!result.ok) {
    return orderFailureResponse(result);
  }
  return json({ orders: result.data });
}

export async function POST(request: Request) {
  const crossSite = rejectCrossSite(request);
  if (crossSite) {
    return crossSite;
  }

  const auth = await authenticateApiRequest(request);
  if (!auth.ok) {
    return auth.response;
  }

  const parsed = await parseJsonBody(request, placeOrderInputSchema);
  if (!parsed.ok) {
    return parsed.response;
  }

  const result = await placeOrder(auth.supabase, auth.user.id, parsed.data);
  if (!result.ok) {
    return orderFailureResponse(result);
  }
  return json(result.data, result.data.status === "placed" ? 201 : 200);
}
