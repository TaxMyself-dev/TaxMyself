# Recognized supplier catalog correction

- Status: `VERIFIED` — main integration and push explicitly approved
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
- Source preparation was local; combined main integration is recorded below.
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

## Approved main delivery (2026-11-29)

- User explicitly requested pushing the correction to main. Candidate merges
  current origin/main b2ce662ae6551fe73d9eaa7e5b616988e4d8afb5 with reviewed
  commits 75e12d3d, de23bdd6 and cbd74c2e; no conflicts or discarded main changes.
- Combined verification: 4 focused Jest suites, 33 tests passed (311.938s,
  exit 0), covering catalog seeding, review fixtures, PDF output and the partner
  demo profile. Nest build passed, exit 0, using Node 24.22.1. Backend-only
  delivery; frontend tests/build and unrelated broad suites are not applicable.
- Main launcher print-config verified frontend 4200, backend 3000 and API
  http://localhost:3000/, with synchronize=false. No port override is committed.
- Installed merged backend dependencies inside this worktree only. npm 10.9.7
  ran under Node 22.22.2 and emitted an engine warning; tests/build used supported
  Node 24.22.1. Reverted npm's ordering-only lockfile rewrite to the main version.
- Topic docs match the reviewed changes. git diff --cached --check passed.
  Existing main outputs/ artifacts and feature diagram files are excluded and
  preserved. No production access, deployment, database mutation or demo reset
  occurred during integration. Existing production mappings still require the
  standalone approved SQL repair; a source push alone does not update them.
