import { afterEach, expect, it, vi } from "vitest";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { requireUser } from "@/lib/auth/session";
import { createRouteClient } from "./server";

// Use the actual SSR client. Only the Next cookie jar and remote Auth server are simulated.
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => Array.from(jar, ([name, value]) => ({ name, value })),
    set(name: string, value: string, options: { maxAge?: number }) {
      if (options.maxAge === 0) jar.delete(name);
      else jar.set(name, value);
    },
  }),
}));

afterEach(() => {
  jar.clear();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("persists login, refreshes an expiring cookie, verifies identity and clears logout", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://test.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  const user = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", email: "user@example.test" };
  const session = { user, token_type: "bearer", refresh_token: "fake-refresh", access_token: "fake-access" };
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit) => {
    const url = new URL(input);
    calls.push(url.pathname + url.search);
    if (url.searchParams.get("grant_type") === "password") {
      return Response.json({ ...session, expires_in: 10 });
    }
    if (url.searchParams.get("grant_type") === "refresh_token") {
      return Response.json({ ...session, expires_in: 3600, access_token: "fresh-access" });
    }
    if (url.pathname.endsWith("/user") &&
        new Headers(init.headers).get("authorization") === "Bearer fresh-access") {
      return Response.json(user);
    }
    if (url.pathname.endsWith("/logout")) return new Response(null, { status: 204 });
    return Response.json({ message: "Unexpected request" }, { status: 400 });
  });

  const signedIn = await login(new Request("https://twiggy.example/api/auth/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: user.email, password: "test-password" }),
  }));
  expect(signedIn.status).toBe(200);
  expect(jar.size).toBeGreaterThan(0);
  const result = await requireUser(await createRouteClient());
  expect(calls).toContain("/auth/v1/token?grant_type=refresh_token");
  expect(result).toEqual({ ok: true, user });
  expect((await logout(new Request("https://twiggy.example/api/auth/logout", { method: "POST" }))).status).toBe(204);
  expect(calls).toContain("/auth/v1/logout?scope=local");
  expect(jar.size).toBe(0);
  expect((await requireUser(await createRouteClient())).ok).toBe(false);
});
