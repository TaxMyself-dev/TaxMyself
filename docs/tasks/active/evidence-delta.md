# evidence-delta
Owner shmuel-01a2c0fe-delta, W1, codex/evidence-delta.
Base 68030e8d9fece9e8b844cd8d033563224b03debe. Backend domain and ingestion.

## Rollout and behavior
Apply [the additive schema](../../features/evidence-delta.sql) once before rollout.
The same DDL is in cutover.sql. No backfill or data changes during development.
Without this table intake logs a deferred correction and continues open matching.
Rollback can retain the table. First observation seeds each hashed input key. Subsequent
nightly cache rebuilds compare versions in groups of 500. The digest excludes transient
cache ids, timestamps and assignment state. Changed documents wait when the cache is empty.
Normal pairing of invoices and receipts and matching of open items still run.
The owner rematch button and period-scoped actions keep their existing scope.

All supported expense types use a symmetric 60-day window. Through day three the usual
amount tolerance applies. Beyond that require exact amount, original currency and merchant
evidence. After day 30 only exact or learned names qualify automatically. Conflicting
known brands, incompatible trade labels and contradictory learned identities require review.
A missing name alone is neutral.

Only one occupied side can move. Require a same-business reciprocal pending automatic
link with both decision and event provenance, materially stronger supplier evidence,
exact amount, unique winner, eligible rows and no dismissal, unlink or protected expense.
Recheck the rows under locks and save the prior pair in the new auto event in the
same transaction. Skip legacy links with missing provenance, compound invoice/receipt
pairs, missing prior cache rows, manual decisions and ties. Partial source coverage
can therefore leave an old link for manual review.

## Verification
Synthetic only. No shared DB, cloud services or production access. The SQLite test
executes candidate joins with a DATEDIFF adapter. Entity locks and writes use test doubles.
Backend domain tier. ts-jest compiles affected services and callers. No release build.

From backend, final executable tree, exit 0, 214 passed in 9 suites, 0 skipped.
Node emitted its experimental SQLite warning.

    node_modules/.bin/jest --runInBand '/(evidence-window|evidence-rank|evidence-recommendations|merchant-score|matching|intake-matching|open-banking-retention|home-unlink|evidence-delta)\.spec\.ts$'

Before implementation the new evidence-window suite failed 8 cases on the base.
After implementation the replay test replaces 1,500 cache ids without discovery or
correction, then selects only the two changed payments. Both arrival orders, conflicts,
ties, stale and protected links and retry after failure are covered. git diff --check clean.
No server, demo, manual hold or main integration.

## Local main integration

Shmuel authorized integration of 8b53c9c3a on b4e3b830e. Integration commit
03e64969e passed the exact backend Jest command above, 214/214 tests in
9 suites in 52.254 s with the SQLite experimental warning. git diff --check
main HEAD passed. No frontend, access policy or external contract changes.
Main start-local.js --print-config, backend PORT and live listeners confirmed
4200 and 3000 with http://localhost:3000/ before integration.
The migration remains unapplied by this integration. No live MySQL, release
build, deployment or push. Manual main verification remains pending.
