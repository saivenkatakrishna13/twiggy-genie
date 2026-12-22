import { scanProject } from "../src/lib/security/secret-scan";

// Prints filenames only. Never prints the matched text or any file contents.

function main(): void {
  try {
    const result = scanProject(process.cwd());
    if (result.findings.length === 0) {
      console.log(`Secret scan passed: ${result.filesScanned} file(s) checked, no matches.`);
      return;
    }
    for (const finding of result.findings) {
      console.log(finding.file);
    }
    console.error(
      `Secret scan failed: ${result.findings.length} file(s) matched. Only filenames are printed.`,
    );
    process.exitCode = 1;
  } catch {
    console.error("Secret scan could not run. Check that git is available and run from the project root.");
    process.exitCode = 1;
  }
}

main();
