# Realistic expense-review demo documents and unclassified payments

- Status: `VERIFIED` — main integration and push explicitly approved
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
- Source preparation was local; approved main integration is recorded below.
- Existing users require an explicit admin reset/recreation after deployment;
  no live account is reset by this source-only task.

## Combined delivery verification (2026-11-29)

User approved pushing the supplier correction and follow-up demo improvements.
Integrated with origin/main b2ce662ae6551fe73d9eaa7e5b616988e4d8afb5 without
conflicts. Four focused Jest suites passed, 33 tests total, in 311.938 seconds;
Nest build passed. This validates the actual combined backend tree, including
existing partner-demo behavior. No frontend source changed in this delivery.
Main effective local configuration remains frontend 4200 / backend 3000 / API
http://localhost:3000/. Diagram files and main outputs/ are preserved outside
the delivery. See recognized-suppliers-catalog.md for dependency/tool details
and the distinction between source delivery and the manual production data repair.
