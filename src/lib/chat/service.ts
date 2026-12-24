import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { streamText, tool, type ModelMessage, type ToolCallPart, type ToolSet } from "ai";
import { geminiFallbackSettings } from "@/lib/ai/gemini";
import { groqChatSettings } from "@/lib/ai/groq";
import { openMcpClient, type McpClientHandle } from "@/lib/ai/mcp-client";
import { readCartState } from "@/lib/cart/store";
import { readProfile } from "@/lib/profile/store";
import { buildSystemPrompt } from "./prompt";
import { stripNullValues, toModelToolInputSchema } from "./tool-schema";
import {
  READ_ONLY_MODEL_TOOLS,
  buildModelHistory,
  buildVerifiedFallback,
  projectToolResultForModel,
} from "./model-context";
import {
  addToCartToolInputSchema,
  emptyInputSchema,
  getMenuInputSchema,
  orderIdInputSchema,
  searchRestaurantsInputSchema,
} from "@/lib/mcp/schema";
import {
  cancelPendingActions,
  claimPendingAction,
  finishPendingAction,
  loadConversationMessages,
  appendChatAssistantMessage,
  savePendingAction,
  type PendingAction,
} from "./store";
import {
  cartSummarySchema,
  orderStatusDataSchema,
  previewEventDataSchema,
  type CartSummaryEventData,
  type ChatEvent,
  type OrderStatusEventData,
  type PreviewEventData,
} from "./events";
import {
  highValueApprovalQuestion,
  isExplicitApproval,
  orderApprovalQuestion,
} from "./approval";

// Genie agent loop. The model receives only a fixed server-side tool set
// discovered from the MCP server (never place_order). Approval for placement
// is a deterministic server-side state machine. All tool calls go through the
// real MCP client with the verified user's bearer token, and every output sent
// to the model or stream is sanitized and bounded.

const MAX_MODEL_STEPS = 6;
const MODEL_TIMEOUT_MS = 40_000;
const TURN_TIMEOUT_MS = 60_000;
const TOOL_TIMEOUT_MS = 15_000;
const MAX_TOOL_RESULT_CHARS = 8000;
const MAX_HISTORY_MESSAGES = 12;
const MAX_ASSISTANT_SAVE_CHARS = 8000;
const MAX_TEXT_DELTA_CHARS = 4000;

const CHECKOUT_REQUEST =
  /\b(?:check\s?out|preview|review|confirm|place|bill|total|buy|proceed|order (?:it|this|these|now|my cart))\b/i;

// Asking for ideas never changes the cart, whichever model answers.
const SUGGESTION_REQUEST =
  /\b(?:suggest(?:ions?)?|recommend(?:ations?)?|ideas?|batao|dikhao)\b/i;
const CART_REQUEST = /\b(?:add|order|buy|cart|book|get me|swap|replace|remove)\b/i;

function isSuggestionOnly(message: string): boolean {
  return SUGGESTION_REQUEST.test(message) && !CART_REQUEST.test(message);
}

// Chat-only flag: the server previews right after the last add, which saves a
// whole model call. It is removed before the strict MCP tool is called.
const chatAddToCartSchema = addToCartToolInputSchema.safeExtend({
  preview_next: z.boolean().optional(),
});

const MODEL_TOOL_DEFINITIONS = {
  search_restaurants: {
    description:
      "Search open restaurants and safe dishes using the stored profile city, diet, allergies and budget. Returns stable ids, prices and ETA.",
    schema: searchRestaurantsInputSchema,
    descriptionForModel: true,
  },
  get_menu: {
    description: "Get safe dishes, prices, availability and pagination for one restaurant id such as R001.",
    schema: getMenuInputSchema,
  },
  add_to_cart: {
    description:
      "Add a dish to the cart, or edit it with mode swap, set_quantity or remove. Prices and safety checks come from the server. Set preview_next true on the last dish only when the customer asked for a meal or an order; it runs preview_order at once. Omit it when they only add to or change the cart.",
    schema: chatAddToCartSchema,
  },
  view_cart: {
    description: "Return the current user's cart items, quantities, totals and warnings.",
    schema: emptyInputSchema,
  },
  preview_order: {
    description:
      "Create an itemized order preview with total and ETA for checkout. It never places an order and asks for approval next.",
    schema: emptyInputSchema,
  },
  track_order: {
    description: "Track one owned order by order_id. Returns current status, ETA and timeline.",
    schema: orderIdInputSchema,
  },
  cancel_order: {
    description: "Cancel one specific owned order by order_id before preparation begins.",
    schema: orderIdInputSchema,
  },
} as const;

type ModelToolName = keyof typeof MODEL_TOOL_DEFINITIONS;

const MODEL_TOOL_NAMES = Object.keys(MODEL_TOOL_DEFINITIONS) as ModelToolName[];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function toCartSummary(cart: unknown): CartSummaryEventData | null {
  if (!isRecord(cart)) return null;
  const restaurantRaw = isRecord(cart.restaurant) ? cart.restaurant : null;
  const restaurant = restaurantRaw
    ? { id: asString(restaurantRaw.id), name: asString(restaurantRaw.name) }
    : null;
  const items = Array.isArray(cart.items)
    ? cart.items
        .filter(isRecord)
        .map((item) => ({
          dish_id: asString(item.dish_id),
          name: asString(item.name),
          quantity: asNumber(item.quantity),
          unit_price_inr: asNumber(item.unit_price_inr),
          line_total_inr: asNumber(item.line_total_inr),
        }))
    : [];
  const warnings = Array.isArray(cart.warnings)
    ? cart.warnings
        .filter(isRecord)
        .map((warning) => ({ code: asString(warning.code), message: asString(warning.message) }))
    : [];
  const parsed = cartSummarySchema.safeParse({
    version: asNumber(cart.version),
    restaurant,
    items,
    total_units: asNumber(cart.total_units),
    total_inr: asNumber(cart.total_inr),
    currency: "INR",
    all_items_safe: cart.all_items_safe === true,
    warnings,
  });
  return parsed.success ? parsed.data : null;
}

function toPreview(data: Record<string, unknown>): { confirmationId: string; preview: PreviewEventData } | null {
  const confirmationId = asString(data.confirmation_id);
  if (confirmationId.length < 20) return null;
  const restaurant = isRecord(data.restaurant) ? data.restaurant : {};
  const items = Array.isArray(data.items)
    ? data.items
        .filter(isRecord)
        .map((item) => ({
          dish_id: asString(item.dish_id),
          name: asString(item.name),
          quantity: asNumber(item.quantity),
          unit_price_inr: asNumber(item.unit_price_inr),
          line_total_inr: asNumber(item.line_total_inr),
        }))
    : [];
  const warnings = Array.isArray(data.warnings)
    ? data.warnings
        .filter(isRecord)
        .map((warning) => ({ code: asString(warning.code), message: asString(warning.message) }))
    : [];
  const delivery = isRecord(data.estimated_delivery) ? data.estimated_delivery : {};
  const approval = isRecord(data.approval) ? data.approval : {};
  const parsed = previewEventDataSchema.safeParse({
    restaurant: { id: asString(restaurant.id), name: asString(restaurant.name) },
    items,
    subtotal_inr: asNumber(data.subtotal_inr),
    total_inr: asNumber(data.total_inr),
    currency: "INR",
    estimated_delivery: {
      eta_minutes: asNumber(delivery.eta_minutes),
      prep_minutes: asNumber(delivery.prep_minutes),
      travel_minutes: asNumber(delivery.travel_minutes),
      distance_km: asNumber(delivery.distance_km),
      approximate: true as const,
    },
    warnings,
    approval: {
      required: approval.required === true,
      threshold_inr: asNumber(approval.threshold_inr),
    },
  });
  if (!parsed.success) return null;
  return { confirmationId, preview: parsed.data };
}

function toOrderStatus(order: unknown): OrderStatusEventData | null {
  if (!isRecord(order)) return null;
  const restaurant = isRecord(order.restaurant) ? order.restaurant : {};
  const delivery = isRecord(order.estimated_delivery) ? order.estimated_delivery : {};
  const timeline = isRecord(order.timeline) ? order.timeline : {};
  const items = Array.isArray(order.items)
    ? order.items
        .filter(isRecord)
        .map((item) => ({
          dish_id: asString(item.dish_id),
          name: asString(item.name),
          quantity: asNumber(item.quantity),
          line_total_inr: asNumber(item.line_total_inr),
        }))
    : [];
  const parsed = orderStatusDataSchema.safeParse({
    id: asString(order.id),
    restaurant: { id: asString(restaurant.id), name: asString(restaurant.name) },
    status: order.status,
    total_units: asNumber(order.total_units),
    total_inr: asNumber(order.total_inr),
    currency: "INR",
    high_value: order.high_value === true,
    second_approval_used: order.second_approval_used === true,
    estimated_delivery: { eta_minutes: asNumber(delivery.eta_minutes) },
    timeline: {
      placed_at: asString(timeline.placed_at),
      accepted_at: asString(timeline.accepted_at),
      preparing_at: asString(timeline.preparing_at),
      out_for_delivery_at: asString(timeline.out_for_delivery_at),
      delivered_at: asString(timeline.delivered_at),
      cancelled_at: typeof timeline.cancelled_at === "string" ? timeline.cancelled_at : null,
      next_transition_at:
        typeof timeline.next_transition_at === "string" ? timeline.next_transition_at : null,
    },
    items,
  });
  return parsed.success ? parsed.data : null;
}

type UsageCounters = {
  incomplete?: boolean;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  toolCalls: number;
  modelCalls: number;
  fallbackModelCalls: number;
};

type RunContext = {
  supabase: SupabaseClient;
  userId: string;
  accessToken: string;
  endpoint: URL;
  conversationId: string;
  messageId: string;
  signal: AbortSignal;
  emit: (event: ChatEvent) => void;
  usage: UsageCounters;
  startedAt: number;
};

function usagePayload(usage: UsageCounters) {
  return {
    ...(usage.incomplete ? {} : {
      input_tokens: usage.inputTokens,
      output_tokens: usage.outputTokens,
      total_tokens: usage.totalTokens,
    }),
    tool_calls: usage.toolCalls,
    model_calls: usage.modelCalls,
    ...(usage.fallbackModelCalls > 0 ? { fallback_model_calls: usage.fallbackModelCalls } : {}),
  };
}

function emitText(context: RunContext, text: string): void {
  for (let start = 0; start < text.length; start += MAX_TEXT_DELTA_CHARS) {
    context.emit({
      type: "text_delta",
      text: text.slice(start, start + MAX_TEXT_DELTA_CHARS),
    });
  }
}

function emitEnd(context: RunContext, duplicate?: boolean): void {
  context.emit({
    type: "end",
    conversation_id: context.conversationId,
    ...(duplicate !== undefined ? { duplicate } : {}),
    usage: usagePayload(context.usage),
    duration_ms: Math.max(0, Date.now() - context.startedAt),
  });
}

async function saveAssistant(context: RunContext, content: string): Promise<void> {
  const trimmed = content.trim();
  if (!trimmed) return;
  await appendChatAssistantMessage(context.supabase, {
    conversationId: context.conversationId,
    replyTo: context.messageId,
    content: trimmed.slice(0, MAX_ASSISTANT_SAVE_CHARS),
  });
}

// A failed turn shows one clear error notice. It never writes the error text as
// an assistant message, so the reply is not duplicated and a later retry is
// not answered with the stored error.
type FailTurnOptions = { emitText?: boolean; save?: boolean; retryAfterSeconds?: number };
async function failTurn(
  context: RunContext,
  code: string,
  message: string,
  options: FailTurnOptions = {},
): Promise<void> {
  void options.emitText;
  void options.save;
  context.emit({
    type: "error",
    code,
    message,
    ...(options.retryAfterSeconds !== undefined
      ? { retry_after_seconds: options.retryAfterSeconds }
      : {}),
  });
  emitEnd(context);
}

function headerRetryAfter(error: unknown): number | null {
  const record = typeof error === "object" && error !== null ? (error as Record<string, unknown>) : {};
  const cause = typeof record.cause === "object" && record.cause !== null
    ? (record.cause as Record<string, unknown>)
    : {};
  for (const source of [record.responseHeaders, cause.responseHeaders]) {
    if (typeof source !== "object" || source === null) continue;
    const match = Object.entries(source as Record<string, unknown>).find(
      ([key]) => key.toLowerCase() === "retry-after",
    );
    if (!match) continue;
    const value = typeof match[1] === "string" ? match[1].trim() : String(match[1]);
    if (/^\d+(\.\d+)?$/.test(value)) {
      const seconds = Math.ceil(Number(value));
      if (seconds >= 1 && seconds <= 120) return seconds;
    }
    const date = Date.parse(value);
    if (Number.isFinite(date)) {
      const seconds = Math.ceil((date - Date.now()) / 1000);
      if (seconds >= 1 && seconds <= 120) return seconds;
    }
  }
  return null;
}

// Distinguish provider auth failures, quota/overload limits and timeouts from
// ordinary application errors without exposing provider diagnostics.
function classifyModelError(error: unknown): {
  code: string;
  message: string;
  retryAfterSeconds?: number;
} {
  const status = (error as { statusCode?: number })?.statusCode;
  const name = (error as { name?: string })?.name;
  if (status === 401 || status === 403) {
    return {
      code: "model_auth_error",
      message: "Genie is not configured correctly right now. Please try again later.",
    };
  }
  if (status === 429 || status === 498) {
    const retry = headerRetryAfter(error);
    return {
      code: "model_rate_limited",
      message: retry
        ? `The assistant is busy right now. Please try again in about ${retry} seconds.`
        : "The assistant is busy right now. Please try again in a moment.",
      ...(retry !== null ? { retryAfterSeconds: retry } : {}),
    };
  }
  if (name === "AbortError" || name === "TimeoutError") {
    return {
      code: "model_timeout",
      message: "The assistant took too long. Please try again.",
    };
  }
  return {
    code: "model_unavailable",
    message: "The assistant is not available right now. Please try again.",
  };
}

function combineSignals(signal: AbortSignal, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  try {
    return AbortSignal.any([signal, timeout]);
  } catch {
    return signal;
  }
}

function makeIdempotencyKey(messageId: string, toolCallId: string): string {
  return `${messageId}:${toolCallId}`.replace(/[^A-Za-z0-9_.:-]/g, "-").slice(0, 100);
}

function requestedCancellation(message: string): string | undefined {
  return /^(?:please\s+)?cancel\s+(?:(?:my|the)\s+)?(?:order\s+)?#?([a-f0-9-]{36})(?:\s+please)?[.!]?$/i
    .exec(message.trim())?.[1].toLowerCase();
}

function buildModelTools(discovered: Set<string>): ToolSet {
  const tools: Record<string, unknown> = {};
  for (const name of MODEL_TOOL_NAMES) {
    if (!discovered.has(name)) continue;
    const definition = MODEL_TOOL_DEFINITIONS[name];
    tools[name] = tool({
      description: definition.description,
      inputSchema: toModelToolInputSchema(definition.schema) as never,
    });
  }
  return tools as ToolSet;
}

async function runApprovalTurn(context: RunContext, action: PendingAction): Promise<void> {
  context.emit({ type: "tool_start", tool: "place_order" });
  if (context.signal.aborted) {
    await finishPendingAction(context.supabase, action.id, "cancelled");
    context.emit({ type: "tool_finish", tool: "place_order", ok: false });
    return;
  }

  const opened = await openMcpClient({
    endpoint: context.endpoint,
    accessToken: context.accessToken,
  });
  if (!opened.ok) {
    await finishPendingAction(context.supabase, action.id, "cancelled");
    context.emit({ type: "tool_finish", tool: "place_order", ok: false });
    await failTurn(
      context,
      "mcp_unavailable",
      "Ordering tools are not available right now. Try again.",
      { emitText: true, save: false },
    );
    return;
  }

  try {
    const mcp: McpClientHandle = opened.client;
    // Placement is allowed to finish once started, so disconnects cannot leave
    // the order half-done or repeat on retry.
    const outcome = await mcp.callTool(
      "place_order",
      { confirmation_id: action.confirmationId },
      { timeoutMs: 20_000 },
    );
    context.usage.toolCalls += 1;

    if (!outcome.ok) {
      context.emit({ type: "tool_finish", tool: "place_order", ok: false });
      await finishPendingAction(context.supabase, action.id, "cancelled");
      const message = `I could not place the order: ${outcome.message} Please update the cart and ask for a new preview.`;
      await failTurn(context, outcome.code, message, { emitText: true });
      return;
    }

    const status = asString(outcome.data.status);
    if (status === "confirmation_required") {
      const newConfirmation = asString(outcome.data.confirmation_id);
      const total = asNumber(outcome.data.total_inr) || action.totalInr;
      if (newConfirmation.length < 20) {
        context.emit({ type: "tool_finish", tool: "place_order", ok: false });
        await finishPendingAction(context.supabase, action.id, "cancelled");
        await failTurn(context, "tool_error", "The order challenge could not be read. Try again.", {
          emitText: true,
        });
        return;
      }
      await finishPendingAction(context.supabase, action.id, "consumed");
      const summary = isRecord(action.summary) ? action.summary : {};
      const saved = await savePendingAction(context.supabase, {
        conversationId: context.conversationId,
        kind: "second_approval",
        confirmationId: newConfirmation,
        totalInr: total,
        summary,
      });
      context.emit({ type: "tool_finish", tool: "place_order", ok: true });
      if (!saved.ok) {
        await failTurn(context, "chat_unavailable", "Could not save the approval challenge. Try again.", {
          emitText: true,
        });
        return;
      }
      const preview = previewEventDataSchema.safeParse(summary);
      if (preview.success) {
        context.emit({ type: "preview", preview: preview.data });
      }
      const question = highValueApprovalQuestion(total);
      context.emit({
        type: "approval_required",
        kind: "high_value",
        total_inr: total,
        question,
      });
      await saveAssistant(context, question);
      emitEnd(context);
      return;
    }

    if (status === "placed") {
      const order = toOrderStatus(outcome.data.order);
      await finishPendingAction(context.supabase, action.id, "consumed");
      context.emit({ type: "tool_finish", tool: "place_order", ok: true });
      if (!order) {
        await failTurn(context, "tool_error", "The order response could not be read.", {
          emitText: true,
        });
        return;
      }
      context.emit({ type: "order_status", order });
      const message = `Done. Order ${order.id} is placed. Total ₹${order.total_inr}. You can ask me to track it anytime.`;
      emitText(context, message);
      await saveAssistant(context, message);
      emitEnd(context);
      return;
    }

    context.emit({ type: "tool_finish", tool: "place_order", ok: false });
    await finishPendingAction(context.supabase, action.id, "cancelled");
    await failTurn(context, "tool_error", "The order response was not recognized. Try again.", {
      emitText: true,
    });
  } finally {
    await opened.client.close();
  }
}

async function openTools(context: RunContext) {
  const opened = await openMcpClient({
    endpoint: context.endpoint,
    accessToken: context.accessToken,
  });
  return opened.ok
    ? { client: opened.client, discovered: await opened.client.listToolNames() }
    : null;
}

async function runModelTurn(
  context: RunContext,
  message: string,
  supersedePending: boolean,
): Promise<void> {
  const turnSignal = combineSignals(context.signal, TURN_TIMEOUT_MS);
  // These reads do not depend on each other, so the first model call waits for
  // the slowest one instead of their sum.
  const toolsReady = openTools(context);
  try {
    const [cancelled, opened, history, profileResult, cartResult] = await Promise.all([
      supersedePending ? cancelPendingActions(context.supabase, context.conversationId) : null,
      toolsReady,
      loadConversationMessages(
        context.supabase,
        context.userId,
        context.conversationId,
        MAX_HISTORY_MESSAGES,
      ),
      readProfile(context.supabase, context.userId),
      readCartState(context.supabase, context.userId),
    ]);
    if (cancelled && !cancelled.ok) {
      await failTurn(context, "chat_unavailable", "Chat is not available right now. Try again.", {
        emitText: true,
      });
      return;
    }
    if (!opened?.discovered.ok) {
      await failTurn(
        context,
        "mcp_unavailable",
        "Ordering tools are not available right now. Try again.",
        { emitText: true },
      );
      return;
    }
    const mcp = opened.client;
    const discovered = new Set(opened.discovered.names);
    const aiTools = buildModelTools(discovered);
    if (Object.keys(aiTools).length === 0) {
      await failTurn(
        context,
        "mcp_unavailable",
        "Ordering tools are not available right now. Try again.",
        { emitText: true },
      );
      return;
    }

    if (!history.ok) {
      await failTurn(context, "chat_unavailable", "Chat is not available right now. Try again.", {
        emitText: true,
      });
      return;
    }
    const profile = profileResult.ok && profileResult.data
      ? {
          city: profileResult.data.city,
          diet: profileResult.data.diet,
          allergens: profileResult.data.allergens,
          defaultBudgetInr: profileResult.data.defaultBudgetInr,
        }
      : null;
    const cartRestaurantId = !cartResult.ok
      ? undefined
      : cartResult.data.items.length > 0 ? cartResult.data.restaurantId : null;
    const systemPrompt = buildSystemPrompt(profile, cartRestaurantId);
    const modelMessages: ModelMessage[] = buildModelHistory(history.data) as ModelMessage[];
    const cancellationId = requestedCancellation(message);

    let assistantText = "";
    let stopped = false;
    let verifiedFallback: string | null = null;
    const readCache = new Map<string, { ok: true; data: Record<string, unknown> }>();
    let missingFood: string | null = null;
    let lookedForFood = false;
    let cartChanged = false;
    let fallback: ReturnType<typeof geminiFallbackSettings> = null;
    let groqFailure: unknown = null;

    for (let step = 0; step < MAX_MODEL_STEPS; step++) {
      if (turnSignal.aborted) {
        stopped = true;
        break;
      }
      const callSignal = combineSignals(turnSignal, MODEL_TIMEOUT_MS);
      let result;
      try {
        const request = {
          system: systemPrompt,
          messages: modelMessages,
          tools: aiTools,
          abortSignal: callSignal,
        };
        result = fallback
          ? streamText({ ...fallback, ...request })
          : streamText({ ...groqChatSettings, ...request });
      } catch (error) {
        if (context.signal.aborted) return;
        const mapped = classifyModelError(error);
        await failTurn(context, mapped.code, mapped.message, mapped);
        return;
      }

      let stepText = "";
      const toolCalls: {
        toolCallId: string;
        toolName: string;
        input: unknown;
        providerOptions?: ToolCallPart["providerOptions"];
      }[] = [];
      const toolInputErrors: { toolCallId: string; toolName: string }[] = [];
      let streamError: unknown = null;

      try {
        for await (const part of result.fullStream) {
          if (part.type === "text-delta") {
            stepText += part.text;
            if (part.text.length > 0) {
              emitText(context, part.text);
            }
          } else if (part.type === "tool-call") {
            toolCalls.push({
              toolCallId: part.toolCallId,
              toolName: part.toolName,
              input: part.input,
              // Gemini requires its call signatures back on the next step.
              ...(part.providerMetadata ? { providerOptions: part.providerMetadata } : {}),
            });
          } else if (part.type === "tool-error") {
            const errorPart = part as unknown as { toolCallId?: string; toolName?: string };
            toolInputErrors.push({
              toolCallId: asString(errorPart.toolCallId),
              toolName: asString(errorPart.toolName) || "unknown",
            });
          } else if (part.type === "error") {
            streamError = part.error;
          }
        }
      } catch (error) {
        streamError = error;
      }
      if (
        streamError &&
        !fallback &&
        !turnSignal.aborted &&
        stepText.length === 0 &&
        toolCalls.length === 0 &&
        toolInputErrors.length === 0
      ) {
        // Nothing was shown or executed, so this step can run once more on the
        // second provider, which then keeps the rest of the turn.
        fallback = geminiFallbackSettings();
        if (fallback) {
          groqFailure = streamError;
          console.warn("Genie switched to the fallback model", {
            code: classifyModelError(streamError).code,
          });
          await Promise.resolve(result.usage).catch(() => {});
          step -= 1;
          continue;
        }
      }
      context.usage.modelCalls += 1;
      if (fallback) context.usage.fallbackModelCalls += 1;
      try {
        const usage = await result.usage;
        if (usage?.inputTokens == null || usage.outputTokens == null) {
          context.usage.incomplete = true;
        } else {
          context.usage.inputTokens += usage.inputTokens;
          context.usage.outputTokens += usage.outputTokens;
          context.usage.totalTokens += usage.totalTokens ?? (usage.inputTokens + usage.outputTokens);
        }
      } catch {
        // Never report a partial sum as the cost of the entire turn.
        context.usage.incomplete = true;
      }
      if (stepText.trim().length > 0) {
        assistantText = assistantText ? `${assistantText}\n${stepText.trim()}` : stepText.trim();
      }
      if (streamError) {
        if (context.signal.aborted) {
          return;
        }
        // Groq's reason and retry time apply only when neither provider answered.
        const unanswered = stepText.length === 0 && toolCalls.length === 0;
        const mapped = classifyModelError((unanswered && groqFailure) || streamError);
        if (verifiedFallback && assistantText.trim().length === 0) {
          emitText(context, verifiedFallback);
        }
        await failTurn(context, mapped.code, mapped.message, mapped);
        return;
      }
      if (toolCalls.length === 0 && toolInputErrors.length === 0) {
        break;
      }

      const assistantParts: Array<
        | { type: "text"; text: string }
        | ToolCallPart
      > = [];
      if (stepText.length > 0) {
        assistantParts.push({ type: "text", text: stepText });
      }
      for (const call of toolCalls) {
        assistantParts.push({
          type: "tool-call",
          toolCallId: call.toolCallId,
          toolName: call.toolName,
          input: call.input,
          ...(call.providerOptions ? { providerOptions: call.providerOptions } : {}),
        });
      }
      if (assistantParts.length > 0) {
        modelMessages.push({ role: "assistant", content: assistantParts });
      }

      const resultParts: {
        type: "tool-result";
        toolCallId: string;
        toolName: string;
        output: { type: "text"; value: string };
      }[] = [];

      for (const inputError of toolInputErrors) {
        context.emit({ type: "tool_finish", tool: inputError.toolName.slice(0, 64), ok: false });
        resultParts.push({
          type: "tool-result",
          toolCallId: inputError.toolCallId,
          toolName: inputError.toolName,
          output: {
            type: "text",
            value: JSON.stringify({
              error: { code: "validation_error", message: "Check the tool arguments." },
            }),
          },
        });
      }

      let previewRequested = false;
      let addFailed = toolInputErrors.length > 0;
      // Append the preview as an ordinary matched call, so its result, events
      // and approval gate use the same path as a call made by the model.
      const queuePreview = (call: { toolCallId: string }) => {
        if (!previewRequested || addFailed || call !== toolCalls.at(-1)) return;
        previewRequested = false;
        const preview = { toolCallId: `${call.toolCallId}-preview`, toolName: "preview_order", input: {} };
        toolCalls.push(preview);
        assistantParts.push({ type: "tool-call", ...preview });
      };

      for (const call of toolCalls) {
        const definition = MODEL_TOOL_DEFINITIONS[call.toolName as ModelToolName];
        if (!definition) {
          context.emit({ type: "tool_finish", tool: call.toolName.slice(0, 64), ok: false });
          resultParts.push({
            type: "tool-result",
            toolCallId: call.toolCallId,
            toolName: call.toolName,
            output: {
              type: "text",
              value: JSON.stringify({
                error: { code: "unknown_tool", message: "Tool is not available." },
              }),
            },
          });
          continue;
        }
        context.emit({ type: "tool_start", tool: call.toolName });
        const parsedArgs = definition.schema.safeParse(stripNullValues(call.input));
        if (!parsedArgs.success) {
          if (call.toolName === "add_to_cart") addFailed = true;
          context.emit({ type: "tool_finish", tool: call.toolName, ok: false });
          resultParts.push({
            type: "tool-result",
            toolCallId: call.toolCallId,
            toolName: call.toolName,
            output: {
              type: "text",
              value: JSON.stringify({
                error: { code: "validation_error", message: "Check the tool arguments." },
              }),
            },
          });
          continue;
        }
        let args = parsedArgs.data as unknown as Record<string, unknown>;

        if (call.toolName === "add_to_cart" && isSuggestionOnly(message)) {
          addFailed = true;
          lookedForFood = true;
          context.emit({ type: "tool_finish", tool: "add_to_cart", ok: false });
          resultParts.push({
            type: "tool-result",
            toolCallId: call.toolCallId,
            toolName: "add_to_cart",
            output: {
              type: "text",
              value: JSON.stringify({
                error: {
                  code: "suggestions_only",
                  message:
                    "The customer asked only for suggestions, so the cart was not changed. Reply with up to three options and let them choose.",
                },
              }),
            },
          });
          continue;
        }

        // The customer asked for food that was not added. Previewing the old
        // cart would hide that, so the model must explain it instead.
        if (
          call.toolName === "preview_order" &&
          lookedForFood &&
          !cartChanged &&
          !CHECKOUT_REQUEST.test(message)
        ) {
          context.emit({ type: "tool_finish", tool: "preview_order", ok: false });
          resultParts.push({
            type: "tool-result",
            toolCallId: call.toolCallId,
            toolName: "preview_order",
            output: {
              type: "text",
              value: JSON.stringify({
                error: {
                  code: "nothing_added",
                  message:
                    "Nothing was added for this request, so do not preview the unchanged cart. Tell the customer what is unavailable and list real options.",
                },
              }),
            },
          });
          continue;
        }

        // Keep the first model context small. Other MCP clients keep their
        // original defaults, and explicit page sizes remain available.
        if (args.page_size === undefined && (call.toolName === "search_restaurants" || call.toolName === "get_menu")) {
          args = { ...args, page_size: call.toolName === "search_restaurants" ? 3 : 8 };
        }
        if (call.toolName === "cancel_order") {
          const orderId = asString(args.order_id);
          if (cancellationId !== orderId.toLowerCase()) {
            context.emit({ type: "tool_finish", tool: "cancel_order", ok: false });
            resultParts.push({
              type: "tool-result",
              toolCallId: call.toolCallId,
              toolName: "cancel_order",
              output: {
                type: "text",
                value: JSON.stringify({
                  error: {
                    code: "clarification_required",
                    message: "Ask the user to type Cancel order followed by the full order ID.",
                  },
                }),
              },
            });
            continue;
          }
        }
        if (call.toolName === "add_to_cart") {
          const { preview_next: previewNext, ...cartArgs } = args;
          args = cartArgs;
          if (previewNext === true) previewRequested = true;
        }
        if (call.toolName === "add_to_cart" && typeof args.idempotency_key !== "string") {
          args = {
            ...args,
            idempotency_key: makeIdempotencyKey(context.messageId, call.toolCallId),
          };
        }

        const cacheKey = `${call.toolName}:${JSON.stringify(args)}`;
        const cached = READ_ONLY_MODEL_TOOLS.has(call.toolName) ? readCache.get(cacheKey) : undefined;
        let outcome: Awaited<ReturnType<McpClientHandle["callTool"]>>;
        if (cached) {
          outcome = cached;
        } else {
          outcome = await mcp.callTool(call.toolName, args, {
            signal: turnSignal,
            timeoutMs: TOOL_TIMEOUT_MS,
          });
          context.usage.toolCalls += 1;
          if (outcome.ok && READ_ONLY_MODEL_TOOLS.has(call.toolName)) {
            readCache.set(cacheKey, outcome);
          }
          // Request-local invalidation after mutations. Never share this cache
          // across requests or users.
          if (outcome.ok && call.toolName === "add_to_cart") {
            for (const key of [...readCache.keys()]) {
              if (key.startsWith("view_cart:")) readCache.delete(key);
            }
          }
          if (outcome.ok && call.toolName === "cancel_order") {
            for (const key of [...readCache.keys()]) {
              if (key.startsWith("track_order:") || key.startsWith("view_cart:")) readCache.delete(key);
            }
          }
        }

        if (!outcome.ok) {
          if (call.toolName === "add_to_cart") addFailed = lookedForFood = true;
          context.emit({ type: "tool_finish", tool: call.toolName, ok: false });
          resultParts.push({
            type: "tool-result",
            toolCallId: call.toolCallId,
            toolName: call.toolName,
            output: {
              type: "text",
              value: JSON.stringify({
                error: {
                  code: outcome.code,
                  message: outcome.message,
                  ...(outcome.details ? { details: outcome.details } : {}),
                },
              }),
            },
          });
          continue;
        }

        const data = outcome.data;
        if (call.toolName === "add_to_cart") cartChanged = true;
        if (call.toolName === "search_restaurants" || call.toolName === "get_menu") {
          lookedForFood = true;
          const found = call.toolName === "get_menu" ? data.dishes : data.results;
          if (missingFood === null && typeof args.q === "string" && Array.isArray(found) && found.length === 0) {
            missingFood = args.q.trim();
          }
        }
        if (call.toolName === "add_to_cart" || call.toolName === "view_cart") {
          const summary = toCartSummary(data.cart);
          if (summary) {
            context.emit({ type: "cart_summary", cart: summary });
          }
        }

        if (call.toolName === "preview_order") {
          const previewResult = toPreview(data);
          if (!previewResult) {
            context.emit({ type: "tool_finish", tool: "preview_order", ok: false });
            resultParts.push({
              type: "tool-result",
              toolCallId: call.toolCallId,
              toolName: "preview_order",
              output: {
                type: "text",
                value: JSON.stringify({
                  error: { code: "tool_error", message: "The preview could not be read." },
                }),
              },
            });
            continue;
          }
          const saved = await savePendingAction(context.supabase, {
            conversationId: context.conversationId,
            kind: "order_approval",
            confirmationId: previewResult.confirmationId,
            totalInr: previewResult.preview.total_inr,
            summary: previewResult.preview as unknown as Record<string, unknown>,
          });
          context.emit({ type: "tool_finish", tool: "preview_order", ok: true });
          if (!saved.ok) {
            stopped = true;
            await failTurn(
              context,
              "chat_unavailable",
              "Could not save the order preview. Please try again.",
              { emitText: true },
            );
            return;
          }
          const items = previewResult.preview.items.map((item) => item.name);
          const wanted = missingFood?.toLowerCase().replace(/s$/, "");
          if (wanted && stepText.trim().length === 0 && !items.some((name) => name.toLowerCase().includes(wanted))) {
            const note = `I could not find “${missingFood}”, so this preview shows ${items.join(", ")} instead. Say no if you would like something else.`;
            emitText(context, note);
            assistantText = assistantText ? `${assistantText}\n${note}` : note;
          }
          context.emit({ type: "preview", preview: previewResult.preview });
          const question = orderApprovalQuestion(previewResult.preview.total_inr);
          context.emit({
            type: "approval_required",
            kind: "order",
            total_inr: previewResult.preview.total_inr,
            question,
          });
          assistantText = assistantText ? `${assistantText}\n${question}` : question;
          stopped = true;
          break;
        }

        if (call.toolName === "track_order") {
          const order = toOrderStatus(data);
          if (order) {
            context.emit({ type: "order_status", order });
          }
        }
        if (call.toolName === "cancel_order") {
          const order = toOrderStatus(data.order);
          if (order) {
            context.emit({ type: "order_status", order });
          }
        }

        context.emit({ type: "tool_finish", tool: call.toolName, ok: true });
        const fallback = buildVerifiedFallback(call.toolName, data);
        if (fallback) verifiedFallback = fallback;
        const serialized = JSON.stringify(projectToolResultForModel(call.toolName, data, cartRestaurantId));
        resultParts.push({
          type: "tool-result",
          toolCallId: call.toolCallId,
          toolName: call.toolName,
          output: {
            type: "text",
            value:
              serialized.length > MAX_TOOL_RESULT_CHARS
                ? `${serialized.slice(0, MAX_TOOL_RESULT_CHARS)}\n[truncated]`
                : serialized,
          },
        });
        queuePreview(call);
      }

      if (stopped) break;
      if (resultParts.length === 0) break;
      modelMessages.push({ role: "tool", content: resultParts });
    }

    if (turnSignal.aborted) {
      // Request cancelled: do not save a half-finished or fallback reply.
      return;
    }
    const finalText =
      assistantText.trim().length > 0
        ? assistantText.trim()
        : "I could not find a safe answer for that. Please try rephrasing.";
    await saveAssistant(context, finalText);
    emitEnd(context);
  } finally {
    await (await toolsReady.catch(() => null))?.client.close();
  }
}

export async function runChatTurn(input: {
  supabase: SupabaseClient;
  userId: string;
  accessToken: string;
  endpoint: URL;
  conversationId: string;
  messageId: string;
  message: string;
  signal: AbortSignal;
  emit: (event: ChatEvent) => void;
}): Promise<void> {
  const context: RunContext = {
    supabase: input.supabase,
    userId: input.userId,
    accessToken: input.accessToken,
    endpoint: input.endpoint,
    conversationId: input.conversationId,
    messageId: input.messageId,
    signal: input.signal,
    emit: input.emit,
    usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, toolCalls: 0, modelCalls: 0, fallbackModelCalls: 0 },
    startedAt: Date.now(),
  };

  const approval = isExplicitApproval(input.message);
  if (approval) {
    const claimed = await claimPendingAction(context.supabase, context.conversationId);
    if (!claimed.ok) {
      await failTurn(context, "chat_unavailable", "Chat is not available right now. Try again.", {
        emitText: true,
      });
      return;
    }
    if (claimed.data) {
      await runApprovalTurn(context, claimed.data);
      return;
    }
    // Unsolicited yes with no pending preview falls through to the model,
    // which has no placement tool.
  }

  await runModelTurn(context, input.message, !approval);
}
