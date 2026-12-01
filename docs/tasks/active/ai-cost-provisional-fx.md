# Provisional ILS cost estimates

User authorized implementation on 2026-12-01 after requesting a verified rate
and manual SQL first. Continued existing isolated cost analytics branch from
current clean local main dfe299f6. No main integration or push authorized.

## Acceptance and implementation

- Show useful ILS amounts during the day from the last saved observation.
- Explicitly distinguish provisional amounts from frozen daily snapshots.
- Never mutate frozen history, guess unknown usage/price, use future FX, or run
  network requests per cost event. Limit fallback observation age to seven days.
- Existing nightly exact-date finalization continues without schema changes.
- Apply the same projection to all report groupings and paged events, keeping
  trusted owner/environment filters and repeatable-read consistency.
- Dashboard labels provisional totals, groups, event amounts and averages;
  event details expose the rate and source date used for the estimate.

## Rate lookup and database boundaries

BOI USD page checked on 2026-12-01 showed 3.3150, publication 2026-11-30:
https://www.boi.org.il/roles/markets/exchangerates/usdollar/
Provided INSERT-if-absent SQL for the publication day to the user. It was NOT
executed by this task. No claim that this is a live market quote or today's
published rate. No production/shared DB/schema write or paid AI call.

Automated MySQL verification uses only disposable ai_cost_test on fixed loopback
33419, never dotenv or a shared database. Tests exercise the actual report SQL,
estimate-to-final repricing, immutable snapshots, stale/future observations,
missing USD cost and group consistency.

## Verification

- Backend `$env:AI_COST_MYSQL_TEST_PORT='33419'; npm test -- --runInBand ai-costs`:
  exit 0, 6 suites/41 tests passed, including all 10 MySQL tests (8 existing plus
  2 new estimate/finalization and stale/future/missing-data cases). MySQL 8.4.13,
  fixed loopback database ai_cost_test; actual service SQL/DECIMAL executed.
- Frontend `npm test -- --watch=false --browsers=ChromeHeadless --karma-config=karma.ai-costs.cjs --ts-config=tsconfig.ai-costs.spec.json --include=src/app/pages/admin-panel/admin-ai-costs.component.spec.ts`:
  exit 0, 13/13 passed. Existing shared reactive-form disabled-binding warnings
  and Chrome launcher shutdown warning do not fail the run.
- Backend `npm run build`: exit 0 on final executable sources.
- Frontend `$env:NODE_OPTIONS='--max-old-space-size=6144'; npm run build -- --configuration production`:
  exit 0, hash 5d0e70edc5911258, 268 seconds. Nonfatal 3.18 MB initial bundle
  budget, stylesheet, unused import and CommonJS warnings remain.
- `git diff --check`: passed; local Markdown file targets in changed docs checked.
- Verified and removed only this task's disposable container kt-ai-fx-20261201
  and anonymous volumes after all MySQL tests completed. Other Docker services
  retained. No shared DB operations during implementation/verification.
- Full application suites/paid evals are unnecessary for this isolated report/UI
  projection. Agent transport and schema are unchanged.
- Pre-existing backend/journey-timings.local remains excluded and untouched.
