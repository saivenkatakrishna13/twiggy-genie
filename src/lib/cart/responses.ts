import { errorResponse, type FieldIssue } from "@/lib/http";
import type { CartFailure } from "./service";

// Maps typed cart failures to safe HTTP responses.
export function cartFailureResponse(failure: CartFailure): Response {
  const details: FieldIssue[] | undefined = (() => {
    if (failure.code === "profile_incomplete") {
      const missing = Array.isArray(failure.details?.missingFields)
        ? failure.details.missingFields
        : [];
      return missing.map((field) => ({
        path: field,
        message: "Add this field to your profile.",
      }));
    }
    if (failure.code === "version_conflict" && typeof failure.details?.currentVersion === "number") {
      return [
        {
          path: "expectedVersion",
          message: `Current cart version is ${failure.details.currentVersion}.`,
        },
      ];
    }
    if (failure.code === "budget_exceeded" && typeof failure.details?.capInr === "number") {
      return [
        {
          path: "explicitBudgetInr",
          message: `Explicit budget cap is ${failure.details.capInr} INR.`,
        },
      ];
    }
    return undefined;
  })();

  switch (failure.code) {
    case "profile_not_found":
      return errorResponse(404, "profile_not_found", failure.message, details);
    case "profile_incomplete":
      return errorResponse(400, "profile_incomplete", failure.message, details);
    case "dish_not_found":
      return errorResponse(404, "dish_not_found", failure.message, details);
    case "restaurant_not_found":
      return errorResponse(404, "restaurant_not_found", failure.message, details);
    case "item_not_found":
      return errorResponse(404, "item_not_found", failure.message, details);
    case "restaurant_conflict":
      return errorResponse(409, "restaurant_conflict", failure.message, details);
    case "version_conflict":
      return errorResponse(409, "version_conflict", failure.message, details);
    case "idempotency_conflict":
      return errorResponse(409, "idempotency_conflict", failure.message, details);
    case "budget_exceeded":
      return errorResponse(409, "budget_exceeded", failure.message, details);
    case "restaurant_closed":
      return errorResponse(409, "restaurant_closed", failure.message, details);
    case "out_of_city":
      return errorResponse(422, "out_of_city", failure.message, details);
    case "unsafe_dish":
      return errorResponse(422, "unsafe_dish", failure.message, details);
    case "quantity_limit_exceeded":
      return errorResponse(400, "quantity_limit_exceeded", failure.message, details);
    case "invalid_request":
      return errorResponse(400, "validation_error", failure.message, details);
    default:
      return errorResponse(503, "cart_unavailable", failure.message, details);
  }
}
