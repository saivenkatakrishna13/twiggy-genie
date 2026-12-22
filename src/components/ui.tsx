"use client";

import {
  useEffect,
  useRef,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { CloseIcon } from "@/components/Icons";

// Shared UI primitives. All colors and shadows come from semantic theme tokens.

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "soft";
type ButtonSize = "md" | "sm";

const BUTTON_BASE =
  "pressable inline-flex items-center justify-center gap-2 rounded-xl font-semibold disabled:cursor-not-allowed disabled:opacity-55";

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-action text-on-action hover:bg-action-hover shadow-card",
  secondary:
    "border border-line bg-surface text-ink hover:border-line-strong hover:bg-raised",
  ghost: "text-ink hover:bg-canvas-deep",
  soft: "bg-leaf-soft text-ink hover:border hover:border-line",
  danger: "bg-danger text-canvas hover:opacity-90",
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  md: "min-h-11 px-4 py-2.5 text-sm",
  sm: "min-h-10 px-3 py-2 text-sm",
};

export function Button({
  variant = "primary",
  size = "md",
  fullWidth = false,
  className = "",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
}) {
  return (
    <button
      type={type}
      className={`${BUTTON_BASE} ${BUTTON_VARIANTS[variant]} ${BUTTON_SIZES[size]} ${
        fullWidth ? "w-full" : ""
      } ${className}`}
      {...props}
    />
  );
}

export function IconButton({
  label,
  className = "",
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      className={`pressable inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-ink hover:border-line-strong hover:bg-raised ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function StatusNotice({
  tone = "info",
  role,
  className = "",
  children,
}: {
  tone?: "info" | "success" | "warning" | "error";
  role?: "status" | "alert";
  className?: string;
  children: ReactNode;
}) {
  const tones = {
    info: "border-line bg-canvas-deep text-ink",
    success: "border-transparent bg-success-soft text-success",
    warning: "border-warning-border bg-warning-soft text-warning",
    error: "border-danger-border bg-danger-soft text-danger",
  } as const;
  const resolvedRole = role ?? (tone === "error" ? "alert" : "status");
  return (
    <div
      role={resolvedRole}
      className={`rounded-xl border px-3.5 py-2.5 text-sm leading-relaxed ${tones[tone]} ${className}`}
    >
      {children}
    </div>
  );
}

export function Skeleton({
  className = "",
  label,
}: {
  className?: string;
  label?: string;
}) {
  return (
    <span
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? "status" : undefined}
      className={`block animate-pulse rounded-lg bg-[var(--skeleton)] ${className}`}
    />
  );
}

export function Field({
  label,
  htmlFor,
  hint,
  error,
  optional = false,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: ReactNode;
  error?: string | null;
  optional?: boolean;
  children: ReactNode;
}) {
  const describedBy = error
    ? `${htmlFor}-error`
    : hint
      ? `${htmlFor}-hint`
      : undefined;
  return (
    <div>
      <label htmlFor={htmlFor} className="block text-sm font-semibold text-ink">
        {label}
        {optional ? <span className="ml-1 font-normal text-secondary">(optional)</span> : null}
      </label>
      <div className="mt-1.5">{children}</div>
      {error ? (
        <p id={`${htmlFor}-error`} role="alert" className="mt-1.5 text-sm font-medium text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={`${htmlFor}-hint`} className="mt-1.5 text-[13px] leading-relaxed text-secondary">
          {hint}
        </p>
      ) : null}
      {describedBy ? null : null}
    </div>
  );
}

// Accessible sheet with focus containment, Escape close, focus return and
// background scroll lock. Used for the cart drawer on tablet and phone.
export function Sheet({
  open,
  onClose,
  title,
  side = "right",
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  side?: "right" | "bottom";
  children: ReactNode;
  footer?: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const titleId = `sheet-title-${side}`;

  useEffect(() => {
    if (!open) return;
    previousFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.classList.add("scroll-locked");
    const panel = panelRef.current;
    const focusableSelector =
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const first = panel?.querySelector<HTMLElement>(focusableSelector);
    (first ?? panel)?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(focusableSelector)).filter(
        (item) => item.offsetParent !== null || item === document.activeElement,
      );
      if (items.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      if (event.shiftKey && document.activeElement === firstItem) {
        event.preventDefault();
        lastItem.focus();
      } else if (!event.shiftKey && document.activeElement === lastItem) {
        event.preventDefault();
        firstItem.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.classList.remove("scroll-locked");
      const previous = previousFocus.current;
      if (previous && typeof previous.focus === "function" && document.contains(previous)) {
        previous.focus();
      }
    };
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[70] flex" role="presentation">
      <div
        aria-hidden="true"
        className="animate-fade absolute inset-0 bg-scrim backdrop-blur-[2px]"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`animate-sheet-up relative z-10 flex flex-col border border-line bg-surface shadow-sheet outline-none ${
          side === "right"
            ? "ml-auto h-dvh w-full max-w-[420px] rounded-l-3xl sm:rounded-l-[28px]"
            : "mt-auto max-h-[88dvh] w-full rounded-t-3xl"
        }`}
      >
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <h2 id={titleId} className="font-display text-xl font-semibold tracking-tight text-ink">
            {title}
          </h2>
          <IconButton label="Close" onClick={onClose} className="h-10 w-10">
            <CloseIcon className="h-5 w-5" />
          </IconButton>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
          {children}
        </div>
        {footer ? (
          <div className="safe-bottom border-t border-line bg-surface px-5 py-3">{footer}</div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
