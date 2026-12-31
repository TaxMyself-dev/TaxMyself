# Shared document AI queue

`OpenAiDocumentProvider` registers provider `openai` alongside Anthropic. It loads
the agent bundle's `analyzeDocument` export and passes the frozen OCR model independently of AGENT_MODEL.
The existing worker supplies scoped document bytes, catalog and cancellation.
Source rules are rechecked before generation. Validation failures retain raw
evidence and return unresolved results; ambiguous paid failures stay UNKNOWN.
Activation uses an explicit provider/model and reviewed explicit OpenAI capacity group (real calibration pending).
See backend/agent/GUIDE.md for prompt editing and token controls.

All document AI admission belongs here. One tenant may use all spare capacity; fairness applies only when tenants compete. Provider/model quotas and leases are shared through short DB transactions, never connection-holding locks during AI. Unknown paid outcomes must not be replayed or switched to another provider automatically. Preserve purpose-specific retention and ownership. No live DB, app bootstrap, schema application, existing-work migration, real providers or deletion during development.

Scheduler mode uses the OIDC-guarded request-bound round documented in ../../../docs/features/document-ai-scheduler.md. Use DOCUMENT_AI_MAX_CONCURRENCY as the shared global ceiling, including completion; never return while a round job/heartbeat is pending. Preserve the shared admission transaction and do not reclaim a still-leased saved result. Promise.race may wait for a freed processing slot; it must never replace final cancellation/drain. Scheduler mode suppresses document cron wrappers and provides separate authenticated upload/cleanup maintenance. It does not migrate Gmail, protected PDF or classification workers. Processing refills the configured number of slots for 60 seconds; maintenance starts items for at most 60 seconds (ten uploads/ten cleanup candidates), and both endpoints drain before responding.
## Email-origin routing in shared DEV

When EMAIL_WORKER_SCOPE is configured, GMAIL-purpose admission/completion/recovery
follows the owning imported document's email_run_id and exact run scope. Keep the
configured global ceiling and shared provider capacity unchanged. Other analysis
purposes and no-flag production behavior remain unchanged. See
docs/features/email-worker-scope.md.

## Cloud Tasks mode

DOCUMENT_AI_DISPATCH_MODE=tasks uses data-free coalesced wakes and request-bound fair DB rounds. At most one new wake name per minute/provider profile/email scope is shared across producers and repair; do not reintroduce per-job repair names or HTTP 503 for normal admission contention. Legacy ID/generation bodies remain supported with generation fencing for rollout. See the scheduling correction in docs/features/document-ai-cloud-tasks.md. Follow docs/features/document-ai-cloud-tasks.md. Enqueue only after commit, including manual retry and upload bind. Manual counter resets must rotate context_json.taskEpoch. Old rounds are enqueue-only repair; document cron wrappers must stay suppressed. Generic retry never rearms unresolved paid work; UNKNOWN_OUTCOME requires investigation. Preserve the global admission lock, quota/fairness and saved-result completion.

## Exact Drive identity during repair

`unreportedGmailFailures` compares the job/source Drive file IDs with
`CAST(... AS BINARY)` on both operands. IDs are opaque and must match exact
bytes (case and trailing spaces included), consistent with existing JavaScript
strict equality. Do not choose a linguistic collation or normalize IDs. This
query-local fix supports mixed utf8mb4_unicode_ci / utf8mb4_0900_ai_ci tables
without a schema migration. The claim-ID primary-key lookup remains present.
Owner/business, source-state, purpose and terminal-state guards remain intact.

Real MySQL regression: `DRIVE_ID_MYSQL_TEST_PORT=33421` then run Jest with
`--runInBand --runTestsByPath src/document-ai/document-ai-drive-id.mysql.spec.ts`.
The suite accepts only disposable loopback MySQL 8, database
`drive_id_comparison_test`, root with an empty password; uses connection-local
temporary tables, never dotenv/application bootstrap or a shared DB. Without
the explicit port flag it is skipped. Docker setup: mysql:8.0, bind
127.0.0.1:33421:3306, MYSQL_ALLOW_EMPTY_PASSWORD=yes,
MYSQL_DATABASE=drive_id_comparison_test, tmpfs /var/lib/mysql.
Runtime profiles, complete environment inventory and safe transition/rollback: docs/features/ai-provider-profiles.md (repository root). OpenAI calls share durable explicit quota pools; no automatic provider/model fallback.

## Retrying a returned result save

See ../../../docs/features/document-ai-result-save-retry.md. Retry only persistence
of the same returned outcome, at most three attempts with cancellation/lease
checks; never re-call the provider. A same-attempt committed RESULT_SAVED may be
adopted after an acknowledgement loss only with matching lease and exact outcome,
without charging quota twice. Keep sanitized failure stages and historical UNKNOWN
work untouched; there is no guarantee against process death before persistence.


## Mail inactivity

Ordinary GMAIL run inactivity stops fence new admission through emailAnalysisAdmission. Keep expired-lease recovery and unknown-outcome reporting on emailAnalysisScope so stopping cannot hide uncertain paid outcomes. Manual resumption rotates taskEpoch and dispatches after commit. See docs/features/email-run-inactivity.md.

## Invalid document output

Non-Gmail completion with null invoices still fails as INVALID_AI_RESPONSE.
Search warnings for document_ai_invalid_response and jobId or documentId.
The allowlisted cause distinguishes output limits, refusal, early stops, empty,
malformed or unexpected JSON and known validation codes. UNSPECIFIED includes
legacy outcomes without a known cause. Completion attempts may reuse the same
saved output. Do not log raw text, parse errors, filenames or owner identifiers.
