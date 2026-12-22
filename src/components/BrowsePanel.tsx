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
  ChevronLeftIcon,
  LeafBadge,
  SearchIcon,
} from "@/components/Icons";

type BrowsePanelProps = {
  profile: Profile;
  cart: CartView | null;
  cartBusy: boolean;
  onAddDish: (dishId: string, restaurantId: string, restaurantName: string) => Promise<void> | void;
  onEditProfile: () => void;
  onSessionExpired: () => void;
};

type FilterFields = {
  q: string;
  cuisine: string;
  minRating: string;
  maxPrice: string;
  maxEta: string;
};

const EMPTY_FILTERS: FilterFields = {
  q: "",
  cuisine: "",
  minRating: "",
  maxPrice: "",
  maxEta: "",
};

function ErrorNotice({ error, onRetry }: { error: ApiError; onRetry?: () => void }) {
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
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="mt-2 min-h-9 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-sm font-semibold text-red-900 hover:bg-red-100"
        >
          Try again
        </button>
      ) : null}
    </div>
  );
}

function RatingText({ rating }: { rating: number }) {
  return (
    <span className="inline-flex items-center gap-1 text-sm font-semibold text-ink">
      <span aria-hidden="true" className="text-carrot">
        ★
      </span>
      <span aria-hidden="true">{rating.toFixed(1)}</span>
      <span className="sr-only">Rated {rating.toFixed(1)} out of 5</span>
    </span>
  );
}

export function BrowsePanel({
  profile,
  cart,
  cartBusy,
  onAddDish,
  onEditProfile,
  onSessionExpired,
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

  function setFilter<K extends keyof FilterFields>(key: K, value: string) {
    setFilters((current) => ({ ...current, [key]: value }));
    setFilterError(null);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query: SearchQueryInput = {};
    if (filters.q.trim() !== "") query.q = filters.q.trim();
    if (filters.cuisine.trim() !== "") query.cuisine = filters.cuisine.trim();
    if (filters.minRating !== "") query.minRating = Number(filters.minRating);
    if (filters.maxEta !== "") query.maxEtaMinutes = Number(filters.maxEta);
    if (filters.maxPrice.trim() !== "") {
      const price = Number(filters.maxPrice.trim());
      if (!Number.isInteger(price) || price < 1 || price > 100_000) {
        setFilterError("Max dish price must be a whole number from ₹1 to ₹1,00,000.");
        return;
      }
      query.maxPriceInr = price;
    }
    void runSearch(query);
  }

  function clearFilters() {
    setFilters(EMPTY_FILTERS);
    setFilterError(null);
    void runSearch({});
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
    return (
      <section aria-labelledby="menu-heading" className="space-y-4">
        <button
          type="button"
          onClick={closeMenu}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl px-2 py-2 text-sm font-semibold text-leaf hover:bg-leaf/10"
        >
          <ChevronLeftIcon />
          Back to restaurants
        </button>

        {menuLoading ? (
          <div role="status" className="rounded-2xl border border-line bg-paper p-6 text-sm text-muted">
            Loading the menu for {menuFor.name}…
          </div>
        ) : null}

        {menuError ? (
          <ErrorNotice error={menuError} onRetry={() => void openMenu(menuFor)} />
        ) : null}

        {menu ? (
          <>
            <header className="rounded-2xl border border-line bg-paper p-5 shadow-sm sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 id="menu-heading" className="text-xl font-bold tracking-tight sm:text-2xl">
                    {menu.restaurant.name}
                  </h2>
                  <p className="mt-1 text-sm text-muted">
                    {menu.restaurant.cuisine} · {menu.restaurant.city} · {priceBandLabel(menu.restaurant.priceBand)}
                  </p>
                </div>
                <span
                  className={`inline-flex shrink-0 rounded-full px-3 py-1 text-xs font-bold ${
                    menu.orderable
                      ? "bg-leaf/10 text-leaf-dark"
                      : "bg-orange-100 text-orange-900"
                  }`}
                >
                  {menu.orderable ? "Open now" : menu.status === "closed" ? "Closed" : "Unavailable"}
                </span>
              </div>
              <dl className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted">
                <div>
                  <dt className="sr-only">Rating</dt>
                  <dd>
                    <RatingText rating={menu.restaurant.rating} />
                  </dd>
                </div>
                <div className="flex gap-1.5">
                  <dt>Opens</dt>
                  <dd className="font-medium text-ink">{menu.restaurant.openHours}</dd>
                </div>
                <div className="flex gap-1.5">
                  <dt>Arrival</dt>
                  <dd className="font-medium text-ink">{formatEta(menuFor.etaMinutes)}</dd>
                </div>
                <div className="flex gap-1.5">
                  <dt>Distance</dt>
                  <dd className="font-medium text-ink">{formatDistance(menuFor.distanceKm)}</dd>
                </div>
              </dl>
              {!menu.orderable ? (
                <p className="mt-4 rounded-xl border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-orange-950">
                  {menu.message} You can still read the menu. Adding items is currently disabled.
                </p>
              ) : null}
              {menu.budget.effectiveMaxPriceInr != null ? (
                <p className="mt-3 text-xs text-muted">
                  Showing dishes up to {formatInr(menu.budget.effectiveMaxPriceInr)} based on your budget.
                </p>
              ) : null}
              <p className="mt-3 text-xs leading-relaxed text-muted">
                Twiggy checks each dish against your diet and declared allergies when you add it.
              </p>
            </header>

            {menu.dishes.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-line bg-paper p-6 text-sm text-muted">
                No dishes match these filters at this restaurant.
              </div>
            ) : (
              <ul className="space-y-3">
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
                <button
                  type="button"
                  onClick={() => void loadMoreDishes()}
                  disabled={menuLoadingMore}
                  className="min-h-11 rounded-xl border border-line bg-paper px-5 py-2.5 text-sm font-semibold text-ink hover:bg-white disabled:opacity-60"
                >
                  {menuLoadingMore ? "Loading more dishes…" : "Show more dishes"}
                </button>
              </div>
            ) : null}
          </>
        ) : null}
      </section>
    );
  }

  const cuisines = results
    ? [...new Set(results.results.map((restaurant) => restaurant.cuisine))].sort()
    : [];
  const cityLabel = results?.city ?? profile.city ?? "your city";

  return (
    <section aria-labelledby="browse-heading" className="space-y-4">
      <div className="rounded-2xl border border-line bg-paper p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="browse-heading" className="text-xl font-bold tracking-tight sm:text-2xl">
            Find something good
          </h2>
          <p className="text-sm text-muted">
            Location: <span className="font-semibold text-ink">{profile.city ?? "Not set"}</span>
          </p>
        </div>

        <form className="mt-4 space-y-3" onSubmit={handleSubmit}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="min-w-0">
              <label htmlFor="browse-q" className="block text-xs font-semibold text-muted">
                Restaurant or dish name
              </label>
              <div className="relative mt-1">
                <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                <input
                  id="browse-q"
                  name="q"
                  type="search"
                  maxLength={100}
                  value={filters.q}
                  onChange={(event) => setFilter("q", event.target.value)}
                  className="min-h-11 w-full rounded-xl border border-line bg-white py-2.5 pl-9 pr-3 text-base text-ink sm:text-sm"
                  placeholder="e.g. biryani, dosa"
                />
              </div>
            </div>
            <div className="min-w-0">
              <label htmlFor="browse-cuisine" className="block text-xs font-semibold text-muted">
                Cuisine
              </label>
              <input
                id="browse-cuisine"
                name="cuisine"
                type="text"
                list="browse-cuisines"
                maxLength={100}
                value={filters.cuisine}
                onChange={(event) => setFilter("cuisine", event.target.value)}
                className="mt-1 min-h-11 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-base text-ink sm:text-sm"
                placeholder="e.g. South Indian"
              />
              <datalist id="browse-cuisines">
                {cuisines.map((cuisine) => (
                  <option key={cuisine} value={cuisine} />
                ))}
              </datalist>
            </div>
            <div className="min-w-0">
              <label htmlFor="browse-price" className="block text-xs font-semibold text-muted">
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
                value={filters.maxPrice}
                onChange={(event) => setFilter("maxPrice", event.target.value)}
                className="mt-1 min-h-11 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-base text-ink sm:text-sm"
                placeholder="Any"
              />
            </div>
            <div className="min-w-0">
              <label htmlFor="browse-rating" className="block text-xs font-semibold text-muted">
                Minimum rating
              </label>
              <select
                id="browse-rating"
                name="minRating"
                value={filters.minRating}
                onChange={(event) => setFilter("minRating", event.target.value)}
                className="mt-1 min-h-11 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-base text-ink sm:text-sm"
              >
                <option value="">Any rating</option>
                <option value="3">3.0 and up</option>
                <option value="4">4.0 and up</option>
                <option value="4.5">4.5 and up</option>
              </select>
            </div>
            <div className="min-w-0">
              <label htmlFor="browse-eta" className="block text-xs font-semibold text-muted">
                Arrives within
              </label>
              <select
                id="browse-eta"
                name="maxEtaMinutes"
                value={filters.maxEta}
                onChange={(event) => setFilter("maxEta", event.target.value)}
                className="mt-1 min-h-11 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-base text-ink sm:text-sm"
              >
                <option value="">Any time</option>
                <option value="20">20 minutes</option>
                <option value="30">30 minutes</option>
                <option value="45">45 minutes</option>
                <option value="60">60 minutes</option>
              </select>
            </div>
            <div className="flex min-w-0 items-end gap-2">
              <button
                type="submit"
                disabled={loading}
                className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-carrot px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-carrot-dark disabled:opacity-60 sm:flex-none"
              >
                <SearchIcon className="h-4 w-4" />
                {loading ? "Finding…" : "Find food"}
              </button>
              <button
                type="button"
                onClick={clearFilters}
                disabled={loading}
                className="min-h-11 rounded-xl border border-line bg-white px-4 py-2.5 text-sm font-semibold text-ink hover:bg-ivory disabled:opacity-60"
              >
                Clear
              </button>
            </div>
          </div>
          {filterError ? (
            <p role="alert" className="text-sm font-semibold text-red-800">
              {filterError}
            </p>
          ) : null}
        </form>
      </div>

      {loading ? (
        <div role="status" className="rounded-2xl border border-line bg-paper p-6 text-sm text-muted">
          Finding restaurants in {profile.city ?? "your city"}…
        </div>
      ) : null}

      {!loading && error && (error.code === "city_reference_unavailable" || error.code === "profile_incomplete") ? (
        <div role="alert" className="rounded-2xl border border-orange-200 bg-orange-50 p-5">
          <p className="font-semibold text-orange-950">
            {error.code === "city_reference_unavailable"
              ? `We do not have restaurants in ${profile.city ?? "your city"} yet.`
              : "Your profile needs a few details first."}
          </p>
          <p className="mt-1 text-sm leading-relaxed text-orange-950">
            {error.code === "city_reference_unavailable"
              ? "Supported cities are Bengaluru, Mumbai, Delhi, Hyderabad, Pune and Chennai. Update your city in Profile to browse."
              : error.message}
          </p>
          <button
            type="button"
            onClick={onEditProfile}
            className="mt-3 min-h-11 rounded-xl bg-ink px-4 py-2.5 text-sm font-semibold text-ivory hover:bg-leaf-dark"
          >
            Open profile
          </button>
        </div>
      ) : null}

      {!loading && error && error.code !== "city_reference_unavailable" && error.code !== "profile_incomplete" ? (
        <ErrorNotice error={error} onRetry={() => void runSearch(applied)} />
      ) : null}

      {!loading && !error && results ? (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
            <h3 className="text-base font-bold tracking-tight">
              {results.page.total} {results.page.total === 1 ? "restaurant" : "restaurants"} in{" "}
              {cityLabel}
            </h3>
            {results.budget.effectiveMaxPriceInr != null ? (
              <p className="text-xs text-muted">
                Price limit: {formatInr(results.budget.effectiveMaxPriceInr)} from your budget
              </p>
            ) : null}
          </div>

          {results.results.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line bg-paper p-6">
              <p className="font-semibold">No restaurants match these filters.</p>
              <p className="mt-1 text-sm leading-relaxed text-muted">
                Try a higher price limit, a lower rating, or a different cuisine. You can also ask
                Twiggy Genie in the chat for ideas.
              </p>
            </div>
          ) : (
            <ul className="space-y-3">
              {results.results.map((restaurant) => (
                <li key={restaurant.id}>
                  <article className="rounded-2xl border border-line bg-paper p-4 shadow-sm sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h4 className="text-lg font-bold tracking-tight">{restaurant.name}</h4>
                        <p className="mt-0.5 text-sm text-muted">
                          {restaurant.cuisine} · {restaurant.city} · {priceBandLabel(restaurant.priceBand)}
                        </p>
                      </div>
                      <RatingText rating={restaurant.rating} />
                    </div>
                    <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-muted">
                      <div className="flex gap-1.5">
                        <dt>Arrival</dt>
                        <dd className="font-medium text-ink">{formatEta(restaurant.etaMinutes)}</dd>
                      </div>
                      <div className="flex gap-1.5">
                        <dt>Distance</dt>
                        <dd className="font-medium text-ink">{formatDistance(restaurant.distanceKm)}</dd>
                      </div>
                      <div className="flex gap-1.5">
                        <dt>Hours</dt>
                        <dd className="font-medium text-ink">{restaurant.openHours}</dd>
                      </div>
                      <div className="flex gap-1.5">
                        <dt>Dishes</dt>
                        <dd className="font-medium text-ink">
                          {restaurant.matchingDishCount} matching · {formatInr(restaurant.minPriceInr)}–
                          {formatInr(restaurant.maxPriceInr)}
                        </dd>
                      </div>
                    </dl>
                    {restaurant.sampleDishes.length > 0 ? (
                      <ul className="mt-3 flex flex-wrap gap-2" aria-label="Sample dishes">
                        {restaurant.sampleDishes.map((dish) => (
                          <li
                            key={dish.id}
                            className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-line bg-ivory px-3 py-1 text-xs text-ink"
                          >
                            <LeafBadge vegType={dish.vegType} />
                            <span className="truncate">{dish.name}</span>
                            <span className="font-semibold">{formatInr(dish.priceInr)}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <div className="mt-4">
                      <button
                        type="button"
                        onClick={() => void openMenu(restaurant)}
                        className="min-h-11 rounded-xl bg-ink px-4 py-2.5 text-sm font-semibold text-ivory transition-colors hover:bg-leaf-dark"
                      >
                        View menu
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
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                className="min-h-11 rounded-xl border border-line bg-paper px-5 py-2.5 text-sm font-semibold text-ink hover:bg-white disabled:opacity-60"
              >
                {loadingMore ? "Loading more…" : "Show more restaurants"}
              </button>
            </div>
          ) : null}
        </>
      ) : null}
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
    <li className="rounded-2xl border border-line bg-paper p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-2">
            <LeafBadge vegType={dish.vegType} className="mt-1" />
            <div className="min-w-0">
              <h3 className="text-base font-bold tracking-tight">{dish.name}</h3>
              <p className="mt-0.5 text-sm text-muted">
                {vegLabel(dish.vegType)} · {jainLabel(dish.jainFriendly)} · {spiceLabel(dish.spiceLevel)}
              </p>
            </div>
          </div>
          <dl className="mt-2 space-y-1 text-sm text-muted">
            <div className="flex gap-1.5">
              <dt>Allergens:</dt>
              <dd className="text-ink">{allergens}</dd>
            </div>
            <div className="flex gap-1.5">
              <dt>Prep:</dt>
              <dd className="text-ink">{dish.prepMinutes} min</dd>
              <dt className="ml-2">Arrival:</dt>
              <dd className="text-ink">{formatEta(dish.etaMinutes)}</dd>
            </div>
          </dl>
          {inCart > 0 ? (
            <p className="mt-2 text-xs font-semibold text-leaf-dark">In your cart: {inCart}</p>
          ) : null}
        </div>
        <div className="flex w-full flex-col items-stretch gap-2 sm:w-auto sm:items-end">
          <p className="text-base font-bold">{formatInr(dish.priceInr)}</p>
          <button
            type="button"
            onClick={onAdd}
            disabled={!orderable || cartBusy}
            className="min-h-11 rounded-xl bg-carrot px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-carrot-dark disabled:opacity-50 sm:min-w-28"
          >
            {!orderable ? "Unavailable" : cartBusy ? "Adding…" : inCart > 0 ? "Add another" : "Add to cart"}
          </button>
        </div>
      </div>
    </li>
  );
}
