import { authenticateChatRequest } from "@/lib/chat/auth";
import { encodeChatEvent, type ChatEvent } from "@/lib/chat/events";
import { chatRequestSchema } from "@/lib/chat/schema";
import { runChatTurn } from "@/lib/chat/service";
import { beginChatTurn } from "@/lib/chat/store";
import { resolveMcpEndpoint } from "@/lib/ai/mcp-client";
import { errorResponse, parseJsonBody, rejectCrossSite } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STREAM_HEADERS = {
  "content-type": "application/x-ndjson; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

function splitTextDeltas(text: string): string[] {
  const chunks: string[] = [];
  for (let start = 0; start < text.length; start += 4000) {
    chunks.push(text.slice(start, start + 4000));
  }
  return chunks;
}

export async function POST(request: Request): Promise<Response> {
  const crossSite = rejectCrossSite(request);
  if (crossSite) {
    return crossSite;
  }

  const auth = await authenticateChatRequest(request);
  if (!auth.ok) {
    return auth.response;
  }

  const parsed = await parseJsonBody(request, chatRequestSchema);
  if (!parsed.ok) {
    return parsed.response;
  }

  const endpoint = resolveMcpEndpoint();
  if (!endpoint.ok) {
    return errorResponse(503, "chat_not_configured", "Chat is not configured yet.");
  }

  const turn = await beginChatTurn(auth.supabase, {
    conversationId: parsed.data.conversation_id,
    messageId: parsed.data.message_id,
    content: parsed.data.message,
  });
  if (!turn.ok) {
    if (turn.reason === "conversation_not_found") {
      return errorResponse(404, "conversation_not_found", "Conversation was not found.");
    }
    if (turn.reason === "invalid") {
      return errorResponse(400, "validation_error", "Check the request fields.");
    }
    return errorResponse(503, "chat_unavailable", "Chat is not available right now. Try again.");
  }

  const encoder = new TextEncoder();
  const abortController = new AbortController();
  let streamClosed = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const emit = (event: ChatEvent) => {
        if (streamClosed) return;
        try {
          controller.enqueue(encoder.encode(encodeChatEvent(event)));
        } catch {
          streamClosed = true;
        }
      };
      const onAbort = () => {
        abortController.abort();
        streamClosed = true;
      };
      if (request.signal.aborted) {
        onAbort();
      } else {
        request.signal.addEventListener("abort", onAbort, { once: true });
      }

      void (async () => {
        try {
          emit({ type: "conversation", conversation_id: turn.conversationId });
          if (turn.duplicate) {
            if (turn.assistantContent) {
              for (const chunk of splitTextDeltas(turn.assistantContent)) {
                emit({ type: "text_delta", text: chunk });
              }
            } else {
              emit({
                type: "error",
                code: "duplicate_in_progress",
                message: "This message is already being processed.",
              });
            }
            emit({
              type: "end",
              conversation_id: turn.conversationId,
              duplicate: true,
              usage: { tool_calls: 0, model_calls: 0 },
              duration_ms: 0,
            });
            return;
          }

          await runChatTurn({
            supabase: auth.supabase,
            userId: auth.user.id,
            accessToken: auth.accessToken,
            endpoint: endpoint.url,
            conversationId: turn.conversationId,
            messageId: turn.messageId,
            message: parsed.data.message,
            signal: abortController.signal,
            emit,
          });
        } catch {
          emit({
            type: "error",
            code: "chat_unavailable",
            message: "Chat is not available right now. Try again.",
          });
          emit({
            type: "end",
            conversation_id: turn.conversationId,
            usage: { tool_calls: 0, model_calls: 0 },
            duration_ms: 0,
          });
        } finally {
          request.signal.removeEventListener("abort", onAbort);
          streamClosed = true;
          try {
            controller.close();
          } catch {
            // Stream may already be cancelled.
          }
        }
      })();
    },
    cancel() {
      abortController.abort();
      streamClosed = true;
    },
  });

  return new Response(stream, { status: 200, headers: STREAM_HEADERS });
}
