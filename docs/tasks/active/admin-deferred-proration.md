# Administrator plan changes with deferred proration

- Owner: primary assistant; isolated candidate `.test-tmp/clean-hosted-checkout`.
- User authorization: administrator changes apply immediately with their prorated
  difference collected at the next renewal. Owner upgrades continue collecting
  immediately. Display the breakdown under the next charge.
- No commits, staging, push or deployment; user explicitly forbids commits.
- Base: b81230cf7ddd5cfe7fa384c8b04d0f04f255b66e. Preserve earlier local UI and
  protected-document diagnostics changes.

## Acceptance and implementation

- Immediate admin plan/permissions and explicit fixed price. No provider call or
  charge attempt from the admin form. Use saved old monthly terms, actual elapsed
  period duration, and integer-agorot rounding.
- Existing BillingEvent JSON ledger retains each transition. Renewal allocation
  and canonical debt reservation share the subscription lock/transaction. An
  allocation failure rolls back reservation; retry does not allocate again.
- Saved base renewal terms remain separate from one-time prior-period settlement,
  including later owner upgrades and overdue debt accrual.
- Signed credits carry forward when larger than the next charge. Fully covered
  periods advance locally, atomically consuming credit without provider/receipt.
- Admin list uses its existing batched event query; no per-row ledger query.
  Next-charge details show base price, unused old-plan credit, remaining new-plan
  cost and applied total. Unpaid adjustments are not labeled as payments.
- Existing user upgrade/downgrade and cancellation/refund policy is unchanged.
  Cancellation retains unallocated balances for review; it does not trigger a
  newly invented automatic charge or refund.

## Verification scope

Only changed billing domain/services and direct callers: proration math/ledger,
saved monthly terms, admin edits, owner upgrades, renewal/retry orchestration,
zero-price periods and subsequent debt accrual. Isolated admin component test.
Nest and Angular package builds required by QUALITY_GATES.md. No unrelated OCR,
bookkeeping or repository-wide test suites.

- 176 tests passed across the seven directly affected domain/service suites;
  three saved-monthly-terms tests also passed (179 backend tests total).
- 30 isolated admin component tests passed. Initial template compilation caught
  the generic table's scalar row contract; corrected by using a keyed computed
  breakdown map, preserving the shared table contract.
- Nest and Angular production builds passed. Angular hash d393dff843030c05;
  existing bundle/style budget and CommonJS warnings remain. One production
  build per package; Angular took 448682ms on this machine.
- Main local launch configs verified: backend 3000, frontend 4200, API
  http://localhost:3000/, synchronize=false. No port overrides were copied.
- SHA256 baseline check confirms the 24 intended main files have not changed
  since the task baseline. No unrelated local changes will be overwritten.
- Diff review/check passed with Windows CRLF handling. Copy is restricted to
  the 24 reviewed source, test and topic/task documentation files; verify exact
  source SHA256 after copying. Do not stage or commit.
- Completed: copied all 24 files into the main working tree and verified each
  SHA256 against the tested candidate. Main diff check passed. Earlier local
  changes remain present. No commit, staging, push, deployment or live charge.

## Impact

- No schema/data migration, database access, real payment, production access or
  new provider contract. Existing receipt and VAT policy are reused.
- No dependency changes. No changes to bookkeeping/journal/report implementation.
- Excess credit is retained for future renewal, not automatically refunded.
