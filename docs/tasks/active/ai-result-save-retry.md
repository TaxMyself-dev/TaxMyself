# AI result-save retry

- Status: WORKER_COMPLETE
- Task manager: Codex
- Branch: codex/ai-result-save-retry
- Base: ac9e0eb952ec0047386777498958cd6bdbea58f4, freshly fetched origin/main

## Acceptance criteria

- A transient save failure retries the same response at most three times without
  another paid provider call; exhausted saves stay UNKNOWN with a clear stage.
- Cancellation/lease fences hold and an acknowledged-late commit is recognized
  only for the exact owner/business, lease, attempt and result, without double
  quota reconciliation. Saved-result completion and admission remain unchanged.
- Diagnostics exclude secrets, document text, raw errors and SQL.
- Focused offline tests, Nest build and final diff checks pass.

## Scope

Only result persistence and safe diagnostics. No production access, live DB,
real provider calls, app startup, schema changes, main integration, push, deployment
or resetting the 15 historical blocked jobs. The duplicate-routing feature stays
in its separate existing branch. Existing ignored backend/.env was copied to this
new worktree without printing secrets; offline tests do not bootstrap the app.

## Verification

Initial sample: worker/store/diagnostics, two suites and 18 tests passed; worker
was compilation-blocked because AnalysisJob omitted the existing timings_json
field. Added that optional type field; no schema change. Affected worker rerun:
18 tests passed in 36.851 seconds. Final consolidated verification below supersedes the diagnostic sample.

## Final verification and delivery

- Tested executable code commit: f8715051a0b96840ef6678ffcab724a3a88fe2e9.
- From backend: npx jest --runInBand --runTestsByPath src/document-ai/document-ai.worker.spec.ts src/document-ai/document-ai.store.spec.ts src/document-ai/document-ai.failure.spec.ts src/document-ai/document-ai-concurrency.spec.ts src/document-ai/document-ai.execution.spec.ts src/document-ai/document-ai-scheduler.spec.ts src/document-ai/document-ai-scheduler.store.spec.ts src/document-ai/document-ai-tasks.spec.ts src/document-ai/document-ai-task.controller.spec.ts
  Result: 9 suites, 140 tests passed, 58.059 seconds. Synthetic failure-injection
  warnings/errors are expected test output.
- From backend: npm run build passed; no application startup.
- git diff --check passed; implementation/test/diagnostic diffs reviewed.
- New documents introduce no relative Markdown links; documented paths exist.
- No unresolved test failures. Full repository Jest/frontend builds were not run:
  no frontend or unrelated infrastructure changed. Live/disposable MySQL and real
  provider tests were intentionally not run; transaction cases use offline fixtures.
- No schema, accounting, public API or environment change. The optional timing
  type reflects an existing database column.
- Source owner/business, lease and attempt fencing preserved. UNKNOWN writes
  cannot overwrite durable RESULT_SAVED. Commit acknowledgement recovery does not
  reconcile capacity twice. Diagnostics exclude raw provider/document/error/SQL text.
- Process death before durable persistence can still lose an in-memory response.
  This is bounded save retry, not durable recovery across a process crash.
- No historical job reset, production access, main integration, push or deployment.
  Local feature commit only. Subsequent evidence update changes documentation only.
