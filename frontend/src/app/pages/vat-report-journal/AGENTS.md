## Purpose
Renders and manages the periodic VAT ("מע\"מ") report: fetches VAT figures for a business/period, lets the user attach supporting files to expense line items, mark the report as submitted, and export a PDF.

## Key entities/files
- `vat-report-journal.page.ts` — `VatReportJournalPage`. VAT-eligible business resolution, filter form (eligible business + period), pre-flight review gate (same pattern as P&L), per-expense file attach/preview/delete, VAT report rendering, mark-as-submitted, PDF export.
- `vat-report-journal.service.ts` — `VatReportJournalService`. HTTP calls: `GET reports/vat-report-journal`, `GET reports/vat-report-pdf` (blob), `PATCH expenses/add-file-to-expense`, `PATCH expenses/delete-file-from-expense/:id`, `POST reports/mark-submitted`, `GET reports/submission-status`.
- `vat-report-journal.page.html` / `.scss` — report layout, expense table with file column, confirm dialogs.
- `vat-report-journal.module.ts` / `-routing.module.ts` — Angular module wiring; imports `FilterTabComponent`, `PeriodSelectComponent`, `GenericTableComponent`, `ButtonComponent`, PrimeNG Dialog/ConfirmDialog.

## Main flows

- The expense table uses unified `actions` and opts into automatic attachment
  via `fileAttachmentEnabled`. Its desktop and mobile lists share stored-file
  and permission predicates. Only manual-file replacement declares
  `execution: 'fileInput'`; replace/delete require file editing. The stable
  input receives the selected row explicitly. Replacement owns its upload and
  completes the change listener on native picker cancel; the table emits
  `fileChange` only for attachment, avoiding duplicate uploads.
- On entry, the page uses the shared `BusinessType` + `VATReportingType` eligibility rule over the effective user's businesses. Zero eligible businesses produces a warning and returns to `/reports`; one is selected automatically with no business filter; multiple render a selector containing eligible businesses only.
- The initial period keeps the selected business's configured VAT cadence and targets the most recently completed period. For a bimonthly business opened in November or December this is September-October; January/February correctly rolls back to November-December of the preceding year.
- Select business + period → `onSubmit` revalidates the selected number against the eligible list, then runs `reportReviewService.previewCheck` → proceeds directly or, when there are pending docs/unconfirmed expenses, prompts the user and (on accept) navigates to the `/report-review` page (`returnTo: 'vat-report'`), same pre-flight pattern as pnl-report-journal. Both review entry paths carry the selected filter controls. `ngOnInit` detects a `reviewed` query param on return, revalidates its business number, restores the visible period controls, and re-fetches the report for that same business/period.
- Legacy fallback: `getTransToConfirm`/`confirmTrans` via `TransactionsService` to confirm pending expense transactions before the report renders.
- `getVatReportData` / `getDataTable` fetch the VAT figures and the expense line-item table; `getReportSubmissionStatus` runs alongside to drive the submitted-state badge.
- Per-row file handling supports both attachment stores. A manual upload in `expense.file` keeps the legacy preview/download/replace/delete flow and takes precedence if both links exist. A Drive/OCR expense with `sourceDocumentId` is also rendered as attached and is previewed/downloaded through the authenticated expense source-document endpoint; the attach control appears only when neither path exists. Drive source-document replacement/deletion is not performed from this report.
- `onMarkAsSubmitted` locks all transactions in the period after a confirm dialog (`reports/mark-submitted`).
- `exportToPdf` requests the pdfkit-rendered VAT report PDF (with expense breakdown) and downloads it via `FilesService`.

## Related topics

Represented owners retain report viewing, PDF export, and file preview/download.
File mutations, expense confirmation, and report locking are hidden and are
independently rejected by the backend.
- Backend: reports (vat-report-journal, vat-report-pdf, mark-submitted, submission-status), expenses (add-file-to-expense, delete-file-from-expense), transactions.
- Frontend pages: transactions (via `TransactionsService`), pnl-report-journal (near-identical review/submit/PDF pattern — likely worth keeping in sync), report-review (routed pre-flight review page, replaces the old in-page dialog).
- Frontend shared: filter-tab / period-select / generic-table / button components.

## KT-128 — unlinked-owner estimates

The existing VAT and P&L pages resolve report mode before preview, OCR or
journal requests, including review-return links. Explicit self-management,
represented clients, delegates and administrators retain the regular flow.
External-accountant and undecided owners see a read-only document estimate.
Manual external income belongs only to this view and is cleared when the
filters change. Print uses the browser's print/PDF dialog with the estimate
label. Never persist the inputs or pass them into an official export.
The separate annual questionnaire is unchanged.
