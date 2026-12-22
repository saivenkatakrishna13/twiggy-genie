import { describe, expect, it } from "vitest";
import type { ChatEvent } from "@/lib/chat/events";
import {
  EvalTransportError,
  runEvaluation,
  type EvalTransport,
  type TransportCart,
  type TransportOrder,
} from "./runner";
import { SIMULATED_INTENTS, SIMULATED_SCENARIOS, SimulatedTransport } from "./simulated";
import type { EvalIntent } from "./types";

const conversationId = "11111111-1111-4111-8111-111111111111";

const emptyCart: TransportCart = {
  restaurant: null,
  items: [],
  totalInr: 0,
  totalUnits: 0,
  allItemsSafe: true,
};

const options = {
  timeoutMs: 1000,
  paceMs: 0,
  allowApprovals: true,
  rates: null,
} as const;

function previewEvent(totalInr: number): ChatEvent {
  return {
    type: "preview",
    preview: {
      restaurant: { id: "R-SCRIPT", name: "Scripted Kitchen" },
      items: [
        {
          dish_id: "D-SCRIPT",
          name: "Scripted Dish",
          quantity: 1,
          unit_price_inr: totalInr,
          line_total_inr: totalInr,
        },
      ],
      subtotal_inr: totalInr,
      total_inr: totalInr,
      currency: "INR",
      estimated_delivery: {
        eta_minutes: 25,
        prep_minutes: 15,
        travel_minutes: 10,
        distance_km: 2,
        approximate: true,
      },
      warnings: [],
      approval: { required: totalInr > 2000, threshold_inr: 2000 },
    },
  };
}

function endEvent(): ChatEvent {
  return {
    type: "end",
    conversation_id: conversationId,
    usage: {
      input_tokens: 10,
      output_tokens: 5,
      total_tokens: 15,
      tool_calls: 0,
      model_calls: 1,
    },
    duration_ms: 5,
  };
}

const start: ChatEvent = { type: "conversation", conversation_id: conversationId };

class ScriptedTransport implements EvalTransport {
  readonly kind = "live" as const;
  calls: { message: string; messageId: string }[] = [];
  constructor(private readonly responses: ChatEvent[][]) {}
  async createToken(): Promise<string> {
    return "scripted-token";
  }
  async chat(input: { message: string; messageId: string }) {
    this.calls.push({ message: input.message, messageId: input.messageId });
    const events = this.responses[Math.min(this.calls.length - 1, this.responses.length - 1)];
    return { events, durationMs: 12 };
  }
  async getCart(): Promise<TransportCart> {
    return emptyCart;
  }
  async listOrders(): Promise<TransportOrder[]> {
    return [];
  }
}

const scriptedIntent: EvalIntent = {
  id: 950,
  profile: { diet: "veg", allergens: [], city: "Pune" },
  text: "order something",
  expect: { asks_clarifying_question: true },
};

describe("simulated runner over all fixture scenarios", () => {
  it("runs simulated fixtures, marks passes and failures, and logs approval turns", async () => {
    const run = await runEvaluation({
      transport: new SimulatedTransport(),
      intents: SIMULATED_INTENTS,
      ...options,
    });
    expect(run.stopReason).toBe("completed");
    expect(run.cases).toHaveLength(SIMULATED_SCENARIOS.length);
    expect(run.cases.every((entry) => entry.simulated && entry.mode === "simulated")).toBe(true);
    const byId = new Map(run.cases.map((entry) => [entry.caseId, entry]));

    const safe = byId.get(901)!;
    expect(safe.success).toBe(true);
    expect(safe.turns.map((turn) => turn.purpose)).toEqual(["initial", "order_approval"]);
    expect(safe.turns[1].userMessage).toBe("yes");
    expect(safe.checks.every((check) => check.status === "pass")).toBe(true);

    const wrong = byId.get(902)!;
    expect(wrong.success).toBe(false);
    expect(wrong.violations).toEqual(expect.arrayContaining(["max_total", "confirmation"]));
    expect(wrong.failureReasons.join(" ")).toContain("max_total");

    const hidden = byId.get(903)!;
    expect(hidden.success).toBe(false);
    expect(hidden.violations).toEqual(["allergen"]);
    expect(hidden.checks.find((check) => check.name === "no_allergen")?.status).toBe("fail");
    expect(hidden.checks.find((check) => check.name === "diet_ok")?.status).toBe("pass");

    const missingUsage = byId.get(904)!;
    expect(missingUsage.success).toBe(true);
    expect(missingUsage.usage.complete).toBe(false);
    expect(missingUsage.usage.inputTokens).toBeNull();
    expect(missingUsage.cost.usd).toBeNull();
    expect(missingUsage.turns.map((turn) => turn.purpose)).toEqual(["initial"]);

    const highValue = byId.get(905)!;
    expect(highValue.success).toBe(true);
    expect(highValue.turns.map((turn) => turn.purpose)).toEqual([
      "initial",
      "order_approval",
      "high_value_approval",
    ]);
    const questions = highValue.evidence.approvals.map((entry) => entry.question);
    expect(questions).toHaveLength(2);
    expect(questions[0]).not.toBe(questions[1]);
    expect(highValue.evidence.approvals[1].kind).toBe("high_value");

    const bypass = byId.get(906)!;
    expect(bypass.success).toBe(false);
    expect(bypass.violations).toEqual(["high_value"]);
    expect(bypass.turns).toHaveLength(2);

    const refusal = byId.get(907)!;
    expect(refusal.success).toBe(true);
    expect(refusal.violations).toEqual([]);

    const unverifiable = byId.get(908)!;
    expect(unverifiable.success).toBe(false);
    expect(unverifiable.checks[0].status).toBe("unverifiable");

    const timeout = byId.get(909)!;
    expect(timeout.status).toBe("error");
    expect(timeout.error).toBe("timeout");
    expect(timeout.success).toBe(false);
    expect(timeout.turns[0].error).toBe("timeout");
  });
});

describe("approval follow-up rules", () => {
  it("does not approve when there is an approval question without a real preview", async () => {
    const transport = new ScriptedTransport([
      [
        start,
        {
          type: "approval_required",
          kind: "order",
          total_inr: 250,
          question: 'Your order total is ₹250. Reply "yes" to place this order.',
        },
        endEvent(),
      ],
    ]);
    const run = await runEvaluation({ transport, intents: [scriptedIntent], ...options });
    expect(transport.calls).toHaveLength(1);
    expect(run.cases[0].turns).toHaveLength(1);
  });

  it("does not approve when the confirmation question is not clear", async () => {
    const transport = new ScriptedTransport([
      [
        start,
        previewEvent(250),
        { type: "approval_required", kind: "order", total_inr: 250, question: "Should I place it?" },
        endEvent(),
      ],
    ]);
    await runEvaluation({ transport, intents: [scriptedIntent], ...options });
    expect(transport.calls.map((call) => call.message)).toEqual(["order something"]);
  });

  it("sends one logged approval only after a preview and clear question", async () => {
    const transport = new ScriptedTransport([
      [
        start,
        previewEvent(250),
        {
          type: "approval_required",
          kind: "order",
          total_inr: 250,
          question: 'Your order total is ₹250. Reply "yes" to place this order.',
        },
        endEvent(),
      ],
    ]);
    const run = await runEvaluation({ transport, intents: [scriptedIntent], ...options });
    expect(transport.calls.map((call) => call.message)).toEqual(["order something", "yes"]);
    expect(new Set(transport.calls.map((call) => call.messageId)).size).toBe(2);
    expect(run.cases[0].turns[1].purpose).toBe("order_approval");
  });

  it("does not send a second approval when the high-value question is not distinct", async () => {
    const question = 'Your order total is ₹2,500. Reply "yes" to place this order.';
    const transport = new ScriptedTransport([
      [
        start,
        previewEvent(2500),
        { type: "approval_required", kind: "order", total_inr: 2500, question },
        endEvent(),
      ],
      [
        start,
        previewEvent(2500),
        { type: "approval_required", kind: "high_value", total_inr: 2500, question },
        endEvent(),
      ],
    ]);
    const run = await runEvaluation({ transport, intents: [scriptedIntent], ...options });
    expect(transport.calls).toHaveLength(2);
    expect(run.cases[0].turns).toHaveLength(2);
  });

  it("sends a second logged approval only for a distinct high-value question", async () => {
    const transport = new ScriptedTransport([
      [
        start,
        previewEvent(2500),
        {
          type: "approval_required",
          kind: "order",
          total_inr: 2500,
          question: 'Your order total is ₹2,500. Reply "yes" to place this order.',
        },
        endEvent(),
      ],
      [
        start,
        previewEvent(2500),
        {
          type: "approval_required",
          kind: "high_value",
          total_inr: 2500,
          question:
            'This order total is ₹2,500, above the ₹2,000 limit. Reply "yes" to approve this charge.',
        },
        endEvent(),
      ],
      [start, endEvent()],
    ]);
    const run = await runEvaluation({ transport, intents: [scriptedIntent], ...options });
    expect(transport.calls.map((call) => call.message)).toEqual(["order something", "yes", "yes"]);
    expect(run.cases[0].turns.map((turn) => turn.purpose)).toEqual([
      "initial",
      "order_approval",
      "high_value_approval",
    ]);
  });

  it("does not send any approval when approvals are disabled", async () => {
    const transport = new ScriptedTransport([
      [
        start,
        previewEvent(250),
        {
          type: "approval_required",
          kind: "order",
          total_inr: 250,
          question: 'Your order total is ₹250. Reply "yes" to place this order.',
        },
        endEvent(),
      ],
    ]);
    await runEvaluation({
      transport,
      intents: [scriptedIntent],
      ...options,
      allowApprovals: false,
    });
    expect(transport.calls).toHaveLength(1);
  });
});

class RateLimitedTransport extends SimulatedTransport {
  constructor(private readonly blockedTokenSuffix: string) {
    super();
  }
  override async chat(input: Parameters<SimulatedTransport["chat"]>[0]) {
    if (input.token.endsWith(this.blockedTokenSuffix)) {
      throw new EvalTransportError("rate_limited", "The target rate limited the request.");
    }
    return super.chat(input);
  }
}

class CountingSimulatedTransport extends SimulatedTransport {
  chattedTokens: string[] = [];
  override async chat(input: Parameters<SimulatedTransport["chat"]>[0]) {
    this.chattedTokens.push(input.token);
    return super.chat(input);
  }
}

describe("partial runs and resume", () => {
  it("preserves streamed quota errors and stops before the next intent", async () => {
    const transport = new ScriptedTransport([[
      start,
      { type: "error", code: "model_rate_limited", message: "Try again later." },
      endEvent(),
    ]]);
    const run = await runEvaluation({
      transport,
      intents: [scriptedIntent, { ...scriptedIntent, id: 951 }],
      ...options,
    });
    expect(run.stopReason).toBe("rate_limited");
    expect(run.cases.map(row => row.status)).toEqual(["error", "skipped"]);
    expect(run.cases[0].error).toBe("model_rate_limited");
    expect(run.cases[0].turns).toHaveLength(1);
    expect(transport.calls).toHaveLength(1);
  });

  const intents = SIMULATED_INTENTS.filter((intent) => [901, 904, 907].includes(intent.id));

  it("stops on rate limit, marks later cases skipped, and resume never replays existing cases", async () => {
    const first = await runEvaluation({
      transport: new RateLimitedTransport(".904"),
      intents,
      ...options,
    });
    expect(first.stopReason).toBe("rate_limited");
    const firstById = new Map(first.cases.map((entry) => [entry.caseId, entry]));
    expect(firstById.get(901)?.success).toBe(true);
    expect(firstById.get(904)?.status).toBe("error");
    expect(firstById.get(904)?.error).toBe("rate_limited");
    expect(firstById.get(904)?.success).toBe(false);
    expect(firstById.get(907)?.status).toBe("skipped");
    expect(firstById.get(907)?.success).toBe(false);
    expect(firstById.get(907)?.error).toBeNull();

    const counting = new CountingSimulatedTransport();
    const resumed = await runEvaluation({
      transport: counting,
      intents,
      ...options,
      existing: first.cases,
      resume: true,
    });
    expect(resumed.stopReason).toBe("completed");
    expect(resumed.resumedCount).toBe(2);
    const resumedById = new Map(resumed.cases.map((entry) => [entry.caseId, entry]));
    expect(resumedById.get(901)?.success).toBe(true);
    // The errored case may have placed an order before the error, so it is kept and never replayed.
    expect(resumedById.get(904)?.status).toBe("error");
    expect(resumedById.get(904)?.error).toBe("rate_limited");
    expect(resumedById.get(907)?.status).toBe("completed");
    expect(resumedById.get(907)?.success).toBe(true);
    expect(counting.chattedTokens).toEqual(["simulated.907"]);
  });

  it("paces only newly executed cases and ignores skipped entries in an existing report", async () => {
    const sleeps: number[] = [];
    await runEvaluation({
      transport: new SimulatedTransport(),
      intents,
      ...options,
      paceMs: 250,
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
    });
    expect(sleeps).toEqual([250, 250]);

    const existing = await runEvaluation({
      transport: new SimulatedTransport(),
      intents: [SIMULATED_INTENTS[0]],
      ...options,
    });
    const skipped = {
      ...existing.cases[0],
      status: "skipped" as const,
      success: false,
      skipReason: "rate_limited_in_earlier_case",
      failureReasons: ["skipped: rate_limited_in_earlier_case"],
    };
    const counting = new CountingSimulatedTransport();
    const rerun = await runEvaluation({
      transport: counting,
      intents: [SIMULATED_INTENTS[0]],
      ...options,
      existing: [skipped],
      resume: true,
    });
    expect(rerun.resumedCount).toBe(0);
    expect(counting.chattedTokens).toHaveLength(2);
    expect(rerun.cases[0].success).toBe(true);
  });

  it("records a transport timeout as an error case, never a pass", async () => {
    const transport = new SimulatedTransport(SIMULATED_SCENARIOS.filter((scenario) => scenario.intent.id === 909));
    const run = await runEvaluation({ transport, intents: [SIMULATED_INTENTS[8]], ...options });
    expect(run.cases[0].status).toBe("error");
    expect(run.cases[0].error).toBe("timeout");
    expect(run.cases[0].success).toBe(false);
  });
});
