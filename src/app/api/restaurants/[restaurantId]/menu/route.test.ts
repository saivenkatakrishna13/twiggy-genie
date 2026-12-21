import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createRouteClient: vi.fn() }));
import { createRouteClient } from "@/lib/supabase/server";
import { fakeClientForToken, setupCatalogueFake, type CatalogueFake } from "@/test/catalogue-fixture";
import { GET } from "./route";

function menuRequest(
  restaurantId: string,
  query = "",
  options: { token?: string; headers?: Record<string, string> } = {},
) {
  const headers = new Headers(options.headers);
  if (options.token) {
    headers.set("authorization", `Bearer ${options.token}`);
  }
  const url = `https://twiggy.example/api/restaurants/${restaurantId}/menu${query ? `?${query}` : ""}`;
  return {
    request: new Request(url, { headers }),
    context: { params: Promise.resolve({ restaurantId }) },
  };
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

describe("GET /api/restaurants/[restaurantId]/menu", () => {
  it("awaits params and returns eligible dishes with no-store headers", async () => {
    const fake = setupCatalogueFake();
    const { request, context } = menuRequest("R101", "", { token: fake.token });
    const response = await GET(request, context);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as {
      status: string;
      orderable: boolean;
      dishes: { id: string; restaurantId: string }[];
      page: { total: number; pageSize: number };
      destination: { source: string; approximate: boolean };
    };
    expect(body.status).toBe("open");
    expect(body.orderable).toBe(true);
    expect(body.dishes.map((d) => d.id)).toEqual(["D2001", "D2004", "D2005"]);
    expect(body.dishes.every((d) => d.restaurantId === "R101")).toBe(true);
    expect(body.page.pageSize).toBe(25);
    expect(body.destination).toMatchObject({ source: "city_centroid", approximate: true });
    expect(JSON.stringify(body)).not.toContain("description");

    for (const call of catalogueCalls(fake)) {
      expect(call.headers.get("authorization")).toBe(`Bearer ${fake.token}`);
      expect(call.search).not.toContain("description");
    }
  });

  it("shows a clear closed status for a known closed restaurant", async () => {
    const fake = setupCatalogueFake();
    const { request, context } = menuRequest("R103", "", { token: fake.token });
    const response = await GET(request, context);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      status: string;
      orderable: boolean;
      message: string;
      restaurant: { id: string; isOpen: boolean };
    };
    expect(body.status).toBe("closed");
    expect(body.orderable).toBe(false);
    expect(body.message.toLowerCase()).toContain("closed");
    expect(body.restaurant).toMatchObject({ id: "R103", isOpen: false });
  });

  it("supports the cookie path and rejects malformed bearer without falling back to cookies", async () => {
    const fake = setupCatalogueFake();
    vi.mocked(createRouteClient).mockResolvedValue(fakeClientForToken(fake.fake, fake.token));

    const cookieCall = menuRequest("R103", "", { headers: { cookie: "sb-access-token=valid" } });
    const cookieResponse = await GET(cookieCall.request, cookieCall.context);
    expect(cookieResponse.status).toBe(200);
    expect(createRouteClient).toHaveBeenCalledTimes(1);

    vi.mocked(createRouteClient).mockClear();
    const badBearer = menuRequest("R103", "", {
      headers: { authorization: "Basic abc", cookie: "sb-access-token=valid" },
    });
    const badResponse = await GET(badBearer.request, badBearer.context);
    expect(badResponse.status).toBe(401);
    expect(badResponse.headers.get("cache-control")).toBe("no-store");
    expect(createRouteClient).not.toHaveBeenCalled();
  });

  it("returns 401 without credentials", async () => {
    const fake = setupCatalogueFake();
    vi.mocked(createRouteClient).mockResolvedValue(
      fakeClientForToken(fake.fake, "not-a-valid-token"),
    );
    const { request, context } = menuRequest("R101");
    const response = await GET(request, context);
    expect(response.status).toBe(401);
    expect(catalogueCalls(fake)).toEqual([]);
  });

  it("returns 404 for unknown or malformed restaurant IDs and strict 400 for bad queries", async () => {
    const fake = setupCatalogueFake();
    for (const id of ["R999", "bad id", "x".repeat(33)]) {
      const { request, context } = menuRequest(id, "", { token: fake.token });
      const response = await GET(request, context);
      expect(response.status, id).toBe(404);
      const body = (await response.json()) as { error: { code: string } };
      expect(body.error.code).toBe("restaurant_not_found");
    }

    fake.fake.state.calls.length = 0;
    for (const query of ["cuisine=South", "lat=18.5", "userId=x", "pageSize=51"]) {
      const { request, context } = menuRequest("R101", query, { token: fake.token });
      const response = await GET(request, context);
      expect(response.status, query).toBe(400);
      const body = (await response.json()) as { error: { code: string } };
      expect(body.error.code).toBe("validation_error");
    }
    expect(catalogueCalls(fake)).toEqual([]);
  });

  it("distinguishes missing profile, incomplete city and city reference errors", async () => {
    const fake = setupCatalogueFake();
    fake.profile.city = null;
    const noCity = menuRequest("R101", "", { token: fake.token });
    const incomplete = await GET(noCity.request, noCity.context);
    expect(incomplete.status).toBe(400);
    const incompleteBody = (await incomplete.json()) as { error: { code: string } };
    expect(incompleteBody.error.code).toBe("profile_incomplete");

    const withCoords = menuRequest("R101", "lat=0&lng=0", { token: fake.token });
    const coordsResponse = await GET(withCoords.request, withCoords.context);
    expect(coordsResponse.status).toBe(200);
    const coordsBody = (await coordsResponse.json()) as {
      destination: { source: string; approximate: boolean; lat: number; lng: number };
    };
    expect(coordsBody.destination).toEqual({
      source: "coordinates",
      approximate: false,
      lat: 0,
      lng: 0,
    });

    fake.profile.city = "Atlantis";
    const unknownCity = menuRequest("R101", "", { token: fake.token });
    const unknownCityResponse = await GET(unknownCity.request, unknownCity.context);
    expect(unknownCityResponse.status).toBe(400);
    const unknownCityBody = (await unknownCityResponse.json()) as { error: { code: string } };
    expect(unknownCityBody.error.code).toBe("city_reference_unavailable");

    fake.fake.state.profiles.delete(fake.userId);
    const missingProfile = menuRequest("R101", "", { token: fake.token });
    const missingProfileResponse = await GET(missingProfile.request, missingProfile.context);
    expect(missingProfileResponse.status).toBe(404);
    const missingProfileBody = (await missingProfileResponse.json()) as { error: { code: string } };
    expect(missingProfileBody.error.code).toBe("profile_not_found");
  });

  it("maps provider outages to a sanitized 503", async () => {
    const fake = setupCatalogueFake({
      supabase: {
        overrides: {
          dishSelect: () =>
            Response.json(
              { code: "u", message: "Provider diagnostic: dish table outage" },
              { status: 500 },
            ),
        },
      },
    });
    const { request, context } = menuRequest("R101", "", { token: fake.token });
    const response = await GET(request, context);
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const text = await response.text();
    expect(text).toContain("catalogue_unavailable");
    expect(text).not.toContain("Provider diagnostic");
  });
});
