## Purpose

Presentation component for editing one report-review row. It exposes field
changes and save intent while the parent page owns persistence.

## Key entities/files

- `report-review-edit-dialog.component.ts` defines `ExpenseEditFieldValues`,
  inputs, field-change outputs and validation/display helpers.
- `.html` and `.scss` define regular/professional layouts.

## Main flows

- Licensed-business document edits include actual VAT, taxable base and exempt
  amount in source currency. They are independent from recognition percentages.
  Unknown components stay blank; zero is explicit. Inconsistent/partial splits
  disable saving with an inline error. Exempt-business VAT fields stay hidden.
  The review table adds no breakdown columns.
  The three document amount inputs use a dedicated full-width, three-column
  row on desktop, stacking on narrow screens. Keep this group independent of
  the two-column field pairs so actual VAT cannot wrap to a second desktop row.

- Desktop fields are grouped into stable pairs: date + amount/currency,
  category + subcategory, VAT + tax, document type + allocation number.
  Currency sits directly beside amount (ILS/USD/EUR); foreign-currency ILS
  conversion appears underneath, without shifting the following pairs. Existing
  other currency codes remain visible as disabled options, never coerced.
  Narrow screens stack the pairs; amount and currency remain together.
  Use one flat field grid with explicit row starts; do not nest pairs into
  separate grid cells. The browser layout regression checks actual field
  coordinates with and without VAT fields. Currency choices show ₪ / $ / €.

- `showVatFields=false` hides VAT recognition, allocation number and reporting
  period for exempt businesses. It changes presentation only; the parent keeps
  ownership of classification and accounting calculations.

- The embedded `DocumentFilePreviewComponent` loads a private document by
  `documentId` and `businessNumber` through the authenticated backend. No
  Google-browser login or public sharing is needed. Closing the dialog destroys
  the preview, cancels its request and releases its Blob URL.

- Optional routingNote renders the server's AI business-routing provenance as
  text in both archive approval and report-review edit details. Never render
  raw AI output as HTML or perform routing from this presentation component.

- Never call persistence APIs from this component. Emit changes to
  `ReportReviewPage`, which chooses document/transaction ownership and waits for
  the server before closing.
- Preserve separate original-currency/original-amount and ILS display values.
- Keep field visibility aligned with row kind and regular/professional mode.

## Related topics

- `frontend/src/app/pages/report-review/AGENTS.md`
- `backend/src/reports/AGENTS.md`
