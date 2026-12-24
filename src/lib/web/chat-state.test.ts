import { describe, expect, it } from "vitest";
import { parseChatEventLine, type ChatEvent } from "@/lib/chat/events";
import {
  blocksDraftRestore,
  chatReducer,
  draftAfterInterruptedTurn,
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
    expect(assistant.retryable).toBe(false);
    expect(duplicate.lastTurn).toEqual({ messageId: "client:msg-1", text: "No, not yet" });
  });

  it("does not retry an in-flight message under a new ID after a transport conflict", () => {
    const state = chatReducer(send(initialChatState), {
      type: "stream_failed",
      code: "duplicate_in_progress",
      message: "Already processing",
    });
    expect(state.messages[1].retryable).toBe(false);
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

    state = chatReducer(state, {
      type: "retry",
      assistantMessageId: "assistant:2",
      messageId: "client:msg-2",
    });
    expect(state.messages.map((message) => message.id)).toEqual(["user:1", "assistant:2"]);
    expect(state.messages[1]).toMatchObject({ streaming: true, cancelled: false, text: "" });
    expect(state.lastTurn).toEqual({ messageId: "client:msg-2", text: "Find dinner" });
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
    state = chatReducer(failure, {
      type: "retry",
      assistantMessageId: "assistant:3",
      messageId: "client:msg-3",
    });
    expect(state.messages.map((message) => message.id)).toEqual(["user:1", "assistant:3"]);
    expect(state.lastTurn).toEqual({ messageId: "client:msg-3", text: "Find dinner" });
  });

  it("closes an open stream that ends without an end event", () => {
    const state = send(initialChatState);
    const closed = chatReducer(state, { type: "stream_closed" });
    expect(closed.activeAssistantId).toBeNull();
    expect(closed.messages[1].streaming).toBe(false);
    expect(chatReducer(closed, { type: "stream_closed" })).toBe(closed);
  });

  it("marks safe provider failures retryable without duplicate text and blocks retry after mutations", () => {
    let state = send(initialChatState);
    state = apply(state, {
      type: "error",
      code: "model_rate_limited",
      message: "The assistant is busy right now. Please try again in about 12 seconds.",
      retry_after_seconds: 12,
    });
    expect(state.messages[1]).toMatchObject({
      text: "",
      retryable: true,
      notice: {
        code: "model_rate_limited",
        message: "The assistant is busy right now. Please try again in about 12 seconds.",
        retryAfterSeconds: 12,
      },
    });

    // A read-only search that completed before the failure may still retry.
    let searched = send(initialChatState);
    searched = apply(searched, { type: "tool_start", tool: "search_restaurants" });
    searched = apply(searched, { type: "tool_finish", tool: "search_restaurants", ok: true });
    searched = apply(searched, {
      type: "error",
      code: "model_rate_limited",
      message: "The assistant is busy right now. Please try again in a moment.",
    });
    expect(searched.messages[1].retryable).toBe(true);

    // Any cart/preview/order mutation or attempted mutation blocks retry.
    let mutated = send(initialChatState);
    mutated = apply(mutated, { type: "tool_start", tool: "add_to_cart" });
    mutated = apply(mutated, { type: "tool_finish", tool: "add_to_cart", ok: true });
    mutated = apply(mutated, {
      type: "error",
      code: "model_rate_limited",
      message: "The assistant is busy right now. Please try again in a moment.",
    });
    expect(mutated.messages[1].retryable).toBe(false);
    const unchanged = chatReducer(mutated, {
      type: "retry",
      assistantMessageId: "assistant:9",
      messageId: "client:msg-9",
    });
    expect(unchanged).toBe(mutated);

    let timedOutMutation = send(initialChatState);
    timedOutMutation = apply(timedOutMutation, { type: "tool_start", tool: "cancel_order" });
    timedOutMutation = apply(timedOutMutation, { type: "tool_finish", tool: "cancel_order", ok: false });
    timedOutMutation = apply(timedOutMutation, {
      type: "error",
      code: "model_timeout",
      message: "The assistant took too long. Please try again.",
    });
    expect(timedOutMutation.messages[1].retryable).toBe(false);
  });

  it("keeps a safe retry after the error stream ends with an end event", () => {
    let state = send(initialChatState);
    state = apply(state, {
      type: "error",
      code: "model_rate_limited",
      message: "The assistant is busy right now. Please try again in about 10 seconds.",
      retry_after_seconds: 10,
    });
    state = apply(state, {
      type: "end",
      conversation_id: CONVERSATION_ID,
      usage: { tool_calls: 0, model_calls: 1 },
      duration_ms: 40,
    });
    expect(state.activeAssistantId).toBeNull();
    expect(state.messages[1]).toMatchObject({
      streaming: false,
      retryable: true,
      notice: { code: "model_rate_limited" },
    });
    const retried = chatReducer(state, {
      type: "retry",
      assistantMessageId: "assistant:2",
      messageId: "client:msg-2",
    });
    expect(retried.activeAssistantId).toBe("assistant:2");
    expect(retried.messages.at(-1)).toMatchObject({ streaming: true, retryable: false });
  });

  it("keeps retry blocked after a mutation even when the stream ends normally", () => {
    let state = send(initialChatState);
    state = apply(state, { type: "tool_start", tool: "add_to_cart" });
    state = apply(state, { type: "tool_finish", tool: "add_to_cart", ok: true });
    state = apply(state, {
      type: "error",
      code: "model_rate_limited",
      message: "The assistant is busy right now. Please try again in about 10 seconds.",
    });
    state = apply(state, {
      type: "end",
      conversation_id: CONVERSATION_ID,
      usage: { tool_calls: 1, model_calls: 1 },
      duration_ms: 80,
    });
    expect(state.messages[1].retryable).toBe(false);
    expect(
      chatReducer(state, {
        type: "retry",
        assistantMessageId: "assistant:2",
        messageId: "client:msg-2",
      }),
    ).toBe(state);
  });

  it("does not prefill an attempted cart mutation or a duplicate request", () => {
    expect(blocksDraftRestore(event({ type: "tool_start", tool: "add_to_cart" }))).toBe(true);
    expect(blocksDraftRestore(event({ type: "tool_finish", tool: "cancel_order", ok: false }))).toBe(true);
    expect(blocksDraftRestore(event({ type: "error", code: "duplicate_in_progress", message: "Busy" }))).toBe(true);
    expect(blocksDraftRestore(event({ type: "tool_start", tool: "search_restaurants" }))).toBe(false);
  });

  it("restores a failed draft only when the customer has not typed a new one", () => {
    expect(draftAfterInterruptedTurn("", "Budget ₹300 mein accha dinner suggest karo")).toBe(
      "Budget ₹300 mein accha dinner suggest karo",
    );
    expect(draftAfterInterruptedTurn("   ", "Budget ₹300 mein accha dinner suggest karo")).toBe(
      "Budget ₹300 mein accha dinner suggest karo",
    );
    expect(draftAfterInterruptedTurn("Something new", "Old message")).toBe("Something new");
  });

  it("does not offer retry for an auth configuration error", () => {
    let state = send(initialChatState);
    state = apply(state, {
      type: "error",
      code: "model_auth_error",
      message: "Genie is not configured correctly right now. Please try again later.",
    });
    expect(state.messages[1].retryable).toBe(false);
  });

  it("returns to the initial state on reset", () => {
    const state = send(initialChatState);
    expect(chatReducer(state, { type: "reset" })).toEqual(initialChatState);
  });
});
