import "server-only";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { requireBearer } from "@/lib/auth/bearer";
import { errorResponse } from "@/lib/http";
import { createMcpServer } from "@/lib/mcp/tools";

// Stateless Streamable HTTP MCP endpoint. Each request gets its own server and
// transport bound to the verified bearer user and a request-scoped database
// client. No cookies, admin key, global sessions or in-process state are used.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PRIVATE_HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

function withPrivateHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(PRIVATE_HEADERS)) {
    headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function methodNotAllowed(allowed: string, message: string): Response {
  return new Response(
    JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }),
    {
      status: 405,
      headers: {
        ...PRIVATE_HEADERS,
        "content-type": "application/json; charset=utf-8",
        allow: allowed,
      },
    },
  );
}

// Non-browser clients such as the MCP Inspector or Claude may send no Origin.
// Any supplied Origin must match this deployment's origin or an explicitly
// configured trusted origin; untrusted browser origins are rejected.
function isTrustedOrigin(request: Request): boolean {
  const originHeader = request.headers.get("origin");
  if (originHeader === null) {
    return true;
  }
  let origin: string;
  try {
    origin = new URL(originHeader).origin;
  } catch {
    return false;
  }
  const trusted = new Set<string>();
  try {
    trusted.add(new URL(request.url).origin);
  } catch {
    return false;
  }
  const configured = process.env.MCP_TRUSTED_ORIGINS ?? "";
  for (const entry of configured.split(",")) {
    const value = entry.trim();
    if (!value) continue;
    try {
      trusted.add(new URL(value).origin);
    } catch {
      // Ignore malformed configuration entries.
    }
  }
  return trusted.has(origin);
}

async function handleMcp(request: Request): Promise<Response> {
  if (!isTrustedOrigin(request)) {
    return errorResponse(403, "forbidden_origin", "This request origin is not allowed.");
  }

  const auth = await requireBearer(request);
  if (!auth.ok) {
    return withPrivateHeaders(auth.response);
  }

  if (request.method !== "POST") {
    if (request.method === "GET") {
      return methodNotAllowed("POST", "GET is not supported by this stateless MCP server.");
    }
    if (request.method === "DELETE") {
      return methodNotAllowed("POST", "DELETE is not supported by this stateless MCP server.");
    }
    return methodNotAllowed("POST", "Method not allowed.");
  }

  const server = createMcpServer({ supabase: auth.supabase, userId: auth.user.id });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  let finished = false;
  let onAbort: (() => void) | undefined;
  const finish = async () => {
    if (finished) return;
    finished = true;
    if (onAbort) {
      request.signal.removeEventListener("abort", onAbort);
      onAbort = undefined;
    }
    await Promise.allSettled([server.close(), transport.close()]);
  };

  try {
    await server.connect(transport);
    const response = await transport.handleRequest(request);
    if (!response.body) {
      await finish();
      return withPrivateHeaders(response);
    }

    const reader = response.body.getReader();
    onAbort = () => {
      void reader.cancel().catch(() => {});
      void finish();
    };
    if (request.signal.aborted) {
      onAbort();
    } else {
      request.signal.addEventListener("abort", onAbort, { once: true });
    }

    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (done) {
            await finish();
            controller.close();
            return;
          }
          controller.enqueue(value);
        } catch (error) {
          await finish();
          controller.error(error);
        }
      },
      async cancel(reason) {
        await reader.cancel(reason).catch(() => {});
        await finish();
      },
    });

    return withPrivateHeaders(
      new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      }),
    );
  } catch {
    await finish();
    console.error("MCP request failed", { code: "internal_error" });
    return errorResponse(500, "mcp_unavailable", "MCP service is not available. Try again.");
  }
}

export async function POST(request: Request): Promise<Response> {
  return handleMcp(request);
}

export async function GET(request: Request): Promise<Response> {
  return handleMcp(request);
}

export async function DELETE(request: Request): Promise<Response> {
  return handleMcp(request);
}
