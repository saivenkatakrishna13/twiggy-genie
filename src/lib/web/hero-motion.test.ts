import { describe, expect, it } from "vitest";
import {
  createWheelGate,
  decay,
  enterKeyframes,
  exitKeyframes,
  sampleKeyframes,
  swipeDirection,
  wrapIndex,
} from "./hero-motion";

const parse = (transform: string) => {
  const match = /^translate\((-?[\d.]+)px, (-?[\d.]+)px\) rotate\((-?[\d.]+)deg\)$/.exec(transform);
  if (!match) throw new Error(`Unexpected transform: ${transform}`);
  return { x: Number(match[1]), y: Number(match[2]), rotate: Number(match[3]) };
};

describe("hero motion curves", () => {
  it("decays from one to exactly zero without rising again", () => {
    const curve = decay(7.5, 0.75);
    expect(curve(0)).toBe(1);
    expect(curve(0.75)).toBe(0);
    expect(curve(2)).toBe(0);
    let previous = 1;
    for (let t = 0.05; t <= 0.75; t += 0.05) {
      expect(curve(t)).toBeLessThan(previous);
      previous = curve(t);
    }
  });

  it("samples a curve every 20 ms and always includes both ends", () => {
    const seen: number[] = [];
    const frames = sampleKeyframes(0.09, (t) => {
      seen.push(t);
      return { opacity: t };
    });
    expect(frames).toHaveLength(6);
    expect(frames[0].offset).toBe(0);
    expect(frames.at(-1)?.offset).toBe(1);
    expect(seen.at(-1)).toBe(0.09);
  });

  it("starts an exit at rest and ends it fully displaced with a small tilt", () => {
    const frames = exitKeyframes({ outY: -600, sideX: 15, rest: -12, tilt: 10 });
    expect(parse(String(frames[0].transform))).toEqual({ x: 0, y: 0, rotate: -12 });
    expect(parse(String(frames.at(-1)?.transform))).toEqual({ x: 15, y: -600, rotate: -2 });
  });

  it("lands an entrance exactly at rest", () => {
    const frames = enterKeyframes({ fromY: 700, sideX: -25, rest: -12, tilt: -8 });
    expect(parse(String(frames[0].transform))).toEqual({ x: -25, y: 700, rotate: -20 });
    expect(parse(String(frames.at(-1)?.transform))).toEqual({ x: 0, y: 0, rotate: -12 });
  });
});

describe("hero slide input", () => {
  it("wraps in both directions", () => {
    expect(wrapIndex(2, 1, 3)).toBe(0);
    expect(wrapIndex(0, -1, 3)).toBe(2);
  });

  it("reads the dominant axis and ignores a tap", () => {
    expect(swipeDirection(-80, 10)).toBe(1);
    expect(swipeDirection(80, 10)).toBe(-1);
    expect(swipeDirection(10, -80)).toBe(1);
    expect(swipeDirection(10, 80)).toBe(-1);
    expect(swipeDirection(30, -20)).toBe(0);
  });

  it("turns one wheel gesture into one step and repeats only while scrolling continues", () => {
    const step = createWheelGate();
    expect(step(0, 3, 1000)).toBe(0);
    expect(step(0, 40, 1010)).toBe(1);
    expect(step(0, 40, 1100)).toBe(0);
    expect(step(0, 40, 1300)).toBe(0);
    expect(step(0, 40, 1540)).toBe(1);
    expect(step(-60, 5, 2000)).toBe(-1);
  });
});
