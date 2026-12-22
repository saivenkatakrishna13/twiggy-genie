"use client";

import { useState, type FormEvent, type KeyboardEvent } from "react";
import { ALLERGEN_LABELS } from "@/lib/catalogue/schema";
import type { Diet, Profile } from "@/lib/profile/schema";
import { updateProfile, type ApiError } from "@/lib/web/api";
import {
  DIET_OPTIONS,
  SUPPORTED_CITIES,
  allergenLabel,
  dietLabel,
} from "@/lib/web/format";

type ProfilePanelProps = {
  profile: Profile | null;
  onboarding: boolean;
  onSaved: (profile: Profile) => Promise<void> | void;
  onSessionExpired: () => void;
};

type FormState = {
  city: string;
  address: string;
  diet: Diet | "";
  budget: string;
  allergens: string[];
  customAllergen: string;
};

const KNOWN_ALLERGENS: readonly string[] = ALLERGEN_LABELS;

function fromProfile(profile: Profile | null): FormState {
  return {
    city: profile?.city ?? "",
    address: profile?.address ?? "",
    diet: profile?.diet ?? "",
    budget: profile?.defaultBudgetInr != null ? String(profile.defaultBudgetInr) : "",
    allergens: profile?.allergens ?? [],
    customAllergen: "",
  };
}

export function ProfilePanel({
  profile,
  onboarding,
  onSaved,
  onSessionExpired,
}: ProfilePanelProps) {
  const [sourceProfile, setSourceProfile] = useState(profile);
  const [form, setForm] = useState<FormState>(() => fromProfile(profile));
  const [saving, setSaving] = useState(false);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<ApiError | null>(null);

  if (sourceProfile !== profile) {
    setSourceProfile(profile);
    setForm(fromProfile(profile));
  }

  function edit<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
    setSavedMessage(null);
    setFormError(null);
  }

  function toggleAllergen(value: string) {
    setForm((current) => {
      const active = current.allergens.includes(value);
      return {
        ...current,
        allergens: active
          ? current.allergens.filter((item) => item !== value)
          : [...current.allergens, value],
      };
    });
    setSavedMessage(null);
    setFormError(null);
  }

  function removeAllergen(value: string) {
    setForm((current) => ({
      ...current,
      allergens: current.allergens.filter((item) => item !== value),
    }));
    setSavedMessage(null);
    setFormError(null);
  }

  function addCustomAllergens() {
    const raw = form.customAllergen;
    const parts = raw
      .split(",")
      .map((part) => part.trim().toLowerCase())
      .filter((part) => part.length > 0);
    if (parts.length === 0) return;
    if (parts.some((part) => part.length > 50)) {
      setFormError("Each allergen must have at most 50 characters.");
      return;
    }
    const merged = [...form.allergens];
    for (const part of parts) {
      if (!merged.includes(part)) merged.push(part);
    }
    if (merged.length > 20) {
      setFormError("Use at most 20 allergens.");
      return;
    }
    edit("allergens", allergenSort(merged));
    edit("customAllergen", "");
  }

  function handleCustomKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      addCustomAllergens();
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setApiError(null);
    setSavedMessage(null);
    setFormError(null);

    const city = form.city.trim();
    const address = form.address.trim();
    if (city.length > 100) {
      setFormError("City must have at most 100 characters.");
      return;
    }
    if (address.length > 500) {
      setFormError("Address must have at most 500 characters.");
      return;
    }
    if (onboarding && city.length === 0) {
      setFormError("Enter your city to finish setup.");
      return;
    }
    if (onboarding && form.diet === "") {
      setFormError("Choose a diet to finish setup. Twiggy will not guess it.");
      return;
    }

    let defaultBudgetInr: number | null = null;
    if (form.budget.trim() !== "") {
      const parsed = Number(form.budget.trim());
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100_000) {
        setFormError("Default budget must be a whole number from ₹1 to ₹1,00,000, or empty.");
        return;
      }
      defaultBudgetInr = parsed;
    }
    let allergens = form.allergens;
    const pendingAllergens = form.customAllergen
      .split(",")
      .map((part) => part.trim().toLowerCase())
      .filter((part) => part.length > 0);
    if (pendingAllergens.length > 0) {
      if (pendingAllergens.some((part) => part.length > 50)) {
        setFormError("Each allergen must have at most 50 characters.");
        return;
      }
      allergens = allergenSort([...allergens, ...pendingAllergens]);
    }
    if (allergens.length > 20) {
      setFormError("Use at most 20 allergens.");
      return;
    }
    if (allergens.some((item) => item.length === 0 || item.length > 50)) {
      setFormError("Each allergen must have 1 to 50 characters.");
      return;
    }

    setSaving(true);
    try {
      const result = await updateProfile({
        city: city.length > 0 ? city : null,
        address: address.length > 0 ? address : null,
        diet: form.diet === "" ? null : form.diet,
        allergens,
        defaultBudgetInr,
      });
      if (!result.ok) {
        if (result.status === 401) {
          onSessionExpired();
          return;
        }
        setApiError(result);
        return;
      }
      setForm((current) => ({
        ...current,
        city: result.data.profile.city ?? "",
        address: result.data.profile.address ?? "",
        diet: result.data.profile.diet ?? "",
        budget:
          result.data.profile.defaultBudgetInr != null
            ? String(result.data.profile.defaultBudgetInr)
            : "",
        allergens: result.data.profile.allergens,
        customAllergen: "",
      }));
      setSavedMessage(onboarding ? "Profile saved. You can start browsing and chatting." : "Profile saved.");
      await onSaved(result.data.profile);
    } finally {
      setSaving(false);
    }
  }

  const customAllergens = form.allergens.filter((item) => !KNOWN_ALLERGENS.includes(item));

  return (
    <section
      aria-labelledby="profile-heading"
      className="mx-auto w-full max-w-2xl rounded-2xl border border-line bg-paper p-5 shadow-sm sm:p-7"
    >
      <p className="text-xs font-bold uppercase tracking-[0.14em] text-leaf">
        {onboarding ? "First step" : "Profile and preferences"}
      </p>
      <h2 id="profile-heading" className="mt-1.5 text-2xl font-bold tracking-tight">
        {onboarding ? "Set up your food profile" : "Your food profile"}
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        {onboarding
          ? "Twiggy uses your city, diet and allergies to find safe dishes and estimate delivery. Nothing is guessed for you."
          : `Current diet: ${dietLabel(profile?.diet)}. Update your details whenever you like.`}
      </p>

      <form className="mt-6 space-y-5" method="post" onSubmit={handleSubmit}>
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor="profile-city" className="block text-sm font-semibold">
              City{onboarding ? "" : " (optional)"}
            </label>
            <input
              id="profile-city"
              name="city"
              type="text"
              list="twiggy-cities"
              maxLength={100}
              autoComplete="address-level2"
              value={form.city}
              onChange={(event) => edit("city", event.target.value)}
              className="mt-1.5 min-h-11 w-full rounded-xl border border-line bg-white px-3.5 py-2.5 text-base text-ink sm:text-sm"
              placeholder="Start typing your city"
            />
            <datalist id="twiggy-cities">
              {SUPPORTED_CITIES.map((city) => (
                <option key={city} value={city} />
              ))}
            </datalist>
            <p className="mt-1.5 text-xs text-muted">
              Currently supported: {SUPPORTED_CITIES.join(", ")}.
            </p>
          </div>
          <div>
            <label htmlFor="profile-diet" className="block text-sm font-semibold">
              Diet{onboarding ? "" : " (optional)"}
            </label>
            <select
              id="profile-diet"
              name="diet"
              value={form.diet}
              onChange={(event) => edit("diet", event.target.value as Diet | "")}
              className="mt-1.5 min-h-11 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-base text-ink sm:text-sm"
            >
              <option value="">Not set</option>
              {DIET_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <p className="mt-1.5 text-xs text-muted">
              {form.diet === ""
                ? "Choose a diet when you are ready. Twiggy will not pick one for you."
                : DIET_OPTIONS.find((option) => option.value === form.diet)?.hint}
            </p>
          </div>
        </div>

        <div>
          <label htmlFor="profile-address" className="block text-sm font-semibold">
            Delivery address{" "}
            <span className="font-normal text-muted">(optional)</span>
          </label>
          <textarea
            id="profile-address"
            name="address"
            rows={3}
            maxLength={500}
            autoComplete="street-address"
            value={form.address}
            onChange={(event) => edit("address", event.target.value)}
            className="mt-1.5 w-full rounded-xl border border-line bg-white px-3.5 py-2.5 text-base text-ink sm:text-sm"
            placeholder="Flat, street and landmark"
          />
          <p className="mt-1.5 text-xs text-muted">
            Delivery estimates use your city centre, so they are approximate.
          </p>
        </div>

        <fieldset>
          <legend className="text-sm font-semibold">Allergens to avoid</legend>
          <p className="mt-1 text-xs text-muted">
            Peanut and tree nut are separate allergens. Tick every one that applies.
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {KNOWN_ALLERGENS.map((value) => {
              const checked = form.allergens.includes(value);
              return (
                <label
                  key={value}
                  className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm ${
                    checked ? "border-leaf bg-leaf/10 font-semibold" : "border-line bg-white"
                  }`}
                >
                  <input
                    type="checkbox"
                    name="allergens"
                    value={value}
                    checked={checked}
                    onChange={() => toggleAllergen(value)}
                    className="h-4 w-4 accent-[#2f6b4a]"
                  />
                  {allergenLabel(value)}
                </label>
              );
            })}
          </div>

          <div className="mt-3">
            <label htmlFor="profile-custom-allergen" className="block text-xs font-semibold text-muted">
              Add another allergen
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                id="profile-custom-allergen"
                name="customAllergen"
                type="text"
                maxLength={50}
                value={form.customAllergen}
                onChange={(event) => edit("customAllergen", event.target.value)}
                onKeyDown={handleCustomKeyDown}
                className="min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-white px-3.5 py-2.5 text-base text-ink sm:text-sm"
                placeholder="For example: mustard"
              />
              <button
                type="button"
                onClick={addCustomAllergens}
                className="min-h-11 rounded-xl border border-line bg-white px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-ivory"
              >
                Add
              </button>
            </div>
          </div>

          {customAllergens.length > 0 ? (
            <ul className="mt-3 flex flex-wrap gap-2" aria-label="Custom allergens">
              {customAllergens.map((value) => (
                <li
                  key={value}
                  className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white py-1 pl-3 pr-1.5 text-sm"
                >
                  {allergenLabel(value)}
                  <button
                    type="button"
                    aria-label={`Remove ${allergenLabel(value)}`}
                    onClick={() => removeAllergen(value)}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-full text-muted hover:bg-ivory hover:text-ink"
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </fieldset>

        <div>
          <label htmlFor="profile-budget" className="block text-sm font-semibold">
            Default budget in INR{" "}
            <span className="font-normal text-muted">(optional)</span>
          </label>
          <div className="relative mt-1.5 max-w-xs">
            <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-muted">
              ₹
            </span>
            <input
              id="profile-budget"
              name="defaultBudgetInr"
              type="number"
              inputMode="numeric"
              min={1}
              max={100000}
              step={1}
              value={form.budget}
              onChange={(event) => edit("budget", event.target.value)}
              className="min-h-11 w-full rounded-xl border border-line bg-white py-2.5 pl-8 pr-3.5 text-base text-ink sm:text-sm"
              placeholder="No default budget"
            />
          </div>
          <p className="mt-1.5 text-xs text-muted">
            Leave empty to clear it. Twiggy uses this as a soft budget guide, not a hard cap.
          </p>
        </div>

        <div className="rounded-xl border border-line bg-ivory px-4 py-3 text-sm leading-relaxed text-muted">
          Changing your city, diet, allergens or budget can change which dishes are safe for you.
          Review your cart after saving.
        </div>

        {formError ? (
          <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
            {formError}
          </p>
        ) : null}

        {apiError ? (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
            <p className="font-semibold">{apiError.message}</p>
            {apiError.details.length > 0 ? (
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {apiError.details.map((detail, index) => (
                  <li key={`${detail.path}-${index}`}>{detail.message}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        {savedMessage ? (
          <p role="status" className="rounded-xl border border-leaf/30 bg-leaf/10 px-4 py-3 text-sm font-semibold text-leaf-dark">
            {savedMessage}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-11 items-center justify-center rounded-xl bg-carrot px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-carrot-dark disabled:opacity-60"
          >
            {saving ? "Saving…" : onboarding ? "Finish setup" : "Save profile"}
          </button>
        </div>
      </form>
    </section>
  );
}

function allergenSort(items: string[]): string[] {
  return [...new Set(items.map((item) => item.trim().toLowerCase()))].sort();
}
