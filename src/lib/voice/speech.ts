// Speech-synthesis helpers. Replies are read only from final assistant text,
// never partial streams or tool traces. Speech support is optional.

export function sanitizeForSpeech(text: string, limit = 4000): string {
  if (typeof text !== "string") return "";
  let value = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[*_#>|~]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (value.length > limit) {
    value = `${value.slice(0, limit).trim()}…`;
  }
  return value;
}

export type VoiceLike = {
  lang: string;
  name?: string;
  default?: boolean;
  localService?: boolean;
};

export function preferredLanguages(): string[] {
  if (typeof navigator === "undefined") return ["en-IN", "en"];
  const raw =
    Array.isArray(navigator.languages) && navigator.languages.length > 0
      ? navigator.languages
      : [navigator.language || "en"];
  const languages = raw.filter((item): item is string => typeof item === "string" && item.length > 0);
  if (languages.length === 0) return ["en-IN", "en"];
  const base = languages[0].split("-", 1)[0];
  return base && base !== languages[0] ? [...languages, base] : languages;
}

export function pickVoice<T extends VoiceLike>(
  voices: readonly T[],
  preferred: readonly string[] = preferredLanguages(),
): T | null {
  if (voices.length === 0) return null;
  const normalized = preferred.map((lang) => lang.toLowerCase());
  for (const lang of normalized) {
    const exact = voices.find((voice) => voice.lang.toLowerCase() === lang);
    if (exact) return exact;
  }
  for (const lang of normalized) {
    const base = lang.split("-", 1)[0];
    const partial = voices.find((voice) => voice.lang.toLowerCase().startsWith(base));
    if (partial) return partial;
  }
  return voices.find((voice) => voice.default) ?? voices[0] ?? null;
}

export type UtteranceLike = {
  text: string;
  lang: string;
  voice: VoiceLike | null;
  rate: number;
  onend: (() => void) | null;
  onerror: (() => void) | null;
};

export type SynthLike = {
  speaking: boolean;
  speak: (utterance: UtteranceLike) => void;
  cancel: () => void;
  getVoices: () => VoiceLike[];
};

export type SpeakerDeps = {
  synth?: SynthLike | null;
  createUtterance?: (text: string) => UtteranceLike;
  preferred?: readonly string[];
};

export function createSpeaker(deps: SpeakerDeps = {}) {
  let active: UtteranceLike | null = null;
  let finishHandler: (() => void) | null = null;

  function getSynth(): SynthLike | null {
    if (deps.synth !== undefined) return deps.synth;
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
    return window.speechSynthesis as unknown as SynthLike;
  }

  function supported(): boolean {
    return Boolean(getSynth() && (deps.createUtterance || typeof window !== "undefined" && "SpeechSynthesisUtterance" in window));
  }

  function stop() {
    const synth = getSynth();
    try {
      synth?.cancel();
    } catch {
      // Ignore.
    }
    const current = active;
    active = null;
    const handler = finishHandler;
    finishHandler = null;
    if (current) {
      current.onend = null;
      current.onerror = null;
    }
    handler?.();
  }

  function speak(
    rawText: string,
    options: { onEnd?: () => void } = {},
  ): { ok: true } | { ok: false; reason: string } {
    const text = sanitizeForSpeech(rawText);
    if (!text) return { ok: false, reason: "empty" };
    const synth = getSynth();
    if (!synth) return { ok: false, reason: "unsupported" };
    let utterance: UtteranceLike;
    try {
      const create = deps.createUtterance ?? ((value: string) => new SpeechSynthesisUtterance(value) as unknown as UtteranceLike);
      utterance = create(text);
    } catch {
      return { ok: false, reason: "unsupported" };
    }
    stop();
    const preferred = deps.preferred ?? preferredLanguages();
    const voice = pickVoice(synth.getVoices(), preferred);
    utterance.voice = voice;
    utterance.lang = voice?.lang ?? preferred[0] ?? "en-IN";
    utterance.rate = 1;
    const done = () => {
      if (active === utterance) {
        active = null;
        finishHandler = null;
      }
      options.onEnd?.();
    };
    utterance.onend = done;
    utterance.onerror = done;
    active = utterance;
    finishHandler = done;
    try {
      synth.speak(utterance);
    } catch {
      active = null;
      finishHandler = null;
      return { ok: false, reason: "failed" };
    }
    return { ok: true };
  }

  return {
    supported,
    speak,
    stop,
    isSpeaking: () => active !== null,
  };
}
