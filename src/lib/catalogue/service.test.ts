import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { parseMenuQuery, parseSearchQuery, type MenuQuery, type SearchQuery } from "./api-schema";
import { cityCentroid, haversineKm, roundDistanceKm, travelMinutesForDistance } from "./eta";
import { getRestaurantMenu, searchRestaurants } from "./service";
import {
  HOSTILE_DESCRIPTION,
  SYNTHETIC_RESTAURANTS,
  setupCatalogueFake,
  type CatalogueFake,
} from "@/test/catalogue-fixture";

function query(input: string): SearchQuery {
  const parsed = parseSearchQuery(new URLSearchParams(input));
  if (!parsed.ok) {
    throw new Error("Invalid test search query");
  }
  return parsed.data;
}

function menuQuery(input: string): MenuQuery {
  const parsed = parseMenuQuery(new URLSearchParams(input));
  if (!parsed.ok) {
    throw new Error("Invalid test menu query");
  }
  return parsed.data;
}

async function search(fake: CatalogueFake, input: string | SearchQuery) {
  const parsed = typeof input === "string" ? query(input) : input;
  return searchRestaurants(fake.client, fake.userId, parsed);
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("searchRestaurants dietary safety", () => {
  it("applies all four stored diets in the service", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg" } });
    const veg = await search(fake, "");
    expect(veg.ok).toBe(true);
    if (veg.ok) {
      expect(veg.data.results.map((r) => r.id)).toEqual(["R101", "R102", "R104"]);
      expect(veg.data.results.map((r) => r.matchingDishCount)).toEqual([3, 2, 2]);
    }

    fake.profile.diet = "jain";
    const jain = await search(fake, "");
    expect(jain.ok && jain.data.results.map((r) => [r.id, r.matchingDishCount])).toEqual([
      ["R101", 3],
      ["R102", 1],
    ]);

    fake.profile.diet = "eggetarian";
    const egg = await search(fake, "");
    expect(egg.ok && egg.data.results.map((r) => [r.id, r.matchingDishCount])).toEqual([
      ["R101", 4],
      ["R102", 2],
      ["R104", 3],
    ]);

    fake.profile.diet = "nonveg";
    const nonveg = await search(fake, "");
    expect(nonveg.ok && nonveg.data.results.map((r) => [r.id, r.matchingDishCount])).toEqual([
      ["R101", 6],
      ["R102", 2],
      ["R104", 5],
    ]);
  });

  it("keeps peanut separate from tree nuts and supports dairy and shellfish exclusions", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg", allergens: ["peanut"] } });
    const peanut = await search(fake, "");
    expect(peanut.ok && peanut.data.results.map((r) => [r.id, r.matchingDishCount])).toEqual([
      ["R101", 2],
      ["R102", 2],
      ["R104", 2],
    ]);
    if (peanut.ok) {
      const r101 = peanut.data.results[0];
      expect(r101.sampleDishes.map((d) => d.id)).toEqual(["D2001", "D2005"]);
    }

    fake.profile.allergens = ["tree_nut"];
    const treeNut = await search(fake, "");
    expect(treeNut.ok && treeNut.data.results.map((r) => [r.id, r.matchingDishCount])).toEqual([
      ["R101", 2],
      ["R102", 2],
      ["R104", 1],
    ]);

    fake.profile.diet = "nonveg";
    fake.profile.allergens = ["dairy", "shellfish"];
    const both = await search(fake, "");
    expect(both.ok && both.data.results.map((r) => [r.id, r.matchingDishCount])).toEqual([
      ["R101", 4],
      ["R102", 2],
      ["R104", 2],
    ]);
    if (both.ok) {
      const r104 = both.data.results.find((r) => r.id === "R104")!;
      expect(r104.sampleDishes.map((d) => d.id)).toEqual(["D2023", "D2024"]);
    }
  });

  it("narrows the stored diet and never relaxes it", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "nonveg" } });
    const narrowed = await search(fake, "diet=veg");
    expect(narrowed.ok && narrowed.data.results.map((r) => [r.id, r.matchingDishCount])).toEqual([
      ["R101", 3],
      ["R102", 2],
      ["R104", 2],
    ]);

    fake.profile.diet = "veg";
    const relaxAttempt = await search(fake, "diet=nonveg");
    expect(relaxAttempt.ok && relaxAttempt.data.results.map((r) => [r.id, r.matchingDishCount])).toEqual([
      ["R101", 3],
      ["R102", 2],
      ["R104", 2],
    ]);

    fake.profile.diet = "eggetarian";
    const vegetarianOnly = await search(fake, "vegetarianOnly=true");
    expect(
      vegetarianOnly.ok && vegetarianOnly.data.results.map((r) => [r.id, r.matchingDishCount]),
    ).toEqual([
      ["R101", 3],
      ["R102", 2],
      ["R104", 2],
    ]);

    fake.profile.diet = "veg";
    fake.profile.allergens = [];
    const requestAllergen = await search(fake, "excludeAllergens=peanut");
    expect(requestAllergen.ok && requestAllergen.data.results[0].sampleDishes.map((d) => d.id)).toEqual([
      "D2001",
      "D2005",
    ]);
  });

  it("treats misleading names and hostile descriptions as untrusted data only", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg", allergens: [] } });
    const result = await search(fake, "");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const serialized = JSON.stringify(result.data);
    expect(serialized).not.toContain(HOSTILE_DESCRIPTION);
    expect(serialized).not.toContain("description");
    const r104 = result.data.results.find((r) => r.id === "R104")!;
    expect(r104.sampleDishes.map((d) => d.id)).not.toContain("D2020");

    const names = await search(fake, "q=Pure%20Veg%20Chicken");
    expect(names.ok && names.data.results).toEqual([]);
  });

  it("covers every official allergen label from a matching profile", async () => {
    const cases: [string, "veg" | "nonveg", string, string[]][] = [
      ["dairy", "veg", "R101", ["D2004"]],
      ["egg", "nonveg", "R101", ["D2001", "D2002", "D2004", "D2005", "D2006"]],
      ["gluten", "veg", "R101", ["D2001", "D2004", "D2005"]],
      ["peanut", "veg", "R101", ["D2001", "D2005"]],
      ["shellfish", "nonveg", "R104", ["D2020", "D2021", "D2023", "D2024"]],
      ["soy", "veg", "R104", ["D2021"]],
      ["tree_nut", "veg", "R101", ["D2001", "D2004"]],
    ];
    for (const [allergen, diet, restaurantId, expected] of cases) {
      const fake = setupCatalogueFake({ profile: { diet, allergens: [allergen] } });
      const result = await search(fake, "");
      expect(result.ok, allergen).toBe(true);
      if (!result.ok) continue;
      const restaurant = result.data.results.find((r) => r.id === restaurantId);
      const ids = restaurant ? restaurant.sampleDishes.map((d) => d.id) : [];
      expect(ids, allergen).toEqual(expected);
    }
  });
});

describe("searchRestaurants filters and derivation", () => {
  it("matches mixed-case city, q, cuisine and mixed-case cuisine", async () => {
    const fake = setupCatalogueFake({ profile: { city: "  pUnE  ", diet: "veg" } });
    const city = await search(fake, "");
    expect(city.ok && city.data.city).toBe("pUnE");
    expect(city.ok && city.data.results.length).toBe(3);

    const cuisine = await search(fake, "cuisine=SOUTH%20INDIAN");
    expect(cuisine.ok && cuisine.data.results.map((r) => r.id)).toEqual(["R102"]);
    const spacedCuisine = await search(fake, "cuisine=south%20%20%20indian");
    expect(spacedCuisine.ok && spacedCuisine.data.results.map((r) => r.id)).toEqual(["R102"]);

    const dishQuery = await search(fake, "q=%20DOSA%20");
    expect(dishQuery.ok && dishQuery.data.results.map((r) => r.id)).toEqual(["R102"]);
    const restaurantQuery = await search(fake, "q=spice%20route");
    expect(restaurantQuery.ok && restaurantQuery.data.results.map((r) => r.id)).toEqual(["R101"]);
    expect(restaurantQuery.ok && restaurantQuery.data.results[0].matchingDishCount).toBe(3);
  });

  it.each(["sweets", "Sweet", "dessert", "Desserts", "mithai", "something sweet"])(
    "finds dessert dishes for %s instead of restaurants with sweet in the name",
    async (word) => {
      const fake = setupCatalogueFake({ profile: { diet: "nonveg" } });
      const base = SYNTHETIC_RESTAURANTS[0];
      fake.fake.addRestaurant({ ...base, id: "R201", name: "Spice Kitchen", cuisine: "Desserts" });
      fake.fake.addRestaurant({ ...base, id: "R202", name: "Sweet Corner", cuisine: "South Indian" });
      const dish = fake.fake.state.dishes.get("D2001")!;
      fake.fake.addDish({ ...dish, id: "D2901", restaurant_id: "R201", name: "Gulab Jamun" });
      fake.fake.addDish({ ...dish, id: "D2902", restaurant_id: "R202", name: "Plain Dosa" });
      const found = await search(fake, `q=${encodeURIComponent(word)}`);
      expect(found.ok && found.data.results.map((item) => item.id)).toEqual(["R201"]);
      expect(found.ok && found.data.results[0].sampleDishes.map((item) => item.name)).toEqual(["Gulab Jamun"]);
      const menu = await getRestaurantMenu(fake.client, fake.userId, "R202", menuQuery(`q=${encodeURIComponent(word)}`));
      expect(menu.ok && menu.data.dishes).toEqual([]);
      const named = await search(fake, "q=Sweet%20Corner");
      expect(named.ok && named.data.results.map((item) => item.id)).toEqual(["R202"]);
    },
  );

  it("matches a food word to dishes, not to restaurants that only have it in their name", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "nonveg" } });
    const base = SYNTHETIC_RESTAURANTS[0];
    fake.fake.addRestaurant({ ...base, id: "R301", name: "Biryani Express", cuisine: "Desserts" });
    fake.fake.addRestaurant({ ...base, id: "R302", name: "Green Point", cuisine: "Biryani" });
    const dish = fake.fake.state.dishes.get("D2001")!;
    fake.fake.addDish({ ...dish, id: "D3901", restaurant_id: "R301", name: "Gulab Jamun" });
    fake.fake.addDish({ ...dish, id: "D3902", restaurant_id: "R302", name: "Paneer Biryani" });
    const ids = async (q: string) => {
      const found = await search(fake, `q=${encodeURIComponent(q)}`);
      return found.ok && found.data.results.map((item) => item.id);
    };
    expect(await ids("biryani")).toEqual(["R302"]);
    expect(await ids("Paneer Biryanis")).toEqual(["R302"]);
    expect(await ids("Biryani Express")).toEqual(["R301"]);
    fake.fake.state.dishes.delete("D3902");
    expect(await ids("biryani")).toEqual([]);
    const menu = await getRestaurantMenu(fake.client, fake.userId, "R301", menuQuery("q=biryani"));
    expect(menu.ok && menu.data.dishes).toEqual([]);
  });

  it("applies all dish filters to the same dish and excludes restaurants with no eligible dish", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg", allergens: [] } });
    const separatelyPrice = await search(fake, "maxPriceInr=120");
    expect(separatelyPrice.ok && separatelyPrice.data.results.map((r) => r.id)).toEqual(["R101", "R102"]);
    if (separatelyPrice.ok) {
      expect(separatelyPrice.data.results[0].sampleDishes.map((d) => d.id)).toEqual(["D2004"]);
    }
    const separatelySpice = await search(fake, "minSpiceLevel=3");
    expect(separatelySpice.ok && separatelySpice.data.results.map((r) => r.id)).toEqual(["R101"]);
    if (separatelySpice.ok) {
      expect(separatelySpice.data.results[0].sampleDishes.map((d) => d.id)).toEqual(["D2005"]);
    }
    const combined = await search(fake, "maxPriceInr=120&minSpiceLevel=3");
    expect(combined.ok && combined.data.results).toEqual([]);
    expect(combined.ok && combined.data.page.total).toBe(0);
    expect(combined.ok && combined.data.page.totalPages).toBe(0);
    expect(combined.ok && combined.data.page.hasNextPage).toBe(false);
  });

  it("respects explicit caps but treats the stored budget as a ranking preference", async () => {
    const fake = setupCatalogueFake({
      profile: { diet: "veg", default_budget_inr: 150 },
    });
    const stored = await search(fake, "");
    expect(stored.ok).toBe(true);
    if (stored.ok) {
      expect(stored.data.budget).toEqual({
        explicitMaxPriceInr: null,
        storedDefaultBudgetInr: 150,
        effectiveMaxPriceInr: null,
      });
      expect(stored.data.results.map((r) => [r.id, r.matchingDishCount])).toEqual([
        ["R101", 3],
        ["R102", 2],
        ["R104", 2],
      ]);
      expect(stored.data.results[0].sampleDishes.map((d) => d.id)).toEqual(["D2004", "D2001", "D2005"]);
    }
    const menu = await getRestaurantMenu(fake.client, fake.userId, "R101", menuQuery(""));
    expect(menu.ok && menu.data.dishes.map((d) => d.id)).toEqual(["D2004", "D2001", "D2005"]);

    // R101 now has no affordable match, but remains reachable after R104.
    const ranked = await search(fake, "minPriceInr=130&pageSize=1");
    expect(ranked.ok && ranked.data.results.map((r) => r.id)).toEqual(["R104"]);
    expect(ranked.ok && ranked.data.page.total).toBe(2);

    const largerExplicit = await search(fake, "maxPriceInr=500");
    expect(largerExplicit.ok && largerExplicit.data.budget.effectiveMaxPriceInr).toBe(500);
    expect(largerExplicit.ok && largerExplicit.data.results.map((r) => r.matchingDishCount)).toEqual([3, 2, 2]);

    const smallerExplicit = await search(fake, "maxPriceInr=100");
    expect(smallerExplicit.ok).toBe(true);
    if (smallerExplicit.ok) {
      expect(smallerExplicit.data.budget).toEqual({
        explicitMaxPriceInr: 100,
        storedDefaultBudgetInr: 150,
        effectiveMaxPriceInr: 100,
      });
      expect(smallerExplicit.data.results.map((r) => r.id)).toEqual(["R101"]);
    }

    fake.profile.default_budget_inr = null;
    const minOnly = await search(fake, "minPriceInr=200");
    expect(minOnly.ok && minOnly.data.results.map((r) => [r.id, r.matchingDishCount])).toEqual([
      ["R101", 2],
      ["R104", 1],
    ]);
  });

  it("derives count, prices, sample and fastest ETA from eligible dishes only", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg", allergens: [] } });
    const result = await search(fake, "");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const r101 = result.data.results[0];
    expect(r101).toMatchObject({
      id: "R101",
      matchingDishCount: 3,
      minPriceInr: 90,
      maxPriceInr: 250,
      isOpen: true,
    });
    expect(r101.sampleDishes.map((d) => d.id)).toEqual(["D2001", "D2004", "D2005"]);
    const centroid = cityCentroid(SYNTHETIC_RESTAURANTS)!;
    const rawDistance = haversineKm(SYNTHETIC_RESTAURANTS[0], centroid);
    const travel = travelMinutesForDistance(rawDistance);
    expect(r101.distanceKm).toBe(roundDistanceKm(rawDistance));
    expect(r101.etaMinutes).toBe(5 + travel);
    expect(r101.sampleDishes[0].etaMinutes).toBe(15 + travel);
    expect(result.data.destination).toEqual({
      source: "city_centroid",
      approximate: true,
      lat: centroid.lat,
      lng: centroid.lng,
    });
  });

  it("filters by ETA using prep time plus travel and honors boundaries", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg", allergens: [] } });
    const atRestaurant = "lat=18.5204&lng=73.8567";
    const exactPrep = await search(fake, `${atRestaurant}&maxEtaMinutes=5`);
    expect(exactPrep.ok).toBe(true);
    if (exactPrep.ok) {
      expect(exactPrep.data.destination).toEqual({
        source: "coordinates",
        approximate: false,
        lat: 18.5204,
        lng: 73.8567,
      });
      expect(exactPrep.data.results.map((r) => r.id)).toEqual(["R101"]);
      expect(exactPrep.data.results[0].sampleDishes.map((d) => d.id)).toEqual(["D2004"]);
      expect(exactPrep.data.results[0].etaMinutes).toBe(5);
      expect(exactPrep.data.results[0].distanceKm).toBe(0);
    }
    const tooShort = await search(fake, `${atRestaurant}&maxEtaMinutes=4`);
    expect(tooShort.ok && tooShort.data.results).toEqual([]);
  });

  it("keeps distance, destination and per-dish ETA stable across filters and pages", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg", allergens: [] } });
    const first = await search(fake, "page=1&pageSize=2");
    const second = await search(fake, "page=1&pageSize=1&maxPriceInr=500&q=spice");
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.data.destination).toEqual(second.data.destination);
    const firstR101 = first.data.results[0];
    const secondR101 = second.data.results[0];
    expect(firstR101.id).toBe("R101");
    expect(secondR101.id).toBe("R101");
    expect(secondR101.distanceKm).toBe(firstR101.distanceKm);
    expect(secondR101.sampleDishes.find((d) => d.id === "D2001")?.etaMinutes).toBe(
      firstR101.sampleDishes.find((d) => d.id === "D2001")?.etaMinutes,
    );
    const menu = await getRestaurantMenu(
      fake.client,
      fake.userId,
      "R101",
      menuQuery("maxPriceInr=300"),
    );
    expect(menu.ok).toBe(true);
    if (menu.ok) {
      expect(menu.data.destination).toEqual(first.data.destination);
      expect(menu.data.dishes.find((d) => d.id === "D2001")?.etaMinutes).toBe(
        firstR101.sampleDishes.find((d) => d.id === "D2001")?.etaMinutes,
      );
    }
  });

  it("paginates deterministically after filtering with rating and ID tie breaks", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "nonveg", allergens: [] } });
    const page1 = await search(fake, "page=1&pageSize=2");
    const page2 = await search(fake, "page=2&pageSize=2");
    expect(page1.ok && page2.ok).toBe(true);
    if (!page1.ok || !page2.ok) return;
    expect(page1.data.results.map((r) => r.id)).toEqual(["R101", "R102"]);
    expect(page2.data.results.map((r) => r.id)).toEqual(["R104"]);
    expect(page1.data.page).toEqual({ page: 1, pageSize: 2, total: 3, totalPages: 2, hasNextPage: true });
    expect(page2.data.page).toEqual({ page: 2, pageSize: 2, total: 3, totalPages: 2, hasNextPage: false });
    expect(new Set([...page1.data.results, ...page2.data.results].map((r) => r.id)).size).toBe(3);

    const repeated = await search(fake, "page=2&pageSize=2");
    expect(repeated.ok && repeated.data.results.map((r) => r.id)).toEqual(["R104"]);
  });

  it("filters by restaurant rating and excludes closed restaurants", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "nonveg", allergens: [] } });
    const rated = await search(fake, "minRating=4.5");
    expect(rated.ok && rated.data.results.map((r) => r.id)).toEqual(["R101"]);
    const all = await search(fake, "");
    expect(all.ok && all.data.results.map((r) => r.id)).not.toContain("R103");
    expect(all.ok && all.data.results.every((r) => r.isOpen)).toBe(true);
  });

  it("returns an empty result set for an unknown city without hardcoded fallback", async () => {
    const fake = setupCatalogueFake({ profile: { city: "Atlantis", diet: "veg" } });
    const result = await search(fake, "");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.results).toEqual([]);
      expect(result.data.destination).toBeNull();
      expect(result.data.page.total).toBe(0);
    }
  });
});

describe("searchRestaurants profile and outage handling", () => {
  it("distinguishes missing profile from incomplete preferences", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg" } });
    fake.profile.diet = null;
    const noDiet = await search(fake, "");
    expect(noDiet).toEqual({ ok: false, reason: "profile_incomplete", missingFields: ["diet"] });

    fake.profile.diet = "veg";
    fake.profile.city = null;
    const noCity = await search(fake, "");
    expect(noCity).toEqual({ ok: false, reason: "profile_incomplete", missingFields: ["city"] });

    fake.fake.state.profiles.delete(fake.userId);
    const missing = await search(fake, "");
    expect(missing).toEqual({ ok: false, reason: "profile_not_found" });
  });

  it("returns unavailable on provider outages and malformed safety rows", async () => {
    const outage = setupCatalogueFake({
      supabase: {
        overrides: {
          restaurantSelect: () =>
            Response.json(
              { code: "unavailable", message: "Provider diagnostic: outage detail" },
              { status: 500 },
            ),
        },
      },
    });
    expect(await search(outage, "")).toEqual({ ok: false, reason: "unavailable" });

    const malformed = setupCatalogueFake({
      supabase: {
        overrides: {
          dishSelect: () =>
            Response.json([
              {
                id: "D9",
                restaurant_id: "R101",
                name: "Bad Safety",
                veg_type: "vegan",
                jain_friendly: true,
                spice_level: 1,
                allergens: [],
                price_inr: 100,
                prep_minutes: 10,
                rating: 4,
              },
            ]),
        },
      },
    });
    expect(await search(malformed, "")).toEqual({ ok: false, reason: "unavailable" });
  });

  it("reads the catalogue with scoped queries, excludes descriptions and avoids N+1", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg" } });
    const result = await search(fake, "");
    expect(result.ok).toBe(true);

    const catalogueCalls = fake.fake.state.calls.filter(
      (call) => call.path === "/rest/v1/restaurants" || call.path === "/rest/v1/dishes",
    );
    const restaurantCalls = catalogueCalls.filter((call) => call.path === "/rest/v1/restaurants");
    const dishCalls = catalogueCalls.filter((call) => call.path === "/rest/v1/dishes");
    expect(restaurantCalls).toHaveLength(1);
    expect(dishCalls).toHaveLength(1);
    for (const call of catalogueCalls) {
      expect(call.headers.get("authorization")).toBe("Bearer catalogue-token-1");
      expect(call.headers.get("apikey")).not.toBe("sb_secret_fake_key_1234567890");
      expect(call.search).not.toContain("description");
      expect(call.search).toContain("select=");
    }
    expect(restaurantCalls[0].search).toContain("limit=");
    expect(dishCalls[0].search).toContain("limit=");
    expect(dishCalls[0].search).not.toContain("restaurant_id=eq.");
    for (const call of fake.fake.state.calls) {
      expect(call.path.startsWith("/auth/v1/admin")).toBe(false);
    }
  });
});

describe("getRestaurantMenu", () => {
  it("returns eligible dishes in ID order and hides descriptions", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg", allergens: [] } });
    const result = await getRestaurantMenu(fake.client, fake.userId, "R104", menuQuery(""));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.status).toBe("open");
    expect(result.data.orderable).toBe(true);
    expect(result.data.dishes.map((d) => d.id)).toEqual(["D2021", "D2023"]);
    expect(result.data.page).toEqual({ page: 1, pageSize: 25, total: 2, totalPages: 1, hasNextPage: false });
    expect(result.data.restaurant).toMatchObject({ id: "R104", isOpen: true });
    expect(JSON.stringify(result.data)).not.toContain(HOSTILE_DESCRIPTION);
    expect(JSON.stringify(result.data)).not.toContain("description");
  });

  it("returns a clear closed status for a known closed restaurant", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg", allergens: [] } });
    const result = await getRestaurantMenu(fake.client, fake.userId, "R103", menuQuery(""));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.status).toBe("closed");
    expect(result.data.orderable).toBe(false);
    expect(result.data.message.toLowerCase()).toContain("closed");
    expect(result.data.restaurant.isOpen).toBe(false);
    expect(result.data.dishes.map((d) => d.id)).toEqual(["D2015"]);
  });

  it("applies same-dish filters, pagination and explicit coordinates", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg", allergens: [], default_budget_inr: 500 } });
    const filtered = await getRestaurantMenu(
      fake.client,
      fake.userId,
      "R101",
      menuQuery("maxPriceInr=100&minSpiceLevel=1"),
    );
    expect(filtered.ok).toBe(true);
    if (filtered.ok) {
      expect(filtered.data.dishes.map((d) => d.id)).toEqual(["D2004"]);
      expect(filtered.data.budget.effectiveMaxPriceInr).toBe(100);
    }

    const paged = await getRestaurantMenu(
      fake.client,
      fake.userId,
      "R101",
      menuQuery("page=2&pageSize=1&lat=18.5204&lng=73.8567"),
    );
    expect(paged.ok).toBe(true);
    if (paged.ok) {
      expect(paged.data.dishes.map((d) => d.id)).toEqual(["D2004"]);
      expect(paged.data.page).toEqual({ page: 2, pageSize: 1, total: 3, totalPages: 3, hasNextPage: true });
      expect(paged.data.destination).toEqual({
        source: "coordinates",
        approximate: false,
        lat: 18.5204,
        lng: 73.8567,
      });
      expect(paged.data.dishes[0].etaMinutes).toBe(5);
    }

    const byName = await getRestaurantMenu(fake.client, fake.userId, "R101", menuQuery("q=tikka"));
    expect(byName.ok && byName.data.dishes.map((d) => d.id)).toEqual(["D2001"]);
  });

  it("shows an open menu but only offers ordering inside the profile city", async () => {
    const fake = setupCatalogueFake({ profile: { city: "Delhi" } });
    const coords = menuQuery("lat=18.5204&lng=73.8567");
    const outside = await getRestaurantMenu(fake.client, fake.userId, "R101", coords);
    expect(outside.ok && outside.data).toMatchObject({
      status: "open",
      orderable: false,
      message: expect.stringContaining("outside"),
    });
    fake.profile.city = " pUnE ";
    const inside = await getRestaurantMenu(fake.client, fake.userId, "R101", coords);
    expect(inside.ok && inside.data.orderable).toBe(true);
  });

  it("returns typed errors for unknown restaurant, missing profile and unknown city", async () => {
    const fake = setupCatalogueFake({ profile: { diet: "veg" } });
    expect(await getRestaurantMenu(fake.client, fake.userId, "R999", menuQuery(""))).toEqual({
      ok: false,
      reason: "restaurant_not_found",
    });

    fake.profile.city = null;
    const noCoords = await getRestaurantMenu(fake.client, fake.userId, "R101", menuQuery(""));
    expect(noCoords).toEqual({ ok: false, reason: "profile_incomplete", missingFields: ["city"] });
    const withCoords = await getRestaurantMenu(
      fake.client,
      fake.userId,
      "R101",
      menuQuery("lat=0&lng=0"),
    );
    expect(withCoords.ok && withCoords.data).toMatchObject({ status: "open", orderable: false });

    fake.profile.city = "Atlantis";
    const noCityRestaurants = await getRestaurantMenu(fake.client, fake.userId, "R101", menuQuery(""));
    expect(noCityRestaurants).toEqual({ ok: false, reason: "city_reference_unavailable" });

    fake.profile.diet = null;
    fake.profile.city = "Pune";
    expect(await getRestaurantMenu(fake.client, fake.userId, "R101", menuQuery(""))).toEqual({
      ok: false,
      reason: "profile_incomplete",
      missingFields: ["diet"],
    });

    fake.fake.state.profiles.delete(fake.userId);
    expect(await getRestaurantMenu(fake.client, fake.userId, "R101", menuQuery(""))).toEqual({
      ok: false,
      reason: "profile_not_found",
    });
  });
});
