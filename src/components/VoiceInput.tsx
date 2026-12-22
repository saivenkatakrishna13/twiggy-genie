"use client";

import { useEffect, useRef, useState } from "react";
import { createVoiceController, type VoiceSnapshot } from "@/lib/voice/recorder";
import { CloseIcon, MicIcon, StopIcon } from "@/components/Icons";

const INITIAL_SNAPSHOT: VoiceSnapshot = { status: "idle", elapsedMs: 0, message: null };

function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

// Press-to-record voice input. Permission is requested only after the user
// presses the mic button. Recognized text goes to the review callback and is
// never sent, and never replaces a typed draft, without explicit consent.
export function VoiceInput({
  disabled = false,
  onTranscript,
  onRecordingStart,
}: {
  disabled?: boolean;
  onTranscript: (text: string) => void;
  onRecordingStart?: () => void;
}) {
  const [snapshot, setSnapshot] = useState<VoiceSnapshot>(INITIAL_SNAPSHOT);
  const controllerRef = useRef<ReturnType<typeof createVoiceController> | null>(null);
  const onTranscriptRef = useRef(onTranscript);

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  }, [onTranscript]);

  useEffect(() => {
    const controller = createVoiceController({
      onStateChange: (next) => setSnapshot(next),
      onTranscript: (text) => onTranscriptRef.current(text),
    });
    controllerRef.current = controller;
    return () => {
      controller.dispose();
      controllerRef.current = null;
    };
  }, []);

  const status = snapshot.status;
  const busy = disabled;

  function begin() {
    if (busy) return;
    onRecordingStart?.();
    void controllerRef.current?.start();
  }

  return (
    <div className={`flex min-w-0 shrink-0 flex-col items-end gap-1.5 ${status === "idle" ? "" : "order-first w-full"}`}>
      <div className="flex items-center gap-1.5">
        {status === "requesting" ? (
          <span role="status" className="text-xs font-medium text-secondary">
            Allow mic…
          </span>
        ) : null}
        {status === "transcribing" ? (
          <span role="status" className="inline-flex items-center gap-1.5 text-xs font-medium text-secondary">
            <span
              aria-hidden="true"
              className="inline-block h-2 w-2 animate-pulse rounded-full bg-action"
            />
            Transcribing…
          </span>
        ) : null}
        {status === "recording" ? (
          <>
            <span className="tnum inline-flex items-center gap-1.5 rounded-full bg-danger-soft px-2.5 py-1 text-xs font-bold text-danger">
              <span aria-hidden="true" className="animate-record inline-block h-2 w-2 rounded-full bg-danger" />
              {formatElapsed(snapshot.elapsedMs)}
            </span>
            <button
              type="button"
              onClick={() => controllerRef.current?.stop()}
              className="pressable inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-action px-3 text-sm font-semibold text-on-action hover:bg-action-hover"
            >
              <StopIcon className="h-4 w-4" />
              Stop
            </button>
            <button
              type="button"
              aria-label="Cancel recording"
              onClick={() => controllerRef.current?.cancel()}
              className="pressable inline-flex h-11 w-11 items-center justify-center rounded-xl border border-line bg-surface text-ink hover:bg-raised"
            >
              <CloseIcon />
            </button>
          </>
        ) : null}
        {status === "idle" || status === "error" ? (
          <button
            type="button"
            aria-label="Record voice message"
            title="Record a voice message"
            disabled={busy}
            onClick={begin}
            className="pressable inline-flex h-11 w-11 items-center justify-center rounded-xl border border-line bg-surface text-ink hover:border-line-strong hover:bg-raised disabled:opacity-50"
          >
            <MicIcon className="h-5 w-5" />
          </button>
        ) : null}
      </div>
      {snapshot.message ? (
        <div
          role="alert"
          className="max-w-[260px] rounded-xl border border-danger-border bg-danger-soft px-2.5 py-1.5 text-right text-xs leading-snug text-danger"
        >
          {snapshot.message}{" "}
          <button
            type="button"
            onClick={() => controllerRef.current?.clearError()}
            className="font-semibold underline underline-offset-2"
          >
            Dismiss
          </button>
        </div>
      ) : null}
      {status === "recording" ? (
        <p className="text-[11px] text-secondary">
          Audio is sent for transcription when you stop. Up to 30 seconds.
        </p>
      ) : null}
    </div>
  );
}
