import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createRouteClient: vi.fn() }));

import { createRouteClient } from "@/lib/supabase/server";
import { createVoiceController, type MediaRecorderLike } from "@/lib/voice/recorder";
import { toolNamesFromRequest } from "@/test/scripted-groq";
import { POST as voicePost } from "@/app/api/voice/transcribe/route";
import {
  cookieClientFor,
  conversationIdOf,
  createIntegrationHarness,
  disposeAllHarnesses,
  eventsOfType,
  nextMessageId,
  postChat,
  runChat,
} from "./harness";

const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01]);

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.mocked(createRouteClient).mockReset();
});

afterEach(async () => {
  await disposeAllHarnesses();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const textOf = (events: { type: string; text?: string }[]) =>
  events
    .filter((event) => event.type === "text_delta")
    .map((event) => event.text ?? "")
    .join("");

describe("integration: Genie chat, streaming reliability and voice", () => {
  it("17. searches, adds, previews and places an order after explicit yes without exposing placement to the model", async () => {
    const h = await createIntegrationHarness();

    h.groq.enqueue(
      { kind: "tool", calls: [{ id: "call-search", name: "search_restaurants", args: {} }] },
      { kind: "text", text: "I found Spice Route with safe vegetarian options." },
    );
    const searched = await runChat(h, {
      message: "Find a vegetarian dinner",
      message_id: nextMessageId("search"),
    });
    expect(searched.response.status).toBe(200);
    expect(eventsOfType(searched.events, "error")).toEqual([]);
    expect(eventsOfType(searched.events, "tool_finish")).toEqual([
      { type: "tool_finish", tool: "search_restaurants", ok: true },
    ]);
    const conversationId = conversationIdOf(searched.events);
    const offeredTools = toolNamesFromRequest(h.groq.requests[0]);
    expect(offeredTools).toContain("search_restaurants");
    expect(offeredTools).not.toContain("place_order");

    h.groq.enqueue(
      {
        kind: "tool",
        calls: [{ id: "call-add", name: "add_to_cart", args: { dish_id: "D2001" } }],
      },
      { kind: "text", text: "Added Paneer Tikka to your cart." },
    );
    const added = await runChat(h, {
      message: "Add Paneer Tikka",
      conversation_id: conversationId,
      message_id: nextMessageId("add"),
    });
    expect(added.response.status).toBe(200);
    expect(eventsOfType(added.events, "error")).toEqual([]);
    const cart = eventsOfType(added.events, "cart_summary")[0]?.cart;
    expect(cart?.restaurant).toEqual({ id: "R101", name: "Spice Route" });
    expect(cart?.total_inr).toBe(200);

    h.groq.enqueue({
      kind: "tool",
      calls: [{ id: "call-preview", name: "preview_order", args: {} }],
    });
    const preview = await runChat(h, {
      message: "Preview my order",
      conversation_id: conversationId,
      message_id: nextMessageId("preview"),
    });
    expect(preview.response.status).toBe(200);
    expect(eventsOfType(preview.events, "error")).toEqual([]);
    expect(eventsOfType(preview.events, "preview")[0]?.preview.total_inr).toBe(200);
    expect(eventsOfType(preview.events, "approval_required")[0]).toMatchObject({
      kind: "order",
      total_inr: 200,
    });
    const pending = [...h.chat.state.pendingActions.values()].find(
      (row) => row.status === "pending",
    );
    expect(pending).toBeDefined();
    expect(preview.raw).not.toContain(pending!.confirmation_id);
    expect(preview.raw).not.toContain("confirmation_id");
    for (const body of h.groq.requests) {
      expect(toolNamesFromRequest(body)).not.toContain("place_order");
      expect(JSON.stringify(body.messages ?? [])).not.toContain(pending!.confirmation_id);
    }

    const placeOrderCalls = () =>
      h.fake.state.calls.filter((call) => call.path === "/rest/v1/rpc/place_order");
    expect(placeOrderCalls()).toHaveLength(0);

    const yes = await runChat(h, {
      message: "yes",
      conversation_id: conversationId,
      message_id: nextMessageId("yes"),
    });
    expect(yes.response.status).toBe(200);
    expect(eventsOfType(yes.events, "error")).toEqual([]);
    const order = eventsOfType(yes.events, "order_status")[0]?.order;
    expect(order).toMatchObject({
      status: "PLACED",
      total_inr: 200,
      restaurant: { id: "R101", name: "Spice Route" },
      items: [{ dish_id: "D2001", quantity: 1, line_total_inr: 200 }],
      high_value: false,
      second_approval_used: false,
    });
    expect(yes.raw).not.toContain(pending!.confirmation_id);
    expect(placeOrderCalls()).toHaveLength(1);
    expect(pending!.status).toBe("consumed");
  });

  it("17b. loads tools, history and profile at the same time before the first model call", async () => {
    const h = await createIntegrationHarness([{ kind: "text", text: "Hello" }]);
    const inner = globalThis.fetch;
    const spans = new Map<string, { start: number; end: number }>();
    let clock = 0;
    vi.stubGlobal("fetch", (async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const name = url.pathname.split("/").at(-1) ?? "";
      const start = ++clock;
      await new Promise((resolve) => setTimeout(resolve, 15));
      const response = await inner(input, init);
      if (!spans.has(name)) spans.set(name, { start, end: ++clock });
      return response;
    }) as typeof fetch);
    const chat = await runChat(h, { message: "Hi", message_id: nextMessageId("parallel") });
    expect(eventsOfType(chat.events, "error")).toEqual([]);
    const cancel = spans.get("cancel_chat_pending_actions")!;
    expect(spans.get("chat_messages")!.start).toBeLessThan(cancel.end);
    expect(spans.get("profiles")!.start).toBeLessThan(cancel.end);
    // The new user message must be stored before history is read.
    expect(spans.get("begin_chat_turn")!.end).toBeLessThan(spans.get("chat_messages")!.start);
  });

  it("18. aborted streaming never saves a reply or performs mutating calls", async () => {
    const h = await createIntegrationHarness();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    h.groq.enqueue({ kind: "deferred", gate, text: "This reply must never be saved." });

    const controller = new AbortController();
    const response = await postChat(
      h,
      { message: "Slow request", message_id: nextMessageId("abort") },
      { signal: controller.signal },
    );
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);
    await reader.cancel();
    controller.abort();
    release();

    for (let attempt = 0; attempt < 50; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (h.groq.requests.length > 0) break;
    }
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(h.groq.requests.length).toBeLessThanOrEqual(1);
    expect(h.chat.state.messages.filter((row) => row.role === "assistant")).toEqual([]);
    const mutating = h.fake.state.calls.filter(
      (call) =>
        call.path === "/rest/v1/rpc/place_order" ||
        call.path === "/rest/v1/rpc/apply_cart_mutation" ||
        call.path === "/rest/v1/rpc/cancel_order",
    );
    expect(mutating).toEqual([]);
  });

  it("19. retries provider rate limits and returns a safe busy error after three attempts", async () => {
    const h = await createIntegrationHarness([
      { kind: "error", status: 429, retryAfter: "0" },
      { kind: "text", text: "Recovered after one retry." },
    ]);
    const recovered = await runChat(h, {
      message: "Recommend dinner",
      message_id: nextMessageId("retry"),
    });
    expect(recovered.response.status).toBe(200);
    expect(eventsOfType(recovered.events, "error")).toEqual([]);
    expect(textOf(recovered.events)).toContain("Recovered");
    expect(h.groq.requests).toHaveLength(2);

    h.groq.enqueue(
      { kind: "error", status: 429, retryAfter: "0" },
      { kind: "error", status: 429, retryAfter: "0" },
      { kind: "error", status: 429, retryAfter: "0" },
    );
    const failed = await runChat(h, {
      message: "Recommend dinner again",
      message_id: nextMessageId("rate-limited"),
    });
    expect(failed.response.status).toBe(200);
    const error = eventsOfType(failed.events, "error")[0];
    expect(error?.code).toBe("model_rate_limited");
    expect(error?.message.toLowerCase()).toContain("try again");
    expect(failed.raw).not.toContain("Provider diagnostic");
    expect(failed.raw).not.toContain("diagnostic");
    expect(eventsOfType(failed.events, "order_status")).toEqual([]);
    expect(eventsOfType(failed.events, "text_delta")).toEqual([]);
    expect(h.groq.requests).toHaveLength(5);

    // The failure shows one error notice and is never saved as a reply, so the
    // user cannot see the same error twice or have a retry replay it.
    const assistants = h.chat.state.messages.filter((row) => row.role === "assistant");
    expect(assistants).toHaveLength(1);
    expect(JSON.stringify(assistants)).not.toContain("try again");
    expect(failed.raw.split("try again").length - 1).toBe(1);
    expect(h.fake.state.calls.filter((call) => call.path === "/rest/v1/rpc/place_order")).toEqual(
      [],
    );
  });

  it("20. shows a safe voice error when the provider fails and typed chat still works", async () => {
    const h = await createIntegrationHarness();
    vi.mocked(createRouteClient).mockResolvedValue(
      cookieClientFor(h, h.userIdA, h.userAEmail, h.tokenA),
    );
    // The default harness voice provider returns 500 with a private diagnostic.
    h.setVoiceProvider(() =>
      Response.json({ error: { message: "provider diagnostic secret" } }, { status: 500 }),
    );

    const states: { status: string; message: string | null }[] = [];
    const transcripts: string[] = [];
    let clock = 1_000;
    const stream = { getTracks: () => [{ stop: () => {} }] };
    const recorder: MediaRecorderLike & { fireData: (size: number) => void } = {
      mimeType: "audio/webm",
      state: "inactive",
      ondataavailable: null,
      onstop: null,
      onerror: null,
      start: () => {
        recorder.state = "recording";
      },
      stop: () => {
        recorder.state = "inactive";
        recorder.onstop?.();
      },
      fireData: (size: number) => {
        recorder.ondataavailable?.({ data: { size, type: "audio/webm" } });
      },
    };
    const fetchImpl: typeof fetch = async (input, init) => {
      const raw =
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (raw.endsWith("/api/voice/transcribe")) {
        return voicePost(
          new Request("http://localhost/api/voice/transcribe", {
            method: init?.method ?? "POST",
            headers: init?.headers,
            body: init?.body,
            signal: init?.signal,
          }),
        );
      }
      return fetch(input, init);
    };

    const controller = createVoiceController({
      getMedia: async () => stream,
      createRecorder: () => recorder,
      isTypeSupported: (mime) => mime === "audio/webm",
      createBlob: (parts, options) =>
        new Blob(
          [WEBM.slice(0, parts.reduce((sum, part) => sum + part.size, 0) || WEBM.length)],
          { type: options.type },
        ),
      fetchImpl,
      now: () => clock,
      setIntervalImpl: () => 1,
      clearIntervalImpl: () => {},
      onTranscript: (text) => transcripts.push(text),
      onStateChange: (snapshot) => states.push({ ...snapshot }),
    });

    await controller.start();
    expect(controller.getSnapshot().status).toBe("recording");
    recorder.fireData(WEBM.length);
    clock = 3_000;
    controller.stop();

    for (let attempt = 0; attempt < 100; attempt++) {
      if (controller.getSnapshot().status === "error") break;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const snapshot = controller.getSnapshot();
    expect(snapshot.status).toBe("error");
    expect(snapshot.message ?? "").toContain("type your message");
    expect(snapshot.message ?? "").not.toContain("diagnostic");
    expect(h.voiceProviderCalls).toHaveLength(1);
    expect(transcripts).toEqual([]);
    expect(states.some((state) => state.status === "transcribing")).toBe(true);
    controller.dispose();

    // Typed chat still works for the same signed-in customer.
    h.groq.enqueue({ kind: "text", text: "Typed chat still works." });
    const typed = await runChat(h, {
      message: "Hello",
      message_id: nextMessageId("typed-after-voice"),
    });
    expect(typed.response.status).toBe(200);
    expect(eventsOfType(typed.events, "error")).toEqual([]);
    expect(textOf(typed.events)).toContain("Typed chat still works.");
    expect(h.groq.requests).toHaveLength(1);
  });
});
