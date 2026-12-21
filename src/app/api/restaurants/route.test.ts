import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createRouteClient: vi.fn() }));
import { createRouteClient } from "@/lib/supabase/server";
import { fakeClientForToken, setupCatalogueFake, type CatalogueFake } from "@/test/catalogue-fixture";
import { GET } from "./route";

function searchRequest(
  query = "",
  options: { token?: string; headers?: Record<string, string> } = {},
) {
  const headers = new Headers(options.headers);
  if (options.token) {
    headers.set("authorization", `Bearer ${options.token}`);
  }
  return new Request(
    `https://twiggy.example/api/restaurants${query ? `?${query}` : ""}`,
    { headers },
  );
}

function catalogueCalls(fake: CatalogueFake) {
  return fake.fake.state.calls.filter(
    (call) => call.path === "/rest/v1/restaurants" || call.path === "/rest/v1/dishes",
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GET /api/restaurants", () => {
  it("returns private no-store results with the bearer path and scoped reads", async () => {
    const fake = setupCatalogueFake();
    const response = await GET(searchRequest("", { token: fake.token }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    const body = (await response.json()) as {
      results: { id: string; sampleDishes: { id: string }[] }[];
      city: string;
      destination: { approximate: boolean; source: string };
    };
    expect(body.city).toBe("Pune");
    expect(body.results.map((r) => r.id)).toEqual(["R101", "R102", "R104"]);
    expect(body.results[0].sampleDishes.map((d) => d.id)).toEqual(["D2001", "D2004", "D2005"]);
    expect(body.destination).toMatchObject({ source: "city_centroid", approximate: true });
    expect(JSON.stringify(body)).not.toContain("description");

    const calls = catalogueCalls(fake);
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call.headers.get("authorization")).toBe(`Bearer ${fake.token}`);
      expect(call.headers.get("apikey")).not.toContain("secret");
      expect(call.search).not.toContain("description");
    }
    expect(createRouteClient).not.toHaveBeenCalled();
  });

  it("returns results for the verified cookie client when no Authorization header is sent", async () => {
    const fake = setupCatalogueFake();
    vi.mocked(createRouteClient).mockResolvedValue(fakeClientForToken(fake.fake, fake.token));
    const response = await GET(searchRequest("", { headers: { cookie: "sb-access-token=valid" } }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as { results: { id: string }[] };
    expect(body.results.length).toBeGreaterThan(0);
    expect(createRouteClient).toHaveBeenCalledTimes(1);
  });

  it("rejects a malformed bearer header even when a valid cookie client exists", async () => {
    const fake = setupCatalogueFake();
    vi.mocked(createRouteClient).mockResolvedValue(fakeClientForToken(fake.fake, fake.token));
    const response = await GET(
      searchRequest("", {
        headers: { authorization: "Basic abc", cookie: "sb-access-token=valid" },
      }),
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(createRouteClient).not.toHaveBeenCalled();
    expect(catalogueCalls(fake)).toEqual([]);
  });

  it("returns 401 for an unauthenticated request and 503 when auth is not configured", async () => {
    const fake = setupCatalogueFake();
    vi.mocked(createRouteClient).mockResolvedValue(
      fakeClientForToken(fake.fake, "not-a-valid-token"),
    );
    const unauthorized = await GET(searchRequest());
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.headers.get("cache-control")).toBe("no-store");
    expect(catalogueCalls(fake)).toEqual([]);

    vi.mocked(createRouteClient).mockRejectedValue(new Error("Check the Supabase project URL secret"));
    const unavailable = await GET(searchRequest());
    expect(unavailable.status).toBe(503);
    const text = await unavailable.text();
    expect(text).toContain("auth_unavailable");
    expect(text).not.toContain("secret");
    expect(catalogueCalls(fake)).toEqual([]);
  });

  it("maps auth throttling to 429 with a safe Retry-After and sanitized body", async () => {
    const fake = setupCatalogueFake({
      supabase: {
        overrides: {
          verify: () =>
            Response.json(
              { code: "over_request_rate_limit", message: "Provider diagnostic: rate limited" },
              { status: 429, headers: { "retry-after": "9" } },
            ),
        },
      },
    });
    const response = await GET(searchRequest("", { token: fake.token }));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("9");
    expect(response.headers.get("cache-control")).toBe("no-store");
    const text = await response.text();
    expect(text).not.toContain("Provider diagnostic");
    expect(catalogueCalls(fake)).toEqual([]);
  });

  it("strictly rejects unknown, duplicate and malformed query parameters before any database read", async () => {
    const fake = setupCatalogueFake();
    const badQueries = [
      "userId=someone",
      "role=admin",
      "q=a&q=b",
      "lat=18.5",
      "lng=73.8",
      "pageSize=21",
      "diet=vegan",
      "minPriceInr=200&maxPriceInr=100",
      "vegetarianOnly=yes",
      "excludeAllergens=",
    ];
    for (const query of badQueries) {
      const response = await GET(searchRequest(query, { token: fake.token }));
      expect(response.status, query).toBe(400);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const body = (await response.json()) as { error: { code: string; details?: unknown[] } };
      expect(body.error.code, query).toBe("validation_error");
      expect(body.error.details?.length, query).toBeGreaterThan(0);
    }
    expect(catalogueCalls(fake)).toEqual([]);
  });

  it("distinguishes missing profile, incomplete preferences and no matches", async () => {
    const fake = setupCatalogueFake();

    fake.profile.city = null;
    const incomplete = await GET(searchRequest("", { token: fake.token }));
    expect(incomplete.status).toBe(400);
    const incompleteBody = (await incomplete.json()) as {
      error: { code: string; message: string; details: { path: string }[] };
    };
    expect(incompleteBody.error.code).toBe("profile_incomplete");
    expect(incompleteBody.error.message).toContain("city");
    expect(incompleteBody.error.details.map((detail) => detail.path)).toContain("city");

    fake.profile.city = "Atlantis";
    const noMatches = await GET(searchRequest("", { token: fake.token }));
    expect(noMatches.status).toBe(200);
    const noMatchesBody = (await noMatches.json()) as {
      results: unknown[];
      destination: unknown;
      page: { total: number };
    };
    expect(noMatchesBody.results).toEqual([]);
    expect(noMatchesBody.destination).toBeNull();
    expect(noMatchesBody.page.total).toBe(0);

    fake.fake.state.profiles.delete(fake.userId);
    const missing = await GET(searchRequest("", { token: fake.token }));
    expect(missing.status).toBe(404);
    const missingBody = (await missing.json()) as { error: { code: string } };
    expect(missingBody.error.code).toBe("profile_not_found");
  });

  it("maps catalogue outages to a sanitized 503", async () => {
    const fake = setupCatalogueFake({
      supabase: {
        overrides: {
          restaurantSelect: () =>
            Response.json(
              { code: "u", message: "Provider diagnostic: database outage details" },
              { status: 500 },
            ),
        },
      },
    });
    const response = await GET(searchRequest("", { token: fake.token }));
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const text = await response.text();
    expect(text).toContain("catalogue_unavailable");
    expect(text).not.toContain("Provider diagnostic");
    expect(text).not.toContain("outage details");
  });

  it("returns 503 for malformed catalogue rows instead of serving unsafe data", async () => {
    const fake = setupCatalogueFake({
      supabase: {
        overrides: {
          dishSelect: () =>
            Response.json([
              {
                id: "D9",
                restaurant_id: "R101",
                name: "Bad",
                veg_type: "meat",
                jain_friendly: false,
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
    const response = await GET(searchRequest("", { token: fake.token }));
    expect(response.status).toBe(503);
  });
});
