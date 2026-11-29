# Backend deployment test fixture repairs

- Branch: codex/deploy-test-fixtures
- Base: 16a0943c9d53d9561ad72b849e23535c98b13f55 (clean main equal to fetched origin/main).
- Status: READY_FOR_MAIN_APPROVAL.
- Acceptance: the five suites that blocked the 2026-11-29 production preflight
  pass with their original business assertions preserved; backend build passes;
  runtime implementation, production state and other worktrees remain unchanged.
- Diagnosis/fix: archive QueryBuilder mock supports innerJoinAndMapOne; review
  fixtures inherit real service helper methods rather than stubbing VAT logic;
  email query mocks declare their SQL/parameter arguments; scheduler assertions
  retain exact admitted/status checks via toHaveProperty for the union return;
  PDF summary fixture mocks upload/cleanup and verifies both returned paths,
  two uploads and no cleanup on success, without calling Firebase.
- Baseline: same five suites at the base reproduced 5 failing suites, 7 failed
  and 94 passed tests in 37.61 seconds. Two suites failed TypeScript compilation.
- Verification command (backend directory):
  npm.cmd test -- --runInBand --runTestsByPath
  src/documents/archive-final-outcomes.spec.ts
  src/reports/report-review-dockind.spec.ts
  src/email-intake/email-intake.store.spec.ts
  src/document-ai/document-ai-scheduler.spec.ts
  src/documents/pdf/document-pdf-discount-audit.spec.ts
  --json --outputFile=../deployment-logs/test-fixtures-after.json
- Final focused result: 5 passed suites, 164 passed tests, 0 failed, 0 skipped;
  39.82 seconds. npm.cmd run build passed. git diff --check passed.
- Evidence: ignored deployment-logs/test-fixtures-before.log and -before.json;
  deployment-logs/test-fixtures-after.log and -after.json in this worktree.
- Test tier: focused tests plus Nest build. Full backend suite not rerun because
  only the five fixtures/assertions changed; no full-suite pass is claimed.
- Impact: no runtime, schema, accounting, paid AI, Firebase/Drive operations,
  production credentials or external API contract changes. No app bootstrap.
- Worktree retained pending separate approval for local main integration.
  No main integration or GitHub push performed; personal testing of current
  main and separate approval are still required before a main push.
