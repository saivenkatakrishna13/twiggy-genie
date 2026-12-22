import { beforeEach, describe, expect, it, vi } from "vitest";
import { createRouteClient } from "@/lib/supabase/server";
import type { Profile } from "@/lib/profile/schema";
import { readProfile, writeProfile } from "@/lib/profile/store";
import { GET, PUT } from "./route";

vi.mock("@/lib/supabase/server", () => ({ createRouteClient: vi.fn() }));
vi.mock("@/lib/profile/store", () => ({ readProfile: vi.fn(), writeProfile: vi.fn() }));

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PROFILE: Profile = {
  id: USER_ID,
  city: "Pune",
  address: null,
  diet: "veg",
  allergens: ["nuts"],
  defaultBudgetInr: 500,
  updatedAt: "2026-12-21T00:00:00.000Z",
};

function clientWith(auth: unknown) {
  vi.mocked(createRouteClient).mockResolvedValue({ auth } as never);
}

function signIn() {
  clientWith({
    getUser: vi.fn().mockResolvedValue({
      data: { user: { id: USER_ID, email: "user@example.test" } },
      error: null,
    }),
  });
}

function signOut() {
  clientWith({
    getUser: vi.fn().mockResolvedValue({
      data: { user: null },
      error: { name: "AuthSessionMissingError", status: 401 },
    }),
  });
}

function putRequest(body: unknown, headers: Record<string, string> = {}, rawBody?: string) {
  return new Request("https://twiggy.example/api/profile", {
    method: "PUT",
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
});

describe("GET /api/profile", () => {
  it("does not treat auth throttling as an invalid session", async () => {
    clientWith({ getUser: vi.fn().mockResolvedValue({ data: {}, error: { status: 429 } }) });
    expect((await GET()).status).toBe(429);
    expect(readProfile).not.toHaveBeenCalled();
  });

  it("rejects a request without a verified session", async () => {
    signOut();
    const response = await GET();
    const body = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(401);
    expect(body.error.code).toBe("unauthenticated");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(readProfile).not.toHaveBeenCalled();
  });

  it("returns the signed-in user's profile without caching", async () => {
    signIn();
    vi.mocked(readProfile).mockResolvedValue({ ok: true, data: PROFILE });

    const response = await GET();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ profile: PROFILE });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(readProfile).toHaveBeenCalledWith(expect.anything(), USER_ID);
  });

  it("returns 404 when no profile row exists", async () => {
    signIn();
    vi.mocked(readProfile).mockResolvedValue({ ok: true, data: null });

    const response = await GET();

    expect(response.status).toBe(404);
  });

  it("returns 503 auth_unavailable when Supabase config is missing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(createRouteClient).mockRejectedValueOnce(new Error("Missing Supabase environment"));
    const response = await GET();
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(response.status).toBe(503);
    expect(body.error.code).toBe("auth_unavailable");
    expect(body.error.message).toBe("Authentication service is not available. Try again.");
    expect(readProfile).not.toHaveBeenCalled();
  });

  it("returns a safe error when the store fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    signIn();
    vi.mocked(readProfile).mockResolvedValue({ ok: false, reason: "unavailable" });

    const response = await GET();
    const body = (await response.json()) as { error: { code: string; message: string } };

    expect(response.status).toBe(500);
    expect(body.error.code).toBe("profile_read_failed");
    expect(body.error.message).toBe("Could not load the profile.");
  });
});

describe("PUT /api/profile", () => {
  it("rejects cross-site writes before auth or parsing", async () => {
    signIn();
    const response = await PUT(
      putRequest({ city: "Pune" }, { origin: "https://evil.example" }),
    );

    expect(response.status).toBe(403);
    expect(createRouteClient).not.toHaveBeenCalled();
    expect(writeProfile).not.toHaveBeenCalled();
  });

  it("returns 503 auth_unavailable when Supabase config is missing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(createRouteClient).mockRejectedValueOnce(new Error("Missing Supabase environment"));
    const response = await PUT(putRequest({ city: "Pune" }));
    const body = (await response.json()) as { error: { code: string } };
    expect(response.status).toBe(503);
    expect(body.error.code).toBe("auth_unavailable");
    expect(writeProfile).not.toHaveBeenCalled();
  });

  it("rejects a request without a verified session", async () => {
    signOut();
    const response = await PUT(putRequest({ city: "Pune" }));

    expect(response.status).toBe(401);
    expect(writeProfile).not.toHaveBeenCalled();
  });

  it.each(["id", "userId", "user_id"])(
    "rejects a body that tries to set %s and never reaches the database",
    async (field) => {
      signIn();
      const response = await PUT(putRequest({ city: "Pune", [field]: OTHER_ID }));
      const body = (await response.json()) as { error: { code: string } };

      expect(response.status).toBe(400);
      expect(body.error.code).toBe("validation_error");
      expect(writeProfile).not.toHaveBeenCalled();
    },
  );

  it("rejects an empty body", async () => {
    signIn();
    const response = await PUT(putRequest({}));

    expect(response.status).toBe(400);
    expect(writeProfile).not.toHaveBeenCalled();
  });

  it("rejects non-JSON content types and malformed JSON", async () => {
    signIn();
    const wrongType = await PUT(
      putRequest({ city: "Pune" }, { "content-type": "text/plain" }),
    );
    expect(wrongType.status).toBe(415);

    const malformed = await PUT(putRequest(null, {}, "{"));
    expect(malformed.status).toBe(400);
    expect(writeProfile).not.toHaveBeenCalled();
  });

  it("saves a valid update for the verified user id only", async () => {
    signIn();
    const updated = { ...PROFILE, city: "Mumbai", allergens: ["dairy", "nuts"] };
    vi.mocked(writeProfile).mockResolvedValue({ ok: true, data: updated });

    const response = await PUT(
      putRequest({ city: "  Mumbai ", allergens: ["Nuts", "dairy", "nuts"] }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ profile: updated });
    expect(writeProfile).toHaveBeenCalledWith(expect.anything(), USER_ID, {
      city: "Mumbai",
      allergens: ["dairy", "nuts"],
    });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it.each([
    ["forbidden", 403, "forbidden"],
    ["invalid", 400, "invalid_profile"],
    ["unavailable", 500, "profile_write_failed"],
  ] as const)("maps store failure %s to status %i", async (reason, status, code) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    signIn();
    vi.mocked(writeProfile).mockResolvedValue({ ok: false, reason });

    const response = await PUT(putRequest({ city: "Pune" }));
    const body = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(status);
    expect(body.error.code).toBe(code);
  });
});
