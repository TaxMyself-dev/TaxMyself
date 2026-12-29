# Home evidence recommendations

Branch codex/evidence-ranking. Continues 73a80fbef over local main b1350d999.
See [date windows](evidence-window.md), [Home controls](evidence-ui.md) and
[installment dependencies](evidence-ranking.md). Apply
[evidence-decisions.sql](../../features/evidence-decisions.sql) after those
dependencies before starting the updated API. Equivalent DDL in cutover.sql.
No backfill or change to historical links. Rolling back the code can leave the
table intact. Do not automatically replay rejected matches with older code.

## Acceptance and behavior

Compare suppliers, amounts and dates together. Preserve business scope, first
installment and FX guards. Withhold close or recurring candidates. A file-only
intake sees competing documents of the business but can link only the file.
Review may look outside the selected period for competition. Its write scope
and export period are unchanged. The owner's sync can link across periods.
Later evidence never displaces a completed link. No new inbox processing.

GET home-beta/overview calculates ranked recommendations for open business
payments with a transaction ID, both banking and expenses enabled and direct
user access. No impersonation, delegated access or onboarding demo. Only
same-owner, same-business, pending, unlinked expense invoices and receipts
with a file are offered. Adjacent months can supply suggestions without
putting those files in the current export. A suggestion has no accounting
effect. Reads do not persist snapshots. Ignoring the suggestion leaves it
available as long as the source records remain eligible. Changed evidence,
payment cache expiry or a new manual supplier lesson can change the list.

POST home-beta/recommendation accepts businessNumber, transactionId,
documentId, token and decision (accept or dismiss). Dismissal requires a reason
(supplier, amount, date, installment, duplicate or other) and accepts an optional
note of up to 500 characters. Apply [the feedback upgrade](../../features/recommendation-feedback.sql)
after link-history.sql before enabling dismissal. The dismiss event records
user feedback separately from the system explanation. Repeated feedback can
require review as described in [link history](unlink-history.md).
The token detects stale
comparisons. Access, ownership, current state and match are checked separately
inside the normal authenticated scope and locked transaction. Accept creates
a reciprocal manual link used by merchant scoring. Dismiss suppresses just
that pair in Home, report matching and sync. Explicit manual selection remains
available. The pair table holds the last decision and explanation, without
raw supplier labels. No automatic expense approval or posting.

Offline audit-evidence.ts additionally returns unlinked document IDs and
candidate IDs. Supply optional dismissed pairs with transactionId and documentId.
No provider, DB or write mode. No network tests against production.

## Local verification

Run focused Nest Jest suites for intake matching, matching, evidence ranking,
confidence, Home overview/actions, recommendations, review scope and currency.
Use a disposable socket-only MySQL with INSTALLMENT_TEST_SOCKET for the
installment-evidence.mysql spec. It tests DDL replay, rollback, owner casing
and rejected pairs. See evidence-ui.md for ChromeHeadless command and checks.
Run npm run build in both packages for the HTTP contract change. Live services
and release/deployment verification remain separate.
