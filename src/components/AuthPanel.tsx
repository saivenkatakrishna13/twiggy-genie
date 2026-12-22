"use client";

import { useState, type FormEvent } from "react";
import { logIn, signUp, type ApiError } from "@/lib/web/api";
import { Button, StatusNotice } from "@/components/ui";
import { EyeIcon, EyeOffIcon } from "@/components/AuthIcons";

type AuthMode = "login" | "signup";

type AuthPanelProps = {
  onAuthenticated: () => Promise<void> | void;
  initialMode?: AuthMode;
};

function ErrorBlock({ error }: { error: ApiError }) {
  return (
    <StatusNotice tone="error">
      <p className="font-semibold">{error.message}</p>
      {error.details.length > 0 ? (
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          {error.details.map((detail, index) => (
            <li key={`${detail.path}-${index}`}>{detail.message}</li>
          ))}
        </ul>
      ) : null}
    </StatusNotice>
  );
}

export function AuthPanel({ onAuthenticated, initialMode = "login" }: AuthPanelProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [pendingMessage, setPendingMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});

  function switchMode(next: AuthMode) {
    setMode(next);
    setError(null);
    setFieldErrors({});
    setPendingMessage(null);
  }

  function validate(): boolean {
    const next: { email?: string; password?: string } = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      next.email = "Enter a valid email address.";
    }
    if (mode === "signup" && password.length < 8) {
      next.password = "Use at least 8 characters.";
    }
    if (mode === "login" && password.length === 0) {
      next.password = "Enter your password.";
    }
    setFieldErrors(next);
    return Object.keys(next).length === 0;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    if (!validate()) return;
    setSubmitting(true);
    try {
      if (mode === "signup") {
        const result = await signUp(email.trim(), password);
        if (!result.ok) {
          setError(result);
          return;
        }
        if (result.data.status === "verification_required") {
          setPendingMessage(result.data.message);
          setPassword("");
          return;
        }
        await onAuthenticated();
      } else {
        const result = await logIn(email.trim(), password);
        if (!result.ok) {
          setError(result);
          return;
        }
        await onAuthenticated();
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (pendingMessage) {
    return (
      <section
        aria-labelledby="auth-pending-heading"
        className="animate-rise rounded-[24px] border border-line bg-surface p-6 shadow-float sm:p-7"
      >
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-success">
          Almost there
        </p>
        <h2 id="auth-pending-heading" className="mt-1.5 font-display text-2xl font-semibold tracking-tight">
          Check your email
        </h2>
        <p role="status" className="mt-3 text-sm leading-relaxed text-ink">
          {pendingMessage}
        </p>
        <p className="mt-2 text-sm leading-relaxed text-secondary">
          Open the link in that email, then come back and sign in.
        </p>
        <Button
          className="mt-5"
          fullWidth
          onClick={() => switchMode("login")}
        >
          Go to sign in
        </Button>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="auth-heading"
      className="animate-rise rounded-[24px] border border-line bg-surface p-5 shadow-float sm:p-7"
    >
      <div
        className="grid grid-cols-2 gap-1 rounded-xl bg-canvas-deep p-1"
        role="group"
        aria-label="Account action"
      >
        <button
          type="button"
          aria-pressed={mode === "login"}
          onClick={() => switchMode("login")}
          className={`pressable min-h-10 rounded-lg px-3 py-2 text-sm font-semibold ${
            mode === "login"
              ? "bg-surface text-ink shadow-card"
              : "text-secondary hover:text-ink"
          }`}
        >
          Sign in
        </button>
        <button
          type="button"
          aria-pressed={mode === "signup"}
          onClick={() => switchMode("signup")}
          className={`pressable min-h-10 rounded-lg px-3 py-2 text-sm font-semibold ${
            mode === "signup"
              ? "bg-surface text-ink shadow-card"
              : "text-secondary hover:text-ink"
          }`}
        >
          Create account
        </button>
      </div>

      <h2 id="auth-heading" className="mt-6 font-display text-[28px] font-semibold leading-tight tracking-tight">
        {mode === "login" ? "Welcome back" : "Create your account"}
      </h2>
      <p className="mt-1.5 text-sm leading-relaxed text-secondary">
        {mode === "login"
          ? "Sign in to your Twiggy Genie account."
          : "Use your email to start. You will set up your food profile next."}
      </p>

      <form className="mt-5 space-y-4" method="post" onSubmit={handleSubmit} noValidate>
        <div>
          <label htmlFor="auth-email" className="block text-sm font-semibold">
            Email
          </label>
          <input
            id="auth-email"
            name="email"
            type="email"
            required
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={254}
            value={email}
            aria-invalid={fieldErrors.email ? true : undefined}
            aria-describedby={fieldErrors.email ? "auth-email-error" : undefined}
            onChange={(event) => {
              setEmail(event.target.value);
              if (fieldErrors.email) setFieldErrors((current) => ({ ...current, email: undefined }));
            }}
            className={`mt-1.5 min-h-12 w-full rounded-xl border bg-surface px-3.5 py-2.5 text-base text-ink transition-colors placeholder:text-secondary/70 focus:border-focus focus:outline-none focus:ring-2 focus:ring-[var(--ring-soft)] sm:text-[15px] ${
              fieldErrors.email ? "border-danger" : "border-line"
            }`}
            placeholder="you@example.com"
          />
          {fieldErrors.email ? (
            <p id="auth-email-error" role="alert" className="mt-1.5 text-sm font-medium text-danger">
              {fieldErrors.email}
            </p>
          ) : null}
        </div>
        <div>
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor="auth-password" className="block text-sm font-semibold">
              Password
            </label>
            {mode === "signup" ? (
              <span className="text-xs text-secondary">At least 8 characters</span>
            ) : null}
          </div>
          <div className="relative mt-1.5">
            <input
              id="auth-password"
              name="password"
              type={showPassword ? "text" : "password"}
              required
              minLength={mode === "signup" ? 8 : 1}
              maxLength={72}
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              value={password}
              aria-invalid={fieldErrors.password ? true : undefined}
              aria-describedby={fieldErrors.password ? "auth-password-error" : undefined}
              onChange={(event) => {
                setPassword(event.target.value);
                if (fieldErrors.password) {
                  setFieldErrors((current) => ({ ...current, password: undefined }));
                }
              }}
              className={`min-h-12 w-full rounded-xl border bg-surface py-2.5 pl-3.5 pr-12 text-base text-ink transition-colors placeholder:text-secondary/70 focus:border-focus focus:outline-none focus:ring-2 focus:ring-[var(--ring-soft)] sm:text-[15px] ${
                fieldErrors.password ? "border-danger" : "border-line"
              }`}
              placeholder={mode === "signup" ? "At least 8 characters" : "Your password"}
            />
            <button
              type="button"
              onClick={() => setShowPassword((value) => !value)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              className="pressable absolute right-1.5 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-secondary hover:bg-canvas-deep hover:text-ink"
            >
              {showPassword ? <EyeOffIcon className="h-[18px] w-[18px]" /> : <EyeIcon className="h-[18px] w-[18px]" />}
            </button>
          </div>
          {fieldErrors.password ? (
            <p id="auth-password-error" role="alert" className="mt-1.5 text-sm font-medium text-danger">
              {fieldErrors.password}
            </p>
          ) : mode === "signup" ? (
            <p className="mt-1.5 text-[13px] text-secondary">
              Use at least 8 characters. You may need to confirm your email first.
            </p>
          ) : null}
        </div>

        {error ? <ErrorBlock error={error} /> : null}

        <Button type="submit" fullWidth disabled={submitting} className="min-h-12 text-[15px]">
          {submitting
            ? mode === "login"
              ? "Signing in…"
              : "Creating account…"
            : mode === "login"
              ? "Sign in"
              : "Create account"}
        </Button>
      </form>

      <p className="mt-4 text-[13px] leading-relaxed text-secondary">
        There is no demo login. Orders in this app are simulated and no real payment is taken.
      </p>
    </section>
  );
}
