# Protected PDF scheduler storage diagnostics

- Status: DIAGNOSTICS_READY (historical cause unconfirmed; uncommitted)
- Manager: primary manager; worktree .test-tmp/clean-hosted-checkout
- User instruction: no commits until explicitly requested.
- Trigger: local Nest PID 31688 logged a Scheduler ServiceUnavailableException
  at 2026-12-08 20:35:49, "Protected document storage is unavailable".

## Evidence and scope

- The exception wraps any SQL failure in ProtectedPdfStore.query; it is not
  direct evidence of a Google Drive failure or missing tables.
- Read-only keepintax-dev diagnostic confirmed all three protected PDF tables
  exist. EXPLAIN succeeded for root/operation recovery, due operations,
  reconciliation and the extracted-document join. No schema or data writes.
- Bounded COUNT queries over those same SELECTs also executed successfully.
  Recovery, due and queued sets were empty at diagnosis time. The extracted join
  used non-existent diagnostic IDs and returned zero rows. No documents fetched.
- Historical driver cause cannot be recovered from the generic log. Ask whether
  it repeats and request the accompanying stack trace.
- Add private-data-safe driver code/errno/SQL state and query fingerprint logging.
  Preserve public error and fail-closed behavior; do not suppress Scheduler errors,
  alter retries, disable PDF processing or apply schema changes.
- No production access, external document processing, billing changes or commits.

## Verification

- New store suite: 6/6 tests passed, including raw driver failures, nested TypeORM
  failures, unknown thrown values, no private-payload logging, unchanged public
  error and transaction-manager success behavior. Nest build passed.
- No frontend changes/tests in this follow-up. No existing billing edits changed.
- Delivered and hash-verified only store source, its new spec, nearest AGENTS
  and this task doc into local main after checking those paths were clean.
  Verified all 9 prior modified tracked files remained byte-identical.
  No commit, staging, push or schema change. Effective ports remain 4200/3000.
- A recurrence should now emit ProtectedPdfStore / protected_store_query_failed
  with driverCode, errno, sqlState and queryId before the Scheduler wrapper.
- Query fingerprints from the current unscoped DEV SQL: root recovery
  16dacf015d01; operation recovery cde225f6d4de; due 3476702734ad;
  queued reconciliation a4ffcbee6a0f; extracted-document join aa186746f022.
