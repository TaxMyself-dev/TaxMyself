# Final document outcomes and explicit retry

The archive is one uniform table. New email rows are published only when their origin run has finished both scanning/pulling and analysis (COMPLETE or terminal ATTENTION; legacy terminal PARTIAL also supported). PROCESSING claims and unprocessed inbox files are hidden. Active queue work is not a final row. Duplicate audit records produce no additional row. Confirmed non-accounting email files retain automatic deletion; uncertain results remain ordinary pending approval without new field flags.

Final rows distinguish pending approval, approved, password-locked PDF, unavailable download, analysis failure, invalid file and analysis limit. All unavailable-link reasons share the same download status; the reason is row detail. Original source and PDF replacement use existing owner/business-scoped source endpoints. Signed source URLs appear only when opening a source, never in list responses. Replacing a retained failed import marks its predecessor REPLACED and relinks the source atomically; original files remain retained.

POST /documents/me/retry-processing accepts businessNumber and 1–100 Drive fileIds. The UI exposes per-row retry, without a bulk-selection toolbar. Settings retains the exact-mailbox historical retry endpoint. Retry takes the existing business advisory lock and transactional row locks, rechecks ownership, sender rules, worker scope, file identity, frozen provider/model/capacity and handled claims. It reuses pending-review extraction or saved output first, follows live/queued work, otherwise explicitly requeues a missing-result attempt (including UNKNOWN/expired attempts). No inline AI call, no automatic paid replay, and no additional user warning/confirmation. Saved-result persistence does not need provider credentials. Fresh analysis does.

POST /documents/me/manual-review accepts businessNumber/fileId, validates retained bytes and ownership, rejects active or already handled records and prepares a pending-review claim. It opens the existing edit/approve dialog. It does not approve an expense, write journals or change accounting rules. Retained limits permit preview/manual approval; no new settings or limit changes. PDF download byte bounds remain in force. A file that could not be downloaded remains a source row for original-source/manual upload, without a false preview or approve button.

No schema/configuration changes. Approval/deletion/replacement and retry remain tenant-scoped and serialized. No live DB, mail import or paid provider call is required for offline verification. The task record lists exact checks and their limitations. Main integration and pushes remain separately authorized.

## Processing failure diagnostics

Processing failures retain their bounded structured cause chain and exact stage
(queue handoff, Drive reads/moves, result persistence, deletion authorization,
reference checks, Drive deletion, deletion-state persistence). Existing public
WORK_RETRY/DELETION_RETRY and retry limits remain unchanged.

Email source metadata stores processingFailure plus the last five entries in
processingFailureHistory, atomically scoped by owner/business/import/current
lease. Successful negative deletion retains only this safe diagnostic metadata
when scrubbing source details. No schema changes. Structured warning events are
emitted before diagnostic persistence, including a separate event if storage
itself fails. SQL/HTTP codes, safe provider reasons and local code locations
are retained through wrapper causes; raw SQL, parameters, provider bodies,
headers, signed URLs and document contents are excluded. Historical WORK_RETRY
records cannot recover causes that were never saved.

The archive retry action is icon-only (pi pi-refresh), with its existing title
ניסיון ניתוח חוזר supplied to the shared table tooltip/accessibility label.

## Stable archive during retry

First automatic intake still publishes only after pulling and analysis finish.
The first terminal analysis timestamp is retained when one document is retried,
so unrelated rows and blocked sources do not disappear with the originating
run's temporary RUNNING state. It is stamped only after pull and processing are
both terminal. A read-only fallback derives completion from actual remaining
source/import work for older stale run summaries; MySQL string flags are parsed
explicitly. Only the active retried file is withheld until its next final result.

Archive refreshes retain the same-business rows on failure, ignore stale manual
and periodic responses, keep existing filters on partial apply events, and ignore
a retry response after business navigation. Business changes clear old rows.

## Independent failure audit

The worker now also writes sanitized JSONL under backend/logs/
email-work-failures.jsonl (5 MiB plus one bounded previous file). Writes are
serialized and independent of the DB/lease. A zero-row or missing-acknowledgment
DB diagnostic update is an explicit WORK_DIAGNOSTIC_NOT_SAVED failure. Original
failure and persistence failure events both reach the local sink. Startup logs
record process id and worker fingerprint to prove which version is loaded.
Escaped cleanup, retry-state persistence, connection release and summary errors
retain precise stage tags instead of a generic warning. Disk errors cannot stop
the DB attempt or alter retry behavior. No raw SQL/provider bodies/secrets added.

### Retry publication and shared DEV slots (2026-11-26)

Successful retries freeze first publication inside their transaction, including old terminal runs without a finish timestamp; initial incomplete runs stay hidden. Previously failed rows retain ERROR during retry, with retry actions disabled until terminal again. Temporary EMAIL_DEV_EXCLUSIVE_SCANNER ownership now retains both gmail-durable-slot locks across ticks, validates exact keepintax-dev and safe DEV flags, and releases on shutdown. This blocks older EmailProcessingWorker instances honoring those slots. It does not isolate the separate Document AI queue; coordinated test-server rollout remains required for full pipeline routing.

### Progress and completion feedback

Retry acknowledgements carry stable import/job tracking identities. Owner-only POST documents/me/retry-processing/status reads existing state with owner/business fences; it never submits work and requires no schema change. Import progress includes routing and negative-document cleanup, so a completed AI job alone is not a completed email retry. Missing records are unavailable, never inferred successful. Cleanup failures are distinguished from analysis failures.

DocumentRetryMonitor is initialized at application startup and survives route changes. It polls only tracked identities every three seconds, bounds status requests at fifteen seconds, and retains pending tracking/snapshots in sessionStorage for same-tab refresh recovery. Authentication must finish restoring before saved tracking is discarded; identity changes cannot receive another owner's late response. Accepted requests remain tracked even if their initiating page unsubscribes. Each observed terminal outcome removes its tracking before showing one global snackbar, including success, failure, password/invalid/limit issues and automatic non-accounting removal. Poll errors retain progress and show a status-update problem, not analysis failure. Closing the browsing session ends this client-side tracking; no server notification system is introduced.

The archive pins sending/accepted retry rows, retains previous row position when a refresh temporarily omits them, overrides progress labels without changing selected filters, disables conflicting actions and refreshes silently. Completion unpins the row and reloads final archive data. Ordinary new imports still use the existing completion barrier.
