import type {
  CartSummaryEventData,
  ChatEvent,
  OrderStatusEventData,
  PreviewEventData,
} from "@/lib/chat/events";

// Pure chat UI state for the Task 07 streaming event contract. The reducer
// only uses sanitized events; tokens, handles and raw tool payloads never
// appear here.

export type ChatToolTrace = { tool: string; status: "running" | "done" | "failed" };

export type ChatPreview = {
  data: PreviewEventData;
  status: "pending" | "approved";
};

export type ChatApproval = {
  kind: "order" | "high_value";
  totalInr: number;
  question: string;
};

export type ChatUsage = {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  toolCalls: number;
  modelCalls: number;
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  tools: ChatToolTrace[];
  cart: CartSummaryEventData | null;
  preview: ChatPreview | null;
  approval: ChatApproval | null;
  orders: OrderStatusEventData[];
  notice: { code: string; message: string; retryAfterSeconds?: number } | null;
  streaming: boolean;
  cancelled: boolean;
  retryable: boolean;
  usage: ChatUsage | null;
};

export type PendingApproval = {
  messageId: string;
  kind: "order" | "high_value";
  totalInr: number;
  question: string;
};

export type LastTurn = { messageId: string; text: string };

export type ChatState = {
  conversationId: string | null;
  messages: ChatMessage[];
  activeAssistantId: string | null;
  pendingApproval: PendingApproval | null;
  lastTurn: LastTurn | null;
};

export type ChatAction =
  | {
      type: "send";
      messageId: string;
      userMessageId: string;
      assistantMessageId: string;
      text: string;
    }
  | { type: "retry"; assistantMessageId: string; messageId: string }
  | { type: "event"; event: ChatEvent }
  | { type: "stream_failed"; code?: string; message: string }
  | { type: "stream_closed" }
  | { type: "cancelled" }
  | { type: "reset" };

export const initialChatState: ChatState = {
  conversationId: null,
  messages: [],
  activeAssistantId: null,
  pendingApproval: null,
  lastTurn: null,
};

function newAssistantMessage(id: string, streaming: boolean): ChatMessage {
  return {
    id,
    role: "assistant",
    text: "",
    tools: [],
    cart: null,
    preview: null,
    approval: null,
    orders: [],
    notice: null,
    streaming,
    cancelled: false,
    retryable: false,
    usage: null,
  };
}

// A retry is offered only for failures that happened before any mutating
// tool attempt. Read-only searches may be repeated; cart, preview or order
// side effects are never replayed automatically or by a retry button.
const RETRYABLE_ERROR_CODES = new Set([
  "model_rate_limited",
  "model_unavailable",
  "model_timeout",
  "chat_unavailable",
  "mcp_unavailable",
  "stream_failed",
]);

const READ_ONLY_RETRY_TOOLS = new Set([
  "search_restaurants",
  "get_menu",
  "view_cart",
  "track_order",
]);

// Do not prefill a command which might already have taken effect.
export function blocksDraftRestore(event: ChatEvent): boolean {
  if (event.type === "tool_start" || event.type === "tool_finish") {
    return !READ_ONLY_RETRY_TOOLS.has(event.tool);
  }
  return event.type === "cart_summary" || event.type === "preview" ||
    event.type === "approval_required" || event.type === "order_status" ||
    (event.type === "error" && event.code === "duplicate_in_progress");
}

export function canSafelyRetry(message: ChatMessage): boolean {
  if (message.cart || message.preview || message.approval || message.orders.length > 0) {
    return false;
  }
  return !message.tools.some((trace) => !READ_ONLY_RETRY_TOOLS.has(trace.tool));
}

export function newClientId(prefix: string): string {
  const random =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}:${random}`;
}

function updateActive(
  state: ChatState,
  updater: (message: ChatMessage) => ChatMessage,
): ChatState {
  if (!state.activeAssistantId) return state;
  let changed = false;
  const messages = state.messages.map((message) => {
    if (message.id !== state.activeAssistantId) return message;
    changed = true;
    return updater(message);
  });
  return changed ? { ...state, messages } : state;
}

function applyEvent(state: ChatState, event: ChatEvent): ChatState {
  if (event.type === "conversation") {
    return { ...state, conversationId: event.conversation_id };
  }
  if (event.type === "end") {
    // An error event may be followed by end in the same stream. Keep any
    // retryability decided by that error so the retry control survives close.
    const next = updateActive(state, (message) => ({
      ...message,
      streaming: false,
      usage: {
        ...(event.usage.input_tokens !== undefined ? { inputTokens: event.usage.input_tokens } : {}),
        ...(event.usage.output_tokens !== undefined ? { outputTokens: event.usage.output_tokens } : {}),
        ...(event.usage.total_tokens !== undefined ? { totalTokens: event.usage.total_tokens } : {}),
        toolCalls: event.usage.tool_calls,
        modelCalls: event.usage.model_calls,
      },
    }));
    return { ...next, conversationId: event.conversation_id, activeAssistantId: null };
  }
  if (!state.activeAssistantId) return state;

  switch (event.type) {
    case "text_delta":
      return updateActive(state, (message) => ({
        ...message,
        text: message.text + event.text,
      }));
    case "tool_start":
      return updateActive(state, (message) => ({
        ...message,
        tools: [...message.tools, { tool: event.tool, status: "running" }],
      }));
    case "tool_finish":
      return updateActive(state, (message) => {
        const status = event.ok ? "done" : "failed";
        let matched = false;
        const tools = [...message.tools];
        for (let index = tools.length - 1; index >= 0; index -= 1) {
          if (tools[index].tool === event.tool && tools[index].status === "running") {
            tools[index] = { tool: event.tool, status };
            matched = true;
            break;
          }
        }
        if (!matched) tools.push({ tool: event.tool, status });
        return { ...message, tools };
      });
    case "cart_summary":
      return updateActive(state, (message) => ({ ...message, cart: event.cart }));
    case "preview":
      return updateActive(state, (message) => ({
        ...message,
        preview: { data: event.preview, status: "pending" },
      }));
    case "approval_required": {
      const approval: PendingApproval = {
        messageId: state.activeAssistantId,
        kind: event.kind,
        totalInr: event.total_inr,
        question: event.question,
      };
      const next = updateActive(state, (message) => ({
        ...message,
        approval: { kind: event.kind, totalInr: event.total_inr, question: event.question },
      }));
      return { ...next, pendingApproval: approval };
    }
    case "order_status":
      return updateActive(state, (message) => {
        const existing = message.orders.findIndex((order) => order.id === event.order.id);
        const orders =
          existing >= 0
            ? message.orders.map((order, index) => (index === existing ? event.order : order))
            : [...message.orders, event.order];
        return {
          ...message,
          orders,
          preview: message.preview ? { ...message.preview, status: "approved" } : null,
        };
      });
    case "error":
      return updateActive(state, (message) => ({
        ...message,
        notice: {
          code: event.code,
          message: event.message,
          ...(event.retry_after_seconds !== undefined
            ? { retryAfterSeconds: event.retry_after_seconds }
            : {}),
        },
        retryable:
          RETRYABLE_ERROR_CODES.has(event.code) && canSafelyRetry(message),
      }));
  }
}

// Restore the failed or stopped message only when the customer has not
// already typed a new draft while the reply was in flight.
export function draftAfterInterruptedTurn(currentDraft: string, sentText: string): string {
  return currentDraft.trim().length === 0 ? sentText : currentDraft;
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case "reset":
      return initialChatState;
    case "send": {
      const user: ChatMessage = {
        id: action.userMessageId,
        role: "user",
        text: action.text,
        tools: [],
        cart: null,
        preview: null,
        approval: null,
        orders: [],
        notice: null,
        streaming: false,
        cancelled: false,
        retryable: false,
        usage: null,
      };
      return {
        ...state,
        messages: [
          ...state.messages,
          user,
          newAssistantMessage(action.assistantMessageId, true),
        ],
        activeAssistantId: action.assistantMessageId,
        pendingApproval: null,
        lastTurn: { messageId: action.messageId, text: action.text },
      };
    }
    case "retry": {
      if (!state.lastTurn) return state;
      const last = state.messages[state.messages.length - 1];
      if (last && last.role === "assistant" && !last.retryable) return state;
      const messages =
        last && last.role === "assistant" && last.retryable
          ? state.messages.slice(0, -1)
          : state.messages;
      return {
        ...state,
        messages: [...messages, newAssistantMessage(action.assistantMessageId, true)],
        activeAssistantId: action.assistantMessageId,
        pendingApproval: null,
        // A fresh idempotency message id is required so the server runs the
        // failed turn again instead of replaying the stored error notice.
        lastTurn: { messageId: action.messageId, text: state.lastTurn.text },
      };
    }
    case "event":
      return applyEvent(state, action.event);
    case "stream_failed": {
      const next = updateActive(state, (message) => ({
        ...message,
        streaming: false,
        retryable: action.code !== "duplicate_in_progress" && canSafelyRetry(message),
        notice: {
          code: action.code ?? "stream_failed",
          message: action.message,
        },
      }));
      return { ...next, activeAssistantId: null };
    }
    case "stream_closed": {
      if (!state.activeAssistantId) return state;
      const next = updateActive(state, (message) => ({ ...message, streaming: false }));
      return { ...next, activeAssistantId: null };
    }
    case "cancelled": {
      const next = updateActive(state, (message) => ({
        ...message,
        streaming: false,
        cancelled: true,
        retryable: canSafelyRetry(message),
      }));
      return { ...next, activeAssistantId: null };
    }
  }
}
