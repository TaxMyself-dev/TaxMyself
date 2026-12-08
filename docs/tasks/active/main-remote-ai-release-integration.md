# Main / GitHub reconciliation before AI release

Date: 2026-12-02. Elazar explicitly authorized merging GitHub updates into local main,
resolving the conflict and running tests. No SQL execution; retain Anthropic.
The prior production-deployment request remains pending its prerequisites; this approval does not satisfy the separate personal-test/main-push gate.

## Inputs and resolution

Local main: `1f4f48c6f45bbb8e332a67013d55ba7648cfb4f4` (includes AI profiles).
GitHub main: `00038705cc7e954587cb4aa88c01d0e2b1e52118` (four remote commits).
The branches diverged by 17 local and 4 remote commits. Both histories are retained.
The sole conflict was independent appended sections in docs/redesign/cutover.sql:
local onboarding summaries and remote VAT-inclusive custom subscription pricing.
Both sections were preserved byte-for-byte; only the remote ten-line section was
added to the original local file. No historical migration was executed or altered.
The automatic My Account code merge preserves local diagnostics and remote cache rendering.

Main effective ports before integration: frontend 4200, backend 3000, API
http://localhost:3000/. Verified with `npm start -- --print-config` in frontend
and `npm run start:watch -- --print-config` in backend (synchronize false).
The existing ignored environments and untracked backend/journey-timings.local remain.
No package manifest/lock changes; existing independent dependencies were reused.

## Verification

Backend, process-only fixture environment AGENT_MODEL=gpt-6-luna,
DOCUMENT_AI_ANTHROPIC_MODEL=claude-sonnet-4-6,
DOCUMENT_AI_ANTHROPIC_MAX_OUTPUT_TOKENS=8192:

```powershell
node node_modules/jest/bin/jest.js --runInBand ai-quota agent-media-estimate document-ai ai-costs auto-classification.model.spec.ts link-policy.spec.ts documents-inbox-restore.spec.ts document-retry.service.spec.ts document-outcome.spec.ts document-recipient-extraction.spec.ts email-ai-outcome.spec.ts gmail-extraction-prompt.spec.ts protected-ai-boundary.spec.ts banking-flow-trace.spec.ts admin-pricing.spec.ts pricing-policy.spec.ts pricing.service.spec.ts billing-overdue-recovery.service.spec.ts --testPathIgnorePatterns=mysql
npm run build
node scripts/check-agent-build-context.cjs
```

Passed 456 tests / 34 suites (367.952s); Nest build exit 0; build-context 8 shared files.
All provider/payment/DB behavior is mocked; no actual SQL or paid provider calls.
Agent source is unchanged from the prior 24-test/typecheck/bundle and two-provider DEV
acceptance on 1f4f48c6. Those historical checks were not rerun or claimed as new results.

Frontend: NG_BUILD_MAX_WORKERS=2 for every invocation.

```powershell
npm test -- --watch=false --browsers=ChromeHeadless --progress=false --karma-config=karma.transaction-cache.conf.js --ts-config=tsconfig.transaction-cache.spec.json --include=src/app/interceptors/transaction-cache.interceptor.spec.ts --include=src/app/interceptors/transaction-cache-navigation.spec.ts --include=src/app/shared/auth/identity-session-storage.service.spec.ts --include=src/app/pages/transactions/transactions-disconnected.spec.ts --include=src/app/pages/my-account/my-account-profile-refresh.spec.ts --include=src/app/services/sync-status.reliability.spec.ts --include=src/app/components/generic-table/generic-table.component.spec.ts
npm test -- --watch=false --browsers=ChromeHeadless --progress=false --karma-config=karma.transaction-cache.conf.js --ts-config=tsconfig.transaction-cache.spec.json --include=src/app/services/sync-status.reliability.spec.ts
npm test -- --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.admin-subscription-pricing.spec.json --include=src/app/pages/billing/billing-plans.page.spec.ts --include=src/app/shared/admin-billing/subscriptions/billing-subscriptions*.spec.ts --include=src/app/shared/admin-billing/plans/billing-plans.component.spec.ts --include=src/app/services/admin-billing.pricing.spec.ts --include=src/app/components/input-text/input-text.component.spec.ts
npm run build -- --configuration production
```

The initial cache/table run disconnected Chrome under memory pressure (345 MB free).
The main dev watchers were temporarily stopped; unrelated worktrees were not stopped.
The repeat completed 79/82 with three failures: the polling fixture called a real
page method on an object missing its new trace method. The fixture now uses the real
MyAccountPage prototype and supplies trace signal dependencies. No assertions or
runtime code were weakened. Final affected-file rerun: 8/8 passed. The other six
specs passed 74 tests with unchanged inputs. This is mixed-run coverage of 82 tests,
not a claim of one complete final-revision 82-test run. Pricing/input suite: 40/40 passed.
Frontend production build passed, exit 0. Build at: 2026-12-02T20:39:09.599Z - Hash: f4a2df8e4257aa43 - Time: 366395ms.
Warnings include initial bundle 3.19 MB versus 2 MB warning budget, stylesheet
warning budgets and CommonJS optimization bailouts. No budget thresholds changed.
No errors; no claim that those warnings were newly introduced or measured on a baseline.

The complete merged diff, including remote billing and shared-table changes, was
reviewed. Artifact checks preserve both SQL sections, validate explicit qualified
DDL, resolve the three added Markdown links, and pass git diff --cached --check.
No full repository suite or new authenticated browser/manual acceptance was run.

## Schema prerequisite (prepared only)

Remote entity Subscription adds custom_monthly_price_including_vat_agorot:
nullable signed INT default NULL. CHECK ck_subscription_custom_gross_price requires
NULL or 0..100000000 with legacy custom_monthly_price_agorot NULL. No new index,
data conversion or backfill. Existing net overrides retain their basis.

Target keepintax-prod is verified from docs/operations/production-smoke.md.
No database connection or SQL query was made to inspect whether it already exists.
Existence/incompatibility must therefore be verified before deployment (and in DEV
before manual billing acceptance if its schema has not already been updated).
Prepared separate scripts, never executed:

- [Read-only preflight](../../../backend/scripts/migrations/2026-12-02_subscription_custom_gross_preflight.sql)
- [Additive apply](../../../backend/scripts/migrations/2026-12-02_subscription_custom_gross_apply.sql)
- [Read-only verify](../../../backend/scripts/migrations/2026-12-02_subscription_custom_gross_verify.sql)

Apply skips existing objects but does not validate compatibility or automatically
stop on incompatible existing definitions. Review preflight manually and stop if
different. Do not rerun the historical full cutover. Retain additive columns on
rollback; do not revert to a legacy reader without accounting for saved gross overrides.

## Production and delivery boundary

Read-only Cloud Run inspection: taxmys16elf-prod-ai-env-20261202, provider anthropic,
concurrency 4, dispatch tasks. No production setting/service/traffic/task/DB changed
during this integration. Main push still requires Elazar's personal test of the
current merged revision and his explicit push approval. Source deployment additionally
requires schema compatibility verification. SQL execution remains unapproved.


Local artifacts (outside Git) are main-remote-backend-tests.log,
main-remote-backend-build.log, main-remote-frontend-cache-tests.log (resource failure),
main-remote-frontend-cache-retry.log (fixture failures), main-remote-frontend-sync-final.log,
main-remote-frontend-pricing-tests.log and main-remote-frontend-production-build.log
in the chat workspace. They correspond to the reviewed merged executable tree;
subsequent task/documentation edits do not change those build/test inputs.
