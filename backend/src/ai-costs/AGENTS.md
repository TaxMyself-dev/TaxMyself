# AI cost analytics

Manual SQL only; never synchronize these tables. No live DB/schema/provider calls during development.
Tracking requires AI_COST_TRACKING_ENABLED=true AND explicit AI_COST_ENVIRONMENT (production/development/test), independent of NODE_ENV.
Do not store prompts, text, recordings, credentials or temporary keys. Bind owner and actor on the trusted server.
Inclusive OpenAI totals must not double-charge cache or reasoning; Anthropic input/cache categories are disjoint.
Prices and FX snapshots are immutable. Missing usage, price or FX is NULL, never free usage.
Soniox keys only reserve a pending record; only provider logs confirm billable duration/cost. Ignore unrelated project logs.
All reads, configuration, sync and bill endpoints require real-actor admin authorization.
Keep historical cutover/environment explicit and never merge aggregated historical rows with live per-attempt rows.
Focused checks: npm test -- --runInBand ai-costs, then Nest build. MySQL verification must use an isolated disposable database and respect the document pipeline schema-application restrictions.
