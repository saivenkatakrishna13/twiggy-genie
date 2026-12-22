import { authenticateApiRequest } from "@/lib/auth/request";
import {
  errorResponse,
  json,
  rejectCrossSite,
  retryAfterHeaders,
  safeRetryAfter,
} from "@/lib/http";
import {
  baseContentType,
  MAX_MULTIPART_BYTES,
  validateAudio,
  VOICE_MAX_REQUESTS_PER_WINDOW,
  VOICE_MODEL,
  VOICE_PROVIDER_TIMEOUT_MS,
  VOICE_PROVIDER_URL,
  VOICE_WINDOW_MS,
} from "@/lib/voice/audio";
import { SlidingWindowLimiter } from "@/lib/voice/throttle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Per-process throttling. It is not shared between serverless instances; the
// provider's own rate limits remain the hard ceiling.
const limiter = new SlidingWindowLimiter({
  limit: VOICE_MAX_REQUESTS_PER_WINDOW,
  windowMs: VOICE_WINDOW_MS,
});

type BoundedRead =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; response: Response };

async function readBoundedBody(request: Request, limit: number): Promise<BoundedRead> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const length = Number(declared);
    if (Number.isFinite(length) && length > limit) {
      return {
        ok: false,
        response: errorResponse(413, "payload_too_large", "Recordings must be 3 MB or smaller."),
      };
    }
  }
  const reader = request.body?.getReader();
  if (!reader) {
    return {
      ok: false,
      response: errorResponse(400, "invalid_audio", "Send a recording as multipart form data."),
    };
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        void reader.cancel().catch(() => {});
        return {
          ok: false,
          response: errorResponse(413, "payload_too_large", "Recordings must be 3 MB or smaller."),
        };
      }
      chunks.push(value);
    }
  } catch {
    return {
      ok: false,
      response: errorResponse(400, "invalid_audio", "The recording could not be read. Try again."),
    };
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Already released or cancelled.
    }
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes };
}

function providerError(status: number, retryAfter: string | null): Response {
  if (status === 429) {
    const safe = safeRetryAfter(retryAfter);
    return errorResponse(
      429,
      "rate_limited",
      "Voice transcription is busy right now. Wait a moment, or type your message.",
      undefined,
      retryAfterHeaders(safe),
    );
  }
  if (status === 400 || status === 413 || status === 415 || status === 422) {
    return errorResponse(
      415,
      "unsupported_audio",
      "The recording could not be transcribed. Try again or type your message.",
    );
  }
  if (status === 401 || status === 403) {
    return errorResponse(503, "voice_unavailable", "Voice input is not available right now. You can still type.");
  }
  return errorResponse(
    503,
    "voice_unavailable",
    "Voice input is not available right now. Try again or type your message.",
  );
}

function combineSignals(requestSignal: AbortSignal, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  try {
    return AbortSignal.any([requestSignal, timeout]);
  } catch {
    return timeout;
  }
}

export async function POST(request: Request) {
  const crossSite = rejectCrossSite(request);
  if (crossSite) {
    return crossSite;
  }

  // Evaluation tokens are for commerce and chat, not paid transcription.
  if (request.headers.has("authorization")) {
    return errorResponse(401, "unauthenticated", "Sign in to use voice input.");
  }
  const auth = await authenticateApiRequest(request);
  if (!auth.ok) {
    return auth.response;
  }

  const limited = limiter.check(auth.user.id);
  if (!limited.allowed) {
    return errorResponse(
      429,
      "rate_limited",
      "Too many voice requests. Wait a moment, or type your message.",
      undefined,
      retryAfterHeaders(String(limited.retryAfterSeconds)),
    );
  }

  const contentType = request.headers.get("content-type");
  if (baseContentType(contentType) !== "multipart/form-data") {
    return errorResponse(
      415,
      "unsupported_media_type",
      "Send the recording as multipart form data.",
    );
  }

  const read = await readBoundedBody(request, MAX_MULTIPART_BYTES);
  if (!read.ok) {
    return read.response;
  }

  let form: FormData;
  try {
    form = await new Request("http://localhost/api/voice/transcribe", {
      method: "POST",
      headers: { "content-type": contentType ?? "" },
      body: read.bytes as unknown as BodyInit,
    }).formData();
  } catch {
    return errorResponse(400, "invalid_audio", "The recording could not be read. Try again.");
  }

  const entry = form.get("audio");
  if (!entry || typeof entry === "string") {
    return errorResponse(422, "empty_recording", "The recording is empty. Try again or type your message.");
  }
  const file = entry as File;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const validation = validateAudio({
    contentType: file.type || contentType,
    size: file.size,
    bytes,
  });
  if (!validation.ok) {
    return errorResponse(validation.status, validation.code, validation.message);
  }

  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    return errorResponse(
      503,
      "voice_not_configured",
      "Voice input is not available right now. You can still type.",
    );
  }

  // Provider request: fixed endpoint, bounded timeout, abort propagation, and
  // only the transcript is returned. No audio is saved to disk or storage.
  const providerForm = new FormData();
  providerForm.append(
    "file",
    new File([bytes], `recording.${validation.extension}`, { type: validation.mime }),
  );
  providerForm.append("model", VOICE_MODEL);
  providerForm.append("response_format", "json");
  // No language field: the provider detects the language.

  let response: Response;
  try {
    response = await fetch(VOICE_PROVIDER_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}` },
      body: providerForm,
      redirect: "error",
      signal: combineSignals(request.signal, VOICE_PROVIDER_TIMEOUT_MS),
    });
  } catch (error) {
    const name = (error as { name?: string })?.name;
    if (request.signal.aborted) {
      return errorResponse(499, "request_aborted", "The request was cancelled.");
    }
    if (name === "TimeoutError" || name === "AbortError") {
      return errorResponse(
        504,
        "voice_timeout",
        "Voice transcription took too long. Try again or type your message.",
      );
    }
    return errorResponse(
      503,
      "voice_unavailable",
      "Voice input is not available right now. Try again or type your message.",
    );
  }

  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return providerError(response.status, response.headers.get("retry-after"));
  }

  let transcript = "";
  try {
    const parsed: unknown = await response.json();
    if (typeof parsed === "object" && parsed !== null) {
      const text = (parsed as { text?: unknown }).text;
      if (typeof text === "string") transcript = text.trim().slice(0, 2000);
    }
  } catch {
    return errorResponse(
      503,
      "voice_unavailable",
      "Voice transcription returned an unreadable reply. Try again or type your message.",
    );
  }
  if (transcript.length === 0) {
    return errorResponse(
      422,
      "empty_transcript",
      "We did not catch any words. Try again or type your message.",
    );
  }

  // Only the transcript. Never provider diagnostics, audio or credentials.
  return json({ text: transcript });
}
