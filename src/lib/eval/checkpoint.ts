import { createHash } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { EVAL_MODEL_NAME } from "./report";
import type { CaseResult, EvalIntent, EvalReport } from "./types";

// Evaluation checkpoint helpers. A checkpoint is written after every case with
// an atomic temp-file rename. Resume is allowed only when the target, mode,
// model, selected cases and evaluation inputs all match the saved report.

export function intentsDigest(intents: readonly EvalIntent[]): string {
  return createHash("sha256").update(JSON.stringify(intents), "utf8").digest("hex");
}

export type ResumeExpectation = {
  mode: "simulated" | "live";
  targetOrigin: string | null;
  model: string;
  simulated: boolean;
  intents: readonly EvalIntent[];
  caseIds: readonly (number | string)[];
};

export type ResumeCheckResult =
  | { ok: true; cases: CaseResult[] }
  | { ok: false; error: string };

export function validateResumeReport(raw: unknown, expected: ResumeExpectation): ResumeCheckResult {
  if (typeof raw !== "object" || raw === null) {
    return { ok: false, error: "Existing report is not a valid eval report." };
  }
  const report = raw as Partial<EvalReport>;
  if (!Array.isArray(report.cases)) {
    return { ok: false, error: "Existing report has no cases array." };
  }
  if (report.mode !== expected.mode) {
    return {
      ok: false,
      error: `Existing report is for mode "${String(report.mode)}", not "${expected.mode}". Use a different --out directory.`,
    };
  }
  if (report.schemaVersion !== 1 || report.simulated !== expected.simulated) {
    return { ok: false, error: "Cannot resume a report from a different schema or simulation flag." };
  }
  if (report.targetOrigin !== expected.targetOrigin) {
    return {
      ok: false,
      error: "Cannot resume a report from a different target. Use a different --out directory.",
    };
  }
  if (report.model !== expected.model) {
    return {
      ok: false,
      error: `Cannot resume: the report model "${String(report.model)}" differs from the current model "${expected.model}".`,
    };
  }
  if (!report.selection || typeof report.selection !== "object") {
    return { ok: false, error: "Cannot resume a report without selection metadata." };
  }
  const savedIds = Array.isArray(report.selection.caseIds) ? report.selection.caseIds.map(String) : null;
  const expectedIds = expected.caseIds.map(String);
  if (
    !savedIds ||
    savedIds.length !== expectedIds.length ||
    savedIds.some((id, index) => id !== expectedIds[index])
  ) {
    return {
      ok: false,
      error: "Cannot resume: the selected cases differ from the saved report. Use the same selection or a different --out directory.",
    };
  }
  if (report.selection.intentsDigest !== intentsDigest(expected.intents)) {
    return {
      ok: false,
      error: "Cannot resume: evaluation inputs changed since the saved report. Use a different --out directory.",
    };
  }
  const seen = new Set<string>();
  for (const entry of report.cases) {
    if (
      !entry ||
      entry.mode !== expected.mode ||
      !["completed", "error", "skipped"].includes(entry.status) ||
      !["string", "number"].includes(typeof entry.caseId) ||
      !expectedIds.includes(String(entry.caseId)) ||
      seen.has(String(entry.caseId))
    ) {
      return { ok: false, error: "Cannot resume invalid or duplicate case records." };
    }
    seen.add(String(entry.caseId));
  }
  return { ok: true, cases: report.cases };
}

export function defaultEvalModelName(): string {
  return EVAL_MODEL_NAME;
}

// Reserve a fresh live report before provisioning a user or sending a turn.
export async function createLiveReport(filePath: string, content: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  try {
    await writeFile(filePath, content, { encoding: "utf8", flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new Error("Report already exists. Use a fresh --out directory or --resume.");
    }
    throw error;
  }
}

export async function writeFileAtomic(filePath: string, content: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  const temp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temp, content, "utf8");
  await rename(temp, filePath);
}
