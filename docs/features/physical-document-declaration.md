# Physical evidence in expense review

The simple regular review uses a gold bank-building icon for transaction-backed
rows and a gray file icon for documents. Document type is shown under the supplier.
A missing digital file stays labeled `ללא מסמך` in red with an upload action.
The `יש ברשותי מסמך פיזי` checkbox is reversible before approval and persists
across preview reloads. Its acknowledged value changes the status to a green
circled check only when classification is also ready; permission rules still
control approval. Missing classification/mapping/amount and extraction issues
use a red warning triangle with an explanatory tooltip. A missing document keeps
the orange circled exclamation. Server-reported failures/conflicts also appear in
the status tooltip, without blocking explicit retry actions. Recognized totals wait for
classification instead of displaying zero percentages for an unclassified row.

Documents-only mode uses the backend's existing `user.hasOpenBanking` decision;
no bank matching/physical-evidence controls are shown. Exempt businesses hide VAT
and reporting period in both column sets and related review edit fields.
Invoice/payment chains and invoice-versus-receipt completeness rules are outside
this change.

## Persistence and deployment

- `slim_transactions.hasPhysicalDocument`: boolean, default false.
- `expense.hasPhysicalDocumentSnapshot`: boolean, default false; set true only
  during the physical-evidence review approval transaction.
- No change to `full_transactions_cache`, file URLs or document identifiers.
- Apply the two statements in `physical-document-declaration.sql` once before
  the updated backend starts. The statements are also appended to cutover.sql;
  do not execute the historical cumulative cutover script for this addition.
- Dev only: `node backend/scripts/physical-document-schema.cjs --database=keepintax-dev --apply`.
  The guarded runner skips existing matching columns and verifies both definitions.
  `--check` is read-only. Applied and verified on keepintax-dev; production unchanged.

The PATCH endpoint validates strict boolean input and authenticates/scopes the
write. A row lock serializes declaration changes and approval. Approved, locked,
digitally linked or foreign transactions cannot have this declaration changed.
Approval rereads the flag under the lock, so a stale screen cannot approve after
another request cleared it. Expense snapshot and slim/cache confirmation share
the expense creation transaction.

## Verification

Backend review tests cover toggle round-trip, ownership/locking restrictions,
non-boolean rejection, stale approval, preview propagation and expense snapshots.
The SQL-generation regression verifies classification upserts omit the declaration
from their update clause. Frontend tests cover approval eligibility, failed/late
saves, documents-only mode and exempt-aware column caching.
