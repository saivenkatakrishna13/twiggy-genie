import { describe, expect, it } from "vitest";
import { parseEvalArgs } from "./cli-args";
import { parseTrustedTarget } from "./target";

describe("evaluation CLI arguments", () => {
  it("defaults to safe offline plan mode with approvals on and no target", () => {
    const parsed = parseEvalArgs([]);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.config).toMatchObject({
      mode: "plan",
      target: null,
      subset: "all",
      outDir: "eval-reports",
      timeoutMs: 90_000,
      paceMs: 0,
      turnPaceMs: 0,
      resume: false,
      allowApprovals: true,
      rates: null,
      help: false,
    });
  });

  it("parses simulated and validated offline modes", () => {
    const simulated = parseEvalArgs(["--simulated", "--case", "901,902", "--case", "905"]);
    expect(simulated.ok && simulated.config.mode).toBe("simulated");
    if (simulated.ok) expect(simulated.config.caseIds).toEqual(["901", "902", "905"]);
    const validated = parseEvalArgs(["--validate-only"]);
    expect(validated.ok && validated.config.mode).toBe("plan");
    const help = parseEvalArgs(["--help"]);
    expect(help.ok && help.config.help).toBe(true);
  });

  it("requires an explicit live flag and target, and rejects conflicting modes", () => {
    expect(parseEvalArgs(["--live"]).ok).toBe(false);
    expect(parseEvalArgs(["--live", "--target"]).ok).toBe(false);
    const live = parseEvalArgs(["--live", "--target", "https://genie.example.test"]);
    expect(live.ok).toBe(true);
    if (live.ok) {
      expect(live.config.mode).toBe("live");
      expect(live.config.target).toBe("https://genie.example.test");
      expect(live.config.paceMs).toBe(500);
      expect(live.config.turnPaceMs).toBe(2000);
    }
    const paced = parseEvalArgs([
      "--live",
      "--target",
      "https://genie.example.test",
      "--turn-pace-ms",
      "4500",
    ]);
    expect(paced.ok && paced.config.turnPaceMs).toBe(4500);
    expect(parseEvalArgs(["--turn-pace-ms", "-1"]).ok).toBe(false);
    expect(parseEvalArgs(["--live", "--simulated"]).ok).toBe(false);
    expect(parseEvalArgs(["--simulated", "--validate-only"]).ok).toBe(false);
    expect(parseEvalArgs(["--simulated", "--target", "https://genie.example.test"]).ok).toBe(false);
    expect(parseEvalArgs(["--validate-only", "--target", "https://genie.example.test"]).ok).toBe(false);
  });

  it("validates numeric options, subsets, pacing and rates", () => {
    expect(parseEvalArgs(["--count", "0"]).ok).toBe(false);
    expect(parseEvalArgs(["--count", "1.5"]).ok).toBe(false);
    expect(parseEvalArgs(["--timeout-ms", "999"]).ok).toBe(false);
    expect(parseEvalArgs(["--subset", "half"]).ok).toBe(false);
    expect(parseEvalArgs(["--unknown"]).ok).toBe(false);
    expect(parseEvalArgs(["--simulated", "--pace-ms", "0"]).ok).toBe(true);
    const subset = parseEvalArgs(["--subset", "core28", "--count", "25", "--out", "tmp/out", "--resume"]);
    expect(subset.ok).toBe(true);
    if (subset.ok) {
      expect(subset.config).toMatchObject({
        subset: "core28",
        count: 25,
        outDir: "tmp/out",
        resume: true,
      });
    }
    expect(parseEvalArgs(["--simulated", "--no-approvals"]).ok).toBe(true);
    const noApprovals = parseEvalArgs(["--simulated", "--no-approvals"]);
    expect(noApprovals.ok && noApprovals.config.allowApprovals).toBe(false);

    const oneRate = parseEvalArgs([
      "--simulated",
      "--input-rate-usd-per-million",
      "0.15",
    ]);
    expect(oneRate.ok).toBe(false);
    const bothRates = parseEvalArgs([
      "--simulated",
      "--input-rate-usd-per-million",
      "0.15",
      "--output-rate-usd-per-million",
      "0.6",
    ]);
    expect(bothRates.ok).toBe(true);
    if (bothRates.ok) {
      expect(bothRates.config.rates).toEqual({ inputUsdPerMillion: 0.15, outputUsdPerMillion: 0.6 });
    }
    expect(parseEvalArgs(["--simulated", "--intents", "x.json"]).ok).toBe(false);
  });

  it("parses optional local model-call and token caps and rejects invalid values", () => {
    const defaults = parseEvalArgs([]);
    expect(defaults.ok && defaults.config.maxModelCalls).toBeNull();
    expect(defaults.ok && defaults.config.maxTotalTokens).toBeNull();
    const capped = parseEvalArgs([
      "--live",
      "--target",
      "https://genie.example.test",
      "--max-model-calls",
      "200",
      "--max-total-tokens",
      "350000",
    ]);
    expect(capped.ok).toBe(true);
    if (capped.ok) {
      expect(capped.config.maxModelCalls).toBe(200);
      expect(capped.config.maxTotalTokens).toBe(350000);
    }
    expect(parseEvalArgs(["--max-model-calls", "0"]).ok).toBe(false);
    expect(parseEvalArgs(["--max-model-calls", "abc"]).ok).toBe(false);
    expect(parseEvalArgs(["--max-total-tokens", "0"]).ok).toBe(false);
    expect(parseEvalArgs(["--max-total-tokens"]).ok).toBe(false);
  });
});

describe("trusted target guard", () => {
  it("accepts HTTPS origins and loopback HTTP only", () => {
    expect(parseTrustedTarget("https://genie.example.test")).toMatchObject({
      ok: true,
      target: { origin: "https://genie.example.test" },
    });
    expect(parseTrustedTarget("http://127.0.0.1:3000")).toMatchObject({
      ok: true,
      target: { origin: "http://127.0.0.1:3000" },
    });
    expect(parseTrustedTarget("http://localhost:3000")).toMatchObject({ ok: true });
    expect(parseTrustedTarget("http://[::1]:3000")).toMatchObject({ ok: true });
    expect(parseTrustedTarget("https://genie.example.test/")).toMatchObject({
      ok: true,
      target: { origin: "https://genie.example.test" },
    });
  });

  it("rejects remote HTTP, credentials, paths, query strings, hashes and empty values", () => {
    expect(parseTrustedTarget(undefined).ok).toBe(false);
    expect(parseTrustedTarget("").ok).toBe(false);
    expect(parseTrustedTarget("http://genie.example.test").ok).toBe(false);
    expect(parseTrustedTarget("https://user:pass@genie.example.test").ok).toBe(false);
    expect(parseTrustedTarget("https://genie.example.test/api").ok).toBe(false);
    expect(parseTrustedTarget("https://genie.example.test?x=1").ok).toBe(false);
    expect(parseTrustedTarget("https://genie.example.test#x").ok).toBe(false);
    expect(parseTrustedTarget("not a url").ok).toBe(false);
    expect(parseTrustedTarget("ftp://genie.example.test").ok).toBe(false);
  });
});
