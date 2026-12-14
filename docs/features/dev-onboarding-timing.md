# DEV bounded onboarding timing experiment

The opt-in `DEV_ONBOARDING_TIMING=true` mode pulls and classifies from the first day of the Jerusalem calendar month two months before creation through the Jerusalem calendar day at experiment creation. The upper bound is frozen for that run. No yearly backfill is scheduled. New runs use current month plus two preceding months. Existing journals retain their frozen range.

The flag is accepted only with DB_DATABASE=keepintax-dev and NODE_ENV other than production. It is not UID-allowlisted: every owner allowed by existing onboarding rollout and AI/banking permissions can use it. No ADMIN/AI/owner/delegation guards are relaxed. Registered synthetic demos are not evidence of real provider performance.

## Operation

The experiment is also integrated into codex/onboarding-setup. Use that checkout with its existing local ports (frontend4200/backend3000), enable DEV_ONBOARDING_TIMING=true in its ignored backend environment, and preserve its matching provider callback. The original codex/dev-onboarding-timing checkout retains private4201/3001 configuration; do not run both experiment backends. Main and production configuration are not modified.

Before a real run, stop other local DEV backends, and ensure no other server/version is running classification for the same shared DEV owner. The old main worker does not know this experimental date boundary. Run one experimental backend; existing advisory/owner locks remain in effect. The local-file metric journal is for a single backend process, not a multi-replica deployment.

1. Back up DEV data. If resetting, use backend/scripts/dev-reset-onboarding.sql with the exact owner UID. Its default CALL is preview only. Review retained integrations/documents and protected accounting counts. It refuses to purge issued/accounting/confirmed/locked history. Never disable foreign keys. SQL was not executed or live-schema-validated in this task because the DB connection returned ECONNRESET.
2. After an explicitly executed DB reset, clear only that owner's local measurement journal while backends are stopped: from backend run `node scripts/reset-dev-onboarding-timing.cjs FIREBASE_UID --confirm-dev-measurement-reset`. Open a fresh browser session to avoid old sessionStorage collection progress.
3. From backend run `npm run start:watch`; from frontend run `npm start`. These use independently installed dependencies. Confirm keepintax-dev/synchronize=false and the selected checkout's matching API/frontend ports.
4. Sign in at the selected checkout's frontend (SETUP: http://localhost:4200). Complete/confirm understanding, connect real Feezback consent, and assign active sources to business/home accounts. The ordinary connection consent UI and provider verification remain authoritative.
5. Press collection/classification (or let the existing verified-return flow invoke that action after readiness). The owner-guarded experiment/start endpoint records a measurement run before calling ordinary sync and automation. An existing active run is reused; completed/failed runs can be explicitly started again without resetting transaction classifications.
6. Observe the DEV timing panel. Waiting/blocked/failed classifications are terminal outcomes for this run; answering them later is a new user action. Failed provider pulls remain failed, not successful empty imports.

## Timing semantics

- Start: explicit collection action, excluding questionnaire and the user's bank login/consent interaction.
- Pull: accepted pull through normalization, persistence and source retries. Sample provider.pull covers the initial fetch calls; database.ingest covers initial persistence. The pull wall duration also includes retries and operational work.
- Classification: wall time after pull completion, INCLUDING scheduler/quota waiting. classificationWorkMs and classificationQueueMs retain the separate processing and scheduler portions.
- First classification and first recognized PNL row are different milestones. A private classification is not a useful recognized-expense result.
- End: worker/result-poll observation of zero remaining eligible pending/retry work in the bounded window. completionObservedByPolling is explicit; timing can be an upper bound if the screen stops polling. Waiting/blocked outcomes are counted separately and are not silently presented as classified.
- Parallel sample totals overlap and must not be summed to reconstruct total wall time. Journal JSON contains dates, numeric samples, run IDs/business number and timings; no transaction bodies, provider responses, credentials or model text.

## Boundaries and reset scope

The Feezback full-sync and source-retry window is bounded, card/admin ingestion requests are clamped, and out-of-window provider rows are filtered before persistence. SQL filters automation before LIMIT300; guard checks preserve dates at actual write time. Provider login/webhook-triggered pulls are suppressed in this opt-in mode; only an explicitly admitted manual experimental pull starts. Ordinary behavior remains when the flag is off.

The SQL resets bank caches/classifications/rules/sources/accounts, sync state, auto items/preferences and onboarding facts/history/approval. Firebase login, business registration, billing/subscription/payment methods, issued documents/accounting, mail integrations and imported documents are not erased. It is deliberately not a blanket whole-account purge. A true complete fiscal/document reset needs a separate verified dependency/data audit; the script stops on protected history rather than inventing destructive cascades. SQL preview shows those retained counts.

No schema migration is needed for measurement. No live provider call, real-user classification, SQL DELETE, main integration or push has been performed by this task.

After restarting the backend, reopen the owner's onboarding page: reading the persisted run hydrates its participation in the local experimental worker. Other owners' standing automation preferences cannot block an admitted experiment. Stop all older workers before testing this on a shared DEV database.
