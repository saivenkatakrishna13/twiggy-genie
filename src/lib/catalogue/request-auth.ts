import "server-only";
import {
  authenticateApiRequest,
  type ApiAuthResult,
} from "@/lib/auth/request";

export type CatalogueAuthResult = ApiAuthResult;

export async function authenticateCatalogueRequest(
  request: Request,
): Promise<CatalogueAuthResult> {
  return authenticateApiRequest(request);
}
