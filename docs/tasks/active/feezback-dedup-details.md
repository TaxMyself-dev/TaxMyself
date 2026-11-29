# Feezback duplicate comparison details

- Status: `WORKER_COMPLETE`
- Task manager: Codex
- Worktree: TaxMyself-feezback-dedup-details
- Branch: codex/feezback-dedup-details
- Base commit: 8a184dcaad0fe783e217ff993b5a601fc2c031e4 (main = origin/main at inspection)

## Business outcome and acceptance criteria

- Preserve installments with distinct charge dates even when their purchase ID matches.
- Suppress provider variants only with identical source, original ID, charge day, signed amount, currency and merchant.
- Preserve existing canonical-ID choice and report the comparison date in operational alerts.
- Missing card valueDate must not suppress rows.
- User-approved extension: explicit card installments use valueDate as transactionDate for display, monthly filters and expense date at approval. Ordinary purchases retain purchase-date precedence. Invalid/missing charge dates retain the previous fallback.
- Run focused normalization/dedup/alert tests and backend build; review full diff.

## Scope and boundaries

No DB/schema changes, historical backfill, production writes,
main integration or push. Separate historical classification-overlay matching is
unchanged; this task fixes provider batch suppression, alerts and installment date mapping.
Read-only cached Feezback checks outside the app confirmed transactionDetails
values such as "תשלום 3 מתוך 10", shared purchase dates and distinct valueDates.
No real customer data is checked into Git.

## Verification

- `npm ci --no-audit --no-fund`: 1171 packages installed independently; dependency deprecation warnings only. Ignored backend/.env copied and hash-verified without displaying secrets; tracked landing environment came from main.
- `npm test -- --runInBand --runTestsByPath src/transactions/utils/provider-transaction-dedup.util.spec.ts src/feezback/feezback-provider-dedup.spec.ts src/feezback/feezback.service.admin-date-range.spec.ts`: 3 suites, 25 tests passed (58.992 s), before the additional bank normalization case.
- `npm test -- --runInBand --runTestsByPath src/feezback/feezback-provider-dedup.spec.ts`: final affected spec, 4 tests passed (70.398 s). Other two suites' passing evidence reused; no full 26-test run on the final tree is claimed.
- `npm run build`: initial sandbox run failed with TS5033/EPERM output-directory writes; rerun with scoped write permission passed (exit 0). No compiler baseline failure observed.
- `git diff --check`: passed. Complete source/test/documentation changes reviewed.
- No full repository suite: change is restricted to provider comparison and its normalization/alert consumers. All financial fixtures are synthetic; no app boot or DB/provider access.

## Result and limitations

Card transactionDate previously preferred transactionDate, acceptorTransactionDateTime,
bookingDate, then valueDate; paymentDate was null. Ordinary purchases retain that
precedence. Explicit installments (exact trimmed "תשלום N מתוך M", integers
1 <= N <= M and M > 1) prefer a valid valueDate. Without that proof or a valid
charge date, the existing precedence remains. paymentDate remains unchanged.
The comparison now receives valueDate independently, using UTC calendar-day precision.
Different installment dates/amounts/signs/currencies/merchants survive; exact duplicates
retain the existing canonical-ID preference. Original IDs remain required.
Schema/production-write/security impact: none. Accounting impact: prevents new valid
installments being suppressed and intentionally sets their date to the charge day,
including monthly filtering and expense creation/annual year on approval. Existing
approved expenses/journals and previously stamped VAT periods are not rewritten.
Previously cached rows acquire the new mapping only after a later successful pull;
missing historical installments need a separate scoped recovery.
No main integration or remote push authorized/performed.

## Installment-date extension verification

- Before the approval-boundary tests: same three-spec command above passed 36 tests / 3 suites (46.063 s); `npm run build` passed with scoped output-write permission. Runtime code has not changed since that passing build.
- Final `npm test -- --runInBand --runTestsByPath src/feezback/feezback-provider-dedup.spec.ts`: 16/16 passed (47.903 s), including cache/display, monthly-query column/parameters, approval date and annual year across a year boundary. DB repositories and journal creation were mocked; this is not a live DB or browser test. The two unchanged suites from the 36-test run remain valid; no combined 38-test final-tree run is claimed.
- `git diff --check` and full diff review passed. `npm run build` evidence above applies to the final runtime files; only tests/documentation changed afterward.
- Read review approval consumers too: ReportReviewService derives its default finalDate from cache.transactionDate; explicit manual date overrides keep their existing precedence. No approval logic, VAT-period stamps, accounting locks or tenant predicates were changed.
