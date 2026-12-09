## Purpose
Cross-cutting utilities used throughout reporting and transaction code: generic repository lookup, VAT/report-period date math, and the FX-rate (foreign currency → ILS) caching service. Distinct from the frontend `shared` directory.

## Key entities/files
- `shared.service.ts` (`SharedService`) — `getStartAndEndDate`; `getVATReportingDate`/`buildReportPeriodLabel`/`expandPeriodLabelsInRange`/`nextOpenPeriodLabels` (VAT period-label math shared by classification, reports and report-workflow); `convertStringToDateObject` (parses dd/MM/yyyy, yyyy-mm-dd, dd-mm-yyyy); `getParameters`/`getVatPercent` (annual tax parameters from `annual.params.json`); `getVatRateByYear` (yearly rates from `src/enum.ts` `VAT_RATES`, including 17% for 2020–2024); `getJournalEntryCurrentIndex`/`incrementJournalEntryIndex` (sequential journal-entry numbering backed by `SettingDocuments`).
- `fx-rate.entity.ts` (`FxRate`) — persistent cache row per `(date, currency)` of the Bank of Israel exchange rate to ILS, with `effectiveDate` recording the actual published day used (for weekend/holiday fallback).
- `fx-rate.service.ts` (`FxRateService`) — three-layer cache (in-memory → `fx_rate` DB table → Bank of Israel public API, walking back up to 7 days for weekends/holidays); exposes `getRate(date, currency)` and `convertToIls(amount, currency, date)`. Has a documented known limitation: BOI's `asOf` query param is ignored upstream, so historical accuracy isn't currently guaranteed.
- `shared.module.ts` — registers `Expense`/`Transactions`/`SettingDocuments`/`FxRate` repositories; exports `SharedService` and `FxRateService`.

## Main flows
- `getRate`/`convertToIls` — called at transaction sync and expense-entry time to stamp `ilsAmount`/`fxRateToIls` on non-ILS rows.
- `buildReportPeriodLabel`/`getVATReportingDate`/`expandPeriodLabelsInRange`/`nextOpenPeriodLabels` — central logic for stamping and querying `vatReportingDate` across transactions, reports, and report-workflow.
- `getJournalEntryCurrentIndex`/`incrementJournalEntryIndex` — sequential numbering consumed by bookkeeping when posting journal entries.
- `isRepresentedByAccountant` checks every ACTIVE delegation and verifies the
  delegate's persisted `ACCOUNTANT` role; expense authorization must not treat
  an unrelated/non-accountant delegation as representation.

## Related topics
Depends on: documents (`SettingDocuments`), delegation (`Delegation`), and users (`User`). Depended on by: nearly all reporting/transaction modules — reports, report-workflow, transactions, expenses, bookkeeping, documents.

## Israeli phone validation

`israeli-phone.ts` holds the one phone rule (`/^0(?:[23489]\d{7}|[57]\d{8})$/`,
digits only, empty allowed) and the `@IsIsraeliPhone()` decorator. Mirror of
`frontend/src/app/shared/israeli-phone.ts`; change both together. Add
`@IsNotEmpty()` for required phone fields.

## Opt-in performance diagnostics
performance-probe.ts uses AsyncLocalStorage to scope numeric {phase,ms} samples to an explicitly instrumented diagnostic operation. No payloads, credentials, model names, persistence, timers or startup connections. timed preserves work results/errors; observer exceptions cannot affect business work. Concurrent contexts are isolated. Nested or parallel span totals can exceed wall time and must not be reported as exclusive elapsed time.
