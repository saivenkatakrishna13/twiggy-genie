import { createServer, type Server } from "node:http";
import type { SupabaseClient } from "@supabase/supabase-js";
import { vi } from "vitest";
import { parseChatEventLine, type ChatEvent } from "@/lib/chat/events";
import { fakeClientForToken, setupCatalogueFake } from "@/test/catalogue-fixture";
import type { FakeHandler, FakeProfileRow } from "@/test/fake-supabase";
import { createChatFake } from "@/test/chat-store-fake";
import { createMcpCommerceFake } from "@/test/mcp-commerce-fake";
import {
  createGroqScript,
  type GroqScriptStep,
} from "@/test/scripted-groq";
import { POST as mcpPost } from "@/app/mcp/route";
import { POST as chatPostRoute } from "@/app/api/chat/route";

// Shared integration harness. It runs the real route handlers, services, MCP
// route and chat orchestration. Only external network boundaries are faked:
// Supabase HTTP (fake-supabase plus RPC emulation), the Groq API and the voice
// provider. The MCP server runs on a real loopback HTTP socket.

export type VoiceProvider = (
  url: string,
  init: RequestInit,
) => Response | Promise<Response>;

export type IntegrationHarness = {
  url: string;
  fake: ReturnType<typeof setupCatalogueFake>["fake"];
  chat: ReturnType<typeof createChatFake>;
  groq: ReturnType<typeof createGroqScript>;
  tokenA: string;
  tokenB: string;
  userIdA: string;
  userIdB: string;
  userAEmail: string;
  userBEmail: string;
  setVoiceProvider: (provider: VoiceProvider) => void;
  voiceProviderCalls: { url: string; init: RequestInit }[];
};

let activeCleanups: (() => Promise<void>)[] = [];
let messageCounter = 0;

export function nextMessageId(prefix: string): string {
  messageCounter += 1;
  return `${prefix}-${messageCounter}`;
}

export async function disposeAllHarnesses(): Promise<void> {
  for (const cleanup of activeCleanups.reverse()) {
    await cleanup().catch(() => {});
  }
  activeCleanups = [];
}

async function startLoopbackMcp(): Promise<{ url: string; close: () => Promise<void> }> {
  let port = 0;
  const server: Server = createServer(async (req, res) => {
    try {
      const method = req.method ?? "GET";
      const chunks: Buffer[] = [];
      if (method !== "GET" && method !== "DELETE") {
        for await (const chunk of req) {
          chunks.push(Buffer.from(chunk));
        }
      }
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) {
        if (typeof value === "string") {
          headers.set(name, value);
        } else if (Array.isArray(value)) {
          for (const item of value) headers.append(name, item);
        }
      }
      const abortController = new AbortController();
      req.on("aborted", () => abortController.abort());
      res.on("close", () => {
        if (!res.writableEnded) abortController.abort();
      });
      const url = `http://127.0.0.1:${port}/mcp`;
      const request = new Request(url, {
        method,
        headers,
        body: method === "POST" ? Buffer.concat(chunks) : undefined,
        signal: abortController.signal,
      });
      const response =
        method === "POST" ? await mcpPost(request) : new Response(null, { status: 405 });
      res.statusCode = response.status;
      response.headers.forEach((value, key) => {
        if (key.toLowerCase() === "connection" || key.toLowerCase() === "transfer-encoding") {
          return;
        }
        res.setHeader(key, value);
      });
      if (!response.body) {
        res.end();
        return;
      }
      const reader = response.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!res.destroyed) res.write(Buffer.from(value));
        }
      } catch {
        // Client aborted the MCP call; close quietly.
      }
      res.end();
    } catch {
      if (!res.headersSent) res.statusCode = 500;
      res.end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  port = typeof address === "object" && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}

export async function createIntegrationHarness(
  initialSteps: GroqScriptStep[] = [],
): Promise<IntegrationHarness> {
  const commerce = createMcpCommerceFake();
  const chat = createChatFake();
  const orderRpc: FakeHandler = async (context) => {
    const chatResponse = chat.handleRpc(context);
    if (chatResponse) return chatResponse;
    return commerce.overrides.orderRpc(context);
  };
  const ctx = setupCatalogueFake({
    supabase: {
      overrides: {
        cartMutation: commerce.overrides.cartMutation,
        orderRpc,
        chatHistory: chat.handleHistory,
      },
    },
  });

  const userB = ctx.fake.addUser({ email: "integration-user-b@example.test" });
  ctx.fake.state.profiles.set(userB.id, {
    id: userB.id,
    city: "Pune",
    address: null,
    diet: "veg",
    allergens: [],
    default_budget_inr: null,
    updated_at: new Date().toISOString(),
  });
  const tokenB = "integration-token-b";
  ctx.fake.state.tokens.set(tokenB, {
    userId: userB.id,
    expiresAt: Date.now() + 3_600_000,
  });

  const groq = createGroqScript(initialSteps);
  const loopback = await startLoopbackMcp();
  vi.stubEnv("GROQ_API_KEY", "test-only-groq-key");
  vi.stubEnv("GROQ_SERVICE_TIER", "");
  vi.stubEnv("TWIGGY_MCP_URL", loopback.url);

  let voiceProvider: VoiceProvider = () =>
    Response.json({ error: { message: "provider diagnostic" } }, { status: 500 });
  const voiceProviderCalls: { url: string; init: RequestInit }[] = [];

  const router: typeof fetch = async (input, init) => {
    const raw =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw);
    if (url.hostname === "api.groq.com") {
      if (url.pathname.includes("/audio/transcriptions")) {
        voiceProviderCalls.push({ url: raw, init: init ?? {} });
        return voiceProvider(raw, init ?? {});
      }
      return groq.fetch(input, init);
    }
    return ctx.fake.fetch(input, init);
  };
  vi.stubGlobal("fetch", router);

  activeCleanups.push(async () => {
    await loopback.close();
  });

  const userA = ctx.fake.state.users.get(ctx.userId);
  return {
    url: loopback.url,
    fake: ctx.fake,
    chat,
    groq,
    tokenA: ctx.token,
    tokenB,
    userIdA: ctx.userId,
    userIdB: userB.id,
    userAEmail: userA?.email ?? "catalogue@example.test",
    userBEmail: userB.email,
    setVoiceProvider(provider) {
      voiceProvider = provider;
    },
    voiceProviderCalls,
  };
}

export function issueToken(h: IntegrationHarness, userId: string, token: string): string {
  h.fake.state.tokens.set(token, { userId, expiresAt: Date.now() + 3_600_000 });
  return token;
}

export function setProfile(
  h: IntegrationHarness,
  userId: string,
  patch: Partial<FakeProfileRow>,
): FakeProfileRow {
  const current = h.fake.state.profiles.get(userId);
  if (!current) throw new Error("Missing fake profile");
  const next: FakeProfileRow = {
    ...current,
    ...patch,
    id: userId,
    updated_at: new Date().toISOString(),
  };
  h.fake.state.profiles.set(userId, next);
  return next;
}

export function cookieClientFor(
  h: IntegrationHarness,
  userId: string,
  email: string,
  token: string,
): SupabaseClient {
  const inner = fakeClientForToken(h.fake, token);
  return {
    auth: {
      getUser: async () => ({ data: { user: { id: userId, email } }, error: null }),
      getSession: async () => ({
        data: { session: { access_token: token, user: { id: userId, email } } },
        error: null,
      }),
    },
    rpc: inner.rpc.bind(inner),
    from: inner.from.bind(inner),
  } as unknown as SupabaseClient;
}

export function jsonRequest(
  method: string,
  path: string,
  options: { token?: string | null; body?: unknown; headers?: Record<string, string> } = {},
): Request {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token !== null && options.token !== undefined) {
    headers.authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
  }
  return new Request(`http://localhost${path}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

export async function jsonOf<T = Record<string, unknown>>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

export function eventsFromRaw(raw: string): ChatEvent[] {
  const events: ChatEvent[] = [];
  for (const line of raw.split("\n")) {
    const event = parseChatEventLine(line);
    if (event) events.push(event);
  }
  return events;
}

export function eventsOfType<T extends ChatEvent["type"]>(
  events: ChatEvent[],
  type: T,
): Extract<ChatEvent, { type: T }>[] {
  return events.filter(
    (event): event is Extract<ChatEvent, { type: T }> => event.type === type,
  );
}

export function conversationIdOf(events: ChatEvent[]): string {
  const event = events.find((item) => item.type === "conversation");
  if (!event || event.type !== "conversation") {
    throw new Error("Missing conversation event");
  }
  return event.conversation_id;
}

export async function postChat(
  h: IntegrationHarness,
  body: unknown,
  options: { token?: string | null; signal?: AbortSignal } = {},
): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.token !== null) {
    headers.authorization = `Bearer ${options.token ?? h.tokenA}`;
  }
  return chatPostRoute(
    new Request("http://localhost/api/chat", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: options.signal,
    }),
  );
}

export async function runChat(
  h: IntegrationHarness,
  body: unknown,
  options: { token?: string | null; signal?: AbortSignal } = {},
): Promise<{ response: Response; raw: string; events: ChatEvent[] }> {
  const response = await postChat(h, body, options);
  const raw = await response.text();
  return { response, raw, events: eventsFromRaw(raw) };
}
