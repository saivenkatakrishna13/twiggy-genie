import "server-only";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

// Server-side MCP client used by the Genie agent. One client is opened per
// chat request with only the verified user's access token. The endpoint is
// fixed by server configuration (never from request input), redirects are
// refused so credentials cannot be forwarded, and the token is never logged
// or returned to the model.

const DEFAULT_ENDPOINT = "http://127.0.0.1:3000/mcp";
const MAX_TOOLS = 32;

// Capture the native fetch at module load. Tests route Supabase and model
// traffic through a stubbed global fetch while the MCP client still uses real
// loopback HTTP.
const nativeFetch = globalThis.fetch.bind(globalThis);

export type McpEndpointResult = { ok: true; url: URL } | { ok: false };

export function resolveMcpEndpoint(): McpEndpointResult {
  const raw = process.env.TWIGGY_MCP_URL?.trim() || DEFAULT_ENDPOINT;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false };
  }
  const localHttp = url.protocol === "http:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (!localHttp && url.protocol !== "https:") {
    return { ok: false };
  }
  if (url.username || url.password || url.search || url.hash) {
    return { ok: false };
  }
  if (url.pathname !== "/mcp") {
    return { ok: false };
  }
  return { ok: true, url };
}

export type McpToolCallOutcome =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; code: string; message: string; details?: Record<string, unknown> };

export type McpClientHandle = {
  listToolNames: () => Promise<{ ok: true; names: string[] } | { ok: false; code: string }>;
  callTool: (
    name: string,
    args: Record<string, unknown>,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ) => Promise<McpToolCallOutcome>;
  close: () => Promise<void>;
};

const TOOL_ERROR_FALLBACK = "The ordering tool could not complete this request.";

function parseToolError(result: unknown): { code: string; message: string; details?: Record<string, unknown> } {
  const raw = result as { content?: { type?: string; text?: string }[] };
  const text = raw.content?.find((part) => part.type === "text")?.text;
  if (text) {
    try {
      const parsed = JSON.parse(text) as {
        error?: { code?: unknown; message?: unknown; details?: unknown };
      };
      const code = typeof parsed.error?.code === "string" ? parsed.error.code : "tool_error";
      const message =
        typeof parsed.error?.message === "string" ? parsed.error.message : TOOL_ERROR_FALLBACK;
      const details =
        parsed.error?.details && typeof parsed.error.details === "object"
          ? (parsed.error.details as Record<string, unknown>)
          : undefined;
      return { code, message, ...(details ? { details } : {}) };
    } catch {
      // Fall through to the safe fallback below.
    }
  }
  return { code: "tool_error", message: TOOL_ERROR_FALLBACK };
}

export async function openMcpClient(options: {
  endpoint: URL;
  accessToken: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; client: McpClientHandle } | { ok: false; code: string }> {
  const fetchFn = options.fetchImpl ?? (nativeFetch as typeof fetch);
  const transport = new StreamableHTTPClientTransport(options.endpoint, {
    fetch: fetchFn,
    requestInit: {
      headers: { Authorization: `Bearer ${options.accessToken}` },
      redirect: "error",
    },
  });
  const client = new Client({ name: "twiggy-genie-agent", version: "0.1.0" });

  try {
    await client.connect(transport);
  } catch {
    await client.close().catch(() => {});
    await transport.close().catch(() => {});
    return { ok: false, code: "mcp_unavailable" };
  }

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await client.close().catch(() => {});
    await transport.close().catch(() => {});
  };

  return {
    ok: true,
    client: {
      listToolNames: async () => {
        try {
          const result = await client.listTools({}, { timeout: 15_000 });
          const names = result.tools
            .slice(0, MAX_TOOLS)
            .map((tool) => tool.name)
            .filter((name) => /^[a-z_]{1,64}$/.test(name));
          return { ok: true, names };
        } catch {
          return { ok: false, code: "mcp_unavailable" };
        }
      },
      callTool: async (name, args, callOptions = {}) => {
        try {
          const result = await client.callTool(
            { name, arguments: args },
            undefined,
            {
              signal: callOptions.signal,
              timeout: callOptions.timeoutMs ?? 20_000,
            },
          );
          if (result.isError) {
            return { ok: false, ...parseToolError(result) };
          }
          const structured = (result as { structuredContent?: unknown }).structuredContent;
          if (structured && typeof structured === "object" && !Array.isArray(structured)) {
            return { ok: true, data: structured as Record<string, unknown> };
          }
          const raw = result as { content?: { type?: string; text?: string }[] };
          const text = raw.content?.find((part) => part.type === "text")?.text;
          if (text) {
            try {
              const parsed = JSON.parse(text) as unknown;
              if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                return { ok: true, data: parsed as Record<string, unknown> };
              }
            } catch {
              // Fall through to the safe error.
            }
          }
          return { ok: false, code: "tool_error", message: TOOL_ERROR_FALLBACK };
        } catch (error) {
          const name = (error as { name?: string })?.name;
          const code = (error as { code?: unknown })?.code;
          if (name === "AbortError" || name === "TimeoutError" || code === -32001) {
            return { ok: false, code: "mcp_timeout", message: "The ordering tool timed out. Try again." };
          }
          return { ok: false, code: "mcp_unavailable", message: TOOL_ERROR_FALLBACK };
        }
      },
      close,
    },
  };
}
