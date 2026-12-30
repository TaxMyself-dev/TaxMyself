# classification-research-dev — worker handoff

Status: WORKER_COMPLETE. Branch codex/classification-research-dev. Base d4df010dfeb199b8e40526df261161208d86f653, prior diagnostic branch a1d05893f42990dfd33ad6e81954a5663368350a. Retained the new main scheduling, manual-choice, rule and import guards while bringing forward the diagnostic changes. The older checkout is held separately. No main update, push, real classification, reset, customer write, backend restart or deployment.

## Evidence

- `cd backend && npm run build` passed, including the dedicated JS worker artifact. The final change after this build was an additional spec, excluded by the build config.
- `cd backend && npm test -- --runInBand --runTestsByPath src/auto-classification/{classification-backpressure,classification-research,classification-telemetry,auto-classification.model,classification-request-audit,auto-classification.service,continuation,window-rules}.spec.ts src/classification-preview/{preview.model,preview.service}.spec.ts src/transactions/{quick-classification,rule-business-scope,agent-classification-transaction,effective-classification,classification-upsert-columns,source-record-association}.spec.ts src/reports/{report-review-classification,home-beta.actions}.spec.ts --silent` passed 325/325 tests in 18 suites, 0 skipped, 152.546 seconds. Includes mocked classification parity with logging disabled, enabled and failed, rollback, privacy, stale checks and a blocked worker. Warnings in failure-path fixtures were expected.
- `cd backend && node --test scripts/compare-classification-runs.test.cjs` passed 1/1. Verified scope, paired gains, abstention, conflicts and missing labels. No customer labels were generated.
- `cd backend && KIT_COMPILED=1 node scripts/bench-classification-diagnostics.cjs --check` passed. Compiled A/B with the same fixture against the prior three transpiled telemetry modules from a1d05893f used five alternating pairs per version and checked 7,777 unique events per version. After Jest, median added caller time per 300 synthetic rows was 175.619 ms before and 10.071 ms after. The latter p95 was 0.011 ms per event, p99 0.072 ms, median through flush 188.094 ms. With competing tests, medians were 263.606 and 22.253 ms. A separate compiled smoke recorded 5.256 ms. The initial unbatched worker was slower than the original on the source fixture and was replaced with bounded deferred batches. No thresholds were weakened.
- `cd backend && node scripts/compare-classification-runs.cjs --list` found 35 completed local timing records, zero malformed lines. The reader's load, auditDev and compare functions ran with output reduced to aggregate counts. In a read-only DEV transaction eight runs matched the audit, all eight agreed, 841 outcomes with zero duplicate scoped payments. The other 27 are unverified. A transient connection timeout during a second comparison cleared on retry. The most recent matched run had 172 eligible, 163 classified and 9 waiting. No local v2 production-like history existed. Coverage does not establish accuracy.
- `git diff --cached --check` reviewed before commit. No UI changes. See docs/features/classification-research.md for the operating guide and production proposal.

## Open checks and limits

Approval required before integrating this exact branch into local main. Recheck current base, ports, executing worker and browser milestones on a separately authorized run. Do not assume a historical browser comparison proves current latency. The private writer is best effort. The existing SQL audit remains required. No new production collection or retention period is approved.

## Local integration — 2026-12-30

Shmuel approved local main integration only. Base 352d6c2e27afbd543bc59d61f8299b97b58f3b6e includes refreshed origin/main d5b460378d21b05599458e65e4ef1617b6e10565. Merged 452d9ebbfbf48b5b7267821b14405c35e321c62b in TaxMyself-integration. Kept current technical/question handling and both sets of imports. Preserved the technical exclusion in the guide. First merge 5f9a359c9 passed the offline CLI test but nine Jest suites could not compile due to the retired retry variable. 130 tests passed. Aligned feedback with the current answer-only route. Tested executable tree 86a701a3b998a63f40ad1120d6a373b64c0a31a7. Only manager documentation follows.

Verified main with node frontend/scripts/start-local.js --print-config, Angular serve settings, backend .env, runtime overrides, listener working directories and served main.js. Frontend 4200 points to http://localhost:3000/ and backend listens on 3000 with DEV configuration. No port or frontend changes. Ran kit-pool sync before verification.

Commands from backend

```bash
node --test scripts/compare-classification-runs.test.cjs
npm test -- --runInBand --runTestsByPath src/auto-classification/{classification-backpressure,classification-research,classification-telemetry,auto-classification.model,classification-request-audit,auto-classification.service,continuation,window-rules}.spec.ts src/classification-preview/{preview.model,preview.service}.spec.ts src/transactions/{quick-classification,rule-business-scope,agent-classification-transaction,effective-classification,classification-upsert-columns,source-record-association}.spec.ts src/reports/{report-review-classification,home-beta.actions}.spec.ts --silent
npm run build && test -f dist/auto-classification/classification-writer.js && KIT_COMPILED=1 node scripts/bench-classification-diagnostics.cjs --check
```

Offline comparison 1/1 on unchanged CLI. Jest 345/345 across 18 suites in 40.655 s. Backend build and compiled writer passed. Synthetic benchmark verified 7,777 distinct events without losses. Median extra caller time 4.527 ms per 300 rows, p95 enqueue 0.005 ms, p99 0.027 ms, median with background drain 83.419 ms. No browser latency claim. No live classification, DB mutation, deployment, push, full repository suite, frontend or Docker build. Manual verification remains separate.
