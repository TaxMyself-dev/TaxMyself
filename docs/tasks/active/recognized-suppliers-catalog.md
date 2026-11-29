# Recognized supplier catalog correction

- Status: `WORKER_COMPLETE`
- Manager: current user-directed chat, no workers
- Worktree/branch: eharel-branch-1
- Base: 6d895f6a
- User decision (2026-11-29): business/suppliers must be a recognized expense.

## Outcome

New catalog seeds point SYSTEM עסק/ספקים to existing recognized card 60010.
The old 60000 NOT_RECOGNIZED catch-all keeps its law. Expense-review demos
are verified using actual catalog definitions rather than only permissive mocks.

## Existing databases

Prepared docs/features/recognized-suppliers-catalog.sql and appended the exact
block to cutover.sql. Operator preflight and a guarded, idempotent UPDATE repair
only the active SYSTEM mapping from 60000 to 60010. No schema change, account-law
rewrite, historical expense/journal rewrite or CLIENT/ACCOUNTANT override change.
Boot seeding remains create-only. No database access or execution in this task.
Production deployment/application is an operator action; do not rerun cutover.sql.

## Verification

- Focused fixture and catalog-seeder tests: 2 suites, 19 tests passed, exit 0
  (193.216 seconds). Covers all three demo/business variants with actual catalog
  definitions, the recognized supplier mapping, unchanged 60000 law and the
  create-only boot contract for existing rows.
- Nest build: passed, exit 0.
- Standalone SQL matches its appended cutover block; git diff --check passed.
  SQL was reviewed but not executed against any database.
- No frontend code changed; frontend tests/build are not applicable.
- Local source delivery only. Latest observed origin/main is b2ce662a; this fix
  has not been integrated with those newer changes or pushed to main.
- Preserve local explanatory diagram files; exclude them from commits.
