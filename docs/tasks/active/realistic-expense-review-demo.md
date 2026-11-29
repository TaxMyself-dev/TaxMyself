# Realistic expense-review demo documents and unclassified payments

- Status: `WORKER_COMPLETE`
- Manager: current user-directed chat; no workers
- Worktree/branch: eharel-branch-1
- Base: 75e12d3d (recognized supplier catalog fix)

## Acceptance criteria

- Six unclassified cache-only bank payments per business in the banking couple
  profile, spread through January, June and November 2026. No slim classification
  or document is invented for those rows; the normal dashboard can classify them.
- Realistic source PDFs with supplier/customer, number/date, line items, net/VAT/
  gross totals, currency and payment state; clearly marked synthetic throughout.
- USD/EUR software receipts with zero Israeli VAT, domestic tax invoices and
  combined tax-invoice/receipts, including a mixed-VAT grocery example.
- PDF and simulated extraction amounts use the same cent-based source calculation.
  Exempt buyers still receive supplier VAT on documents; their recognition stays zero.
- Preserve deliberate missing evidence, extraction errors, duplicates and private/
  rejected rows. Documents-only users have no bank graph. No real provider calls,
  production access, schema changes, historical data rewrites or automatic reset.

## Verification

- Focused fixture/PDF/profile tests: 3 Jest suites, 24 tests passed (62.492s,
  exit 0). First PDF parsing test run failed because legacy pdf.js checks typed
  array identity across Jest VM realms; passing a VM-local Uint8Array corrected
  the test boundary. Production PDF output was readable by Poppler and pypdf.
- Nest build passed, exit 0. No frontend code changed; frontend checks not applicable.
- Generated five representative PDFs (computer, USD/EUR receipts, unpaid invoice,
  mixed VAT), extracted their text and confirmed one page each. Rendered computer,
  EUR and mixed-VAT documents with Poppler and visually inspected for clipping,
  alignment, legibility and correct totals. All passed. Generated artifacts are
  isolated under ignored .test-tmp/demo-review, not committed.
- `git diff --check` passed. No database or live Drive/Firebase/provider calls.
- Source-only local commit; main integration/deployment not performed by this task.
- Existing users require an explicit admin reset/recreation after deployment;
  no live account is reset by this source-only task.
