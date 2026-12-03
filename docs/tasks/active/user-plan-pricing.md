# Unified personal subscription prices per plan

- Status: `INTEGRATED`
- Task manager: Codex; no delegated workers.
- Worktree: `C:/Users/user/Keepintax/TaxMyself-user-plan-pricing`
- Branch: `codex/user-plan-pricing`
- Initial base: `28771ea5`; first feature commit: `00e7569d`.
- Continuation: owner explicitly requested unification, development DB migration,
  verification and exact production instructions on 2026-12-03.

## Business outcome and acceptance

- [x] One personal-pricing source, `customPlanPrices`, keyed by target plan.
- [x] Preserve exact integer agorot, INCLUSIVE/EXCLUSIVE VAT basis and inclusive Jerusalem dates.
- [x] Target plans without an active override use existing LIVE/FROZEN prices and discounts.
- [x] Multiple plans, zero prices, return to a plan and date expiry are covered.
- [x] Remove global-mode API/UI and all four legacy entity fields.
- [x] Preserve admin authorization, row lock, audit, payment/enrollment guards and quote freshness.
- [x] Back up and migrate keepintax-dev; compare every surviving subscription field.
- [x] Prepare explicit production steps, verified backups, stop conditions and recovery.

## Development DB execution

Target verified by SELECT DATABASE(): `keepintax-dev`; MySQL `8.0.37-google`.
There were 50 subscriptions and zero legacy custom prices/date windows; only one
subscription has a current plan. No production connection, provider call, Nest
bootstrap, synchronize, main integration, push or deployment was performed.
No local servers were listening on checked 3000/3001/4200/4201 ports.

From backend, exact successful mutation commands:

```sh
node scripts/unify-subscription-plan-prices.cjs --apply --database keepintax-dev --backup-dir C:\Users\user\Keepintax\.private-backups\subscription-plan-prices-dev-2026-12-03 --maintenance-confirmed
node scripts/unify-subscription-plan-prices.cjs --contract --database keepintax-dev --backup C:\Users\user\Keepintax\.private-backups\subscription-plan-prices-dev-2026-12-03\subscription-plan-prices-2026-12-03T08-42-39-462Z.json --maintenance-confirmed
node scripts/unify-subscription-plan-prices.cjs --inspect --database keepintax-dev
```

The first apply connection ended ECONNRESET. A read-only inspection proved no
new column or backup had been created before retry. The subsequent apply and
contract each returned verified=true, rowsCompared=50. The target JSON contains
[] for all existing subscriptions. Four old columns and three dependent checks
were removed; all other values including updated_at matched the source snapshot.
Final inspect returned legacyColumns=[], hasTarget=true and zero personal prices.
The final runner also rejects unexpected triggers, non-MySQL-8 and changed column
types; final inspect after adding these guards passed.

Private backup directory is the --backup-dir above. Verified source snapshot:
`subscription-plan-prices-2026-12-03T08-42-39-462Z.json` plus `.sha256`.
Before-contraction snapshot: `before-contract-1796287383290.json` plus SHA-256
and `before-contract-1796287383290.json.restore-legacy.sql`. None is in Git.

## Automated verification and exact results

Affected backend service/domain tier and frontend component/API tier; no full
repository-wide suite. Commands are from backend unless specified otherwise.

- `node --test scripts/unify-subscription-plan-prices.test.cjs`: 20/20 passed.
  Covers net/gross/zero/date preservation, first-feature JSON conversion,
  idempotent backfill, fail-closed invalid/conflicting/unassigned terms and redacted assertion failures.
- `node -r ts-node/register/transpile-only -r tsconfig-paths/register scripts/qa/rehearse-subscription-plan-prices-dev.cjs`:
  real keepintax-dev TEMPORARY TABLE only; 7 synthetic rows, 56 price comparisons,
  every unrelated field unchanged, legacy-column contraction verified. Connection
  closure removes the table. No real subscription fixtures were inserted.
- `node -r ts-node/register/transpile-only -r tsconfig-paths/register scripts/qa/verify-subscription-plan-prices-dev.cjs C:\Users\user\Keepintax\.private-backups\subscription-plan-prices-dev-2026-12-03\subscription-plan-prices-2026-12-03T08-42-39-462Z.json`:
  read-only independent comparison to the old resolver loaded in memory from
  Git commit 00e7569d. All 50 rows match other fields; one assigned plan, two
  business types x four dates = 8 live-data price comparisons, zero differences.
- `npm test -- --runInBand pricing-policy.spec.ts admin-pricing.spec.ts billing-catalog-pricing.spec.ts zero-price-period.spec.ts billing-overdue-recovery.service.spec.ts`:
  initial unified run 62/63 passed; one debt-quote expectation was mistakenly
  converted to the new personal-price entry shape. Reviewed and restored the
  unchanged debt-quote contract, without changing production code.
- `npm test -- --runInBand admin-pricing.spec.ts`: final 28/28 passed.
  Reuse the unchanged four other suites' 35 passing tests. This is 63 passing
  tests across focused runs, not a single all-green final 63-test invocation.
- `npm run build`: backend passed after final executable backend edits.
- From frontend: `npm test -- --watch=false --browsers=ChromeHeadless --progress=false --karma-config=karma.admin-subscription-pricing.cjs --ts-config=tsconfig.admin-subscription-pricing.spec.json --include=src/app/shared/admin-billing/subscriptions/billing-subscriptions.component.spec.ts --include=src/app/services/admin-billing.pricing.spec.ts`:
  19/19 passed in Chrome Headless 158, including net/date round-trip and saved
  per-plan amount preservation and stable comparison despite MySQL JSON key order.
- From frontend: `npm run build -- --configuration production --progress=false`:
  passed, initial bundle 3.19 MB. Warnings reference unrelated component CSS budgets,
  unused imports, CommonJS packages and the initial warning budget. No baseline
  rebuild was run to label these proven baseline warnings.
- `git diff --check` and final `git show --check` are required before handoff.
  Search found no executable backend/frontend references to removed price fields.

No snapshot updates or remaining selected-test failures. No authenticated manual
browser test or hosted-dev deployment was performed. Test mocks cover admin
transactions; the rehearsal, migration and independent check use actual MySQL.
The contracted dev DB requires the new feature backend; old main binaries are
incompatible until separately approved integration/deployment.

## Schema, security, accounting and external impact

Add one JSON column; backfill plan-scoped terms; remove the four old columns and
three checks. Price validation moves to nested DTO/service/migration validation.
The migration backs up full subscriptions and schema with checksums, table locks
writes, preserves updated_at, compares all values and separates additive and
contract phases. The contract phase requires unchanged data since the saved
snapshot, so production writers must remain paused until completion.
No invoice, obligation, attempt, payment event, plan, discount or accounting data
is written. Frozen obligations and approved terms retain original amounts.
The API contract changes; backend/frontend must release together. Old quotes
must refresh. Production rollout and main/push approval gates remain binding.

Documentation: [feature guide](../../features/admin-subscription-pricing.md),
[Hebrew production runbook](../../features/subscription-plan-prices-migration.md),
nearest billing/admin-billing AGENTS. The obsolete additive-only SQL was removed
so the phased runner is the sole supported migration entry point.

## Integration

Initial feature delivery stopped before main integration. The separately approved
local integration and cleanup are recorded below; origin/main remains unchanged.

## Approved local main integration — 2026-12-03

Elazar explicitly requested local main integration. Before the fast-forward,
main was clean at 28771ea5 and matched origin/main after fetch. The clean feature
head 333d5fb9 was a direct descendant. codex/integration was first fast-forwarded
to current main, then to the feature, and main was fast-forwarded to 333d5fb9.
No conflicts, executable follow-up edits, push, deployment or database mutation.

Effective main launch configuration was verified using:
`node frontend/scripts/start-local.js --print-config` and
`node backend/scripts/start-watch.js --print-config`, with frontend serve
configuration, local API and whitelisted process/environment overrides inspected.
Frontend=4200, backend=3000, API=http://localhost:3000/; synchronize=false,
no ignored main port override and no conflicting server listener.

Integrated-tree commands (same selectors as above) ran in the main checkout:
63/63 backend Jest tests passed in one complete run; 20/20 migration unit tests
passed; 19/19 frontend Chrome tests passed; backend Nest build passed.
Angular production build passed: hash 71e4b423084be5c1, 221399 ms, initial bundle
3.19 MB. Warnings concern CSS/initial budgets, CommonJS and unused imports.
All checks ran on main executable revision 333d5fb9; only delivery documentation
changed afterwards, so passing executable evidence was reused.
No production or development DB command was rerun for this integration.

Worktree cleanup was authorized by the standing post-integration cleanup rule.
Four ignored local files (backend/.env and three frontend build logs) were copied
to C:/Users/user/Keepintax/.private-backups/user-plan-pricing-worktree-20261203,
with individual SHA-256 comparison and a private manifest. Dependencies/build
caches are disposable; no tracked or untracked work was present. The slow full
cache-size inventory was stopped to avoid unnecessary recursive filesystem work.
Worktree removed with `git worktree remove` without force after HEAD 333d5fb9,
branch codex/user-plan-pricing, clean status, main ancestry and no active server
were rechecked. Directory absence was confirmed; branch and commits retained.
Approximate free-space gain: 2.84 GiB (volume free-space delta).
Private cleanup-result.json records before/after bytes and the verified identities.
Manual testing of current local main and explicit main-push approval remain pending.
