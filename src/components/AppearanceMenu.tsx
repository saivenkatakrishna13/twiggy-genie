"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  getBrowserStorage,
  readThemeChoice,
  resolveTheme,
  themeChoiceLabel,
  THEME_CHOICES,
  writeThemeChoice,
  type ResolvedTheme,
  type ThemeChoice,
} from "@/lib/web/theme";
import { CheckIcon, MonitorIcon, MoonIcon, SunIcon } from "@/components/Icons";

function choiceIcon(choice: ThemeChoice, className = "h-4 w-4") {
  if (choice === "light") return <SunIcon className={className} />;
  if (choice === "dark") return <MoonIcon className={className} />;
  return <MonitorIcon className={className} />;
}

function applyTheme(choice: ThemeChoice, resolved: ResolvedTheme) {
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.dataset.themeChoice = choice;
  root.style.colorScheme = resolved;
}

const themeListeners = new Set<() => void>();
function subscribeTheme(listener: () => void) {
  themeListeners.add(listener);
  return () => {
    themeListeners.delete(listener);
  };
}
function readStoredChoice(): ThemeChoice {
  return readThemeChoice(getBrowserStorage());
}
function readServerChoice(): ThemeChoice {
  return "system";
}

// Accessible Light / Dark / System menu. Reachable before login and from the
// signed-in header. It stores only the preference, listens to OS changes only
// in System mode, and animates colors only after an explicit user choice.
export function AppearanceMenu({ compact = false }: { compact?: boolean }) {
  const storedChoice = useSyncExternalStore(subscribeTheme, readStoredChoice, readServerChoice);
  const [pickedChoice, setPickedChoice] = useState<ThemeChoice | null>(null);
  const choice = pickedChoice ?? storedChoice;
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const apply = useCallback((next: ThemeChoice, animate: boolean) => {
    const systemDark =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
    const root = document.documentElement;
    if (animate) {
      root.classList.add("theme-transition");
      window.setTimeout(() => root.classList.remove("theme-transition"), 300);
    }
    applyTheme(next, resolveTheme(next, systemDark));
  }, []);

  useEffect(() => {
    const stored = readThemeChoice(getBrowserStorage());
    const currentTheme = document.documentElement.dataset.theme;
    const systemDark =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
    const resolved = currentTheme === "dark" || currentTheme === "light"
      ? currentTheme
      : resolveTheme(stored, systemDark);
    applyTheme(stored, resolved);
  }, []);

  // Listen to OS changes only while the preference is System.
  useEffect(() => {
    if (choice !== "system" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (event: MediaQueryListEvent) => {
      applyTheme("system", event.matches ? "dark" : "light");
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [choice]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function choose(next: ThemeChoice) {
    setPickedChoice(next);
    writeThemeChoice(next, getBrowserStorage());
    for (const listener of themeListeners) listener();
    apply(next, true);
    setOpen(false);
    triggerRef.current?.focus();
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Appearance: ${themeChoiceLabel(choice)}. Change theme`}
        onClick={() => setOpen((value) => !value)}
        className={`pressable inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl border border-line bg-surface text-sm font-semibold text-ink hover:border-line-strong hover:bg-raised ${
          compact ? "px-2.5" : "px-2.5 sm:px-3"
        }`}
      >
        {choiceIcon(choice)}
        <span className={compact ? "sr-only" : "hidden sm:inline"}>{themeChoiceLabel(choice)}</span>
      </button>
      {open ? (
        <div
          role="menu"
          aria-label="Appearance"
          className="animate-fade absolute right-0 z-50 mt-2 w-48 rounded-2xl border border-line bg-raised p-1.5 shadow-float"
        >
          <p className="px-2.5 pb-1 pt-1.5 text-xs font-semibold uppercase tracking-[0.1em] text-secondary">
            Appearance
          </p>
          {THEME_CHOICES.map((item) => {
            const active = choice === item;
            return (
              <button
                key={item}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => choose(item)}
                className={`pressable flex min-h-11 w-full items-center gap-2.5 rounded-xl px-2.5 text-left text-sm font-medium ${
                  active
                    ? "bg-leaf-soft text-ink"
                    : "text-ink hover:bg-canvas"
                }`}
              >
                {choiceIcon(item)}
                <span className="flex-1">{themeChoiceLabel(item)}</span>
                {active ? <CheckIcon className="h-4 w-4 text-success" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
