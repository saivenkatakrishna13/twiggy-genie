# Task 13 — Genie reliability and official evaluation readiness

Work as the senior engineer responsible for the quality and safety of Twiggy Genie. Implement and test the improvements in this checkout. Keep the UI and public API compatible. Leave commits, pushes and deployment to Codex. Deployment comes last.

## Establish the baseline

1. Read AGENTS.md and the installed Next.js guides for the areas you touch. Read README.md, ARCHITECTURE.md, docs/FREEBUFF-PROGRESS.md, docs/TASK-12-INTEGRATION-REPORT.md, docs/LIVE-TEST-MATRIX.md, docs/RELEASE-CHECKLIST.md, the official dataset instructions and package.json. Check git status and recent history. Preserve unrelated changes and work only in the current project.
2. Inspect src/lib/chat, src/lib/ai, src/lib/mcp, src/lib/eval, scripts/eval.ts and their tests. Trace the evaluation from token creation through streamed chat, MCP calls, approval, scoring and report generation. Identify what already works before changing it.
3. Task 12 recorded 8 throttled or unavailable turns in 12. A later successful search used 6,388 tokens over two calls against a previously observed 8,000 TPM allowance. One success cannot establish reliability. Reproduce failure paths offline first. Never edit the official dataset, weaken assertions or hardcode answers, case IDs, dish names or expected outcomes into the assistant.

## Implement and verify

- Measure model input size per step using safe synthetic fixtures. Identify redundant schemas, catalogue text, duplicated history and repeated tool calls. Reduce model-only context where the evidence warrants it. Preserve required IDs, availability, quantities, prices, fees, diet, allergens, ranking, pagination, approval state and structured evidence. Keep MCP output compatible for external clients. Show comparable before and after measurements and label estimates.
- Exercise stored city, diet, allergens, budget, ambiguous references, unavailable dishes and malicious catalogue text. Ensure the assistant uses verified results, asks only necessary questions and never claims success without evidence. Keep ownership checks, explicit approval, a second approval over ₹2,000, current-message cancellation, idempotency and abort handling. Never replay a mutation after an uncertain outcome.
- Inspect request timing across cases and within multi-turn cases. The current --pace-ms option spaces cases only. Add a tested, configurable way to pace live follow-ups if needed. Honor provider backoff within bounded deadlines. Never rotate keys to evade quotas. Avoid delaying normal interactive chat or simulated tests. Use fake timers for timing tests.
- Preserve the existing stop on HTTP 429 and streamed model_rate_limited. Test failures after partial output and on follow-up turns. Record the current error, skip remaining cases, persist a usable partial report and verify CLI exit code 2. Make interrupted runs safe with atomic checkpoints and an explicit unresolved state for any in-flight case. Resume only missing or safely skipped cases. Never silently replay an uncertain or completed order. Refuse incompatible resumes across target, case selection, mode, model or changed evaluation inputs. Document how to recover safely.
- Verify scoring against structured evidence. Missing proof, refusal text alone, errors and skipped cases must never inflate success. Keep all 40 official intents and the existing core28 selection. Report eligible, attempted, completed, failed, errored and skipped counts, denominator, violation types, tools, latency, token completeness and cost only when known. Keep secrets, raw headers, addresses, cookies, audio and personal data out of logs and committed reports.

## Local verification

Run npm run check, npm run test:integration, npm run catalogue:validate, npm run catalogue:verify, npm run eval:validate, npm run eval:smoke with a fresh ignored output directory, npm run security:scan and git diff --check. Inspect individual fixture outcomes including the deliberate timeout. Check that smoke mode has no network access. Add targeted regression tests for each fix. Verify what each script contacts before executing it. If any step needs external access, report it separately and continue offline work.

## Live work requires a separate go-ahead

This prompt authorizes local development and offline tests. Before making billable calls, creating hosted evaluation users or simulated hosted orders, ask for one explicit approval describing the target, maximum cases and cost or token budget. Never print credentials or request them in chat. Do not edit .env.local, change hosted configuration, rerun migrations, import data, deploy or use admin credentials to bypass user permissions.

Once authorized, use an unused loopback port and a production build. Keep the same origin for the app and MCP. Example for port 3000

    npm run build
    TWIGGY_MCP_URL=http://127.0.0.1:3000/mcp npm run start -- --hostname 127.0.0.1 --port 3000

Start with two or three isolated, read-only preflight scenarios covering a grounded search, a stored restriction and clarification. Stop on quota errors, safety failures or ambiguous mutations. If preflight passes and approval covers the official run, verify the CLI syntax and run the unchanged subset once in a fresh ignored directory. Example

    npm run eval:live -- --target http://127.0.0.1:3000 --subset core28 --pace-ms 65000 --out eval-reports/task13-core28

Aim for at least 25 real completed cases. Record any shortfall honestly. Keep partial results, avoid cherry-picking and use --resume only after cooldown and compatibility checks. Separate local app plus hosted services from a deployed app. Only stop servers you started. Real signed-in browser checks, microphone and voice, MCP Inspector and a third-party client require appropriate access. Record any gaps separately. Never treat mocked browser checks as live evidence.

## Deliverables

Write docs/TASK-13-EVALUATION-REPORT.md with changes, reproducible commands, tests, measurements, redacted results, remaining risks and exact next steps. Update the progress tracker, release checklist, test matrix and relevant README and architecture sections. Keep raw reports ignored. Finish with changed files grouped by feature, observed results, unrun checks and blockers for Codex. Do not mark the project ready for submission without live evidence.
