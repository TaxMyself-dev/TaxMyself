# Matching evidence and installment payments

Local feature branch codex/evidence-ranking, based on d4df010df. Review the
[card adapter](card-schedule.md), [supplier rules](merchant-score.md) and
[automatic transfers](evidence-routing.md) together with this change.

## Deployment prerequisites

Apply [cache columns](../../features/card-schedule.sql) and then
[series membership](../../features/installment-evidence.sql) before starting
the updated backend. New installations also have the DDL in cutover.sql.
These additions do not repair old records. A rollback can leave them in place.
No production data changes are part of the local task.

## Rules and limitations

Intake keeps the existing preference for recognized transactions of the same
business. Within a tier use the original currency match where applicable, then
strong supplier evidence, closest amount and day. Phonetic hints break only
remaining ties. Unknown names incur no penalty. Within three days ordinary ILS matches allow one shekel. See [extended windows](evidence-window.md) and [user decisions](evidence-recommendations.md). Ties stay open. Competing documents in a batch are
checked before linking. Separate uploads cannot anticipate a future document.
Automatic transfers require verified ownership and movable files. A policy
is never reclassified as a receipt merely because an amount is present.

For installments, match a qualifying full document to position one by purchase
day (document-type window), exact original amount and currency. Cashflow uses
each charge. A series digest includes source, purchase day, normalized merchant,
original total and currency, count and optional provider series key. Membership
persists beyond cache rotation. Duplicate positions disable projection. Missing
source or changing provider keys may leave later payments without shared evidence.
Indistinguishable purchases with disjoint observed positions and no provider key
cannot be reliably distinguished. An active reciprocal first link and matching
business are required. Later payments reference it in Home and are suppressed
from duplicate review. Unlinking invalidates projected references. No synthetic
future payments are created. A missing first payment requires review.

## Offline inspection

From backend run
`node_modules/.bin/ts-node -r tsconfig-paths/register scripts/audit-evidence.ts /path/to/snapshot.json`.
Supply a verified single-owner JSON object matching AuditSnapshot in
src/reports/evidence-audit.ts. Use a complete set of candidates. Include notes
only where needed for parsing. Output is review-only, with IDs and reasons.
It cannot infer missing provider dates or replay learned mappings from the DB.
Keep snapshots private. No write, fetch or automatic historical relink mode exists.

## Verification

Use npm run build and the backend Jest suites for matching, intake, transfer,
Home, review, email, document linking, retention, source association, provider
deduplication and date parsing. Run installment-evidence.mysql.spec.ts only
with INSTALLMENT_TEST_SOCKET pointing to a disposable local MySQL server.
The suite rewrites its own fixture tables and validates repeated DDL, cache
rotation, new payments, ownership, unlinking and duplicate positions.
External Drive operations use mocks. No live mailbox, provider or production access.
