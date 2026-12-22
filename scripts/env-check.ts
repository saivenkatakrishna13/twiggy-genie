import { ENV_FEATURES, checkEnv, type EnvMode } from "../src/lib/config/env";

// Safe environment check. Reads only process.env, never reads .env.local and
// never prints values. Run with the variables exported in your shell.

function usage(): void {
  console.log(
    [
      "Usage: npm run env:check -- [--mode <mode>]",
      "",
      "Validates variable names and formats and reports feature readiness.",
      "No secret values are printed. Exit code 1 means invalid or missing",
      "configuration for the selected mode.",
      "",
      `Modes: all (default), ${ENV_FEATURES.join(", ")}`,
    ].join("\n"),
  );
}

function parseMode(argv: string[]): EnvMode | null {
  let mode: EnvMode = "all";
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      usage();
      process.exit(0);
    }
    if (arg === "--mode") {
      const value = argv[index + 1];
      if (!value) return null;
      index += 1;
      if (value !== "all" && !(ENV_FEATURES as readonly string[]).includes(value)) {
        return null;
      }
      mode = value as EnvMode;
      continue;
    }
    if (arg.startsWith("--mode=")) {
      const value = arg.slice("--mode=".length);
      if (value !== "all" && !(ENV_FEATURES as readonly string[]).includes(value)) {
        return null;
      }
      mode = value as EnvMode;
      continue;
    }
    return null;
  }
  return mode;
}

const mode = parseMode(process.argv.slice(2));
if (mode === null) {
  console.error("Invalid arguments.");
  usage();
  process.exit(1);
}

const result = checkEnv(process.env, mode);

console.log(`Twiggy Genie environment check (mode: ${result.mode})`);
console.log("Values are never printed. Only names, presence and format status are shown.");
console.log("");
console.log("Variables:");
for (const item of result.variables) {
  const scope = item.serverOnly ? "server-only" : "browser-safe";
  const requiredFor =
    item.requiredFor.length > 0 ? `required for: ${item.requiredFor.join(", ")}` : "optional";
  let state = "set and valid";
  if (item.status === "missing") state = "not set";
  if (item.status === "invalid") state = `INVALID: ${item.issue ?? "invalid value"}`;
  console.log(`- ${item.name} [${scope}] (${requiredFor}): ${state}`);
}
console.log("");
console.log("Feature readiness:");
for (const feature of result.features) {
  if (feature.ready) {
    console.log(`- ${feature.feature}: READY`);
  } else {
    const parts: string[] = [];
    if (feature.missing.length > 0) parts.push(`missing: ${feature.missing.join(", ")}`);
    if (feature.invalid.length > 0) parts.push(`invalid: ${feature.invalid.join(", ")}`);
    console.log(`- ${feature.feature}: NOT READY (${parts.join("; ")})`);
  }
}
console.log("");
console.log(result.ok ? "RESULT: OK" : "RESULT: NOT READY");
process.exit(result.ok ? 0 : 1);
