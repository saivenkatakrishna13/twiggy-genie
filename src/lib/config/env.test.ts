import { describe, expect, it } from "vitest";
import { checkEnv, findLeakedPublicSecretNames, type EnvMode } from "./env";

const VALID_ENV: Record<string, string> = {
  NEXT_PUBLIC_SUPABASE_URL: "https://project.supabase.co",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test_key_123456",
  SUPABASE_SECRET_KEY: "sb_secret_example_key_123456",
  SUPABASE_DB_URL: "postgresql://user:pass@db.example.test:5432/postgres",
  GROQ_API_KEY: "gsk_example_synthetic_key_1234",
  GEMINI_API_KEY: "synthetic-gemini-key",
  GROQ_SERVICE_TIER: "auto",
  TWIGGY_MCP_URL: "https://twiggy.example.test/mcp",
  MCP_TRUSTED_ORIGINS: "https://twiggy.example.test, https://app.example.test",
};

function env(overrides: Record<string, string | undefined> = {}) {
  return { ...VALID_ENV, ...overrides };
}

describe("environment validation", () => {
  it("accepts a valid synthetic environment in every feature mode", () => {
    const modes: EnvMode[] = [
      "all",
      "local",
      "auth",
      "import",
      "chat",
      "voice",
      "mcp",
      "eval",
      "production",
    ];
    for (const mode of modes) {
      const result = checkEnv(env(), mode);
      expect(result.ok, mode).toBe(true);
      expect(result.modeReady, mode).toBe(true);
      expect(result.leakedSecretNames, mode).toEqual([]);
      for (const variable of result.variables) {
        expect(variable.status, `${mode}:${variable.name}`).toBe("ok");
      }
    }
  });

  it("keeps the Gemini fallback key optional but rejects a placeholder", () => {
    const status = (value?: string) =>
      checkEnv({ ...VALID_ENV, GEMINI_API_KEY: value }, "chat");
    const find = (result: ReturnType<typeof checkEnv>) =>
      result.variables.find((item) => item.name === "GEMINI_API_KEY");
    expect(status().ok).toBe(true);
    expect(find(status())).toMatchObject({ serverOnly: true, status: "missing", requiredFor: [] });
    expect(find(status("synthetic-gemini-key"))?.status).toBe("ok");
    expect(find(status("your-gemini-key"))?.issue).toContain("placeholder");
  });

  it("reports missing variables by name for each feature without values", () => {
    const result = checkEnv(
      {
        NEXT_PUBLIC_SUPABASE_URL: VALID_ENV.NEXT_PUBLIC_SUPABASE_URL,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: VALID_ENV.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      },
      "all",
    );
    // Default mode passes when base Supabase config is valid and nothing is malformed.
    expect(result.ok).toBe(true);
    const feature = (name: string) => result.features.find((item) => item.feature === name);
    expect(feature("local")?.ready).toBe(true);
    expect(feature("import")?.missing).toEqual(["SUPABASE_DB_URL"]);
    expect(feature("chat")?.missing).toEqual(["GROQ_API_KEY"]);
    expect(feature("eval")?.missing).toEqual(["SUPABASE_SECRET_KEY"]);
    expect(feature("production")?.missing).toEqual([
      "SUPABASE_SECRET_KEY",
      "GROQ_API_KEY",
      "TWIGGY_MCP_URL",
    ]);
    expect(checkEnv({}, "local").ok).toBe(false);
    expect(checkEnv({}, "all").ok).toBe(false);
    expect(checkEnv({}, "chat").ok).toBe(false);

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(VALID_ENV.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
  });

  it("rejects malformed values with a short issue and keeps the value out of the report", () => {
    const badKey = "not-a-supabase-key-value";
    const badGroq = "your-groq-key-placeholder";
    const result = checkEnv(
      env({
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: badKey,
        GROQ_API_KEY: badGroq,
        TWIGGY_MCP_URL: "http://example.test/other",
        GROQ_SERVICE_TIER: "flex",
        MCP_TRUSTED_ORIGINS: "https://ok.example.test, not-a-url",
        SUPABASE_DB_URL: "mysql://user:pass@host/db",
      }),
    );
    expect(result.ok).toBe(false);
    const statusOf = (name: string) => result.variables.find((item) => item.name === name);
    expect(statusOf("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY")?.issue).toContain("sb_publishable_");
    expect(statusOf("GROQ_API_KEY")?.issue).toContain("placeholder");
    expect(statusOf("TWIGGY_MCP_URL")?.issue).toContain("/mcp");
    expect(statusOf("GROQ_SERVICE_TIER")?.issue).toContain("auto");
    expect(statusOf("MCP_TRUSTED_ORIGINS")?.issue).toContain("invalid origin");
    expect(statusOf("SUPABASE_DB_URL")?.issue).toContain("postgres://");
    const serialized = JSON.stringify(result);
    for (const value of [badKey, badGroq, "not-a-url", "mysql://user:pass@host/db"]) {
      expect(serialized).not.toContain(value);
    }
  });

  it("requires https in production mode but allows loopback http", () => {
    expect(
      checkEnv(env({ NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321" }), "local").ok,
    ).toBe(true);
    const production = checkEnv(
      env({
        NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321",
        TWIGGY_MCP_URL: "http://127.0.0.1:3000/mcp",
      }),
      "production",
    );
    expect(production.ok).toBe(false);
    expect(production.variables.find((v) => v.name === "NEXT_PUBLIC_SUPABASE_URL")?.issue).toContain(
      "https",
    );
    expect(production.variables.find((v) => v.name === "TWIGGY_MCP_URL")?.issue).toContain(
      "https",
    );
    expect(
      checkEnv(env({ TWIGGY_MCP_URL: "http://127.0.0.1:3000/mcp" }), "local").ok,
    ).toBe(true);
  });

  it("flags server-only secrets placed under NEXT_PUBLIC_ names", () => {
    const leaked = env({
      NEXT_PUBLIC_GROQ_API_KEY: "gsk_example_leaked_key_1234",
      NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY: "synthetic-service-role",
    });
    expect(findLeakedPublicSecretNames(leaked)).toEqual([
      "NEXT_PUBLIC_GROQ_API_KEY",
      "NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY",
    ]);
    const result = checkEnv(leaked);
    expect(result.ok).toBe(false);
    expect(result.leakedSecretNames).toEqual([
      "NEXT_PUBLIC_GROQ_API_KEY",
      "NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY",
    ]);
    expect(JSON.stringify(result)).not.toContain("gsk_example_leaked_key_1234");
    expect(JSON.stringify(result)).not.toContain("synthetic-service-role");
    // A non-secret public name is not flagged.
    expect(findLeakedPublicSecretNames(env({ NEXT_PUBLIC_APP_URL: "https://x.test" }))).toEqual([]);
  });

  it("rejects the publishable key in the server secret slot and whitespace", () => {
    const result = checkEnv(
      env({
        SUPABASE_SECRET_KEY: "sb_publishable_test_key_123456",
        GROQ_API_KEY: " gsk_example_synthetic_key_1234",
      }),
    );
    expect(result.variables.find((v) => v.name === "SUPABASE_SECRET_KEY")?.status).toBe("invalid");
    expect(result.variables.find((v) => v.name === "SUPABASE_SECRET_KEY")?.issue).toContain(
      "server-only",
    );
    expect(result.variables.find((v) => v.name === "GROQ_API_KEY")?.status).toBe("invalid");
    expect(result.ok).toBe(false);
  });
});
