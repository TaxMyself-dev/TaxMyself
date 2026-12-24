# Correlated mailbox and document analysis diagnostics

Search the application logs or local backend/logs/email-access.jsonl by runId.
Scan events identify the claim, page request, message and file stages, terminal
decision and release. Item IDs are internal source-row IDs. Email processing
events link the run and imported document to inbox preparation, queueing,
routing and completion. New Gmail analysis jobs carry emailRunId in their
existing context JSON. Search older jobs by importId or jobId.

Every correlated event includes a per-process workerInstance, PID, worker scope,
revision and the process's effective AI provider and model-presence flag.
Cloud Run supplies K_REVISION. Other deployments can supply BUILD_REVISION as a
build identifier. Startup and failure records from the email work worker also
include a worker implementation fingerprint and are kept in the separate
email-work-failures.jsonl fallback. Saved processing causes include worker
identity when the work lease and source row permit writing diagnostics.

Progress uses debug logs, failure events use warnings. The local JSONL files
rotate. Retention beyond those files depends on application log collection.
Error records keep vetted configuration variable names, HTTP status, provider
codes and bounded sanitized causes. They omit credentials, raw requests and
responses, queries, addresses and document content. This applies to workers
running the updated code. Historical executions by older processes gain no new
records.

A check on 2026-12-23 found Anthropic configured in the local main .env, in the
100-percent traffic revision taxmys16elf-dev-composio-key-261223 and in the
test-e4811157 tagged revision. The test-ce70fdf1 tagged revision had no valid
provider setting. These are configuration snapshots, not proof of which worker
handled a historical failure. No provider selection or running service was changed.

## Verification

From backend, the first run targeted these seven suites with
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath:

- src/integrations/services/email-access-audit.spec.ts
- src/integrations/services/composio-client.service.spec.ts
- src/email-intake/email-intake-runs.spec.ts
- src/email-intake/email-intake-failure.spec.ts
- src/email-intake/email-processing.spec.ts
- src/email-intake/email-work-failure.spec.ts
- src/document-ai/document-ai.worker.spec.ts

Six suites passed with 81 tests. The processing suite failed to load because
its audit module mock omitted the audit writer class. After updating that mock
alone, the same command restricted to src/email-intake/email-processing.spec.ts
passed 34 tests. The other six results remain applicable. The final npm run
build passed on 2026-12-23 at 11:39:40 +02:00. Workspace records
email-observability-checks.log and email-observability-final.log correspond to
sessions 21712 and 49679, respectively. No live import was performed.

## Combined attachment-only integration

Applied fd3fb548a on top of c3c145d62. Kept page and attachment tracing, and
excluded pending link rows and old link-scan markers from the normal pull's
completion gate. Explicit manual link handling remains available.

From backend, node node_modules/jest/bin/jest.js --runInBand --runTestsByPath
ran email-access-audit.spec.ts, email-intake-runs.spec.ts,
email-intake-failure.spec.ts, email-pull-scheduling.spec.ts, link-intake.spec.ts,
email-run-summary.spec.ts and email-intake.store.spec.ts. 83 tests passed.
Session 32843 started at 11:48:25 +02:00 on 2026-12-23. Jest exited 0 at
11:49:59 and npm run build exited 0 at 11:51:12. Full command output is in
email-observability-attachments-integration.log in the task workspace.
No live import or service deployment was performed.
