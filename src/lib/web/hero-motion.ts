// Pure motion math for the landing stage. Every move is one continuous curve
// sampled every 20 ms, so keyframes can use linear easing between samples.

const SAMPLE_SECONDS = 0.02;
const SWIPE_PX = 40;
const WHEEL_MIN_DELTA = 6;
const WHEEL_QUIET_MS = 380;
const WHEEL_REPEAT_MS = 520;

export type SlideStep = 1 | -1;

// Exponential ease-out that starts at one and lands on exactly zero.
export function decay(rate: number, seconds: number): (t: number) => number {
  const end = Math.exp(-rate * seconds);
  return (t) => (t >= seconds ? 0 : (Math.exp(-rate * t) - end) / (1 - end));
}

export function sampleKeyframes(
  seconds: number,
  frame: (t: number) => Keyframe,
): Keyframe[] {
  const steps = Math.ceil(seconds / SAMPLE_SECONDS - 1e-9);
  return Array.from({ length: steps + 1 }, (_, index) => {
    const t = index === steps ? seconds : index * SAMPLE_SECONDS;
    return { ...frame(t), offset: t / seconds };
  });
}

const round = (value: number) => Math.round(value * 1000) / 1000 + 0;

function pose(x: number, y: number, rotate: number): Keyframe {
  return { transform: `translate(${round(x)}px, ${round(y)}px) rotate(${round(rotate)}deg)` };
}

export const EXIT_SECONDS = 0.28;
export const ENTER_SECONDS = 0.75;

// Leaves at once, then accelerates. The tilt changes slightly and never spins.
export function exitKeyframes(move: { outY: number; sideX: number; rest: number; tilt: number }) {
  return sampleKeyframes(EXIT_SECONDS, (t) => {
    const p = t / EXIT_SECONDS;
    const q = p ** 1.5;
    return pose(move.sideX * q, move.outY * q, move.rest + move.tilt * p);
  });
}

export function enterKeyframes(
  move: { fromY: number; sideX: number; rest: number; tilt: number },
  seconds = ENTER_SECONDS,
  rate = 7.5,
) {
  const e = decay(rate, seconds);
  return sampleKeyframes(seconds, (t) =>
    pose(move.sideX * e(t), move.fromY * e(t), move.rest + move.tilt * e(t)),
  );
}

export function wrapIndex(index: number, step: number, count: number): number {
  return (((index + step) % count) + count) % count;
}

// Dragging up or left moves forward. Zero means the pointer barely moved.
export function swipeDirection(dx: number, dy: number): SlideStep | 0 {
  const travel = Math.abs(dx) > Math.abs(dy) ? dx : dy;
  if (Math.abs(travel) <= SWIPE_PX) return 0;
  return travel < 0 ? 1 : -1;
}

// One wheel or trackpad gesture is one step. Continued scrolling repeats slowly.
export function createWheelGate() {
  let lastEvent = -Infinity;
  let lastStep = -Infinity;
  return (dx: number, dy: number, now: number): SlideStep | 0 => {
    const delta = Math.abs(dx) > Math.abs(dy) ? dx : dy;
    if (Math.abs(delta) < WHEEL_MIN_DELTA) return 0;
    const quiet = now - lastEvent > WHEEL_QUIET_MS;
    lastEvent = now;
    if (!quiet && now - lastStep <= WHEEL_REPEAT_MS) return 0;
    lastStep = now;
    return delta > 0 ? 1 : -1;
  };
}
