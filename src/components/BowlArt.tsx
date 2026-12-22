"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  detectWebGL,
  hasSaveData,
  prefersForcedColors,
  prefersReducedMotion,
  readViewportWidth,
  shouldUse3D,
} from "@/lib/web/bowl-capability";
import type { BowlSceneHandle } from "@/components/three/bowl-three";

// Original static bowl illustration. It is visible on the very first render
// and stays as the fallback for reduced motion, data saving, forced colors,
// small devices, missing WebGL and context loss. Never a blank canvas.

function StaticBowlSvg({ className = "", id }: { className?: string; id: string }) {
  return (
    <svg
      viewBox="0 0 520 420"
      className={className}
      role="img"
      aria-label="A vermilion enamel bowl of rice with paneer, mint and a lime wedge, with curling steam and a small sparkle."
      focusable="false"
    >
      <defs>
        <radialGradient id={`${id}-backdrop`} cx="50%" cy="44%" r="62%">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.28" />
          <stop offset="68%" stopColor="var(--accent)" stopOpacity="0.08" />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${id}-shadow`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#3a2412" stopOpacity="0.38" />
          <stop offset="62%" stopColor="#3a2412" stopOpacity="0.16" />
          <stop offset="100%" stopColor="#3a2412" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}-glaze`} x1="0.15" y1="0.05" x2="0.85" y2="0.95">
          <stop offset="0%" stopColor="#dd6438" />
          <stop offset="45%" stopColor="#b53b17" />
          <stop offset="100%" stopColor="#7e250c" />
        </linearGradient>
        <linearGradient id={`${id}-rim`} x1="0" y1="0" x2="1" y2="0.4">
          <stop offset="0%" stopColor="#fbf0da" />
          <stop offset="50%" stopColor="#f1ddbe" />
          <stop offset="100%" stopColor="#dcc19a" />
        </linearGradient>
        <linearGradient id={`${id}-rice`} x1="0.2" y1="0.1" x2="0.8" y2="0.9">
          <stop offset="0%" stopColor="#fffdf6" />
          <stop offset="100%" stopColor="#f3e3c8" />
        </linearGradient>
        <linearGradient id={`${id}-paneer`} x1="0.1" y1="0.1" x2="0.9" y2="0.9">
          <stop offset="0%" stopColor="#fff0cf" />
          <stop offset="100%" stopColor="#e8c68d" />
        </linearGradient>
        <linearGradient id={`${id}-lime`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#79b85b" />
          <stop offset="100%" stopColor="#3f7d35" />
        </linearGradient>
      </defs>

      <circle cx="260" cy="190" r="196" fill={`url(#${id}-backdrop)`} />
      <ellipse cx="262" cy="356" rx="188" ry="36" fill={`url(#${id}-shadow)`} />

      {/* steam */}
      <g
        fill="none"
        stroke="var(--brand-steam)"
        strokeWidth="7"
        strokeLinecap="round"
        opacity="0.55"
      >
        <path d="M224 122c-16-18 10-30 2-50" />
        <path d="M270 114c-17-20 10-34 1-58" opacity="0.75" />
        <path d="M316 124c-15-17 9-28 2-46" opacity="0.5" />
      </g>
      {/* four point sparkle */}
      <path
        d="M372 92l9 23 23 9-23 9-9 23-9-23-23-9 23-9z"
        fill="var(--brand-spark)"
        className="animate-sparkle"
        style={{ transformOrigin: "372px 124px" }}
      />

      {/* bowl body */}
      <path
        d="M84 220c4 76 66 130 176 130s172-54 176-130z"
        fill={`url(#${id}-glaze)`}
      />
      {/* highlight on glaze */}
      <path
        d="M116 236c10 44 54 78 118 88-62 2-108-26-126-72-4-8 2-16 8-16z"
        fill="#ffffff"
        opacity="0.16"
      />
      {/* rim */}
      <ellipse cx="260" cy="218" rx="180" ry="48" fill={`url(#${id}-rim)`} />
      <ellipse cx="260" cy="218" rx="180" ry="48" fill="none" stroke="#ffffff" strokeOpacity="0.45" strokeWidth="3" />
      <ellipse cx="260" cy="220" rx="160" ry="38" fill="#7f2a11" />
      <ellipse cx="260" cy="224" rx="150" ry="32" fill="#df6a3d" opacity="0.35" />
      {/* cream stripe */}
      <path
        d="M100 262c34 52 94 84 160 84s126-32 160-84"
        fill="none"
        stroke="#f8e8cb"
        strokeWidth="8"
        strokeLinecap="round"
        opacity="0.92"
      />
      {/* foot ring */}
      <path
        d="M198 358c38 12 86 12 124 0"
        fill="none"
        stroke="#5c2b17"
        strokeWidth="12"
        strokeLinecap="round"
      />

      {/* rice mound */}
      <path
        d="M128 220c12-46 60-76 132-76s120 30 132 76c-20 26-74 42-132 42s-112-16-132-42z"
        fill={`url(#${id}-rice)`}
      />
      <g fill="#ffffff" opacity="0.9">
        {[
          [172, 196, 10], [204, 176, 9], [238, 190, 10], [276, 172, 9],
          [310, 190, 10], [344, 200, 9], [190, 218, 9], [230, 212, 10],
          [270, 216, 9], [312, 214, 10], [286, 234, 9], [222, 236, 8],
        ].map(([cx, cy, r], index) => (
          <ellipse key={index} cx={cx} cy={cy} rx={r} ry={r * 0.45} transform={`rotate(${index % 2 === 0 ? -24 : 20} ${cx} ${cy})`} />
        ))}
      </g>
      {/* paneer cubes */}
      {[
        { x: 178, y: 178, rot: -10 },
        { x: 274, y: 164, rot: 8 },
        { x: 310, y: 212, rot: -6 },
      ].map((cube, index) => (
        <g key={index} transform={`rotate(${cube.rot} ${cube.x} ${cube.y})`}>
          <rect x={cube.x} y={cube.y} width="48" height="40" rx="7" fill={`url(#${id}-paneer)`} stroke="#c99a56" strokeWidth="1.5" />
          <rect x={cube.x + 8} y={cube.y + 13} width="30" height="5" rx="2.5" fill="#9a5a1f" opacity="0.8" />
          <rect x={cube.x + 12} y={cube.y + 24} width="24" height="4.5" rx="2.2" fill="#9a5a1f" opacity="0.55" />
          <path d={`M${cube.x + 6} ${cube.y + 6}h20`} stroke="#fff7e4" strokeWidth="2.4" strokeLinecap="round" opacity="0.8" />
        </g>
      ))}
      {/* herbs */}
      <g fill="#2f6b44">
        <ellipse cx="222" cy="166" rx="13" ry="6" transform="rotate(-28 222 166)" />
        <ellipse cx="254" cy="204" rx="11" ry="5" transform="rotate(24 254 204)" />
        <ellipse cx="332" cy="184" rx="12" ry="5.5" transform="rotate(-14 332 184)" />
        <ellipse cx="198" cy="210" rx="10" ry="4.6" transform="rotate(32 198 210)" />
        <ellipse cx="296" cy="234" rx="11" ry="5" transform="rotate(8 296 234)" />
      </g>
      {/* lime wedge */}
      <g transform="rotate(18 382 226)">
        <path d="M338 228a46 46 0 0 1 92 0z" fill={`url(#${id}-lime)`} />
        <path d="M346 228a38 38 0 0 1 76 0z" fill="#f1efae" />
        <path d="M384 190v38M362 197l9 31M406 197l-9 31" stroke="#d8d98c" strokeWidth="2" strokeLinecap="round" />
      </g>
    </svg>
  );
}

export function BowlArt({
  className = "",
  label = "Twiggy serving bowl",
}: {
  className?: string;
  label?: string;
}) {
  const rawId = useId();
  const id = `b${rawId.replace(/[^a-zA-Z0-9]/g, "")}`;
  const hostRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<BowlSceneHandle | null>(null);
  const [live, setLive] = useState(false);
  const [steamKey, setSteamKey] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const capable = shouldUse3D({
      reducedMotion: prefersReducedMotion(),
      forcedColors: prefersForcedColors(),
      saveData: hasSaveData(),
      webgl: detectWebGL(),
      viewportWidth: readViewportWidth(),
    });
    if (!capable) return;
    let cancelled = false;
    const host = hostRef.current;
    if (!host) return;

    void import("@/components/three/bowl-three")
      .then(({ mountBowlScene }) => {
        if (cancelled || !hostRef.current) return;
        handleRef.current = mountBowlScene(host, {
          onReady: () => {
            if (!cancelled) setLive(true);
          },
          onContextLost: () => {
            handleRef.current?.dispose();
            handleRef.current = null;
            setLive(false);
            setFailed(true);
          },
        });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });

    return () => {
      cancelled = true;
      handleRef.current?.dispose();
      handleRef.current = null;
    };
  }, []);

  const turn = useCallback(() => {
    handleRef.current?.turn();
    setSteamKey((key) => key + 1);
  }, []);

  const interactive = live && !failed;

  return (
    <div className={`relative select-none ${className}`}>
      <div
        className={`relative mx-auto aspect-[520/420] w-full max-w-[560px] ${
          interactive ? "bowl-stage cursor-grab active:cursor-grabbing" : ""
        }`}
        role="img"
        aria-label={label}
      >
        <div
          className={`pointer-events-none absolute inset-0 transition-opacity duration-300 ${
            interactive ? "opacity-0" : "opacity-100"
          }`}
          aria-hidden="true"
        >
          <StaticBowlSvg id={id} className="h-full w-full" />
        </div>
        {/* The live canvas layers over the static art and fades in after the
            first rendered frame, so the illustration is never blank. */}
        <div
          ref={hostRef}
          aria-hidden="true"
          className={`absolute inset-0 transition-opacity duration-300 ${
            interactive ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
        />
        {interactive && steamKey > 0 ? (
          <span
            key={steamKey}
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-[16%] -translate-x-1/2"
          >
            <span
              className="block h-14 w-10 rounded-full bg-[var(--brand-steam)] opacity-0 blur-md"
              style={{ animation: "twiggy-steam 700ms ease-out 1" }}
            />
          </span>
        ) : null}
      </div>
      {interactive ? (
        <div className="mt-2 flex items-center justify-center gap-2">
          <button
            type="button"
            onClick={turn}
            className="pressable inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line bg-surface/90 px-4 text-sm font-semibold text-ink shadow-card backdrop-blur hover:border-line-strong"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 11a8 8 0 0 0-14.7-3.6L4 9M4 4.5V9h4.5M4 13a8 8 0 0 0 14.7 3.6L20 15M20 19.5V15h-4.5" />
            </svg>
            Turn bowl
          </button>
          <span className="hidden text-xs text-secondary sm:inline">
            Drag or tap the bowl
          </span>
        </div>
      ) : null}
    </div>
  );
}
