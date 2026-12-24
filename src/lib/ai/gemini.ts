import "server-only";
import { createGoogle } from "@ai-sdk/google";
import type { LanguageModel } from "ai";

// Optional second provider. It answers a model step only when Groq rejects or
// fails before showing any output. Without GEMINI_API_KEY nothing changes.

export const GEMINI_FALLBACK_MODEL = "gemini-3.5-flash-lite";

function geminiApiKey(): string | null {
  return process.env.GEMINI_API_KEY?.trim() || null;
}

export function hasGeminiFallback(): boolean {
  return geminiApiKey() !== null;
}

export function geminiFallbackSettings() {
  const apiKey = geminiApiKey();
  if (!apiKey) return null;
  const google = createGoogle({ apiKey, fetch: (input, init) => fetch(input, init) });
  return { model: google(GEMINI_FALLBACK_MODEL) as LanguageModel, maxRetries: 0 };
}
