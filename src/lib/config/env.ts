// Environment configuration validation. Pure and side-effect free: values are
// inspected in memory and never included in the report. Only variable names,
// presence and a short issue reason are returned.

export const ENV_FEATURES = [
  "local",
  "auth",
  "import",
  "chat",
  "voice",
  "mcp",
  "eval",
  "production",
] as const;

export type EnvFeature = (typeof ENV_FEATURES)[number];

export type EnvMode = EnvFeature | "all";

export type EnvVariableCheck = {
  name: string;
  serverOnly: boolean;
  present: boolean;
  status: "ok" | "missing" | "invalid";
  issue?: string;
  requiredFor: EnvFeature[];
};

export type EnvFeatureStatus = {
  feature: EnvFeature;
  requiredVariables: string[];
  missing: string[];
  invalid: string[];
  ready: boolean;
};

export type EnvCheckResult = {
  mode: EnvMode;
  ok: boolean;
  modeReady: boolean;
  variables: EnvVariableCheck[];
  features: EnvFeatureStatus[];
  leakedSecretNames: string[];
};

type Env = Record<string, string | undefined>;

type Rule = {
  name: string;
  serverOnly: boolean;
  requiredFor: EnvFeature[];
  validate: (value: string, context: { production: boolean }) => string | null;
};

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function valueOf(env: Env, name: string): string | undefined {
  const value = env[name];
  if (value === undefined || value === "") return undefined;
  return value;
}

function trimmed(env: Env, name: string): string | undefined {
  const value = valueOf(env, name);
  if (value === undefined) return undefined;
  const next = value.trim();
  return next.length === 0 ? undefined : next;
}

function httpUrl(value: string, production: boolean, label: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return `${label} is not a valid URL`;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return `${label} must use https (or http for local loopback)`;
  }
  if (production && url.protocol !== "https:") {
    return `${label} must use https in production`;
  }
  if (url.username || url.password) {
    return `${label} must not contain credentials`;
  }
  return null;
}

function validateSupabaseUrl(value: string, { production }: { production: boolean }): string | null {
  const issue = httpUrl(value, production, "Supabase URL");
  if (issue) return issue;
  const url = new URL(value);
  if (url.search || url.hash) {
    return "Supabase URL must not include a query string or fragment";
  }
  return null;
}

function validatePublishableKey(value: string): string | null {
  if (value !== value.trim()) return "key has leading or trailing whitespace";
  if (!value.startsWith("sb_publishable_")) return "must start with sb_publishable_";
  if (value.length < 16) return "key is too short";
  return null;
}

function validateSecretKey(value: string): string | null {
  if (value !== value.trim()) return "key has leading or trailing whitespace";
  if (value.length < 16) return "secret key is too short";
  if (value.startsWith("sb_publishable_")) return "must be a server-only secret key, not the publishable key";
  return null;
}

function validateProviderKey(value: string): string | null {
  if (value !== value.trim()) return "key has leading or trailing whitespace";
  if (value.length < 8) return "key is too short";
  if (/^(your|example|placeholder|changeme)/i.test(value)) return "key looks like a placeholder";
  return null;
}

function validateServiceTier(value: string): string | null {
  return value === "auto" ? null : 'must be "auto" or empty';
}

function validateDbUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "not a valid PostgreSQL connection URL";
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    return "must start with postgres:// or postgresql://";
  }
  if (!url.hostname) return "connection URL has no host";
  return null;
}

function validateTrustedOrigins(value: string): string | null {
  for (const raw of value.split(",")) {
    const entry = raw.trim();
    if (entry.length === 0) return "contains an empty origin entry";
    let url: URL;
    try {
      url = new URL(entry);
    } catch {
      return "contains an invalid origin";
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return "origins must use http or https";
    }
    if (url.username || url.password || url.search || url.hash || url.pathname !== "/") {
      return "origins must be scheme://host[:port] without a path, query or fragment";
    }
    if (entry.replace(/\/$/, "") !== url.origin) {
      return "origins must be scheme://host[:port] without a path, query or fragment";
    }
  }
  return null;
}

function validateMcpUrl(value: string, { production }: { production: boolean }): string | null {
  const issue = httpUrl(value, production, "MCP URL");
  if (issue) return issue;
  const url = new URL(value);
  if (url.search || url.hash) return "MCP URL must not include a query string or fragment";
  if (url.pathname !== "/mcp") return "MCP URL path must be /mcp";
  if (url.protocol === "http:" && !LOOPBACK_HOSTS.has(url.hostname)) {
    return "MCP URL must use https unless it points to loopback";
  }
  return null;
}

const RULES: Rule[] = [
  {
    name: "NEXT_PUBLIC_SUPABASE_URL",
    serverOnly: false,
    requiredFor: ["local", "auth", "chat", "voice", "mcp", "eval", "production"],
    validate: validateSupabaseUrl,
  },
  {
    name: "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    serverOnly: false,
    requiredFor: ["local", "auth", "chat", "voice", "mcp", "eval", "production"],
    validate: (value) => validatePublishableKey(value),
  },
  {
    name: "SUPABASE_SECRET_KEY",
    serverOnly: true,
    requiredFor: ["eval", "production"],
    validate: validateSecretKey,
  },
  {
    name: "SUPABASE_DB_URL",
    serverOnly: true,
    requiredFor: ["import"],
    validate: validateDbUrl,
  },
  {
    name: "GROQ_API_KEY",
    serverOnly: true,
    requiredFor: ["chat", "voice", "production"],
    validate: validateProviderKey,
  },
  {
    name: "GEMINI_API_KEY",
    serverOnly: true,
    requiredFor: [],
    validate: validateProviderKey,
  },
  {
    name: "GROQ_SERVICE_TIER",
    serverOnly: true,
    requiredFor: [],
    validate: validateServiceTier,
  },
  {
    name: "TWIGGY_MCP_URL",
    serverOnly: true,
    requiredFor: ["production"],
    validate: validateMcpUrl,
  },
  {
    name: "MCP_TRUSTED_ORIGINS",
    serverOnly: true,
    requiredFor: [],
    validate: validateTrustedOrigins,
  },
];

const SECRET_NAME_PATTERN =
  /SECRET|SERVICE_ROLE|GROQ|DB_URL|DATABASE_URL|API_KEY|ACCESS_TOKEN|PRIVATE_KEY|PASSWORD/i;

export function findLeakedPublicSecretNames(env: Env): string[] {
  const allowed = new Set([
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  ]);
  return Object.keys(env)
    .filter((name) => name.startsWith("NEXT_PUBLIC_") && !allowed.has(name))
    .filter((name) => SECRET_NAME_PATTERN.test(name))
    .sort();
}

export function checkEnv(env: Env, mode: EnvMode = "all"): EnvCheckResult {
  const production = mode === "production";
  const variables: EnvVariableCheck[] = RULES.map((rule) => {
    const raw = valueOf(env, rule.name);
    const check: EnvVariableCheck = {
      name: rule.name,
      serverOnly: rule.serverOnly,
      present: raw !== undefined,
      status: "ok",
      requiredFor: [...rule.requiredFor],
    };
    if (raw === undefined) {
      check.status = "missing";
      return check;
    }
    const issue = rule.validate(raw, { production });
    if (issue) {
      check.status = "invalid";
      check.issue = issue;
    }
    return check;
  });

  const leakedSecretNames = findLeakedPublicSecretNames(env);
  for (const name of leakedSecretNames) {
    variables.push({
      name,
      serverOnly: true,
      present: true,
      status: "invalid",
      issue: "server-only value must not use the NEXT_PUBLIC_ prefix",
      requiredFor: [],
    });
  }

  const byName = new Map(variables.map((item) => [item.name, item]));
  const features: EnvFeatureStatus[] = ENV_FEATURES.map((feature) => {
    const requiredVariables = RULES.filter((rule) => rule.requiredFor.includes(feature)).map(
      (rule) => rule.name,
    );
    const missing = requiredVariables.filter((name) => !trimmed(env, name));
    const invalid = requiredVariables.filter(
      (name) => byName.get(name)?.status === "invalid",
    );
    return {
      feature,
      requiredVariables,
      missing,
      invalid,
      ready: missing.length === 0 && invalid.length === 0,
    };
  });

  const invalidNames = variables.filter((item) => item.status === "invalid").map((item) => item.name);
  let ok: boolean;
  let modeReady: boolean;
  if (mode === "all") {
    // Default mode reports every feature and fails only when a configured
    // value is malformed, a secret leaked into NEXT_PUBLIC_, or the base
    // Supabase browser configuration is missing.
    const local = features.find((item) => item.feature === "local");
    ok = invalidNames.length === 0 && (local?.ready ?? false);
    modeReady = ok;
  } else {
    const selected = features.find((item) => item.feature === mode);
    modeReady = selected?.ready ?? false;
    ok = invalidNames.length === 0 && modeReady;
  }

  return { mode, ok, modeReady, variables, features, leakedSecretNames };
}
