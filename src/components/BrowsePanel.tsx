"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { CartView } from "@/lib/cart/schema";
import type {
  DishOutput,
  MenuResponse,
  SearchResponse,
  SearchResult,
} from "@/lib/catalogue/api-schema";
import type { Profile } from "@/lib/profile/schema";
import { ALLERGEN_LABELS } from "@/lib/catalogue/schema";
import {
  getMenu,
  searchRestaurants,
  type ApiError,
  type SearchQueryInput,
} from "@/lib/web/api";
import {
  allergenLabel,
  formatDistance,
  formatEta,
  formatInr,
  jainLabel,
  priceBandLabel,
  spiceLabel,
  vegLabel,
} from "@/lib/web/format";
import {
  ArrowRightIcon,
  ChevronLeftIcon,
  ClockIcon,
  LeafBadge,
  MapPinIcon,
  SearchIcon,
  SlidersIcon,
  SparkleIcon,
  StarIcon,
} from "@/components/Icons";
import { DishArt } from "@/components/DishArt";
import { Button, Sheet, Skeleton, StatusNotice } from "@/components/ui";

type BrowsePanelProps = {
  profile: Profile;
  cart: CartView | null;
  cartBusy: boolean;
  onAddDish: (dishId: string, restaurantId: string, restaurantName: string) => Promise<void> | void;
  onEditProfile: () => void;
  onSessionExpired: () => void;
  onAskGenie?: (draft: string) => void;
};

type FilterFields = {
  q: string;
  cuisine: string;
  minRating: string;
  maxPrice: string;
  maxEta: string;
  minSpice: string;
  avoidAllergens: string[];
  vegOnly: boolean;
};

const EMPTY_FILTERS: FilterFields = {
  q: "",
  cuisine: "",
  minRating: "",
  maxPrice: "",
  maxEta: "",
  minSpice: "",
  avoidAllergens: [],
  vegOnly: false,
};

function queryFromFields(fields: FilterFields): SearchQueryInput | string {
  const query: SearchQueryInput = {};
  if (fields.q.trim() !== "") query.q = fields.q.trim();
  if (fields.cuisine.trim() !== "") query.cuisine = fields.cuisine.trim();
  if (fields.minRating !== "") query.minRating = Number(fields.minRating);
  if (fields.maxEta !== "") query.maxEtaMinutes = Number(fields.maxEta);
  if (fields.vegOnly) query.vegetarianOnly = true;
  if (fields.minSpice !== "") query.minSpiceLevel = Number(fields.minSpice);
  if (fields.avoidAllergens.length > 0) query.excludeAllergens = fields.avoidAllergens;
  if (fields.maxPrice.trim() !== "") {
    const price = Number(fields.maxPrice.trim());
    if (!Number.isInteger(price) || price < 1 || price > 100_000) {
      return "Max dish price must be a whole number from ₹1 to ₹1,00,000.";
    }
    query.maxPriceInr = price;
  }
  return query;
}

function ErrorNotice({ error, onRetry }: { error: ApiError; onRetry?: () => void }) {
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
      {onRetry ? (
        <Button variant="secondary" size="sm" onClick={onRetry} className="mt-2">
          Try again
        </Button>
      ) : null}
    </StatusNotice>
  );
}

function RatingText({ rating }: { rating: number }) {
  return (
    <span className="tnum inline-flex items-center gap-1 text-sm font-semibold text-ink">
      <StarIcon className="h-3.5 w-3.5 text-action" />
      <span aria-hidden="true">{rating.toFixed(1)}</span>
      <span className="sr-only">Rated {rating.toFixed(1)} out of 5</span>
    </span>
  );
}

function RestaurantSkeleton() {
  return (
    <div className="rounded-[20px] border border-line bg-surface p-5 shadow-card">
      <div className="flex items-start gap-4">
        <Skeleton className="h-20 w-20 rounded-2xl" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-5 w-1/2" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/3" />
        </div>
      </div>
    </div>
  );
}

export function BrowsePanel({
  profile,
  cart,
  cartBusy,
  onAddDish,
  onEditProfile,
  onSessionExpired,
  onAskGenie,
}: BrowsePanelProps) {
  const [filters, setFilters] = useState<FilterFields>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<SearchQueryInput>({});
  const [filterError, setFilterError] = useState<string | null>(null);
  const [results, setResults] = useState<SearchResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<ApiError | null>(null);
  const requestRef = useRef(0);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [advancedDraft, setAdvancedDraft] = useState<FilterFields>(EMPTY_FILTERS);

  const [menuFor, setMenuFor] = useState<SearchResult | null>(null);
  const [menu, setMenu] = useState<MenuResponse | null>(null);
  const [menuLoading, setMenuLoading] = useState(false);
  const [menuLoadingMore, setMenuLoadingMore] = useState(false);
  const [menuError, setMenuError] = useState<ApiError | null>(null);
  const menuRequestRef = useRef(0);

  const runSearch = useCallback(
    async (query: SearchQueryInput) => {
      const requestId = ++requestRef.current;
      setLoading(true);
      setLoadingMore(false);
      setError(null);
      setLoadMoreError(null);
      const result = await searchRestaurants({ ...query, page: 1 });
      if (requestId !== requestRef.current) return;
      setLoading(false);
      if (!result.ok) {
        if (result.status === 401) {
          onSessionExpired();
          return;
        }
        setError(result);
        return;
      }
      setApplied(query);
      setResults(result.data);
    },
    [onSessionExpired],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runSearch({});
    }, 0);
    return () => window.clearTimeout(timer);
  }, [runSearch]);

  function setFilter<K extends keyof FilterFields>(key: K, value: FilterFields[K]) {
    setFilters((current) => ({ ...current, [key]: value }));
    setFilterError(null);
  }

  function submitFields(fields: FilterFields) {
    const query = queryFromFields(fields);
    if (typeof query === "string") {
      setFilterError(query);
      return;
    }
    setFilterError(null);
    setFilters(fields);
    void runSearch(query);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitFields(filters);
  }

  function toggleQuick(key: "vegOnly" | "under300" | "under30") {
    const next: FilterFields = { ...filters };
    if (key === "vegOnly") next.vegOnly = !next.vegOnly;
    if (key === "under300") next.maxPrice = next.maxPrice === "300" ? "" : "300";
    if (key === "under30") next.maxEta = next.maxEta === "30" ? "" : "30";
    submitFields(next);
  }

  function clearFilters() {
    setFilters(EMPTY_FILTERS);
    setAdvancedDraft(EMPTY_FILTERS);
    setFilterError(null);
    void runSearch({});
  }

  function openAdvanced() {
    setAdvancedDraft(filters);
    setAdvancedOpen(true);
  }

  function applyAdvanced(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = queryFromFields({ ...filters, ...advancedDraft, q: filters.q });
    if (typeof query === "string") {
      setFilterError(query);
      return;
    }
    setAdvancedOpen(false);
    submitFields({ ...filters, ...advancedDraft, q: filters.q });
  }

  function askGenie() {
    const parts: string[] = [];
    if (filters.vegOnly) parts.push("vegetarian");
    else if (profile.diet) parts.push(profile.diet === "veg" ? "vegetarian" : profile.diet === "nonveg" ? "non-vegetarian" : profile.diet);
    parts.push(filters.q.trim() || "dishes");
    if (filters.maxPrice.trim() !== "") parts.push(`under ₹${filters.maxPrice.trim()}`);
    if (filters.maxEta !== "") parts.push(`within ${filters.maxEta} minutes`);
    if (filters.minSpice !== "") parts.push(`at least spice level ${filters.minSpice}`);
    if (filters.avoidAllergens.length > 0) {
      parts.push(`without ${filters.avoidAllergens.map((item) => allergenLabel(item).toLowerCase()).join(", ")}`);
    }
    if (profile.city) parts.push(`in ${profile.city}`);
    onAskGenie?.(`Suggest ${parts.join(" ")}`.replace(/\s+/g, " ").trim());
  }

  async function loadMore() {
    if (!results || !results.page.hasNextPage || loadingMore) return;
    const requestId = ++requestRef.current;
    setLoadingMore(true);
    setLoadMoreError(null);
    const result = await searchRestaurants({ ...applied, page: results.page.page + 1 });
    if (requestId !== requestRef.current) return;
    setLoadingMore(false);
    if (!result.ok) {
      if (result.status === 401) {
        onSessionExpired();
        return;
      }
      setLoadMoreError(result);
      return;
    }
    setResults((previous) =>
      previous
        ? {
            ...result.data,
            results: [...previous.results, ...result.data.results],
          }
        : result.data,
    );
  }

  const openMenu = useCallback(
    async (restaurant: SearchResult) => {
      const requestId = ++menuRequestRef.current;
      setMenuFor(restaurant);
      setMenu(null);
      setMenuError(null);
      setMenuLoading(true);
      setMenuLoadingMore(false);
      const result = await getMenu(restaurant.id, { page: 1 });
      if (requestId !== menuRequestRef.current) return;
      setMenuLoading(false);
      if (!result.ok) {
        if (result.status === 401) {
          onSessionExpired();
          return;
        }
        setMenuError(result);
        return;
      }
      setMenu(result.data);
    },
    [onSessionExpired],
  );

  function closeMenu() {
    menuRequestRef.current += 1;
    setMenuFor(null);
    setMenu(null);
    setMenuError(null);
    setMenuLoading(false);
    setMenuLoadingMore(false);
  }

  async function loadMoreDishes() {
    if (!menuFor || !menu || !menu.page.hasNextPage || menuLoadingMore) return;
    const requestId = ++menuRequestRef.current;
    setMenuLoadingMore(true);
    setMenuError(null);
    const result = await getMenu(menuFor.id, {
      page: menu.page.page + 1,
    });
    if (requestId !== menuRequestRef.current) return;
    setMenuLoadingMore(false);
    if (!result.ok) {
      if (result.status === 401) {
        onSessionExpired();
        return;
      }
      setMenuError(result);
      return;
    }
    setMenu((previous) =>
      previous
        ? {
            ...result.data,
            dishes: [...previous.dishes, ...result.data.dishes],
          }
        : result.data,
    );
  }

  if (menuFor) {
    const inCart = (dishId: string) =>
      cart?.items.find((item) => item.dishId === dishId)?.quantity ?? 0;
    const heroName = menu?.dishes[0]?.name ?? menuFor.cuisine;
    return (
      <section aria-labelledby="menu-heading" className="animate-rise space-y-4">
        <button
          type="button"
          onClick={closeMenu}
          className="pressable inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2.5 text-sm font-semibold text-success hover:bg-leaf-soft"
        >
          <ChevronLeftIcon />
          Back to restaurants
        </button>

        {menuLoading ? (
          <div className="space-y-3">
            <div role="status" className="rounded-[20px] border border-line bg-surface p-5 text-sm text-secondary">
              Loading the menu for {menuFor.name}…
            </div>
            <div className="rounded-[20px] border border-line bg-surface p-5">
              <div className="flex gap-4">
                <Skeleton className="h-16 w-16 rounded-2xl" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-5 w-1/2" />
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-4 w-1/3" />
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {menuError ? (
          <ErrorNotice error={menuError} onRetry={() => void openMenu(menuFor)} />
        ) : null}

        {menu ? (
          <>
            <header className="overflow-hidden rounded-[20px] border border-line bg-surface shadow-card">
              <div className="flex flex-col gap-4 bg-canvas-deep/60 p-5 sm:flex-row sm:items-center sm:p-6">
                <DishArt name={heroName} className="h-20 w-20 sm:h-24 sm:w-24" rounded="rounded-2xl" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 id="menu-heading" className="font-display text-[26px] font-semibold leading-tight tracking-tight sm:text-[30px]">
                        {menu.restaurant.name}
                      </h2>
                      <p className="mt-1 text-sm text-secondary">
                        {menu.restaurant.cuisine} · {menu.restaurant.city} · {priceBandLabel(menu.restaurant.priceBand)}
                      </p>
                    </div>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
                        menu.orderable
                          ? "bg-success-soft text-success"
                          : "bg-warning-soft text-warning"
                      }`}
                    >
                      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${menu.orderable ? "bg-success" : "bg-warning"}`} />
                      {menu.orderable ? "Open now" : menu.status === "closed" ? "Closed" : "Unavailable"}
                    </span>
                  </div>
                  <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm text-secondary">
                    <div>
                      <dt className="sr-only">Rating</dt>
                      <dd>
                        <RatingText rating={menu.restaurant.rating} />
                      </dd>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <ClockIcon className="h-4 w-4" />
                      <dt>Opens</dt>
                      <dd className="font-medium text-ink">{menu.restaurant.openHours}</dd>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <ClockIcon className="h-4 w-4" />
                      <dt>Arrival</dt>
                      <dd className="tnum font-medium text-ink">{formatEta(menuFor.etaMinutes)}</dd>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <MapPinIcon className="h-4 w-4" />
                      <dt>Distance</dt>
                      <dd className="tnum font-medium text-ink">{formatDistance(menuFor.distanceKm)}</dd>
                    </div>
                  </dl>
                </div>
              </div>
              <div className="space-y-2 border-t border-line px-5 py-3.5 sm:px-6">
                {!menu.orderable ? (
                  <p className="rounded-xl border border-warning-border bg-warning-soft px-3.5 py-2.5 text-sm text-warning">
                    {menu.message} You can still read the menu. Adding items is currently disabled.
                  </p>
                ) : null}
                {menu.budget.effectiveMaxPriceInr != null ? (
                  <p className="text-[13px] text-secondary">
                    Showing dishes up to <span className="tnum font-semibold text-ink">{formatInr(menu.budget.effectiveMaxPriceInr)}</span> based on your budget.
                  </p>
                ) : null}
                <p className="text-[13px] leading-relaxed text-secondary">
                  Twiggy checks each dish against your diet and declared allergies when you add it. Allergen labels show declared allergens only; kitchens may handle other ingredients.
                </p>
              </div>
            </header>

            {menu.dishes.length === 0 ? (
              <div className="flex flex-col items-center rounded-[20px] border border-dashed border-line-strong bg-surface px-6 py-10 text-center">
                <DishArt name="" className="h-20 w-20" />
                <p className="mt-3 font-semibold text-ink">No dishes match these filters at this restaurant.</p>
                <p className="mt-1 max-w-sm text-sm leading-relaxed text-secondary">
                  Try a different price limit or ask Twiggy Genie for something close.
                </p>
              </div>
            ) : (
              <ul className="grid gap-3">
                {menu.dishes.map((dish) => (
                  <MenuDishRow
                    key={dish.id}
                    dish={dish}
                    orderable={menu.orderable}
                    cartBusy={cartBusy}
                    inCart={inCart(dish.id)}
                    onAdd={() =>
                      void onAddDish(dish.id, dish.restaurantId, menu.restaurant.name)
                    }
                  />
                ))}
              </ul>
            )}

            {menu.page.hasNextPage ? (
              <div className="text-center">
                <Button variant="secondary" onClick={() => void loadMoreDishes()} disabled={menuLoadingMore}>
                  {menuLoadingMore ? "Loading more dishes…" : "Show more dishes"}
                </Button>
              </div>
            ) : null}
          </>
        ) : null}
      </section>
    );
  }

  const cityLabel = results?.city ?? profile.city ?? "your city";
  const activeAdvancedCount = [
    filters.cuisine.trim() !== "",
    filters.minRating !== "",
    filters.maxEta !== "" && filters.maxEta !== "30",
    filters.maxPrice !== "" && filters.maxPrice !== "300",
    filters.minSpice !== "",
    filters.avoidAllergens.length > 0,
  ].filter(Boolean).length;
  const advancedCuisines = results
    ? [...new Set(results.results.map((restaurant) => restaurant.cuisine))].sort()
    : [];
  const hasActiveFilters =
    filters.vegOnly ||
    filters.maxPrice !== "" ||
    filters.maxEta !== "" ||
    filters.cuisine.trim() !== "" ||
    filters.minRating !== "" ||
    filters.minSpice !== "" ||
    filters.avoidAllergens.length > 0 ||
    filters.q.trim() !== "";

  const quickChips: { key: "vegOnly" | "under300" | "under30"; label: string; active: boolean }[] = [
    { key: "vegOnly", label: "Veg", active: filters.vegOnly },
    { key: "under300", label: "Under ₹300", active: filters.maxPrice === "300" },
    { key: "under30", label: "Under 30 min", active: filters.maxEta === "30" },
  ];

  return (
    <section aria-labelledby="browse-heading" className="animate-rise space-y-5">
      <div className="rounded-[24px] border border-line bg-surface p-4 shadow-card sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-secondary">
              <MapPinIcon className="h-4 w-4 text-success" />
              Delivering in <span className="text-ink">{profile.city ?? "your city"}</span>
              <button
                type="button"
                onClick={onEditProfile}
                className="ml-1 inline-flex min-h-6 items-center rounded-md px-1 font-semibold text-success underline underline-offset-2 hover:text-ink"
              >
                Change
              </button>
            </p>
            <h2 id="browse-heading" className="mt-1 font-display text-[28px] font-semibold leading-tight tracking-tight sm:text-[32px]">
              Find something good
            </h2>
          </div>
          <Button variant="soft" size="sm" onClick={askGenie} className="gap-1.5">
            <SparkleIcon className="h-4 w-4 text-success" />
            Ask Genie
          </Button>
        </div>

        <form className="mt-4" onSubmit={handleSubmit} role="search">
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative min-w-0 flex-1">
              <label htmlFor="browse-q" className="sr-only">
                Search for a dish or restaurant
              </label>
              <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-secondary" />
              <input
                id="browse-q"
                name="q"
                type="search"
                maxLength={100}
                value={filters.q}
                onChange={(event) => setFilter("q", event.target.value)}
                className="min-h-12 w-full rounded-xl border border-line bg-canvas px-10 py-2.5 text-base text-ink transition-colors placeholder:text-secondary/70 focus:border-focus focus:bg-surface focus:outline-none focus:ring-2 focus:ring-[var(--ring-soft)] sm:text-[15px]"
                placeholder="Search a dish or restaurant"
              />
            </div>
            <div className="flex gap-2">
              <Button type="submit" disabled={loading} className="min-h-12 flex-1 sm:flex-none sm:px-6">
                <SearchIcon className="h-4 w-4" />
                {loading ? "Finding…" : "Find food"}
              </Button>
              <Button
                variant="secondary"
                onClick={openAdvanced}
                className="min-h-12"
                aria-label={`Filters${activeAdvancedCount > 0 ? `, ${activeAdvancedCount} active` : ""}`}
              >
                <SlidersIcon className="h-4 w-4" />
                <span className="hidden sm:inline">Filters</span>
                {activeAdvancedCount > 0 ? (
                  <span className="tnum inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-action px-1.5 text-[11px] font-bold text-on-action">
                    {activeAdvancedCount}
                  </span>
                ) : null}
              </Button>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {quickChips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                aria-pressed={chip.active}
                disabled={loading}
                onClick={() => toggleQuick(chip.key)}
                className={`pressable inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium ${
                  chip.active
                    ? "border-leaf bg-leaf-soft font-semibold text-ink"
                    : "border-line bg-surface text-ink hover:border-line-strong"
                } disabled:opacity-55`}
              >
                {chip.key === "vegOnly" ? <LeafBadge vegType="veg" /> : null}
                {chip.label}
                {chip.active ? <span className="sr-only"> (selected)</span> : null}
              </button>
            ))}
            {hasActiveFilters ? (
              <button
                type="button"
                onClick={clearFilters}
                disabled={loading}
                className="pressable inline-flex min-h-10 items-center rounded-full px-3 text-sm font-semibold text-secondary underline underline-offset-2 hover:text-ink disabled:opacity-55"
              >
                Clear filters
              </button>
            ) : null}
          </div>
          {filterError ? (
            <p role="alert" className="mt-2 text-sm font-semibold text-danger">
              {filterError}
            </p>
          ) : null}
        </form>
      </div>

      {loading ? (
        <div role="status" className="space-y-3">
          <span className="sr-only">Finding restaurants in {profile.city ?? "your city"}…</span>
          <RestaurantSkeleton />
          <RestaurantSkeleton />
          <RestaurantSkeleton />
        </div>
      ) : null}

      {!loading && error && (error.code === "city_reference_unavailable" || error.code === "profile_incomplete") ? (
        <StatusNotice tone="warning" className="p-5">
          <p className="font-semibold">
            {error.code === "city_reference_unavailable"
              ? `We do not have restaurants in ${profile.city ?? "your city"} yet.`
              : "Your profile needs a few details first."}
          </p>
          <p className="mt-1 text-sm leading-relaxed">
            {error.code === "city_reference_unavailable"
              ? "Supported cities are Bengaluru, Mumbai, Delhi, Hyderabad, Pune and Chennai. Update your city in Profile to browse."
              : error.message}
          </p>
          <Button variant="secondary" size="sm" onClick={onEditProfile} className="mt-3">
            Open profile
          </Button>
        </StatusNotice>
      ) : null}

      {!loading && error && error.code !== "city_reference_unavailable" && error.code !== "profile_incomplete" ? (
        <ErrorNotice error={error} onRetry={() => void runSearch(applied)} />
      ) : null}

      {!loading && !error && results ? (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
            <h3 className="font-display text-xl font-semibold tracking-tight">
              {results.page.total} {results.page.total === 1 ? "restaurant" : "restaurants"} in {cityLabel}
            </h3>
            {results.budget.effectiveMaxPriceInr != null ? (
              <p className="tnum text-[13px] text-secondary">
                Price limit: {formatInr(results.budget.effectiveMaxPriceInr)} from your budget
              </p>
            ) : null}
          </div>

          {results.results.length === 0 ? (
            <div className="flex flex-col items-center rounded-[20px] border border-dashed border-line-strong bg-surface px-6 py-10 text-center">
              <DishArt name="" className="h-24 w-24" />
              <p className="mt-4 font-display text-xl font-semibold tracking-tight">
                No restaurants match these filters.
              </p>
              <p className="mt-1 max-w-md text-sm leading-relaxed text-secondary">
                Try a higher price limit, a lower rating, or a different cuisine. You can also ask Twiggy Genie in the chat for ideas.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <Button variant="secondary" onClick={clearFilters}>
                  Reset filters
                </Button>
                <Button onClick={askGenie} className="gap-1.5">
                  <SparkleIcon className="h-4 w-4" />
                  Ask Genie
                </Button>
              </div>
            </div>
          ) : (
            <ul className="grid gap-4 md:grid-cols-2">
              {results.results.map((restaurant) => (
                <li key={restaurant.id} className="min-w-0">
                  <article className="lift flex h-full flex-col rounded-[20px] border border-line bg-surface p-4 shadow-card transition-[transform,box-shadow] duration-200 sm:p-5">
                    <div className="flex items-start gap-3.5">
                      <DishArt
                        name={restaurant.sampleDishes[0]?.name ?? restaurant.cuisine}
                        className="h-[76px] w-[76px]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <h4 className="font-display text-[19px] font-semibold leading-snug tracking-tight">
                            {restaurant.name}
                          </h4>
                          <RatingText rating={restaurant.rating} />
                        </div>
                        <p className="mt-0.5 text-[13px] text-secondary">
                          {restaurant.cuisine} · {priceBandLabel(restaurant.priceBand)}
                        </p>
                        <dl className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-secondary">
                          <div className="flex items-center gap-1.5">
                            <ClockIcon className="h-3.5 w-3.5" />
                            <dt className="sr-only">Arrival</dt>
                            <dd className="tnum font-medium text-ink">{formatEta(restaurant.etaMinutes)}</dd>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <MapPinIcon className="h-3.5 w-3.5" />
                            <dt className="sr-only">Distance</dt>
                            <dd className="tnum font-medium text-ink">{formatDistance(restaurant.distanceKm)}</dd>
                          </div>
                          <div className="flex gap-1">
                            <dt className="sr-only">Hours</dt>
                            <dd>{restaurant.openHours}</dd>
                          </div>
                        </dl>
                      </div>
                    </div>

                    <p className="tnum mt-3 text-[13px] text-secondary">
                      <span className="font-semibold text-ink">{restaurant.matchingDishCount} matching</span>{" "}
                      · {formatInr(restaurant.minPriceInr)}–{formatInr(restaurant.maxPriceInr)}
                    </p>

                    {restaurant.sampleDishes.length > 0 ? (
                      <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Sample dishes">
                        {restaurant.sampleDishes.map((dish) => (
                          <li
                            key={dish.id}
                            className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-line bg-canvas px-2.5 py-1 text-xs text-ink"
                          >
                            <LeafBadge vegType={dish.vegType} />
                            <span className="truncate">{dish.name}</span>
                            <span className="tnum font-semibold">{formatInr(dish.priceInr)}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}

                    <div className="mt-4 flex items-center justify-between gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() => void openMenu(restaurant)}
                        className="pressable inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-ink px-4 py-2.5 text-sm font-semibold text-canvas hover:opacity-90"
                      >
                        View menu
                        <ArrowRightIcon className="h-4 w-4" />
                      </button>
                    </div>
                  </article>
                </li>
              ))}
            </ul>
          )}

          {loadMoreError ? (
            <ErrorNotice error={loadMoreError} onRetry={() => void loadMore()} />
          ) : null}

          {results.page.hasNextPage ? (
            <div className="text-center">
              <Button variant="secondary" onClick={() => void loadMore()} disabled={loadingMore}>
                {loadingMore ? "Loading more…" : "Show more restaurants"}
              </Button>
            </div>
          ) : null}
        </>
      ) : null}

      <Sheet
        open={advancedOpen}
        onClose={() => setAdvancedOpen(false)}
        title="Filters"
        side="right"
      >
        <form onSubmit={applyAdvanced} className="space-y-4">
          <div>
            <label htmlFor="browse-cuisine" className="block text-sm font-semibold">
              Cuisine
            </label>
            <input
              id="browse-cuisine"
              name="cuisine"
              type="text"
              list="browse-cuisines"
              maxLength={100}
              value={advancedDraft.cuisine}
              onChange={(event) =>
                setAdvancedDraft((current) => ({ ...current, cuisine: event.target.value }))
              }
              className="mt-1.5 min-h-11 w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-base text-ink focus:border-focus focus:outline-none focus:ring-2 focus:ring-[var(--ring-soft)] sm:text-[15px]"
              placeholder="e.g. South Indian"
            />
            <datalist id="browse-cuisines">
              {advancedCuisines.map((cuisine) => (
                <option key={cuisine} value={cuisine} />
              ))}
            </datalist>
          </div>
          <div>
            <label htmlFor="browse-price" className="block text-sm font-semibold">
              Max dish price (₹)
            </label>
            <input
              id="browse-price"
              name="maxPriceInr"
              type="number"
              inputMode="numeric"
              min={1}
              max={100000}
              step={1}
              value={advancedDraft.maxPrice}
              onChange={(event) =>
                setAdvancedDraft((current) => ({ ...current, maxPrice: event.target.value }))
              }
              className="tnum mt-1.5 min-h-11 w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-base text-ink focus:border-focus focus:outline-none focus:ring-2 focus:ring-[var(--ring-soft)] sm:text-[15px]"
              placeholder="Any"
            />
          </div>
          <div>
            <label htmlFor="browse-rating" className="block text-sm font-semibold">
              Minimum rating
            </label>
            <select
              id="browse-rating"
              name="minRating"
              value={advancedDraft.minRating}
              onChange={(event) =>
                setAdvancedDraft((current) => ({ ...current, minRating: event.target.value }))
              }
              className="mt-1.5 min-h-11 w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-base text-ink focus:border-focus focus:outline-none focus:ring-2 focus:ring-[var(--ring-soft)] sm:text-[15px]"
            >
              <option value="">Any rating</option>
              <option value="3">3.0 and up</option>
              <option value="4">4.0 and up</option>
              <option value="4.5">4.5 and up</option>
            </select>
          </div>
          <div>
            <label htmlFor="browse-eta" className="block text-sm font-semibold">
              Arrives within
            </label>
            <select
              id="browse-eta"
              name="maxEtaMinutes"
              value={advancedDraft.maxEta}
              onChange={(event) =>
                setAdvancedDraft((current) => ({ ...current, maxEta: event.target.value }))
              }
              className="mt-1.5 min-h-11 w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-base text-ink focus:border-focus focus:outline-none focus:ring-2 focus:ring-[var(--ring-soft)] sm:text-[15px]"
            >
              <option value="">Any time</option>
              <option value="20">20 minutes</option>
              <option value="30">30 minutes</option>
              <option value="45">45 minutes</option>
              <option value="60">60 minutes</option>
            </select>
          </div>
          <div>
            <label htmlFor="browse-spice" className="block text-sm font-semibold">
              Minimum spice level
            </label>
            <select
              id="browse-spice"
              name="minSpiceLevel"
              value={advancedDraft.minSpice}
              onChange={(event) =>
                setAdvancedDraft((current) => ({ ...current, minSpice: event.target.value }))
              }
              className="mt-1.5 min-h-11 w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-base text-ink focus:border-focus focus:outline-none focus:ring-2 focus:ring-[var(--ring-soft)] sm:text-[15px]"
            >
              <option value="">Any spice level</option>
              <option value="1">Mild or spicier (1+)</option>
              <option value="2">Medium or spicier (2+)</option>
              <option value="3">Spicy or spicier (3+)</option>
              <option value="4">Very spicy (4+)</option>
            </select>
          </div>
          <fieldset>
            <legend className="text-sm font-semibold">Also avoid</legend>
            <p className="mt-0.5 text-xs leading-relaxed text-secondary">
              Adds to your saved allergies for this search only. It never removes a saved rule.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {ALLERGEN_LABELS.map((item) => {
                const active = advancedDraft.avoidAllergens.includes(item);
                return (
                  <button
                    key={item}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      setAdvancedDraft((current) => ({
                        ...current,
                        avoidAllergens: active
                          ? current.avoidAllergens.filter((value) => value !== item)
                          : [...current.avoidAllergens, item],
                      }))
                    }
                    className={`pressable inline-flex min-h-10 items-center rounded-full border px-3 text-sm font-medium ${
                      active
                        ? "border-leaf bg-leaf-soft font-semibold text-ink"
                        : "border-line bg-surface text-ink hover:border-line-strong"
                    }`}
                  >
                    {allergenLabel(item)}
                    {active ? <span className="sr-only"> (selected)</span> : null}
                  </button>
                );
              })}
            </div>
          </fieldset>
          <p className="text-[13px] leading-relaxed text-secondary">
            Filters never override your saved diet and allergy rules. Twiggy still checks every dish against your profile.
          </p>
          <div className="flex gap-2 pt-1">
            <Button type="submit" className="flex-1">
              Apply filters
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setAdvancedDraft(EMPTY_FILTERS);
                setAdvancedOpen(false);
                setFilters(EMPTY_FILTERS);
                setFilterError(null);
                void runSearch({});
              }}
            >
              Reset
            </Button>
          </div>
        </form>
      </Sheet>
    </section>
  );
}

function MenuDishRow({
  dish,
  orderable,
  cartBusy,
  inCart,
  onAdd,
}: {
  dish: DishOutput;
  orderable: boolean;
  cartBusy: boolean;
  inCart: number;
  onAdd: () => void;
}) {
  const allergens =
    dish.allergens.length > 0
      ? dish.allergens.map(allergenLabel).join(", ")
      : "No declared allergens";

  return (
    <li className="rounded-[20px] border border-line bg-surface p-4 shadow-card sm:p-5">
      <div className="flex gap-4">
        <DishArt name={dish.name} className="h-[68px] w-[68px] sm:h-20 sm:w-20" />
        <div className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex items-start gap-2">
              <LeafBadge vegType={dish.vegType} className="mt-1" />
              <div className="min-w-0">
                <h3 className="text-base font-bold leading-snug tracking-tight">{dish.name}</h3>
                <p className="mt-0.5 text-[13px] text-secondary">
                  {vegLabel(dish.vegType)} · {jainLabel(dish.jainFriendly)} · {spiceLabel(dish.spiceLevel)}
                </p>
              </div>
            </div>
            <dl className="mt-2 space-y-1 text-[13px] text-secondary">
              <div className="flex gap-1.5">
                <dt>Allergens:</dt>
                <dd className={dish.allergens.length > 0 ? "font-medium text-ink" : "text-ink"}>
                  {allergens}
                </dd>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                <span className="flex gap-1.5">
                  <dt>Prep:</dt>
                  <dd className="tnum text-ink">{dish.prepMinutes} min</dd>
                </span>
                <span className="flex gap-1.5">
                  <dt>Arrival:</dt>
                  <dd className="tnum text-ink">{formatEta(dish.etaMinutes)}</dd>
                </span>
                <span className="tnum flex items-center gap-1">
                  <StarIcon className="h-3 w-3 text-action" />
                  {dish.rating.toFixed(1)}
                </span>
              </div>
            </dl>
            {inCart > 0 ? (
              <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-success-soft px-2.5 py-1 text-xs font-semibold text-success">
                In your cart: <span className="tnum">{inCart}</span>
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center justify-between gap-3 sm:flex-col sm:items-end sm:justify-start">
            <p className="tnum font-display text-lg font-semibold text-ink">{formatInr(dish.priceInr)}</p>
            <button
              type="button"
              onClick={onAdd}
              disabled={!orderable || cartBusy}
              className="pressable inline-flex min-h-11 min-w-28 items-center justify-center rounded-xl border border-action bg-surface px-4 py-2.5 text-sm font-semibold text-action hover:bg-action hover:text-on-action disabled:cursor-not-allowed disabled:opacity-50"
            >
              {!orderable ? "Unavailable" : cartBusy ? "Adding…" : inCart > 0 ? "Add another" : "Add to cart"}
            </button>
          </div>
        </div>
      </div>
    </li>
  );
}
