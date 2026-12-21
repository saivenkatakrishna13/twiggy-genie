import { errorResponse, type FieldIssue } from "@/lib/http";
import type { CatalogueServiceFailure } from "./service";

// Maps typed catalogue service failures to safe HTTP responses.
export function catalogueFailureResponse(failure: CatalogueServiceFailure): Response {
  switch (failure.reason) {
    case "profile_not_found":
      return errorResponse(
        404,
        "profile_not_found",
        "No profile exists for this account. Complete your profile first.",
      );
    case "profile_incomplete": {
      const missing = failure.missingFields ?? [];
      const details: FieldIssue[] = missing.map((field) => ({
        path: field,
        message: "Add this field to your profile.",
      }));
      return errorResponse(
        400,
        "profile_incomplete",
        `Add the missing profile fields: ${missing.join(", ")}.`,
        details,
      );
    }
    case "restaurant_not_found":
      return errorResponse(404, "restaurant_not_found", "Restaurant was not found.");
    case "city_reference_unavailable":
      return errorResponse(
        400,
        "city_reference_unavailable",
        "No restaurants exist in your city. Provide lat and lng for delivery.",
      );
    default:
      return errorResponse(
        503,
        "catalogue_unavailable",
        "Catalogue service is not available. Try again.",
      );
  }
}
