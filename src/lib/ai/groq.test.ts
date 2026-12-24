import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { generateText, streamText } from "ai";
import { groqChatSettings } from "./groq";

vi.mock("server-only", () => ({}));

const sleepState = vi.hoisted(() => ({ calls: [] as number[] }));
vi.mock("node:timers/promises", () => ({
  setTimeout: async (ms: number, _value?: unknown, options?: { signal?: AbortSignal }) => {
    sleepState.calls.push(ms);
    if (options?.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
  },
}));

const send = vi.fn<typeof fetch>();
const request = () => ({ ...groqChatSettings, prompt: "List vegetarian options" });
beforeEach(() => {
  vi.stubEnv("GROQ_API_KEY", "test-only");
  vi.stubEnv("GROQ_SERVICE_TIER", "");
  sleepState.calls = [];
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("fetch", send);
});
afterEach(() => {
  send.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function rejected(status: number, delay = "0") {
  return Response.json({ error: { message: "Request rejected" } }, {
    status, headers: { "retry-after": delay },
  });
}

it("uses automatic capacity routing and recovers from 429 and 498", async () => {
  vi.stubEnv("GROQ_SERVICE_TIER", "auto");
  send.mockResolvedValueOnce(rejected(429))
    .mockResolvedValueOnce(rejected(498))
    .mockResolvedValueOnce(Response.json({
      choices: [{ index: 0, message: { role: "assistant", content: "Dal" }, finish_reason: "stop" }],
    }));
  expect((await generateText(request())).text).toBe("Dal");
  expect(send).toHaveBeenCalledTimes(3);
  for (const [, init] of send.mock.calls) {
    expect(JSON.parse(String(init?.body))).toMatchObject({
      service_tier: "auto", model: "openai/gpt-oss-120b",
    });
    expect(init?.body).toEqual(send.mock.calls[0][1]?.body);
  }
});

it("defaults to standard routing and logs quota headers once without secrets", async () => {
  send.mockImplementation(async () => {
    const response = rejected(429);
    response.headers.set("x-ratelimit-remaining-requests", "0");
    response.headers.set("x-ratelimit-remaining-tokens", "721");
    response.headers.set("x-private", "test-only");
    return response;
  });
  await expect(generateText(request())).rejects.toMatchObject({ statusCode: 429 });
  expect(JSON.parse(String(send.mock.calls[0][1]?.body))).not.toHaveProperty("service_tier");
  expect(console.warn).toHaveBeenCalledTimes(1);
  expect(console.warn).toHaveBeenCalledWith("Groq rate limit reached (HTTP 429)", {
    retryAfter: "0", requestsRemainingToday: "0", tokensRemainingThisMinute: "721",
  });
});

it.each([[401, "0", 1], [429, "60", 1], [429, "0", 3], [498, "0", 3]])(
  "bounds retries for HTTP %i with Retry-After %s", async (status, delay, calls) => {
    send.mockImplementation(async () => rejected(status, delay));
    await expect(generateText(request())).rejects.toMatchObject({ statusCode: status });
    expect(send).toHaveBeenCalledTimes(calls);
  },
);

it("waits for a Groq Retry-After within the 30 second capacity budget", async () => {
  send.mockResolvedValueOnce(rejected(429, "12")).mockResolvedValueOnce(
    Response.json({
      choices: [{ index: 0, message: { role: "assistant", content: "Dal" }, finish_reason: "stop" }],
    }),
  );
  expect((await generateText(request())).text).toBe("Dal");
  expect(sleepState.calls).toEqual([12_000]);
  expect(send).toHaveBeenCalledTimes(2);
});

it("waits for the 26 second Retry-After that failed the Task 16 live run", async () => {
  send.mockResolvedValueOnce(rejected(429, "26")).mockResolvedValueOnce(
    Response.json({
      choices: [{ index: 0, message: { role: "assistant", content: "Dal" }, finish_reason: "stop" }],
    }),
  );
  expect((await generateText(request())).text).toBe("Dal");
  expect(sleepState.calls).toEqual([26_000]);
  expect(send).toHaveBeenCalledTimes(2);
});

it("stops waiting when the caller cancels", async () => {
  const controller = new AbortController();
  send.mockImplementationOnce(async () => {
    controller.abort();
    return rejected(429, "3");
  });
  await expect(generateText({ ...request(), abortSignal: controller.signal })).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
});

it("streams once after a capacity rejection", async () => {
  const event = { choices: [{ index: 0, delta: { content: "Dal" }, finish_reason: "stop" }] };
  send.mockResolvedValueOnce(rejected(498)).mockResolvedValueOnce(
    new Response(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`, {
      headers: { "content-type": "text/event-stream" },
    }),
  );
  expect(await streamText(request()).text).toBe("Dal");
  expect(send).toHaveBeenCalledTimes(2);
});
