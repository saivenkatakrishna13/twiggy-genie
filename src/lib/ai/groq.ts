import "server-only";
import { setTimeout as sleep } from "node:timers/promises";
import { createGroq, type GroqProviderSettings } from "@ai-sdk/groq";
import { hasGeminiFallback } from "./gemini";

const MAX_RETRIES = 2;
// Groq's 8k TPM tier asked for 17-26 s during the Task 16 live run. This stays
// below the 40 s model-call timeout, retries at most twice, and still refuses
// long Retry-After values such as 60 s.
const MAX_TOTAL_WAIT_MS = 30000;
// A second provider answers sooner than a long wait for Groq capacity.
const MAX_WAIT_WITH_FALLBACK_MS = 1500;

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
  let remaining = hasGeminiFallback() ? MAX_WAIT_WITH_FALLBACK_MS : MAX_TOTAL_WAIT_MS;
  let reportedLimit = false;
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, init);
    if (response.status === 429 && !reportedLimit) {
      reportedLimit = true;
      console.warn("Groq rate limit reached (HTTP 429)", {
        retryAfter: response.headers.get("retry-after"),
        requestsRemainingToday: response.headers.get("x-ratelimit-remaining-requests"),
        tokensRemainingThisMinute: response.headers.get("x-ratelimit-remaining-tokens"),
      });
    }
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

// Omit service_tier by default. Ineligible projects reject "auto" with HTTP 400.
export const groqChatSettings = {
  model: groq("openai/gpt-oss-120b"),
  get providerOptions() {
    return process.env.GROQ_SERVICE_TIER === "auto"
      ? { groq: { serviceTier: "auto" as const } }
      : {};
  },
  maxRetries: 0, // Avoid multiplying the retries above with SDK retries.
} as const;
