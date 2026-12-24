import { z } from "zod";

// Shared sanitized streaming event contract for POST /api/chat. This module is
// client-safe: the UI and evaluation harness import the same schemas and parser.
// Events never carry confirmation handles, bearer tokens, raw tool payloads,
// private addresses, provider diagnostics or chain of thought.

const money = z.number().int().min(0);

export const cartSummarySchema = z.strictObject({
  version: z.number().int().min(0),
  restaurant: z
    .strictObject({ id: z.string().min(1), name: z.string().min(1) })
    .nullable(),
  items: z.array(
    z.strictObject({
      dish_id: z.string().min(1),
      name: z.string().min(1),
      quantity: z.number().int().min(1).max(99),
      unit_price_inr: z.number().int().min(1),
      line_total_inr: z.number().int().min(1),
    }),
  ),
  total_units: z.number().int().min(0),
  total_inr: money,
  currency: z.literal("INR"),
  all_items_safe: z.boolean(),
  warnings: z.array(z.strictObject({ code: z.string().min(1), message: z.string().min(1) })),
});
export type CartSummaryEventData = z.output<typeof cartSummarySchema>;

export const previewEventDataSchema = z.strictObject({
  restaurant: z.strictObject({ id: z.string().min(1), name: z.string().min(1) }),
  items: z.array(
    z.strictObject({
      dish_id: z.string().min(1),
      name: z.string().min(1),
      quantity: z.number().int().min(1).max(99),
      unit_price_inr: z.number().int().min(1),
      line_total_inr: z.number().int().min(1),
    }),
  ),
  subtotal_inr: money,
  total_inr: money,
  currency: z.literal("INR"),
  estimated_delivery: z.strictObject({
    eta_minutes: z.number().int().min(0),
    prep_minutes: z.number().int().min(0),
    travel_minutes: z.number().int().min(0),
    distance_km: z.number().min(0),
    approximate: z.literal(true),
  }),
  warnings: z.array(z.strictObject({ code: z.string().min(1), message: z.string().min(1) })),
  approval: z.strictObject({
    required: z.boolean(),
    threshold_inr: z.number().int().min(1),
  }),
});
export type PreviewEventData = z.output<typeof previewEventDataSchema>;

export const orderStatusDataSchema = z.strictObject({
  id: z.uuid(),
  restaurant: z.strictObject({ id: z.string().min(1), name: z.string().min(1) }),
  status: z.enum([
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "CANCELLED",
  ]),
  total_units: z.number().int().min(1),
  total_inr: z.number().int().min(1),
  currency: z.literal("INR"),
  high_value: z.boolean(),
  second_approval_used: z.boolean(),
  estimated_delivery: z.strictObject({ eta_minutes: z.number().int().min(0) }),
  timeline: z.strictObject({
    placed_at: z.string().min(1),
    accepted_at: z.string().min(1),
    preparing_at: z.string().min(1),
    out_for_delivery_at: z.string().min(1),
    delivered_at: z.string().min(1),
    cancelled_at: z.string().min(1).nullable(),
    next_transition_at: z.string().min(1).nullable(),
  }),
  items: z.array(
    z.strictObject({
      dish_id: z.string().min(1),
      name: z.string().min(1),
      quantity: z.number().int().min(1).max(99),
      line_total_inr: z.number().int().min(1),
    }),
  ),
});
export type OrderStatusEventData = z.output<typeof orderStatusDataSchema>;

export const conversationEventSchema = z.strictObject({
  type: z.literal("conversation"),
  conversation_id: z.uuid(),
});

export const textDeltaEventSchema = z.strictObject({
  type: z.literal("text_delta"),
  text: z.string().min(1).max(4000),
});

export const toolStartEventSchema = z.strictObject({
  type: z.literal("tool_start"),
  tool: z.string().min(1).max(64),
});

export const toolFinishEventSchema = z.strictObject({
  type: z.literal("tool_finish"),
  tool: z.string().min(1).max(64),
  ok: z.boolean(),
});

export const cartSummaryEventSchema = z.strictObject({
  type: z.literal("cart_summary"),
  cart: cartSummarySchema,
});

export const previewEventSchema = z.strictObject({
  type: z.literal("preview"),
  preview: previewEventDataSchema,
});

export const approvalRequiredEventSchema = z.strictObject({
  type: z.literal("approval_required"),
  kind: z.enum(["order", "high_value"]),
  total_inr: z.number().int().min(1),
  question: z.string().min(1).max(500),
});

export const orderStatusEventSchema = z.strictObject({
  type: z.literal("order_status"),
  order: orderStatusDataSchema,
});

export const recoverableErrorEventSchema = z.strictObject({
  type: z.literal("error"),
  code: z.string().min(1).max(64),
  message: z.string().min(1).max(300),
  retry_after_seconds: z.number().int().min(1).max(120).optional(),
});

export const endEventSchema = z.strictObject({
  type: z.literal("end"),
  conversation_id: z.uuid(),
  duplicate: z.boolean().optional(),
  usage: z.strictObject({
    input_tokens: z.number().int().min(0).optional(),
    output_tokens: z.number().int().min(0).optional(),
    total_tokens: z.number().int().min(0).optional(),
    tool_calls: z.number().int().min(0),
    model_calls: z.number().int().min(0),
    fallback_model_calls: z.number().int().min(1).optional(),
  }),
  duration_ms: z.number().int().min(0),
});

export const chatEventSchema = z.discriminatedUnion("type", [
  conversationEventSchema,
  textDeltaEventSchema,
  toolStartEventSchema,
  toolFinishEventSchema,
  cartSummaryEventSchema,
  previewEventSchema,
  approvalRequiredEventSchema,
  orderStatusEventSchema,
  recoverableErrorEventSchema,
  endEventSchema,
]);

export type ChatEvent = z.output<typeof chatEventSchema>;

export function encodeChatEvent(event: ChatEvent): string {
  return `${JSON.stringify(chatEventSchema.parse(event))}\n`;
}

export function parseChatEventLine(line: string): ChatEvent | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  try {
    const parsed = chatEventSchema.safeParse(JSON.parse(trimmed));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

// Reads newline-delimited JSON events incrementally from a byte stream.
export async function* readChatEventStream(
  stream: ReadableStream<Uint8Array>,
): AsyncGenerator<ChatEvent> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        const event = parseChatEventLine(line);
        if (event) yield event;
        newline = buffer.indexOf("\n");
      }
    }
    buffer += decoder.decode();
    const last = parseChatEventLine(buffer);
    if (last) yield last;
  } finally {
    reader.releaseLock();
  }
}
