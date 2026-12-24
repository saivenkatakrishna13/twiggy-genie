import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createRouteClient: vi.fn() }));

import {
  createIntegrationHarness,
  disposeAllHarnesses,
  eventsOfType,
  nextMessageId,
  runChat,
} from "./harness";

const TEST_KEY = "synthetic-gemini-key";

type GeminiPart = {
  text?: string;
  functionCall?: { name: string; args: unknown };
  functionResponse?: { name: string };
  thoughtSignature?: string;
};
type GeminiRequest = {
  url: string;
  headers: Headers;
  body: {
    contents: { role: string; parts: GeminiPart[] }[];
    systemInstruction?: { parts: { text: string }[] };
    tools?: unknown;
  };
};

function reply(...parts: GeminiPart[]): Response {
  const event = {
    candidates: [{ content: { role: "model", parts }, finishReason: "STOP" }],
    usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, totalTokenCount: 120 },
  };
  return new Response(`data: ${JSON.stringify(event)}\n\n`, {
    headers: { "content-type": "text/event-stream" },
  });
}

// Adds a scripted Gemini endpoint in front of the shared harness network.
function scriptGemini(...responses: Response[]): GeminiRequest[] {
  const requests: GeminiRequest[] = [];
  const inner = globalThis.fetch;
  vi.stubGlobal("fetch", (async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (new URL(url).hostname !== "generativelanguage.googleapis.com") return inner(input, init);
    requests.push({ url, headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
    const next = responses.shift();
    if (!next) throw new Error("No scripted Gemini response left.");
    return next;
  }) as typeof fetch);
  return requests;
}

const textOf = (events: { type: string; text?: string }[]) =>
  events.filter((event) => event.type === "text_delta").map((event) => event.text ?? "").join("");

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(async () => {
  await disposeAllHarnesses();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("integration: Gemini fallback", () => {
  it("answers with Gemini at once instead of waiting for a long Groq limit", async () => {
    const h = await createIntegrationHarness([{ kind: "error", status: 429, retryAfter: "20" }]);
    vi.stubEnv("GEMINI_API_KEY", TEST_KEY);
    const gemini = scriptGemini(reply({ text: "What are you in the mood for?" }));
    const started = Date.now();
    const chat = await runChat(h, { message: "Surprise me", message_id: nextMessageId("fallback") });

    expect(Date.now() - started).toBeLessThan(5000);
    expect(eventsOfType(chat.events, "error")).toEqual([]);
    expect(textOf(chat.events)).toBe("What are you in the mood for?");
    expect(h.groq.requests).toHaveLength(1);
    expect(gemini).toHaveLength(1);
    expect(gemini[0].url).toContain("gemini-3.5-flash-lite");
    expect(gemini[0].url).not.toContain(TEST_KEY);
    expect(gemini[0].headers.get("x-goog-api-key")).toBe(TEST_KEY);
    expect(gemini[0].body.systemInstruction?.parts[0].text).toContain("Stored customer profile");
    expect(JSON.stringify(gemini[0].body.tools)).toContain("search_restaurants");
    expect(JSON.stringify(gemini[0].body.tools)).not.toContain("place_order");
    expect(eventsOfType(chat.events, "end")[0]?.usage).toEqual({
      input_tokens: 100,
      output_tokens: 20,
      total_tokens: 120,
      tool_calls: 0,
      model_calls: 1,
      fallback_model_calls: 1,
    });
    expect(chat.raw).not.toContain(TEST_KEY);
  });

  it("continues a started turn on Gemini, keeps tool results and returns its signatures", async () => {
    const h = await createIntegrationHarness([
      { kind: "tool", calls: [{ id: "call-search", name: "search_restaurants", args: {} }] },
      { kind: "error", status: 429, retryAfter: "20" },
    ]);
    vi.stubEnv("GEMINI_API_KEY", TEST_KEY);
    const gemini = scriptGemini(
      reply({ functionCall: { name: "view_cart", args: {} }, thoughtSignature: "signature-one" }),
      reply({ text: "Your cart is empty." }),
    );
    const chat = await runChat(h, { message: "Find dinner", message_id: nextMessageId("handoff") });

    expect(eventsOfType(chat.events, "error")).toEqual([]);
    expect(eventsOfType(chat.events, "tool_finish")).toEqual([
      { type: "tool_finish", tool: "search_restaurants", ok: true },
      { type: "tool_finish", tool: "view_cart", ok: true },
    ]);
    expect(h.groq.requests).toHaveLength(2);
    expect(gemini).toHaveLength(2);
    const callParts = (request: GeminiRequest) =>
      request.body.contents.flatMap((content) => content.parts).filter((part) => part.functionCall);
    // Groq calls carry no signature, so the documented placeholder is used.
    expect(callParts(gemini[0]).map((part) => part.thoughtSignature)).toEqual([
      "skip_thought_signature_validator",
    ]);
    expect(callParts(gemini[1]).at(-1)?.thoughtSignature).toBe("signature-one");
    expect(eventsOfType(chat.events, "end")[0]?.usage).toMatchObject({
      model_calls: 3,
      fallback_model_calls: 2,
      tool_calls: 2,
    });
  });

  it("shows one safe busy notice when both providers are limited", async () => {
    const h = await createIntegrationHarness([{ kind: "error", status: 429, retryAfter: "20" }]);
    vi.stubEnv("GEMINI_API_KEY", TEST_KEY);
    scriptGemini(
      Response.json({ error: { code: 429, message: "Gemini diagnostic", status: "RESOURCE_EXHAUSTED" } }, { status: 429 }),
    );
    const chat = await runChat(h, { message: "Find dinner", message_id: nextMessageId("both") });
    const errors = eventsOfType(chat.events, "error");
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ code: "model_rate_limited", retry_after_seconds: 20 });
    expect(chat.raw).not.toContain("diagnostic");
    expect(chat.raw).not.toContain(TEST_KEY);
  });

  it("does not quote Groq's wait time when Gemini stops partway through a reply", async () => {
    const h = await createIntegrationHarness([{ kind: "error", status: 429, retryAfter: "20" }]);
    vi.stubEnv("GEMINI_API_KEY", TEST_KEY);
    const part = { candidates: [{ content: { role: "model", parts: [{ text: "I cannot order" }] } }] };
    let sent = false;
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (sent) {
          await new Promise((resolve) => setTimeout(resolve, 20));
          controller.error(new Error("connection lost"));
          return;
        }
        sent = true;
        controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(part)}\n\n`));
      },
    });
    scriptGemini(new Response(stream, { headers: { "content-type": "text/event-stream" } }));
    const chat = await runChat(h, { message: "Order peanuts", message_id: nextMessageId("broken") });
    expect(textOf(chat.events)).toBe("I cannot order");
    const errors = eventsOfType(chat.events, "error");
    expect(errors).toHaveLength(1);
    expect(errors[0].code).toBe("model_unavailable");
    expect(errors[0].retry_after_seconds).toBeUndefined();
  });

  it("does not restart on Gemini after part of a reply was already shown", async () => {
    const delta = { choices: [{ index: 0, delta: { content: "Here are" }, finish_reason: null }] };
    const failure = { error: { message: "connection lost", type: "server_error" } };
    const broken = `data: ${JSON.stringify(delta)}\n\ndata: ${JSON.stringify(failure)}\n\n`;
    const h = await createIntegrationHarness([
      { kind: "raw", response: new Response(broken, { headers: { "content-type": "text/event-stream" } }) },
    ]);
    vi.stubEnv("GEMINI_API_KEY", TEST_KEY);
    const gemini = scriptGemini(reply({ text: "Duplicate reply" }));
    const chat = await runChat(h, { message: "Find dinner", message_id: nextMessageId("partial") });
    expect(textOf(chat.events)).toBe("Here are");
    expect(eventsOfType(chat.events, "error")).toHaveLength(1);
    expect(gemini).toHaveLength(0);
  });
});
