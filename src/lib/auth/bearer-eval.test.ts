import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as createToken } from "@/app/api/eval/token/route";
import { requireBearer } from "@/lib/auth/bearer";
import { readProfile } from "@/lib/profile/store";
import {
  FAKE_PUBLISHABLE_KEY,
  FAKE_SECRET_KEY,
  FAKE_SUPABASE_URL,
  createFakeSupabase,
} from "@/test/fake-supabase";

vi.mock("server-only", () => ({}));

function tokenRequest(body: unknown) {
  return new Request("https://twiggy.example/api/eval/token", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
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

it("flows from token responses through bearer verification to separate scoped profile reads", async () => {
  const fake = createFakeSupabase();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", FAKE_SUPABASE_URL);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", FAKE_PUBLISHABLE_KEY);
  vi.stubEnv("SUPABASE_SECRET_KEY", FAKE_SECRET_KEY);
  vi.stubGlobal("fetch", fake.fetch);

  const [responseA, responseB] = await Promise.all([
    createToken(
      tokenRequest({
        diet: "veg",
        allergens: ["peanut"],
        city: "Pune",
        budget: 500,
      }),
    ),
    createToken(
      tokenRequest({
        diet: "jain",
        allergens: [],
        city: "Delhi",
        budget: 750,
      }),
    ),
  ]);
  expect(responseA.status).toBe(200);
  expect(responseB.status).toBe(200);
  const { token: tokenA } = (await responseA.json()) as { token: string };
  const { token: tokenB } = (await responseB.json()) as { token: string };
  expect(tokenA).not.toBe(tokenB);
  expect(fake.state.users.size).toBe(2);

  const provisioningCalls = fake.state.calls.length;
  const [authA, authB] = await Promise.all([
    requireBearer(
      new Request("https://twiggy.example/mcp", {
        method: "POST",
        headers: { authorization: `Bearer ${tokenA}` },
      }),
    ),
    requireBearer(
      new Request("https://twiggy.example/mcp", {
        method: "POST",
        headers: { authorization: `Bearer ${tokenB}` },
      }),
    ),
  ]);
  expect(authA.ok && authB.ok).toBe(true);
  if (!authA.ok || !authB.ok) return;
  expect(authA.user.id).not.toBe(authB.user.id);

  const [profileA, profileB, crossRead] = await Promise.all([
    readProfile(authA.supabase, authA.user.id),
    readProfile(authB.supabase, authB.user.id),
    readProfile(authA.supabase, authB.user.id),
  ]);
  expect(profileA.ok && profileB.ok && crossRead.ok).toBe(true);
  if (!profileA.ok || !profileB.ok || !crossRead.ok) return;
  expect(profileA.data).toMatchObject({
    id: authA.user.id,
    city: "Pune",
    diet: "veg",
    allergens: ["peanut"],
    defaultBudgetInr: 500,
  });
  expect(profileB.data).toMatchObject({
    id: authB.user.id,
    city: "Delhi",
    diet: "jain",
    allergens: [],
    defaultBudgetInr: 750,
  });
  expect(crossRead.data).toBeNull();

  const postProvisionCalls = fake.state.calls.slice(provisioningCalls);
  expect(postProvisionCalls.some((call) => call.path.startsWith("/auth/v1/admin"))).toBe(false);
  const dbCalls = postProvisionCalls.filter((call) => call.path === "/rest/v1/profiles");
  expect(dbCalls.length).toBeGreaterThanOrEqual(3);
  for (const call of dbCalls) {
    expect(call.headers.get("apikey")).toBe(FAKE_PUBLISHABLE_KEY);
    expect(call.headers.get("apikey")).not.toBe(FAKE_SECRET_KEY);
    const authorization = call.headers.get("authorization");
    expect(authorization === `Bearer ${tokenA}` || authorization === `Bearer ${tokenB}`).toBe(
      true,
    );
    expect(authorization).not.toContain(FAKE_SECRET_KEY);
  }
  const crossReadCall = dbCalls[2];
  expect(crossReadCall.headers.get("authorization")).toBe(`Bearer ${tokenA}`);
});
