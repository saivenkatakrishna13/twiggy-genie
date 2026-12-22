import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

// Data boundary for conversations, sanitized messages and protected pending
// approval actions. Reads use the owner-scoped client with RLS; every write
// goes through a narrow security-definer function. Pending confirmation
// secrets live only in chat_pending_actions and are returned only to the
// server-side claim call, never to history or the client.

export type PendingActionKind = "order_approval" | "second_approval";

export type PendingAction = {
  id: string;
  kind: PendingActionKind;
  confirmationId: string;
  totalInr: number;
  summary: Record<string, unknown>;
};

export type BeginChatTurnResult =
  | {
      ok: true;
      duplicate: boolean;
      conversationId: string;
      messageId: string;
      assistantContent: string | null;
    }
  | { ok: false; reason: "conversation_not_found" | "invalid" | "unavailable" };

export type ChatStoreResult<T> =
  | { ok: true; data: T }
  | { ok: false; reason: "conversation_not_found" | "invalid" | "conflict" | "unavailable" };

export type ChatHistoryMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
};

function logChatError(operation: string, code: string | undefined): void {
  console.error(`Chat ${operation} failed`, { code: code ?? "unknown" });
}

const rejectedSchema = z.object({
  ok: z.literal(false),
  code: z.string().min(1),
});

const beginTurnSchema = z.union([
  z.object({
    ok: z.literal(true),
    duplicate: z.boolean(),
    conversation_id: z.uuid(),
    message_id: z.uuid(),
    assistant_content: z.string().nullable(),
  }),
  rejectedSchema,
]);

const appendSchema = z.union([
  z.object({ ok: z.literal(true), message_id: z.uuid() }),
  rejectedSchema,
]);

const savePendingSchema = z.union([
  z.object({ ok: z.literal(true), action_id: z.uuid() }),
  rejectedSchema,
]);

const pendingActionSchema = z.object({
  id: z.uuid(),
  kind: z.enum(["order_approval", "second_approval"]),
  confirmation_id: z.string().min(20).max(128),
  total_inr: z.number().int().min(1),
  summary: z.record(z.string(), z.unknown()),
});

const claimSchema = z.union([
  z.object({ ok: z.literal(true), action: pendingActionSchema }),
  rejectedSchema,
]);

const finishSchema = z.union([z.object({ ok: z.literal(true) }), rejectedSchema]);

export async function beginChatTurn(
  supabase: SupabaseClient,
  request: {
    conversationId?: string;
    messageId?: string;
    content: string;
  },
): Promise<BeginChatTurnResult> {
  try {
    const { data, error } = await supabase.rpc("begin_chat_turn", {
      p_conversation_id: request.conversationId ?? null,
      p_client_message_id: request.messageId ?? null,
      p_content: request.content,
    });
    if (error) {
      logChatError("begin", error.code);
      return { ok: false, reason: "unavailable" };
    }
    const parsed = beginTurnSchema.safeParse(data);
    if (!parsed.success) {
      logChatError("begin", "unexpected_result");
      return { ok: false, reason: "unavailable" };
    }
    if (!parsed.data.ok) {
      if (parsed.data.code === "conversation_not_found") {
        return { ok: false, reason: "conversation_not_found" };
      }
      if (parsed.data.code === "invalid_payload") {
        return { ok: false, reason: "invalid" };
      }
      return { ok: false, reason: "unavailable" };
    }
    return {
      ok: true,
      duplicate: parsed.data.duplicate,
      conversationId: parsed.data.conversation_id,
      messageId: parsed.data.message_id,
      assistantContent: parsed.data.assistant_content,
    };
  } catch {
    logChatError("begin", "exception");
    return { ok: false, reason: "unavailable" };
  }
}

const historyRowSchema = z.object({
  id: z.uuid(),
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1),
  created_at: z.string().min(1),
});

export async function loadConversationMessages(
  supabase: SupabaseClient,
  userId: string,
  conversationId: string,
  limit = 24,
): Promise<ChatStoreResult<ChatHistoryMessage[]>> {
  try {
    const { data, error } = await supabase
      .from("chat_messages")
      .select("id, role, content, created_at")
      .eq("conversation_id", conversationId)
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) {
      logChatError("history", error.code);
      return { ok: false, reason: "unavailable" };
    }
    if (!Array.isArray(data)) {
      logChatError("history", "unexpected_shape");
      return { ok: false, reason: "unavailable" };
    }
    const rows = [];
    for (const row of data) {
      const parsed = historyRowSchema.safeParse(row);
      if (!parsed.success) {
        logChatError("history", "unexpected_row");
        return { ok: false, reason: "unavailable" };
      }
      rows.push(parsed.data);
    }
    return {
      ok: true,
      data: rows.reverse().map((row) => ({
        id: row.id,
        role: row.role,
        content: row.content,
        createdAt: row.created_at,
      })),
    };
  } catch {
    logChatError("history", "exception");
    return { ok: false, reason: "unavailable" };
  }
}

export async function appendChatAssistantMessage(
  supabase: SupabaseClient,
  request: { conversationId: string; replyTo: string | null; content: string },
): Promise<ChatStoreResult<string>> {
  try {
    const { data, error } = await supabase.rpc("append_chat_assistant_message", {
      p_conversation_id: request.conversationId,
      p_reply_to: request.replyTo,
      p_content: request.content,
    });
    if (error) {
      logChatError("append", error.code);
      return { ok: false, reason: "unavailable" };
    }
    const parsed = appendSchema.safeParse(data);
    if (!parsed.success) {
      logChatError("append", "unexpected_result");
      return { ok: false, reason: "unavailable" };
    }
    if (!parsed.data.ok) {
      return {
        ok: false,
        reason:
          parsed.data.code === "conversation_not_found"
            ? "conversation_not_found"
            : parsed.data.code === "invalid_payload"
              ? "invalid"
              : "unavailable",
      };
    }
    return { ok: true, data: parsed.data.message_id };
  } catch {
    logChatError("append", "exception");
    return { ok: false, reason: "unavailable" };
  }
}

export async function savePendingAction(
  supabase: SupabaseClient,
  request: {
    conversationId: string;
    kind: PendingActionKind;
    confirmationId: string;
    totalInr: number;
    summary: Record<string, unknown>;
  },
): Promise<ChatStoreResult<string>> {
  try {
    const { data, error } = await supabase.rpc("save_chat_pending_action", {
      p_conversation_id: request.conversationId,
      p_kind: request.kind,
      p_confirmation_id: request.confirmationId,
      p_total_inr: request.totalInr,
      p_summary: request.summary,
    });
    if (error) {
      logChatError("pending_save", error.code);
      return { ok: false, reason: "unavailable" };
    }
    const parsed = savePendingSchema.safeParse(data);
    if (!parsed.success) {
      logChatError("pending_save", "unexpected_result");
      return { ok: false, reason: "unavailable" };
    }
    if (!parsed.data.ok) {
      if (parsed.data.code === "conversation_not_found") {
        return { ok: false, reason: "conversation_not_found" };
      }
      if (parsed.data.code === "pending_conflict") {
        return { ok: false, reason: "conflict" };
      }
      if (parsed.data.code === "invalid_payload") {
        return { ok: false, reason: "invalid" };
      }
      return { ok: false, reason: "unavailable" };
    }
    return { ok: true, data: parsed.data.action_id };
  } catch {
    logChatError("pending_save", "exception");
    return { ok: false, reason: "unavailable" };
  }
}

export async function claimPendingAction(
  supabase: SupabaseClient,
  conversationId: string,
): Promise<ChatStoreResult<PendingAction | null>> {
  try {
    const { data, error } = await supabase.rpc("claim_chat_pending_action", {
      p_conversation_id: conversationId,
    });
    if (error) {
      logChatError("pending_claim", error.code);
      return { ok: false, reason: "unavailable" };
    }
    const parsed = claimSchema.safeParse(data);
    if (!parsed.success) {
      logChatError("pending_claim", "unexpected_result");
      return { ok: false, reason: "unavailable" };
    }
    if (!parsed.data.ok) {
      if (parsed.data.code === "no_pending_action") {
        return { ok: true, data: null };
      }
      if (parsed.data.code === "conversation_not_found") {
        return { ok: false, reason: "conversation_not_found" };
      }
      return { ok: false, reason: "unavailable" };
    }
    const action = parsed.data.action;
    return {
      ok: true,
      data: {
        id: action.id,
        kind: action.kind,
        confirmationId: action.confirmation_id,
        totalInr: action.total_inr,
        summary: action.summary,
      },
    };
  } catch {
    logChatError("pending_claim", "exception");
    return { ok: false, reason: "unavailable" };
  }
}

export async function finishPendingAction(
  supabase: SupabaseClient,
  actionId: string,
  status: "consumed" | "cancelled" | "superseded",
): Promise<ChatStoreResult<true>> {
  try {
    const { data, error } = await supabase.rpc("finish_chat_pending_action", {
      p_action_id: actionId,
      p_status: status,
    });
    if (error) {
      logChatError("pending_finish", error.code);
      return { ok: false, reason: "unavailable" };
    }
    const parsed = finishSchema.safeParse(data);
    if (!parsed.success) {
      logChatError("pending_finish", "unexpected_result");
      return { ok: false, reason: "unavailable" };
    }
    if (!parsed.data.ok) {
      return { ok: false, reason: "unavailable" };
    }
    return { ok: true, data: true };
  } catch {
    logChatError("pending_finish", "exception");
    return { ok: false, reason: "unavailable" };
  }
}

export async function cancelPendingActions(
  supabase: SupabaseClient,
  conversationId: string,
): Promise<ChatStoreResult<true>> {
  try {
    const { data, error } = await supabase.rpc("cancel_chat_pending_actions", {
      p_conversation_id: conversationId,
    });
    if (error) {
      logChatError("pending_cancel", error.code);
      return { ok: false, reason: "unavailable" };
    }
    const parsed = finishSchema.safeParse(data);
    if (!parsed.success) {
      logChatError("pending_cancel", "unexpected_result");
      return { ok: false, reason: "unavailable" };
    }
    if (!parsed.data.ok) {
      return {
        ok: false,
        reason:
          parsed.data.code === "conversation_not_found"
            ? "conversation_not_found"
            : "unavailable",
      };
    }
    return { ok: true, data: true };
  } catch {
    logChatError("pending_cancel", "exception");
    return { ok: false, reason: "unavailable" };
  }
}
