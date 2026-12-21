import { describe, expect, it } from "vitest";
import {
  MENU_PAGE_SIZE_DEFAULT,
  MENU_PAGE_SIZE_MAX,
  SEARCH_PAGE_SIZE_DEFAULT,
  SEARCH_PAGE_SIZE_MAX,
  parseMenuQuery,
  parseSearchQuery,
} from "./api-schema";

function search(query: string) {
  return parseSearchQuery(new URLSearchParams(query));
}

function menu(query: string) {
  return parseMenuQuery(new URLSearchParams(query));
}

describe("parseSearchQuery", () => {
  it("applies documented defaults and parses all supported filters", () => {
    const defaults = search("");
    expect(defaults.ok).toBe(true);
    if (defaults.ok) {
      expect(defaults.data.page).toBe(1);
      expect(defaults.data.pageSize).toBe(SEARCH_PAGE_SIZE_DEFAULT);
      expect(defaults.data).toMatchObject({ page: 1, pageSize: 10 });
      for (const key of [
        "q",
        "cuisine",
        "diet",
        "vegetarianOnly",
        "excludeAllergens",
        "minPriceInr",
        "maxPriceInr",
        "minRating",
        "minSpiceLevel",
        "maxEtaMinutes",
        "lat",
        "lng",
      ]) {
        expect((defaults.data as Record<string, unknown>)[key]).toBeUndefined();
      }
    }

    const full = search(
      "q=%20dosa%20&cuisine=South%20Indian&diet=jain&vegetarianOnly=true&excludeAllergens=peanut,%20tree_nut&minPriceInr=50&maxPriceInr=300&minRating=4&minSpiceLevel=0&maxEtaMinutes=45&lat=18.52&lng=73.85&page=2&pageSize=20",
    );
    expect(full.ok).toBe(true);
    if (full.ok) {
      expect(full.data).toEqual({
        q: "dosa",
        cuisine: "South Indian",
        diet: "jain",
        vegetarianOnly: true,
        excludeAllergens: ["peanut", "tree_nut"],
        minPriceInr: 50,
        maxPriceInr: 300,
        minRating: 4,
        minSpiceLevel: 0,
        maxEtaMinutes: 45,
        lat: 18.52,
        lng: 73.85,
        page: 2,
        pageSize: 20,
      });
    }
  });

  it("accepts zero coordinates and zero spice", () => {
    const parsed = search("lat=0&lng=0&minSpiceLevel=0&maxPriceInr=1&maxEtaMinutes=0");
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.lat).toBe(0);
      expect(parsed.data.lng).toBe(0);
      expect(parsed.data.minSpiceLevel).toBe(0);
      expect(parsed.data.maxEtaMinutes).toBe(0);
    }
  });

  it("rejects unknown parameters, duplicates and identity fields", () => {
    for (const query of ["userId=abc", "role=admin", "maxPrice=100", "q=a&q=b", "pageSize=21"]) {
      const parsed = search(query);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) {
        expect(parsed.issues.length).toBeGreaterThan(0);
        expect(parsed.issues.some((issue) => issue.message.length > 0)).toBe(true);
      }
    }
  });

  it("rejects strict input violations", () => {
    const bad = [
      "q=",
      "cuisine=%20%20",
      "diet=vegan",
      "vegetarianOnly=yes",
      "excludeAllergens=",
      "excludeAllergens=peanut,,soy",
      "minPriceInr=0",
      "maxPriceInr=100001",
      "minPriceInr=ab",
      "maxPriceInr=1.5",
      "minRating=5.1",
      "minSpiceLevel=6",
      "maxEtaMinutes=-1",
      "page=0",
      "pageSize=0",
      "lat=91&lng=0",
      "lat=0&lng=181",
      "lat=18.5",
      "lng=73.8",
      "minPriceInr=200&maxPriceInr=100",
      "lat=abc&lng=73.8",
    ];
    for (const query of bad) {
      const parsed = search(query);
      expect(parsed.ok, query).toBe(false);
    }
    const paired = search("lat=18.5");
    expect(paired.ok).toBe(false);
    if (!paired.ok) {
      expect(paired.issues[0]).toMatchObject({ path: "lng" });
    }
    const both = search("lat=18.5&lng=73.8&minPriceInr=200&maxPriceInr=100");
    expect(both.ok).toBe(false);
    if (!both.ok) {
      expect(both.issues.some((issue) => issue.path === "minPriceInr")).toBe(true);
    }
    expect(SEARCH_PAGE_SIZE_MAX).toBe(20);
  });
});

describe("parseMenuQuery", () => {
  it("uses menu defaults and accepts shared filters", () => {
    const defaults = menu("");
    expect(defaults.ok).toBe(true);
    if (defaults.ok) {
      expect(defaults.data.page).toBe(1);
      expect(defaults.data.pageSize).toBe(MENU_PAGE_SIZE_DEFAULT);
      expect(defaults.data.pageSize).toBe(25);
    }
    const filtered = menu("diet=veg&vegetarianOnly=false&excludeAllergens=dairy&pageSize=50");
    expect(filtered.ok).toBe(true);
    if (filtered.ok) {
      expect(filtered.data).toMatchObject({
        diet: "veg",
        vegetarianOnly: false,
        excludeAllergens: ["dairy"],
        pageSize: 50,
      });
    }
  });

  it("rejects search-only parameters and out-of-range page sizes", () => {
    for (const query of ["cuisine=South", "minRating=4", "pageSize=51", "userId=x", "lat=18.5"]) {
      expect(menu(query).ok).toBe(false);
    }
    expect(MENU_PAGE_SIZE_MAX).toBe(50);
  });
});
