import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FAKE_PUBLISHABLE_KEY,
  FAKE_SECRET_KEY,
  FAKE_SUPABASE_URL,
  createFakeSupabase,
  type FakeSupabaseOptions,
} from "@/test/fake-supabase";
import { POST } from "./route";

vi.mock("server-only", () => ({}));

const OTHER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const VALID_BODY = { diet: "veg", allergens: ["Peanut"], city: " Pune ", budget: 500 };

let logs: string[] = [];

function request(
  body: unknown,
  headers: Record<string, string> = {},
  rawBody?: string,
) {
  return new Request("https://twiggy.example/api/eval/token", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: rawBody ?? JSON.stringify(body),
  });
}

function setupFake(options: FakeSupabaseOptions = {}) {
  const fake = createFakeSupabase(options);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", FAKE_SUPABASE_URL);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", FAKE_PUBLISHABLE_KEY);
  vi.stubEnv("SUPABASE_SECRET_KEY", FAKE_SECRET_KEY);
  vi.stubGlobal("fetch", fake.fetch);
  return fake;
}

function captureLogs() {
  logs = [];
  const capture = (...args: unknown[]) => {
    logs.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "));
  };
  vi.spyOn(console, "log").mockImplementation(capture);
  vi.spyOn(console, "warn").mockImplementation(capture);
  vi.spyOn(console, "error").mockImplementation(capture);
}

beforeEach(() => {
  captureLogs();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /api/eval/token contract", () => {
  it("returns one token field on success with no cookie, email or internal id", async () => {
    const fake = setupFake();
    const response = await POST(request(VALID_BODY));
    const text = await response.text();
    const body = JSON.parse(text) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(Object.keys(body)).toEqual(["token"]);
    expect(typeof body.token).toBe("string");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("set-cookie")).toBeNull();

    expect(fake.state.users.size).toBe(1);
    const user = [...fake.state.users.values()][0];
    expect(body.token).toBe([...fake.state.tokens.keys()][0]);
    expect(fake.state.tokens.get(body.token as string)?.userId).toBe(user.id);
    expect(user.email).toMatch(/^eval-[0-9a-f-]+@eval\.example\.test$/);
    expect(user.email).not.toContain("Pune");
    expect(user.email).not.toContain("veg");
    expect(user.app_metadata).toEqual({ twiggy_eval: true, twiggy_role: "evaluation" });
    expect(user.email_confirmed_at).toBeTruthy();

    const createCall = fake.state.calls.find((call) => call.path === "/auth/v1/admin/users");
    const createBody = createCall?.body as Record<string, unknown>;
    expect(createBody.email_confirm).toBe(true);
    expect(typeof createBody.password).toBe("string");
    expect((createBody.password as string).length).toBeGreaterThanOrEqual(32);

    const profile = fake.state.profiles.get(user.id);
    expect(profile).toMatchObject({
      id: user.id,
      city: "Pune",
      address: null,
      diet: "veg",
      allergens: ["peanut"],
      default_budget_inr: 500,
    });

    expect(text).not.toContain(user.email);
    expect(text).not.toContain(user.id);
    expect(text).not.toContain(createBody.password as string);
    expect(text).not.toContain("fake-refresh-token-must-not-leak");
    expect(text).not.toContain(FAKE_SECRET_KEY);
    expect(logs.join("\n")).not.toContain(user.email);
    expect(logs.join("\n")).not.toContain(createBody.password as string);
    expect(logs.join("\n")).not.toContain(body.token as string);
  });

  it.each(["veg", "jain", "eggetarian", "nonveg"] as const)(
    "accepts diet %s and stores it",
    async (diet) => {
      const fake = setupFake();
      const response = await POST(request({ ...VALID_BODY, diet }));
      expect(response.status).toBe(200);
      expect(fake.state.users.size).toBe(1);
      const userId = [...fake.state.users.keys()][0];
      expect(fake.state.profiles.get(userId)?.diet).toBe(diet);
    },
  );

  it("reuses normalization and maps budget to defaultBudgetInr without an address", async () => {
    const fake = setupFake();
    const response = await POST(
      request({
        diet: "jain",
        allergens: [" Nuts ", "dairy", "nuts", "Dairy"],
        city: "  Mumbai  ",
        budget: 750,
      }),
    );
    expect(response.status).toBe(200);
    const userId = [...fake.state.users.keys()][0];
    expect(fake.state.profiles.get(userId)).toMatchObject({
      city: "Mumbai",
      address: null,
      diet: "jain",
      allergens: ["dairy", "nuts"],
      default_budget_inr: 750,
    });
  });

  it("creates a fresh isolated user for duplicate profile submissions", async () => {
    const fake = setupFake();
    const first = await POST(request(VALID_BODY));
    const second = await POST(request(VALID_BODY));
    const firstBody = (await first.json()) as { token: string };
    const secondBody = (await second.json()) as { token: string };

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(firstBody.token).not.toBe(secondBody.token);
    expect(fake.state.users.size).toBe(2);
    const emails = [...fake.state.users.values()].map((user) => user.email);
    expect(new Set(emails).size).toBe(2);
    for (const [token, record] of fake.state.tokens) {
      expect(fake.state.profiles.get(record.userId)?.id).toBe(record.userId);
      expect(record.userId).toBeTruthy();
      expect(token).toBeTruthy();
    }
  });

  it("keeps simultaneous requests on separate users and sessions", async () => {
    const fake = setupFake();
    const responses = await Promise.all([
      POST(request({ ...VALID_BODY, city: "Pune" })),
      POST(request({ ...VALID_BODY, city: "Pune" })),
      POST(request({ ...VALID_BODY, city: "Pune" })),
    ]);
    const bodies = await Promise.all(
      responses.map(async (response) => (await response.json()) as { token: string }),
    );
    expect(responses.every((response) => response.status === 200)).toBe(true);
    expect(new Set(bodies.map((body) => body.token)).size).toBe(3);
    expect(fake.state.users.size).toBe(3);

    const tokenUsers = new Set<string>();
    for (const body of bodies) {
      const record = fake.state.tokens.get(body.token);
      expect(record).toBeDefined();
      if (record) tokenUsers.add(record.userId);
    }
    expect(tokenUsers.size).toBe(3);
    for (const userId of tokenUsers) {
      expect(fake.state.profiles.get(userId)?.city).toBe("Pune");
    }
  });
});

describe("validation before provisioning", () => {
  it.each([
    ["malformed JSON", "{", {}, 400],
    ["unsupported content type", VALID_BODY, { "content-type": "text/plain" }, 415],
    ["invalid diet", { ...VALID_BODY, diet: "vegan" }, {}, 400],
    ["missing all fields", {}, {}, 400],
    ["unexpected id", { ...VALID_BODY, id: OTHER_ID }, {}, 400],
    ["unexpected role", { ...VALID_BODY, role: "admin" }, {}, 400],
    ["unexpected userId", { ...VALID_BODY, userId: OTHER_ID }, {}, 400],
    ["unexpected email", { ...VALID_BODY, email: "fake@example.test" }, {}, 400],
    ["unexpected password", { ...VALID_BODY, password: "fake-password-123" }, {}, 400],
    ["unexpected credentials", { ...VALID_BODY, credentials: {} }, {}, 400],
    ["invalid budget string", { ...VALID_BODY, budget: "500" }, {}, 400],
    ["invalid budget fraction", { ...VALID_BODY, budget: 1.5 }, {}, 400],
    ["invalid budget zero", { ...VALID_BODY, budget: 0 }, {}, 400],
    ["invalid budget negative", { ...VALID_BODY, budget: -5 }, {}, 400],
    ["invalid budget too large", { ...VALID_BODY, budget: 100_001 }, {}, 400],
    ["empty city", { ...VALID_BODY, city: "   " }, {}, 400],
    ["blank allergen", { ...VALID_BODY, allergens: ["  "] }, {}, 400],
    ["too many allergens", { ...VALID_BODY, allergens: Array.from({ length: 21 }, (_, i) => `a-${i}`) }, {}, 400],
    ["oversized body", { ...VALID_BODY, city: "a".repeat(20_000) }, {}, 413],
  ] as const)("rejects %s with zero admin calls", async (_name, body, headers, status) => {
    const fake = setupFake();
    const response = await POST(request(body, headers, body === "{" ? "{" : undefined));
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(fake.state.calls).toHaveLength(0);
    expect(fake.state.adminCreateCount).toBe(0);
    expect(fake.state.users.size).toBe(0);
  });

  it("rejects a body missing one required field", async () => {
    const fake = setupFake();
    const response = await POST(request({ diet: "veg", allergens: [], city: "Pune" }));
    expect(response.status).toBe(400);
    expect(fake.state.calls).toHaveLength(0);
  });
});

describe("configuration and provider failures", () => {
  it("returns 503 for missing configuration and makes no request", async () => {
    const fake = setupFake();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    const response = await POST(request(VALID_BODY));
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(response.status).toBe(503);
    expect(body.error.code).toBe("eval_not_configured");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(fake.state.calls).toHaveLength(0);
    expect(JSON.stringify(body)).not.toContain(FAKE_SECRET_KEY);
  });

  it("returns 503 when only the secret key is missing", async () => {
    const fake = setupFake();
    vi.stubEnv("SUPABASE_SECRET_KEY", "");
    const response = await POST(request(VALID_BODY));
    expect(response.status).toBe(503);
    expect(fake.state.calls).toHaveLength(0);
  });

  it("preserves a safe Retry-After on admin throttling", async () => {
    const fake = setupFake({
      overrides: {
        adminCreate: () =>
          Response.json(
            { code: "over_request_rate_limit", message: "Provider diagnostic: throttle secret" },
            { status: 429, headers: { "retry-after": "5" } },
          ),
      },
    });
    const response = await POST(request(VALID_BODY));
    const text = await response.text();
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("5");
    expect(JSON.parse(text)).toEqual({
      error: { code: "rate_limited", message: "Too many requests. Try again later." },
    });
    expect(text).not.toContain("Provider diagnostic");
    expect(fake.state.adminDeleteCount).toBe(0);
    expect(logs.join("\n")).not.toContain("Provider diagnostic");
  });

  it("returns 503 on admin provider failure without cleanup or retry", async () => {
    const fake = setupFake({
      overrides: {
        adminCreate: () =>
          Response.json(
            { code: "unexpected_failure", message: "Provider diagnostic: upstream secret" },
            { status: 500 },
          ),
      },
    });
    const unrelated = fake.addUser({ email: "keep@example.test" });
    const response = await POST(request(VALID_BODY));
    const text = await response.text();
    expect(response.status).toBe(503);
    expect(JSON.parse(text)).toEqual({
      error: { code: "eval_unavailable", message: "Evaluation access is not available. Try again." },
    });
    expect(text).not.toContain("Provider diagnostic");
    expect(fake.state.adminCreateCount).toBe(0);
    expect(fake.state.adminDeleteCount).toBe(0);
    expect(fake.state.deletedUserIds).toEqual([]);
    expect(fake.state.users.has(unrelated.id)).toBe(true);
    expect(logs.join("\n")).not.toContain("Provider diagnostic");
    expect(logs.join("\n")).not.toContain("upstream secret");
  });
});

describe("partial failure cleanup", () => {
  it("cleans up only the new user after a failed sign-in", async () => {
    const fake = setupFake({
      overrides: {
        signIn: () =>
          Response.json(
            { code: "invalid_credentials", message: "Provider diagnostic: sign-in failed" },
            { status: 400 },
          ),
      },
    });
    const unrelated = fake.addUser({ email: "keep@example.test" });
    const response = await POST(request(VALID_BODY));
    const text = await response.text();
    expect(response.status).toBe(503);
    expect(text).not.toContain("Provider diagnostic");
    expect(fake.state.users.size).toBe(1);
    expect(fake.state.users.has(unrelated.id)).toBe(true);
    expect(fake.state.profiles.has(unrelated.id)).toBe(true);
    expect(fake.state.deletedUserIds).toHaveLength(1);
    expect(fake.state.deletedUserIds[0]).not.toBe(unrelated.id);
    expect(fake.state.calls.some((call) => call.path.endsWith(`/admin/users/${unrelated.id}`))).toBe(
      false,
    );
    expect(logs.join("\n")).not.toContain("Provider diagnostic");
  });

  it("cleans up and keeps Retry-After when sign-in is throttled", async () => {
    const fake = setupFake({
      overrides: {
        signIn: () =>
          Response.json(
            { code: "over_request_rate_limit", message: "Provider diagnostic: throttled" },
            { status: 429, headers: { "retry-after": "12" } },
          ),
      },
    });
    const unrelated = fake.addUser({ email: "keep@example.test" });
    const response = await POST(request(VALID_BODY));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("12");
    expect(fake.state.users.size).toBe(1);
    expect(fake.state.users.has(unrelated.id)).toBe(true);
    expect(fake.state.deletedUserIds).toHaveLength(1);
    expect(fake.state.deletedUserIds[0]).not.toBe(unrelated.id);
    expect(await response.text()).not.toContain("Provider diagnostic");
  });

  it("cleans up on a sign-in provider error", async () => {
    const fake = setupFake({
      overrides: {
        signIn: () =>
          Response.json(
            { code: "unexpected_failure", message: "Provider diagnostic: auth outage" },
            { status: 500 },
          ),
      },
    });
    const response = await POST(request(VALID_BODY));
    expect(response.status).toBe(503);
    expect(fake.state.deletedUserIds).toHaveLength(1);
    expect(await response.text()).not.toContain("Provider diagnostic");
  });

  it("rejects and cleans up when the signed-in identity does not match the created user", async () => {
    const fake = setupFake({
      overrides: {
        signIn: () =>
          Response.json({
            access_token: "mismatched-access-token",
            token_type: "bearer",
            expires_in: 3600,
            refresh_token: "fake-refresh",
            user: { id: OTHER_ID, email: "other@example.test" },
          }),
      },
    });
    const unrelated = fake.addUser({ email: "keep@example.test" });
    const response = await POST(request(VALID_BODY));
    const text = await response.text();
    expect(response.status).toBe(503);
    expect(text).not.toContain("mismatched-access-token");
    expect(fake.state.deletedUserIds).toHaveLength(1);
    expect(fake.state.deletedUserIds[0]).not.toBe(unrelated.id);
    expect(fake.state.users.has(unrelated.id)).toBe(true);
    expect(fake.state.users.size).toBe(1);
  });

  it("preserves a profile write throttle through account cleanup", async () => {
    const fake = setupFake({
      overrides: {
        profileUpsert: () => Response.json(
          { message: "slow down" }, { status: 429, headers: { "retry-after": "10" } },
        ),
      },
    });
    const response = await POST(request(VALID_BODY));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("10");
    expect(fake.state.deletedUserIds).toHaveLength(1);
  });

  it("cleans up after a failed profile write", async () => {
    const fake = setupFake({
      overrides: {
        profileUpsert: () =>
          Response.json(
            { code: "42501", message: "Provider diagnostic: profile write blocked" },
            { status: 403 },
          ),
      },
    });
    const unrelated = fake.addUser({ email: "keep@example.test" });
    const response = await POST(request(VALID_BODY));
    const text = await response.text();
    expect(response.status).toBe(503);
    expect(text).not.toContain("Provider diagnostic");
    expect(fake.state.users.size).toBe(1);
    expect(fake.state.users.has(unrelated.id)).toBe(true);
    expect(fake.state.deletedUserIds).toHaveLength(1);
    expect(fake.state.deletedUserIds[0]).not.toBe(unrelated.id);
    expect(logs.join("\n")).not.toContain("Provider diagnostic");
  });

  it("does not return a token when the saved profile does not match", async () => {
    const fake = setupFake({
      overrides: {
        profileUpsert: () =>
          Response.json({
            id: OTHER_ID,
            city: "Wrong",
            address: null,
            diet: "veg",
            allergens: ["peanut"],
            default_budget_inr: 500,
            updated_at: new Date().toISOString(),
          }),
      },
    });
    const unrelated = fake.addUser({ email: "keep@example.test" });
    const response = await POST(request(VALID_BODY));
    const text = await response.text();
    expect(response.status).toBe(503);
    expect(text).not.toContain("token");
    expect(fake.state.deletedUserIds).toHaveLength(1);
    expect(fake.state.deletedUserIds[0]).not.toBe(unrelated.id);
    expect(fake.state.users.has(unrelated.id)).toBe(true);
  });

  it("keeps the original failure when cleanup also fails and exposes no details", async () => {
    const fake = setupFake({
      overrides: {
        signIn: () =>
          Response.json(
            { code: "invalid_credentials", message: "Provider diagnostic: sign-in failed" },
            { status: 400 },
          ),
        adminDelete: () =>
          Response.json(
            { code: "unexpected_failure", message: "Provider diagnostic: delete failed" },
            { status: 500 },
          ),
      },
    });
    const unrelated = fake.addUser({ email: "keep@example.test" });
    const response = await POST(request(VALID_BODY));
    const text = await response.text();
    expect(response.status).toBe(503);
    expect(JSON.parse(text)).toEqual({
      error: { code: "eval_unavailable", message: "Evaluation access is not available. Try again." },
    });
    expect(text).not.toContain("Provider diagnostic");
    expect(fake.state.adminDeleteCount).toBe(1);
    expect(fake.state.deletedUserIds).toEqual([]);
    expect(fake.state.users.has(unrelated.id)).toBe(true);
    const deleteCalls = fake.state.calls.filter(
      (call) => call.method === "DELETE" && call.path.startsWith("/auth/v1/admin/users/"),
    );
    expect(deleteCalls).toHaveLength(1);
    expect(deleteCalls[0].path).not.toContain(unrelated.id);
    expect(logs.join("\n")).not.toContain("Provider diagnostic");
    expect(logs.join("\n")).not.toContain("delete failed");
    expect(logs.join("\n")).toContain("cleanup failed");
  });
});
