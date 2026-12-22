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
  formatInr,
} from "@/lib/web/format";
import { Button, StatusNotice } from "@/components/ui";
import { CheckIcon } from "@/components/Icons";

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

function allergenSort(items: string[]): string[] {
  return [...new Set(items.map((item) => item.trim().toLowerCase()))].sort();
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
  const [fieldErrors, setFieldErrors] = useState<{
    city?: string;
    address?: string;
    diet?: string;
    budget?: string;
  }>({});
  const [apiError, setApiError] = useState<ApiError | null>(null);

  if (sourceProfile !== profile) {
    setSourceProfile(profile);
    setForm(fromProfile(profile));
  }

  function edit<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
    setSavedMessage(null);
    setFormError(null);
    if (key === "city" || key === "address" || key === "diet" || key === "budget") {
      setFieldErrors((current) => ({ ...current, [key]: undefined }));
    }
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
    setForm((current) => ({
      ...current,
      allergens: allergenSort(merged),
      customAllergen: "",
    }));
    setSavedMessage(null);
    setFormError(null);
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
    setFieldErrors({});

    const city = form.city.trim();
    const address = form.address.trim();
    const errors: { city?: string; address?: string; diet?: string; budget?: string } = {};
    if (city.length > 100) errors.city = "City must have at most 100 characters.";
    if (address.length > 500) errors.address = "Address must have at most 500 characters.";
    if (onboarding && city.length === 0) errors.city = "Enter your city to finish setup.";
    if (onboarding && form.diet === "") {
      errors.diet = "Choose a diet to finish setup. Twiggy will not guess it.";
    }

    let defaultBudgetInr: number | null = null;
    if (form.budget.trim() !== "") {
      const parsed = Number(form.budget.trim());
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100_000) {
        errors.budget = "Default budget must be a whole number from ₹1 to ₹1,00,000, or empty.";
      } else {
        defaultBudgetInr = parsed;
      }
    }
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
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
      setSavedMessage(
        onboarding ? "Profile saved. You can start browsing and chatting." : "Profile saved.",
      );
      await onSaved(result.data.profile);
    } finally {
      setSaving(false);
    }
  }

  const customAllergens = form.allergens.filter((item) => !KNOWN_ALLERGENS.includes(item));
  const summaryCity = form.city.trim() || "Not set";
  const summaryDiet = form.diet === "" ? "Not set" : dietLabel(form.diet);
  const summaryAllergens =
    form.allergens.length > 0
      ? form.allergens.map(allergenLabel).join(", ")
      : "None selected";
  const summaryBudget =
    form.budget.trim() !== "" && Number.isInteger(Number(form.budget.trim()))
      ? formatInr(Number(form.budget.trim()))
      : "No default budget";

  return (
    <section aria-labelledby="profile-heading" className="mx-auto w-full max-w-3xl">
      <div className="mb-5">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-success">
          {onboarding ? "First step" : "Profile and preferences"}
        </p>
        <h2 id="profile-heading" className="mt-1.5 font-display text-[28px] font-semibold tracking-tight sm:text-[32px]">
          {onboarding ? "Set up your food profile" : "Your food profile"}
        </h2>
        <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-secondary">
          {onboarding
            ? "Twiggy uses your city, diet and allergies to find safe dishes and estimate delivery. Nothing is guessed for you."
            : `Current diet: ${dietLabel(profile?.diet)}. Update your details whenever you like.`}
        </p>
      </div>

      <form
        className="space-y-4"
        method="post"
        onSubmit={handleSubmit}
        noValidate
      >
        {/* 1. City and delivery */}
        <fieldset className="rounded-[20px] border border-line bg-surface p-5 shadow-card sm:p-6">
          <legend className="sr-only">Delivery location</legend>
          <div className="flex items-baseline gap-2">
            <span aria-hidden="true" className="tnum flex h-6 w-6 items-center justify-center rounded-full bg-leaf-soft text-xs font-bold text-success">1</span>
            <h3 className="font-display text-lg font-semibold tracking-tight">Where should we deliver?</h3>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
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
                aria-invalid={fieldErrors.city ? true : undefined}
                aria-describedby={fieldErrors.city ? "profile-city-error" : "profile-city-hint"}
                onChange={(event) => edit("city", event.target.value)}
                className={`mt-1.5 min-h-11 w-full rounded-xl border bg-surface px-3.5 py-2.5 text-base text-ink focus:border-focus focus:outline-none focus:ring-2 focus:ring-[var(--ring-soft)] sm:text-[15px] ${
                  fieldErrors.city ? "border-danger" : "border-line"
                }`}
                placeholder="Start typing your city"
              />
              <datalist id="twiggy-cities">
                {SUPPORTED_CITIES.map((city) => (
                  <option key={city} value={city} />
                ))}
              </datalist>
              {fieldErrors.city ? (
                <p id="profile-city-error" role="alert" className="mt-1.5 text-sm font-medium text-danger">
                  {fieldErrors.city}
                </p>
              ) : (
                <p id="profile-city-hint" className="mt-1.5 text-[13px] text-secondary">
                  Supported cities: {SUPPORTED_CITIES.join(", ")}.
                </p>
              )}
            </div>
            <div>
              <label htmlFor="profile-address" className="block text-sm font-semibold">
                Delivery address <span className="font-normal text-secondary">(optional)</span>
              </label>
              <textarea
                id="profile-address"
                name="address"
                rows={2}
                maxLength={500}
                autoComplete="street-address"
                value={form.address}
                aria-invalid={fieldErrors.address ? true : undefined}
                onChange={(event) => edit("address", event.target.value)}
                className={`mt-1.5 w-full resize-y rounded-xl border bg-surface px-3.5 py-2.5 text-base text-ink focus:border-focus focus:outline-none focus:ring-2 focus:ring-[var(--ring-soft)] sm:text-[15px] ${
                  fieldErrors.address ? "border-danger" : "border-line"
                }`}
                placeholder="Flat, street and landmark"
              />
              {fieldErrors.address ? (
                <p role="alert" className="mt-1.5 text-sm font-medium text-danger">
                  {fieldErrors.address}
                </p>
              ) : (
                <p className="mt-1.5 text-[13px] text-secondary">
                  Estimates use your city centre, so they are approximate. Your address is never shown in chat.
                </p>
              )}
            </div>
          </div>
        </fieldset>

        {/* 2. Diet */}
        <fieldset className="rounded-[20px] border border-line bg-surface p-5 shadow-card sm:p-6">
          <legend className="sr-only">Diet</legend>
          <div className="flex items-baseline gap-2">
            <span aria-hidden="true" className="tnum flex h-6 w-6 items-center justify-center rounded-full bg-leaf-soft text-xs font-bold text-success">2</span>
            <h3 className="font-display text-lg font-semibold tracking-tight">
              Diet <span className="font-sans text-sm font-normal text-secondary">- separate from taste</span>
            </h3>
          </div>
          <p className="mt-1 pl-8 text-[13px] leading-relaxed text-secondary">
            Twiggy will not pick one for you. Dietary restrictions are checked for every dish. Taste preferences like spice are not saved here.
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Diet">
            {[
              { value: "" as const, label: "Not set", hint: "You can choose a diet later." },
              ...DIET_OPTIONS.map((option) => ({
                value: option.value as Diet,
                label: option.label,
                hint: option.hint,
              })),
            ].map((option) => {
              const selected = form.diet === option.value;
              return (
                <label
                  key={option.label}
                  className={`flex min-h-14 cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-3 transition-colors ${
                    selected ? "border-leaf bg-leaf-soft" : "border-line bg-surface hover:border-line-strong"
                  }`}
                >
                  <input
                    type="radio"
                    name="diet"
                    value={option.value}
                    checked={selected}
                    onChange={() => edit("diet", option.value)}
                    className="mt-1 h-4 w-4"
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-ink">
                      {option.label}
                      {selected ? <span className="sr-only"> (selected)</span> : null}
                    </span>
                    <span className="mt-0.5 block text-[13px] leading-snug text-secondary">
                      {option.hint}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          {fieldErrors.diet ? (
            <p role="alert" className="mt-2 text-sm font-medium text-danger">
              {fieldErrors.diet}
            </p>
          ) : null}
        </fieldset>

        {/* 3. Allergens */}
        <fieldset className="rounded-[20px] border border-line bg-surface p-5 shadow-card sm:p-6">
          <legend className="sr-only">Allergens</legend>
          <div className="flex items-baseline gap-2">
            <span aria-hidden="true" className="tnum flex h-6 w-6 items-center justify-center rounded-full bg-leaf-soft text-xs font-bold text-success">3</span>
            <h3 className="font-display text-lg font-semibold tracking-tight">Allergens to avoid</h3>
          </div>
          <p className="mt-1 pl-8 text-[13px] leading-relaxed text-secondary">
            Peanut and tree nut are separate allergens. Tick every one that applies. Twiggy checks declared allergens; it cannot promise a kitchen has no cross-contact.
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {KNOWN_ALLERGENS.map((value) => {
              const checked = form.allergens.includes(value);
              return (
                <label
                  key={value}
                  className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-3.5 py-2 text-sm transition-colors ${
                    checked
                      ? "border-leaf bg-leaf-soft font-semibold text-ink"
                      : "border-line bg-surface text-ink hover:border-line-strong"
                  }`}
                >
                  <input
                    type="checkbox"
                    name="allergens"
                    value={value}
                    checked={checked}
                    onChange={() => toggleAllergen(value)}
                    className="h-4 w-4"
                  />
                  {allergenLabel(value)}
                  {checked ? <CheckIcon className="ml-auto h-3.5 w-3.5 text-success" /> : null}
                </label>
              );
            })}
          </div>

          <div className="mt-4">
            <label htmlFor="profile-custom-allergen" className="block text-[13px] font-semibold text-secondary">
              Add another allergen
            </label>
            <div className="mt-1.5 flex max-w-md gap-2">
              <input
                id="profile-custom-allergen"
                name="customAllergen"
                type="text"
                maxLength={50}
                value={form.customAllergen}
                onChange={(event) => edit("customAllergen", event.target.value)}
                onKeyDown={handleCustomKeyDown}
                className="min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-surface px-3.5 py-2.5 text-base text-ink focus:border-focus focus:outline-none focus:ring-2 focus:ring-[var(--ring-soft)] sm:text-[15px]"
                placeholder="For example: mustard"
              />
              <Button variant="secondary" onClick={addCustomAllergens}>
                Add
              </Button>
            </div>
          </div>

          {customAllergens.length > 0 ? (
            <ul className="mt-3 flex flex-wrap gap-2" aria-label="Custom allergens">
              {customAllergens.map((value) => (
                <li
                  key={value}
                  className="inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas-deep py-1 pl-3 pr-1.5 text-sm"
                >
                  {allergenLabel(value)}
                  <button
                    type="button"
                    aria-label={`Remove ${allergenLabel(value)}`}
                    onClick={() => removeAllergen(value)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full text-secondary hover:bg-surface hover:text-ink"
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </fieldset>

        {/* 4. Budget */}
        <fieldset className="rounded-[20px] border border-line bg-surface p-5 shadow-card sm:p-6">
          <legend className="sr-only">Budget</legend>
          <div className="flex items-baseline gap-2">
            <span aria-hidden="true" className="tnum flex h-6 w-6 items-center justify-center rounded-full bg-leaf-soft text-xs font-bold text-success">4</span>
            <h3 className="font-display text-lg font-semibold tracking-tight">Default budget</h3>
          </div>
          <p className="mt-1 pl-8 text-[13px] leading-relaxed text-secondary">
            A default budget helps Twiggy prioritise affordable dishes. It is a guide, not a hard cap. An explicit limit you set in the cart or chat is enforced.
          </p>
          <div className="mt-3 max-w-xs">
            <label htmlFor="profile-budget" className="block text-sm font-semibold">
              Default budget in INR <span className="font-normal text-secondary">(optional)</span>
            </label>
            <div className="relative mt-1.5">
              <span aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-secondary">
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
                aria-invalid={fieldErrors.budget ? true : undefined}
                onChange={(event) => edit("budget", event.target.value)}
                className={`tnum min-h-11 w-full rounded-xl border bg-surface py-2.5 pl-8 pr-3.5 text-base text-ink focus:border-focus focus:outline-none focus:ring-2 focus:ring-[var(--ring-soft)] sm:text-[15px] ${
                  fieldErrors.budget ? "border-danger" : "border-line"
                }`}
                placeholder="No default budget"
              />
            </div>
            {fieldErrors.budget ? (
              <p role="alert" className="mt-1.5 text-sm font-medium text-danger">
                {fieldErrors.budget}
              </p>
            ) : (
              <p className="mt-1.5 text-[13px] text-secondary">
                Leave empty to clear it.
              </p>
            )}
          </div>
        </fieldset>

        {/* Summary before saving */}
        <section aria-label="Profile summary" className="rounded-[20px] border border-line bg-canvas-deep p-4 sm:p-5">
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-secondary">
            Summary before saving
          </p>
          <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <div className="flex justify-between gap-3 sm:block">
              <dt className="text-secondary">City</dt>
              <dd className="font-semibold text-ink">{summaryCity}</dd>
            </div>
            <div className="flex justify-between gap-3 sm:block">
              <dt className="text-secondary">Diet</dt>
              <dd className="font-semibold text-ink">{summaryDiet}</dd>
            </div>
            <div className="flex justify-between gap-3 sm:block">
              <dt className="text-secondary">Allergens</dt>
              <dd className="font-semibold text-ink">{summaryAllergens}</dd>
            </div>
            <div className="flex justify-between gap-3 sm:block">
              <dt className="text-secondary">Default budget</dt>
              <dd className="tnum font-semibold text-ink">{summaryBudget}</dd>
            </div>
          </dl>
          <p className="mt-3 text-[13px] leading-relaxed text-secondary">
            Changing your city, diet, allergens or budget can change which dishes are safe for you. Review your cart after saving.
          </p>
        </section>

        {formError ? (
          <StatusNotice tone="error">{formError}</StatusNotice>
        ) : null}

        {apiError ? (
          <StatusNotice tone="error">
            <p className="font-semibold">{apiError.message}</p>
            {apiError.details.length > 0 ? (
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {apiError.details.map((detail, index) => (
                  <li key={`${detail.path}-${index}`}>{detail.message}</li>
                ))}
              </ul>
            ) : null}
          </StatusNotice>
        ) : null}

        {savedMessage ? (
          <StatusNotice tone="success">{savedMessage}</StatusNotice>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={saving} className="min-w-36">
            {saving ? "Saving…" : onboarding ? "Finish setup" : "Save profile"}
          </Button>
          {onboarding ? (
            <p className="text-[13px] text-secondary">
              You can change any of these later in Profile.
            </p>
          ) : null}
        </div>
      </form>
    </section>
  );
}
