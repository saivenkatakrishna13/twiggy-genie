import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FAKE_PUBLISHABLE_KEY,
  FAKE_SECRET_KEY,
  FAKE_SUPABASE_URL,
  createFakeSupabase,
  type FakeSupabaseOptions,
} from "@/test/fake-supabase";
import { parseBearerToken, requireBearer } from "./bearer";
import { readProfile } from "@/lib/profile/store";

vi.mock("server-only", () => ({}));

function bearerRequest(token: string, extraHeaders: Record<string, string> = {}) {
  return new Request("https://twiggy.example/mcp", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, ...extraHeaders },
  });
}

function setupFake(options: FakeSupabaseOptions = {}) {
  const fake = createFakeSupabase(options);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", FAKE_SUPABASE_URL);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", FAKE_PUBLISHABLE_KEY);
  vi.stubEnv("SUPABASE_SECRET_KEY", "");
  vi.stubGlobal("fetch", fake.fetch);
  return fake;
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("parseBearerToken", () => {
  it("accepts a valid scheme case-insensitively", () => {
    expect(parseBearerToken(bearerRequest("abc.def-123"))).toEqual({
      ok: true,
      token: "abc.def-123",
    });
    expect(
      parseBearerToken(
        new Request("https://twiggy.example/mcp", {
          headers: { authorization: "bEaReR abc.def-123" },
        }),
      ),
    ).toEqual({ ok: true, token: "abc.def-123" });
  });

  it.each([
    ["missing", {}],
    ["blank", { authorization: "Bearer " }],
    ["wrong scheme", { authorization: "Basic abc" }],
    ["missing scheme", { authorization: "abc" }],
    ["extra segment", { authorization: "Bearer a b" }],
    ["comma list", { authorization: "Bearer a, Bearer b" }],
    ["tab separator token", { authorization: "Bearer a\tb" }],
    ["unexpected character", { authorization: "Bearer a$b" }],
  ])("rejects %s", (_name, headers) => {
    const request = new Request("https://twiggy.example/mcp", { headers });
    expect(parseBearerToken(request)).toEqual({ ok: false });
  });

  it("rejects duplicate Authorization headers", () => {
    const headers = new Headers();
    headers.append("authorization", "Bearer one");
    headers.append("authorization", "Bearer two");
    const request = new Request("https://twiggy.example/mcp", { headers });
    expect(parseBearerToken(request)).toEqual({ ok: false });
  });
});

describe("requireBearer authentication", () => {
  it("verifies a token with Supabase Auth and scopes database queries to it", async () => {
    const fake = setupFake();
    const user = fake.addUser({ email: "user@example.test" });
    fake.state.tokens.set("token-a", { userId: user.id, expiresAt: Date.now() + 60_000 });

    const result = await requireBearer(bearerRequest("token-a"));
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.user).toEqual({ id: user.id, email: "user@example.test" });
    const verifyCall = fake.state.calls.find((call) => call.path === "/auth/v1/user");
    expect(verifyCall?.headers.get("authorization")).toBe("Bearer token-a");
    expect(verifyCall?.headers.get("apikey")).toBe(FAKE_PUBLISHABLE_KEY);

    const profile = await readProfile(result.supabase, user.id);
    expect(profile.ok).toBe(true);

    const profileCall = fake.state.calls.find((call) => call.path === "/rest/v1/profiles");
    expect(profileCall?.headers.get("authorization")).toBe("Bearer token-a");
    expect(profileCall?.headers.get("apikey")).toBe(FAKE_PUBLISHABLE_KEY);
    expect(profileCall?.headers.get("authorization")).not.toContain(FAKE_SECRET_KEY);
  });

  it("does not use an admin client or secret key for authentication", async () => {
    const fake = setupFake();
    const user = fake.addUser();
    fake.state.tokens.set("token-a", { userId: user.id, expiresAt: Date.now() + 60_000 });

    const result = await requireBearer(bearerRequest("token-a"));
    expect(result.ok).toBe(true);
    expect(fake.state.calls.some((call) => call.path.startsWith("/auth/v1/admin"))).toBe(false);
    for (const call of fake.state.calls) {
      const headers = JSON.stringify([...call.headers.entries()]);
      expect(headers).not.toContain(FAKE_SECRET_KEY);
    }
  });

  it("returns 401 with a Bearer challenge when the header is missing", async () => {
    const fake = setupFake();
    const response = await requireBearer(
      new Request("https://twiggy.example/mcp", {
        headers: { cookie: "sb-access-token=token-a" },
      }),
    );
    expect(response.ok).toBe(false);
    if (!response.ok) {
      expect(response.response.status).toBe(401);
      expect(response.response.headers.get("www-authenticate")).toContain("Bearer");
      expect(response.response.headers.get("cache-control")).toBe("no-store");
      const body = (await response.response.json()) as { error: { code: string } };
      expect(body.error.code).toBe("unauthenticated");
    }
    expect(fake.state.calls).toHaveLength(0);
  });

  it("never accepts a token from a query parameter or falls back to a cookie", async () => {
    const fake = setupFake();
    const user = fake.addUser();
    fake.state.tokens.set("query-token", { userId: user.id, expiresAt: Date.now() + 60_000 });

    const queryOnly = await requireBearer(
      new Request("https://twiggy.example/mcp?access_token=query-token"),
    );
    expect(queryOnly.ok).toBe(false);
    if (!queryOnly.ok) expect(queryOnly.response.status).toBe(401);

    const cookieWithBadBearer = await requireBearer(
      new Request("https://twiggy.example/mcp", {
        headers: {
          authorization: "Basic query-token",
          cookie: "sb-access-token=query-token",
        },
      }),
    );
    expect(cookieWithBadBearer.ok).toBe(false);
    if (!cookieWithBadBearer.ok) expect(cookieWithBadBearer.response.status).toBe(401);
    expect(fake.state.calls).toHaveLength(0);
  });

  it.each([
    ["invalid", "missing-token"],
    ["malformed", "not a token"],
  ])("rejects a %s token without leaking provider text", async (_name, token) => {
    const fake = setupFake();
    fake.addUser();
    const response = await requireBearer(bearerRequest(token));
    expect(response.ok).toBe(false);
    if (!response.ok) {
      expect(response.response.status).toBe(401);
      expect(response.response.headers.get("www-authenticate")).toContain("Bearer");
      const text = await response.response.text();
      expect(text).not.toContain("Provider diagnostic");
    }
  });

  it("rejects an expired token", async () => {
    const fake = setupFake();
    const user = fake.addUser();
    fake.state.tokens.set("expired-token", {
      userId: user.id,
      expiresAt: Date.now() - 1000,
    });
    const response = await requireBearer(bearerRequest("expired-token"));
    expect(response.ok).toBe(false);
    if (!response.ok) expect(response.response.status).toBe(401);
  });

  it("ignores forged identity headers, cookies and query values", async () => {
    const fake = setupFake();
    const realUser = fake.addUser({ email: "real@example.test" });
    const otherUser = fake.addUser({ email: "other@example.test" });
    fake.state.tokens.set("token-real", {
      userId: realUser.id,
      expiresAt: Date.now() + 60_000,
    });
    fake.state.tokens.set("token-other", {
      userId: otherUser.id,
      expiresAt: Date.now() + 60_000,
    });

    const result = await requireBearer(
      new Request("https://twiggy.example/mcp?user_id=" + otherUser.id, {
        headers: {
          authorization: "Bearer token-real",
          cookie: `sb-access-token=token-other`,
          "x-user-id": otherUser.id,
          "x-supabase-user-id": otherUser.id,
        },
      }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.user).toEqual({ id: realUser.id, email: "real@example.test" });
      expect(result.user.id).not.toBe(otherUser.id);
    }
  });

  it("maps throttling to 429 and keeps a safe Retry-After", async () => {
    const fake = setupFake({
      overrides: {
        verify: () =>
          Response.json(
            { code: "over_request_rate_limit", message: "Provider diagnostic: rate limited" },
            { status: 429, headers: { "retry-after": "9" } },
          ),
      },
    });
    fake.addUser();
    fake.state.tokens.set("token-a", {
      userId: [...fake.state.users.keys()][0],
      expiresAt: Date.now() + 60_000,
    });

    const result = await requireBearer(bearerRequest("token-a"));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(429);
      expect(result.response.headers.get("retry-after")).toBe("9");
      expect(await result.response.text()).not.toContain("Provider diagnostic");
    }
  });

  it("maps upstream outages and network failures to 503", async () => {
    const fake = setupFake({
      overrides: {
        verify: () =>
          Response.json(
            { code: "unexpected_failure", message: "Provider diagnostic: outage details" },
            { status: 503 },
          ),
      },
    });
    const user = fake.addUser();
    fake.state.tokens.set("token-a", { userId: user.id, expiresAt: Date.now() + 60_000 });
    const outage = await requireBearer(bearerRequest("token-a"));
    expect(outage.ok).toBe(false);
    if (!outage.ok) {
      expect(outage.response.status).toBe(503);
      expect(await outage.response.text()).not.toContain("Provider diagnostic");
    }

    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("network secret detail")),
    );
    const network = await requireBearer(bearerRequest("token-a"));
    expect(network.ok).toBe(false);
    if (!network.ok) {
      expect(network.response.status).toBe(503);
      expect(await network.response.text()).not.toContain("network secret detail");
    }
  });

  it("returns 503 when public Supabase configuration is missing", async () => {
    const fake = setupFake();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    const result = await requireBearer(bearerRequest("token-a"));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(503);
      expect(result.response.headers.get("cache-control")).toBe("no-store");
    }
    expect(fake.state.calls).toHaveLength(0);
  });

  it("keeps concurrent bearer sessions separate", async () => {
    const fake = setupFake();
    const userA = fake.addUser({ email: "a@example.test" });
    const userB = fake.addUser({ email: "b@example.test" });
    fake.state.profiles.get(userA.id)!.city = "Pune";
    fake.state.profiles.get(userB.id)!.city = "Delhi";
    fake.state.tokens.set("token-a", { userId: userA.id, expiresAt: Date.now() + 60_000 });
    fake.state.tokens.set("token-b", { userId: userB.id, expiresAt: Date.now() + 60_000 });

    const [resultA, resultB] = await Promise.all([
      requireBearer(bearerRequest("token-a")),
      requireBearer(bearerRequest("token-b")),
    ]);
    expect(resultA.ok && resultB.ok).toBe(true);
    if (!resultA.ok || !resultB.ok) return;

    expect(resultA.user.id).toBe(userA.id);
    expect(resultB.user.id).toBe(userB.id);
    const [profileA, profileB] = await Promise.all([
      readProfile(resultA.supabase, userA.id),
      readProfile(resultB.supabase, userB.id),
    ]);
    expect(profileA.ok && profileB.ok).toBe(true);
    if (!profileA.ok || !profileB.ok) return;
    expect(profileA.data?.city).toBe("Pune");
    expect(profileB.data?.city).toBe("Delhi");

    const profileCalls = fake.state.calls.filter((call) => call.path === "/rest/v1/profiles");
    const authHeaders = profileCalls.map((call) => call.headers.get("authorization"));
    expect(authHeaders).toContain("Bearer token-a");
    expect(authHeaders).toContain("Bearer token-b");
  });
});
