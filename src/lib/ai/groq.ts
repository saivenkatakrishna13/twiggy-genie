import "server-only";
import { setTimeout as sleep } from "node:timers/promises";
import { createGroq, type GroqProviderSettings } from "@ai-sdk/groq";

const MAX_RETRIES = 2;
const MAX_TOTAL_WAIT_MS = 5000;

function retryDelayMs(response: Response, attempt: number) {
  const value = response.headers.get("retry-after")?.trim();
  if (value) {
    const delay = /^\d+(\.\d+)?$/.test(value)
      ? Math.ceil(Number(value) * 1000)
      : Date.parse(value) - Date.now();
    if (delay >= 0) return delay;
  }
  return 250 * 2 ** attempt + Math.floor(Math.random() * 200);
}

// Retry only rejected model requests, never a tool execution or a started stream.
const fetchWithCapacityRetry: NonNullable<GroqProviderSettings["fetch"]> = async (
  url, init,
) => {
  let remaining = MAX_TOTAL_WAIT_MS;
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, init);
    if (
      (response.status !== 429 && response.status !== 498) ||
      attempt >= MAX_RETRIES ||
      typeof init?.body !== "string"
    ) return response;

    const delay = retryDelayMs(response, attempt);
    if (delay > remaining) return response;
    remaining -= delay;
    await response.body?.cancel();
    await sleep(delay, undefined, { signal: init.signal ?? undefined });
  }
};

const groq = createGroq({ fetch: fetchWithCapacityRetry });

// Spread into generateText or streamText. Groq routes overflow to Flex when eligible.
export const groqChatSettings = {
  model: groq("openai/gpt-oss-120b"),
  providerOptions: { groq: { serviceTier: "auto" } },
  maxRetries: 0, // Avoid multiplying the retries above with SDK retries.
} as const;
