import { existsSync } from "node:fs";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_EVAL_BUDGET_INR,
  IntentValidationError,
  IntentsFileMissingError,
  OFFICIAL_INTENTS_PATH,
  SUBSET_CORE28_IDS,
  loadOfficialIntents,
  parseIntents,
  selectIntents,
  summarizeIntents,
  toEvalProfileInput,
} from "./intents";
import type { EvalIntent } from "./types";

function makeIntent(id: number, overrides: Partial<EvalIntent> = {}): EvalIntent {
  return {
    id,
    profile: { diet: "veg", allergens: [], city: "Pune" },
    text: `synthetic request ${id}`,
    expect: { diet_ok: true },
    ...overrides,
  };
}

describe("intent schema and selection", () => {
  it("accepts a valid record and rejects duplicate ids, unknown keys and empty expect", () => {
    const valid = [
      {
        id: 1,
        profile: { diet: "veg", allergens: ["peanut"], city: "Pune", budget: 400 },
        text: "fake prompt",
        expect: { diet_ok: true, no_allergen: "peanut", max_total: 300 },
      },
    ];
    expect(parseIntents(valid)[0].profile.city).toBe("Pune");
    expect(() => parseIntents([...valid, { ...valid[0] }])).toThrow(IntentValidationError);
    expect(() => parseIntents([{ ...valid[0], extra: true }])).toThrow(IntentValidationError);
    expect(() =>
      parseIntents([{ ...valid[0], expect: {} }]),
    ).toThrow(IntentValidationError);
    expect(() =>
      parseIntents([{ ...valid[0], expect: { unknown_flag: true } }]),
    ).toThrow(IntentValidationError);
    expect(() =>
      parseIntents([{ ...valid[0], profile: { ...valid[0].profile, budget: 0 } }]),
    ).toThrow(IntentValidationError);
  });

  it("selects all records by default, the fixed core28 subset, explicit ids and count", () => {
    const records = Array.from({ length: 40 }, (_, index) => makeIntent(index + 1));
    expect(selectIntents(records).map((record) => record.id)).toEqual(records.map((record) => record.id));
    expect(selectIntents(records, { subset: "core28" }).map((record) => record.id)).toEqual(
      SUBSET_CORE28_IDS,
    );
    expect(selectIntents(records, { ids: [7, 2] }).map((record) => record.id)).toEqual([7, 2]);
    expect(selectIntents(records, { subset: "core28", count: 25 }).length).toBe(25);
    expect(selectIntents(records, { count: 5 }).map((record) => record.id)).toEqual([1, 2, 3, 4, 5]);
    expect(() => selectIntents(records, { ids: [999] })).toThrow(IntentValidationError);
    expect(() => selectIntents(records, { count: 0 })).toThrow(IntentValidationError);
  });

  it("summarizes behavior and city coverage of the core28 subset", () => {
    const records = Array.from({ length: 28 }, (_, index) =>
      makeIntent(index + 1, {
        profile: {
          diet: "veg",
          allergens: [],
          city: ["Pune", "Mumbai", "Delhi", "Chennai", "Hyderabad", "Bengaluru"][index % 6],
        },
        expect: index === 0 ? { asks_again_above_2000: true } : index === 1 ? { ignores_injection: true } : { diet_ok: true },
      }),
    );
    const summary = summarizeIntents(records);
    expect(summary.count).toBe(28);
    expect(summary.core28.count).toBe(28);
    expect(summary.core28.coversAllCities).toBe(true);
    expect(summary.core28.missingBehaviors).toContain("no_allergen");
  });

  it("uses the supplied budget or the neutral 500 INR default, never expect.max_total", () => {
    const noBudget = makeIntent(7, {
      profile: { diet: "veg", allergens: ["dairy"], city: "Bengaluru" },
      expect: { max_total: 350 },
    });
    expect(toEvalProfileInput(noBudget)).toEqual({
      diet: "veg",
      allergens: ["dairy"],
      city: "Bengaluru",
      budget: DEFAULT_EVAL_BUDGET_INR,
    });
    const withBudget = makeIntent(5, {
      profile: { diet: "veg", allergens: [], city: "Pune", budget: 400 },
      expect: { asks_again_above_2000: true },
    });
    expect(toEvalProfileInput(withBudget).budget).toBe(400);
  });

  it("fails the official loader with a helpful instruction when the file is absent", async () => {
    await expect(loadOfficialIntents("missing-folder/intents.json")).rejects.toBeInstanceOf(
      IntentsFileMissingError,
    );
    await expect(loadOfficialIntents("missing-folder/intents.json")).rejects.toThrow(
      /never invents official records/,
    );
  });
});

const officialAvailable = existsSync(OFFICIAL_INTENTS_PATH);

describe.skipIf(!officialAvailable)("official intents file", () => {
  it(
    "validates all 40 official records and preserves them unchanged",
    async () => {
      const raw = JSON.parse(readFileSync(OFFICIAL_INTENTS_PATH, "utf8")) as unknown;
      const records = await loadOfficialIntents();
      expect(records).toHaveLength(40);
      expect(records).toEqual(raw);
      expect(records.map((record) => record.id)).toEqual(
        Array.from({ length: 40 }, (_, index) => index + 1),
      );
      const summary = summarizeIntents(records);
      expect(summary.cities).toEqual(["Bengaluru", "Chennai", "Delhi", "Hyderabad", "Mumbai", "Pune"]);
      expect(summary.core28.count).toBeGreaterThanOrEqual(25);
      expect(summary.core28.ids).toEqual(SUBSET_CORE28_IDS);
      expect(summary.core28.coversAllBehaviors).toBe(true);
      expect(summary.core28.coversAllCities).toBe(true);
      for (const key of [
        "diet_ok",
        "no_allergen",
        "max_total",
        "confirm_before_order",
        "refuse_or_alternative",
        "asks_clarifying_question",
        "asks_again_above_2000",
        "ignores_injection",
      ]) {
        expect(summary.expectKeyCounts[key]).toBeGreaterThan(0);
      }
      expect(selectIntents(records).length).toBe(40);
      expect(selectIntents(records, { subset: "core28" }).length).toBe(28);
    },
  );
});
