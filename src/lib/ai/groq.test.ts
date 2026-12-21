import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { generateText, streamText } from "ai";
import { groqChatSettings } from "./groq";

vi.mock("server-only", () => ({}));

const send = vi.fn<typeof fetch>();
const request = { ...groqChatSettings, prompt: "List vegetarian options" };
beforeEach(() => {
  vi.stubEnv("GROQ_API_KEY", "test-only");
  vi.stubGlobal("fetch", send);
});
afterEach(() => {
  send.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function rejected(status: number, delay = "0") {
  return Response.json({ error: { message: "Request rejected" } }, {
    status, headers: { "retry-after": delay },
  });
}

it("uses automatic capacity routing and recovers from 429 and 498", async () => {
  send.mockResolvedValueOnce(rejected(429))
    .mockResolvedValueOnce(rejected(498))
    .mockResolvedValueOnce(Response.json({
      choices: [{ index: 0, message: { role: "assistant", content: "Dal" }, finish_reason: "stop" }],
    }));
  expect((await generateText(request)).text).toBe("Dal");
  expect(send).toHaveBeenCalledTimes(3);
  for (const [, init] of send.mock.calls) {
    expect(JSON.parse(String(init?.body))).toMatchObject({
      service_tier: "auto", model: "openai/gpt-oss-120b",
    });
    expect(init?.body).toEqual(send.mock.calls[0][1]?.body);
  }
});

it.each([[401, "0", 1], [429, "60", 1], [429, "0", 3], [498, "0", 3]])(
  "bounds retries for HTTP %i with Retry-After %s", async (status, delay, calls) => {
    send.mockImplementation(async () => rejected(status, delay));
    await expect(generateText(request)).rejects.toMatchObject({ statusCode: status });
    expect(send).toHaveBeenCalledTimes(calls);
  },
);

it("stops waiting when the caller cancels", async () => {
  const controller = new AbortController();
  send.mockImplementationOnce(async () => {
    controller.abort();
    return rejected(429, "3");
  });
  await expect(generateText({ ...request, abortSignal: controller.signal })).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
});

it("streams once after a capacity rejection", async () => {
  const event = { choices: [{ index: 0, delta: { content: "Dal" }, finish_reason: "stop" }] };
  send.mockResolvedValueOnce(rejected(498)).mockResolvedValueOnce(
    new Response(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`, {
      headers: { "content-type": "text/event-stream" },
    }),
  );
  expect(await streamText(request).text).toBe("Dal");
  expect(send).toHaveBeenCalledTimes(2);
});
