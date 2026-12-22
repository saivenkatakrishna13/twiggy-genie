// Decide whether the interactive 3D bowl may load. The static SVG is always
// rendered first; 3D is an enhancement only.

export type BowlCapabilityInput = {
  reducedMotion: boolean;
  forcedColors: boolean;
  saveData: boolean;
  webgl: boolean;
  viewportWidth: number;
};

export const MIN_3D_VIEWPORT_WIDTH = 640;

export function shouldUse3D(input: BowlCapabilityInput): boolean {
  if (input.reducedMotion) return false;
  if (input.forcedColors) return false;
  if (input.saveData) return false;
  if (!input.webgl) return false;
  if (input.viewportWidth < MIN_3D_VIEWPORT_WIDTH) return false;
  return true;
}

type ConnectionLike = { saveData?: boolean };

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return true;
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return true;
  }
}

export function prefersForcedColors(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  try {
    return window.matchMedia("(forced-colors: active)").matches;
  } catch {
    return false;
  }
}

export function hasSaveData(): boolean {
  if (typeof navigator === "undefined") return false;
  const connection = (navigator as Navigator & { connection?: ConnectionLike }).connection;
  return connection?.saveData === true;
}

export function detectWebGL(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    const context =
      canvas.getContext("webgl2") ??
      canvas.getContext("webgl") ??
      canvas.getContext("experimental-webgl");
    if (!context) return false;
    const lose = (context as WebGLRenderingContext).getExtension?.("WEBGL_lose_context");
    lose?.loseContext();
    return true;
  } catch {
    return false;
  }
}

export function readViewportWidth(): number {
  if (typeof window === "undefined") return 1024;
  return window.innerWidth || 1024;
}
