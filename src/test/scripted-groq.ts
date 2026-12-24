// Scripted Groq Chat Completions transport for Genie agent tests. Each script
// step is one model HTTP call. Tool-call steps use the real streaming
// tool_calls delta shape so the AI SDK parses them normally.

export type GroqScriptStep =
  | { kind: "text"; text: string; usage?: { prompt_tokens: number; completion_tokens: number } }
  | {
      kind: "tool";
      usage?: { prompt_tokens: number; completion_tokens: number };
      calls: { id: string; name: string; args: unknown }[];
      text?: string;
    }
  | { kind: "error"; status: number; retryAfter?: string; body?: unknown }
  | { kind: "deferred"; gate: Promise<void>; text: string }
  | { kind: "raw"; response: Response };

function sse(events: unknown[]): Response {
  const body =
    events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

function usageOf(step: Extract<GroqScriptStep, { kind: "text" | "tool" }>) {
  if (!step.usage) return undefined;
  return {
    prompt_tokens: step.usage.prompt_tokens,
    completion_tokens: step.usage.completion_tokens,
    total_tokens: step.usage.prompt_tokens + step.usage.completion_tokens,
  };
}

export function createGroqScript(initialSteps: GroqScriptStep[] = []) {
  const steps = [...initialSteps];
  const requests: Record<string, unknown>[] = [];

  const fetchImpl: typeof fetch = async (_input, init) => {
    let body: Record<string, unknown> = {};
    if (typeof init?.body === "string") {
      try {
        body = JSON.parse(init.body) as Record<string, unknown>;
      } catch {
        body = {};
      }
    }
    requests.push(body);
    const step = steps.shift();
    if (!step) {
      throw new Error("No scripted Groq response left.");
    }
    if (step.kind === "raw") return step.response;
    if (step.kind === "deferred") {
      await step.gate;
      return sse([
        {
          choices: [{ index: 0, delta: { content: step.text }, finish_reason: "stop" }],
        },
      ]);
    }
    if (step.kind === "error") {
      const headers: Record<string, string> = {};
      if (step.retryAfter !== undefined) headers["retry-after"] = step.retryAfter;
      return Response.json(
        step.body ?? { error: { message: "Provider diagnostic must not leak" } },
        { status: step.status, headers },
      );
    }
    if (step.kind === "text") {
      return sse([
        {
          choices: [{ index: 0, delta: { content: step.text }, finish_reason: "stop" }],
          ...(usageOf(step) ? { x_groq: { usage: usageOf(step) } } : {}),
        },
      ]);
    }
    const toolDelta = {
      role: "assistant",
      ...(step.text ? { content: step.text } : {}),
      tool_calls: step.calls.map((call, index) => ({
        index,
        id: call.id,
        type: "function",
        function: { name: call.name, arguments: JSON.stringify(call.args) },
      })),
    };
    return sse([
      { choices: [{ index: 0, delta: toolDelta, finish_reason: null }] },
      {
        choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
        ...(step.usage ? { x_groq: { usage: usageOf(step) } } : {}),
      },
    ]);
  };

  return {
    fetch: fetchImpl,
    requests,
    enqueue(...next: GroqScriptStep[]) {
      steps.push(...next);
    },
    get remaining() {
      return steps.length;
    },
  };
}

export function toolNamesFromRequest(body: Record<string, unknown>): string[] {
  const tools = Array.isArray(body.tools) ? body.tools : [];
  return tools
    .map((item) =>
      item && typeof item === "object"
        ? ((item as { function?: { name?: string } }).function?.name ?? "")
        : "",
    )
    .filter((name) => name.length > 0)
    .sort();
}
