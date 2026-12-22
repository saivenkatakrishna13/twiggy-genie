// Framework-agnostic voice recorder controller. Browser media APIs are injected
// so denial, abort, limits and cleanup can be tested without a microphone or
// network. Audio stays in memory and is sent at most once for transcription.

import {
  chooseRecorderMime,
  MAX_AUDIO_BYTES,
  MAX_RECORDING_MS,
} from "./audio";

export type VoiceStatus =
  | "idle"
  | "requesting"
  | "recording"
  | "transcribing"
  | "error";

export type VoiceSnapshot = {
  status: VoiceStatus;
  elapsedMs: number;
  message: string | null;
};

export type MediaTrackLike = { stop: () => void };
export type MediaStreamLike = { getTracks: () => MediaTrackLike[] };
export type BlobLike = { size: number; type?: string };

export type RecorderEventLike = { data: BlobLike };
export type RecorderErrorLike = { error?: unknown };

export type MediaRecorderLike = {
  mimeType?: string;
  state?: string;
  ondataavailable: ((event: RecorderEventLike) => void) | null;
  onstop: (() => void) | null;
  onerror: ((event: RecorderErrorLike) => void) | null;
  start: (timesliceMs?: number) => void;
  stop: () => void;
};

export type VoiceControllerDeps = {
  getMedia?: (constraints: { audio: boolean }) => Promise<MediaStreamLike>;
  isTypeSupported?: (mime: string) => boolean;
  createRecorder?: (stream: MediaStreamLike, mime?: string) => MediaRecorderLike;
  createBlob?: (parts: BlobLike[], options: { type: string }) => Blob;
  fetchImpl?: typeof fetch;
  now?: () => number;
  setIntervalImpl?: (handler: () => void, ms: number) => unknown;
  clearIntervalImpl?: (handle: unknown) => void;
  maxDurationMs?: number;
  maxBytes?: number;
  onTranscript?: (text: string) => void;
  onStateChange?: (snapshot: VoiceSnapshot) => void;
};

function defaultGetMedia(constraints: { audio: boolean }): Promise<MediaStreamLike> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    return Promise.reject(new Error("unsupported"));
  }
  return navigator.mediaDevices.getUserMedia(constraints);
}

export function createVoiceController(deps: VoiceControllerDeps = {}) {
  const getMedia = deps.getMedia ?? defaultGetMedia;
  const nativeRecorder = typeof MediaRecorder === "undefined" ? null : MediaRecorder;
  const createRecorder = deps.createRecorder ?? (nativeRecorder
    ? (media: MediaStreamLike, mime?: string) =>
        new nativeRecorder(media as MediaStream, mime ? { mimeType: mime } : {}) as unknown as MediaRecorderLike
    : null);
  const now = deps.now ?? (() => Date.now());
  const setIntervalImpl =
    deps.setIntervalImpl ?? ((handler: () => void, ms: number) => setInterval(handler, ms));
  const clearIntervalImpl =
    deps.clearIntervalImpl ??
    ((handle: unknown) => clearInterval(handle as ReturnType<typeof setInterval>));
  const fetchImpl = deps.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const maxDurationMs = deps.maxDurationMs ?? MAX_RECORDING_MS;
  const maxBytes = deps.maxBytes ?? MAX_AUDIO_BYTES;

  let snapshot: VoiceSnapshot = { status: "idle", elapsedMs: 0, message: null };
  let stream: MediaStreamLike | null = null;
  let recorder: MediaRecorderLike | null = null;
  let timer: unknown = null;
  let aborter: AbortController | null = null;
  let generation = 0;
  let startedAt = 0;

  let chunks: BlobLike[] = [];
  let totalBytes = 0;
  let pendingStop: (() => void) | null = null;
  let disposed = false;

  function emit(next: VoiceSnapshot) {
    snapshot = next;
    deps.onStateChange?.({ ...snapshot });
  }

  function clearTimer() {
    if (timer !== null) {
      clearIntervalImpl(timer);
      timer = null;
    }
  }

  function stopTracks() {
    if (!stream) return;
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // Best effort.
      }
    }
    stream = null;
  }

  function teardownMedia() {
    clearTimer();
    stopTracks();
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.onerror = null;
      recorder = null;
    }
    pendingStop = null;
  }

  function fail(message: string, status: VoiceStatus = "error") {
    teardownMedia();
    emit({ status, elapsedMs: 0, message });
  }

  function finishTranscription(text: string, myGeneration: number) {
    if (disposed || myGeneration !== generation) return;
    aborter = null;
    emit({ status: "idle", elapsedMs: 0, message: null });
    deps.onTranscript?.(text);
  }

  async function transcribe(parts: BlobLike[], myGeneration: number) {
    emit({ status: "transcribing", elapsedMs: 0, message: null });
    const controller = new AbortController();
    aborter = controller;
    const mime = parts[0]?.type || recorder?.mimeType || "audio/webm";
    const base = mime.split(";", 1)[0] || "audio/webm";
    const extension = base.includes("mp4") ? "mp4" : base.includes("ogg") ? "ogg" : "webm";
    const form = new FormData();
    const blob: Blob =
      deps.createBlob?.(parts, { type: mime }) ??
      new Blob(parts as unknown as BlobPart[], { type: mime });
    form.append("audio", blob, `recording.${extension}`);

    let response: Response;
    try {
      response = await fetchImpl("/api/voice/transcribe", {
        method: "POST",
        credentials: "same-origin",
        body: form,
        signal: controller.signal,
      });
    } catch {
      if (disposed || myGeneration !== generation || controller.signal.aborted) return;
      fail("Could not reach the transcription service. Try again or type your message.");
      return;
    }
    if (disposed || myGeneration !== generation) return;
    if (!response.ok) {
      let message = "Could not transcribe the recording. Try again or type your message.";
      try {
        const body: unknown = await response.json();
        const serverMessage = (body as { error?: { message?: unknown } })?.error?.message;
        if (typeof serverMessage === "string" && serverMessage.length > 0 && serverMessage.length <= 240) {
          message = serverMessage;
        }
      } catch {
        // Use the safe fallback.
      }
      fail(message);
      return;
    }
    let text = "";
    try {
      const body: unknown = await response.json();
      const value = (body as { text?: unknown })?.text;
      if (typeof value === "string") text = value.trim();
    } catch {
      fail("Could not read the transcription. Try again or type your message.");
      return;
    }
    if (text.length === 0) {
      fail("We did not catch any words. Try again or type your message.");
      return;
    }
    finishTranscription(text, myGeneration);
  }

  function onTimer() {
    if (snapshot.status !== "recording") return;
    const elapsed = now() - startedAt;
    if (elapsed >= maxDurationMs) {
      stop();
      return;
    }
    deps.onStateChange?.({ ...snapshot, elapsedMs: elapsed });
  }

  async function start() {
    if (disposed) return;
    if (snapshot.status === "requesting" || snapshot.status === "recording" || snapshot.status === "transcribing") {
      return;
    }
    if (!createRecorder) {
      fail("Voice recording is not supported in this browser. You can still type your message.");
      return;
    }
    const myGeneration = ++generation;
    emit({ status: "requesting", elapsedMs: 0, message: null });

    let nextStream: MediaStreamLike;
    try {
      nextStream = await getMedia({ audio: true });
    } catch (error) {
      if (disposed || myGeneration !== generation) return;
      const name = (error as { name?: string })?.name;
      if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") {
        emit({
          status: "error",
          elapsedMs: 0,
          message: "Microphone permission was denied. Allow access in your browser, or type your message.",
        });
        return;
      }
      emit({
        status: "error",
        elapsedMs: 0,
        message: "No microphone is available. You can still type your message.",
      });
      return;
    }
    if (disposed || myGeneration !== generation) {
      for (const track of nextStream.getTracks()) track.stop();
      return;
    }
    stream = nextStream;
    const mime = chooseRecorderMime(deps.isTypeSupported ?? nativeRecorder?.isTypeSupported?.bind(nativeRecorder));
    let nextRecorder: MediaRecorderLike;
    try {
      nextRecorder = createRecorder(nextStream, mime);
    } catch {
      fail("Voice recording is not supported in this browser. You can still type your message.");
      return;
    }
    recorder = nextRecorder;
    chunks = [];
    totalBytes = 0;
    startedAt = now();

    nextRecorder.ondataavailable = (event) => {
      if (myGeneration !== generation) return;
      if (!event.data || event.data.size === 0) return;
      totalBytes += event.data.size;
      if (totalBytes > maxBytes) {
        fail("Recordings must be 3 MB or smaller. Try a shorter message.");
        return;
      }
      chunks.push(event.data);
    };
    nextRecorder.onerror = () => {
      if (myGeneration !== generation) return;
      fail("Recording failed. Try again or type your message.");
    };
    nextRecorder.onstop = () => {
      if (myGeneration !== generation) return;

      const resolve = pendingStop;
      pendingStop = null;
      if (resolve) resolve();
      else fail("Recording stopped unexpectedly. Try again or type your message.");
    };

    try {
      nextRecorder.start(250);
    } catch {
      fail("Recording could not start. Try again or type your message.");
      return;
    }
    timer = setIntervalImpl(onTimer, 100);
    emit({ status: "recording", elapsedMs: 0, message: null });
  }

  function stop() {
    if (snapshot.status !== "recording" || !recorder) return;
    const myGeneration = generation;
    clearTimer();
    if (pendingStop) return;
    const elapsed = Math.max(0, now() - startedAt);
    // MediaRecorder becomes inactive before its last audio chunk is delivered.
    // Register before stop() so both synchronous and queued stop events work.
    pendingStop = () => {
      if (disposed || myGeneration !== generation) return;
      const parts = chunks.slice();
      teardownMedia();

      if (parts.length === 0 || elapsed < 300) {
        emit({
          status: "error",
          elapsedMs: 0,
          message: "The recording was too short. Try again or type your message.",
        });
        return;
      }
      void transcribe(parts, myGeneration);
    };
    try {
      recorder.stop();
      stopTracks();
    } catch {
      fail("Could not finish recording. Try again or type your message.");
    }
  }

  function cancel() {
    generation += 1;
    aborter?.abort();
    aborter = null;
    const active = recorder;
    if (active && active.state !== "inactive") {
      try {
        active.stop();
      } catch {
        // Ignore.
      }
    }
    teardownMedia();
    if (!disposed) emit({ status: "idle", elapsedMs: 0, message: null });
  }

  function clearError() {
    if (snapshot.status === "error") emit({ status: "idle", elapsedMs: 0, message: null });
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    generation += 1;
    aborter?.abort();
    aborter = null;
    const active = recorder;
    if (active && active.state !== "inactive") {
      try {
        active.stop();
      } catch {
        // Ignore.
      }
    }
    teardownMedia();
  }

  return {
    start,
    stop,
    cancel,
    dispose,
    clearError,
    getSnapshot: (): VoiceSnapshot => ({ ...snapshot }),
  };
}
