# Document link events and owner-scoped corrections

Worker unlink-history, base d920f7498. Apply [the additive migration](../../features/link-history.sql)
before rolling out the matching changes. It is safe to repeat. No history backfill.
The integration manager owns cutover.sql and application call sites.

Link creation, unlink and undo append events in the same transaction as the
reciprocal pointers, while holding both source locks. An unlink records the
previous match type, required reason and optional note. A legacy link without
an original score keeps that field null. Each payment and document has an
indexed event stream. Automatic matching checks the latest link event for the exact owner,
transaction and document under lock, using the existing link_pair index.
An unresolved unlink blocks only that pair. Other candidates remain eligible,
and linking either side elsewhere does not clear the original veto. The current pair decision independently
suppresses the specific rejected pair. Undo requires its scoped single-use
token, latest event on both sides and ten seconds or less on the MySQL clock.
A successful undo appends another event. Never delete the original event.

The previous reciprocal manual-link check still excludes deleted, rejected,
out-of-scope or ambiguous lessons. A new manual link also stores scoped
fingerprints for the two normalized labels. When the financial cache rotates,
a still-active reciprocal manual link can reuse those fingerprints while
the supplier is unchanged. No raw merchant label, statement amount, payment
date, bank payload or plaintext undo token is copied. Treat IDs, fingerprints
and user-entered notes as private data. Notes are never scored or logged here.

Dismissal and unlink feedback count together. A dismissal does not alter link
pointers or replace the last link event used to check undo eligibility.
Do not change global aliases on a rejection. At least two distinct documents
with the same supplier, merchant and reason in the same business are needed
to request review of a similar future match. Supplier mismatches request
review of that name pair. Amount and date feedback apply only to nonzero
gaps in that dimension. Installment feedback applies only to installment
purchases. Duplicate and other reasons stay pair-specific. An undo or explicit
relink of that pair revokes its negative signal. These holds never increase
confidence, erase a positive lesson, or create accounting entries.

The isolated Jest checks use merchant-score.spec.ts (SQLite) and
link-history.spec.ts (a disposable socket-only MySQL database, with an
explicit datadir guard). Run with INSTALLMENT_TEST_SOCKET set to the local
fixture socket after pool sync. No production DB, provider or Drive access.
