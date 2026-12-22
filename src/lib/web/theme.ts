// Theme preference helpers. Only the preference string is stored locally.
// Storage access is always guarded; an unavailable storage never breaks the UI.

export type ThemeChoice = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "twiggy-theme";
export const THEME_CHOICES: readonly ThemeChoice[] = ["light", "dark", "system"];

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function isThemeChoice(value: unknown): value is ThemeChoice {
  return value === "light" || value === "dark" || value === "system";
}

export function parseThemeChoice(raw: string | null | undefined): ThemeChoice {
  return isThemeChoice(raw) ? raw : "system";
}

export function readThemeChoice(storage?: StorageLike | null): ThemeChoice {
  if (!storage) return "system";
  try {
    return parseThemeChoice(storage.getItem(THEME_STORAGE_KEY));
  } catch {
    return "system";
  }
}

export function writeThemeChoice(choice: ThemeChoice, storage?: StorageLike | null): boolean {
  if (!storage) return false;
  if (!isThemeChoice(choice)) return false;
  try {
    storage.setItem(THEME_STORAGE_KEY, choice);
    return true;
  } catch {
    return false;
  }
}

export function resolveTheme(
  choice: ThemeChoice,
  systemPrefersDark: boolean,
): ResolvedTheme {
  if (choice === "dark") return "dark";
  if (choice === "light") return "light";
  return systemPrefersDark ? "dark" : "light";
}

export function themeChoiceLabel(choice: ThemeChoice): string {
  if (choice === "light") return "Light";
  if (choice === "dark") return "Dark";
  return "System";
}

// Small inline script for the document head. It runs before first paint so the
// saved choice is visible immediately and no theme flash or hydration warning
// appears. It only reads the preference and the OS color scheme.
export const THEME_INIT_SCRIPT = `(function(){try{var c="system";var s=window.localStorage.getItem("${THEME_STORAGE_KEY}");if(s==="light"||s==="dark"||s==="system")c=s;var d=c==="dark"||(c==="system"&&window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches);var r=document.documentElement;r.dataset.theme=d?"dark":"light";r.dataset.themeChoice=c;r.style.colorScheme=d?"dark":"light";}catch(e){document.documentElement.dataset.theme="light";}})();`;

export function getBrowserStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
