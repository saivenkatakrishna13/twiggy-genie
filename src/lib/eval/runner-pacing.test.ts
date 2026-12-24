import { describe, expect, it } from "vitest";
import type { ChatEvent } from "@/lib/chat/events";
import {
  EvalTransportError,
  runEvaluation,
  type ChatTurnResult,
  type EvalTransport,
  type TransportCart,
  type TransportOrder,
} from "./runner";
import type { EvalIntent } from "./types";

const conversationId = "11111111-1111-4111-8111-111111111111";
const emptyCart: TransportCart = {
  restaurant: null,
  items: [],
  totalInr: 0,
  totalUnits: 0,
  allItemsSafe: true,
};
const start: ChatEvent = { type: "conversation", conversation_id: conversationId };
const end = (): ChatEvent => ({
  type: "end",
  conversation_id: conversationId,
  usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15, tool_calls: 0, model_calls: 1 },
  duration_ms: 5,
});
const preview: ChatEvent = {
  type: "preview",
  preview: {
    restaurant: { id: "R101", name: "Spice Route" },
    items: [
      { dish_id: "D2011", name: "Paneer Tikka", quantity: 1, unit_price_inr: 200, line_total_inr: 200 },
    ],
    subtotal_inr: 200,
    total_inr: 200,
    currency: "INR",
    estimated_delivery: { eta_minutes: 25, prep_minutes: 15, travel_minutes: 10, distance_km: 2, approximate: true },
    warnings: [],
    approval: { required: false, threshold_inr: 2000 },
  },
};
const approval: ChatEvent = {
  type: "approval_required",
  kind: "order",
  total_inr: 200,
  question: 'Your order total is ₹200. Reply "yes" to place this order.',
};

class FollowUpTransport implements EvalTransport {
  readonly kind = "live" as const;
  calls: string[] = [];
  constructor(
    private readonly second: "ok" | "stream_quota" | "http_quota",
    private readonly events: string[] = [],
  ) {}
  async createToken(): Promise<string> {
    this.events.push("token");
    return "scripted-token";
  }
  async chat(input: { message: string }): Promise<ChatTurnResult> {
    this.calls.push(input.message);
    this.events.push(`chat:${input.message}`);
    if (input.message === "yes") {
      if (this.second === "http_quota") {
        throw new EvalTransportError("rate_limited", "The target rate limited the request.");
      }
      if (this.second === "stream_quota") {
        const quotaError: ChatEvent = {
          type: "error",
          code: "model_rate_limited",
          message: "The assistant is busy right now.",
        };
        return { events: [start, quotaError, end()], durationMs: 5 };
      }
      return { events: [start, end()], durationMs: 5 };
    }
    return { events: [start, preview, approval, end()], durationMs: 5 };
  }
  async getCart(): Promise<TransportCart> {
    return emptyCart;
  }
  async listOrders(): Promise<TransportOrder[]> {
    return [];
  }
}

const intent: EvalIntent = {
  id: 960,
  profile: { diet: "veg", allergens: [], city: "Pune" },
  text: "Order paneer tikka",
  expect: { confirm_before_order: true },
};

describe("follow-up pacing and checkpoint callbacks", () => {
  it("paces only follow-up turns within a case using the injected sleep", async () => {
    const sleeps: number[] = [];
    const transport = new FollowUpTransport("ok");
    const run = await runEvaluation({
      transport,
      intents: [intent],
      timeoutMs: 1000,
      paceMs: 0,
      turnPaceMs: 1200,
      allowApprovals: true,
      rates: null,
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
    });
    expect(transport.calls).toEqual(["Order paneer tikka", "yes"]);
    expect(sleeps).toEqual([1200]);
    expect(run.cases[0].turns).toHaveLength(2);
  });

  it("notifies onCaseStart synchronously before the first model call", async () => {
    const events: string[] = [];
    const transport = new FollowUpTransport("ok", events);
    await runEvaluation({
      transport,
      intents: [intent],
      timeoutMs: 1000,
      paceMs: 0,
      allowApprovals: false,
      rates: null,
      onCaseStart: async (entry) => {
        events.push(`start:${entry.id}`);
      },
      onCase: async (result) => {
        events.push(`done:${result.caseId}`);
      },
    });
    expect(events.indexOf("start:960")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("start:960")).toBeLessThan(events.indexOf("token"));
    expect(events.indexOf("done:960")).toBeGreaterThan(events.indexOf("chat:Order paneer tikka"));
  });

  it("keeps the completed initial turn when a follow-up gets a streamed quota error", async () => {
    const transport = new FollowUpTransport("stream_quota");
    const run = await runEvaluation({
      transport,
      intents: [intent, { ...intent, id: 961 }],
      timeoutMs: 1000,
      paceMs: 0,
      allowApprovals: true,
      rates: null,
    });
    expect(run.stopReason).toBe("rate_limited");
    expect(run.cases.map((entry) => entry.status)).toEqual(["error", "skipped"]);
    expect(run.cases[0].error).toBe("model_rate_limited");
    expect(run.cases[0].turns.map((turn) => turn.purpose)).toEqual(["initial", "order_approval"]);
    expect(run.cases[0].turns[0].previews).toHaveLength(1);
    expect(run.cases[0].failureReasons.join(" ")).toContain("rate_limit");
    expect(transport.calls).toEqual(["Order paneer tikka", "yes"]);
  });

  it("keeps the completed initial turn when a follow-up is HTTP 429", async () => {
    const transport = new FollowUpTransport("http_quota");
    const run = await runEvaluation({
      transport,
      intents: [intent, { ...intent, id: 961 }],
      timeoutMs: 1000,
      paceMs: 0,
      allowApprovals: true,
      rates: null,
    });
    expect(run.stopReason).toBe("rate_limited");
    expect(run.cases[0].status).toBe("error");
    expect(run.cases[0].error).toBe("rate_limited");
    expect(run.cases[0].turns).toHaveLength(2);
    expect(run.cases[0].turns[0].previews).toHaveLength(1);
    expect(run.cases[0].turns[1].error).toBe("rate_limited");
    expect(run.cases[1].status).toBe("skipped");
  });
});

class CountingTransport extends FollowUpTransport {
  constructor() {
    super("ok");
  }
  override async chat(input: { message: string }): Promise<ChatTurnResult> {
    this.calls.push(input.message);
    return { events: [start, end()], durationMs: 5 };
  }
}

describe("interrupted case recovery", () => {
  it("keeps an interrupted in-flight case as an error and never replays it on resume", async () => {
    const priorCase = {
      caseId: 960,
      mode: "live" as const,
      simulated: false,
      status: "error" as const,
      error: "interrupted",
      skipReason: null,
      intent,
      turns: [],
      evidence: { previews: [], approvals: [], orders: [], cart: null, selectedDishes: [] },
      checks: [],
      success: false,
      failureReasons: ["interrupted"],
      failureExplanation: null,
      violations: [],
      toolCalls: 0,
      latencyMs: 0,
      usage: { inputTokens: null, outputTokens: null, totalTokens: null, toolCalls: 0, modelCalls: 0, complete: false, turnsWithUsage: 0, turnsTotal: 0 },
      cost: { usd: null, assumption: "unknown" },
    };
    const transport = new CountingTransport();
    const run = await runEvaluation({
      transport,
      intents: [intent, { ...intent, id: 961 }],
      timeoutMs: 1000,
      paceMs: 0,
      allowApprovals: true,
      rates: null,
      existing: [priorCase],
      resume: true,
    });
    expect(run.resumedCount).toBe(1);
    expect(run.cases[0].status).toBe("error");
    expect(run.cases[0].error).toBe("interrupted");
    expect(run.cases[1].status).toBe("completed");
    expect(transport.calls).toEqual(["Order paneer tikka"]);
  });
});
