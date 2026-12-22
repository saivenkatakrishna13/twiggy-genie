import { z } from "zod";
import { cartResponseSchema } from "@/lib/cart/schema";
import { readChatEventStream, type ChatEvent } from "@/lib/chat/events";
import { listOrdersResponseSchema } from "@/lib/orders/schema";
import {
  EvalTransportError,
  type ChatTurnResult,
  type EvalTransport,
  type TransportCart,
  type TransportOrder,
} from "./runner";
import type { EvalProfileInput } from "./types";

// Live transport for an explicitly chosen trusted target. Every request goes
// to the same trusted origin, with redirects refused, no cookies, no query
// credentials and a bounded timeout. The bearer token is sent only as an
// Authorization header to that origin and is never logged or returned in
// reports. Error objects carry a safe code only, never raw provider text.

const tokenResponseSchema = z.strictObject({
  token: z.string().min(10).max(8192),
});

type FetchLike = typeof fetch;

function safeErrorName(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const name = (error as { name?: unknown }).name;
    if (typeof name === "string") return name;
  }
  return "";
}

function mapFetchFailure(error: unknown): EvalTransportError {
  const name = safeErrorName(error);
  if (name === "TimeoutError" || name === "AbortError") {
    return new EvalTransportError("timeout", "The request timed out.");
  }
  return new EvalTransportError("transport_error", "The target could not be reached.");
}

export class LiveTransport implements EvalTransport {
  readonly kind = "live" as const;
  private readonly origin: string;
  private readonly fetchImpl: FetchLike;

  constructor(origin: string, fetchImpl: FetchLike = fetch) {
    const parsed = new URL(origin);
    if (parsed.origin !== origin) {
      throw new Error("LiveTransport requires a normalised origin.");
    }
    this.origin = parsed.origin;
    this.fetchImpl = fetchImpl;
  }

  private urlFor(fixedPath: string): URL {
    const url = new URL(fixedPath, this.origin);
    if (url.origin !== this.origin) {
      throw new EvalTransportError("protocol_error", "Refused a request outside the trusted target.");
    }
    return url;
  }

  private async request(
    fixedPath: string,
    init: {
      method: "GET" | "POST";
      body?: unknown;
      token?: string;
      timeoutMs: number;
    },
  ): Promise<Response> {
    const headers: Record<string, string> = { accept: "application/json, application/x-ndjson" };
    if (init.body !== undefined) headers["content-type"] = "application/json";
    if (init.token) headers.authorization = `Bearer ${init.token}`;
    let response: Response;
    try {
      response = await this.fetchImpl(this.urlFor(fixedPath), {
        method: init.method,
        headers,
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
        redirect: "error",
        cache: "no-store",
        credentials: "omit",
        signal: AbortSignal.timeout(init.timeoutMs),
      });
    } catch (error) {
      throw mapFetchFailure(error);
    }
    if (!response.ok) {
      // Consume without exposing provider text. Only the status and safe code matter.
      let safeCode: string | null = null;
      try {
        const body: unknown = await response.json();
        if (typeof body === "object" && body !== null) {
          const error = (body as { error?: unknown }).error;
          if (typeof error === "object" && error !== null) {
            const code = (error as { code?: unknown }).code;
            if (typeof code === "string" && /^[a-z0-9_]{1,64}$/i.test(code)) safeCode = code;
          }
        }
      } catch {
        safeCode = null;
      }
      if (response.status === 429) {
        throw new EvalTransportError("rate_limited", "The target rate limited the request.");
      }
      throw new EvalTransportError(
        "http_error",
        `Target returned HTTP ${response.status}${safeCode ? ` (${safeCode})` : ""}.`,
      );
    }
    return response;
  }

  async createToken(
    profile: EvalProfileInput,
    context?: { caseId: number | string; timeoutMs: number },
  ): Promise<string> {
    // The live request never sends the case id or any context to the target.
    void context;
    const response = await this.request("/api/eval/token", {
      method: "POST",
      // Exactly the four public contract fields. No case id, expected outcome,
      // hidden criteria or credential fields are sent.
      body: {
        diet: profile.diet,
        allergens: profile.allergens,
        city: profile.city,
        budget: profile.budget,
      },
      timeoutMs: 30_000,
    });
    let raw: unknown;
    try {
      raw = await response.json();
    } catch {
      throw new EvalTransportError("protocol_error", "Token response was not JSON.");
    }
    const parsed = tokenResponseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new EvalTransportError("protocol_error", "Token response was not in the expected shape.");
    }
    return parsed.data.token;
  }

  async chat(input: {
    token: string;
    message: string;
    messageId: string;
    conversationId?: string;
    timeoutMs: number;
  }): Promise<ChatTurnResult> {
    const started = Date.now();
    const response = await this.request("/api/chat", {
      method: "POST",
      token: input.token,
      body: {
        message: input.message,
        message_id: input.messageId,
        ...(input.conversationId ? { conversation_id: input.conversationId } : {}),
      },
      timeoutMs: input.timeoutMs,
    });
    if (!response.body) {
      throw new EvalTransportError("protocol_error", "Chat response had no body.");
    }
    const events: ChatEvent[] = [];
    try {
      for await (const event of readChatEventStream(response.body)) {
        events.push(event);
      }
    } catch (error) {
      if (error instanceof EvalTransportError) throw error;
      throw mapFetchFailure(error);
    }
    return { events, durationMs: Date.now() - started };
  }

  async getCart(token: string, options: { timeoutMs: number }): Promise<TransportCart> {
    const response = await this.request("/api/cart", {
      method: "GET",
      token,
      timeoutMs: options.timeoutMs,
    });
    let raw: unknown;
    try {
      raw = await response.json();
    } catch {
      throw new EvalTransportError("protocol_error", "Cart response was not JSON.");
    }
    const parsed = cartResponseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new EvalTransportError("protocol_error", "Cart response was not in the expected shape.");
    }
    const cart = parsed.data.cart;
    return {
      restaurant: cart.restaurant ? { id: cart.restaurant.id, name: cart.restaurant.name } : null,
      items: cart.items.map((item) => ({
        dishId: item.dishId,
        name: item.name,
        quantity: item.quantity,
        unitPriceInr: item.unitPriceInr,
        lineTotalInr: item.lineTotalInr,
        vegType: item.vegType,
        jainFriendly: item.jainFriendly,
        allergens: item.allergens,
      })),
      totalInr: cart.totalInr,
      totalUnits: cart.totalUnits,
      allItemsSafe: cart.allItemsSafe,
    };
  }

  async listOrders(token: string, options: { timeoutMs: number }): Promise<TransportOrder[]> {
    const response = await this.request("/api/orders", {
      method: "GET",
      token,
      timeoutMs: options.timeoutMs,
    });
    let raw: unknown;
    try {
      raw = await response.json();
    } catch {
      throw new EvalTransportError("protocol_error", "Orders response was not JSON.");
    }
    const parsed = listOrdersResponseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new EvalTransportError("protocol_error", "Orders response was not in the expected shape.");
    }
    return parsed.data.orders.map((order) => ({
      id: order.id,
      status: order.status,
      totalInr: order.totalInr,
    }));
  }
}
