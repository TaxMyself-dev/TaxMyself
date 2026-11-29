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
Boot seeding remains create-only. Initial source preparation used no database access.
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

## Authorized DEV follow-up (2026-11-29)

The user reported the identical catalog failure while creating the demo in DEV.
Read-only preflight verified DATABASE() = keepintax-dev and SYSTEM sub_category
id 44 still mapped to 60000. The target SYSTEM card 60010 was active/RECOGNIZED
with VAT/tax 100/100. Applied the previously approved guarded UPDATE in a
transaction: exactly one row changed; verified account_code=60010 after commit.
No account law, historical expense/journal or client/accountant rows changed.
A separate read-only pass validated all 16 category/subcategory pairs used by
the licensed/exempt banking and documents-only demo scenarios against this DB.
No demo reset/creation, Firebase/Drive call or production access was performed.
