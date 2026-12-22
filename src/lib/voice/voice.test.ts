import { describe, expect, it, vi } from "vitest";
import {
  baseContentType,
  chooseRecorderMime,
  detectAudioSignature,
  validateAudio,
} from "./audio";
import { SlidingWindowLimiter } from "./throttle";
import {
  createVoiceController,
  type MediaRecorderLike,
  type MediaStreamLike,
} from "./recorder";
import { createSpeaker, pickVoice, sanitizeForSpeech } from "./speech";

const webmBytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]);
const mp4Bytes = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0, 0, 0, 0]);

describe("audio validation", () => {
  it("detects supported audio signatures and rejects unknown bytes", () => {
    expect(detectAudioSignature(webmBytes)).toBe("webm");
    expect(detectAudioSignature(mp4Bytes)).toBe("mp4");
    expect(detectAudioSignature(new Uint8Array([0x4f, 0x67, 0x67, 0x53]))).toBe("ogg");
    expect(detectAudioSignature(new Uint8Array([1, 2, 3, 4]))).toBeNull();
    expect(baseContentType("audio/webm;codecs=opus")).toBe("audio/webm");
  });

  it("accepts a valid webm and rejects empty, oversized, wrong-type and disguised files", () => {
    expect(
      validateAudio({ contentType: "audio/webm;codecs=opus", size: webmBytes.length, bytes: webmBytes }),
    ).toMatchObject({ ok: true, format: "webm" });
    expect(
      validateAudio({ contentType: "audio/webm", size: 0, bytes: new Uint8Array() }),
    ).toMatchObject({ ok: false, status: 422, code: "empty_recording" });
    expect(
      validateAudio({
        contentType: "audio/webm",
        size: 3 * 1024 * 1024 + 1,
        bytes: webmBytes,
      }),
    ).toMatchObject({ ok: false, status: 413 });
    expect(
      validateAudio({ contentType: "text/html", size: webmBytes.length, bytes: webmBytes }),
    ).toMatchObject({ ok: false, status: 415, code: "unsupported_audio_type" });
    expect(
      validateAudio({ contentType: "audio/webm", size: mp4Bytes.length, bytes: mp4Bytes }),
    ).toMatchObject({ ok: false, status: 415, code: "invalid_audio" });
    expect(
      validateAudio({ contentType: "audio/mp4", size: mp4Bytes.length, bytes: mp4Bytes }),
    ).toMatchObject({ ok: true, format: "mp4" });
  });

  it("chooses the first supported recorder MIME", () => {
    expect(chooseRecorderMime(undefined)).toBeUndefined();
    expect(
      chooseRecorderMime((mime) => mime === "audio/mp4"),
    ).toBe("audio/mp4");
    expect(chooseRecorderMime(() => false)).toBeUndefined();
  });

  it("throttles per user in a sliding window", () => {
    const limiter = new SlidingWindowLimiter({ limit: 2, windowMs: 1000 });
    expect(limiter.check("a", 100).allowed).toBe(true);
    expect(limiter.check("a", 200).allowed).toBe(true);
    const blocked = limiter.check("a", 300);
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect(limiter.check("b", 300).allowed).toBe(true);
    expect(limiter.check("a", 1200).allowed).toBe(true);
  });
});

function fakeStream() {
  const stops = { count: 0 };
  const stream: MediaStreamLike = {
    getTracks: () => [{ stop: () => { stops.count += 1; } }],
  };
  return { stream, stops };
}

function fakeRecorder(options: { failStart?: boolean; emitOnStop?: boolean } = {}) {
  const recorder: MediaRecorderLike & { fireData: (size: number, type?: string) => void; fireStop: () => void } = {
    mimeType: "audio/webm",
    state: "inactive",
    ondataavailable: null,
    onstop: null,
    onerror: null,
    start: vi.fn(() => {
      if (options.failStart) throw new Error("no");
      recorder.state = "recording";
    }),
    stop: vi.fn(() => {
      recorder.state = "inactive";
      if (options.emitOnStop !== false) {
        recorder.fireStop();
      }
    }),
    fireData: (size, type = "audio/webm") => {
      recorder.ondataavailable?.({ data: { size, type } });
    },
    fireStop: () => {
      recorder.onstop?.();
    },
  };
  return recorder;
}

function fakeFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    return handler(url, init ?? {});
  }) as unknown as typeof fetch;
}

function fakeBlob(parts: { size: number }[], options: { type: string }): Blob {
  return new Blob([new Uint8Array(parts.reduce((sum, part) => sum + part.size, 0))], {
    type: options.type,
  });
}

describe("voice recorder controller", () => {
  it("shows permission denial without creating a recorder or calling the provider", async () => {
    const createRecorder = vi.fn();
    const fetchImpl = fakeFetch(() => Response.json({ text: "nope" }));
    const states: string[] = [];
    const controller = createVoiceController({
      getMedia: async () => {
        const error = new Error("denied");
        error.name = "NotAllowedError";
        throw error;
      },
      createRecorder,
      fetchImpl,
      onStateChange: (snapshot) => states.push(snapshot.status),
    });
    await controller.start();
    expect(controller.getSnapshot()).toMatchObject({ status: "error" });
    expect(controller.getSnapshot().message).toContain("permission was denied");
    expect(createRecorder).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(states[0]).toBe("requesting");
  });

  it("records, stops all tracks, uploads once and returns an editable transcript", async () => {
    const { stream, stops } = fakeStream();
    const recorder = fakeRecorder();
    const fetchImpl = fakeFetch(() => Response.json({ text: "  paneer tikka  " }));
    const transcripts: string[] = [];
    const intervals: unknown[] = [];
    let clock = 1000;
    const controller = createVoiceController({
      getMedia: async () => stream,
      createRecorder: () => recorder,
      isTypeSupported: (mime) => mime === "audio/webm",
      createBlob: fakeBlob,
      fetchImpl,
      now: () => clock,
      setIntervalImpl: (handler) => {
        intervals.push(handler);
        return intervals.length;
      },
      clearIntervalImpl: () => {},
      onTranscript: (text) => transcripts.push(text),
    });

    await controller.start();
    expect(controller.getSnapshot().status).toBe("recording");
    recorder.fireData(128);
    clock = 2500;
    controller.stop();
    expect(recorder.stop).toHaveBeenCalledTimes(1);
    expect(stops.count).toBe(1);
    for (let i = 0; i < 20 && transcripts.length === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(transcripts).toEqual(["paneer tikka"]);
    expect(controller.getSnapshot().status).toBe("idle");
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe("/api/voice/transcribe");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("same-origin");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.body).toBeInstanceOf(FormData);
    expect((init.body as FormData).get("audio")).toBeTruthy();
  });

  it("uses the browser recorder by default and waits for a final-only chunk", async () => {
    const { stream } = fakeStream();
    const recorder = fakeRecorder({ emitOnStop: false });
    let clock = 100;
    const fetchImpl = fakeFetch(() => Response.json({ text: "hello" }));
    vi.stubGlobal("MediaRecorder", class {
      constructor() { return recorder; }
    });
    const controller = createVoiceController({
      getMedia: async () => stream, now: () => clock, fetchImpl, createBlob: fakeBlob,
    });
    try {
      await controller.start();
      expect(controller.getSnapshot().status).toBe("recording");
      clock += 900;
      controller.stop();
      expect(fetchImpl).not.toHaveBeenCalled();
      recorder.fireData(100);
      recorder.fireStop();
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    } finally {
      controller.dispose();
      vi.unstubAllGlobals();
    }
  });

  it("does not treat speech as approval and reports server errors safely", async () => {
    const { stream, stops } = fakeStream();
    const recorder = fakeRecorder();
    const fetchImpl = fakeFetch(() =>
      Response.json({ error: { message: "Too many voice requests. Wait a moment." } }, { status: 429 }),
    );
    let clock = 5000;
    const controller = createVoiceController({
      getMedia: async () => stream,
      createRecorder: () => recorder,
      createBlob: fakeBlob,
      fetchImpl,
      now: () => clock,
      setIntervalImpl: () => 1,
      clearIntervalImpl: () => {},
    });
    await controller.start();
    recorder.fireData(100);
    clock = 6000;
    controller.stop();
    for (let i = 0; i < 20 && controller.getSnapshot().status !== "error"; i++) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(controller.getSnapshot()).toMatchObject({ status: "error" });
    expect(controller.getSnapshot().message).toContain("Too many voice requests");
    expect(stops.count).toBe(1);
  });

  it("cancels an active recording and aborts a pending upload without a late transcript", async () => {
    const { stream, stops } = fakeStream();
    const recorder = fakeRecorder({ emitOnStop: false });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let capturedSignal: AbortSignal | undefined;
    const transcripts: string[] = [];
    const fetchImpl = fakeFetch((_url, init) => {
      capturedSignal = init.signal ?? undefined;
      return gate.then(() => Response.json({ text: "late result" }));
    });
    let nowValue = 1000;
    const controller = createVoiceController({
      getMedia: async () => stream,
      createRecorder: () => recorder,
      createBlob: fakeBlob,
      fetchImpl,
      now: () => nowValue,
      setIntervalImpl: () => 1,
      clearIntervalImpl: () => {},
      onTranscript: (text) => transcripts.push(text),
    });
    await controller.start();
    recorder.state = "recording";
    recorder.fireData(100);
    nowValue = 2000;
    controller.stop();
    expect(capturedSignal).toBeUndefined();
    recorder.fireData(50);
    recorder.fireStop();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(controller.getSnapshot().status).toBe("transcribing");
    controller.cancel();
    expect(capturedSignal?.aborted).toBe(true);
    release();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(transcripts).toEqual([]);
    expect(controller.getSnapshot().status).toBe("idle");
    expect(stops.count).toBe(1);
    controller.dispose();
    controller.dispose();
  });

  it("rejects recordings over the byte cap and very short recordings", async () => {
    const { stream } = fakeStream();
    const recorder = fakeRecorder();
    const controller = createVoiceController({
      getMedia: async () => stream,
      createRecorder: () => recorder,
      createBlob: fakeBlob,
      fetchImpl: fakeFetch(() => Response.json({ text: "no" })),
      maxBytes: 50,
      now: () => 1000,
      setIntervalImpl: () => 1,
      clearIntervalImpl: () => {},
    });
    await controller.start();
    recorder.fireData(60);
    expect(controller.getSnapshot().message).toContain("3 MB");

    const short = createVoiceController({
      getMedia: async () => fakeStream().stream,
      createRecorder: () => fakeRecorder(),
      fetchImpl: fakeFetch(() => Response.json({ text: "no" })),
      now: () => 1000,
      setIntervalImpl: () => 1,
      clearIntervalImpl: () => {},
    });
    await short.start();
    short.stop();
    expect(short.getSnapshot().status).toBe("error");
  });

  it("stops tracks when the recorder cannot start", async () => {
    const { stream, stops } = fakeStream();
    const controller = createVoiceController({
      getMedia: async () => stream,
      createRecorder: () => {
        const rec = fakeRecorder({ failStart: true });
        return rec;
      },
    });
    await controller.start();
    expect(controller.getSnapshot().status).toBe("error");
    expect(stops.count).toBe(1);
  });
});

describe("speech synthesis helpers", () => {
  it("cleans text for speech and never sends markup or URLs", () => {
    expect(sanitizeForSpeech("**Hot** [dosa](https://x.test) https://y.test now `code`")).toBe(
      "Hot dosa now code",
    );
    expect(sanitizeForSpeech("   ")).toBe("");
    expect(sanitizeForSpeech("a".repeat(10), 4)).toBe("aaaa…");
  });

  it("matches the preferred language to available voices", () => {
    const voices = [
      { lang: "en-US", name: "US" },
      { lang: "hi-IN", name: "Hindi" },
      { lang: "en-IN", name: "India" },
    ];
    expect(pickVoice(voices, ["en-IN", "en"])?.name).toBe("India");
    expect(pickVoice(voices, ["hi"])?.name).toBe("Hindi");
    expect(pickVoice(voices, ["fr"])?.name).toBe("US");
    expect(pickVoice([], ["en"])).toBeNull();
  });

  it("speaks final text once, stops previous speech and reports unsupported devices", () => {
    const spoken: { text: string; lang: string }[] = [];
    let cancelled = 0;
    const synth = {
      speaking: false,
      speak: (utterance: { text: string; lang: string }) => {
        spoken.push({ text: utterance.text, lang: utterance.lang });
      },
      cancel: () => {
        cancelled += 1;
      },
      getVoices: () => [{ lang: "en-IN", name: "India", default: true }],
    };
    const speaker = createSpeaker({
      synth,
      preferred: ["en-IN"],
      createUtterance: (text) => ({ text, lang: "", voice: null, rate: 1, onend: null, onerror: null }),
    });
    expect(speaker.supported()).toBe(true);
    expect(speaker.speak("Your order is ready.")).toEqual({ ok: true });
    expect(spoken[0]).toMatchObject({ text: "Your order is ready.", lang: "en-IN" });
    speaker.speak("Second reply");
    expect(cancelled).toBeGreaterThanOrEqual(2);
    speaker.stop();
    expect(speaker.isSpeaking()).toBe(false);
    expect(speaker.speak("   ")).toEqual({ ok: false, reason: "empty" });

    const unsupported = createSpeaker({ synth: null });
    expect(unsupported.supported()).toBe(false);
    expect(unsupported.speak("Hello")).toEqual({ ok: false, reason: "unsupported" });
  });
});
