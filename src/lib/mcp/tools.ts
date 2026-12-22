import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { SearchQuery, MenuQuery } from "@/lib/catalogue/api-schema";
import {
  searchRestaurants,
  getRestaurantMenu,
  type CatalogueServiceFailure,
} from "@/lib/catalogue/service";
import {
  addToCart,
  mutateCart,
  viewCart,
  type CartFailure,
} from "@/lib/cart/service";
import {
  previewOrder,
  placeOrder,
  trackOrder,
  cancelOrder,
  type OrderFailure,
} from "@/lib/orders/service";
import {
  addToCartOutputSchema,
  addToCartToolInputSchema,
  cancelOrderOutputSchema,
  emptyInputSchema,
  getMenuInputSchema,
  getMenuOutputSchema,
  mapCancelOrderResponse,
  mapCartMutationResponse,
  mapCartView,
  mapMenuResponse,
  mapOrder,
  mapPlaceOrderResponse,
  mapPreviewResponse,
  mapSearchResponse,
  orderIdInputSchema,
  orderOutputSchema,
  placeOrderOutputSchema,
  placeOrderToolInputSchema,
  previewOrderOutputSchema,
  searchRestaurantsInputSchema,
  searchRestaurantsOutputSchema,
  viewCartOutputSchema,
  type AddToCartToolInput,
  type GetMenuInput,
  type OrderIdInput,
  type PlaceOrderToolInput,
  type SearchRestaurantsInput,
} from "./schema";

// MCP tool handlers. Every tool delegates to the same server-side commerce
// services used by the HTTP routes. The owner id comes only from the verified
// bearer request; tool arguments can never supply user ids, prices or state.

export type McpContext = {
  supabase: SupabaseClient;
  userId: string;
};

type ToolErrorDetails = Record<string, string | number | string[]>;

function successResult(structured: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(structured) }],
    structuredContent: structured,
  };
}

function errorResult(
  code: string,
  message: string,
  details?: ToolErrorDetails,
): CallToolResult {
  const error = { code, message, ...(details ? { details } : {}) };
  // Error results omit structuredContent. The MCP SDK client validates any
  // structuredContent against the tool's success outputSchema even when
  // isError is true, which turns business errors into protocol errors.
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify({ error }) }],
  };
}

function toSnakeDetails(details: Record<string, string | number | string[]>): ToolErrorDetails {
  const mapped: ToolErrorDetails = {};
  const renames: Record<string, string> = {
    missingFields: "missing_fields",
    currentVersion: "current_version",
    capInr: "cap_inr",
    totalInr: "total_inr",
    unsafeDishIds: "unsafe_dish_ids",
    currentRestaurantId: "current_restaurant_id",
    requestedRestaurantId: "requested_restaurant_id",
  };
  for (const [key, value] of Object.entries(details)) {
    mapped[renames[key] ?? key] = value;
  }
  return mapped;
}

function catalogueFailureResponse(failure: CatalogueServiceFailure): CallToolResult {
  switch (failure.reason) {
    case "profile_not_found":
      return errorResult(
        "profile_not_found",
        "No profile exists for this account. Complete your profile first.",
      );
    case "profile_incomplete": {
      const missing = failure.missingFields ?? [];
      return errorResult(
        "profile_incomplete",
        `Add the missing profile fields: ${missing.join(", ")}.`,
        { missing_fields: missing },
      );
    }
    case "restaurant_not_found":
      return errorResult("restaurant_not_found", "Restaurant was not found.");
    case "city_reference_unavailable":
      return errorResult(
        "city_reference_unavailable",
        "No restaurants exist in your city. Provide lat and lng for delivery.",
      );
    default:
      return errorResult("catalogue_unavailable", "Catalogue service is not available. Try again.");
  }
}

function cartFailureResponse(failure: CartFailure): CallToolResult {
  return errorResult(
    failure.code,
    failure.message,
    failure.details ? toSnakeDetails(failure.details) : undefined,
  );
}

function orderFailureResponse(failure: OrderFailure): CallToolResult {
  return errorResult(
    failure.code,
    failure.message,
    failure.details ? toSnakeDetails(failure.details) : undefined,
  );
}

function toSearchQuery(input: SearchRestaurantsInput): SearchQuery {
  return {
    q: input.q,
    cuisine: input.cuisine,
    diet: input.diet,
    vegetarianOnly: input.vegetarian_only,
    excludeAllergens: input.exclude_allergens,
    minPriceInr: input.min_price_inr,
    maxPriceInr: input.max_price_inr,
    minRating: input.min_rating,
    minSpiceLevel: input.min_spice_level,
    maxEtaMinutes: input.max_eta_minutes,
    lat: input.lat,
    lng: input.lng,
    page: input.page ?? 1,
    pageSize: input.page_size ?? 10,
  };
}

function toMenuQuery(input: GetMenuInput): MenuQuery {
  return {
    q: input.q,
    diet: input.diet,
    vegetarianOnly: input.vegetarian_only,
    excludeAllergens: input.exclude_allergens,
    minPriceInr: input.min_price_inr,
    maxPriceInr: input.max_price_inr,
    minSpiceLevel: input.min_spice_level,
    maxEtaMinutes: input.max_eta_minutes,
    lat: input.lat,
    lng: input.lng,
    page: input.page ?? 1,
    pageSize: input.page_size ?? 25,
  };
}

function toToolRestrictions(input: AddToCartToolInput) {
  if (!input.restrictions) {
    return undefined;
  }
  return {
    diet: input.restrictions.diet,
    excludeAllergens: input.restrictions.exclude_allergens,
    vegetarianOnly: input.restrictions.vegetarian_only,
  };
}

export function createMcpServer(context: McpContext): McpServer {
  const server = new McpServer({ name: "twiggy-genie", version: "0.1.0" });

  server.registerTool(
    "search_restaurants",
    {
      title: "Search restaurants",
      description:
        "Search open restaurants by the signed-in profile city, diet, allergies, cuisine, price and ETA. Returns stable restaurant and dish ids.",
      inputSchema: searchRestaurantsInputSchema,
      outputSchema: searchRestaurantsOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async (args) => {
      const result = await searchRestaurants(context.supabase, context.userId, toSearchQuery(args));
      if (!result.ok) {
        return catalogueFailureResponse(result);
      }
      return successResult(mapSearchResponse(result.data) as unknown as Record<string, unknown>);
    },
  );

  server.registerTool(
    "get_menu",
    {
      title: "Get restaurant menu",
      description:
        "Get safe, structured dishes, prices, availability and pagination for one restaurant id such as R001.",
      inputSchema: getMenuInputSchema,
      outputSchema: getMenuOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async (args) => {
      const result = await getRestaurantMenu(
        context.supabase,
        context.userId,
        args.restaurant_id,
        toMenuQuery(args),
      );
      if (!result.ok) {
        return catalogueFailureResponse(result);
      }
      return successResult(mapMenuResponse(result.data) as unknown as Record<string, unknown>);
    },
  );

  server.registerTool(
    "add_to_cart",
    {
      title: "Add or edit cart item",
      description:
        "Add a dish to the cart, or edit it with mode swap, set_quantity or remove. Prices and safety checks come from the server.",
      inputSchema: addToCartToolInputSchema,
      outputSchema: addToCartOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args) => {
      const mode = args.mode ?? "add";
      const restrictions = toToolRestrictions(args);
      const common = {
        expectedVersion: args.expected_version,
        idempotencyKey: args.idempotency_key,
      };
      let result;
      if (mode === "add") {
        result = await addToCart(context.supabase, context.userId, {
          dishId: args.dish_id,
          quantity: args.quantity ?? 1,
          ...common,
          restrictions,
          explicitBudgetInr: args.explicit_budget_inr,
        });
      } else if (mode === "set_quantity") {
        result = await mutateCart(context.supabase, context.userId, {
          action: "set_quantity",
          dishId: args.dish_id,
          quantity: args.quantity!,
          ...common,
          restrictions,
          explicitBudgetInr: args.explicit_budget_inr,
        });
      } else if (mode === "remove") {
        result = await mutateCart(context.supabase, context.userId, {
          action: "remove",
          dishId: args.dish_id,
          ...common,
        });
      } else {
        result = await mutateCart(context.supabase, context.userId, {
          action: "swap",
          dishId: args.dish_id,
          quantity: args.quantity ?? 1,
          ...common,
          restrictions,
          explicitBudgetInr: args.explicit_budget_inr,
        });
      }
      if (!result.ok) {
        return cartFailureResponse(result);
      }
      return successResult(
        mapCartMutationResponse(result.data) as unknown as Record<string, unknown>,
      );
    },
  );

  server.registerTool(
    "view_cart",
    {
      title: "View cart",
      description: "Return the signed-in user's current cart items, quantities, totals and warnings.",
      inputSchema: emptyInputSchema,
      outputSchema: viewCartOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async () => {
      const result = await viewCart(context.supabase, context.userId);
      if (!result.ok) {
        return cartFailureResponse(result);
      }
      return successResult({
        cart: mapCartView(result.data),
      } as unknown as Record<string, unknown>);
    },
  );

  server.registerTool(
    "preview_order",
    {
      title: "Preview order",
      description:
        "Return an itemized checkout preview, total, expiry and confirmation_id. A preview does not place an order.",
      inputSchema: emptyInputSchema,
      outputSchema: previewOrderOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async () => {
      const result = await previewOrder(context.supabase, context.userId);
      if (!result.ok) {
        return orderFailureResponse(result);
      }
      return successResult(
        mapPreviewResponse(result.data) as unknown as Record<string, unknown>,
      );
    },
  );

  server.registerTool(
    "place_order",
    {
      title: "Place order",
      description:
        "Place an order with a confirmation_id from preview_order. High-value totals need a second confirmation_id.",
      inputSchema: placeOrderToolInputSchema,
      outputSchema: placeOrderOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async (args: PlaceOrderToolInput) => {
      const result = await placeOrder(context.supabase, context.userId, {
        confirmationId: args.confirmation_id,
      });
      if (!result.ok) {
        return orderFailureResponse(result);
      }
      return successResult(
        mapPlaceOrderResponse(result.data) as unknown as Record<string, unknown>,
      );
    },
  );

  server.registerTool(
    "track_order",
    {
      title: "Track order",
      description: "Return the verified current status, ETA and timeline of one owned order id.",
      inputSchema: orderIdInputSchema,
      outputSchema: orderOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async (args: OrderIdInput) => {
      const result = await trackOrder(context.supabase, context.userId, args.order_id);
      if (!result.ok) {
        return orderFailureResponse(result);
      }
      return successResult(mapOrder(result.data) as unknown as Record<string, unknown>);
    },
  );

  server.registerTool(
    "cancel_order",
    {
      title: "Cancel order",
      description: "Cancel an owned order before preparation begins, or return a safe reason.",
      inputSchema: orderIdInputSchema,
      outputSchema: cancelOrderOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async (args: OrderIdInput) => {
      const result = await cancelOrder(context.supabase, context.userId, args.order_id);
      if (!result.ok) {
        return orderFailureResponse(result);
      }
      return successResult(
        mapCancelOrderResponse(result.data) as unknown as Record<string, unknown>,
      );
    },
  );

  return server;
}
