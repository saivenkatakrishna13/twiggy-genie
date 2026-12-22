"use client";

import {
  useEffect,
  useReducer,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import type { Profile } from "@/lib/profile/schema";
import { streamChat } from "@/lib/web/api";
import {
  chatReducer,
  initialChatState,
  newClientId,
} from "@/lib/web/chat-state";
import { dietLabel, orderStatusLabel } from "@/lib/web/format";
import { ChatMessageCard } from "@/components/ChatMessageCard";
import type { OrderStatusUpdate } from "@/components/OrdersPanel";
import { SendIcon, SproutMark, StopIcon } from "@/components/Icons";

const MAX_MESSAGE_LENGTH = 1000;

type ChatPanelProps = {
  profile: Profile;
  orderUpdates: OrderStatusUpdate[];
  onCartChanged: () => Promise<void> | void;
  onOrderChanged: () => void;
  onSessionExpired: () => void;
  onAnnounce: (message: string) => void;
};

function promptForDiet(profile: Profile): string[] {
  const diet = profile.diet === "veg" ? "vegetarian" : profile.diet === "nonveg" ? "non-vegetarian" : dietLabel(profile.diet).toLowerCase();
  const place = profile.city ? ` in ${profile.city}` : "";
  return [
    `Suggest a ${diet} dinner under ₹300${place}`,
    "Budget ₹300 mein accha dinner suggest karo",
    "Show me something spicy",
    "What is in my cart?",
    "Add the first option to my cart",
    "Track my last order",
  ];
}

export function ChatPanel({
  profile,
  orderUpdates,
  onCartChanged,
  onOrderChanged,
  onSessionExpired,
  onAnnounce,
}: ChatPanelProps) {
  const [state, dispatch] = useReducer(chatReducer, initialChatState);
  const [draft, setDraft] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const messagesRef = useRef<HTMLDivElement>(null);

  const streaming = state.activeAssistantId !== null;
  const prompts = promptForDiet(profile);

  useEffect(() => {
    const element = messagesRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [state.messages]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  async function runStream(messageId: string, text: string) {
    const controller = new AbortController();
    abortRef.current = controller;
    onAnnounce("Genie is working on a reply.");
    const result = await streamChat({
      message: text,
      ...(state.conversationId ? { conversationId: state.conversationId } : {}),
      messageId,
      signal: controller.signal,
      onEvent: (event) => {
        dispatch({ type: "event", event });
        if (event.type === "cart_summary" || event.type === "preview" || event.type === "order_status") {
          void onCartChanged();
        }
        if (event.type === "order_status") {
          onOrderChanged();
        }
      },
    });
    if (abortRef.current === controller) abortRef.current = null;

    if (result.ok) {
      dispatch({ type: "stream_closed" });
      onAnnounce("Genie finished the reply.");
      return;
    }
    if (result.code === "aborted" || controller.signal.aborted) {
      dispatch({ type: "cancelled" });
      onAnnounce("Reply stopped.");
      return;
    }
    dispatch({ type: "stream_failed", code: result.code, message: result.message });
    if (result.status === 401) {
      onSessionExpired();
      return;
    }
    onAnnounce("Genie could not finish the reply.");
  }

  async function sendMessage(textOverride?: string) {
    if (streaming) return;
    const text = (textOverride ?? draft).trim();
    if (text.length === 0) return;
    if (text.length > MAX_MESSAGE_LENGTH) {
      setInputError(`Messages can have at most ${MAX_MESSAGE_LENGTH} characters.`);
      return;
    }
    setInputError(null);
    if (textOverride === undefined) setDraft("");

    const messageId = newClientId("client");
    dispatch({
      type: "send",
      messageId,
      userMessageId: newClientId("user"),
      assistantMessageId: newClientId("assistant"),
      text,
    });
    await runStream(messageId, text);
  }

  async function retryLast() {
    if (streaming || !state.lastTurn) return;
    setInputError(null);
    dispatch({ type: "retry", assistantMessageId: newClientId("assistant") });
    await runStream(state.lastTurn.messageId, state.lastTurn.text);
  }

  function stopStreaming() {
    abortRef.current?.abort();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendMessage();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void sendMessage();
    }
  }

  const lastMessageId = state.messages[state.messages.length - 1]?.id ?? null;

  return (
    <section aria-labelledby="chat-heading" className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
        <h2 id="chat-heading" className="text-xl font-bold tracking-tight sm:text-2xl">
          Twiggy Genie
        </h2>
        <p className="text-xs text-muted">
          Ordering for {profile.city ?? "your city"} · {dietLabel(profile.diet)} profile
        </p>
      </div>

      {orderUpdates.length > 0 ? (
        <section
          aria-label="Order updates"
          className="rounded-2xl border border-line bg-paper p-3.5 shadow-sm"
        >
          <p className="text-xs font-bold uppercase tracking-[0.12em] text-leaf">
            Order updates
          </p>
          <ul className="mt-2 space-y-1.5">
            {orderUpdates.slice(-5).map((update) => (
              <li key={`${update.orderId}-${update.status}`} className="text-sm text-ink">
                <span className="font-semibold">{update.restaurantName}</span> is now{" "}
                <span className="font-semibold">{orderStatusLabel(update.status)}</span>.
                <span className="text-xs text-muted"> (simulated delivery)</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="rounded-2xl border border-line bg-paper shadow-sm">
        <div
          ref={messagesRef}
          aria-label="Conversation with Twiggy Genie"
          className="h-[46dvh] min-h-64 space-y-4 overflow-y-auto p-4 sm:p-5"
        >
          {state.messages.length === 0 ? (
            <div>
              <div className="flex items-start gap-3">
                <SproutMark className="h-10 w-10 shrink-0" />
                <div className="min-w-0">
                  <p className="text-base font-bold tracking-tight">
                    Hi, I’m Twiggy Genie.
                  </p>
                  <p className="mt-1 text-sm leading-relaxed text-muted">
                    I can find dishes for your diet and budget, edit your cart, preview an order
                    and track it. Write in English or Hinglish.
                  </p>
                </div>
              </div>
              <p className="mt-5 text-xs font-bold uppercase tracking-[0.12em] text-leaf">
                Try a prompt
              </p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {prompts.map((prompt) => (
                  <li key={prompt}>
                    <button
                      type="button"
                      disabled={streaming}
                      onClick={() => void sendMessage(prompt)}
                      className="min-h-10 max-w-full rounded-full border border-line bg-ivory px-3.5 py-2 text-left text-sm text-ink transition-colors hover:border-leaf hover:bg-leaf/10 disabled:opacity-50"
                    >
                      {prompt}
                    </button>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs leading-relaxed text-muted">
                These are examples only. Genie checks your profile and the live menu before it
                suggests anything.
              </p>
            </div>
          ) : (
            state.messages.map((message) => (
              <ChatMessageCard
                key={message.id}
                message={message}
                pendingApprovalActive={
                  state.pendingApproval !== null && state.pendingApproval.messageId === message.id
                }
                approvalDisabled={streaming}
                canRetry={
                  !streaming &&
                  message.id === lastMessageId &&
                  message.role === "assistant" &&
                  message.retryable
                }
                onApprove={() => void sendMessage("Yes, place the order")}
                onDecline={() => void sendMessage("No, not yet")}
                onRetry={() => void retryLast()}
              />
            ))
          )}
        </div>

        <div className="border-t border-line bg-paper p-3 sm:p-4">
          {inputError ? (
            <p role="alert" className="mb-2 text-sm font-semibold text-red-800">
              {inputError}
            </p>
          ) : null}
          <form onSubmit={handleSubmit} className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <label htmlFor="chat-composer" className="sr-only">
                Message Twiggy Genie
              </label>
              <textarea
                id="chat-composer"
                name="message"
                rows={2}
                maxLength={MAX_MESSAGE_LENGTH}
                value={draft}
                disabled={streaming}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setInputError(null);
                }}
                onKeyDown={handleKeyDown}
                aria-describedby="chat-composer-hint"
                className="min-h-11 w-full resize-none rounded-xl border border-line bg-white px-3.5 py-2.5 text-base leading-relaxed text-ink placeholder:text-muted/60 disabled:opacity-60 sm:text-sm"
                placeholder="Ask for a dish, a cart change or your order…"
              />
            </div>
            {streaming ? (
              <button
                type="button"
                onClick={stopStreaming}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-line bg-white px-3.5 py-2.5 text-sm font-semibold text-ink hover:bg-ivory"
              >
                <StopIcon className="h-4 w-4" />
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={draft.trim().length === 0}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-carrot px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-carrot-dark disabled:opacity-50"
              >
                <SendIcon className="h-4 w-4" />
                Send
              </button>
            )}
          </form>
          <p id="chat-composer-hint" className="mt-2 text-xs leading-relaxed text-muted">
            Enter sends. Shift+Enter adds a new line. Genie never places an order without your
            clear approval. Delivery is simulated and no payment is taken.
          </p>
        </div>
      </div>
    </section>
  );
}
