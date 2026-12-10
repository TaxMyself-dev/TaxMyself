# Staged email pull and diagnostics

## Purpose and boundaries

Settings → connected mailbox → **הגדרות משיכה בשלבים ודוח אבחון** runs the selected date window through explicit, persisted checkpoints. This is an opt-in **diagnostic execution path**, not a benchmark-equivalent replacement for the overlapping ordinary import. The ordinary import remains available and unchanged by default.

Order: LIST identifiers → READ MIME/metadata → FILTER source/unsupported candidates → ATTACHMENTS → LINKS → INSPECT → STORE → QUEUE → ANALYZE → COMPLETE. A disabled source is marked SKIPPED with SOURCE_DISABLED; it is never downloaded. Content dedup remains in the existing storage boundary after bytes are available. The light inspection precedes durable application intake so existing safety checks are not removed. Password-protected files use the existing protected-document path.

Selecting LIST does not read MIME or download files. READ does not download files. ATTACHMENTS stops before PDF/Drive/document AI; LINKS may invoke the existing paid link selector and its browser. INSPECT stops before Drive. STORE retains imports as PIPELINE_HELD. QUEUE creates PAUSED jobs: no analysis dispatch occurs. ANALYZE explicitly releases those jobs into the existing fair, quota-controlled, owner-fenced document queue. Analysis and saving its returned answer are an indivisible boundary; pausing between a paid response and persistence is deliberately unsupported. COMPLETE waits for existing finalization workers. Unknown paid outcomes are terminal for automatic replay and remain visible.

Frozen options are per run. Continuing permits only a later stop stage; the source/concurrency choices remain frozen. A paused run is a successful diagnostic checkpoint, not a running spinner. Cancel fences future staged operations and blocks only never-released PAUSED jobs. An already-released paid job is allowed to finish safely; cancellation does not erase files/results, stop a server, or retry AI.

## Isolation and persistence

Three additive tables are required; see [precheck/addition/postcheck SQL](email-staged-pipeline.schema.sql). Prepared only, not applied to DEV or production by this implementation. The target keepintax-dev is verified from the feature checkout's ignored backend environment; no connection is needed to prepare it. Existence checks are not structural compatibility checks and do not automatically stop on mismatch: review the full column/index precheck before executing additions.

Legacy email_import_runs rows for staged work use pull_state=DIAGNOSTIC. Old scan workers select RUNNING/RETRY and cannot adopt these rows. The current status code excludes the DIAGNOSTIC prefix so polling cannot recompute it into a runnable state. Held imports and PAUSED analysis jobs cannot be claimed by ordinary workers, even workers unaware of the new feature. Normal createRun and staged start serialize against the same integration row and reject overlapping active or paused work. Completed diagnostic runs do not advance initial/nightly mailbox cursors.

Downloaded bytes are durable MEDIUMBLOB artifacts, not process RAM or machine-local paths. Each file is capped at 10 MiB and a run at 128 MiB, with bounded pools (1–4 operations; 20 artifacts per stage step). Temporary bytes expire after 24 hours. Only an enabled backend's cron cleans expired byte content; metadata/events remain for diagnostics. The shared DB must have suitable max_allowed_packet and storage. This bounded diagnostic storage is intentionally not unlimited mailbox archival. Exceeding a limit produces a visible failed item. Manual retry of failed/ambiguous paid work is not automatically provided.

Run leases are acquired atomically, renewed every 20 seconds and fenced before checkpoints. No remote request is made inside a database transaction. A crash before a source checkpoint may repeat an unpaid read; source uniqueness prevents duplicate artifacts. A link attempt is durably reserved before external work; abandoned reservations become FAILED and are not replayed. Storage retries recover the exact existing opaque upload tag and same-run held import. Queue creation/artifact binding is one transaction. Locks and ownership checks remain in the normal queue.

## Observability

Events contain stage, opaque item ID, outcome, elapsed round trip, local concurrency wait, safe reason/code and nested original driver code. SQL, credentials, message bodies, filenames, signed URLs and document bytes never enter event payloads. Provider and DB timing flows through AsyncLocalStorage only for staged operations; normal operations retain existing behavior. The AI dispatch catch now logs document.ai.dispatch_failure with a safe original cause code instead of only the generic schema/configuration warning.

Stage reports distinguish wall time from summed operation time. Nested dependency durations are excluded from operation totals to avoid double counting. DB/provider round trips include execution/network and potentially service-side waiting; they must **not** be represented as measured pure lock/network wait. The run cannot infer an exact lock owner from a timeout alone. AI timings come from the existing job timings and admission timestamps. WAITING identifies queue/provider or document-finalization dependencies; no progress percentage is inferred from email dates.

The owner-only report API returns a bounded page of the latest 100 safe events; after=N pages forward for JSON export. Access rejects delegation and admin impersonation, and every run lookup includes owner. UI connection loss preserves the last snapshot with an explicit unknown-state warning. It never asserts that a server has stopped merely because polling failed.

## Configuration and API

Required for activation: EMAIL_PIPELINE_ENABLED=true plus reviewed/applied tables. No external credentials or OAuth scopes are added. Existing Composio/Drive/document-AI profiles remain required only for the selected stages. Cron dispatch uses the existing Nest Scheduler; no new Google Scheduler or Cloud Tasks resource is created. Existing Cloud Tasks mode is honored when released AI jobs are dispatched.

Owner-only routes under integrations:

- GET email-pipeline/capabilities — availability; no table access when disabled.
- POST email/:integrationId/pipeline — {fromDate,toDate,options:{stopAfter,sources,concurrency}}.
- GET email/:integrationId/pipeline-runs — latest ten runs for this mailbox.
- GET email-pipeline/:runId[?after=N] — bounded report and events.
- POST email-pipeline/:runId/continue — {options}; same run and retained artifacts.
- POST email-pipeline/:runId/cancel — fences future work; not file deletion.

Dates use the same current-calendar-year/inclusive-to-date policy as owner mail imports (Israel today). Diagnostic pulls use MANUAL semantics and do not claim a one-time initial import has completed. The settings panel makes cost-bearing choices explicit. A later normal import still deduplicates genuinely retained content.

## Verification and rollout

Use offline mocked provider/Drive/AI adapters for phase-boundary and failure tests; do not load dotenv, start Nest against a live DB, send paid AI, or apply this schema during development. Test intentional pauses, same-run continuation, invalid dates/options, tenant boundaries, lease loss, interrupted links, storage limits, held jobs, cancellation, connection loss and shared settings rendering. Run direct affected-consumer regressions, Nest build and Angular production build. Validate desktop/mobile geometry and screenshots with mocked HTTP and an isolated browser fixture.

Live activation requires separate schema review/application and local configuration. First run LIST/READ on a small range; review counts/times before ATTACHMENTS. Then continue that same run to later stages explicitly. Never infer readiness for a full paid import solely from passing unit tests. No main integration, push, deployment or production schema change is authorized by this document.

The staged worker processes bounded batches on a two-second idle cron. WORKER_DISPATCH_OR_LEASE_WAIT records the interval until it acquires its next turn, separately from item concurrency waits. Both are included in stage wait totals. The report includes wall time and elapsed run time plus the last successful progress timestamp, separate from lease/status updates. No telemetry insert is performed on another connection inside a fenced SQL transaction; otherwise its run foreign key could wait on the transaction itself. Detailed DB round trips inside those transactions are consequently represented by the enclosing operation and safe original failure code, not separately timed.

Worker scope is frozen on staged runs and inherited by the matching legacy cursor; local/test dispatchers adopt only their exact scope (including NULL). INSPECT stores its result with the exact content hash; STORE reuses it only for identical bytes. AI preparation still verifies the retained Drive content through its existing safety boundary.

Visual verification: use frontend/tsconfig.pipeline-visual-spec.json and frontend/karma.pipeline-visual.conf.cjs with ng test --watch=false and the five explicit include paths; run node frontend/scripts/capture-email-pipeline.cjs from a second terminal. The dedicated Karma client flag enables the screenshot handshake; ordinary suites skip that fixture. The capture script requires backend node_modules/puppeteer-core and writes geometry/screenshots under ignored .local-ai-dev/pipeline-verification. All HTTP is mocked; no application backend is started.

AI completion retains staged answers in PIPELINE_RESULT_HELD / PIPELINE_MOVE_HELD. Only COMPLETE verifies/moves the exact retained file into an owned inbox and releases its saved result to ordinary finalization. All workers eligible to claim released analysis jobs must run this revision; paused stages remain isolated from legacy scanners, but an old AI worker cannot enforce a finalization boundary it does not know.
