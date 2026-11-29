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
- Preserve display/accounting dates. Missing card valueDate must not suppress rows.
- Run focused normalization/dedup/alert tests and backend build; review full diff.

## Scope and boundaries

No DB/schema changes, provider calls, historical backfill, production operations,
main integration or push. Separate historical classification-overlay matching is
unchanged; this task fixes provider batch suppression and its alerts.

## Verification

- `npm ci --no-audit --no-fund`: 1171 packages installed independently; dependency deprecation warnings only. Ignored backend/.env copied and hash-verified without displaying secrets; tracked landing environment came from main.
- `npm test -- --runInBand --runTestsByPath src/transactions/utils/provider-transaction-dedup.util.spec.ts src/feezback/feezback-provider-dedup.spec.ts src/feezback/feezback.service.admin-date-range.spec.ts`: 3 suites, 25 tests passed (58.992 s), before the additional bank normalization case.
- `npm test -- --runInBand --runTestsByPath src/feezback/feezback-provider-dedup.spec.ts`: final affected spec, 4 tests passed (70.398 s). Other two suites' passing evidence reused; no full 26-test run on the final tree is claimed.
- `npm run build`: initial sandbox run failed with TS5033/EPERM output-directory writes; rerun with scoped write permission passed (exit 0). No compiler baseline failure observed.
- `git diff --check`: passed. Complete source/test/documentation changes reviewed.
- No full repository suite: change is restricted to provider comparison and its normalization/alert consumers. All financial fixtures are synthetic; no app boot or DB/provider access.

## Result and limitations

Card transactionDate previously preferred transactionDate, acceptorTransactionDateTime,
bookingDate, then valueDate; paymentDate was null. These mappings remain unchanged.
The comparison now receives valueDate independently, using UTC calendar-day precision.
Different installment dates/amounts/signs/currencies/merchants survive; exact duplicates
retain the existing canonical-ID preference. Original IDs remain required.
Schema/production/security impact: none. Accounting impact: prevents new valid
installments being suppressed; no historical recovery or accounting-date changes.
No main integration or remote push authorized/performed.
