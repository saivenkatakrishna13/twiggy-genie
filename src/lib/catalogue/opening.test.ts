import { describe, expect, it } from "vitest";
import { isWithinOpenHours, parseOpenHours, parseTimeToMinutes } from "./opening";

describe("opening hours", () => {
  it("parses same-day hours", () => {
    expect(parseOpenHours("10:00-23:00")).toEqual({
      startMinute: 600,
      endMinute: 1380,
      overnight: false,
    });
    const hours = parseOpenHours("10:00-23:00")!;
    expect(isWithinOpenHours(hours, 600)).toBe(true);
    expect(isWithinOpenHours(hours, 1379)).toBe(true);
    expect(isWithinOpenHours(hours, 1380)).toBe(false);
    expect(isWithinOpenHours(hours, 599)).toBe(false);
  });

  it("handles overnight hours 18:00-02:00", () => {
    const hours = parseOpenHours("18:00-02:00")!;
    expect(hours).toEqual({ startMinute: 1080, endMinute: 120, overnight: true });
    expect(isWithinOpenHours(hours, 1080)).toBe(true);
    expect(isWithinOpenHours(hours, 1439)).toBe(true);
    expect(isWithinOpenHours(hours, 0)).toBe(true);
    expect(isWithinOpenHours(hours, 119)).toBe(true);
    expect(isWithinOpenHours(hours, 120)).toBe(false);
    expect(isWithinOpenHours(hours, 1079)).toBe(false);
  });

  it("rejects invalid time ranges", () => {
    for (const bad of ["", "10:00", "24:00-23:00", "10:60-23:00", "10:00-10:00", "10:00-23:00-01:00", "aa:bb-cc:dd"]) {
      expect(parseOpenHours(bad)).toBeNull();
    }
    expect(parseTimeToMinutes("00:00")).toBe(0);
    expect(parseTimeToMinutes("23:59")).toBe(1439);
    expect(isWithinOpenHours(parseOpenHours("10:00-23:00")!, -1)).toBe(false);
    expect(isWithinOpenHours(parseOpenHours("10:00-23:00")!, 1440)).toBe(false);
  });
});
