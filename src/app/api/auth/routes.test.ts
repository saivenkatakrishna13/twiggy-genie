import { beforeEach, describe, expect, it, vi } from "vitest";
import { createRouteClient } from "@/lib/supabase/server";
import { POST as signup } from "./signup/route";
import { POST as login } from "./login/route";
import { POST as logout } from "./logout/route";

vi.mock("@/lib/supabase/server", () => ({ createRouteClient: vi.fn() }));

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const FAKE_USER = { id: USER_ID, email: "user@example.test" };

function clientWithAuth(auth: unknown) {
  vi.mocked(createRouteClient).mockResolvedValue({ auth } as never);
}

function postRequest(path: string, body: unknown, headers: Record<string, string> = {}, rawBody?: string) {
  return new Request(`https://twiggy.example${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://twiggy.example",
      ...headers,
    },
    body: rawBody ?? JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("POST /api/auth/signup", () => {
  it("returns pending verification when email confirmation is required", async () => {
    const signUp = vi.fn().mockResolvedValue({ data: { user: FAKE_USER, session: null }, error: null });
    clientWithAuth({ signUp });

    const response = await signup(
      postRequest("/api/auth/signup", {
        email: " User@Example.TEST ",
        password: "fake-password-123",
      }),
    );
    const body = (await response.json()) as { status: string; session?: unknown };

    expect(response.status).toBe(202);
    expect(body.status).toBe("verification_required");
    expect(body.session).toBeUndefined();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(signUp).toHaveBeenCalledWith({
      email: "user@example.test",
      password: "fake-password-123",
    });
  });

  it("returns signed_in when confirmation is disabled", async () => {
    const signUp = vi.fn().mockResolvedValue({
      data: { user: FAKE_USER, session: { access_token: "must-not-leak" } },
      error: null,
    });
    clientWithAuth({ signUp });

    const response = await signup(
      postRequest("/api/auth/signup", {
        email: "user@example.test",
        password: "fake-password-123",
      }),
    );
    const text = await response.text();

    expect(response.status).toBe(201);
    expect(JSON.parse(text)).toEqual({ status: "signed_in", user: FAKE_USER });
    expect(text).not.toContain("must-not-leak");
  });

  it("does not reveal existing accounts", async () => {
    const signUp = vi.fn().mockResolvedValue({
      data: { user: null, session: null },
      error: { code: "user_already_exists", status: 400 },
    });
    clientWithAuth({ signUp });

    const response = await signup(
      postRequest("/api/auth/signup", {
        email: "user@example.test",
        password: "fake-password-123",
      }),
    );

    expect(response.status).toBe(202);
    expect(((await response.json()) as { status: string }).status).toBe("verification_required");
  });

  it("rejects invalid input before calling Supabase", async () => {
    const signUp = vi.fn();
    clientWithAuth({ signUp });

    const response = await signup(
      postRequest("/api/auth/signup", { email: "bad", password: "short" }),
    );

    expect(response.status).toBe(400);
    expect(signUp).not.toHaveBeenCalled();
  });

  it("maps weak password and rate limit errors safely", async () => {
    const signUp = vi
      .fn()
      .mockResolvedValueOnce({ data: {}, error: { code: "weak_password", status: 422 } })
      .mockResolvedValueOnce({ data: {}, error: { code: "over_request_rate_limit", status: 429 } });
    clientWithAuth({ signUp });

    const weak = await signup(
      postRequest("/api/auth/signup", {
        email: "user@example.test",
        password: "fake-password-123",
      }),
    );
    const limited = await signup(
      postRequest("/api/auth/signup", {
        email: "user@example.test",
        password: "fake-password-123",
      }),
    );

    expect(weak.status).toBe(400);
    expect(((await weak.json()) as { error: { code: string } }).error.code).toBe("weak_password");
    expect(limited.status).toBe(429);
  });

  it("rejects cross-site signup requests", async () => {
    const signUp = vi.fn();
    clientWithAuth({ signUp });

    const response = await signup(
      postRequest(
        "/api/auth/signup",
        { email: "user@example.test", password: "fake-password-123" },
        { origin: "https://evil.example" },
      ),
    );

    expect(response.status).toBe(403);
    expect(signUp).not.toHaveBeenCalled();
  });
});

describe("POST /api/auth/login", () => {
  it("returns the signed-in user on success", async () => {
    const signInWithPassword = vi
      .fn()
      .mockResolvedValue({ data: { user: FAKE_USER, session: {} }, error: null });
    clientWithAuth({ signInWithPassword });

    const response = await login(
      postRequest("/api/auth/login", {
        email: "user@example.test",
        password: "fake-password-123",
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "signed_in", user: FAKE_USER });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("returns a generic 401 for bad credentials without leaking provider text", async () => {
    const signInWithPassword = vi.fn().mockResolvedValue({
      data: { user: null, session: null },
      error: {
        code: "invalid_credentials",
        status: 400,
        message: "Internal provider detail that must not leak",
      },
    });
    clientWithAuth({ signInWithPassword });

    const response = await login(
      postRequest("/api/auth/login", {
        email: "user@example.test",
        password: "wrong-password",
      }),
    );
    const body = (await response.json()) as { error: { code: string; message: string } };

    expect(response.status).toBe(401);
    expect(body.error).toEqual({
      code: "invalid_credentials",
      message: "Email or password is incorrect.",
    });
  });

  it("asks unverified users to confirm their email", async () => {
    const signInWithPassword = vi.fn().mockResolvedValue({
      data: { user: null, session: null },
      error: { code: "email_not_confirmed", status: 400 },
    });
    clientWithAuth({ signInWithPassword });

    const response = await login(
      postRequest("/api/auth/login", {
        email: "user@example.test",
        password: "fake-password-123",
      }),
    );
    const body = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(403);
    expect(body.error.code).toBe("email_not_confirmed");
  });

  it("rejects cross-site login requests", async () => {
    const signInWithPassword = vi.fn();
    clientWithAuth({ signInWithPassword });

    const response = await login(
      postRequest(
        "/api/auth/login",
        { email: "user@example.test", password: "fake-password-123" },
        { origin: "https://evil.example" },
      ),
    );

    expect(response.status).toBe(403);
    expect(signInWithPassword).not.toHaveBeenCalled();
  });
});

describe("POST /api/auth/logout", () => {
  it("signs out and returns 204 without caching", async () => {
    const signOut = vi.fn().mockResolvedValue({ error: null });
    clientWithAuth({ signOut });

    const response = await logout(postRequest("/api/auth/logout", {}));

    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it.each([[429, 429], [400, 503], [500, 503]])("reports logout failure for %i", async (status, expected) => {
    clientWithAuth({ signOut: vi.fn().mockResolvedValue({ error: { status } }) });
    expect((await logout(postRequest("/api/auth/logout", {}))).status).toBe(expected);
  });

  it("treats a missing session as already signed out", async () => {
    const signOut = vi.fn().mockResolvedValue({
      error: { name: "AuthSessionMissingError", status: 401 },
    });
    clientWithAuth({ signOut });

    const response = await logout(postRequest("/api/auth/logout", {}));

    expect(response.status).toBe(204);
  });

  it("rejects cross-site logout requests", async () => {
    const signOut = vi.fn();
    clientWithAuth({ signOut });

    const response = await logout(
      postRequest("/api/auth/logout", {}, { origin: "https://evil.example" }),
    );

    expect(response.status).toBe(403);
    expect(signOut).not.toHaveBeenCalled();
  });
});
