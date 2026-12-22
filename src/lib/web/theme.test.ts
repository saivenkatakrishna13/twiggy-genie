import { describe, expect, it, vi } from "vitest";
import {
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  parseThemeChoice,
  readThemeChoice,
  resolveTheme,
  writeThemeChoice,
} from "./theme";

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: vi.fn((key: string) => map.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      map.set(key, value);
    }),
  };
}

describe("theme persistence", () => {
  it("defaults to system for missing or invalid stored values", () => {
    expect(parseThemeChoice(null)).toBe("system");
    expect(parseThemeChoice("sepia")).toBe("system");
    expect(parseThemeChoice("dark")).toBe("dark");
    expect(readThemeChoice(undefined)).toBe("system");
    expect(readThemeChoice(fakeStorage())).toBe("system");
  });

  it("reads and writes only the local theme preference", () => {
    const storage = fakeStorage({ [THEME_STORAGE_KEY]: "light" });
    expect(readThemeChoice(storage)).toBe("light");
    expect(writeThemeChoice("dark", storage)).toBe(true);
    expect(storage.getItem).toHaveBeenCalledWith(THEME_STORAGE_KEY);
    expect(storage.setItem).toHaveBeenCalledWith(THEME_STORAGE_KEY, "dark");
    expect([...storage.map.entries()]).toEqual([[THEME_STORAGE_KEY, "dark"]]);
  });

  it("handles unavailable storage silently", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readThemeChoice(broken)).toBe("system");
    expect(writeThemeChoice("dark", broken)).toBe(false);
    expect(readThemeChoice(null)).toBe("system");
    expect(writeThemeChoice("dark", null)).toBe(false);
  });

  it("resolves explicit choices and the system preference", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
  });

  it("keeps the pre-paint script free of system listeners and secrets", () => {
    expect(THEME_INIT_SCRIPT).toContain(THEME_STORAGE_KEY);
    expect(THEME_INIT_SCRIPT).toContain("prefers-color-scheme: dark");
    expect(THEME_INIT_SCRIPT).toContain("dataset.theme");
    expect(THEME_INIT_SCRIPT).not.toContain("addEventListener");
  });
});
