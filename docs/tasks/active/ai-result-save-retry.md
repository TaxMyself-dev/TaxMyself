# AI result-save retry

- Status: IN_PROGRESS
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
18 tests passed in 36.851 seconds. Final consolidated checks pending.
