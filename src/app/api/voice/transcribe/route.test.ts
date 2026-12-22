import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createRouteClient: vi.fn() }));

import type { SupabaseClient } from "@supabase/supabase-js";
import { createRouteClient } from "@/lib/supabase/server";
import { setupCatalogueFake } from "@/test/catalogue-fixture";
import { FAKE_SUPABASE_URL } from "@/test/fake-supabase";
import { POST } from "./route";

const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01]);

type ProviderHandler = (url: string, init: RequestInit) => Response | Promise<Response>;

let providerCalls: { url: string; init: RequestInit }[] = [];

function setup(provider?: ProviderHandler) {
  const ctx = setupCatalogueFake();
  const id = crypto.randomUUID();
  vi.mocked(createRouteClient).mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id } }, error: null }) },
  } as unknown as SupabaseClient);
  const providerMock: ProviderHandler =
    provider ?? (() => Response.json({ text: "paneer tikka" }));
  const router: typeof fetch = async (input, init) => {
    const raw =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw);
    if (url.hostname === "api.groq.com") {
      providerCalls.push({ url: raw, init: init ?? {} });
      return providerMock(raw, init ?? {});
    }
    return ctx.fake.fetch(input, init);
  };
  vi.stubGlobal("fetch", router);
  vi.stubEnv("GROQ_API_KEY", "test-only-voice-key");
  return ctx;
}

function audioForm(bytes: Uint8Array = WEBM, type = "audio/webm", filename = "recording.webm") {
  const form = new FormData();
  form.append("audio", new File([bytes as unknown as BlobPart], filename, { type }));
  return form;
}

function requestWith(
  body: BodyInit | null,
  options: { token?: string | null; headers?: Record<string, string>; url?: string } = {},
) {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token) {
    headers.authorization = `Bearer ${options.token}`;
  }
  return new Request(options.url ?? "http://localhost/api/voice/transcribe", {
    method: "POST",
    headers,
    body,
  });
}

beforeEach(() => {
  providerCalls = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /api/voice/transcribe", () => {
  it("transcribes valid audio once through the fixed provider and returns only the transcript", async () => {
    setup(() => Response.json({ text: "  paneer tikka please  " }));
    const response = await POST(requestWith(audioForm()));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.json()).toEqual({ text: "paneer tikka please" });

    expect(providerCalls).toHaveLength(1);
    const call = providerCalls[0];
    expect(call.url).toBe("https://api.groq.com/openai/v1/audio/transcriptions");
    expect(call.init.method).toBe("POST");
    expect((call.init.headers as Record<string, string>).authorization).toBe(
      "Bearer test-only-voice-key",
    );
    expect(call.init.redirect).toBe("error");
    expect(call.init.signal).toBeInstanceOf(AbortSignal);
    const form = call.init.body as FormData;
    expect(form.get("model")).toBe("whisper-large-v3-turbo");
    expect(form.get("response_format")).toBe("json");
    expect(form.has("language")).toBe(false);
    expect(form.get("file")).toBeInstanceOf(File);
  });

  it("refuses an evaluation token even with a valid browser session", async () => {
    setup();
    const response = await POST(requestWith(audioForm(), { token: "catalogue-token-1" }));
    expect(response.status).toBe(401);
    expect(providerCalls).toHaveLength(0);
  });

  it("requires authentication and rejects cross-site requests before any work", async () => {
    setup();
    vi.mocked(createRouteClient).mockResolvedValue({
      auth: {
        getUser: async () => ({
          data: { user: null },
          error: { status: 400, message: "invalid session" },
        }),
      },
    } as unknown as SupabaseClient);
    const noAuth = await POST(requestWith(audioForm(), { token: null }));
    expect(noAuth.status).toBe(401);
    await noAuth.body?.cancel();

    const crossSite = await POST(
      requestWith(audioForm(), { headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" } }),
    );
    expect(crossSite.status).toBe(403);
    expect(await crossSite.json()).toMatchObject({ error: { code: "forbidden_origin" } });
    expect(providerCalls).toHaveLength(0);

    const badBearer = await POST(requestWith(audioForm(), { token: "wrong-token" }));
    expect(badBearer.status).toBe(401);
    await badBearer.body?.cancel();
    expect(providerCalls).toHaveLength(0);
  });

  it("rejects wrong content types and empty recordings", async () => {
    setup();
    const wrongType = await POST(
      requestWith("hello", { headers: { "content-type": "application/json" } }),
    );
    expect(wrongType.status).toBe(415);
    expect(await wrongType.json()).toMatchObject({ error: { code: "unsupported_media_type" } });

    const empty = await POST(requestWith(audioForm(new Uint8Array(), "audio/webm")));
    expect(empty.status).toBe(422);
    expect(await empty.json()).toMatchObject({ error: { code: "empty_recording" } });
    expect(providerCalls).toHaveLength(0);
  });

  it("validates content type and real audio signatures", async () => {
    setup();
    const unsupported = await POST(
      requestWith(audioForm(WEBM, "text/html", "recording.html")),
    );
    expect(unsupported.status).toBe(415);
    expect(await unsupported.json()).toMatchObject({ error: { code: "unsupported_audio_type" } });

    const disguised = await POST(
      requestWith(audioForm(new Uint8Array([1, 2, 3, 4]), "audio/webm")),
    );
    expect(disguised.status).toBe(415);
    expect(await disguised.json()).toMatchObject({ error: { code: "invalid_audio" } });

    const mismatched = await POST(
      requestWith(audioForm(new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]), "audio/webm")),
    );
    expect(mismatched.status).toBe(415);
    expect(providerCalls).toHaveLength(0);
  });

  it("rejects an oversized upload before unbounded buffering, even without Content-Length", async () => {
    setup();
    let cancelled = false;
    const chunk = new Uint8Array(3 * 1024 * 1024);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(chunk.subarray(0, 1_048_576));
        controller.enqueue(chunk.subarray(0, 1_048_576));
        controller.enqueue(chunk.subarray(0, 1_048_576));
        controller.enqueue(new Uint8Array(200_000));
      },
      cancel() {
        cancelled = true;
      },
    });
    const request = new Request("http://localhost/api/voice/transcribe", {
      method: "POST",
      headers: {
        "content-type": "multipart/form-data; boundary=----test",
      },
      body: stream,
      // @ts-expect-error duplex is required for streaming bodies in Node.
      duplex: "half",
    });
    const response = await POST(request);
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error: { code: "payload_too_large" } });
    expect(cancelled).toBe(true);
    expect(providerCalls).toHaveLength(0);
  });

  it("maps provider failures to safe errors without provider diagnostics", async () => {
    setup(() =>
      Response.json(
        { error: { message: "Provider diagnostic: upstream secret detail" } },
        { status: 429, headers: { "retry-after": "7" } },
      ),
    );
    const limited = await POST(requestWith(audioForm()));
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("7");
    const limitedBody = await limited.text();
    expect(limitedBody).toContain("rate_limited");
    expect(limitedBody).not.toContain("Provider diagnostic");

    setup(() =>
      Response.json({ error: { message: "Provider diagnostic: internal" } }, { status: 500 }),
    );
    const failed = await POST(requestWith(audioForm()));
    expect(failed.status).toBe(503);
    const failedBody = await failed.text();
    expect(failedBody).toContain("voice_unavailable");
    expect(failedBody).not.toContain("Provider diagnostic");

    setup(() => Response.json({ text: "   " }));
    const emptyTranscript = await POST(requestWith(audioForm()));
    expect(emptyTranscript.status).toBe(422);
    expect(await emptyTranscript.json()).toMatchObject({ error: { code: "empty_transcript" } });
  });

  it("returns a safe error when the Groq key is not configured", async () => {
    setup();
    vi.stubEnv("GROQ_API_KEY", "");
    const response = await POST(requestWith(audioForm()));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { code: "voice_not_configured" } });
    expect(providerCalls).toHaveLength(0);
  });

  it("propagates request aborts and throttles per user", async () => {
    setup((_url, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      });
    });
    const controller = new AbortController();
    const request = new Request("http://localhost/api/voice/transcribe", {
      method: "POST",
      body: audioForm(),
      signal: controller.signal,
    });
    const pending = POST(request);
    await new Promise((resolve) => setTimeout(resolve, 5));
    controller.abort();
    const aborted = await pending;
    expect(aborted.status).toBe(499);
    expect(await aborted.json()).toMatchObject({ error: { code: "request_aborted" } });

    // Fresh user and provider for the throttle check.
    setup(() => Response.json({ text: "hello" }));
    for (let i = 0; i < 6; i++) {
      const ok = await POST(requestWith(audioForm()));
      expect(ok.status).toBe(200);
      await ok.body?.cancel();
    }
    const blocked = await POST(requestWith(audioForm()));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBeTruthy();
    expect(await blocked.json()).toMatchObject({ error: { code: "rate_limited" } });
    expect(FAKE_SUPABASE_URL).toContain("supabase");
  });
});
