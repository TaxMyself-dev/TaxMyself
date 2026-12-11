# Historical payment details

User requested the paid plan beneath every history amount and expandable saved
upgrade details. No commits authorized. Implemented in the canonical settings
subscription component and existing owner-authorized GET /billing/payments.

History enrichment batches canonical obligations and saved operational events,
scoped to the owner and matched to the payment's subscription/debt/attempt.
Deferred adjustments use ALLOCATE snapshots; immediately collected upgrades use
UPGRADE_RESERVED snapshots. No live-price/VAT recomputation. Recovery collections
retain ordinary periods alongside adjusted periods. Failed/refund rows do not
reuse the original charge's upgrade description. Missing legacy plan evidence
stays unknown instead of silently showing today's subscription plan.

The shared small text button opens a responsive RTL dialog; mobile has the same
action in the existing row menu. Existing document actions remain. Actual X and
Escape interactions are covered, not synthetic post-close notifications.

Pending deferred changes are shown only under next billing until payment occurs.
The demo's existing 41.30 NIS Business payment must not show its later unpaid
upgrade as though it had already been collected.

No schema, database writes, production/provider calls, billing calculations,
authorization policy, receipts or accounting changes. Read-only DTO fields are
additive. Existing uncommitted work is preserved; no commit/push/deploy.

Focused validation: backend historical evidence + payment-history consumer;
frontend history amount/detail and dialog interactions; Nest and Angular builds.

Results: 9 backend tests and 2 focused UI tests passed; Nest and Angular
production builds passed (existing Angular budget/CommonJS warnings remain).
The isolated UI runner required Node typings and a stub for the unrelated card
replacement dialog; the history dialog/buttons remained real for X/Escape tests.
No broad test suite. Main launch config checked: frontend 4200, backend 3000,
API http://localhost:3000/, synchronize=false. Twelve reviewed files copied with
baseline and SHA256 checks; no production access or Git mutations.
