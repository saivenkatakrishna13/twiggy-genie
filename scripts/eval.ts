import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  EVAL_HELP,
  parseEvalArgs,
  type EvalCliConfig,
} from "../src/lib/eval/cli-args";
import {
  DEFAULT_EVAL_BUDGET_INR,
  IntentValidationError,
  IntentsFileMissingError,
  OFFICIAL_INTENTS_PATH,
  SUBSET_CORE28_IDS,
  loadOfficialIntents,
  selectIntents,
  summarizeIntents,
} from "../src/lib/eval/intents";
import { LiveTransport } from "../src/lib/eval/live";
import { buildReport, renderMarkdownSummary, EVAL_MODEL_NAME } from "../src/lib/eval/report";
import { EvalTransportError, emptyEvidence, runEvaluation, type EvalTransport } from "../src/lib/eval/runner";
import { evaluateCase } from "../src/lib/eval/evaluate";
import { createLiveReport, intentsDigest, validateResumeReport, writeFileAtomic } from "../src/lib/eval/checkpoint";
import {
  SIMULATED_SCENARIOS,
  SimulatedTransport,
} from "../src/lib/eval/simulated";
import { parseTrustedTarget } from "../src/lib/eval/target";
import type { CaseResult, EvalIntent, EvalReport } from "../src/lib/eval/types";

// Offline-safe evaluation CLI. The default mode validates the official intents
// and prints the plan without any network request. --simulated runs built-in
// synthetic fixtures. --live requires an explicit flag and a trusted target.

function fail(message: string): void {
  console.error(message);
  process.exitCode = 1;
}

function parseOfficialCaseIds(rawCaseIds: readonly string[]): number[] {
  const ids: number[] = [];
  for (const raw of rawCaseIds) {
    if (!/^\d+$/.test(raw)) {
      throw new IntentValidationError(`Official case ids must be whole numbers (got "${raw}").`);
    }
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new IntentValidationError(`Official case id "${raw}" is not valid.`);
    }
    if (!ids.includes(value)) ids.push(value);
  }
  return ids;
}

function selectOfficial(records: readonly EvalIntent[], config: EvalCliConfig): EvalIntent[] {
  const ids = parseOfficialCaseIds(config.caseIds);
  return selectIntents(records, {
    subset: config.subset,
    ...(ids.length > 0 ? { ids } : {}),
    ...(config.count !== null ? { count: config.count } : {}),
  });
}

function selectSimulated(config: EvalCliConfig) {
  let scenarios = SIMULATED_SCENARIOS;
  if (config.caseIds.length > 0) {
    const ids = parseOfficialCaseIds(config.caseIds);
    const valid = new Set(SIMULATED_SCENARIOS.map((scenario) => scenario.intent.id));
    const unknown = ids.filter((id) => !valid.has(id));
    if (unknown.length > 0) {
      throw new IntentValidationError(
        `Unknown simulated case id(s): ${unknown.join(", ")}. Valid simulated ids: ${[...valid].join(", ")}.`,
      );
    }
    scenarios = ids.map((id) => SIMULATED_SCENARIOS.find((scenario) => scenario.intent.id === id)!);
  }
  if (config.count !== null) scenarios = scenarios.slice(0, config.count);
  if (scenarios.length === 0) throw new IntentValidationError("Simulated selection is empty.");
  return scenarios;
}

type CheckpointContext = {
  config: EvalCliConfig;
  mode: "simulated" | "live";
  targetOrigin: string | null;
  selected: EvalIntent[];
  selection: EvalReport["selection"];
  baseNotes: string[];
};

async function readExistingCases(
  outDir: string,
  expected: {
    mode: "simulated" | "live";
    targetOrigin: string | null;
    model: string;
    simulated: boolean;
    intents: readonly EvalIntent[];
    caseIds: readonly (number | string)[];
  },
): Promise<CaseResult[]> {
  const file = path.join(outDir, "report.json");
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    throw new Error(`Could not read existing report at ${file}.`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`Existing report at ${file} is not valid JSON.`);
  }
  const checked = validateResumeReport(parsed, expected);
  if (!checked.ok) {
    const hint = checked.error.includes("Use a different") ? "" : " Use a different --out directory.";
    throw new Error(`Cannot resume from ${file}: ${checked.error}${hint}`);
  }
  return checked.cases;
}

async function writeReports(
  outDir: string,
  report: EvalReport,
): Promise<{ jsonPath: string; markdownPath: string }> {
  const jsonPath = path.join(outDir, "report.json");
  const markdownPath = path.join(outDir, "summary.md");
  await writeFileAtomic(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  await writeFileAtomic(markdownPath, renderMarkdownSummary(report));
  return { jsonPath, markdownPath };
}

function printPlan(records: EvalIntent[], selected: EvalIntent[], config: EvalCliConfig): void {
  const summary = summarizeIntents(records);
  console.log("Official intents validated offline.");
  console.log(`- File: ${config.intentsPath ?? OFFICIAL_INTENTS_PATH} (kept out of Git; not modified)`);
  console.log(`- Records: ${summary.count}; cities: ${summary.cities.join(", ")}`);
  console.log(
    `- Expect counts: ${Object.entries(summary.expectKeyCounts)
      .map(([key, count]) => `${key}=${count}`)
      .join(", ")}`,
  );
  console.log(
    `- Deterministic subset core28: ids ${SUBSET_CORE28_IDS[0]}-${SUBSET_CORE28_IDS[SUBSET_CORE28_IDS.length - 1]} ` +
      `(${summary.core28.count} records, covers all behaviors: ${summary.core28.coversAllBehaviors ? "yes" : `no (${summary.core28.missingBehaviors.join(", ")})`}, ` +
      `covers all cities: ${summary.core28.coversAllCities ? "yes" : `no (${summary.core28.missingCities.join(", ")})`})`,
  );
  console.log(
    `- Live profile budget: supplied profile budget, or the documented neutral default of ₹${DEFAULT_EVAL_BUDGET_INR} when absent; never inferred from expect.`,
  );
  console.log(
    `- Selection: subset=${config.subset}${config.count !== null ? `, count=${config.count}` : ""}` +
      `${config.caseIds.length > 0 ? `, case=${config.caseIds.join(",")}` : ""}`,
  );
  console.log(`- Selected ${selected.length} case(s): ${selected.map((record) => record.id).join(", ")}`);
  console.log("No network calls were made. This plan contains no evaluation results.");
  console.log(
    "Run offline smoke fixtures with `npm run eval:smoke`. Run live evaluation only deliberately with `npm run eval:live -- --target <trusted-origin>`.",
  );
}

// Runs a selection with atomic progress checkpoints after every case. A case
// is first written as an explicit "interrupted" error; if the process dies
// mid-case, resume keeps that record and never replays the uncertain case.
async function runWithCheckpoints(options: {
  context: CheckpointContext;
  transport: EvalTransport;
  existing: CaseResult[] | null;
}): Promise<{ run: Awaited<ReturnType<typeof runEvaluation>>; report: EvalReport }> {
  const { context, transport, existing } = options;
  const { config, mode, targetOrigin, selection } = context;
  const results = new Map<string, CaseResult>();
  if (config.resume && existing) {
    for (const entry of existing) results.set(String(entry.caseId), entry);
  }
  const ordered = () =>
    context.selected
      .map((intent) => results.get(String(intent.id)))
      .filter((entry): entry is CaseResult => entry !== undefined);
  const currentStopReason = (): "completed" | "rate_limited" | "budget_exhausted" =>
    ordered().some((entry) => entry.error === "rate_limited" || entry.error === "model_rate_limited")
      ? "rate_limited"
      : ordered().some((entry) => entry.error === "budget_exhausted" || entry.skipReason === "budget_exhausted_in_earlier_case")
        ? "budget_exhausted"
        : "completed";
  const interruptedNotes = (): string[] =>
    ordered().some((entry) => entry.error === "interrupted")
      ? [
          "One or more cases were interrupted mid-run and are recorded as errors. They are never replayed by --resume.",
        ]
      : [];
  const build = (stopReason = currentStopReason()) =>
    buildReport({
      mode,
      cases: ordered(),
      generatedAt: new Date().toISOString(),
      selection,
      stopReason,
      rates: config.rates,
      ...(mode === "live" ? { targetOrigin } : {}),
      notes: [...context.baseNotes, ...interruptedNotes()],
    });
  const persist = async () => {
    const report = build();
    await writeReports(config.outDir, report);
    return report;
  };

  if (mode === "live" && !config.resume) {
    await createLiveReport(path.join(config.outDir, "report.json"), JSON.stringify(build()));
  }
  await persist();
  const run = await runEvaluation({
    transport,
    intents: context.selected,
    timeoutMs: config.timeoutMs,
    paceMs: config.paceMs,
    turnPaceMs: config.turnPaceMs,
    allowApprovals: config.allowApprovals,
    rates: config.rates,
    budget:
      config.maxModelCalls !== null || config.maxTotalTokens !== null
        ? { maxModelCalls: config.maxModelCalls, maxTotalTokens: config.maxTotalTokens }
        : null,
    existing: existing ?? undefined,
    resume: config.resume,
    onCaseStart: async (intent) => {
      results.set(
        String(intent.id),
        evaluateCase(intent, emptyEvidence(), {
          caseId: intent.id,
          mode: transport.kind,
          status: "error",
          error: "interrupted",
          skipReason: null,
          latencyMs: 0,
          rates: config.rates,
        }),
      );
      await persist();
    },
    onCase: async (result) => {
      results.set(String(result.caseId), result);
      console.log(
        `[${mode}] case ${result.caseId}: ${result.status} ${result.success ? "PASS" : "FAIL"}`,
      );
      await persist();
    },
  });
  const report = build(run.stopReason);
  await writeReports(config.outDir, report);
  return { run, report };
}

async function main(): Promise<void> {
  const parsedArgs = parseEvalArgs(process.argv.slice(2));
  if (!parsedArgs.ok) {
    fail(parsedArgs.error);
    return;
  }
  const config = parsedArgs.config;
  if (config.help) {
    console.log(EVAL_HELP);
    return;
  }

  if (config.mode === "plan") {
    const records = await loadOfficialIntents(config.intentsPath ?? OFFICIAL_INTENTS_PATH);
    const selected = selectOfficial(records, config);
    printPlan(records, selected, config);
    return;
  }

  if (config.mode === "simulated") {
    const scenarios = selectSimulated(config);
    const intents = scenarios.map((scenario) => scenario.intent);
    const selection: EvalReport["selection"] = {
      subset: config.subset,
      count: config.count,
      caseIds: intents.map((intent) => intent.id),
      intentsDigest: intentsDigest(intents),
      note: `built-in simulated fixtures (ids ${intents.map((intent) => intent.id).join(", ")}); not official records`,
    };
    const existing = config.resume
      ? await readExistingCases(config.outDir, {
          mode: "simulated",
          targetOrigin: null,
          model: EVAL_MODEL_NAME,
          simulated: true,
          intents,
          caseIds: selection.caseIds,
        })
      : null;
    const transport = new SimulatedTransport(scenarios);
    const { run, report } = await runWithCheckpoints({
      context: {
        config,
        mode: "simulated",
        targetOrigin: null,
        selected: intents,
        selection,
        baseNotes: runNotes(config),
      },
      transport,
      existing,
    });
    const paths = { jsonPath: path.join(config.outDir, "report.json"), markdownPath: path.join(config.outDir, "summary.md") };
    console.log(
      `Simulated evaluation complete (SIMULATED fixtures, not a live model score). ` +
        `Attempted ${report.counts.attempted}, passed ${report.counts.passed}, failed ${report.counts.failed}, ` +
        `errors ${report.counts.errored}, skipped ${report.counts.skipped}.`,
    );
    if (run.resumedCount > 0) console.log(`Resumed: ${run.resumedCount} existing case result(s) kept.`);
    console.log(`Report: ${paths.jsonPath}`);
    console.log(`Summary: ${paths.markdownPath}`);
    return;
  }

  // Explicit live mode. This branch is never reached without --live --target.
  const target = parseTrustedTarget(config.target ?? undefined);
  if (!target.ok) {
    fail(target.reason);
    return;
  }
  const records = await loadOfficialIntents(config.intentsPath ?? OFFICIAL_INTENTS_PATH);
  const selected = selectOfficial(records, config);
  const selection: EvalReport["selection"] = {
    subset: config.subset,
    count: config.count,
    caseIds: selected.map((record) => record.id),
    intentsDigest: intentsDigest(selected),
    note:
      `official intents from ${config.intentsPath ?? OFFICIAL_INTENTS_PATH}; subset=${config.subset}` +
      `${config.count !== null ? `; count=${config.count}` : ""}` +
      `${config.caseIds.length > 0 ? `; case=${config.caseIds.join(",")}` : ""}`,
  };
  const existing = config.resume
    ? await readExistingCases(config.outDir, {
        mode: "live",
        targetOrigin: target.target.origin,
        model: EVAL_MODEL_NAME,
        simulated: false,
        intents: selected,
        caseIds: selection.caseIds,
      })
    : null;
  const transport = new LiveTransport(target.target.origin);
  const { run, report } = await runWithCheckpoints({
    context: {
      config,
      mode: "live",
      targetOrigin: target.target.origin,
      selected,
      selection,
      baseNotes: runNotes(config),
    },
    transport,
    existing,
  });
  const paths = { jsonPath: path.join(config.outDir, "report.json"), markdownPath: path.join(config.outDir, "summary.md") };
  const stoppedLabel =
    run.stopReason === "completed"
      ? "complete"
      : run.stopReason === "rate_limited"
        ? "stopped early (rate limit)"
        : "stopped early (budget exhausted)";
  console.log(
    `Live evaluation ${stoppedLabel}. ` +
      `Attempted ${report.counts.attempted}, passed ${report.counts.passed}, failed ${report.counts.failed}, ` +
      `errors ${report.counts.errored}, skipped ${report.counts.skipped}.`,
  );
  if (run.resumedCount > 0) console.log(`Resumed: ${run.resumedCount} existing case result(s) kept.`);
  console.log(`Report: ${paths.jsonPath}`);
  console.log(`Summary: ${paths.markdownPath}`);
  if (run.stopReason === "rate_limited") {
    console.log(
      `Rate limit reached. The partial report is saved. Re-run later with --resume to keep existing results and run only missing or skipped cases. Existing cases, including errors, are never replayed.`,
    );
    process.exitCode = 2;
  } else if (run.stopReason === "budget_exhausted") {
    console.log(
      "Budget threshold reached or required usage missing. The partial report is saved; remaining cases were skipped. Resume only within the approved budget.",
    );
    process.exitCode = 3;
  }
}

function runNotes(config: EvalCliConfig): string[] {
  const notes: string[] = [];
  if (config.resume) {
    notes.push("Resumed run: existing completed or errored case results are kept and never re-run.");
  }
  if (config.mode === "live" && config.rates === null) {
    notes.push(
      "Token rates were not supplied, so cost is reported as unknown. Configure both rate options from current provider pricing if an estimate is needed.",
    );
  }
  if (config.maxModelCalls !== null || config.maxTotalTokens !== null) {
    notes.push(
      `Local spend caps for this run: max model calls=${config.maxModelCalls ?? "none"}, max total tokens=${config.maxTotalTokens ?? "none"} (reported usage only; checked before each model turn). Caps apply per invocation, not across resume runs.`,
    );
  }
  return notes;
}

main().catch((error: unknown) => {
  if (
    error instanceof IntentValidationError ||
    error instanceof IntentsFileMissingError ||
    error instanceof EvalTransportError
  ) {
    fail(error.message);
  } else if (error instanceof Error) {
    fail(error.message);
  } else {
    fail("Evaluation failed.");
  }
});
