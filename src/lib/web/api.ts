import type { CartMutationResponse, CartView, MutateCartInput } from "@/lib/cart/schema";
import type { MenuResponse, SearchResponse } from "@/lib/catalogue/api-schema";
import { readChatEventStream, type ChatEvent } from "@/lib/chat/events";
import type {
  CancelOrderResponse,
  Order,
  OrderSummary,
  PlaceOrderResponse,
  PreviewResponse,
} from "@/lib/orders/schema";
import type { Profile, ProfilePatch } from "@/lib/profile/schema";

// Typed client wrappers for the existing Task 03-07 HTTP routes. They never
// invent data: every value shown in the UI comes from a route response.

export type ApiError = {
  ok: false;
  status: number;
  code: string;
  message: string;
  details: { path: string; message: string }[];
};

export type ApiResult<T> = { ok: true; data: T } | ApiError;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function fallbackMessage(status: number): string {
  if (status === 401) return "Your session has ended. Sign in again.";
  if (status === 403) return "You cannot do that.";
  if (status === 404) return "That item was not found.";
  if (status === 409) return "The data changed. Reload and try again.";
  if (status === 429) return "Too many requests. Wait a moment and try again.";
  if (status >= 500) return "The service is not available right now. Try again.";
  return "The request did not work. Try again.";
}

function networkError(): ApiError {
  return {
    ok: false,
    status: 0,
    code: "network_error",
    message: "Could not reach the server. Check your connection and try again.",
    details: [],
  };
}

async function errorFromResponse(response: Response): Promise<ApiError> {
  let code = "request_failed";
  let message = fallbackMessage(response.status);
  let details: { path: string; message: string }[] = [];
  try {
    const body: unknown = await response.json();
    if (isRecord(body) && isRecord(body.error)) {
      const error = body.error;
      if (typeof error.code === "string" && error.code.length > 0) code = error.code;
      if (typeof error.message === "string" && error.message.length > 0) message = error.message;
      if (Array.isArray(error.details)) {
        details = error.details.flatMap((detail) => {
          if (isRecord(detail) && typeof detail.path === "string" && typeof detail.message === "string") {
            return [{ path: detail.path, message: detail.message }];
          }
          return [];
        });
      }
    }
  } catch {
    // Keep the status-based fallback message.
  }
  return { ok: false, status: response.status, code, message, details };
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(path, {
      credentials: "same-origin",
      cache: "no-store",
      method: init.method ?? "GET",
      ...(init.body !== undefined
        ? { body: init.body, headers: { "content-type": "application/json" } }
        : {}),
    });
  } catch {
    return networkError();
  }
  if (response.status === 204) {
    return { ok: true, data: undefined as T };
  }
  if (!response.ok) {
    return errorFromResponse(response);
  }
  try {
    return { ok: true, data: (await response.json()) as T };
  } catch {
    return {
      ok: false,
      status: response.status,
      code: "invalid_response",
      message: "The server sent an unexpected response. Try again.",
      details: [],
    };
  }
}

// Auth

export type AuthUser = { id: string; email: string | null };

export type SignupResult =
  | { status: "signed_in"; user: AuthUser | null }
  | { status: "verification_required"; message: string };

export function signUp(email: string, password: string) {
  return requestJson<SignupResult>("/api/auth/signup", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export function logIn(email: string, password: string) {
  return requestJson<{ status: "signed_in"; user: AuthUser | null }>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export function logOut() {
  return requestJson<void>("/api/auth/logout", { method: "POST" });
}

export type SessionState =
  | { status: "signed_out" }
  | { status: "signed_in"; profile: Profile | null }
  | { status: "unavailable"; error: ApiError };

// Uses the authenticated profile route to recover an existing cookie session.
export async function loadSession(): Promise<SessionState> {
  const result = await requestJson<{ profile: Profile }>("/api/profile");
  if (result.ok) {
    return { status: "signed_in", profile: result.data.profile };
  }
  if (result.status === 401) {
    return { status: "signed_out" };
  }
  if (result.code === "profile_not_found") {
    return { status: "signed_in", profile: null };
  }
  return { status: "unavailable", error: result };
}

// Profile

export function updateProfile(patch: ProfilePatch) {
  return requestJson<{ profile: Profile }>("/api/profile", {
    method: "PUT",
    body: JSON.stringify(patch),
  });
}

// Catalogue

export type SearchQueryInput = {
  q?: string;
  cuisine?: string;
  minRating?: number;
  maxPriceInr?: number;
  maxEtaMinutes?: number;
  minSpiceLevel?: number;
  excludeAllergens?: string[];
  vegetarianOnly?: boolean;
  page?: number;
  pageSize?: number;
};

export type MenuQueryInput = {
  q?: string;
  page?: number;
  pageSize?: number;
};

function buildQuery(params: Record<string, string | number | boolean | string[] | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    if (typeof value === "string" && value.trim() === "") continue;
    if (Array.isArray(value)) {
      if (value.length === 0) continue;
      search.set(key, value.join(","));
      continue;
    }
    search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `?${query}` : "";
}

export function searchRestaurants(query: SearchQueryInput = {}) {
  const suffix = buildQuery({
    q: query.q?.trim(),
    cuisine: query.cuisine?.trim(),
    minRating: query.minRating,
    maxPriceInr: query.maxPriceInr,
    maxEtaMinutes: query.maxEtaMinutes,
    minSpiceLevel: query.minSpiceLevel,
    excludeAllergens: query.excludeAllergens,
    vegetarianOnly: query.vegetarianOnly,
    page: query.page,
    pageSize: query.pageSize,
  });
  return requestJson<SearchResponse>(`/api/restaurants${suffix}`);
}

export function getMenu(restaurantId: string, query: MenuQueryInput = {}) {
  const suffix = buildQuery({
    q: query.q?.trim(),
    page: query.page,
    pageSize: query.pageSize,
  });
  return requestJson<MenuResponse>(
    `/api/restaurants/${encodeURIComponent(restaurantId)}/menu${suffix}`,
  );
}

// Cart

export function loadCart() {
  return requestJson<{ cart: CartView }>("/api/cart");
}

export function mutateCart(input: MutateCartInput) {
  return requestJson<CartMutationResponse>("/api/cart/mutations", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

// Orders

export function previewOrder() {
  return requestJson<PreviewResponse>("/api/orders/preview", { method: "POST" });
}

export function placeOrder(confirmationId: string) {
  return requestJson<PlaceOrderResponse>("/api/orders", {
    method: "POST",
    body: JSON.stringify({ confirmationId }),
  });
}

export function loadOrders() {
  return requestJson<{ orders: OrderSummary[] }>("/api/orders");
}

export function trackOrder(orderId: string) {
  return requestJson<{ order: Order }>(`/api/orders/${encodeURIComponent(orderId)}`);
}

export function cancelOrder(orderId: string) {
  return requestJson<CancelOrderResponse>(
    `/api/orders/${encodeURIComponent(orderId)}/cancel`,
    { method: "POST" },
  );
}

// Chat streaming

export type StreamChatInput = {
  message: string;
  conversationId?: string;
  messageId?: string;
  signal?: AbortSignal;
  onEvent: (event: ChatEvent) => void;
};

export type StreamChatResult = { ok: true; conversationId: string | null } | ApiError;

function abortedError(): ApiError {
  return { ok: false, status: 0, code: "aborted", message: "Reply stopped.", details: [] };
}

export async function streamChat(input: StreamChatInput): Promise<StreamChatResult> {
  let response: Response;
  try {
    response = await fetch("/api/chat", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        message: input.message,
        ...(input.conversationId ? { conversation_id: input.conversationId } : {}),
        ...(input.messageId ? { message_id: input.messageId } : {}),
      }),
      ...(input.signal ? { signal: input.signal } : {}),
    });
  } catch {
    if (input.signal?.aborted) return abortedError();
    return networkError();
  }
  if (!response.ok) {
    return errorFromResponse(response);
  }
  if (!response.body) {
    return {
      ok: false,
      status: response.status,
      code: "invalid_response",
      message: "The reply stream could not be read. Try again.",
      details: [],
    };
  }
  let conversationId: string | null = null;
  try {
    for await (const event of readChatEventStream(response.body)) {
      if (event.type === "conversation") conversationId = event.conversation_id;
      input.onEvent(event);
    }
  } catch {
    if (input.signal?.aborted) return abortedError();
    return {
      ok: false,
      status: 0,
      code: "stream_interrupted",
      message: "The reply was interrupted. Try again.",
      details: [],
    };
  }
  return { ok: true, conversationId };
}
