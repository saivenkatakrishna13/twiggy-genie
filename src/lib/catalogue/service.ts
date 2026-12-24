import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { checkDishSafety } from "@/lib/commerce/safety";
import { readProfile } from "@/lib/profile/store";
import {
  MENU_PAGE_SIZE_MAX,
  SEARCH_PAGE_SIZE_MAX,
  menuResponseSchema,
  searchResponseSchema,
  type DishOutput,
  type MenuQuery,
  type MenuResponse,
  type SearchQuery,
  type SearchResponse,
  type SearchResult,
} from "./api-schema";
import {
  cityCentroid,
  haversineKm,
  roundDistanceKm,
  travelMinutesForDistance,
  type DeliveryDestination,
} from "./eta";
import { normalizeCity, normalizeText } from "./normalize";
import {
  getRestaurantById,
  listCityRestaurants,
  listDishesForRestaurant,
  listDishesForRestaurants,
  type DishRecord,
  type RestaurantRecord,
} from "./repository";
import { toDishSafety } from "./safety-map";

// Shared restaurant search and menu service. Search, menu and future MCP
// tools use these functions directly, without calling our HTTP API.

export type CatalogueServiceFailure = {
  ok: false;
  reason:
    | "profile_not_found"
    | "profile_incomplete"
    | "restaurant_not_found"
    | "city_reference_unavailable"
    | "unavailable";
  missingFields?: string[];
};

export type CatalogueServiceResult<T> =
  | { ok: true; data: T }
  | CatalogueServiceFailure;

type BudgetInfo = {
  explicitMaxPriceInr: number | null;
  storedDefaultBudgetInr: number | null;
  effectiveMaxPriceInr: number | null;
};

function computeBudget(
  maxPriceInr: number | undefined,
  storedDefaultBudgetInr: number | null,
): BudgetInfo {
  const explicit = maxPriceInr ?? null;
  return {
    explicitMaxPriceInr: explicit,
    storedDefaultBudgetInr,
    effectiveMaxPriceInr: explicit,
  };
}

// An explicit cap filters dishes. A default budget only changes the ranking.
function budgetRank(price: number, budget: BudgetInfo): number {
  return budget.explicitMaxPriceInr === null && budget.storedDefaultBudgetInr !== null
    && price > budget.storedDefaultBudgetInr ? 1 : 0;
}

function compareDishes(a: DishRecord, b: DishRecord, budget: BudgetInfo): number {
  return budgetRank(a.price, budget) - budgetRank(b.price, budget)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function coordinatesDestination(lat: number, lng: number): DeliveryDestination {
  return { source: "coordinates", approximate: false, lat, lng };
}

function centroidDestination(lat: number, lng: number): DeliveryDestination {
  return { source: "city_centroid", approximate: true, lat, lng };
}

function pagination(page: number, pageSize: number, total: number) {
  return {
    page,
    pageSize,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
    hasNextPage: page * pageSize < total,
  };
}

function pageBounds(page: number, pageSize: number, total: number) {
  const start = (page - 1) * pageSize;
  const end = start + pageSize;
  return { start, end: Math.min(total, end) };
}

function matchesText(haystack: string, needleNormalized: string): boolean {
  return normalizeText(haystack).includes(needleNormalized);
}

// No dish is named "sweets" or "dessert", so these words select the catalogue's
// dessert restaurants. They never match a name such as "Sweet Corner".
const DESSERT_CUISINE = "desserts";
const DESSERT_QUERY =
  /^(?:(?:some|something|a|any) )?(?:sweets?|desserts?|mithai|meetha)(?: (?:dish|dishes|item|items))?$/;

function isDessertQuery(q: string | undefined): boolean {
  return q !== undefined && DESSERT_QUERY.test(q);
}

// Many restaurants are named after food they do not sell, such as a dessert
// shop called "Biryani Express". These words alone always mean a dish.
const FOOD_WORDS_IN_RESTAURANT_NAMES = new Set(["biryani", "chaat", "dosa", "masala"]);

function matchesRestaurantName(name: string, q: string | undefined): boolean {
  return q !== undefined && !FOOD_WORDS_IN_RESTAURANT_NAMES.has(q) && matchesText(name, q);
}

// Dropping a plural "s" only widens a substring match: "biryanis" finds "Biryani".
function normalizeSearchText(text: string): string {
  return normalizeText(text).replace(/([a-z]{3})s$/, "$1");
}

type EvaluationContext = {
  profileDiet: "veg" | "jain" | "eggetarian" | "nonveg";
  profileAllergens: readonly string[];
  requestDiet: MenuQuery["diet"];
  vegetarianOnly: boolean;
  excludeAllergens: readonly string[] | undefined;
  q: string | undefined;
  restaurantNameMatches: boolean;
  minPriceInr: number | undefined;
  effectiveMaxPriceInr: number | null;
  minSpiceLevel: number | undefined;
  maxEtaMinutes: number | undefined;
  travelMinutes: number;
};

function isEligibleDish(
  dish: DishRecord,
  restaurant: RestaurantRecord,
  context: EvaluationContext,
): boolean {
  const decision = checkDishSafety(toDishSafety(dish), {
    profile: { diet: context.profileDiet, allergens: context.profileAllergens },
    request: {
      diet: context.requestDiet ?? null,
      allergens: context.excludeAllergens,
    },
  });
  if (!decision.safe) {
    return false;
  }
  if (context.vegetarianOnly && dish.veg_type !== "veg") {
    return false;
  }
  if (isDessertQuery(context.q)) {
    if (normalizeText(restaurant.cuisine) !== DESSERT_CUISINE) return false;
  } else if (
    context.q !== undefined &&
    !context.restaurantNameMatches &&
    !matchesText(dish.name, context.q)
  ) {
    return false;
  }
  if (context.minPriceInr !== undefined && dish.price < context.minPriceInr) {
    return false;
  }
  if (context.effectiveMaxPriceInr !== null && dish.price > context.effectiveMaxPriceInr) {
    return false;
  }
  if (
    context.minSpiceLevel !== undefined &&
    dish.spice_level < context.minSpiceLevel
  ) {
    return false;
  }
  const etaMinutes = dish.prep_minutes + context.travelMinutes;
  if (context.maxEtaMinutes !== undefined && etaMinutes > context.maxEtaMinutes) {
    return false;
  }
  return true;
}

function toDishOutput(
  dish: DishRecord,
  restaurantId: string,
  travelMinutes: number,
): DishOutput {
  return {
    id: dish.id,
    restaurantId,
    name: dish.name,
    vegType: dish.veg_type,
    jainFriendly: dish.jain_friendly,
    spiceLevel: dish.spice_level,
    allergens: [...dish.allergens],
    priceInr: dish.price,
    prepMinutes: dish.prep_minutes,
    rating: dish.rating,
    etaMinutes: dish.prep_minutes + travelMinutes,
  };
}

type LoadedProfile = {
  city: string | null;
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: readonly string[];
  defaultBudgetInr: number | null;
};

async function loadUsableProfile(
  supabase: SupabaseClient,
  userId: string,
  requireCity: boolean,
): Promise<{ ok: true; profile: LoadedProfile } | CatalogueServiceFailure> {
  const result = await readProfile(supabase, userId);
  if (!result.ok) {
    return { ok: false, reason: "unavailable" };
  }
  if (!result.data) {
    return { ok: false, reason: "profile_not_found" };
  }
  const missing: string[] = [];
  if (!result.data.diet) {
    missing.push("diet");
  }
  const city = result.data.city?.trim() ? result.data.city.trim() : null;
  if (requireCity && !city) {
    missing.push("city");
  }
  if (missing.length > 0 || !result.data.diet) {
    return { ok: false, reason: "profile_incomplete", missingFields: missing };
  }
  return {
    ok: true,
    profile: {
      city,
      diet: result.data.diet,
      allergens: result.data.allergens,
      defaultBudgetInr: result.data.defaultBudgetInr,
    },
  };
}

function unavailable<T>(): CatalogueServiceResult<T> {
  return { ok: false, reason: "unavailable" };
}

export async function searchRestaurants(
  supabase: SupabaseClient,
  userId: string,
  query: SearchQuery,
): Promise<CatalogueServiceResult<SearchResponse>> {
  const loaded = await loadUsableProfile(supabase, userId, true);
  if (!loaded.ok) {
    return loaded;
  }
  const profile = loaded.profile;
  if (!profile.city) {
    return { ok: false, reason: "profile_incomplete", missingFields: ["city"] };
  }

  const budget = computeBudget(query.maxPriceInr, profile.defaultBudgetInr);
  const cityRestaurants = await listCityRestaurants(supabase, normalizeCity(profile.city));
  if (!cityRestaurants.ok) {
    return unavailable();
  }
  const allCityRestaurants = cityRestaurants.data;

  let destination: DeliveryDestination | null = null;
  if (query.lat !== undefined && query.lng !== undefined) {
    destination = coordinatesDestination(query.lat, query.lng);
  } else {
    const centroid = cityCentroid(allCityRestaurants);
    destination = centroid ? centroidDestination(centroid.lat, centroid.lng) : null;
  }

  if (!destination) {
    const empty: SearchResponse = {
      city: profile.city,
      destination: null,
      budget,
      results: [],
      page: pagination(query.page, Math.min(query.pageSize, SEARCH_PAGE_SIZE_MAX), 0),
    };
    return { ok: true, data: searchResponseSchema.parse(empty) };
  }

  const q = query.q ? normalizeSearchText(query.q) : undefined;
  const cuisine = query.cuisine ? normalizeText(query.cuisine) : undefined;
  const minRating = query.minRating;

  const candidates = allCityRestaurants.filter((restaurant) => {
    if (!restaurant.isOpen) {
      return false;
    }
    if (cuisine !== undefined && !matchesText(restaurant.cuisine, cuisine)) {
      return false;
    }
    if (minRating !== undefined && restaurant.rating < minRating) {
      return false;
    }
    return true;
  });

  const dishesByRestaurant = new Map<string, DishRecord[]>();
  if (candidates.length > 0) {
    const dishes = await listDishesForRestaurants(
      supabase,
      candidates.map((restaurant) => restaurant.id),
    );
    if (!dishes.ok) {
      return unavailable();
    }
    for (const dish of dishes.data) {
      const group = dishesByRestaurant.get(dish.restaurant_id);
      if (group) {
        group.push(dish);
      } else {
        dishesByRestaurant.set(dish.restaurant_id, [dish]);
      }
    }
  }

  const results: SearchResult[] = [];
  for (const restaurant of candidates) {
    const rawDistance = haversineKm(restaurant, destination);
    const travelMinutes = travelMinutesForDistance(rawDistance);
    const restaurantNameMatches = matchesRestaurantName(restaurant.name, q);
    const context: EvaluationContext = {
      profileDiet: profile.diet,
      profileAllergens: profile.allergens,
      requestDiet: query.diet,
      vegetarianOnly: query.vegetarianOnly === true,
      excludeAllergens: query.excludeAllergens,
      q,
      restaurantNameMatches,
      minPriceInr: query.minPriceInr,
      effectiveMaxPriceInr: budget.effectiveMaxPriceInr,
      minSpiceLevel: query.minSpiceLevel,
      maxEtaMinutes: query.maxEtaMinutes,
      travelMinutes,
    };
    const eligible = (dishesByRestaurant.get(restaurant.id) ?? [])
      .filter((dish) => isEligibleDish(dish, restaurant, context))
      .sort((a, b) => compareDishes(a, b, budget));
    if (eligible.length === 0) {
      continue;
    }
    const prices = eligible.map((dish) => dish.price);
    const etaMinutes = Math.min(
      ...eligible.map((dish) => dish.prep_minutes + travelMinutes),
    );
    results.push({
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      rating: restaurant.rating,
      priceBand: restaurant.priceBand,
      isOpen: true,
      openHours: restaurant.openHours,
      distanceKm: roundDistanceKm(rawDistance),
      etaMinutes,
      matchingDishCount: eligible.length,
      minPriceInr: Math.min(...prices),
      maxPriceInr: Math.max(...prices),
      sampleDishes: eligible
        .slice(0, 5)
        .map((dish) => toDishOutput(dish, restaurant.id, travelMinutes)),
    });
  }

  results.sort((a, b) => {
    const preference = budgetRank(a.minPriceInr, budget) - budgetRank(b.minPriceInr, budget);
    if (preference !== 0) {
      return preference;
    }
    if (b.rating !== a.rating) {
      return b.rating - a.rating;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const pageSize = Math.min(query.pageSize, SEARCH_PAGE_SIZE_MAX);
  const { start, end } = pageBounds(query.page, pageSize, results.length);
  const response: SearchResponse = {
    city: profile.city,
    destination: {
      source: destination.source,
      approximate: destination.approximate,
      lat: destination.lat,
      lng: destination.lng,
    },
    budget,
    results: results.slice(start, end),
    page: pagination(query.page, pageSize, results.length),
  };
  const parsed = searchResponseSchema.safeParse(response);
  if (!parsed.success) {
    return unavailable();
  }
  return { ok: true, data: parsed.data };
}

export async function getRestaurantMenu(
  supabase: SupabaseClient,
  userId: string,
  restaurantId: string,
  query: MenuQuery,
): Promise<CatalogueServiceResult<MenuResponse>> {
  const hasCoordinates = query.lat !== undefined && query.lng !== undefined;
  const loaded = await loadUsableProfile(supabase, userId, !hasCoordinates);
  if (!loaded.ok) {
    return loaded;
  }
  const profile = loaded.profile;

  const restaurantResult = await getRestaurantById(supabase, restaurantId);
  if (!restaurantResult.ok) {
    return unavailable();
  }
  const restaurant = restaurantResult.data;
  if (!restaurant) {
    return { ok: false, reason: "restaurant_not_found" };
  }

  let destination: DeliveryDestination;
  if (hasCoordinates && query.lat !== undefined && query.lng !== undefined) {
    destination = coordinatesDestination(query.lat, query.lng);
  } else {
    if (!profile.city) {
      return { ok: false, reason: "profile_incomplete", missingFields: ["city"] };
    }
    const cityRestaurants = await listCityRestaurants(supabase, normalizeCity(profile.city));
    if (!cityRestaurants.ok) {
      return unavailable();
    }
    const centroid = cityCentroid(cityRestaurants.data);
    if (!centroid) {
      return { ok: false, reason: "city_reference_unavailable" };
    }
    destination = centroidDestination(centroid.lat, centroid.lng);
  }

  const dishesResult = await listDishesForRestaurant(supabase, restaurant.id);
  if (!dishesResult.ok) {
    return unavailable();
  }

  const budget = computeBudget(query.maxPriceInr, profile.defaultBudgetInr);
  const rawDistance = haversineKm(restaurant, destination);
  const travelMinutes = travelMinutesForDistance(rawDistance);
  const q = query.q ? normalizeSearchText(query.q) : undefined;
  const restaurantNameMatches = matchesRestaurantName(restaurant.name, q);
  const context: EvaluationContext = {
    profileDiet: profile.diet,
    profileAllergens: profile.allergens,
    requestDiet: query.diet,
    vegetarianOnly: query.vegetarianOnly === true,
    excludeAllergens: query.excludeAllergens,
    q,
    restaurantNameMatches,
    minPriceInr: query.minPriceInr,
    effectiveMaxPriceInr: budget.effectiveMaxPriceInr,
    minSpiceLevel: query.minSpiceLevel,
    maxEtaMinutes: query.maxEtaMinutes,
    travelMinutes,
  };

  const eligible = dishesResult.data
    .filter((dish) => isEligibleDish(dish, restaurant, context))
    .sort((a, b) => compareDishes(a, b, budget));

  const pageSize = Math.min(query.pageSize, MENU_PAGE_SIZE_MAX);
  const { start, end } = pageBounds(query.page, pageSize, eligible.length);
  const isOpen = restaurant.isOpen;
  const inCity = profile.city !== null && normalizeCity(profile.city) === normalizeCity(restaurant.city);
  let message = "Restaurant is open.";
  if (!isOpen) {
    message = "Restaurant is closed and cannot take orders.";
  } else if (!profile.city) {
    message = "Set your profile city before ordering.";
  } else if (!inCity) {
    message = "Restaurant is outside your delivery city.";
  }
  const response: MenuResponse = {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      rating: restaurant.rating,
      priceBand: restaurant.priceBand,
      isOpen,
      openHours: restaurant.openHours,
    },
    status: isOpen ? "open" : "closed",
    orderable: isOpen && inCity,
    message,
    destination: {
      source: destination.source,
      approximate: destination.approximate,
      lat: destination.lat,
      lng: destination.lng,
    },
    budget,
    dishes: eligible
      .slice(start, end)
      .map((dish) => toDishOutput(dish, restaurant.id, travelMinutes)),
    page: pagination(query.page, pageSize, eligible.length),
  };
  const parsed = menuResponseSchema.safeParse(response);
  if (!parsed.success) {
    return unavailable();
  }
  return { ok: true, data: parsed.data };
}

export { roundDistanceKm };
