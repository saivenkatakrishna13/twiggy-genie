import { authenticateApiRequest } from "@/lib/auth/request";
import { cartFailureResponse } from "@/lib/cart/responses";
import { viewCart } from "@/lib/cart/service";
import { json } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await authenticateApiRequest(request);
  if (!auth.ok) {
    return auth.response;
  }

  const result = await viewCart(auth.supabase, auth.user.id);
  if (!result.ok) {
    return cartFailureResponse(result);
  }
  return json({ cart: result.data });
}
