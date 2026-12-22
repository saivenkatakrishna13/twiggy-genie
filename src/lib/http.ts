import { z } from "zod";

const MAX_JSON_BYTES = 16 * 1024;
const MAX_ERROR_DETAILS = 10;

const PRIVATE_HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

export type FieldIssue = {
  path: string;
  message: string;
};

export function json(body: unknown, status = 200, extraHeaders?: HeadersInit): Response {
  const headers = new Headers(extraHeaders);
  headers.set("content-type", "application/json; charset=utf-8");
  for (const [name, value] of Object.entries(PRIVATE_HEADERS)) {
    headers.set(name, value);
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export function noContent(): Response {
  return new Response(null, { status: 204, headers: PRIVATE_HEADERS });
}

export function errorResponse(
  status: number,
  code: string,
  message: string,
  details?: FieldIssue[],
  extraHeaders?: HeadersInit,
): Response {
  const error: { code: string; message: string; details?: FieldIssue[] } = { code, message };
  if (details && details.length > 0) {
    error.details = details.slice(0, MAX_ERROR_DETAILS);
  }
  return json({ error }, status, extraHeaders);
}

// Keep only a safe Retry-After value: a short delay in seconds or a valid date
// converted to seconds. Drop anything else so provider text never reaches a header.
export function safeRetryAfter(value: string | null | undefined): string | undefined {
  if (!value) {
    return undefined;
  }
  const trimmed = value.trim();
  if (/^\d{1,5}$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return seconds <= 86_400 ? String(seconds) : undefined;
  }
  const date = Date.parse(trimmed);
  if (!Number.isFinite(date)) {
    return undefined;
  }
  const seconds = Math.max(0, Math.ceil((date - Date.now()) / 1000));
  return seconds <= 86_400 ? String(seconds) : undefined;
}

export function retryAfterHeaders(value: string | undefined): HeadersInit | undefined {
  return value ? { "retry-after": value } : undefined;
}

// Reject cross-site writes. Browsers send Origin on POST and PUT; direct
// clients such as curl have no Origin and are allowed. Sec-Fetch-Site blocks
// cross-site and sibling-subdomain browser requests even when Origin is absent.
export function isSameOrigin(request: Request): boolean {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return false;
  }
  const origin = request.headers.get("origin");
  if (!origin) {
    return true;
  }
  try {
    const expected = new URL(request.url);
    // Next.js normalizes loopback IPs to localhost. Recover only an exact
    // loopback Host with the same port, never an arbitrary forwarded host.
    if (expected.hostname === "localhost") {
      const suffix = expected.port ? `:${expected.port}` : "";
      for (const ip of ["127.0.0.1", "[::1]"]) {
        if (request.headers.get("host") === ip + suffix) expected.hostname = ip;
      }
    }
    return origin === expected.origin;
  } catch {
    return false;
  }
}

export function rejectCrossSite(request: Request): Response | null {
  if (isSameOrigin(request)) {
    return null;
  }
  return errorResponse(403, "forbidden_origin", "Cross-site requests are not allowed.");
}

type JsonBodyResult<Schema extends z.ZodType> =
  | { ok: true; data: z.output<Schema> }
  | { ok: false; response: Response };

export async function parseJsonBody<Schema extends z.ZodType>(
  request: Request,
  schema: Schema,
): Promise<JsonBodyResult<Schema>> {
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    return {
      ok: false,
      response: errorResponse(
        415,
        "unsupported_media_type",
        "Send JSON with Content-Type: application/json.",
      ),
    };
  }

  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_JSON_BYTES) {
    return {
      ok: false,
      response: errorResponse(413, "payload_too_large", "Request body is too large."),
    };
  }

  const reader = request.body?.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let size = 0;
  try {
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_JSON_BYTES) {
        void reader.cancel().catch(() => {});
        return {
          ok: false,
          response: errorResponse(413, "payload_too_large", "Request body is too large."),
        };
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } catch {
    return {
      ok: false,
      response: errorResponse(400, "invalid_json", "Request body could not be read."),
    };
  } finally {
    reader?.releaseLock();
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {
      ok: false,
      response: errorResponse(400, "invalid_json", "Request body must be valid JSON."),
    };
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const details: FieldIssue[] = parsed.error.issues.slice(0, MAX_ERROR_DETAILS).map((issue) => ({
      path: issue.path.length > 0 ? issue.path.map(String).join(".") : "(body)",
      message: issue.code === "unrecognized_keys" ? "Unexpected field." : issue.message,
    }));
    return {
      ok: false,
      response: errorResponse(400, "validation_error", "Check the request fields.", details),
    };
  }

  return { ok: true, data: parsed.data };
}
