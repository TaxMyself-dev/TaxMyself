# AI cost analytics

Implemented on the isolated feature branch; not integrated or deployed. ILS is the primary display currency.

## Data and coverage

`ai_cost_events` is the single accounting ledger. One UUID per paid transport attempt; duplicate settlement fills a pending row without adding another expense. It records owner and actor independently, feature/service/operation, provider/model, correlation ID, quantities, status and USD/ILS snapshots. It never stores content or credentials. Pending/unpriced records remain visible; partial totals are explicitly labeled. Unassigned historical ownership is not guessed.

Live capture covers chat answer steps, titles, follow-up questions, the shared document-analysis queue, automatic classification and email link selection. Existing `agent_usage` remains for its original consumers and is never added to the live cost ledger. Chat correlation is conversation-level; document correlation is job-level. Voice is a separate feature; it does not currently correlate a recording with its later chat answer.

OpenAI input is split into uncached input + cache read; output already includes reasoning. Anthropic input, cache read and cache write are separate quantities. Decimal unit prices are USD per one token (not per million); exact calculations run in MySQL DECIMAL. No fictional prices are seeded. Price version and FX source/effective date are frozen on first successful resolution, preserving historical totals. Missing data can later be filled through bounded repricing; existing resolved values never change.

## Activation (manual review, no boot migration)

1. Apply `backend/scripts/migrations/2026-11-29_ai_costs.sql` to a reviewed development database first. It uses MySQL 8 JSON_TABLE and CTEs. No schema was applied during implementation.
2. Set `AI_COST_TRACKING_ENABLED=true` and explicit `AI_COST_ENVIRONMENT=development` (or production/test as appropriate). Do not infer environment from NODE_ENV: local servers also run with NODE_ENV=production. Disabled deployments retain previous AI behavior; the admin report returns 503 rather than fake zero totals.
3. Add sourced contract/provider prices through admin-only `POST /admin/ai-costs/prices`: `{provider,model,unit,validFrom:"YYYY-MM-DD",usdPerUnit:"0.000001",source}`. Units: input, cache_read, output; documents also cache_write. Example amount illustrates the API only, not a real model price. Immutable keys reject replacement.
4. Load dated BOI rates using `POST /admin/ai-costs/fx-sync` with `{from,to}`; alternatively use `/fx` with `{date,effectiveDate,ilsPerUsd,source}`. The implementation uses BOI's historical SDMX EXR CSV endpoint, validates USD/ILS and unit multiplier, and only falls back to an earlier published day up to seven days. It does not reuse the existing latest-rate endpoint's unreliable historical lookup. Daily synchronization runs at 20:00 Asia/Jerusalem; source failures preserve missing flags.
5. Use `POST /admin/ai-costs/reprice` with `{from,to,cursor?}` until nextCursor is null. Each batch is bounded to 500 records, and never repeats paid AI.

When enabled, failure to persist a pending attempt prevents that paid call. Failed settlement retries only its event write three times; unresolved pending rows remain visible and `AI_COST_SETTLEMENT_FAILED` logs the nonsecret event ID. There is no automatic recovery of lost token counts for an interrupted chat stream; investigate unresolved rows against provider reports. This is intentional transparency, not complete provider-billing coverage.

## Voice / Soniox

Each temporary key is bound server-side to opaque `ktcost:<event UUID>` via client_reference_id. Temporary key restrictions and the browser's direct connection remain unchanged. Key issuance is not measured spend, including when a user never records.

`POST /admin/ai-costs/soniox-sync` accepts `{from,to,cursor?}` (up to 31 days; Soniox retains the last 91 days). It imports only entries matching an existing server-issued dictation event, uses provider cost_usd and audio milliseconds and is idempotent. Unrelated logs are counted as unmatched and never assigned to a user. No private content is fetched.

Set `AI_COST_SONIOX_SYNC_ENABLED=true` with a Soniox project key permitted to read usage logs for ten-minute reconciliation over the last two days. At most ten pages run per tick; an excessive backlog logs a warning. Use the admin sync action or API to recover longer interruptions. Soniox documents logs as completed requests only: absence of a log is never proof of zero charge or non-use.

References: [temporary keys](https://docs.soniox.com/authentication/temporary-api-keys), [usage logs](https://docs.soniox.com/api-reference/other/get_usage_logs), [BOI historical API guide](https://www.boi.org.il/information/bank-paymnts/guide/api-guide/).

## Reporting and bills

Admin tab: עלויות AI. The backend applies FirebaseAuthGuard then AdminGuard (real actor). Filters include inclusive UTC dates, owner, actor, feature, service, provider/model and environment; default environment is production. Returned events are paged in batches of 100. It reports app/user/feature+service/day totals and incomplete coverage. Small ILS costs keep up to six decimal places. Totals are computational estimates, distinct from credit-card settlement and infrastructure/storage costs.

`POST /admin/ai-costs/bills` records a sourced net supplier invoice: `{reference,provider,environment,from,to,costUsd,billedIls?,source}`. These are reference totals, never additional usage. Full-app reports for that exact invoice period show supplier total, measured USD and difference, with actual billed ILS when supplied. No difference is allocated arbitrarily to users. Do not mix supplier projects shared by development and production without separating the invoice scope first. Credits/discounts should be reflected in the net nonnegative invoice total; separate negative credit documents are not imported.

Prices and invoice references are entered through the authenticated admin API; the dashboard provides FX/Soniox/repricing controls but no price/invoice editor yet.

## Historical data

`2026-11-29_ai_costs_history.sql` is an optional, unexecuted import template. Require an explicitly reviewed environment and UTC cutover. It refuses import when live ledger events predate that cutoff; document jobs with an existing live event are also excluded. IDs make reruns idempotent. Quarantined old agent owners remain unassigned. Historical chat is aggregated, not per-attempt; documents retain only available job usage, so old retries and deleted data cannot be reconstructed. No historical voice or missing auxiliary-model costs are invented. Reprice imported rows separately.

## Verification limits

Offline unit tests exercise token normalization, durable start, downstream parse errors, unknown outcomes, admin guard wiring, SQL parameterization, FX parsing/fallback, Soniox reconciliation and dashboard state. Agent tests exercise fake provider transports and streaming. Builds verify Nest/agent/Angular contracts. No live database, schema application, paid AI or shared-app bootstrap is part of these checks. Migration/queries and historical import require an isolated MySQL rehearsal before activation; Docker's engine was unavailable on this machine.

All sections of a report use one REPEATABLE READ snapshot. Feature averages are per service call, and are suppressed when usage/cost/FX is incomplete; they are not advertised as per-recording-plus-answer averages.
