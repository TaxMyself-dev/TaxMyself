## Purpose
Renders the profit-and-loss (P&L) report for a business/period: fetches income + categorized expenses from the backend, lets the user tweak income and apply the "עוסק זעיר" (small-trader) 30% flat deduction, and exports a server-rendered PDF.

## Key entities/files
- `pnl-report-journal.page.ts` — `PnLReportJournalPage`. Filter form (business + period via `app-filter-tab`), pre-flight review gate, report rendering, osek-zair toggle, mark-as-submitted, PDF export.
- `pnl-report-journal.service.ts` — `PnLReportJournalService`. HTTP calls: `GET reports/pnl-report-journal`, `GET reports/pnl-report-pdf` (blob), `PATCH expenses/add-file-to-expense`, `POST reports/mark-submitted`, `GET reports/submission-status`.
- `pnl-report-journal.page.html` / `.scss` — report layout, osek-zair checkbox, unconfirmed-expenses redirect dialog, loading states.
- `pnl-report-journal.module.ts` / `-routing.module.ts` — Angular module wiring (non-standalone page); imports `FilterTabComponent`, `PeriodSelectComponent`, `ButtonComponent`, PrimeNG Dialog/ConfirmDialog/Checkbox.

## Main flows
- Initial entry defaults to annual mode for the current calendar year. A return from report review still restores the explicit period carried in the query parameters.
- Select business + period (`app-filter-tab`) → `onSubmit` runs `reportReviewService.previewCheck` (cheap pending-docs/unconfirmed-expenses check) → either proceeds straight to the report or, on accept, navigates to the `/report-review` page (`returnTo: 'pnl-report'`). `ngOnInit` detects a `reviewed` query param on return and re-fetches the report for the carried-back business/period.
- Fallback legacy path: `getTransToConfirm` / `confirmTrans` against `TransactionsService` for confirming pending expense transactions before rendering the report (redirect-prompt dialog if the user cancels with items still pending).
- `getPnLReportData` fetches income/expenses and, in parallel, `getReportSubmissionStatus` to drive the "סמן כדווח" vs "הדוח הוגש" badge.
- "עוסק זעיר" checkbox (`onOsekZairToggle`) re-fetches the report so the backend recomputes the flat 30% deduction; manual income edits (`updateIncome`) recompute the same 30% locally to stay in sync without a re-fetch.
- `onMarkAsSubmitted` locks all transactions in the period (`reports/mark-submitted`) after a confirm dialog.
- `createPnlReportPDFfile` requests a pdfkit-rendered PDF from the backend (optionally with a manual income override) and downloads it via `FilesService`.

## Related topics

Represented owners may view and export the report without an approval error.
The pre-flight capability hides expense-confirmation and report-locking actions;
the accountant retains them through delegation.
- Backend: reports (pnl-report-journal, pnl-report-pdf, mark-submitted, submission-status endpoints), expenses (add-file-to-expense), transactions (confirm-to-expense flow via TransactionsService).
- Frontend pages: transactions (via `TransactionsService` for `getTransToConfirm`/`addTransToExpense`).
- Frontend pages: report-review (routed pre-flight review page, replaces the old in-page dialog).
- Frontend shared: filter-tab / period-select / button components.

## Focused integration verification

`pnl-report-defaults.spec.ts` exercises initialization with the annual default,
restoration of an explicit historical period and business after report review,
and clearing stale rendered results when the filter changes. The combined
`tsconfig.main-remote-reconcile.spec.json` also includes VAT defaults, queue
polling and the document-allocation tests; its Karma configuration uses port
9879 to avoid interfering with another worktree's test server.

## KT-128 — unlinked-owner estimates

The existing VAT and P&L pages resolve report mode before preview, OCR or
journal requests, including review-return links. Explicit self-management,
represented clients, delegates and administrators retain the regular flow.
External-accountant and undecided owners see a read-only document estimate.
Manual external income belongs only to this view and is cleared when the
filters change. Print uses the browser's print/PDF dialog with the estimate
label. Never persist the inputs or pass them into an official export.
The separate annual questionnaire is unchanged.
