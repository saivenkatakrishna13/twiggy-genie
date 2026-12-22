// Shared voice limits and audio validation. Client-safe and server-safe.
// There are no provider calls in this module.

export const MAX_AUDIO_BYTES = 3 * 1024 * 1024;
export const MAX_MULTIPART_BYTES = MAX_AUDIO_BYTES + 64 * 1024;
export const MAX_RECORDING_MS = 30_000;
export const VOICE_MODEL = "whisper-large-v3-turbo";
export const VOICE_PROVIDER_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
export const VOICE_WINDOW_MS = 60_000;
export const VOICE_MAX_REQUESTS_PER_WINDOW = 6;
export const VOICE_PROVIDER_TIMEOUT_MS = 20_000;

export type AudioFormat = "webm" | "mp4" | "ogg" | "wav";

const ALLOWED_TYPES: Record<string, AudioFormat[]> = {
  "audio/webm": ["webm"],
  "video/webm": ["webm"],
  "audio/mp4": ["mp4"],
  "video/mp4": ["mp4"],
  "audio/ogg": ["ogg"],
  "audio/wav": ["wav"],
  "audio/x-wav": ["wav"],
  "audio/wave": ["wav"],
};

export const ALLOWED_AUDIO_TYPES = Object.keys(ALLOWED_TYPES);

export function baseContentType(value: string | null | undefined): string {
  return (value ?? "").split(";", 1)[0].trim().toLowerCase();
}

export function detectAudioSignature(bytes: Uint8Array): AudioFormat | null {
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return "webm";
  }
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    return "mp4";
  }
  if (bytes.length >= 4 && bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
    return "ogg";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x41 &&
    bytes[10] === 0x56 &&
    bytes[11] === 0x45
  ) {
    return "wav";
  }
  return null;
}

export type AudioValidationFailure = {
  ok: false;
  status: 400 | 413 | 415 | 422;
  code: string;
  message: string;
};

export type AudioValidationSuccess = {
  ok: true;
  format: AudioFormat;
  mime: string;
  extension: AudioFormat;
};

export function validateAudio(input: {
  contentType: string | null | undefined;
  size: number;
  bytes: Uint8Array;
}): AudioValidationSuccess | AudioValidationFailure {
  if (input.size === 0 || input.bytes.length === 0) {
    return {
      ok: false,
      status: 422,
      code: "empty_recording",
      message: "The recording is empty. Try again or type your message.",
    };
  }
  if (input.size > MAX_AUDIO_BYTES) {
    return {
      ok: false,
      status: 413,
      code: "payload_too_large",
      message: "Recordings must be 3 MB or smaller.",
    };
  }
  const base = baseContentType(input.contentType);
  const allowedFormats = ALLOWED_TYPES[base];
  if (!allowedFormats) {
    return {
      ok: false,
      status: 415,
      code: "unsupported_audio_type",
      message: "This audio format is not supported. Try again or type your message.",
    };
  }
  const signature = detectAudioSignature(input.bytes);
  if (!signature || !allowedFormats.includes(signature)) {
    return {
      ok: false,
      status: 415,
      code: "invalid_audio",
      message: "The recording could not be read as supported audio. Try again or type your message.",
    };
  }
  return { ok: true, format: signature, mime: base, extension: signature };
}

export const RECORDING_MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus",
  "audio/ogg",
] as const;

export function chooseRecorderMime(
  isTypeSupported: ((mime: string) => boolean) | undefined,
): string | undefined {
  if (!isTypeSupported) return undefined;
  for (const mime of RECORDING_MIME_CANDIDATES) {
    try {
      if (isTypeSupported(mime)) return mime;
    } catch {
      // Try the next candidate.
    }
  }
  return undefined;
}
