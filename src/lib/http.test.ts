import { describe, expect, it } from "vitest";
import { z } from "zod";
import { errorResponse, isSameOrigin, json, parseJsonBody, rejectCrossSite } from "./http";

function requestWith(headers: Record<string, string>, body?: string): Request {
  return new Request("https://twiggy.example/api/profile", {
    method: "POST",
    headers,
    body,
  });
}

describe("isSameOrigin", () => {
  it.each([
    ["127.0.0.1:3000", "same-origin", true],
    ["127.0.0.1:3001", "same-origin", false],
    ["localhost:3000", "same-origin", false],
    ["evil.example:3000", "same-origin", false],
    ["127.0.0.1:3000", "cross-site", false],
  ] as const)("checks loopback origin %s with %s", (host, site, allowed) => {
    const request = new Request("http://localhost:3000/api/auth/login", {
      headers: { host: "127.0.0.1:3000", origin: "http://" + host, "sec-fetch-site": site },
    });
    expect(isSameOrigin(request)).toBe(allowed);
  });

  it("allows a matching origin", () => {
    expect(
      isSameOrigin(requestWith({ origin: "https://twiggy.example", "sec-fetch-site": "same-origin" })),
    ).toBe(true);
  });

  it("allows direct clients without Origin", () => {
    expect(isSameOrigin(requestWith({}))).toBe(true);
  });

  it("rejects a mismatched origin", () => {
    expect(isSameOrigin(requestWith({ origin: "https://evil.example" }))).toBe(false);
  });

  it("rejects an opaque origin", () => {
    expect(isSameOrigin(requestWith({ origin: "null" }))).toBe(false);
  });

  it.each(["cross-site", "same-site"])("rejects Sec-Fetch-Site %s", (site) => {
    expect(
      isSameOrigin(requestWith({ origin: "https://twiggy.example", "sec-fetch-site": site })),
    ).toBe(false);
  });

  it("returns a safe 403 for cross-site writes", () => {
    const response = rejectCrossSite(requestWith({ origin: "https://evil.example" }));
    expect(response?.status).toBe(403);
  });
});

describe("responses", () => {
  it("sets private cache headers", async () => {
    const response = json({ ok: true });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.json()).toEqual({ ok: true });
  });

  it("limits error details", async () => {
    const details = Array.from({ length: 20 }, (_, i) => ({ path: `f${i}`, message: "bad" }));
    const response = errorResponse(400, "validation_error", "Bad input.", details);
    const body = (await response.json()) as { error: { details: unknown[] } };
    expect(body.error.details).toHaveLength(10);
  });
});

describe("parseJsonBody", () => {
  const schema = z.strictObject({ city: z.string().trim().min(1) });

  it("returns parsed data", async () => {
    const result = await parseJsonBody(
      requestWith({ "content-type": "application/json" }, JSON.stringify({ city: " Pune " })),
      schema,
    );
    expect(result).toEqual({ ok: true, data: { city: "Pune" } });
  });

  it.each(["text/plain", "application/jsonp"])("rejects %s", async (type) => {
    const result = await parseJsonBody(requestWith({ "content-type": type }, "{}"), schema);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(415);
    }
  });

  it("stops a chunked upload at the limit without waiting for the sender to finish", async () => {
    let cancelled = false;
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(16384));
        controller.enqueue(new Uint8Array(1));
      },
      cancel() { cancelled = true; },
    });
    const init = {
      method: "POST", headers: { "content-type": "application/json; charset=utf-8" },
      body: stream, duplex: "half",
    };
    const result = await parseJsonBody(new Request("https://twiggy.example", init), schema);
    expect(result.ok ? 200 : result.response.status).toBe(413);
    expect(cancelled).toBe(true);
  });

  it("does not repeat arbitrary JSON field names", async () => {
    const result = await parseJsonBody(
      requestWith({ "content-type": "application/json" }, '{"city":"Pune","private-name":1}'),
      schema,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(await result.response.text()).not.toContain("private-name");
  });

  it("rejects malformed JSON", async () => {
    const result = await parseJsonBody(
      requestWith({ "content-type": "application/json" }, "{"),
      schema,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(400);
    }
  });

  it("returns validation details without echoing input values", async () => {
    const result = await parseJsonBody(
      requestWith({ "content-type": "application/json" }, JSON.stringify({ city: " " })),
      schema,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(400);
      const body = (await result.response.json()) as {
        error: { code: string; details: { path: string }[] };
      };
      expect(body.error.code).toBe("validation_error");
      expect(body.error.details[0].path).toBe("city");
      expect(JSON.stringify(body)).not.toContain('" "');
    }
  });

  it("rejects oversized bodies", async () => {
    const result = await parseJsonBody(
      requestWith(
        { "content-type": "application/json" },
        JSON.stringify({ city: "a".repeat(20_000) }),
      ),
      schema,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(413);
    }
  });
});
