# Drive file ID comparison in document repair

- Status: INTEGRATED into local main; no push or deployment
- Branch: codex/drive-id-comparison
- Worktree: C:/Users/user/Keepintax/TaxMyself-drive-id-comparison
- Base: 2cc5de74f75223a1bad8d407cf15782a74b78366 (current local main).
- Remote refreshed successfully; origin/main remains efae4b71, an ancestor of base.
- Existing untracked backend/journey-timings.local on primary main preserved.

## Acceptance and scope

- Fix the confirmed mixed-collation failure in document repair without changing schema or production.
- Preserve exact Drive IDs, case, trailing spaces, null behavior, source claim/state/purpose guards and Gmail ownership checks.
- Prove original failure and corrected behavior on disposable MySQL; focused queue regression and Nest build.
- No migration, production connection/mutation, provider call, main integration or push in this implementation task.

## Identity decision and implementation

Existing JavaScript uses strict equality for Drive IDs (document-ai upload binding,
document completion and protected upload candidate validation); the Drive API
accepts the returned fileId as an identity token, not a display label. Treating
these IDs byte-for-byte preserves that existing application contract. Google's
fileId API documentation alone does not explicitly specify SQL collation.

Use CAST(e.drive_file_id AS BINARY)=CAST(j.drive_file_id AS BINARY) in
unreportedGmailFailures. This removes collation coercion and excludes case,
accent and whitespace variants. Unlike the deprecated BINARY operator, CAST is
supported syntax. Only the Drive equality changes; e.id=j.claim_id still narrows
the source via primary key. No database defaults or indexes are changed.

References:
- https://developers.google.com/workspace/drive/api/reference/rest/v3/files/get
- https://dev.mysql.com/doc/refman/8.4/en/cast-functions.html

## Verification

Independent npm ci --no-audit --no-fund in worktree backend: passed, 1171 packages;
existing package deprecation warnings. Copied primary backend/.env, verified ignored;
tests deliberately never load it. No other ignored local environment files found
in root/backend/frontend/agent .env patterns.

Disposable Docker mysql:8.0, fixed loopback port 33421, RAM-backed data directory,
connection-local synthetic fixture tables only. No host data volume.

Command in backend (PowerShell):
$env:DRIVE_ID_MYSQL_TEST_PORT='33421'; node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/document-ai/document-ai-drive-id.mysql.spec.ts src/document-ai/document-ai.store.spec.ts src/document-ai/document-ai-tasks.spec.ts src/document-ai/document-ai-task.controller.spec.ts src/document-ai/document-ai-scheduler.store.spec.ts
Result: exit 0, 5 suites / 62 tests passed, 28.282 seconds. Includes actual MySQL
1267 reproduction, exact DOCUMENT/TRANSACTION_LINK matches, case/space/accent/null
mismatches, source claim/status/purpose/state guards, Gmail owner/business/state
checks. Other suites cover transaction rollback, targeted claim, generation and
controller behavior. No repository-wide suite claim.

Build: npm run build (Nest), exit 0.
MySQL version: 8.0.46.
Lint: node node_modules/eslint/bin/eslint.js src/document-ai/document-ai-drive-id.mysql.spec.ts src/document-ai/document-ai.store.ts — final result recorded below. Initial invocation found checkout CRLF formatting errors; normalized the changed store file to LF, with no additional Git content changes. Existing unused AnalysisState import warning retained. New test file formatted with Prettier after tests (formatting only).
Risk tier: backend service/database query. No frontend/shared infrastructure changes; no broad suite required. git diff --check passed.

## Limits and follow-up

This addresses /repair SQL failure only; /task admission deferrals are not proven
to share its cause and need separate post-deployment observation. No automatic
rearming of UNKNOWN paid outcomes is introduced.

Audit also found a separate cross-table Drive-ID equality in
protected-pdf.worker.ts reconcile(), plus same-table parameter lookups governed by
existing collations. They are outside this targeted repair fix; this is not a
repository-wide migration of all identifier comparisons. No schema policy decision
or global collation change is made.

User separately approves local main integration and main push; no approval inferred.
Final lint: exit 0, zero errors, one pre-existing unused AnalysisState warning.

## Authorized local main integration (2026-11-30)

User explicitly approved local main integration and required checks, excluding
push and production deployment. Fast-forwarded main from 2cc5de74 to 1fd4a713,
without conflicts. Original backend/journey-timings.local remains untracked and
untouched. No executable changes were added during integration.

Before and after integration, `node frontend/scripts/start-local.js --print-config`
reported frontend 4200, backend 3000, API http://localhost:3000/ and main defaults.
`node backend/scripts/start-watch.js --print-config` reported backend 3000 and
synchronize false. backend/.env PORT is 3000; no process PORT override was set.
Serve scripts/options and the frontend development API configuration were reviewed.

Final-revision verification on main 1fd4a713:

- Same five-suite Jest command above: 50 mock/regression tests passed; the 12
  MySQL cases could not connect because the sandbox returned EACCES. This was
  not a full passing invocation (4 suites passed, 1 failed; 99.696 seconds).
- Reran only the blocked suite outside that restriction:
  `$env:DRIVE_ID_MYSQL_TEST_PORT='33421'; node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/document-ai/document-ai-drive-id.mysql.spec.ts`:
  exit 0, all 12 passed, 26.960 seconds. Used a disposable loopback mysql:8.0
  instance and connection-local synthetic tables; no dotenv or shared DB.
- `npm run build`: first sandbox invocation failed cleaning a temporary
  .agent-onboarding directory with ENOTEMPTY; retry outside the sandbox passed,
  exit 0. No source/test changes or weakened assertions between attempts.
- `git diff --check`: passed. All 62 selected tests have passing evidence on
  the same final executable revision, across the two invocations above.
- No frontend build: backend-only query change. No broad-suite green claim.
- No production access, push or deployment in this integration task.

Cleanup: removed C:/Users/user/Keepintax/TaxMyself-drive-id-comparison using
`git worktree remove` without force after verifying exact path, clean status,
branch, HEAD equal to main, no important untracked files and no dependent server.
A hash-verified private backup of
the only non-cache ignored file, backend/.env, exists under
C:/Users/user/.codex/private-backups/TaxMyself-drive-id-comparison-20261130.
Pre-removal worktree content measured 946332665 bytes (about 902.5 MiB).
Feature branch and commit are retained.
