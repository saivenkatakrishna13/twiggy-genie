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
  blocksDraftRestore,
  chatReducer,
  draftAfterInterruptedTurn,
  initialChatState,
  newClientId,
} from "@/lib/web/chat-state";
import { allergenLabel, dietLabel, formatInr, orderStatusLabel } from "@/lib/web/format";
import { createSpeaker } from "@/lib/voice/speech";
import { ChatMessageCard } from "@/components/ChatMessageCard";
import { DishArt } from "@/components/DishArt";
import { VoiceInput } from "@/components/VoiceInput";
import type { OrderStatusUpdate } from "@/components/OrdersPanel";
import {
  CloseIcon,
  SendIcon,
  StopIcon,
} from "@/components/Icons";

const MAX_MESSAGE_LENGTH = 1000;

type ChatPanelProps = {
  active?: boolean;
  profile: Profile;
  orderUpdates: OrderStatusUpdate[];
  onCartChanged: () => Promise<void> | void;
  onOrderChanged: () => void;
  onSessionExpired: () => void;
  onAnnounce: (message: string) => void;
  draftRequest?: { text: string; nonce: number } | null;
};

function promptForDiet(profile: Profile): string[] {
  const diet =
    profile.diet === "veg"
      ? "vegetarian"
      : profile.diet === "nonveg"
        ? "non-vegetarian"
        : dietLabel(profile.diet).toLowerCase();
  const place = profile.city ? ` in ${profile.city}` : "";
  const third =
    profile.allergens.length > 0
      ? `Something quick without ${profile.allergens.map((item) => allergenLabel(item).toLowerCase()).join(", ")}`
      : profile.diet === "jain"
        ? "Show me Jain options"
        : "Show me something spicy";
  return [
    `Suggest a ${diet} dinner under ₹300${place}`,
    "Budget ₹300 mein accha dinner suggest karo",
    third,
  ];
}

export function ChatPanel({
  active = true,
  profile,
  orderUpdates,
  onCartChanged,
  onOrderChanged,
  onSessionExpired,
  onAnnounce,
  draftRequest,
}: ChatPanelProps) {
  const [state, dispatch] = useReducer(chatReducer, initialChatState);
  const [draft, setDraft] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const [pendingTranscript, setPendingTranscript] = useState<string | null>(null);
  const [showJump, setShowJump] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [speechSupported, setSpeechSupported] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const atBottomRef = useRef(true);
  const speakerRef = useRef<ReturnType<typeof createSpeaker> | null>(null);
  const lastDraftNonce = useRef<number | null>(null);

  const streaming = state.activeAssistantId !== null;
  const prompts = promptForDiet(profile);

  // Fill the composer from another screen (for example Browse -> Ask Genie)
  // without sending. The draft stays editable.
  useEffect(() => {
    if (!draftRequest || draftRequest.nonce === lastDraftNonce.current) return;
    lastDraftNonce.current = draftRequest.nonce;
    setDraft(draftRequest.text);
    setInputError(null);
    const timer = window.setTimeout(() => composerRef.current?.focus(), 40);
    return () => window.clearTimeout(timer);
  }, [draftRequest]);

  useEffect(() => {
    if (!speakerRef.current) speakerRef.current = createSpeaker();
    setSpeechSupported(speakerRef.current.supported());
    return () => {
      speakerRef.current?.stop();
      speakerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const element = messagesRef.current;
    if (!element) return;
    if (atBottomRef.current) {
      element.scrollTop = element.scrollHeight;
      setShowJump(false);
    } else {
      setShowJump(true);
    }
  }, [state.messages]);

  useEffect(() => {
    const element = composerRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 168)}px`;
  }, [draft]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!active) {
      speakerRef.current?.stop();
    }
  }, [active]);

  function stopSpeaking() {
    speakerRef.current?.stop();
    setSpeakingId(null);
  }

  async function runStream(messageId: string, text: string, restoreDraft?: string) {
    const controller = new AbortController();
    abortRef.current = controller;
    stopSpeaking();
    onAnnounce("Genie is working on a reply.");
    atBottomRef.current = true;
    let streamError = false;
    let restoreBlocked = false;
    const result = await streamChat({
      message: text,
      ...(state.conversationId ? { conversationId: state.conversationId } : {}),
      messageId,
      signal: controller.signal,
      onEvent: (event) => {
        if (event.type === "error") streamError = true;
        if (blocksDraftRestore(event)) restoreBlocked = true;
        dispatch({ type: "event", event });
        if (event.type === "cart_summary" || event.type === "preview" || event.type === "order_status") {
          void onCartChanged();
        }
        if (event.type === "order_status") {
          onOrderChanged();
        }
      },
    });
    if (abortRef.current !== controller) return;
    abortRef.current = null;

    if (
      restoreDraft !== undefined && !restoreBlocked &&
      (result.ok ? streamError : result.code !== "duplicate_in_progress")
    ) {
      setDraft((current) => draftAfterInterruptedTurn(current, restoreDraft));
    }
    if (result.ok) {
      dispatch({ type: "stream_closed" });
      onAnnounce(streamError ? "Genie could not finish the reply." : "Genie finished the reply.");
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
    if (streaming || abortRef.current) return;
    const text = (textOverride ?? draft).trim();
    if (text.length === 0) return;
    if (text.length > MAX_MESSAGE_LENGTH) {
      setInputError(`Messages can have at most ${MAX_MESSAGE_LENGTH} characters.`);
      return;
    }
    setInputError(null);
    setPendingTranscript(null);
    const fromComposer = textOverride === undefined;
    if (fromComposer) setDraft("");

    const messageId = newClientId("client");
    dispatch({
      type: "send",
      messageId,
      userMessageId: newClientId("user"),
      assistantMessageId: newClientId("assistant"),
      text,
    });
    await runStream(messageId, text, fromComposer ? text : undefined);
  }

  async function retryLast() {
    if (streaming || abortRef.current || !state.lastTurn || !state.messages.at(-1)?.retryable) return;
    setInputError(null);
    const retryText = state.lastTurn.text;
    const restoreDraft = draft.trim() === retryText.trim() ? retryText : undefined;
    if (restoreDraft !== undefined) setDraft("");
    const messageId = newClientId("client");
    dispatch({ type: "retry", assistantMessageId: newClientId("assistant"), messageId });
    await runStream(messageId, retryText, restoreDraft);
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
      if (!streaming) void sendMessage();
    }
  }

  function handleScroll() {
    const element = messagesRef.current;
    if (!element) return;
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
    const nearBottom = distance < 80;
    atBottomRef.current = nearBottom;
    if (nearBottom && showJump) setShowJump(false);
  }

  function jumpToLatest() {
    const element = messagesRef.current;
    if (!element) return;
    atBottomRef.current = true;
    setShowJump(false);
    const reduce =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollTo({ top: element.scrollHeight, behavior: reduce ? "auto" : "smooth" });
  }

  function fillComposer(prompt: string) {
    setDraft(prompt);
    setInputError(null);
    composerRef.current?.focus();
  }

  function insertTranscript() {
    if (!pendingTranscript) return;
    setDraft((current) => {
      const base = current.trimEnd();
      return base.length > 0 ? `${base} ${pendingTranscript}` : pendingTranscript;
    });
    setPendingTranscript(null);
    const timer = window.setTimeout(() => composerRef.current?.focus(), 30);
    return () => window.clearTimeout(timer);
  }

  function toggleReadAloud(messageId: string, text: string) {
    const speaker = speakerRef.current;
    if (!speaker) return;
    if (speakingId === messageId) {
      stopSpeaking();
      return;
    }
    stopSpeaking();
    const result = speaker.speak(text, {
      onEnd: () => setSpeakingId((current) => (current === messageId ? null : current)),
    });
    if (result.ok) {
      setSpeakingId(messageId);
    } else if (result.reason === "unsupported") {
      setSpeechSupported(false);
    }
  }

  const lastMessageId = state.messages[state.messages.length - 1]?.id ?? null;
  const restrictions: string[] = [];
  if (profile.city) restrictions.push(profile.city);
  if (profile.diet) restrictions.push(dietLabel(profile.diet));
  if (profile.allergens.length > 0) {
    restrictions.push(`Avoid ${profile.allergens.map(allergenLabel).join(", ")}`);
  }
  if (profile.defaultBudgetInr != null) restrictions.push(`Budget guide ${formatInr(profile.defaultBudgetInr)}`);

  return (
    <section aria-labelledby="chat-heading" className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2 px-1">
        <div>
          <h2 id="chat-heading" className="font-display text-[28px] font-semibold leading-tight tracking-tight sm:text-[32px]">
            Twiggy Genie
          </h2>
          <p className="mt-0.5 text-[13px] text-secondary">
            Ordering for {profile.city ?? "your city"} · {dietLabel(profile.diet)} profile
          </p>
        </div>
        {restrictions.length > 0 ? (
          <p className="max-w-full rounded-full border border-line bg-surface px-3 py-1 text-xs text-secondary">
            <span className="font-semibold text-ink">{restrictions.join(" · ")}</span>
          </p>
        ) : null}
      </div>

      {orderUpdates.length > 0 ? (
        <section aria-label="Order updates" className="rounded-2xl border border-line bg-surface p-3.5 shadow-card">
          <p className="text-xs font-bold uppercase tracking-[0.12em] text-success">
            Order updates
          </p>
          <ul className="mt-2 space-y-1.5">
            {orderUpdates.slice(-5).map((update) => (
              <li key={`${update.orderId}-${update.status}`} className="text-sm text-ink">
                <span className="font-semibold">{update.restaurantName}</span> is now{" "}
                <span className="font-semibold">{orderStatusLabel(update.status)}</span>.
                <span className="text-xs text-secondary"> (simulated delivery)</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="overflow-hidden rounded-[24px] border border-line bg-surface shadow-card">
        <div className="relative">
          <div
            ref={messagesRef}
            onScroll={handleScroll}
            aria-label="Conversation with Twiggy Genie"
            className={`space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-5 ${
              state.messages.length === 0 ? "h-[54dvh] min-h-[380px]" : "h-[48dvh] min-h-[320px]"
            }`}
          >
            {state.messages.length === 0 ? (
              <div className="animate-fade mx-auto flex h-full max-w-xl flex-col justify-center">
                <div className="flex flex-col items-center text-center">
                  <DishArt name="Masala Dosa" className="h-16 w-16 sm:h-20 sm:w-20" rounded="rounded-[20px]" />
                  <p className="font-display text-[26px] font-semibold leading-tight tracking-tight sm:text-[30px]">
                    What should we find?
                  </p>
                  <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-secondary sm:text-sm">
                    Tell Genie your mood, budget or a dish. It checks your diet, allergies and live menus, and always asks before placing an order. Write in English or Hinglish.
                  </p>
                </div>
                <p className="mt-5 text-center text-xs font-bold uppercase tracking-[0.12em] text-success">
                  Try a prompt
                </p>
                <ul className="mt-2.5 grid gap-2">
                  {prompts.map((prompt) => (
                    <li key={prompt}>
                      <button
                        type="button"
                        disabled={streaming}
                        onClick={() => fillComposer(prompt)}
                        className="pressable group flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-left text-sm text-ink hover:border-leaf hover:bg-leaf-soft disabled:opacity-50"
                      >
                        <span>{prompt}</span>
                        <span aria-hidden="true" className="shrink-0 text-xs text-secondary transition-transform group-hover:translate-x-0.5">
                          Edit in box
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 hidden text-center text-xs leading-relaxed text-secondary sm:block">
                  Starters only fill the message box. Nothing is sent until you press Send. Genie checks your profile and the live menu before it suggests anything.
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
                  onReadAloud={() => toggleReadAloud(message.id, message.text)}
                  readAloudActive={speakingId === message.id}
                  canReadAloud={speechSupported}
                />
              ))
            )}
          </div>
          {showJump ? (
            <button
              type="button"
              onClick={jumpToLatest}
              className="pressable animate-fade absolute bottom-3 left-1/2 inline-flex min-h-9 -translate-x-1/2 items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 py-1.5 text-xs font-semibold text-ink shadow-float"
            >
              Jump to latest
              <span aria-hidden="true">↓</span>
            </button>
          ) : null}
        </div>

        <div className="border-t border-line bg-surface p-3 sm:p-4">
          {pendingTranscript ? (
            <div
              role="status"
              className="animate-rise mb-3 rounded-xl border border-leaf bg-leaf-soft p-3 text-sm"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-bold uppercase tracking-[0.1em] text-success">
                    Heard
                  </p>
                  <p className="mt-0.5 break-words text-ink">{pendingTranscript}</p>
                </div>
                <button
                  type="button"
                  aria-label="Discard transcript"
                  onClick={() => setPendingTranscript(null)}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-secondary hover:bg-surface hover:text-ink"
                >
                  <CloseIcon />
                </button>
              </div>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={insertTranscript}
                  className="pressable min-h-10 rounded-xl bg-action px-3.5 py-2 text-sm font-semibold text-on-action hover:bg-action-hover"
                >
                  Add to message
                </button>
                <button
                  type="button"
                  onClick={() => setPendingTranscript(null)}
                  className="pressable min-h-10 rounded-xl border border-line bg-surface px-3.5 py-2 text-sm font-semibold text-ink hover:bg-raised"
                >
                  Discard
                </button>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-secondary">
                Speech is never sent as approval. Check the words and press Send yourself.
              </p>
            </div>
          ) : null}
          {inputError ? (
            <p role="alert" className="mb-2 text-sm font-semibold text-danger">
              {inputError}
            </p>
          ) : null}
          <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1">
              <label htmlFor="chat-composer" className="sr-only">
                Message Twiggy Genie
              </label>
              <textarea
                ref={composerRef}
                id="chat-composer"
                name="message"
                rows={1}
                maxLength={MAX_MESSAGE_LENGTH}
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setInputError(null);
                }}
                onKeyDown={handleKeyDown}
                aria-describedby="chat-composer-hint"
                className="block max-h-[168px] min-h-11 w-full resize-none rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-base leading-relaxed text-ink placeholder:text-secondary/70 focus:border-focus focus:bg-surface focus:outline-none focus:ring-2 focus:ring-[var(--ring-soft)] sm:text-[15px]"
                placeholder="Ask for a dish, a cart change or your order…"
              />
            </div>
            {active ? (
              <VoiceInput
                disabled={streaming}
                onTranscript={(text) => setPendingTranscript(text)}
                onRecordingStart={stopSpeaking}
              />
            ) : null}
            {streaming ? (
              <button
                type="button"
                onClick={stopStreaming}
                className="pressable inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm font-semibold text-ink hover:bg-raised"
              >
                <StopIcon className="h-4 w-4" />
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={draft.trim().length === 0}
                className="pressable inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-action px-4 py-2.5 text-sm font-semibold text-on-action hover:bg-action-hover disabled:opacity-50"
              >
                <SendIcon className="h-4 w-4" />
                Send
              </button>
            )}
          </form>
          <p id="chat-composer-hint" className="mt-2 text-xs leading-relaxed text-secondary">
            Enter sends. Shift+Enter adds a new line. Genie never places an order without your clear approval. Delivery is simulated and no payment is taken. Read-aloud is off unless you press the button on a reply.
          </p>
        </div>
      </div>
    </section>
  );
}
