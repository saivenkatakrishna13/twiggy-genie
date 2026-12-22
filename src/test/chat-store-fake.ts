import { randomUUID } from "node:crypto";
import type { FakeHandler, FakeRequestContext } from "./fake-supabase";

// Test-only in-memory emulation of the chat migration RPCs and history read.
// It mirrors the SQL ownership, uniqueness and pending-action semantics while
// the real SQL rules are tested separately with PGlite.

type ConversationRow = {
  id: string;
  user_id: string;
  created_at: string;
  updated_at_ms: number;
};

type MessageRow = {
  id: string;
  conversation_id: string;
  user_id: string;
  role: "user" | "assistant";
  content: string;
  client_message_id: string | null;
  reply_to: string | null;
  created_at_ms: number;
  created_at: string;
};

type PendingRow = {
  id: string;
  conversation_id: string;
  user_id: string;
  kind: "order_approval" | "second_approval";
  confirmation_id: string;
  total_inr: number;
  summary: Record<string, unknown>;
  status: "pending" | "claimed" | "consumed" | "cancelled" | "superseded";
  created_at_ms: number;
};

export function createChatFake() {
  let sequence = 0;
  const conversations = new Map<string, ConversationRow>();
  const messages: MessageRow[] = [];
  const pendingActions = new Map<string, PendingRow>();

  function nextSeq() {
    sequence += 1;
    return sequence;
  }

  function rejected(code: string) {
    return Response.json({ ok: false, code });
  }

  function ownConversation(userId: string, conversationId: string) {
    const conversation = conversations.get(conversationId);
    return conversation && conversation.user_id === userId ? conversation : null;
  }

  function latestAssistant(userId: string, userMessageId: string) {
    const replies = messages
      .filter((row) => row.user_id === userId && row.reply_to === userMessageId)
      .sort((a, b) => b.created_at_ms - a.created_at_ms);
    return replies[0]?.content ?? null;
  }

  function handleRpc(context: FakeRequestContext): Response | undefined {
    const userId = context.userId;
    if (!userId) return rejected("unauthenticated");
    const rpc = context.url.pathname.split("/").pop() ?? "";
    const body = (context.body ?? {}) as Record<string, unknown>;

    if (rpc === "begin_chat_turn") {
      const conversationId =
        typeof body.p_conversation_id === "string" ? body.p_conversation_id : null;
      const clientMessageId =
        typeof body.p_client_message_id === "string" ? body.p_client_message_id : null;
      const content = typeof body.p_content === "string" ? body.p_content.trim() : "";
      if (!content || content.length > 1000) return rejected("invalid_payload");
      if (clientMessageId && !/^[A-Za-z0-9_.:-]{1,100}$/.test(clientMessageId)) {
        return rejected("invalid_payload");
      }
      if (conversationId && !ownConversation(userId, conversationId)) {
        return rejected("conversation_not_found");
      }
      if (clientMessageId) {
        const existing = messages.find(
          (row) =>
            row.user_id === userId &&
            row.role === "user" &&
            row.client_message_id === clientMessageId,
        );
        if (existing) {
          return Response.json({
            ok: true,
            duplicate: true,
            conversation_id: existing.conversation_id,
            message_id: existing.id,
            assistant_content: latestAssistant(userId, existing.id),
          });
        }
      }
      let conversation = conversationId ? conversations.get(conversationId) : undefined;
      if (!conversation) {
        const id = randomUUID();
        conversation = {
          id,
          user_id: userId,
          created_at: new Date().toISOString(),
          updated_at_ms: nextSeq(),
        };
        conversations.set(id, conversation);
      }
      const messageId = randomUUID();
      messages.push({
        id: messageId,
        conversation_id: conversation.id,
        user_id: userId,
        role: "user",
        content,
        client_message_id: clientMessageId,
        reply_to: null,
        created_at_ms: nextSeq(),
        created_at: new Date().toISOString(),
      });
      conversation.updated_at_ms = nextSeq();
      return Response.json({
        ok: true,
        duplicate: false,
        conversation_id: conversation.id,
        message_id: messageId,
        assistant_content: null,
      });
    }

    if (rpc === "append_chat_assistant_message") {
      const conversationId = body.p_conversation_id;
      const replyTo = typeof body.p_reply_to === "string" ? body.p_reply_to : null;
      const content = typeof body.p_content === "string" ? body.p_content.trim() : "";
      if (!content || content.length > 8000) return rejected("invalid_payload");
      if (typeof conversationId !== "string" || !ownConversation(userId, conversationId)) {
        return rejected("conversation_not_found");
      }
      const linkedReply =
        replyTo &&
        messages.some(
          (row) =>
            row.id === replyTo &&
            row.conversation_id === conversationId &&
            row.user_id === userId,
        )
          ? replyTo
          : null;
      const id = randomUUID();
      messages.push({
        id,
        conversation_id: conversationId,
        user_id: userId,
        role: "assistant",
        content,
        client_message_id: null,
        reply_to: linkedReply,
        created_at_ms: nextSeq(),
        created_at: new Date().toISOString(),
      });
      return Response.json({ ok: true, message_id: id });
    }

    if (rpc === "save_chat_pending_action") {
      const conversationId = body.p_conversation_id;
      const kind = body.p_kind;
      const confirmationId = body.p_confirmation_id;
      const totalInr = body.p_total_inr;
      const summary =
        body.p_summary && typeof body.p_summary === "object" && !Array.isArray(body.p_summary)
          ? (body.p_summary as Record<string, unknown>)
          : {};
      if (
        typeof conversationId !== "string" ||
        !ownConversation(userId, conversationId)
      ) {
        return rejected("conversation_not_found");
      }
      if (
        (kind !== "order_approval" && kind !== "second_approval") ||
        typeof confirmationId !== "string" ||
        !/^[A-Za-z0-9_-]{20,128}$/.test(confirmationId) ||
        typeof totalInr !== "number" ||
        !Number.isInteger(totalInr) ||
        totalInr < 1 ||
        totalInr > 1_000_000
      ) {
        return rejected("invalid_payload");
      }
      for (const row of pendingActions.values()) {
        if (
          row.conversation_id === conversationId &&
          row.user_id === userId &&
          row.status === "pending"
        ) {
          row.status = "superseded";
        }
      }
      const id = randomUUID();
      pendingActions.set(id, {
        id,
        conversation_id: conversationId,
        user_id: userId,
        kind,
        confirmation_id: confirmationId,
        total_inr: totalInr,
        summary,
        status: "pending",
        created_at_ms: nextSeq(),
      });
      return Response.json({ ok: true, action_id: id });
    }

    if (rpc === "claim_chat_pending_action") {
      const conversationId = body.p_conversation_id;
      if (typeof conversationId !== "string" || !ownConversation(userId, conversationId)) {
        return rejected("conversation_not_found");
      }
      const pending = [...pendingActions.values()]
        .filter(
          (row) =>
            row.conversation_id === conversationId &&
            row.user_id === userId &&
            row.status === "pending",
        )
        .sort((a, b) => b.created_at_ms - a.created_at_ms)[0];
      if (!pending) return rejected("no_pending_action");
      pending.status = "claimed";
      return Response.json({
        ok: true,
        action: {
          id: pending.id,
          kind: pending.kind,
          confirmation_id: pending.confirmation_id,
          total_inr: pending.total_inr,
          summary: pending.summary,
        },
      });
    }

    if (rpc === "finish_chat_pending_action") {
      const actionId = body.p_action_id;
      const status = body.p_status;
      if (
        typeof status !== "string" ||
        !["consumed", "cancelled", "superseded"].includes(status)
      ) {
        return rejected("invalid_payload");
      }
      const action = typeof actionId === "string" ? pendingActions.get(actionId) : undefined;
      if (!action || action.user_id !== userId || action.status !== "claimed") {
        return rejected("pending_action_not_found");
      }
      action.status = status as PendingRow["status"];
      return Response.json({ ok: true });
    }

    if (rpc === "cancel_chat_pending_actions") {
      const conversationId = body.p_conversation_id;
      if (typeof conversationId !== "string" || !ownConversation(userId, conversationId)) {
        return rejected("conversation_not_found");
      }
      for (const row of pendingActions.values()) {
        if (
          row.conversation_id === conversationId &&
          row.user_id === userId &&
          row.status === "pending"
        ) {
          row.status = "superseded";
        }
      }
      return Response.json({ ok: true });
    }

    return undefined;
  }

  const handleHistory: FakeHandler = (context) => {
    if (!context.userId) {
      return Response.json({ message: "invalid bearer" }, { status: 401 });
    }
    const params = context.url.searchParams;
    const conversationId = params.get("conversation_id")?.replace(/^eq\./, "");
    const userId = context.userId;
    let rows = messages
      .filter((row) => row.user_id === userId && row.conversation_id === conversationId)
      .map((row) => ({
        id: row.id,
        role: row.role,
        content: row.content,
        created_at: row.created_at,
        _seq: row.created_at_ms,
      }));
    const order = params.get("order");
    if (order === "created_at.desc") {
      rows = rows.sort((a, b) => b._seq - a._seq);
    }
    const limitRaw = params.get("limit");
    if (limitRaw && /^\d+$/.test(limitRaw)) {
      rows = rows.slice(0, Number(limitRaw));
    }
    return Response.json(
      rows.map(({ id, role, content, created_at }) => ({ id, role, content, created_at })),
    );
  };

  return {
    state: { conversations, messages, pendingActions },
    handleRpc,
    handleHistory,
    seedConversation(userId: string, id = randomUUID()) {
      const row: ConversationRow = {
        id,
        user_id: userId,
        created_at: new Date().toISOString(),
        updated_at_ms: nextSeq(),
      };
      conversations.set(id, row);
      return row;
    },
    seedAssistantReply(conversationId: string, userId: string, content: string, replyTo?: string) {
      const id = randomUUID();
      messages.push({
        id,
        conversation_id: conversationId,
        user_id: userId,
        role: "assistant",
        content,
        client_message_id: null,
        reply_to: replyTo ?? null,
        created_at_ms: nextSeq(),
        created_at: new Date().toISOString(),
      });
      return id;
    },
    seedUserMessage(args: {
      conversationId: string;
      userId: string;
      content: string;
      clientMessageId?: string;
    }) {
      const id = randomUUID();
      messages.push({
        id,
        conversation_id: args.conversationId,
        user_id: args.userId,
        role: "user",
        content: args.content,
        client_message_id: args.clientMessageId ?? null,
        reply_to: null,
        created_at_ms: nextSeq(),
        created_at: new Date().toISOString(),
      });
      return id;
    },
  };
}
