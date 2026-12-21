import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createRouteClient: vi.fn() }));
import { createRouteClient } from "@/lib/supabase/server";
import { FAKE_PUBLISHABLE_KEY, FAKE_SUPABASE_URL } from "@/test/fake-supabase";
import { fakeClientForToken, setupCatalogueFake } from "@/test/catalogue-fixture";
import { authenticateCatalogueRequest } from "./request-auth";

function request(headers: Record<string, string> = {}) {
  return new Request("https://twiggy.example/api/restaurants", { headers });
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

describe("catalogue request authentication", () => {
  it("uses the bearer path when Authorization is present and never touches cookies", async () => {
    const fake = setupCatalogueFake();
    const result = await authenticateCatalogueRequest(
      request({ authorization: `Bearer ${fake.token}`, cookie: "sb-access-token=ignored" }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.user.id).toBe(fake.userId);
    }
    expect(createRouteClient).not.toHaveBeenCalled();
  });

  it("never falls back to a valid cookie after a malformed bearer header", async () => {
    const fake = setupCatalogueFake();
    vi.mocked(createRouteClient).mockResolvedValue(fakeClientForToken(fake.fake, fake.token));
    for (const header of ["Basic abc", "Bearer", "Bearer bad token"]) {
      const result = await authenticateCatalogueRequest(
        request({ authorization: header, cookie: "sb-access-token=valid" }),
      );
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.response.status).toBe(401);
        expect(result.response.headers.get("cache-control")).toBe("no-store");
        expect(await result.response.text()).not.toContain("Provider diagnostic");
      }
    }
    expect(createRouteClient).not.toHaveBeenCalled();
  });

  it("rejects an invalid bearer even when a valid cookie client is available", async () => {
    const fake = setupCatalogueFake();
    vi.mocked(createRouteClient).mockResolvedValue(fakeClientForToken(fake.fake, fake.token));
    const result = await authenticateCatalogueRequest(
      request({ authorization: "Bearer wrong-token", cookie: "sb-access-token=valid" }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(401);
    }
    expect(createRouteClient).not.toHaveBeenCalled();
  });

  it("uses the verified cookie client when no Authorization header is sent", async () => {
    const fake = setupCatalogueFake();
    const cookieClient = fakeClientForToken(fake.fake, fake.token);
    vi.mocked(createRouteClient).mockResolvedValue(cookieClient as never);

    const result = await authenticateCatalogueRequest(request({ cookie: "sb-access-token=valid" }));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.user).toEqual({ id: fake.userId, email: "catalogue@example.test" });
      expect(result.supabase).toBe(cookieClient);
    }
    expect(createRouteClient).toHaveBeenCalledTimes(1);
  });

  it("maps missing cookie configuration to a safe 503 and auth throttling to 429", async () => {
    const fake = setupCatalogueFake();
    vi.mocked(createRouteClient).mockRejectedValue(new Error("Check the Supabase project URL secret detail"));
    const configFailure = await authenticateCatalogueRequest(request());
    expect(configFailure.ok).toBe(false);
    if (!configFailure.ok) {
      expect(configFailure.response.status).toBe(503);
      const text = await configFailure.response.text();
      expect(text).toContain("auth_unavailable");
      expect(text).not.toContain("secret detail");
    }

    vi.mocked(createRouteClient).mockResolvedValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: { status: 429 } }),
      },
    } as never);
    const throttled = await authenticateCatalogueRequest(request());
    expect(throttled.ok).toBe(false);
    if (!throttled.ok) {
      expect(throttled.response.status).toBe(429);
    }

    vi.mocked(createRouteClient).mockResolvedValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: { status: 401 } }),
      },
    } as never);
    const anonymous = await authenticateCatalogueRequest(request());
    expect(anonymous.ok).toBe(false);
    if (!anonymous.ok) {
      expect(anonymous.response.status).toBe(401);
    }
    expect(FAKE_PUBLISHABLE_KEY).toMatch(/^sb_publishable_/);
    expect(FAKE_SUPABASE_URL).toContain("test.supabase.co");
    expect(fake.token.length).toBeGreaterThan(0);
  });
});
