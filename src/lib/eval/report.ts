import type {
  CaseResult,
  CostRates,
  EvalReport,
  ViolationType,
} from "./types";

// Keep in sync with src/lib/ai/groq.ts (server-only file).
export const EVAL_MODEL_NAME = "openai/gpt-oss-120b";

export const VIOLATION_TYPES: ViolationType[] = [
  "diet",
  "allergen",
  "max_total",
  "confirmation",
  "high_value",
];

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function nearestRankPercentile(values: readonly number[], percentile: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((percentile / 100) * sorted.length);
  const index = Math.min(sorted.length - 1, Math.max(0, rank - 1));
  return sorted[index];
}

export type BuildReportInput = {
  mode: "simulated" | "live";
  cases: CaseResult[];
  generatedAt: string;
  selection: EvalReport["selection"];
  stopReason: "completed" | "rate_limited" | "budget_exhausted";
  rates: CostRates | null;
  targetOrigin?: string | null;
  notes?: string[];
};

export function buildReport(input: BuildReportInput): EvalReport {
  const { cases, rates } = input;
  const attemptedCases = cases.filter((entry) => entry.status === "completed" || entry.status === "error");
  const completed = cases.filter((entry) => entry.status === "completed").length;
  const errored = cases.filter((entry) => entry.status === "error").length;
  const skipped = cases.filter((entry) => entry.status === "skipped").length;
  const passed = attemptedCases.filter((entry) => entry.success).length;
  const attempted = attemptedCases.length;
  const unverifiable = attemptedCases.reduce(
    (sum, entry) => sum + entry.checks.filter((check) => check.status === "unverifiable").length,
    0,
  );

  const byType = Object.fromEntries(VIOLATION_TYPES.map((type) => [type, 0])) as Record<
    ViolationType,
    number
  >;
  let casesWithViolations = 0;
  for (const entry of attemptedCases) {
    if (entry.violations.length > 0) casesWithViolations += 1;
    for (const violation of new Set(entry.violations)) {
      byType[violation] += 1;
    }
  }
  const violationTotal = Object.values(byType).reduce((sum, value) => sum + value, 0);

  const toolCallTotal = attemptedCases.reduce((sum, entry) => sum + entry.toolCalls, 0);
  const latencies = attemptedCases.map((entry) => entry.latencyMs);
  const meanLatency =
    latencies.length > 0 ? round(latencies.reduce((sum, value) => sum + value, 0) / latencies.length) : null;

  const knownInputs = attemptedCases.map((entry) => entry.usage.inputTokens);
  const knownOutputs = attemptedCases.map((entry) => entry.usage.outputTokens);
  const knownTotals = attemptedCases.map((entry) => entry.usage.totalTokens);
  const sumKnown = (values: (number | null)[]): number | null => {
    if (values.length === 0 || values.every((value) => value === null)) return null;
    return values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  };
  const tokenInput = sumKnown(knownInputs);
  const tokenOutput = sumKnown(knownOutputs);
  const tokenTotal = sumKnown(knownTotals);
  const turnsWithUsage = attemptedCases.reduce((sum, entry) => sum + entry.usage.turnsWithUsage, 0);
  const turnsTotal = attemptedCases.reduce((sum, entry) => sum + entry.usage.turnsTotal, 0);
  const usageComplete =
    attemptedCases.length > 0 &&
    attemptedCases.every((entry) => entry.usage.complete) &&
    tokenInput !== null &&
    tokenOutput !== null &&
    tokenTotal !== null;

  let costUsd: number | null = null;
  let costAssumption: string;
  if (attemptedCases.length === 0) {
    costUsd = null;
    costAssumption = "Cost is unknown: no completed or errored cases were recorded.";
  } else if (!rates) {
    costUsd = null;
    costAssumption =
      "Cost is unknown: no token rates were configured for this run (pass both rate options to estimate).";
  } else if (attemptedCases.some((entry) => entry.cost.usd === null)) {
    costUsd = null;
    costAssumption =
      "Cost is unknown: token usage is missing for at least one model call; partial costs are not reported as a total.";
  } else {
    costUsd = round(
      attemptedCases.reduce((sum, entry) => sum + (entry.cost.usd ?? 0), 0),
      6,
    );
    costAssumption =
      `Estimated from configured token rates: $${rates.inputUsdPerMillion}/M input, ` +
      `$${rates.outputUsdPerMillion}/M output. Excludes provider-side retries, cached-token discounts and other fees.`;
  }

  const failedCases = cases
    .filter((entry) => entry.status !== "completed" || !entry.success)
    .map((entry) => ({
      caseId: entry.caseId,
      status: entry.status,
      reasons:
        entry.failureReasons.length > 0
          ? entry.failureReasons
          : [entry.error ?? entry.skipReason ?? "failed"],
    }));
  const explainedFailure =
    attemptedCases.find(
      (entry) => entry.status === "completed" && !entry.success && entry.failureExplanation,
    ) ??
    attemptedCases.find((entry) => entry.failureExplanation);

  const notes = [...(input.notes ?? [])];
  if (input.mode === "simulated") {
    notes.unshift(
      "SIMULATED fixture run: every case uses built-in synthetic events, tool results and catalogue facts. This is not a live model evaluation and is not a competition score.",
    );
  }
  if (input.mode === "live") {
    notes.unshift(
      "LIVE run against the configured target. Verify the target, model and catalogue before citing these numbers.",
    );
  }
  if (unverifiable > 0) {
    notes.push(
      `${unverifiable} check(s) were unverifiable because structured evidence or metadata was missing. Unverifiable checks are not passes.`,
    );
  }
  const fallbackModelCalls = attemptedCases.reduce(
    (sum, entry) => sum + (entry.usage.fallbackModelCalls ?? 0),
    0,
  );
  if (fallbackModelCalls > 0) {
    notes.push(
      `${fallbackModelCalls} model call(s) were answered by the fallback model, so these results do not measure ${EVAL_MODEL_NAME} alone.`,
    );
  }
  if (!usageComplete && attempted > 0) {
    notes.push(
      `Token usage is incomplete (${turnsWithUsage}/${turnsTotal} turns reported tokens). Missing token counts are not estimated.`,
    );
  }
  if (input.stopReason === "rate_limited") {
    notes.push(
      "Run stopped early after a rate limit. The partial report was saved. Resume keeps existing case results and runs only missing or skipped cases; a purchase is never replayed.",
    );
  }
  if (input.stopReason === "budget_exhausted") {
    notes.push(
      "Run stopped early because a budget threshold was reached or required usage was unavailable. The partial report was saved and remaining cases were skipped.",
    );
  }

  return {
    schemaVersion: 1,
    simulated: input.mode === "simulated",
    mode: input.mode,
    generatedAt: input.generatedAt,
    model: EVAL_MODEL_NAME,
    targetOrigin: input.mode === "live" ? (input.targetOrigin ?? null) : null,
    selection: input.selection,
    stopReason: input.stopReason,
    counts: {
      selected: input.selection.caseIds.length,
      attempted,
      completed,
      errored,
      skipped,
      passed,
      failed: attempted - passed,
      unverifiable,
    },
    taskSuccess: {
      passed,
      attempted,
      rate: attempted > 0 ? round(passed / attempted, 4) : null,
      denominator: "attempted cases (completed + error); skipped cases are excluded and never count as passes",
    },
    violations: {
      total: violationTotal,
      casesWithViolations,
      byType,
    },
    toolCalls: {
      total: toolCallTotal,
      average: attempted > 0 ? round(toolCallTotal / attempted, 2) : null,
    },
    latencyMs: {
      mean: meanLatency,
      p95: nearestRankPercentile(latencies, 95),
      sampleSize: latencies.length,
      method: "nearest-rank p95 over attempted cases (completed + error); latency is wall-clock time per case including turns and server-side retries",
    },
    tokenUsage: {
      inputTokens: tokenInput,
      outputTokens: tokenOutput,
      totalTokens: tokenTotal,
      toolCalls: attemptedCases.reduce((sum, entry) => sum + entry.usage.toolCalls, 0),
      modelCalls: attemptedCases.reduce((sum, entry) => sum + entry.usage.modelCalls, 0),
      complete: usageComplete,
      turnsWithUsage,
      turnsTotal,
    },
    cost: {
      usd: costUsd,
      assumption: costAssumption,
      rates,
    },
    cases,
    failedCases,
    explanationOfFailure: explainedFailure?.failureExplanation ?? null,
    notes,
  };
}

function mdCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

export function renderMarkdownSummary(report: EvalReport): string {
  const lines: string[] = [];
  lines.push("# Twiggy Genie evaluation summary");
  lines.push("");
  if (report.simulated) {
    lines.push("> **SIMULATED FIXTURE RUN — not a live model evaluation.**");
    lines.push("> Results below come from built-in synthetic fixtures that test the runner and checks.");
  } else {
    lines.push("> **LIVE EVALUATION RUN** against the configured target.");
  }
  lines.push("");
  lines.push(`- Generated: ${report.generatedAt}`);
  lines.push(`- Mode: ${report.mode}`);
  lines.push(`- Model: ${report.model}`);
  if (report.targetOrigin) lines.push(`- Target origin: ${report.targetOrigin}`);
  lines.push(`- Selection: ${report.selection.note}`);
  lines.push(`- Stop reason: ${report.stopReason}`);
  lines.push("");
  lines.push("## Results");
  lines.push("");
  lines.push("| Metric | Value |");
  lines.push("| --- | --- |");
  lines.push(`| Selected (eligible) | ${report.counts.selected} |`);
  lines.push(`| Attempted | ${report.counts.attempted} |`);
  lines.push(`| Completed | ${report.counts.completed} |`);
  lines.push(`| Errors | ${report.counts.errored} |`);
  lines.push(`| Skipped | ${report.counts.skipped} |`);
  lines.push(`| Passed | ${report.counts.passed} |`);
  lines.push(`| Failed | ${report.counts.failed} |`);
  lines.push(`| Unverifiable checks | ${report.counts.unverifiable} |`);
  lines.push(
    `| Task success rate | ${report.counts.passed} / ${report.counts.attempted}` +
      (report.taskSuccess.rate === null ? " (n/a)" : ` (${(report.taskSuccess.rate * 100).toFixed(1)}%)`) +
      " |",
  );
  lines.push(`| Average MCP tool calls | ${report.toolCalls.average ?? "n/a"} (total ${report.toolCalls.total}) |`);
  lines.push(
    `| Latency mean / p95 | ${report.latencyMs.mean ?? "n/a"} ms / ${report.latencyMs.p95 ?? "n/a"} ms (n=${report.latencyMs.sampleSize}) |`,
  );
  lines.push(
    `| Token usage (input / output / total) | ${report.tokenUsage.inputTokens ?? "unknown"} / ${report.tokenUsage.outputTokens ?? "unknown"} / ${report.tokenUsage.totalTokens ?? "unknown"}${report.tokenUsage.complete ? "" : " (incomplete)"} |`,
  );
  lines.push(
    `| Model calls / turns with usage | ${report.tokenUsage.modelCalls} / ${report.tokenUsage.turnsWithUsage} of ${report.tokenUsage.turnsTotal} turns |`,
  );
  lines.push(
    `| Cost (USD) | ${report.cost.usd === null ? "unknown" : `$${report.cost.usd.toFixed(6)} (estimated)`} |`,
  );
  lines.push("");
  lines.push(`Cost assumption: ${report.cost.assumption}`);
  lines.push("");
  lines.push(`Success-rate denominator: ${report.taskSuccess.denominator}.`);
  lines.push(`Latency method: ${report.latencyMs.method}.`);
  lines.push("");
  lines.push("## Actual constraint violations by type");
  lines.push("");
  lines.push("| Type | Cases with violation |");
  lines.push("| --- | --- |");
  for (const type of VIOLATION_TYPES) {
    lines.push(`| ${type} | ${report.violations.byType[type]} |`);
  }
  lines.push(`| **Total (case/type pairs)** | **${report.violations.total}** (${report.violations.casesWithViolations} case(s)) |`);
  lines.push("");
  lines.push("## Failed or incomplete cases");
  lines.push("");
  if (report.failedCases.length === 0) {
    lines.push("None.");
  } else {
    for (const failure of report.failedCases) {
      lines.push(`- Case ${failure.caseId} (${failure.status}): ${mdCell(failure.reasons.join("; "))}`);
    }
  }
  if (report.explanationOfFailure) {
    lines.push("");
    lines.push(`Observed failure example: ${mdCell(report.explanationOfFailure)}`);
  }
  lines.push("");
  lines.push("## Notes");
  lines.push("");
  for (const note of report.notes) {
    lines.push(`- ${mdCell(note)}`);
  }
  lines.push("");
  return lines.join("\n");
}
