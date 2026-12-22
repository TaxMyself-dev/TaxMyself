# Routing duplicate completion

- Status: WORKER_COMPLETE
- Task manager: Codex
- Branch: codex/email-import-fixes
- Base commit: ac9e0eb952ec0047386777498958cd6bdbea58f4 (freshly fetched origin/main)

## Business outcome

An already completed identical document in the destination business ends routing
as a linked duplicate instead of repeated retries and a blocked source.

## Acceptance criteria

- Reuse only a same-owner, same-content target with a completed safe claim and
  an available, matching-checksum file in the destination processed folder.
- Relink source items, retain routing provenance and retire only the unedited
  temporary source claim atomically; preserve both physical files.
- Incomplete/foreign/changed targets, stale source leases and edited source
  claims never become successful duplicates. Normal routing remains unchanged.
- Offline focused tests and Nest build pass; review the final diff.

## Scope and constraints

Only routing duplicates and their safe failure reasons/documentation. No schema,
production connection, app startup, paid provider calls, main integration or push.
No retrospective reset of the six production cases is authorized or performed.
Existing ignored backend/.env was copied locally without printing credentials;
no environment is loaded by the offline tests and no server is started.

## Verification

Final executable tree verified offline:

- `npx jest --runInBand --runTestsByPath src/email-intake/email-routing-transfer.spec.ts src/email-intake/email-routing.policy.spec.ts src/email-intake/email-routing.service.spec.ts src/email-intake/email-processing.spec.ts src/email-intake/email-existing-result.spec.ts src/email-intake/email-run-summary.spec.ts src/email-intake/email-work-failure.spec.ts`: 7 suites, 88 tests passed, 87.697 seconds.
- `npm run build`: passed (Nest compilation, no server startup).
- `git diff --check`: passed. Reviewed implementation and test diffs.
- Changed-document relative Markdown links: 2 checked, passed.
- Initial diagnostic run: routing-transfer suite, 29 tests passed in 105.454
  seconds; superseded by the complete final focused run above.
- No known baseline failures encountered. Repository-wide Jest and frontend
  build were not run: the change is confined to backend routing and safe diagnostics.

## Delivery and limits

- No schema, accounting entry, external API contract or environment changes.
- Same-owner/business checks, source lease and unedited-claim guards are retained.
  Target file checksum/folder and completed extraction are verified before one
  atomic relink/retire transaction, with a second locked state check.
- No target document is modified; both physical files are retained. Source
  temporary extraction is retired as REJECTED/ROUTING_DUPLICATE; source import
  is REPLACED and source items refer to the completed target import.
- Tests use offline fixtures for DB/Drive. Real DB transaction execution and
  live Drive integration were intentionally not exercised; no production cases
  were changed or reset.
- Local feature commit only. Main integration, push and deployment remain
  unperformed and require the applicable explicit approvals.

## Unified feature branch, 2026-12-04

At the user's explicit request, both fixes are consolidated on
codex/email-import-fixes. Keep subsequent fixes here with one local commit per
fix; do not create a branch/worktree for each additional fix in this workstream.
Original fix commits dc5f2526 and f8715051, and evidence commit d0366602, remain
in history. Combined executable merge revision: c61459d9.

Combined verification from backend:

- npx jest --runInBand --runTestsByPath src/document-ai/document-ai.worker.spec.ts src/document-ai/document-ai.store.spec.ts src/document-ai/document-ai.failure.spec.ts src/document-ai/document-ai-concurrency.spec.ts src/document-ai/document-ai.execution.spec.ts src/document-ai/document-ai-scheduler.spec.ts src/document-ai/document-ai-scheduler.store.spec.ts src/document-ai/document-ai-tasks.spec.ts src/document-ai/document-ai-task.controller.spec.ts src/email-intake/email-routing-transfer.spec.ts src/email-intake/email-routing.policy.spec.ts src/email-intake/email-routing.service.spec.ts src/email-intake/email-processing.spec.ts src/email-intake/email-existing-result.spec.ts src/email-intake/email-run-summary.spec.ts src/email-intake/email-work-failure.spec.ts
  Result: 16 suites, 228 tests passed in 86.489 seconds. This is a complete
  combined run on c61459d9, not an aggregate of separate earlier results.
- npm run build passed; no application startup or production access.
- Final documentation-only consolidation does not change the tested code.

The redundant AI-save worktree and branch were removed after clean-state,
ancestry and process checks. The ignored environment was privately backed up
and hash-verified. Only duplicate dependencies/build output and the clean
checkout were removed; all feature commits remain in this branch.
Main, remote branches and production remain untouched by consolidation.
