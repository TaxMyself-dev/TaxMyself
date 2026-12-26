# Automatic private classification diagnostics in local DEV

- Status: WORKER_COMPLETE
- Branch: codex/local-classification-diagnostics
- Base: efac327f792b62ae4198644212c6808e79586c18 (reviewed local main)
- Scope: the existing diagnostic writer, its focused tests and operating guide.
- Acceptance: all identified owners and businesses on local DEV, no per-account configuration, no Cloud Run, production or test output, and no live classification or reset.
- Verification from backend: `npm test -- --runInBand --runTestsByPath src/auto-classification/classification-telemetry.spec.ts` passed 6/6 including multi-scope file assertions, routine log separation and environment gates.
- Isolated smoke via `node -r ts-node/register/transpile-only` used the telemetry module alone, temporary LOCALAPPDATA and synthetic background events. All five JSONL rows shared the expected run and group. New directory/file modes were 0700/0600.
- No API server, database operation, provider request, or live worker test. No schema or classification policy change. Private files now include all scopes handled on this worker. See docs/features/assistant-auto-classification.md for location and cleanup.
- Integration and deployment pending explicit approval. Only workers running the change produce the new behavior.

## Research extension after 00acb1afe

Acceptance covers multi-scope private v2 files, synthetic retries, worker catalog rejection, later changes, safe failure, isolation, deduplication and a production design without collection. See [operating guide and approval proposal](../../features/classification-research.md).

- DEV inspection used a read-only MySQL transaction over information_schema.columns and information_schema.statistics. No customer data was queried.
- Final focused verification from backend: `npm test -- --runInBand --runTestsByPath src/auto-classification/classification-research.spec.ts src/auto-classification/classification-telemetry.spec.ts src/auto-classification/auto-classification.model.spec.ts src/classification-preview/preview.model.spec.ts src/transactions/quick-classification.spec.ts src/auto-classification/classification-request-audit.spec.ts src/auto-classification/auto-classification.service.spec.ts src/reports/report-review-classification.spec.ts src/transactions/rule-business-scope.spec.ts src/auto-classification/continuation.spec.ts src/classification-preview/preview.service.spec.ts src/transactions/agent-classification-transaction.spec.ts src/reports/home-beta.actions.spec.ts src/transactions/effective-classification.spec.ts --silent` passed 14 suites, 268 tests, zero skips. No live worker, paid API, application server, deployment or real classification.
- `node_modules/.bin/tsc --noEmit --incremental false -p tsconfig.build.json` passed on an earlier intermediate revision. The final focused runs used ts-jest.
- An intermediate `node -r ts-node/register/transpile-only` synthetic writer probe produced 900 unique records for 300 synthetic transactions across two owners and three businesses, 74 ms to enqueue and 256 ms through flush, 510612 bytes, zero reported loss. This measures a small fixture, not full inference or a production SLA.
- No production tables, schema, service configuration or access policies changed. No real-data corpus. Local DEV files require manual retention management. The existing main backend has not been updated.
