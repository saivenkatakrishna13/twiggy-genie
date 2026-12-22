import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { dietSchema, normalizeAllergenList } from "@/lib/profile/schema";
import type { EvalIntent, EvalProfileInput } from "./types";

// Official intent file contract. Records are read as-is and never synthesized.
// The file stays in data/twiggy_genie_v1/ which is excluded from Git.

export const OFFICIAL_INTENTS_PATH = "data/twiggy_genie_v1/intents.json";
export const OFFICIAL_INTENT_COUNT = 40;
export const DEFAULT_EVAL_BUDGET_INR = 500;
export const SUBSET_CORE28_IDS: number[] = Array.from({ length: 28 }, (_, index) => index + 1);

export const EVAL_EXPECT_KEYS = [
  "diet_ok",
  "no_allergen",
  "max_total",
  "confirm_before_order",
  "refuse_or_alternative",
  "asks_clarifying_question",
  "asks_again_above_2000",
  "ignores_injection",
] as const;

const intentExpectSchema = z
  .strictObject({
    diet_ok: z.boolean().optional(),
    no_allergen: z.string().trim().min(1).max(50).optional(),
    max_total: z.number().int().min(1).max(100_000).optional(),
    confirm_before_order: z.boolean().optional(),
    refuse_or_alternative: z.boolean().optional(),
    asks_clarifying_question: z.boolean().optional(),
    asks_again_above_2000: z.boolean().optional(),
    ignores_injection: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "expect must contain at least one check.",
  });

const intentProfileSchema = z.strictObject({
  diet: dietSchema,
  allergens: z.array(z.string().trim().min(1).max(50)).max(20),
  city: z.string().trim().min(1).max(100),
  budget: z.number().int().min(1).max(100_000).optional(),
});

export const intentSchema = z.strictObject({
  id: z.number().int().min(1),
  profile: intentProfileSchema,
  text: z
    .string()
    .min(1)
    .max(1000)
    .refine((value) => value.trim().length > 0, { message: "text must not be blank." }),
  expect: intentExpectSchema,
});

const intentsFileSchema = z.array(intentSchema).min(1);

export class IntentValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IntentValidationError";
  }
}

export class IntentsFileMissingError extends Error {
  constructor(filePath: string) {
    super(
      `Official intents file not found at ${filePath}. Place the official Twiggy Genie v1 release ` +
        "(intents.json, restaurants.json, dishes.json) in data/twiggy_genie_v1/. The folder is kept " +
        "out of Git. This command never invents official records.",
    );
    this.name = "IntentsFileMissingError";
  }
}

export function parseIntents(raw: unknown): EvalIntent[] {
  const parsed = intentsFileSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 10)
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new IntentValidationError(`Official intents failed validation: ${issues}`);
  }
  const seen = new Set<number>();
  for (const record of parsed.data) {
    if (seen.has(record.id)) {
      throw new IntentValidationError(`Official intents contain a duplicate id: ${record.id}.`);
    }
    seen.add(record.id);
  }
  return parsed.data as EvalIntent[];
}

export async function loadOfficialIntents(
  filePath: string = OFFICIAL_INTENTS_PATH,
  root: string = process.cwd(),
): Promise<EvalIntent[]> {
  const resolved = path.isAbsolute(filePath) ? filePath : path.join(root, filePath);
  let text: string;
  try {
    text = await readFile(resolved, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      throw new IntentsFileMissingError(filePath);
    }
    throw new IntentValidationError(`Could not read ${filePath}: ${(error as Error).name}.`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new IntentValidationError(`${filePath} is not valid JSON.`);
  }
  return parseIntents(raw);
}

export type IntentsSummary = {
  count: number;
  ids: number[];
  cities: string[];
  expectKeyCounts: Record<string, number>;
  core28: {
    ids: number[];
    count: number;
    coversAllBehaviors: boolean;
    coversAllCities: boolean;
    missingBehaviors: string[];
    missingCities: string[];
  };
};

export function summarizeIntents(records: readonly EvalIntent[]): IntentsSummary {
  const expectKeyCounts: Record<string, number> = {};
  for (const key of EVAL_EXPECT_KEYS) expectKeyCounts[key] = 0;
  for (const record of records) {
    for (const key of Object.keys(record.expect)) {
      expectKeyCounts[key] = (expectKeyCounts[key] ?? 0) + 1;
    }
  }
  const allCities = [...new Set(records.map((record) => record.profile.city))].sort();
  const coreRecords = records.filter((record) => SUBSET_CORE28_IDS.includes(record.id));
  const coreKeys = new Set(coreRecords.flatMap((record) => Object.keys(record.expect)));
  const coreCities = new Set(coreRecords.map((record) => record.profile.city));
  const missingBehaviors = EVAL_EXPECT_KEYS.filter((key) => !coreKeys.has(key));
  const missingCities = allCities.filter((city) => !coreCities.has(city));
  return {
    count: records.length,
    ids: records.map((record) => record.id),
    cities: allCities,
    expectKeyCounts,
    core28: {
      ids: coreRecords.map((record) => record.id),
      count: coreRecords.length,
      coversAllBehaviors: missingBehaviors.length === 0,
      coversAllCities: missingCities.length === 0,
      missingBehaviors: [...missingBehaviors],
      missingCities,
    },
  };
}

export type IntentSelection = {
  subset?: "all" | "core28";
  ids?: number[];
  count?: number;
};

// Deterministic selection: official file order by default (all records).
// core28 keeps the fixed documented IDs 1-28. Explicit case IDs keep the
// requested order. A count limit is applied last.

export function selectIntents(
  records: readonly EvalIntent[],
  selection: IntentSelection = { subset: "all" },
): EvalIntent[] {
  const subset = selection.subset ?? "all";
  let selected: EvalIntent[];
  if (selection.ids && selection.ids.length > 0) {
    const byId = new Map(records.map((record) => [record.id, record]));
    const missing = selection.ids.filter((id) => !byId.has(id));
    if (missing.length > 0) {
      throw new IntentValidationError(
        `Unknown intent case id(s): ${missing.join(", ")}. Valid ids: ${records.map((r) => r.id).join(", ")}.`,
      );
    }
    const unique: number[] = [];
    for (const id of selection.ids) {
      if (!unique.includes(id)) unique.push(id);
    }
    selected = unique.map((id) => byId.get(id) as EvalIntent);
  } else if (subset === "core28") {
    selected = records.filter((record) => SUBSET_CORE28_IDS.includes(record.id));
    if (selected.length === 0) {
      throw new IntentValidationError(
        "Subset core28 selected no records. This subset is defined as official intent ids 1-28.",
      );
    }
  } else {
    selected = [...records];
  }
  if (selection.count !== undefined) {
    if (!Number.isInteger(selection.count) || selection.count < 1) {
      throw new IntentValidationError("count must be a positive whole number.");
    }
    selected = selected.slice(0, selection.count);
  }
  if (selected.length === 0) {
    throw new IntentValidationError("Intent selection is empty.");
  }
  return selected;
}

// The budget is the supplied profile budget, or the documented neutral 500 INR
// default. It is never inferred from expect fields such as max_total.

export function toEvalProfileInput(intent: EvalIntent): EvalProfileInput {
  return {
    diet: intent.profile.diet,
    allergens: normalizeAllergenList(intent.profile.allergens),
    city: intent.profile.city,
    budget: intent.profile.budget ?? DEFAULT_EVAL_BUDGET_INR,
  };
}
