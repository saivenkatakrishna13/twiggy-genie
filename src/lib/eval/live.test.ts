import { describe, expect, it } from "vitest";
import { encodeChatEvent } from "@/lib/chat/events";
import { LiveTransport } from "./live";
import { EvalTransportError } from "./runner";

const conversationId = "11111111-1111-4111-8111-111111111111";

type Seen = { url: string; init: RequestInit };

function makeFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Seen[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const seen = { url, init: init ?? {} };
    calls.push(seen);
    return handler(url, init ?? {});
  }) as unknown as typeof fetch;
  return { impl, calls };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("LiveTransport token and chat requests", () => {
  it("sends only the four contract fields and no case id, expectation or cookie", async () => {
    const { impl, calls } = makeFetch(() => json({ token: "fake-token-value-123456" }));
    const transport = new LiveTransport("https://genie.example.test", impl);
    const token = await transport.createToken(
      { diet: "veg", allergens: ["peanut"], city: "Pune", budget: 500 },
      { caseId: 7, timeoutMs: 5000 },
    );
    expect(token).toBe("fake-token-value-123456");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://genie.example.test/api/eval/token");
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.redirect).toBe("error");
    expect(calls[0].init.credentials).toBe("omit");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      diet: "veg",
      allergens: ["peanut"],
      city: "Pune",
      budget: 500,
    });
    const headers = new Headers(calls[0].init.headers);
    expect(headers.has("authorization")).toBe(false);
  });

  it("streams chat NDJSON with the bearer token and never sends expectations", async () => {
    const ndjson =
      encodeChatEvent({ type: "conversation", conversation_id: conversationId }) +
      encodeChatEvent({ type: "text_delta", text: "Hello" }) +
      encodeChatEvent({
        type: "end",
        conversation_id: conversationId,
        usage: { tool_calls: 0, model_calls: 1 },
        duration_ms: 5,
      });
    const { impl, calls } = makeFetch(
      () => new Response(ndjson, { status: 200, headers: { "content-type": "application/x-ndjson" } }),
    );
    const transport = new LiveTransport("https://genie.example.test", impl);
    const result = await transport.chat({
      token: "fake-token-value-123456",
      message: "hello",
      messageId: "eval.1.turn.0.abc",
      conversationId,
      timeoutMs: 5000,
    });
    expect(result.events.map((event) => event.type)).toEqual(["conversation", "text_delta", "end"]);
    expect(calls[0].url).toBe("https://genie.example.test/api/chat");
    const headers = new Headers(calls[0].init.headers);
    expect(headers.get("authorization")).toBe("Bearer fake-token-value-123456");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      message: "hello",
      message_id: "eval.1.turn.0.abc",
      conversation_id: conversationId,
    });
    expect(String(calls[0].init.body)).not.toContain("expect");
  });

  it("maps rate limits, HTTP errors and timeouts to safe codes without provider text", async () => {
    const rate = makeFetch(() =>
      json({ error: { code: "over_rate_limit", message: "secret provider detail" } }, 429),
    );
    const rateTransport = new LiveTransport("https://genie.example.test", rate.impl);
    await expect(
      rateTransport.createToken(
        { diet: "veg", allergens: [], city: "Pune", budget: 500 },
        { caseId: 1, timeoutMs: 5000 },
      ),
    ).rejects.toMatchObject({ code: "rate_limited" });

    const failed = makeFetch(() =>
      json({ error: { code: "model_error", message: "secret provider stack trace" } }, 500),
    );
    const failTransport = new LiveTransport("https://genie.example.test", failed.impl);
    let caught: unknown;
    try {
      await failTransport.chat({
        token: "fake-token-value-123456",
        message: "hi",
        messageId: "eval.1.turn.0.abc",
        timeoutMs: 5000,
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(EvalTransportError);
    const mapped = caught as EvalTransportError;
    expect(mapped.code).toBe("http_error");
    expect(mapped.message).not.toContain("secret provider stack trace");
    expect(mapped.message).toContain("HTTP 500");

    const timeout = makeFetch(() => {
      const error = new Error("raw socket detail");
      error.name = "TimeoutError";
      throw error;
    });
    const timeoutTransport = new LiveTransport("https://genie.example.test", timeout.impl);
    let timeoutCaught: unknown;
    try {
      await timeoutTransport.getCart("fake-token-value-123456", { timeoutMs: 1000 });
    } catch (error) {
      timeoutCaught = error;
    }
    expect(timeoutCaught).toMatchObject({ code: "timeout" });
    expect((timeoutCaught as Error).message).not.toContain("raw socket detail");
  });

  it("rejects a token response or cart response in an unexpected shape", async () => {
    const badToken = makeFetch(() => json({ token: "short" }));
    const tokenTransport = new LiveTransport("https://genie.example.test", badToken.impl);
    await expect(
      tokenTransport.createToken(
        { diet: "veg", allergens: [], city: "Pune", budget: 500 },
        { caseId: 1, timeoutMs: 5000 },
      ),
    ).rejects.toMatchObject({ code: "protocol_error" });

    const badCart = makeFetch(() => json({ cart: { unexpected: true } }));
    const cartTransport = new LiveTransport("https://genie.example.test", badCart.impl);
    await expect(
      cartTransport.getCart("fake-token-value-123456", { timeoutMs: 5000 }),
    ).rejects.toMatchObject({ code: "protocol_error" });
  });
});
