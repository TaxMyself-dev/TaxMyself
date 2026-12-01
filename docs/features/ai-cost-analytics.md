# AI cost analytics

Implemented on the isolated feature branch; not integrated or deployed. ILS is the primary display currency.

## Data and coverage

`ai_cost_events` is the single accounting ledger. One UUID per paid transport attempt; duplicate settlement fills a pending row without adding another expense. It records owner and actor independently, feature/service/operation, provider/model, correlation ID, quantities, status and USD/ILS snapshots. It never stores content or credentials. Pending/unpriced records remain visible; partial totals are explicitly labeled. Unassigned historical ownership is not guessed.

Live capture covers chat answer steps, titles, follow-up questions, the shared document-analysis queue, automatic classification and email link selection. Existing `agent_usage` remains for its original consumers and is never added to the live cost ledger. Chat correlation is conversation-level; document correlation is job-level. Voice is a separate feature; it does not currently correlate a recording with its later chat answer.

OpenAI input is split into uncached input + cache read; output already includes reasoning. Anthropic input, cache read and cache write are separate quantities. Decimal unit prices are USD per one token (not per million); exact calculations run in MySQL DECIMAL. No fictional prices are seeded. Price version and FX source/effective date are frozen on first successful resolution, preserving historical totals. Missing data can later be filled through bounded repricing; existing resolved values never change.

## Activation (manual review, no boot migration)

1. Apply `backend/scripts/migrations/2026-11-29_ai_costs.sql` to a reviewed development database first. It uses MySQL 8 JSON_TABLE and CTEs. The schema and 18 verified price rows were applied to keepintax-dev on 2026-11-30 after explicit user approval; see ../tasks/active/ai-cost-fx-dev-activation.md. Production was not accessed.
2. Set `AI_COST_TRACKING_ENABLED=true` and explicit `AI_COST_ENVIRONMENT=development` (or production/test as appropriate). Do not infer environment from NODE_ENV: local servers also run with NODE_ENV=production. Disabled deployments retain previous AI behavior; the admin report returns 503 rather than fake zero totals.
3. Apply `backend/scripts/migrations/2026-11-29_ai_cost_prices.sql` after the schema for the 18 verified Standard/global rates (effective from the verification date, 2026-11-29). Custom contract/provider prices may also be added through admin-only `POST /admin/ai-costs/prices`: `{provider,model,unit,validFrom:"YYYY-MM-DD",usdPerUnit:"0.000001",source}`. Units: input, cache_read, output; documents also cache_write. Example amount illustrates the API only, not a real model price. Immutable keys reject replacement.
4. Load dated BOI rates using `POST /admin/ai-costs/fx-sync` with `{from,to}`; alternatively use `/fx` with `{date,effectiveDate,ilsPerUsd,source}`. The implementation uses BOI's historical SDMX EXR CSV endpoint, validates USD/ILS and unit multiplier, and only falls back to an earlier published day up to seven days. It does not reuse the existing latest-rate endpoint's unreliable historical lookup. Daily synchronization starts at 22:00 Asia/Jerusalem, with completion attempts at 23:00, 00:00 and 01:00. Before 22:00 the latest finalized day is yesterday (also for manual sync); after midnight retries still complete the previous Israeli calendar day. Date handling includes daylight saving. Failed HTTP/source decoding does not write fallback rates. A successful historical response may use the last published rate up to seven days earlier on days without publication. Repricing drains up to ten batches per attempt and logs a remaining backlog.
5. Use `POST /admin/ai-costs/reprice` with `{from,to,cursor?}` until nextCursor is null. Each batch is bounded to 500 records, and never repeats paid AI.

When enabled, failure to persist a pending attempt prevents that paid call. Failed settlement retries only its event write three times; unresolved pending rows remain visible and `AI_COST_SETTLEMENT_FAILED` logs the nonsecret event ID. There is no automatic recovery of lost token counts for an interrupted chat stream; investigate unresolved rows against provider reports. This is intentional transparency, not complete provider-billing coverage.

## Voice / Soniox

Each temporary key is bound server-side to opaque `ktcost:<event UUID>` via client_reference_id. Temporary key restrictions and the browser's direct connection remain unchanged. Key issuance is not measured spend, including when a user never records.

`POST /admin/ai-costs/soniox-sync` accepts `{from,to,cursor?}` (up to 31 days; Soniox retains the last 91 days). It imports only entries matching an existing server-issued dictation event, uses provider cost_usd and audio milliseconds and is idempotent. Unrelated logs are counted as unmatched and never assigned to a user. No private content is fetched.

Soniox reconciliation runs automatically every ten minutes whenever overall cost tracking is enabled. A Soniox project key permitted to read usage logs is required. No separate Soniox activation switch is used; leftover AI_COST_SONIOX_SYNC_ENABLED values are ignored. The lookback window is the last two days. At most ten pages run per tick; an excessive backlog logs a warning. Use the admin sync action or API to recover longer interruptions. Soniox documents logs as completed requests only: absence of a log is never proof of zero charge or non-use.

References: [temporary keys](https://docs.soniox.com/authentication/temporary-api-keys), [usage logs](https://docs.soniox.com/api-reference/other/get_usage_logs), [BOI historical API guide](https://www.boi.org.il/information/bank-paymnts/guide/api-guide/).

## Reporting and bills

Admin tab: עלויות AI. The backend applies FirebaseAuthGuard then AdminGuard (real actor). Filters include inclusive UTC dates, owner, actor, feature, service, provider/model and environment; default environment is production. Returned events are paged in batches of 100. It reports app/user/feature+service/day totals and incomplete coverage. Small ILS costs keep up to six decimal places. Totals are computational estimates, distinct from credit-card settlement and infrastructure/storage costs.

`POST /admin/ai-costs/bills` records a sourced net supplier invoice: `{reference,provider,environment,from,to,costUsd,billedIls?,source}`. These are reference totals, never additional usage. Full-app reports for that exact invoice period show supplier total, measured USD and difference, with actual billed ILS when supplied. No difference is allocated arbitrarily to users. Do not mix supplier projects shared by development and production without separating the invoice scope first. Credits/discounts should be reflected in the net nonnegative invoice total; separate negative credit documents are not imported.

Prices and invoice references are entered through the authenticated admin API; the dashboard provides FX/Soniox/repricing controls but no price/invoice editor yet.

## Historical data

`2026-11-29_ai_costs_history.sql` is an optional, unexecuted import template. Require an explicitly reviewed environment and UTC cutover. It refuses import when live ledger events predate that cutoff; document jobs with an existing live event are also excluded. IDs make reruns idempotent. Quarantined old agent owners remain unassigned. Historical chat is aggregated, not per-attempt; documents retain only available job usage, so old retries and deleted data cannot be reconstructed. No historical voice or missing auxiliary-model costs are invented. Reprice imported rows separately.

## Verification limits

Offline unit tests exercise token normalization, durable start, downstream parse errors, unknown outcomes, admin guard wiring, SQL parameterization, FX parsing/fallback, Soniox reconciliation and dashboard state. Agent tests exercise fake provider transports and streaming. Builds verify Nest/agent/Angular contracts. The initial implementation checks used no database. The authorized follow-up applies schema only to the disposable test database; no paid AI or shared-app bootstrap is performed. The subsequent price/MySQL follow-up executed the schema, price seed, service queries and historical import on disposable MySQL 8.4.13. See ../tasks/active/ai-cost-prices-mysql.md for exact evidence. That isolated-test follow-up used no shared database. A later explicitly authorized step applied only the new schema and public price seed to keepintax-dev; production was not accessed.

All sections of a report use one REPEATABLE READ snapshot. Feature averages are per service call, and are suppressed when usage/cost/FX is incomplete; they are not advertised as per-recording-plus-answer averages.

## Verified price seed and cache categories (2026-11-29)

USD per million tokens, Standard/global API rates:

| Model | Input | Cache read | Output | Cache write |
|---|---:|---:|---:|---|
| GPT-6 Luna | 0.10 | 0.01 | 0.50 | 0.125 (30m), 0.25 (12h) |
| GPT-6 Luna, input above 272,000 tokens | 0.20 | 0.02 | 0.75 | 0.25 (30m), 0.50 (12h) |
| GPT-4.1 mini | 0.40 | 0.10 | 1.60 | no separate write tariff in this seed |
| Claude Sonnet 4.6 | 3.00 | 0.30 | 15.00 | 3.75 (5m), 6.00 (1h) |

Sources: [OpenAI prices](https://developers.openai.com/api/docs/pricing), [Luna](https://developers.openai.com/api/docs/models/gpt-6-luna), [GPT-4.1 mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini), [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing). Seed stores USD per token, exact DECIMAL values, source URLs and verification date. Earlier dates remain unpriced unless a historically verified version is supplied. INSERT IGNORE preserves existing immutable versions; it does not overwrite contract prices.

OpenAI writes are removed from ordinary input and partitioned by reported TTL. Raw SDK usage preserves 30m/12h distinctions. No explicit TTL breakdown uses the application's existing default 30m configuration. Inconsistent usage stays unknown. `_long` quantities select the long-context price keys for Luna. Anthropic one-hour writes are removed from the five-minute bucket. Output totals already include reasoning tokens. Non-Standard, regional endpoints and account-specific discounts are outside this seed; reconcile those against supplier invoices. Soniox continues to use exact provider-reported cost, not the approximate hourly rate.

## Nest guard wiring

AiCostsModule imports TypeOrmModule.forFeature([Delegation, User]) as well as UsersModule. Controller-level guards are instantiated in the consuming module context and need repository access there. The dedicated offline module test keeps both real guards and actual repository factories; anonymous HTTP requests remain 401 and admin decisions use the real actor.

## Dashboard filters and named user selection

User, feature and service selects have an explicit All option (omits that dimension from the request). Environment choices are All / production / development; no separate test option. Environment=all explicitly includes only production and development rows in the connected database; it never connects to another database. Omitted environment still defaults to production for existing API clients.

The searchable user selector loads the full user directory independently from usage filters through admin-only GET /admin/ai-costs/users. The endpoint returns only Firebase ID for internal filtering, display name and email (email distinguishes duplicate names or supplies a missing-name fallback). Users without usage remain selectable. The UI displays names, not raw IDs, and preserves the separate user-directory load error/retry state.

Filters combine with AND. Email OCR is feature=email_intake, service=document_analysis. Feature=documents is labeled העלאת מסמכים; it does not include email OCR. Select feature=All or email intake to see email document analysis. An inline explanation appears when OCR service is selected. Existing rows are not reassigned or double-counted.

## Background agent OCR integration

The durable queue adapter named `agent` calls OpenAI. Its cost event uses provider `openai` and the frozen job model, with cached input separated from ordinary input using the shared OpenAI normalizer. Queue/provider selection remains unchanged; the ledger still uses the existing purpose-to-feature attribution and owner/actor/business scope. The production agent build includes the shared cost contract and normalizer.

## Provisional ILS reporting (2026-12-01)

Reports display a provisional ILS estimate when an event has a USD cost but no
frozen FX snapshot. A read-only CTE selects the latest saved rate dated on or
before the event's existing UTC accounting date, with an effective publication
date no later than that date and at most seven days earlier. Future observations
and stale rates are excluded. No external request runs per event or report.

The estimate never writes ai_cost_events or manufactures an ai_cost_fx row for
today. The existing 22:00 Asia/Jerusalem job and completion retries import daily
rates and reprice unresolved events; the resulting exact-date snapshot replaces
the display estimate naturally, while existing frozen snapshots never change.
If synchronization fails, the estimate stays visibly provisional. No usable rate
still means NULL/incomplete; unknown usage or USD cost is never made free.

Totals, feature/service, users and daily groups return estimatedFx (the number
of numerically estimated ILS costs). Events retain their original fx_rate/fx_json
and add display_fx_rate/display_fx_json/estimated_fx. The UI labels affected sums,
averages and events as estimated and shows the actual source date in event details.
All report sections still share one repeatable-read snapshot and exact DECIMAL
arithmetic. Supplier bill reconciliation continues to use measured USD.

No schema or environment variable changes are needed. A saved prior rate must
exist in the connected database; estimates never read a different environment's DB.
