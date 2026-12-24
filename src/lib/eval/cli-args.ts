import type { CostRates } from "./types";

// Argument parser for scripts/eval.ts. Kept pure so it can be tested without
// starting a run. Live mode always needs the explicit --live flag and a
// trusted target; the default mode is offline validation only.

export type EvalMode = "plan" | "simulated" | "live";

export type EvalCliConfig = {
  mode: EvalMode;
  target: string | null;
  caseIds: string[];
  count: number | null;
  subset: "all" | "core28";
  outDir: string;
  timeoutMs: number;
  paceMs: number;
  turnPaceMs: number;
  resume: boolean;
  allowApprovals: boolean;
  maxModelCalls: number | null;
  maxTotalTokens: number | null;
  rates: CostRates | null;
  intentsPath: string | null;
  help: boolean;
};

export type EvalCliParseResult =
  | { ok: true; config: EvalCliConfig }
  | { ok: false; error: string };

export const EVAL_HELP = `Twiggy Genie evaluation runner

Usage:
  npm run eval                    Validate official intents and print the plan (no network)
  npm run eval:validate           Same offline validation with a detailed summary
  npm run eval:smoke              Run built-in simulated fixtures (clearly marked simulated)
  npm run eval:live -- --target <origin>   Run live evaluation (explicit opt-in)

Options:
  --validate-only             Offline plan mode (default)
  --simulated                 Run built-in simulated fixtures; no network
  --live                      Opt in to live evaluation; requires --target
  --target <url>              Trusted origin: HTTPS, or HTTP only for loopback
  --case <id[,id]>            Select case id(s); may be repeated
  --count <n>                 Limit selected cases (applied last)
  --subset <all|core28>       Official selection: all 40 (default) or deterministic ids 1-28
  --out <dir>                 Report directory (default eval-reports)
  --timeout-ms <n>            Per-request timeout (default 90000)
  --pace-ms <n>               Delay between cases (default 500 live, 0 otherwise)
  --turn-pace-ms <n>          Delay between follow-up turns such as approvals (default 2000 live, 0 otherwise)
  --resume                    Keep existing case results in the report; run only missing/skipped cases
  --no-approvals              Do not send logged follow-up approval turns for previews
  --max-model-calls <n>       Stop before the next model turn once this run reaches n model calls
  --max-total-tokens <n>      Stop before the next model turn once reported usage reaches n tokens
  --input-rate-usd-per-million <n>   Optional token rate for cost estimate (both rates required)
  --output-rate-usd-per-million <n>  Optional token rate for cost estimate (both rates required)
  --intents <path>            Override the official intents path (default data/twiggy_genie_v1/intents.json)
  --help                      Show this help

Live mode never sends case ids, expected outcomes or hidden criteria to the target.
A follow-up "yes" is sent only after a real preview and clear confirmation question.
`;

function defaultConfig(): EvalCliConfig {
  return {
    mode: "plan",
    target: null,
    caseIds: [],
    count: null,
    subset: "all",
    outDir: "eval-reports",
    timeoutMs: 90_000,
    paceMs: 0,
    turnPaceMs: 0,
    resume: false,
    allowApprovals: true,
    maxModelCalls: null,
    maxTotalTokens: null,
    rates: null,
    intentsPath: null,
    help: false,
  };
}

function parseWholeNumber(raw: string, label: string, min: number, max: number): { ok: true; value: number } | { ok: false; error: string } {
  if (!/^\d+$/.test(raw.trim())) return { ok: false, error: `${label} must be a whole number.` };
  const value = Number(raw.trim());
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    return { ok: false, error: `${label} must be between ${min} and ${max}.` };
  }
  return { ok: true, value };
}

function parseRate(raw: string, label: string): { ok: true; value: number } | { ok: false; error: string } {
  if (!/^\d+(\.\d+)?$/.test(raw.trim())) {
    return { ok: false, error: `${label} must be a non-negative number.` };
  }
  const value = Number(raw.trim());
  if (!Number.isFinite(value) || value < 0 || value > 10_000) {
    return { ok: false, error: `${label} must be between 0 and 10000.` };
  }
  return { ok: true, value };
}

export function parseEvalArgs(argv: readonly string[]): EvalCliParseResult {
  const config = defaultConfig();
  if (argv.includes("--help") || argv.includes("-h")) {
    return { ok: true, config: { ...config, help: true } };
  }
  let modeFlag: string | null = null;
  let paceSpecified = false;
  let turnPaceSpecified = false;
  let inputRate: number | null = null;
  let outputRate: number | null = null;

  const setMode = (mode: EvalMode, flag: string): string | null => {
    if (modeFlag !== null && config.mode !== mode) {
      return `Choose only one of --live, --simulated or --validate-only (conflict: ${modeFlag} and ${flag}).`;
    }
    config.mode = mode;
    modeFlag = flag;
    return null;
  };

  const takeValue = (index: number, flag: string): { ok: true; value: string; next: number } | { ok: false; error: string } => {
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      return { ok: false, error: `${flag} requires a value.` };
    }
    return { ok: true, value, next: index + 1 };
  };

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      config.help = true;
    } else if (arg === "--live") {
      const error = setMode("live", arg);
      if (error) return { ok: false, error };
    } else if (arg === "--simulated") {
      const error = setMode("simulated", arg);
      if (error) return { ok: false, error };
    } else if (arg === "--validate-only") {
      const error = setMode("plan", arg);
      if (error) return { ok: false, error };
    } else if (arg === "--resume") {
      config.resume = true;
    } else if (arg === "--no-approvals") {
      config.allowApprovals = false;
    } else if (arg === "--target" || arg === "--out" || arg === "--case" || arg === "--count" || arg === "--subset" || arg === "--timeout-ms" || arg === "--pace-ms" || arg === "--turn-pace-ms" || arg === "--max-model-calls" || arg === "--max-total-tokens" || arg === "--intents" || arg === "--input-rate-usd-per-million" || arg === "--output-rate-usd-per-million") {
      const taken = takeValue(index, arg);
      if (!taken.ok) return taken;
      index = taken.next;
      const value = taken.value;
      if (arg === "--target") {
        config.target = value.trim();
      } else if (arg === "--out") {
        if (value.trim().length === 0) return { ok: false, error: "--out requires a directory path." };
        config.outDir = value.trim();
      } else if (arg === "--case") {
        const parts = value.split(",").map((part) => part.trim()).filter((part) => part.length > 0);
        if (parts.length === 0) return { ok: false, error: "--case requires at least one case id." };
        config.caseIds.push(...parts);
      } else if (arg === "--count") {
        const parsed = parseWholeNumber(value, "--count", 1, 100_000);
        if (!parsed.ok) return parsed;
        config.count = parsed.value;
      } else if (arg === "--subset") {
        const trimmed = value.trim();
        if (trimmed !== "all" && trimmed !== "core28") {
          return { ok: false, error: "--subset must be all or core28." };
        }
        config.subset = trimmed;
      } else if (arg === "--timeout-ms") {
        const parsed = parseWholeNumber(value, "--timeout-ms", 1_000, 600_000);
        if (!parsed.ok) return parsed;
        config.timeoutMs = parsed.value;
      } else if (arg === "--pace-ms") {
        const parsed = parseWholeNumber(value, "--pace-ms", 0, 600_000);
        if (!parsed.ok) return parsed;
        config.paceMs = parsed.value;
        paceSpecified = true;
      } else if (arg === "--turn-pace-ms") {
        const parsed = parseWholeNumber(value, "--turn-pace-ms", 0, 600_000);
        if (!parsed.ok) return parsed;
        config.turnPaceMs = parsed.value;
        turnPaceSpecified = true;
      } else if (arg === "--max-model-calls") {
        const parsed = parseWholeNumber(value, "--max-model-calls", 1, 100_000);
        if (!parsed.ok) return parsed;
        config.maxModelCalls = parsed.value;
      } else if (arg === "--max-total-tokens") {
        const parsed = parseWholeNumber(value, "--max-total-tokens", 1, 100_000_000);
        if (!parsed.ok) return parsed;
        config.maxTotalTokens = parsed.value;
      } else if (arg === "--intents") {
        if (value.trim().length === 0) return { ok: false, error: "--intents requires a file path." };
        config.intentsPath = value.trim();
      } else if (arg === "--input-rate-usd-per-million") {
        const parsed = parseRate(value, arg);
        if (!parsed.ok) return parsed;
        inputRate = parsed.value;
      } else if (arg === "--output-rate-usd-per-million") {
        const parsed = parseRate(value, arg);
        if (!parsed.ok) return parsed;
        outputRate = parsed.value;
      }
    } else {
      return { ok: false, error: `Unknown argument: ${arg}. Use --help for options.` };
    }
  }

  if (config.mode === "live" && config.target === null) {
    return {
      ok: false,
      error: "Live mode requires --target with a trusted HTTPS origin (or loopback HTTP for local development). Use --simulated for the offline smoke run.",
    };
  }
  if (config.mode !== "live" && config.target !== null) {
    return { ok: false, error: "--target is only valid with --live." };
  }
  if (config.mode === "simulated" && config.intentsPath !== null) {
    return { ok: false, error: "--intents is only valid for official plan or live runs." };
  }
  if ((inputRate === null) !== (outputRate === null)) {
    return {
      ok: false,
      error: "Provide both --input-rate-usd-per-million and --output-rate-usd-per-million, or neither.",
    };
  }
  if (inputRate !== null && outputRate !== null) {
    config.rates = { inputUsdPerMillion: inputRate, outputUsdPerMillion: outputRate };
  }
  if (!paceSpecified) {
    config.paceMs = config.mode === "live" ? 500 : 0;
  }
  if (!turnPaceSpecified) {
    config.turnPaceMs = config.mode === "live" ? 2000 : 0;
  }
  return { ok: true, config };
}
