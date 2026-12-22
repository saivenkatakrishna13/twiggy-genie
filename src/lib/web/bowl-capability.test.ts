import { describe, expect, it } from "vitest";
import { shouldUse3D, type BowlCapabilityInput } from "./bowl-capability";

const base: BowlCapabilityInput = {
  reducedMotion: false,
  forcedColors: false,
  saveData: false,
  webgl: true,
  viewportWidth: 1280,
};

describe("3D bowl capability", () => {
  it("allows the scene on a capable desktop", () => {
    expect(shouldUse3D(base)).toBe(true);
  });

  it("falls back for reduced motion, forced colors, save data and missing WebGL", () => {
    expect(shouldUse3D({ ...base, reducedMotion: true })).toBe(false);
    expect(shouldUse3D({ ...base, forcedColors: true })).toBe(false);
    expect(shouldUse3D({ ...base, saveData: true })).toBe(false);
    expect(shouldUse3D({ ...base, webgl: false })).toBe(false);
  });

  it("uses the lighter static illustration on small devices", () => {
    expect(shouldUse3D({ ...base, viewportWidth: 390 })).toBe(false);
    expect(shouldUse3D({ ...base, viewportWidth: 639 })).toBe(false);
    expect(shouldUse3D({ ...base, viewportWidth: 640 })).toBe(true);
  });
});
