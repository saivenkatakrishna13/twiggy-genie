import { errorResponse, type FieldIssue } from "@/lib/http";
import type { OrderFailure } from "./service";

// Maps typed order failures to safe HTTP responses. Foreign and nonexistent
// orders share the same 404 order_not_found response.
export function orderFailureResponse(failure: OrderFailure): Response {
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
    if (failure.code === "budget_exceeded" && typeof failure.details?.capInr === "number") {
      return [
        {
          path: "explicitBudgetInr",
          message: `Explicit budget cap is ${failure.details.capInr} INR.`,
        },
      ];
    }
    if (failure.code === "cart_unsafe" && Array.isArray(failure.details?.unsafeDishIds)) {
      return failure.details.unsafeDishIds.map((dishId) => ({
        path: "items",
        message: `Remove unsafe dish ${dishId}.`,
      }));
    }
    return undefined;
  })();

  switch (failure.code) {
    case "profile_not_found":
      return errorResponse(404, "profile_not_found", failure.message, details);
    case "profile_incomplete":
      return errorResponse(400, "profile_incomplete", failure.message, details);
    case "cart_empty":
    case "cart_unsafe":
      return errorResponse(400, failure.code, failure.message, details);
    case "restaurant_not_found":
      return errorResponse(404, "restaurant_not_found", failure.message, details);
    case "dish_not_found":
      return errorResponse(404, "dish_not_found", failure.message, details);
    case "order_not_found":
      return errorResponse(404, "order_not_found", failure.message, details);
    case "confirmation_invalid":
      return errorResponse(404, "confirmation_invalid", failure.message, details);
    case "out_of_city":
      return errorResponse(422, "out_of_city", failure.message, details);
    case "unsafe_dish":
      return errorResponse(422, "unsafe_dish", failure.message, details);
    case "restaurant_closed":
    case "budget_exceeded":
    case "confirmation_used":
    case "confirmation_expired":
    case "confirmation_stale":
    case "cart_changed":
    case "profile_changed":
    case "price_changed":
    case "cancel_not_allowed":
      return errorResponse(409, failure.code, failure.message, details);
    case "invalid_request":
      return errorResponse(400, "validation_error", failure.message, details);
    case "city_reference_unavailable":
    default:
      return errorResponse(503, "orders_unavailable", failure.message, details);
  }
}
