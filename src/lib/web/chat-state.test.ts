import { describe, expect, it } from "vitest";
import { parseChatEventLine, type ChatEvent } from "@/lib/chat/events";
import {
  chatReducer,
  initialChatState,
  type ChatState,
} from "./chat-state";

function event(value: unknown): ChatEvent {
  const parsed = parseChatEventLine(JSON.stringify(value));
  if (!parsed) throw new Error(`Invalid test event: ${JSON.stringify(value)}`);
  return parsed;
}

const CONVERSATION_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function send(state: ChatState, text = "Find dinner"): ChatState {
  return chatReducer(state, {
    type: "send",
    messageId: "client:msg-1",
    userMessageId: "user:1",
    assistantMessageId: "assistant:1",
    text,
  });
}

function apply(state: ChatState, value: unknown): ChatState {
  return chatReducer(state, { type: "event", event: event(value) });
}

describe("chat reducer", () => {
  it("adds the user message and a streaming assistant placeholder", () => {
    const state = send(initialChatState);
    expect(state.messages).toHaveLength(2);
    expect(state.messages[0]).toMatchObject({ role: "user", text: "Find dinner" });
    expect(state.messages[1]).toMatchObject({ role: "assistant", streaming: true, text: "" });
    expect(state.activeAssistantId).toBe("assistant:1");
    expect(state.lastTurn).toEqual({ messageId: "client:msg-1", text: "Find dinner" });
  });

  it("collects text, tool traces, cart, preview, approval and order events", () => {
    let state = send(initialChatState);
    state = apply(state, { type: "conversation", conversation_id: CONVERSATION_ID });
    state = apply(state, { type: "text_delta", text: "Here " });
    state = apply(state, { type: "text_delta", text: "you go." });
    state = apply(state, { type: "tool_start", tool: "view_cart" });
    state = apply(state, { type: "tool_finish", tool: "view_cart", ok: true });
    state = apply(state, { type: "tool_start", tool: "place_order" });
    state = apply(state, { type: "tool_finish", tool: "place_order", ok: false });
    state = apply(state, {
      type: "cart_summary",
      cart: {
        version: 2,
        restaurant: { id: "R001", name: "Dosa Corner" },
        items: [{ dish_id: "D0001", name: "Masala Dosa", quantity: 1, unit_price_inr: 180, line_total_inr: 180 }],
        total_units: 1,
        total_inr: 180,
        currency: "INR",
        all_items_safe: true,
        warnings: [],
      },
    });
    state = apply(state, {
      type: "preview",
      preview: {
        restaurant: { id: "R001", name: "Dosa Corner" },
        items: [{ dish_id: "D0001", name: "Masala Dosa", quantity: 1, unit_price_inr: 180, line_total_inr: 180 }],
        subtotal_inr: 180,
        total_inr: 180,
        currency: "INR",
        estimated_delivery: {
          eta_minutes: 28,
          prep_minutes: 12,
          travel_minutes: 16,
          distance_km: 4.2,
          approximate: true,
        },
        warnings: [],
        approval: { required: false, threshold_inr: 2000 },
      },
    });
    state = apply(state, {
      type: "approval_required",
      kind: "order",
      total_inr: 180,
      question: 'Your order total is ₹180. Reply "yes" to place this order.',
    });

    const assistant = state.messages[1];
    expect(state.conversationId).toBe(CONVERSATION_ID);
    expect(assistant.text).toBe("Here you go.");
    expect(assistant.tools).toEqual([
      { tool: "view_cart", status: "done" },
      { tool: "place_order", status: "failed" },
    ]);
    expect(assistant.cart).toMatchObject({ total_inr: 180, total_units: 1 });
    expect(assistant.preview).toMatchObject({ status: "pending" });
    expect(assistant.preview?.data.estimated_delivery.eta_minutes).toBe(28);
    expect(assistant.approval).toEqual({
      kind: "order",
      totalInr: 180,
      question: 'Your order total is ₹180. Reply "yes" to place this order.',
    });
    expect(state.pendingApproval).toEqual({
      messageId: "assistant:1",
      kind: "order",
      totalInr: 180,
      question: 'Your order total is ₹180. Reply "yes" to place this order.',
    });

    const order = {
      id: "22222222-2222-4222-8222-222222222222",
      restaurant: { id: "R001", name: "Dosa Corner" },
      status: "PLACED",
      total_units: 1,
      total_inr: 180,
      currency: "INR",
      high_value: false,
      second_approval_used: false,
      estimated_delivery: { eta_minutes: 28 },
      timeline: {
        placed_at: "2026-12-21T10:00:00.000Z",
        accepted_at: "2026-12-21T10:02:00.000Z",
        preparing_at: "2026-12-21T10:05:00.000Z",
        out_for_delivery_at: "2026-12-21T10:15:00.000Z",
        delivered_at: "2026-12-21T10:30:00.000Z",
        cancelled_at: null,
        next_transition_at: "2026-12-21T10:02:00.000Z",
      },
      items: [{ dish_id: "D0001", name: "Masala Dosa", quantity: 1, line_total_inr: 180 }],
    };
    state = apply(state, { type: "order_status", order });
    state = apply(state, { type: "order_status", order: { ...order, status: "ACCEPTED" } });
    state = apply(state, {
      type: "end",
      conversation_id: CONVERSATION_ID,
      usage: { input_tokens: 10, output_tokens: 20, total_tokens: 30, tool_calls: 2, model_calls: 2 },
      duration_ms: 500,
    });

    const done = state.messages[1];
    expect(done.orders).toHaveLength(1);
    expect(done.orders[0].status).toBe("ACCEPTED");
    expect(done.preview?.status).toBe("approved");
    expect(done.streaming).toBe(false);
    expect(done.usage).toEqual({
      inputTokens: 10,
      outputTokens: 20,
      totalTokens: 30,
      toolCalls: 2,
      modelCalls: 2,
    });
    expect(state.activeAssistantId).toBeNull();
    // The pending approval stays visible after the stream ends.
    expect(state.pendingApproval?.messageId).toBe("assistant:1");

    // Late events after the stream ended are ignored.
    const late = apply(state, { type: "text_delta", text: "late" });
    expect(late.messages[1].text).toBe("Here you go.");
  });

  it("clears pending approval on a new message and handles duplicate notices", () => {
    let state = send(initialChatState);
    state = apply(state, {
      type: "approval_required",
      kind: "order",
      total_inr: 180,
      question: "Confirm?",
    });
    expect(state.pendingApproval).not.toBeNull();
    state = send(state, "No, not yet");
    expect(state.pendingApproval).toBeNull();
    expect(state.messages).toHaveLength(4);

    const duplicate = apply(state, {
      type: "error",
      code: "duplicate_in_progress",
      message: "This message is already being processed.",
    });
    const assistant = duplicate.messages[3];
    expect(assistant.notice?.message).toBe("This message is already being processed.");
    expect(assistant.retryable).toBe(true);
    expect(duplicate.lastTurn).toEqual({ messageId: "client:msg-1", text: "No, not yet" });
  });

  it("keeps cancelled streams retryable and reuses the turn on retry", () => {
    let state = send(initialChatState);
    state = apply(state, { type: "text_delta", text: "Half a rep" });
    state = chatReducer(state, { type: "cancelled" });
    expect(state.activeAssistantId).toBeNull();
    expect(state.messages[1]).toMatchObject({
      streaming: false,
      cancelled: true,
      retryable: true,
      text: "Half a rep",
    });

    state = chatReducer(state, { type: "retry", assistantMessageId: "assistant:2" });
    expect(state.messages.map((message) => message.id)).toEqual(["user:1", "assistant:2"]);
    expect(state.messages[1]).toMatchObject({ streaming: true, cancelled: false, text: "" });
    expect(state.lastTurn).toEqual({ messageId: "client:msg-1", text: "Find dinner" });
    expect(state.activeAssistantId).toBe("assistant:2");
  });

  it("records transport failures with a retry path", () => {
    let state = send(initialChatState);
    const failure = chatReducer(state, {
      type: "stream_failed",
      code: "stream_interrupted",
      message: "The reply was interrupted. Try again.",
    });
    expect(failure.activeAssistantId).toBeNull();
    expect(failure.messages[1]).toMatchObject({
      streaming: false,
      retryable: true,
      notice: {
        code: "stream_interrupted",
        message: "The reply was interrupted. Try again.",
      },
    });
    state = chatReducer(failure, { type: "retry", assistantMessageId: "assistant:3" });
    expect(state.messages.map((message) => message.id)).toEqual(["user:1", "assistant:3"]);
  });

  it("closes an open stream that ends without an end event", () => {
    const state = send(initialChatState);
    const closed = chatReducer(state, { type: "stream_closed" });
    expect(closed.activeAssistantId).toBeNull();
    expect(closed.messages[1].streaming).toBe(false);
    expect(chatReducer(closed, { type: "stream_closed" })).toBe(closed);
  });

  it("returns to the initial state on reset", () => {
    const state = send(initialChatState);
    expect(chatReducer(state, { type: "reset" })).toEqual(initialChatState);
  });
});
