# Runtime AI provider profiles and shared quota admission

## Behavior and boundaries

`DOCUMENT_AI_PROVIDER=anthropic|openai` selects an explicit OCR profile. `agent` is no longer a supported provider ID. The ESM bundle remains the internal OpenAI OCR implementation. The host requires document-analysis bundle protocol version 2 and rejects stale bundles before payment. An inspected positive page/image count is mandatory. There are no default provider/model values and no fallback to legacy unscoped variables. Model names are validated syntactically and OpenAI models must have explicit quota membership; API access/model-specific capability validation still requires a separately authorized live run. `AGENT_MODEL` is independent of both OCR models and is shared by chat, tool-loop steps, titles, auxiliary descriptions and automatic classification. No rebuild is needed for model/config changes; restart every affected backend/worker. Changing a model can change supported parameters/capabilities and requires evals before rollout.

New document jobs continue freezing provider, model and capacity group in the existing row. The frozen model is passed all the way to the HTTP request. Retain old model membership in its original quota group until old work is drained. Never redirect a frozen job to a newly selected model/pool. The OpenAI adapter rejects a mismatched frozen pool. Existing saved results complete under the original result lifecycle, without another paid generation. `UNKNOWN` and ambiguous paid failures never replay automatically or switch providers. Cached result reuse remains owner/business/hash/policy scoped and provider-independent, as before.

No schema changes, job conversions or deletions. The existing `document_ai_capacity.state_json` stores new `openai-v1:<group>` rows. Global OCR concurrency and source dedup/attempt/lease fences are unchanged. Namespaced quota rows must not be deleted/reset during a rollout. This change does not touch accounting recognition, authorization or frontend behavior. Existing actual cost prices remain separate, model-specific data; verify the price table for a newly configured model (missing prices remain unknown).

## Quota semantics and all OpenAI call sites

The transport wrapper is shared by: the primary AI SDK agent (including every tool-loop request, title and summaries), OpenAI OCR, automatic transaction classification, email link selection (`gpt-4.1-mini`), and the monitor's Responses client. The agent model layer uses the interactive lane; the other consumers use background. Jev/TypeSafe and Soniox are separate providers and do not consume OpenAI quota.

Each actual HTTP attempt takes short MySQL transactions locking one pool row with `FOR UPDATE`, uses database time and releases the connection before the network call or waiting. Each replica and caller must share the same physical DB_* database and identical explicit group configuration; AGENT_DB_* intentionally cannot redirect quota coordination. Two lazy connections per process/module at most are used; idle sockets close and shutdown closes the pool. No startup table creation or schema synchronization. DB/config failure before transport fails closed without paying. These reads/writes occur only at runtime; development verification uses fake stores, never a live database.

Explicit model membership controls which calls share a pool. One key is not evidence of shared limits. Models mapped to different groups remain independent. A group ID identifies the account/project/model pool, not a workload. Add every model to exactly one reviewed group; do not independently duplicate the same real quota under two group names. All consumers/replicas enforce the same provider limit less the configured operating headroom. Project/model header ceilings may lower the stored effective limit; conservatively learned lower ceilings persist in the shared state (no silent increase). Review them when changing project limits. Account-wide cross-model limits not declared as shared pools cannot be inferred from the key; external applications using the key are outside this coordinator and require the same gateway or an explicitly lowered budget.

Priority is FIFO within each lane, three interactive admissions then one waiting background admission under contention. Missing lanes reserve nothing, so OCR can use all spare capacity. The chosen background head eventually accumulates tokens even under sustained interactive demand; no fixed OCR percentage is reserved. Crashed/cancelled waiters expire (five-second leases renewed while waiting); cancellation removes a waiter. Requests individually larger than the effective pool are rejected rather than waited forever. This fairness is admission fairness, not a latency guarantee; a large request can delay the opposite lane. The document global server/DB concurrency ceiling remains independent of provider quotas.

OpenAI uses a single TPM counter plus RPM and IPM. The configured rule `max_input_output` reserves the greater of conservative input estimate and the actual API output ceiling, rather than copying TPM into input/output buckets. Text/tool/history/schema estimates use UTF-8 byte bounds; document media uses profile estimates. Some text is intentionally double counted until calibration. PDF pages are inspected by the existing bounded parser; images and scanned PDF pages also count toward conservative IPM admission. OpenAI cache hits do not refund admission reservations. Actual inclusive/cache token totals go separately to existing billing measurement, never replace the admission estimate and never double-charge reasoning/cache. Missing actual usage stays unknown.

Anthropic retains RPM, ITPM and OTPM. ITPM settlement uses `input_tokens + cache_creation_input_tokens`, excluding cache reads. OCR `MAX_OUTPUT_TOKENS` now reaches the real Anthropic `max_tokens` request as well as the reservation. Output reservations reconcile against actual output. The documented Sonnet 4.x account group can include multiple exact models; retain the group while moving within an actually shared class.

OpenAI model/project remaining/limit headers, compound reset durations and Retry-After (seconds/HTTP date) update the shared row using DB time. Depleted buckets do not refill before reported reset. Anthropic remaining/reset headers and Retry-After remain connected to its queue state. Header persistence failure after transport preserves the paid response and logs a credential-free error; it cannot trigger replay. Unknown network/5xx outcomes retain their existing lifecycle. The wrapper never reads or clones streaming bodies, changes tool orchestration, holds a slot for a whole conversation or retries a response. Existing visible agent retries before streaming each pass through fresh admission; no retry is added after stream output. Source rules are rechecked again after an OCR quota wait, immediately before send.

Official sources reviewed 2026-12-02: [OpenAI rate limits](https://developers.openai.com/api/docs/guides/rate-limits?site_locale=en), [OpenAI caching](https://developers.openai.com/api/docs/guides/prompt-caching), [Anthropic limits/cache accounting](https://platform.claude.com/docs/en/api/rate-limits). The quota estimator is configurable only for the supported Responses/Chat Completions rule; future APIs/model families with a different rule need an explicit implementation and tests, not a silent approximation.

## Environment inventory

Every item below is required for its applicable consumer/profile. Configure both OCR profiles once before using the provider-only switch. The example is [backend/.env.ai-providers.example](../../backend/.env.ai-providers.example); it is never auto-loaded and existing environment files are not overwritten.

| Variable | Meaning | Proposed production starting value and evidence |
| --- | --- | --- |
| DOCUMENT_AI_PROVIDER | Active OCR profile; existing variable, value `agent` renamed to `openai` | Keep current `anthropic`; change only when separately rolling out |
| DOCUMENT_AI_MAX_CONCURRENCY | Existing global OCR server/DB ceiling, all providers/completion | Keep 4, the inspected local setting; production current value/server capacity unverified |
| AGENT_MODEL | Shared agent and classifier model, independent of OCR | gpt-6-luna, existing code choice; verify API/project access |
| AGENT_MAX_OUTPUT_TOKENS | Default real cap for agent requests omitting their own cap | 8192 initial conservative cap, not measured; explicit caller caps stay explicit |
| AGENT_QUOTA_PDF_PAGE_TOKENS | Agent scanned-PDF input estimate per inspected page | 5000 provisional historical starting point, not calibrated |
| AGENT_QUOTA_IMAGE_TOKENS | Agent image input estimate | 5000 provisional, not calibrated |
| DOCUMENT_AI_ANTHROPIC_MODEL | Frozen model for new Anthropic OCR jobs | claude-sonnet-4-6, current local configuration; verify deployed access |
| DOCUMENT_AI_ANTHROPIC_LIMIT_GROUP | Exact existing account/workspace Sonnet pool | prod-anthropic-sonnet-4-6 example; retain actual production key until drained; unverified |
| DOCUMENT_AI_ANTHROPIC_RPM | Configured provider request ceiling | 10000, user account display; workspace/ramp restrictions unverified |
| DOCUMENT_AI_ANTHROPIC_ITPM | Provider uncached + cache-write input ceiling | 10000000, user account display; workspace restrictions unverified |
| DOCUMENT_AI_ANTHROPIC_OTPM | Provider output ceiling | 2000000, user account display; workspace restrictions unverified |
| DOCUMENT_AI_ANTHROPIC_HEADROOM_PERCENT | Margin below provider quotas, 0–99 | 10 proposed operating margin; not measured server capacity |
| DOCUMENT_AI_ANTHROPIC_PDF_PAGE_TOKENS | PDF input admission estimate per page | 5000 historical starting point, not proven measurement |
| DOCUMENT_AI_ANTHROPIC_IMAGE_TOKENS | Image input admission estimate | 5000 historical starting point, not proven measurement |
| DOCUMENT_AI_ANTHROPIC_MAX_OUTPUT_TOKENS | Real output cap and initial output reservation | 8192 historical cap, now actually applied; calibrate truncation risk |
| DOCUMENT_AI_OPENAI_MODEL | Frozen model for new OpenAI OCR jobs | gpt-6-luna suggested existing supported implementation; real extraction untested |
| DOCUMENT_AI_OPENAI_LIMIT_GROUP | Reference to its explicit shared OpenAI quota profile | prod-openai-luna; use the same group for agent only if actually sharing its pool |
| DOCUMENT_AI_OPENAI_PDF_PAGE_TOKENS | OpenAI PDF media estimate per page | 5000 provisional historical starting point, not calibrated for OpenAI |
| DOCUMENT_AI_OPENAI_IMAGE_TOKENS | OpenAI image media estimate | 5000 provisional, not calibrated for OpenAI |
| DOCUMENT_AI_OPENAI_MAX_OUTPUT_TOKENS | Real OpenAI output cap; distinct from admission and billed usage | 8192 provisional historical starting point, not calibrated for OpenAI |
| OPENAI_QUOTA_PROFILES | JSON array of explicit pools, model membership, quotas and operating margin | See example; must include every actual OpenAI model in use |

`OPENAI_QUOTA_PROFILES` fields: `group` stable unique pool identity; `models` nonempty exact model IDs with no duplicates across pools; `rpm`, `tpm`, `ipm` positive configured ceilings; `headroomPercent` integer 0–99 applied to all consumers; `tokenRule` must be `max_input_output`. Luna values 5000 RPM, 2000000 TPM, 50000 IPM come from the user account display, not a server benchmark; verify lower project limits. The separate mini example's 60 RPM, 60000 TPM and 1000 IPM are deliberately provisional operating caps, NOT account facts. Its actual pool membership/limits must be checked before production; do not infer membership in Luna. The 10% margin is proposed operational headroom, not measured and not an OCR percentage. No accuracy, cost or throughput measurements are claimed.

Existing secret `ANTHROPIC_API_KEY` is required only for Anthropic calls; existing secret `OPENAI_API_KEY` is required for all OpenAI calls. Do not rename, duplicate, print or commit them. Keep existing DB_* settings; table access is now required for every OpenAI use. Existing optional dispatch mode, Scheduler/Cloud Tasks queue/IAM/OIDC, email scope, and AI_COST_* controls retain their existing meanings. No new Scheduler job or separate task worker is required for OCR.

## Rename/removal list

Replace `DOCUMENT_AI_MODEL` with each provider's `..._MODEL`; replace `DOCUMENT_AI_LIMIT_GROUP` with separate `..._LIMIT_GROUP` values. Move legacy RPM/ITPM/OTPM to the Anthropic-prefixed variables; OpenAI uses the RPM/TPM/IPM fields in its referenced quota profile. Split legacy PDF_PAGE_TOKENS/IMAGE_TOKENS into provider-prefixed estimates. Replace `DOCUMENT_AI_OUTPUT_ESTIMATE` with each provider's `..._MAX_OUTPUT_TOKENS`. Remove the old unscoped variables after **all** old replicas are stopped and the rollback environment snapshot is preserved. `DOCUMENT_AI_PROVIDER` and `DOCUMENT_AI_MAX_CONCURRENCY` remain; neither secret key is removed. There was no working AGENT_MODEL env override before this change; it is newly required.

## Safe first rollout, switch and rollback

1. This work did not query any live database. The assumption of an empty queue is NOT verified. Have an authorized operator inspect nonterminal jobs by provider/model/capacity group, including attempts/leases and saved results; read-only SQL below. The production DB name is independently documented in docs/operations/production-smoke.md. No automatic migration or adoption of `agent` jobs occurs.
2. Pause producers/scheduling using the existing operational controls, allow the outgoing version/profile to drain READY, uploads, PREPARING/IN_FLIGHT and RESULT_SAVED/COMPLETING. Do not kill paid work. Inspect UNKNOWN separately; never rearm or convert it as a routine retry. Retain source files and saved evidence. Password/blocked/failed records require source-specific review, not deletion.
3. Preserve old deployment/env securely. Stop every old replica/worker sharing the pool before activating coordinated traffic; mixed old/new clients can otherwise oversubscribe it. No environment file changes are part of development delivery. Configure both new profiles; retain the exact existing outgoing capacity key while draining. Keep model mappings for frozen jobs. Verify actual account/project/workspace pools, the mini pool, keys, existing capacity schema, DB identity/access, prices and service IAM. No new schema is required.
4. Deploy the new version with `DOCUMENT_AI_PROVIDER=anthropic` initially. Restart all consumers and scheduler/task handlers with consistent configuration. There is no automatic API/model probe. Review offline checks and separately authorize a small real-document/interactive test, token/output/latency measurements and server load ramp before broader activation.
5. For a routine provider switch after setup, drain the outgoing profile and completion work, inspect UNKNOWN, then change **only** `DOCUMENT_AI_PROVIDER=openai` (or `anthropic` to return). Restart every backend/worker/task-serving replica; resume scheduling. No rebuild and no changing keys/quotas/models for each switch.
6. Returning to the other provider uses the same drain/restart sequence. Jobs are never rewritten. Saved results retain their original capacity key and must complete before changing away from it, or be completed by an explicitly operated matching profile. Old `agent` active jobs cause `LEGACY_AGENT_DOCUMENT_JOBS_REQUIRE_REVIEW`; use the previous compatible deployment/profile to finish confirmed unstarted work, investigate paid/UNKNOWN work, and finish saved results through existing completion. This is not authorization to run an old request twice.
7. Code rollback to a pre-change version cannot process new provider `openai` jobs. Drain new-version jobs (including saved results), investigate UNKNOWN, stop coordinated replicas, then restore the old version and its preserved old environment. Never solve rollback by rewriting provider/model/attempt/result columns or deleting quota rows.

Read-only operator check (prepared only, NOT executed; no rows contain document text/credentials):

```sql
USE `keepintax-prod`;
SELECT provider, model, capacity_key, state,
       COUNT(*) AS jobs,
       SUM(attempt_id IS NOT NULL) AS jobs_with_attempt,
       SUM(lease_expires_at > UTC_TIMESTAMP(3)) AS live_leases,
       SUM(result_json IS NOT NULL) AS saved_results
FROM `keepintax-prod`.`document_processing_jobs`
WHERE state <> 'COMPLETED'
GROUP BY provider, model, capacity_key, state
ORDER BY provider, model, capacity_key, state;
```

This query does not itself stop a deployment and an empty snapshot does not stop new producers. There is an explicit runtime legacy-active-job guard but no claim that it verifies all rollout preconditions. All live operations still require the user's separate authorization.

## Verification

See docs/tasks/active/ai-provider-quotas.md for exact commands, revisions and results. SQL locking and inter-instance behavior are tested with serialized fake stores/connection protocol, not a real MySQL contention run. No live provider calls, DB connection/application, production inspection, deployment, main integration or push was performed. There are no measured OCR accuracy, latency, token savings, monetary cost or server-throughput results.

## Offline Jest configuration

Jest deliberately does not load backend/.env. Unit suites that mock AI providers
must configure their own synthetic model/output-token settings and restore the
environment after each test. Document extraction fixtures set
DOCUMENT_AI_ANTHROPIC_MODEL and DOCUMENT_AI_ANTHROPIC_MAX_OUTPUT_TOKENS; automatic
classification fixtures set AGENT_MODEL and assert that the configured model is
forwarded. Do not reintroduce a production model default or populate a global
Jest fallback to make these tests pass. Missing-config tests must continue to
fail before any provider call. No developer credentials or live quota/DB/provider
access is needed for this test fixture setup.
