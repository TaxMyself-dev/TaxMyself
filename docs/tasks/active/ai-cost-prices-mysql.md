# AI price configuration and isolated MySQL verification

- Status: verified locally; no main integration or push
- Branch: codex/ai-cost-analytics, existing feature worktree
- Base commit: 23aa21dcd7eb969cb0801501981054a43263ff76
- User explicitly authorized price configuration, cache costs and isolated MySQL schema/testing; this overrides development schema restrictions only for the disposable test database.

## Changes

- Verified and seeded 18 dated Standard/global price rows (GPT-6 Luna short/long context + 30m/12h writes, GPT-4.1 mini, Claude Sonnet 4.6 + 5m/1h writes). No historical prices inferred and no account discounts invented. Soniox uses provider-reported cost.
- Fixed OpenAI inclusive input partitioning: subtract cache reads AND writes; preserve provider TTL details; select Luna long-context keys above 272,000 input tokens. Reasoning remains included once in output.
- Propagated Anthropic explicit one-hour cache writes without charging them again as five-minute writes.
- Added a fixed-loopback, opt-in MySQL test harness with no dotenv/shared DATABASE_URL support.

## Isolated MySQL check

- Disposable Docker mysql:8.4, actual server 8.4.13; database ai_cost_test; dedicated network kt-ai-cost-verify, localhost-only port 33419; RAM-only /var/lib/mysql; no host database/data volumes or app environment file used.
- Exact schema, price seed and optional historical SQL import were executed. Schema/seed/history reruns tested idempotently. Actual AiCostsService SQL tested exact USD/ILS arithmetic, cache TTL/long-context prices, missing-data reporting, owner/actor preservation, immutable snapshots, FX completion, aggregation, environment filters and invoice differences.
- Initial internal Docker network did not publish the host port (ECONNREFUSED). Recreated only the task-labeled empty test container on a dedicated bridge with localhost publishing. No source code workaround or assertion relaxation.
- `$env:AI_COST_MYSQL_TEST_PORT='33419'; npm test -- --runInBand ai-costs document-ai/anthropic-document.provider.spec.ts document-ai/document-ai-concurrency.spec.ts auto-classification/auto-classification.model.spec.ts email-intake/links/link-intake.spec.ts`: exit 0; 8 suites, 68 tests passed, including 8 real-MySQL cases.
- `npm test -- agent-cost-model.test.ts` in backend/agent: exit 0; 5 passed, including raw provider cache TTL preservation.
- `npm run build` in backend: exit 0. `npm run typecheck` in backend/agent: exit 0 (existing advisory Effect suggestions only). Agent bundle/check results recorded below.
- No frontend changes; prior passing frontend build/tests retained. No paid AI/provider calls or shared application startup. Official price pages were read publicly.

## Delivery boundary

Price seed is committed for application deployment and was applied to the isolated database only. No shared development/production schema or tracking flags were changed. Existing application data remains untouched. Apply the schema then the price seed during a separately coordinated application activation. Feature worktree is retained for review.

## Final review / cleanup

- `npm run build` in backend/agent: exit 0, both HTTP and task-worker bundles generated after the normalization changes. Typecheck passed beforehand.
- Final `npm run check` verifies the complete agent package (350 files); formatting-only corrections were confined to the new cost test.
- `git diff --check`: passed. No frontend/runtime configuration, .env, credentials, dependencies or build output staged.
- Task-labeled test container kt-ai-cost-verify-20261129 stopped/auto-removed; task network kt-ai-cost-verify removed. Follow-up docker listings confirmed both absent. RAM-only database discarded after all tests; no shared databases touched. Docker engine left running rather than stopping other containers.
- Local main observed at e0955df381833b2e320d1ede12ab0e1a6248e4c0 during this follow-up (it advanced externally since the original feature). This task did not integrate or modify main and performed no push.
