import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

// Repository secret scan. It prints only filenames (never matched text) and
// skips .env* files entirely, so .env.local is never read. Placeholder
// examples in documentation and synthetic test fixtures are ignored.

export type SecretPattern = {
  id: string;
  regex: RegExp;
};

export const SECRET_PATTERNS: SecretPattern[] = [
  { id: "supabase_secret_key", regex: /\bsb_secret_[A-Za-z0-9_-]{12,}/ },
  { id: "groq_api_key", regex: /\bgsk_[A-Za-z0-9]{20,}/ },
  { id: "google_api_key", regex: /\b(?:AIza[A-Za-z0-9_-]{30,}|AQ\.[A-Za-z0-9_-]{30,})/ },
  { id: "postgres_url_with_password", regex: /postgres(?:ql)?:\/\/[^\s:'"`]+:[^\s@'"`]+@/ },
  { id: "jwt_three_parts", regex: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/ },
  {
    id: "assigned_secret",
    regex:
      /\b(?:SUPABASE_SECRET_KEY|GROQ_API_KEY|GEMINI_API_KEY|SUPABASE_DB_URL|SUPABASE_SERVICE_ROLE_KEY|VERCEL_TOKEN)[ \t]*=[ \t]*["']?[A-Za-z0-9_\-./:]{16,}/,
  },
];

// Documentation placeholders and synthetic fixtures are not real secrets.
const PLACEHOLDER_MARKERS = [
  "user:pass",
  "postgres:postgres@",
  "example",
  "fake",
  "placeholder",
  "your_",
  "your-",
  "<",
];

function isPlaceholderMatch(value: string): boolean {
  const lower = value.toLowerCase();
  return PLACEHOLDER_MARKERS.some((marker) => lower.includes(marker));
}

export function findSecretPatternIds(content: string): string[] {
  const matches: string[] = [];
  for (const pattern of SECRET_PATTERNS) {
    const flags = pattern.regex.flags.includes("g") ? pattern.regex.flags : `${pattern.regex.flags}g`;
    const regex = new RegExp(pattern.regex.source, flags);
    let found = false;
    for (const match of content.matchAll(regex)) {
      if (isPlaceholderMatch(match[0])) continue;
      found = true;
      break;
    }
    if (found) matches.push(pattern.id);
  }
  return matches;
}

export function listCandidateFiles(root: string = process.cwd()): string[] {
  const output = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
  );
  return output
    .split("\0")
    .filter((entry) => entry.length > 0)
    .filter((relativePath) => !path.basename(relativePath).startsWith(".env"))
    .sort();
}

export type SecretScanResult = {
  filesScanned: number;
  findings: { file: string; patterns: string[] }[];
};

export function scanProject(root: string = process.cwd()): SecretScanResult {
  const files = listCandidateFiles(root);
  const findings: { file: string; patterns: string[] }[] = [];
  let filesScanned = 0;
  for (const relativePath of files) {
    let content: string;
    try {
      content = readFileSync(path.join(root, relativePath), "utf8");
    } catch {
      continue;
    }
    if (content.includes("\u0000")) continue;
    filesScanned += 1;
    const patterns = findSecretPatternIds(content);
    if (patterns.length > 0) {
      findings.push({ file: relativePath, patterns });
    }
  }
  return { filesScanned, findings };
}
