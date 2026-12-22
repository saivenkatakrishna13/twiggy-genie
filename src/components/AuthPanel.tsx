"use client";

import { useState, type FormEvent } from "react";
import { logIn, signUp, type ApiError } from "@/lib/web/api";

type AuthMode = "login" | "signup";

type AuthPanelProps = {
  onAuthenticated: () => Promise<void> | void;
  initialMode?: AuthMode;
};

function ErrorBlock({ error }: { error: ApiError }) {
  return (
    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
      <p className="font-semibold">{error.message}</p>
      {error.details.length > 0 ? (
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          {error.details.map((detail, index) => (
            <li key={`${detail.path}-${index}`}>{detail.message}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function AuthPanel({ onAuthenticated, initialMode = "login" }: AuthPanelProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [pendingMessage, setPendingMessage] = useState<string | null>(null);

  function switchMode(next: AuthMode) {
    setMode(next);
    setError(null);
    setPendingMessage(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      if (mode === "signup") {
        const result = await signUp(email, password);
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
        const result = await logIn(email, password);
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
        className="rounded-2xl border border-line bg-paper p-6 shadow-sm sm:p-7"
      >
        <h2 id="auth-pending-heading" className="text-xl font-bold tracking-tight">
          Check your email
        </h2>
        <p role="status" className="mt-3 text-sm leading-relaxed text-muted">
          {pendingMessage}
        </p>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Open the link in that email, then come back and sign in.
        </p>
        <button
          type="button"
          onClick={() => switchMode("login")}
          className="mt-5 inline-flex min-h-11 items-center justify-center rounded-xl bg-carrot px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-carrot-dark"
        >
          Go to sign in
        </button>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="auth-heading"
      className="rounded-2xl border border-line bg-paper p-6 shadow-sm sm:p-7"
    >
      <div className="flex gap-2 rounded-xl bg-ivory p-1" role="group" aria-label="Account action">
        <button
          type="button"
          aria-pressed={mode === "login"}
          onClick={() => switchMode("login")}
          className={`min-h-10 flex-1 rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${
            mode === "login" ? "bg-paper text-ink shadow-sm" : "text-muted hover:text-ink"
          }`}
        >
          Sign in
        </button>
        <button
          type="button"
          aria-pressed={mode === "signup"}
          onClick={() => switchMode("signup")}
          className={`min-h-10 flex-1 rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${
            mode === "signup" ? "bg-paper text-ink shadow-sm" : "text-muted hover:text-ink"
          }`}
        >
          Create account
        </button>
      </div>

      <h2 id="auth-heading" className="mt-6 text-2xl font-bold tracking-tight">
        {mode === "login" ? "Welcome back" : "Create your account"}
      </h2>
      <p className="mt-1.5 text-sm leading-relaxed text-muted">
        {mode === "login"
          ? "Sign in to your Twiggy Genie account."
          : "Use your email to start. You will set up your food profile next."}
      </p>

      <form className="mt-5 space-y-4" method="post" onSubmit={handleSubmit}>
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
            onChange={(event) => setEmail(event.target.value)}
            className="mt-1.5 min-h-11 w-full rounded-xl border border-line bg-white px-3.5 py-2.5 text-base text-ink placeholder:text-muted/60 sm:text-sm"
            placeholder="you@example.com"
          />
        </div>
        <div>
          <label htmlFor="auth-password" className="block text-sm font-semibold">
            Password
          </label>
          <input
            id="auth-password"
            name="password"
            type="password"
            required
            minLength={mode === "signup" ? 8 : 1}
            maxLength={72}
            autoComplete={mode === "signup" ? "new-password" : "current-password"}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="mt-1.5 min-h-11 w-full rounded-xl border border-line bg-white px-3.5 py-2.5 text-base text-ink placeholder:text-muted/60 sm:text-sm"
            placeholder={mode === "signup" ? "At least 8 characters" : "Your password"}
          />
          {mode === "signup" ? (
            <p className="mt-1.5 text-xs text-muted">
              Use at least 8 characters. You may need to confirm your email first.
            </p>
          ) : null}
        </div>

        {error ? <ErrorBlock error={error} /> : null}

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-carrot px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-carrot-dark disabled:opacity-60"
        >
          {submitting
            ? mode === "login"
              ? "Signing in…"
              : "Creating account…"
            : mode === "login"
              ? "Sign in"
              : "Create account"}
        </button>
      </form>

      <p className="mt-4 text-xs leading-relaxed text-muted">
        There is no demo login. Orders in this app are simulated and no real payment is taken.
      </p>
    </section>
  );
}
