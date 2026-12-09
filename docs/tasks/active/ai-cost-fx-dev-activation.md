# AI costs: 22:00 FX schedule and approved DEV schema

- Status: locally verified / DEV schema applied
- Base: 81b8e2caa29f557a2fd08caea0a995fae98d192d
- Branch: codex/ai-cost-analytics, existing feature worktree
- User explicitly approved the schedule update and DEV schema application. This is the authority for DEV DDL/data seed despite generic no-live-schema development instructions. No main integration/push/production access authorized or performed.

## Behavior

- FX updates start at 22:00 Asia/Jerusalem and retry completion at 23:00, 00:00, 01:00; no sleeping process or app automation.
- Finalized-day cutoff is applied to both scheduler and manual FX sync. No current-day rate is frozen before 22:00. Post-midnight retries target yesterday; summer/winter offsets tested.
- Provider/network or parse failure writes no guessed rate. Existing snapshots remain immutable. A successful historical series can use the last earlier publication on nonpublication days, with source/effective date retained.
- Repricing processes at most ten pages per attempt and reports remaining backlog.

## Verification

- Backend: `npx prettier --write src/ai-costs/ai-costs-fx.service.ts src/ai-costs/ai-costs-fx.spec.ts`.
- `npm test -- --runInBand ai-costs/ai-costs-fx.spec.ts ai-costs/ai-costs.spec.ts ai-costs/ai-cost-prices.spec.ts`: 3 suites / 22 tests passed, exit 0. Expected warning from simulated network-failure test. Includes cutoff, DST, midnight, early manual sync, and successful retry after failure.
- `npm run build`: exit 0. No frontend or agent change; prior evidence retained.
- `git diff --check`: passed.

## DEV application

- Standalone mysql2 connection only, no Nest bootstrap, background workers or paid providers. Credentials parsed from the ignored feature backend/.env without printing them.
- Guarded exact host/port/database allowlist plus SELECT DATABASE(): keepintax-dev, MySQL 8.0.37-google.
- Preflight: all four ai_cost_* tables absent.
- Executed unchanged reviewed `backend/scripts/migrations/2026-11-29_ai_costs.sql`, then `2026-11-29_ai_cost_prices.sql`.
- Verified four tables with expected column counts (events 21, prices 6, FX 4, bills 8) and 18 dated price rows. Events, FX and bills remain empty. No historical import was executed.
- Did not alter application .env, tracking flags, existing application tables or data. No deployment/restart: the new scheduler code remains in the feature branch and will run when that version is activated. Schema readiness alone does not enable collection.
- Exact execution helper remains outside Git in the local task workspace; it cannot target production and contains no embedded credentials.

## Delivery

Local feature commit only; worktree retained. No merge to main, remote push or production operation.
