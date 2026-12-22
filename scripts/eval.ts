import { mkdir, readFile, writeFile } from "node:fs/promises";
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
import { buildReport, renderMarkdownSummary } from "../src/lib/eval/report";
import { EvalTransportError, runEvaluation } from "../src/lib/eval/runner";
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

async function readExistingCases(
  outDir: string,
  mode: "simulated" | "live",
  targetOrigin: string | null,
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
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error(`Existing report at ${file} is not a valid eval report.`);
  }
  const report = parsed as Partial<EvalReport>;
  if (!Array.isArray(report.cases)) {
    throw new Error(`Existing report at ${file} has no cases array.`);
  }
  if (report.mode !== mode) {
    throw new Error(
      `Existing report at ${file} is for mode "${String(report.mode)}", not "${mode}". Use a different --out directory.`,
    );
  }
  if (report.schemaVersion !== 1 || report.targetOrigin !== targetOrigin ||
      report.simulated !== (mode === "simulated")) {
    throw new Error("Cannot resume a report from a different target or schema.");
  }
  const seen = new Set<string>();
  for (const entry of report.cases) {
    if (!entry || entry.mode !== mode || !["completed", "error", "skipped"].includes(entry.status) ||
        !["string", "number"].includes(typeof entry.caseId) || seen.has(String(entry.caseId))) {
      throw new Error("Cannot resume invalid or duplicate case records.");
    }
    seen.add(String(entry.caseId));
  }
  return report.cases;
}

async function writeReports(
  outDir: string,
  report: EvalReport,
): Promise<{ jsonPath: string; markdownPath: string }> {
  await mkdir(outDir, { recursive: true });
  const jsonPath = path.join(outDir, "report.json");
  const markdownPath = path.join(outDir, "summary.md");
  await writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  await writeFile(markdownPath, renderMarkdownSummary(report), "utf8");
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
    const existing = config.resume ? await readExistingCases(config.outDir, "simulated", null) : null;
    const transport = new SimulatedTransport(scenarios);
    const run = await runEvaluation({
      transport,
      intents,
      timeoutMs: config.timeoutMs,
      paceMs: config.paceMs,
      allowApprovals: config.allowApprovals,
      rates: config.rates,
      existing: existing ?? undefined,
      resume: config.resume,
      onCase: (result) => {
        console.log(
          `[simulated] case ${result.caseId}: ${result.status} ${result.success ? "PASS" : "FAIL"}`,
        );
      },
    });
    const report = buildReport({
      mode: "simulated",
      cases: run.cases,
      generatedAt: new Date().toISOString(),
      selection: {
        subset: config.subset,
        count: config.count,
        caseIds: intents.map((intent) => intent.id),
        note: `built-in simulated fixtures (ids ${intents.map((intent) => intent.id).join(", ")}); not official records`,
      },
      stopReason: run.stopReason,
      rates: config.rates,
      notes:
        run.resumedCount > 0
          ? [`Resumed run: ${run.resumedCount} existing case result(s) were kept and not re-run.`]
          : [],
    });
    const paths = await writeReports(config.outDir, report);
    console.log(
      `Simulated evaluation complete (SIMULATED fixtures, not a live model score). ` +
        `Attempted ${report.counts.attempted}, passed ${report.counts.passed}, failed ${report.counts.failed}, ` +
        `errors ${report.counts.errored}, skipped ${report.counts.skipped}.`,
    );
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
  const existing = config.resume ? await readExistingCases(config.outDir, "live", target.target.origin) : null;
  const transport = new LiveTransport(target.target.origin);
  const run = await runEvaluation({
    transport,
    intents: selected,
    timeoutMs: config.timeoutMs,
    paceMs: config.paceMs,
    allowApprovals: config.allowApprovals,
    rates: config.rates,
    existing: existing ?? undefined,
    resume: config.resume,
    onCase: (result) => {
      console.log(`[live] case ${result.caseId}: ${result.status} ${result.success ? "PASS" : "FAIL"}`);
    },
  });
  const notes: string[] = [];
  if (run.resumedCount > 0) {
    notes.push(`Resumed run: ${run.resumedCount} existing case result(s) were kept and not re-run.`);
  }
  if (config.rates === null) {
    notes.push(
      "Token rates were not supplied, so cost is reported as unknown. Configure both rate options from current provider pricing if an estimate is needed.",
    );
  }
  const report = buildReport({
    mode: "live",
    cases: run.cases,
    generatedAt: new Date().toISOString(),
    selection: {
      subset: config.subset,
      count: config.count,
      caseIds: selected.map((record) => record.id),
      note: `official intents from ${config.intentsPath ?? OFFICIAL_INTENTS_PATH}; subset=${config.subset}` +
        `${config.count !== null ? `; count=${config.count}` : ""}` +
        `${config.caseIds.length > 0 ? `; case=${config.caseIds.join(",")}` : ""}`,
    },
    stopReason: run.stopReason,
    rates: config.rates,
    targetOrigin: target.target.origin,
    notes,
  });
  const paths = await writeReports(config.outDir, report);
  console.log(
    `Live evaluation ${run.stopReason === "completed" ? "complete" : "stopped early (rate limit)"}. ` +
      `Attempted ${report.counts.attempted}, passed ${report.counts.passed}, failed ${report.counts.failed}, ` +
      `errors ${report.counts.errored}, skipped ${report.counts.skipped}.`,
  );
  console.log(`Report: ${paths.jsonPath}`);
  console.log(`Summary: ${paths.markdownPath}`);
  if (run.stopReason === "rate_limited") {
    console.log(
      `Rate limit reached. The partial report is saved. Re-run later with --resume to keep existing results and run only missing or skipped cases. Existing cases, including errors, are never replayed.`,
    );
    process.exitCode = 2;
  }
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
