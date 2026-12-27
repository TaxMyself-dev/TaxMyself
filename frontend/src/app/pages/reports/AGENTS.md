## Purpose
Landing/hub page listing the available report types (VAT, P&L, advance income tax, uniform file, depreciation, ledger) as navigable cards; gates navigation through access control for feature-flagged reports.

## Key entities/files
- `reports.page.ts` — `ReportsPage`. The report-card list is derived reactively from the effective user's businesses. The VAT card is omitted unless at least one business has both a VAT-registered `BusinessType` and a reporting `VATReportingType`. `onReportCardClick` navigates directly for ungated items, or checks `AccessHandlerService.handleRouteAccess(appRoute)` first for gated ones.
- `reports.page.html` — renders `app-card-navigate` per item inside a grid.
- `reports.module.ts` / `reports-routing.module.ts` — Angular module wiring; imports `CardNavigateComponent`.

## Main flows
- Render eligible report-type cards → on click, either navigate straight to the route (annual report currently commented out / hidden) or run an access check (`AccessHandlerService`) before navigating for VAT / P&L / advance-tax / uniform-file routes. VAT visibility follows the shared canonical eligibility helper and therefore tracks delegated accountant/admin client context through `GenericService`'s effective business list.

## Related topics
- Frontend pages: vat-report-journal, pnl-report-journal, advance-income-tax-report, uniform-file, depreciation-report, ledger-report (all reached via card navigation; not imported, only routed to).
- Frontend shared: card-navigate component; `AccessHandlerService` / `AppRoute` from shared access-control.
- Note: this is a thin navigation hub, not a report itself — little logic beyond routing + access gating.

## Side-panel layout

The page wrapper uses its parent's available width (100%), not viewport width
(100vw), so opening or resizing the AI side panel reflows the page inside the
routed content area. This is a presentation invariant; accounting, data and
authorization behavior are unchanged.

## KT-131 — DocumentEstimateComponent

VAT and P&L pages use this component only for estimate responses. Show a single
temporary pre-VAT external amount. Clear it on input changes or by deleting the
value. Show system and combined income only when there is income evidence,
including zero-VAT income and offsetting credits. Preserve issued VAT and add
only VAT on the taxable external amount at the returned period rate. If the
rate is absent or ambiguous, block the adjusted result and print until cleared.
P&L uses the combined amount for the existing flat deduction option.
Print the entered amount as text with the estimate label via window.print().
Never send the amount to a service or store it across report contexts.
