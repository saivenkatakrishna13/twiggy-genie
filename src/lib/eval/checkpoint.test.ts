import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createLiveReport, validateResumeReport, intentsDigest, writeFileAtomic } from "./checkpoint";
import { EVAL_MODEL_NAME } from "./report";
import type { EvalIntent, EvalReport } from "./types";

const intents: EvalIntent[] = [
  { id: 1, profile: { diet: "veg", allergens: [], city: "Pune" }, text: "Find dinner", expect: { diet_ok: true } },
  { id: 2, profile: { diet: "nonveg", allergens: ["peanut"], city: "Delhi" }, text: "Find lunch", expect: { diet_ok: true } },
];

function validReport(overrides: Partial<EvalReport> = {}): EvalReport {
  const digest = intentsDigest(intents);
  return {
    schemaVersion: 1,
    simulated: false,
    mode: "live",
    generatedAt: "2026-12-24T00:00:00.000Z",
    model: EVAL_MODEL_NAME,
    targetOrigin: "http://127.0.0.1:3000",
    selection: {
      subset: "all",
      count: null,
      caseIds: intents.map((intent) => intent.id),
      intentsDigest: digest,
      note: "test",
    },
    stopReason: "completed",
    counts: { selected: 0, attempted: 0, completed: 0, errored: 0, skipped: 0, passed: 0, failed: 0, unverifiable: 0 },
    taskSuccess: { passed: 0, attempted: 0, rate: null, denominator: "attempted cases" },
    violations: { total: 0, casesWithViolations: 0, byType: { diet: 0, allergen: 0, max_total: 0, confirmation: 0, high_value: 0 } },
    toolCalls: { total: 0, average: null },
    latencyMs: { mean: null, p95: null, sampleSize: 0, method: "nearest-rank" },
    tokenUsage: { inputTokens: null, outputTokens: null, totalTokens: null, toolCalls: 0, modelCalls: 0, complete: false, turnsWithUsage: 0, turnsTotal: 0 },
    cost: { usd: null, assumption: "unknown", rates: null },
    cases: [],
    failedCases: [],
    explanationOfFailure: null,
    notes: [],
    ...overrides,
  };
}

const expected = {
  mode: "live" as const,
  targetOrigin: "http://127.0.0.1:3000",
  model: EVAL_MODEL_NAME,
  simulated: false,
  intents,
  caseIds: intents.map((intent) => intent.id),
};

describe("resume compatibility", () => {
  it("refuses to overwrite a previous live report", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "live-output-"));
    try {
      const file = path.join(dir, "report.json");
      await createLiveReport(file, "original");
      await expect(createLiveReport(file, "new")).rejects.toThrow("--resume");
      expect(await readFile(file, "utf8")).toBe("original");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("accepts a matching checkpoint report", () => {
    const checked = validateResumeReport(validReport(), expected);
    expect(checked.ok).toBe(true);
  });

  it("rejects a different model, target, mode or case selection", () => {
    expect(validateResumeReport(validReport({ model: "other/model" }), expected).ok).toBe(false);
    expect(validateResumeReport(validReport({ targetOrigin: "https://other.example" }), expected).ok).toBe(false);
    expect(validateResumeReport(validReport({ mode: "simulated", simulated: true }), expected).ok).toBe(false);
    expect(validateResumeReport(validReport({ selection: { ...validReport().selection, caseIds: [1] } }), expected).ok).toBe(false);
  });

  it("rejects changed evaluation inputs even when ids match", () => {
    const changed = [{ ...intents[0], text: "Changed wording" }, intents[1]];
    const report = validReport({ selection: { ...validReport().selection, intentsDigest: intentsDigest(changed) } });
    const checked = validateResumeReport(report, expected);
    expect(checked).toMatchObject({ ok: false });
    if (!checked.ok) expect(checked.error).toContain("evaluation inputs changed");
  });

  it("rejects missing digests, malformed and duplicate case records", () => {
    const missing = validReport();
    // Simulate an old report without the digest field.
    const legacy = JSON.parse(JSON.stringify(missing)) as { selection: Record<string, unknown> };
    delete legacy.selection.intentsDigest;
    expect(validateResumeReport(legacy, expected).ok).toBe(false);

    const baseCase = {
      caseId: 1,
      mode: "live",
      simulated: false,
      status: "error",
      error: "interrupted",
      skipReason: null,
      intent: intents[0],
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
    const foreign = validReport({ cases: [{ ...baseCase, caseId: 99 }] as EvalReport["cases"] });
    expect(validateResumeReport(foreign, expected).ok).toBe(false);
    const withDuplicates = validReport({ cases: [baseCase, baseCase] as EvalReport["cases"] });
    expect(validateResumeReport(withDuplicates, expected).ok).toBe(false);
    const withInvalid = validReport({ cases: [{ ...baseCase, status: "weird" }] as unknown as EvalReport["cases"] });
    expect(validateResumeReport(withInvalid, expected).ok).toBe(false);
    expect(validateResumeReport(null, expected).ok).toBe(false);
    expect(validateResumeReport({}, expected).ok).toBe(false);
  });
});

describe("atomic writes", () => {
  const dirs: string[] = [];
  afterEach(async () => {
    for (const dir of dirs) await rm(dir, { recursive: true, force: true });
    dirs.length = 0;
  });

  it("replaces the report file without leaving temp files", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "twiggy-checkpoint-"));
    dirs.push(dir);
    const file = path.join(dir, "report.json");
    await writeFileAtomic(file, "first");
    await writeFileAtomic(file, "second");
    expect(await readFile(file, "utf8")).toBe("second");
    expect(await readdir(dir)).toEqual(["report.json"]);
  });
});
