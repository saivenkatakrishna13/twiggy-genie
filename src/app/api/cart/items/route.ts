import { authenticateApiRequest } from "@/lib/auth/request";
import { cartFailureResponse } from "@/lib/cart/responses";
import { addCartItemInputSchema } from "@/lib/cart/schema";
import { addToCart } from "@/lib/cart/service";
import { json, parseJsonBody, rejectCrossSite } from "@/lib/http";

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

  const parsed = await parseJsonBody(request, addCartItemInputSchema);
  if (!parsed.ok) {
    return parsed.response;
  }

  const result = await addToCart(auth.supabase, auth.user.id, parsed.data);
  if (!result.ok) {
    return cartFailureResponse(result);
  }
  return json({ cart: result.data.cart, replayed: result.data.replayed });
}
