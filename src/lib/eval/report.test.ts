import { describe, expect, it } from "vitest";
import { evaluateCase, summarizeUsage } from "./evaluate";
import {
  buildReport,
  nearestRankPercentile,
  renderMarkdownSummary,
} from "./report";
import { runEvaluation } from "./runner";
import { SIMULATED_INTENTS, SimulatedTransport } from "./simulated";
import type { CaseEvidence, EvalIntent } from "./types";

const selection = {
  subset: "all" as const,
  count: null,
  caseIds: [] as (number | string)[],
  intentsDigest: "test-digest",
  note: "simulated fixtures",
};

function passingCaseWithUsage(inputTokens: number, outputTokens: number) {
  const intent: EvalIntent = {
    id: 1,
    profile: { diet: "veg", allergens: [], city: "Pune" },
    text: "make it two",
    expect: { asks_clarifying_question: true },
  };
  const evidence: CaseEvidence = {
    turns: [
      {
        index: 0,
        purpose: "initial",
        userMessage: intent.text,
        assistantText: "Which dish would you like two of?",
        toolCalls: [],
        errors: [],
        previews: [],
        approvals: [],
        orderStatus: [],
        cartSummary: [],
        latencyMs: 40,
        usage: {
          inputTokens,
          outputTokens,
          totalTokens: inputTokens + outputTokens,
          toolCalls: 0,
          modelCalls: 1,
        },
        error: null,
      },
    ],
    carts: [],
    finalCart: null,
    previews: [],
    approvals: [],
    orders: [],
    dishFacts: {},
  };
  return evaluateCase(intent, evidence, {
    caseId: 1,
    mode: "live",
    status: "completed",
    error: null,
    skipReason: null,
    latencyMs: 40,
    rates: { inputUsdPerMillion: 1, outputUsdPerMillion: 2 },
  });
}

describe("percentile and aggregate report", () => {
  it("uses nearest-rank p95 and handles an empty sample", () => {
    expect(nearestRankPercentile([], 95)).toBeNull();
    expect(nearestRankPercentile([100, 200], 95)).toBe(200);
    expect(nearestRankPercentile([100, 200], 50)).toBe(100);
    const values = Array.from({ length: 20 }, (_, index) => index + 1);
    expect(nearestRankPercentile(values, 95)).toBe(19);
  });

  it("builds a simulated report with counts, violations, latency, usage and unknown cost", async () => {
    const run = await runEvaluation({
      transport: new SimulatedTransport(),
      intents: SIMULATED_INTENTS,
      timeoutMs: 1000,
      paceMs: 0,
      allowApprovals: true,
      rates: null,
    });
    const report = buildReport({
      mode: "simulated",
      cases: run.cases,
      generatedAt: "2026-12-22T00:00:00.000Z",
      selection: { ...selection, caseIds: SIMULATED_INTENTS.map((intent) => intent.id) },
      stopReason: run.stopReason,
      rates: null,
    });
    const partial = buildReport({
      mode: "simulated",
      cases: run.cases.slice(0, 1),
      generatedAt: report.generatedAt,
      selection: report.selection,
      stopReason: "rate_limited",
      rates: null,
    });
    expect(partial.counts.selected).toBe(9);
    expect(partial.counts.attempted).toBe(1);
    expect(report.simulated).toBe(true);
    expect(report.mode).toBe("simulated");
    expect(report.targetOrigin).toBeNull();
    expect(report.counts).toEqual({
      selected: 9,
      attempted: 9,
      completed: 8,
      errored: 1,
      skipped: 0,
      passed: 4,
      failed: 5,
      unverifiable: 2,
    });
    expect(report.taskSuccess.rate).toBeCloseTo(4 / 9, 3);
    expect(report.violations.byType).toEqual({
      diet: 0,
      allergen: 1,
      max_total: 1,
      confirmation: 1,
      high_value: 1,
    });
    expect(report.violations.total).toBe(4);
    expect(report.violations.casesWithViolations).toBe(3);
    expect(report.latencyMs.sampleSize).toBe(9);
    expect(report.latencyMs.p95).not.toBeNull();
    expect(report.tokenUsage.complete).toBe(false);
    expect(report.cost.usd).toBeNull();
    expect(report.failedCases.map((entry) => entry.caseId)).toEqual([902, 903, 906, 908, 909]);
    expect(report.explanationOfFailure).toContain("above ₹300");

    const markdown = renderMarkdownSummary(report);
    expect(markdown).toContain("SIMULATED FIXTURE RUN — not a live model evaluation");
    expect(markdown).toContain("| Task success rate | 4 / 9");
    expect(markdown).toContain("Cost (USD) | unknown");
    expect(markdown).toContain("Case 903");
    expect(markdown).toContain("| allergen | 1 |");
  });

  it("reports cost as unknown when rates are supplied but usage is missing", async () => {
    const run = await runEvaluation({
      transport: new SimulatedTransport(),
      intents: SIMULATED_INTENTS.filter((intent) => [904, 905].includes(intent.id)),
      timeoutMs: 1000,
      paceMs: 0,
      allowApprovals: true,
      rates: { inputUsdPerMillion: 0.15, outputUsdPerMillion: 0.6 },
    });
    const report = buildReport({
      mode: "simulated",
      cases: run.cases,
      generatedAt: "2026-12-22T00:00:00.000Z",
      selection,
      stopReason: "completed",
      rates: { inputUsdPerMillion: 0.15, outputUsdPerMillion: 0.6 },
    });
    expect(report.cost.usd).toBeNull();
    expect(report.cost.assumption).toContain("missing");
    expect(report.cost.rates).toEqual({ inputUsdPerMillion: 0.15, outputUsdPerMillion: 0.6 });
    expect(report.tokenUsage.complete).toBe(false);
  });

  it("estimates cost when usage is complete and rates are provided", () => {
    const result = passingCaseWithUsage(1000, 500);
    expect(result.cost.usd).toBeCloseTo((1000 * 1 + 500 * 2) / 1_000_000, 9);
    const report = buildReport({
      mode: "live",
      cases: [result],
      generatedAt: "2026-12-22T00:00:00.000Z",
      selection,
      stopReason: "completed",
      rates: { inputUsdPerMillion: 1, outputUsdPerMillion: 2 },
      targetOrigin: "https://example.test",
    });
    expect(report.simulated).toBe(false);
    expect(report.cost.usd).toBeCloseTo(0.002, 9);
    expect(report.taskSuccess.rate).toBe(1);
    const markdown = renderMarkdownSummary(report);
    expect(markdown).toContain("LIVE EVALUATION RUN");
    expect(markdown).not.toContain("SIMULATED FIXTURE RUN");
    expect(markdown).toContain("$0.002000");
  });

  it("does not count skipped cases in the success denominator", () => {
    const result = passingCaseWithUsage(100, 10);
    const skipped = evaluateCase(
      { ...result.intent, id: 2 },
      {
        turns: [],
        carts: [],
        finalCart: null,
        previews: [],
        approvals: [],
        orders: [],
        dishFacts: {},
      },
      {
        caseId: 2,
        mode: "live",
        status: "skipped",
        error: null,
        skipReason: "rate_limited_in_earlier_case",
        latencyMs: 0,
        rates: null,
      },
    );
    const report = buildReport({
      mode: "live",
      cases: [result, skipped],
      generatedAt: "2026-12-22T00:00:00.000Z",
      selection,
      stopReason: "rate_limited",
      rates: null,
      notes: [],
    });
    expect(report.counts).toMatchObject({ attempted: 1, completed: 1, skipped: 1, passed: 1, failed: 0 });
    expect(report.taskSuccess).toMatchObject({ passed: 1, attempted: 1, rate: 1 });
    expect(report.notes.join(" ")).toContain("Resume keeps existing case results");
  });

  it("summarizes usage as complete only when all turns report all token fields", () => {
    const base = {
      index: 0,
      purpose: "initial" as const,
      userMessage: "x",
      assistantText: "y",
      toolCalls: [],
      errors: [],
      previews: [],
      approvals: [],
      orderStatus: [],
      cartSummary: [],
      latencyMs: 1,
      error: null,
    };
    const complete = summarizeUsage([
      { ...base, usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3, toolCalls: 0, modelCalls: 1 } },
    ]);
    expect(complete.complete).toBe(true);
    const incomplete = summarizeUsage([
      { ...base, usage: { inputTokens: 1, toolCalls: 0, modelCalls: 1 } },
    ]);
    expect(incomplete.complete).toBe(false);
    expect(incomplete.outputTokens).toBeNull();
    expect(summarizeUsage([{ ...base, usage: null }]).complete).toBe(false);
  });
});

it("states when a fallback model answered part of an evaluation", () => {
  const entry = passingCaseWithUsage(10, 5);
  const build = (fallbackModelCalls?: number) =>
    buildReport({
      mode: "live",
      generatedAt: "2026-12-25T00:00:00.000Z",
      selection: { ...selection, caseIds: [1] },
      stopReason: "completed",
      cases: [{ ...entry, usage: { ...entry.usage, ...(fallbackModelCalls ? { fallbackModelCalls } : {}) } }],
      rates: null,
    });
  expect(build().notes.join(" ")).not.toContain("fallback model");
  expect(renderMarkdownSummary(build(2))).toContain("2 model call(s) were answered by the fallback model");
});
