import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  findSecretPatternIds,
  listCandidateFiles,
  scanProject,
} from "./secret-scan";

// Synthetic values are assembled at runtime so this test file itself does not
// contain a literal secret pattern.
const fakeSupabase = ["sb_", "secret_", "AbCdEfGhIjKlMnOpQr"].join("");
const fakeGroq = ["g", "sk_", "A".repeat(24)].join("");
const fakeGemini = ["AI", "za", "B".repeat(35)].join("");
const fakeDatabaseUrl = ["postgresql://", "realuser:", "realpass@", "db.internal:5432/postgres"].join("");
const fakeJwt = ["eyJ", "hbGciOiJIUzI1NiJ9.", "eyJzdWIiOiIxMjM0NTY3ODkwIn0.", "signaturevalue123"].join("");

describe("secret scan patterns", () => {
  it("finds synthetic key, database URL and JWT patterns", () => {
    expect(findSecretPatternIds(`value = ${fakeSupabase}`)).toContain("supabase_secret_key");
    expect(findSecretPatternIds(`key=${fakeGroq}`)).toContain("groq_api_key");
    expect(findSecretPatternIds(`key=${fakeGemini}`)).toContain("google_api_key");
    expect(findSecretPatternIds(["key=A", "Q.", "Cd3_".repeat(10)].join(""))).toContain("google_api_key");
    expect(findSecretPatternIds(`GEMINI_API_KEY=${"AbCdEfGhIjKlMnOpQrSt"}`)).toContain("assigned_secret");
    expect(findSecretPatternIds(`url = "${fakeDatabaseUrl}"`)).toContain("postgres_url_with_password");
    expect(findSecretPatternIds(`token ${fakeJwt}`)).toContain("jwt_three_parts");
    expect(findSecretPatternIds(`SUPABASE_SECRET_KEY=${"AbCdEfGhIjKlMnOpQrSt"}`)).toContain(
      "assigned_secret",
    );
  });

  it("ignores documentation placeholders and harmless text", () => {
    expect(findSecretPatternIds("No credentials are stored here.")).toEqual([]);
    expect(
      findSecretPatternIds(
        'SUPABASE_DB_URL="postgresql://user:pass@host:5432/postgres" npm run catalogue:import',
      ),
    ).toEqual([]);
    expect(
      findSecretPatternIds(
        'psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/profiles_rls.sql',
      ),
    ).toEqual([]);
    expect(findSecretPatternIds("GROQ_API_KEY=\nSUPABASE_SECRET_KEY=\n")).toEqual([]);
  });

  it("lists project files without .env files and the scan finds no secrets", () => {
    const files = listCandidateFiles(process.cwd());
    expect(files).toContain("package.json");
    expect(files.some((file) => path.basename(file).startsWith(".env"))).toBe(false);
    expect(files.some((file) => file.startsWith("data/"))).toBe(false);
    expect(files.some((file) => file.startsWith("eval-reports/"))).toBe(false);
    const result = scanProject(process.cwd());
    expect(result.filesScanned).toBeGreaterThan(0);
    expect(result.findings).toEqual([]);
  });
});
