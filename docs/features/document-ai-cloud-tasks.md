# Shared document AI: Cloud Tasks and Scheduler repair

## Queue scheduling correction (2026-12-01)

The database is the durable job queue. Cloud Tasks now sends a data-free
`{kind:"dispatch"}` wake rather than one targeted task per job. Producers retain
their existing commit-before-dispatch contract. All producers and repair replicas
use the same deterministic wake name per minute, provider/model/capacity group and
email worker scope. ALREADY_EXISTS coalesces both live deliveries and tombstones.
There is at most one distinct new wake per minute per configured dispatcher group,
independent of document count. Transport attempts can still return 409; they do
not create additional tasks. A new minute gives recovery a fresh name even if the
previous wake was acknowledged, exhausted retries or never reached the worker.

Each authenticated wake reuses the request-bound round: claim saved completion
first, then fair READY work, fill the configured free slots, and refill when a
local job finishes for up to 60 seconds. Shared DB admission still enforces the
global leased ceiling, tenant fairness and provider quotas across replicas. Empty,
locally busy or globally full rounds acknowledge with HTTP 200, leaving jobs in
the DB. No fairness mismatch is an HTTP failure. Real storage/configuration or
worker errors still return 503 for bounded transport retries. Cancellation and
shutdown await every active job and heartbeat; paid ambiguity remains UNKNOWN.

Repair only checks whether eligible due work exists (LIMIT 1) and emits one wake.
It never rewrites every waiting job's updated_at and never creates per-job repair
names. The existing authenticated once-per-minute repair schedule is required:
a producer arriving after a same-minute wake has completed may wait until the
next repair minute. A future next_at is always rechecked by DB admission; a wake
is a hint, never authorization to bypass a retry date or a generation fence.

Legacy ID/generation task bodies remain accepted during rollout. Terminal, stale
or leased deliveries remain no-ops. A current legacy task not selected by fair
admission acknowledges as waiting rather than 503; repair wakes recover that DB
work. Existing legacy queue entries are not purged or migrated by this change.
Old /round remains repair-only in tasks mode, while /task accepts the data-free
wake under the existing exact task identity. Recovery identity is unchanged.

No schema, IAM, provider budgets or queue resource changes are required. Deploy
all receiving revisions before publishing new-format wakes; an old revision
rejects the new body. Rollback requires pausing delivery and repair and draining
active requests before restoring old code. Retain DB state and unresolved paid
attempts. The sections below retain rollout history and document the current delivery rules.


Prepared on 2026-11-29 from clean local main
`54aa084bc5dec2282e1663e12657b13a9bf770f1`, which contains the observed remote main
`941379df2b7b3112ae32bb47acdd35bee15998d4`. Feature branch: `codex/document-ai-tasks`.
No deployment, cloud mutation, database connection, schema application, existing-job
migration, paid AI call, main integration or push was performed.

## Scope and source audit

This extends the existing `document_processing_jobs` / `document_ai_capacity`
queue, worker, executor and Anthropic adapter. It does not create a second queue
implementation. No schema change is required. Do not run the historical queue or
cutover SQL again. Production DB name `keepintax-prod` was rechecked in
`docs/operations/production-smoke.md`; this is documentation verification, not a
live schema check.

| Entry | Durable handoff / readiness |
| --- | --- |
| Inbox discovery, manual upload and retained-content reuse | `DocumentsService` calls store enqueue; reservation and identity lookup now share a transaction; dispatch follows its commit |
| Buffer document extraction, transaction linking, form fill | Existing upload reservation starts UPLOADING; claim/upload/hash verification precedes READY via `bindUpload`; dispatch follows the committed bind |
| Gmail and Outlook attachments / supported linked PDFs | Shared email worker calls `queueEmailWork`; job and imported document AI_QUEUED transition share the caller's transaction; coalesced wake dispatches after commit |
| Protected PDF | Existing password/inspection workflow remains; unlocking re-enters shared upload/email admission; no password bypass |
| Upload recovery | Separate maintenance finds tagged upload and verifies hash, calls the same bindUpload and dispatch |
| Re-link already analyzed transaction document | Saved result resumes completion, without AI; a durable taskEpoch UUID invalidates tasks from previous completion cycles |

Historical purpose/source label GMAIL also represents Outlook in this pipeline.
Mailbox discovery/download, link-provider work, protected-PDF workers, inbox
discovery and classification scheduling are separate lifecycles: this change does
not replace their execution infrastructure. They must continue to run under their
existing supported deployment. Only shared AI analysis dispatch is migrated.

Generic manual retry also respects unresolved paid outcomes: it now returns the existing UNKNOWN_OUTCOME status for investigation. Safe retries rotate taskEpoch in context_json and enqueue only after commit. No schema column is added.

## Durable stages and paid boundary

UPLOADING -> READY -> PREPARING -> IN_FLIGHT -> RESULT_SAVED -> COMPLETING -> COMPLETED.
PASSWORD_REQUIRED, BLOCKED, FAILED and UNKNOWN never enter automatic paid replay.

Preparation reloads ownership/business, retained Drive metadata/parent, bytes/hash,
PDF readability/page limits, source rules and extraction catalog; cached compatible
results bypass AI. External preparation calls are the existing Drive operations.
The shared admission transaction serializes claims, the environment-configured global leased slots,
interactive/bulk 3:1 fairness and tenant rotation. Request/input/output token
reservations are unchanged. These are rate/token budgets, not a new currency spend
cap. Every replica sharing a provider quota pool must use the same limit group.

Wake tasks contain only {kind:"dispatch"}. DB claims select eligible jobs using the
existing fairness algorithm, independent of delivery order. Legacy ID/generation
bodies retain their transactional generation checks; a legacy delivery that is
not selected acknowledges without changing the durable job. Owner, business,
source content, instructions and credentials always come from the DB.

IN_FLIGHT and a unique attempt ID commit before calling the only production adapter,
Anthropic Messages. The SDK timeout is 45s and maxRetries=0. Explicit 429 uses the
existing Retry-After/backoff; definite client rejections are BLOCKED. Preparation
failures are safely retried under the existing five-failure policy. Known
pre-submission model/source-rule rejections never send a request. Network timeout,
5xx, local abort during provider work, crash after a response before durable save,
or expired IN_FLIGHT become UNKNOWN. Expired PREPARING is reclaimable only without
an attempt ID. Expired COMPLETING resumes the saved result. A heartbeat failure
prevents stale writes; recovery fences the old token and never resubmits paid work.

Compatible content with an UNKNOWN or IN_FLIGHT attempt blocks another purpose's
paid claim, including after lease expiry. This can intentionally hold related jobs
until investigation. It is not permission to reset UNKNOWN. Existing content/policy
identity, owner/business scope, retention and cancellation/source checks remain.

Provider request IDs are retained in saved outcomes and known UNKNOWN diagnostics
when available; local attempt IDs always precede the paid call. Successful
completion follows existing idempotent persistence/Drive/source updates. Saved
outcomes and completion checkpoints allow retries without another extraction.
The provider's request ID is a support correlation ID, not an idempotency key.

The synchronous Messages contract and installed SDK were reviewed; no documented
replay-safe idempotency/status recovery contract was established for this request
path. Batch retrieval is a different API, not recovery for a synchronous Messages
request. UNKNOWN needs authorized investigation with the attempt/request ID,
provider support/usage evidence, and existing source state. Never clear attempt IDs
or switch providers automatically to resolve it. No exactly-once or zero duplicate
charges guarantee is made. A hard crash can lose a response/request ID; leases and
HTTP cancellation do not prove that provider execution stopped. Another document
may execute while an UNKNOWN provider request could still be running; the global
configured slot limit bounds leased application work, not unobservable provider execution.

References checked 2026-11-29:
[Messages contract](https://platform.claude.com/docs/en/api/messages),
[request/error IDs](https://platform.claude.com/docs/en/api/errors).

## Updating concurrency without a code change

Set DOCUMENT_AI_MAX_CONCURRENCY=4 in the application runtime environment. The same
value governs cron admission, Scheduler rounds, targeted new-job claims and saved
completion claims. The DB global admission lock/count still spans all instances
and provider groups. Positive safe integers are validated; absent, zero, negative,
fractional or nonnumeric values fail closed. There is no hardcoded numeric ceiling.
Values above four require capacity/load review; accepting an integer is not proof
that production memory/Drive/provider resources can sustain it.

RPM=60, ITPM=200000 and OTPM=100000 in the example are unchanged, as are token
estimates, backoff, leases, fencing, UNKNOWN handling and source protections. Do not
raise those budgets when changing concurrency. Capacity is read per invocation;
changing an .env file does not update process.env in an already-running process.
Restart local workers after changing environment. On Cloud Run, changing runtime
environment creates a new revision using the same image; no source change/rebuild
is needed, but this is not hot reconfiguration without a rollout. See the [Cloud Run environment contract](https://docs.cloud.google.com/run/docs/configuring/services/environment-variables).

All app/worker instances must use the same setting. Increasing gradually across
old/new settings can temporarily limit throughput; decreasing requires pausing
admission and draining the old larger-capacity workers first so they cannot keep
claiming above the new target. Existing leases must drain, not be reset. Keep the
provider quota-pool key unchanged. Multiple Cloud Tasks queues must not be used to
bypass the shared DB ceiling.

Cloud Tasks rate/concurrency/retry settings belong to the queue resource. The
DOCUMENT_AI_TASKS_DISPATCHES_PER_SECOND/MAX_ATTEMPTS/MIN_BACKOFF/MAX_BACKOFF/
MAX_DOUBLINGS/MAX_RETRY_DURATION values in the example are operator shell inputs,
not application listeners; changing them in Cloud Run alone does not update the
queue. Under separate infrastructure authorization, use the same environment
values for an existing queue:

```bash
gcloud tasks queues update "$QUEUE" --project="$PROJECT" --location="$REGION" \
  --max-concurrent-dispatches="$DOCUMENT_AI_MAX_CONCURRENCY" \
  --max-dispatches-per-second="$DOCUMENT_AI_TASKS_DISPATCHES_PER_SECOND" \
  --max-attempts="$DOCUMENT_AI_TASKS_MAX_ATTEMPTS" \
  --min-backoff="$DOCUMENT_AI_TASKS_MIN_BACKOFF" --max-backoff="$DOCUMENT_AI_TASKS_MAX_BACKOFF" \
  --max-doublings="$DOCUMENT_AI_TASKS_MAX_DOUBLINGS" \
  --max-retry-duration="$DOCUMENT_AI_TASKS_MAX_RETRY_DURATION"
```

For a concurrency-only update, leave queue rate/retry fields unchanged and pass
only --max-concurrent-dispatches="$DOCUMENT_AI_MAX_CONCURRENCY". A smaller queue cap
can reduce throughput; a larger one cannot override DB claims but wastes requests.
HTTP/lease/cancellation safety timings are unchanged by this quantity-only change.
These commands and environment values were prepared only; no cloud change occurred.

## Dispatch, recovery and HTTP outcomes

`DOCUMENT_AI_DISPATCH_MODE=tasks` disables both old document dispatch/recovery cron
wrappers. `/internal/document-ai/round` becomes enqueue-only repair in this mode;
it cannot analyze. `/task` uses a dedicated task identity; `/repair` uses a distinct
recovery identity. Existing `/maintenance` uses the Scheduler identity. Configure
Scheduler and recovery identities to the same AI maintenance account below.

Foreground task creation has a 500ms transport/credential budget; worker/repair
enqueue has 3000ms. Failure is logged and leaves committed DB work recoverable.
Google's shared HTTP transport is reused with billing and document mail; their
queues, identity/configuration and provider policy remain separate. No ADC calls
occur when tasks mode is off. Invalid tasks configuration/database binding fails
startup. `cron` (including unset) and `scheduler` remain supported local/legacy modes;
task/repair endpoints fail closed outside tasks mode. Disabling tasks mode does not
disable analysis: explicitly choose and run exactly one legacy mode if desired.

Task processing awaits the full worker and pending heartbeat. Wakes refill free
slots for 60 seconds and drain before responding. Busy/full/empty admission is a
successful acknowledgement, not 503. Real processing/storage/enqueue failures
remain retryable. Legacy terminal, old-generation and leased deliveries are no-ops;
early legacy delivery publishes a coalesced wake. All DB due dates still apply.
An enqueue 409 means accepted/coalesced, never delivered or completed.

Repair first runs bounded expired-lease transitions (100 rows per state) and
propagates up to ten source failures, then checks for eligible due work with LIMIT
1. If work exists it emits one queue-wide wake, shared with producers in the same
minute. It never emits per-job recovery tasks or updates every job's timestamp.
The next minute recovers commit/enqueue gaps, expired/exhausted wakes and crashes.
No Cloud Tasks listing is trusted as proof of durable completion.

Maintenance separately retains the existing 60s admission window, max ten upload
recoveries and ten temporary cleanup candidates, full drain, exact ownership/hash/
tag/reference/retention guards. It makes no AI call. Scheduler repair must remain
enabled even when queue traffic appears healthy.

## Time, rate and retry profile

| Boundary | Setting | Reason |
| --- | --- | --- |
| Global application + queue concurrency | DOCUMENT_AI_MAX_CONCURRENCY=4 | One shared DB ceiling including completion; queue uses the same configured value |
| Cloud Tasks rate | 1/s | Conservative dispatch rate; application RPM/TPM gates paid traffic across instances |
| Task retry | max attempts 8; min/max backoff 10/60s; doublings 3; max duration 600s | Bounded transport/failure retries; minute DB repair provides continued recovery |
| Provider transport | 45s; SDK retries 0 | Ambiguous paid calls are quarantined |
| Queue-related Drive transport | 30s, retries false | Existing cooperative cancellation |
| Application request budget | 120s; minimum 55s remaining before paid admission | Reserve provider timeout plus persistence margin; slow preparation defers without AI |
| DB lease / heartbeat | 180s / 30s | Existing fencing; expiry of paid work means UNKNOWN |
| Cloud Run request timeout | 210s | Cancellation/drain and cold-start margin |
| Task dispatch deadline | 240s | Above Cloud Run timeout; below Google's HTTP maximum |
| Scheduler attempt deadline | 270s; retries 0 | Next minute repairs; no paid work in repair/maintenance |

Google combines max-attempts and max-retry-duration: with both positive, both thresholds must be reached before retry exhaustion. Eight is not a strict delivery-count cap with this 600s profile. This affects HTTP admissions only; the DB paid-attempt policy remains authoritative.

These are prepared deployment values, not a measured production throughput claim.
Non-abortable DB operations are awaited and can exceed the cooperative budget.
No Promise.race returns while analysis continues; bounded race is used for enqueue
and identity verification only. Under forced termination, durable attempt/lease
recovery replaces a normal HTTP response. A late admission DB roundtrip can still
consume the reserved margin; cancellation then conservatively quarantines any
potentially paid request. No provider retry or fallback is used to compensate.

## Required application environment

Copy `backend/.env.document-ai-tasks.example`, replace every placeholder and keep
secrets in existing Secret Manager bindings. Values below for provider budgets are
the prior measured DEV starting profile, **not verified production quotas**. Reuse
the current reviewed limit group/budgets on cutover, or reduce them after accounting
for other clients sharing the same provider quota. Never give each instance a new
limit group. ANTHROPIC_API_KEY is an existing runtime secret, not a task payload.
Standard DB/Drive/auth/application settings remain required as before.

Required by tasks startup: the application identity/target/database DOCUMENT_AI_TASKS_* fields, DOCUMENT_AI_RECOVERY_*, existing
DOCUMENT_AI_SCHEDULER_* and capacity fields in that template. Provider/model are
optional in code (defaults anthropic/claude-sonnet-4-6), but are explicit in the
template for reproducibility. No separate QUEUE_ENABLED flag is introduced.

Optional: EMAIL_WORKER_SCOPE (existing isolated DEV routing; leave unset for normal
production), local DISABLE_SCHEDULED_TASKS=true (does not block authenticated HTTP),
GOOGLE_APPLICATION_CREDENTIALS only for separately authorized local ADC testing.
Use attached runtime identity on Cloud Run, without downloadable service-account
keys. No env file was changed or secrets printed during implementation.

## Prepared setup commands — not executed

Run only after separate infrastructure/deployment authorization. Replace PROJECT,
REGION, RUN_SERVICE, RUNTIME_SA and DEPLOYER with verified values; RUN_URL must be the
exact HTTPS service origin without trailing slash. Do not use a mail/billing queue
or identity. Do not configure queue-level routing/auth overrides that replace the
task target/audience.

```bash
PROJECT='<verified-project-id>'
REGION='<verified-region>'
RUN_SERVICE='<backend-service>'
RUN_URL='<https://exact-backend-service-origin>'
RUNTIME_SA='<existing-backend-runtime-account-email>'
DEPLOYER='<authorized-deployer-email>'
QUEUE='document-ai-analysis'
DOCUMENT_AI_MAX_CONCURRENCY=4
DOCUMENT_AI_TASKS_DISPATCHES_PER_SECOND=1
DOCUMENT_AI_TASKS_MAX_ATTEMPTS=8
DOCUMENT_AI_TASKS_MIN_BACKOFF=10s
DOCUMENT_AI_TASKS_MAX_BACKOFF=60s
DOCUMENT_AI_TASKS_MAX_DOUBLINGS=3
DOCUMENT_AI_TASKS_MAX_RETRY_DURATION=600s
TASK_SA="document-ai-task@${PROJECT}.iam.gserviceaccount.com"
REPAIR_SA="document-ai-repair@${PROJECT}.iam.gserviceaccount.com"

gcloud services enable cloudtasks.googleapis.com cloudscheduler.googleapis.com --project="$PROJECT"
gcloud iam service-accounts create document-ai-task --project="$PROJECT"
gcloud iam service-accounts create document-ai-repair --project="$PROJECT"
gcloud tasks queues create "$QUEUE" --project="$PROJECT" --location="$REGION" \
  --max-dispatches-per-second="$DOCUMENT_AI_TASKS_DISPATCHES_PER_SECOND" --max-concurrent-dispatches="$DOCUMENT_AI_MAX_CONCURRENCY" \
  --max-attempts="$DOCUMENT_AI_TASKS_MAX_ATTEMPTS" --min-backoff="$DOCUMENT_AI_TASKS_MIN_BACKOFF" --max-backoff="$DOCUMENT_AI_TASKS_MAX_BACKOFF" \
  --max-doublings="$DOCUMENT_AI_TASKS_MAX_DOUBLINGS" --max-retry-duration="$DOCUMENT_AI_TASKS_MAX_RETRY_DURATION"
gcloud tasks queues pause "$QUEUE" --project="$PROJECT" --location="$REGION"
gcloud tasks queues add-iam-policy-binding "$QUEUE" --project="$PROJECT" --location="$REGION" \
  --member="serviceAccount:$RUNTIME_SA" --role=roles/cloudtasks.enqueuer
gcloud iam service-accounts add-iam-policy-binding "$TASK_SA" --project="$PROJECT" \
  --member="serviceAccount:$RUNTIME_SA" --role=roles/iam.serviceAccountUser
gcloud iam service-accounts add-iam-policy-binding "$REPAIR_SA" --project="$PROJECT" \
  --member="user:$DEPLOYER" --role=roles/iam.serviceAccountUser
gcloud run services add-iam-policy-binding "$RUN_SERVICE" --project="$PROJECT" --region="$REGION" \
  --member="serviceAccount:$TASK_SA" --role=roles/run.invoker
gcloud run services add-iam-policy-binding "$RUN_SERVICE" --project="$PROJECT" --region="$REGION" \
  --member="serviceAccount:$REPAIR_SA" --role=roles/run.invoker
gcloud iam service-accounts describe "$TASK_SA" --project="$PROJECT" --format='value(uniqueId)'
gcloud iam service-accounts describe "$REPAIR_SA" --project="$PROJECT" --format='value(uniqueId)'

gcloud scheduler jobs create http document-ai-repair --project="$PROJECT" --location="$REGION" \
  --schedule='* * * * *' --time-zone=Asia/Jerusalem --http-method=POST \
  --uri="$RUN_URL/internal/document-ai/repair" --oidc-service-account-email="$REPAIR_SA" \
  --oidc-token-audience="$RUN_URL" --attempt-deadline=270s \
  --max-retry-attempts=3 --max-retry-duration=45s \
  --min-backoff=5s --max-backoff=20s --max-doublings=2
gcloud scheduler jobs pause document-ai-repair --project="$PROJECT" --location="$REGION"
gcloud scheduler jobs create http document-ai-maintenance --project="$PROJECT" --location="$REGION" \
  --schedule='* * * * *' --time-zone=Asia/Jerusalem --http-method=POST \
  --uri="$RUN_URL/internal/document-ai/maintenance" --oidc-service-account-email="$REPAIR_SA" \
  --oidc-token-audience="$RUN_URL" --attempt-deadline=270s --max-retry-attempts=0
gcloud scheduler jobs pause document-ai-maintenance --project="$PROJECT" --location="$REGION"
```

If an AI maintenance job already exists, update that job instead of creating a
duplicate. Prepare its reviewed identity/URI/configuration before cutover. Creation
followed by pause is not atomic: create schedules while the new endpoints are
disabled and verify paused state before deployment. A legacy maintenance endpoint
may still be active, so coordinate with its existing operator.

Verify Google-managed Cloud Tasks service agent retains roles/cloudtasks.serviceAgent
and Scheduler service agent retains roles/cloudscheduler.serviceAgent in the queue/job
project. If missing, an authorized IAM administrator must restore only the matching
standard agent role to its Google-managed agent (never to task/runtime identities).
The task OIDC account must belong to the queue project. An ordinary application
Firebase token, X-CloudTasks headers or a mail/billing service identity is insufficient.
Runtime enqueuer is queue-scoped; actAs is task-account-scoped; invoker is service-scoped.
The invocation accounts need no DB, secret, storage, payment or queue management
permissions. OIDC identifies the caller; backend execution uses existing runtime
permissions and current DB ownership checks. In shared public Cloud Run, keep existing
access policy; application OIDC validation is still enforced on these endpoints.

[Task authentication/IAM](https://docs.cloud.google.com/tasks/docs/creating-http-target-tasks),
[queue limits/retries](https://docs.cloud.google.com/tasks/docs/configuring-queues),
[Scheduler OIDC](https://docs.cloud.google.com/scheduler/docs/http-target-auth),
[HTTP task deadlines](https://docs.cloud.google.com/tasks/docs/dual-overview).

## Cutover and rollback, including existing work

1. Inventory current states/ages, attempt IDs, saved results, provider/model/key,
   source eligibility and all serving/worker revisions. Verify existing reviewed
   schema without running historical DDL. Review UNKNOWN separately; do not reset
   or backfill it. Pending jobs from incompatible provider/key remain held until
   their original profile can be safely served; never silently change frozen data.
2. Prepare paused AI queue, exact distinct identities, least-privilege IAM and paused
   repair/maintenance schedules. Preserve existing mailbox/PDF/discovery workers.
   Do not start task traffic on old revisions lacking /task.
3. Stop the old AI Scheduler round and old AI cron admission on every revision.
   Drain existing PREPARING/IN_FLIGHT/COMPLETING requests and heartbeats before
   sending Tasks. Traffic migration alone does not stop background cron in an old
   instance. Use controlled shutdown/scale-down of old worker revisions. Keep
   source producers committing work; a notification gap is covered by DB repair.
4. For interrupted work, wait for lease recovery: PREPARING without paid attempt
   becomes READY; IN_FLIGHT becomes UNKNOWN regardless of lease age; saved
   completion resumes. Do not infer provider cancellation from stopped HTTP.
5. Deploy the tested candidate with tasks mode on every serving revision, existing
   reviewed capacity values, Cloud Run timeout 210s, validated DB binding and exact
   email/sub/audience settings. Ensure no older round/cron dispatcher remains.
6. Verify queue/identity/URI/timeouts and no routing overrides; resume queue and the
   single repair/maintenance schedules. Due existing READY/saved jobs are re-enqueued
   through bounded repair; no paid replay migration script is used. Validate first
   in an explicitly authorized synthetic DEV scope; production sampling requires
   separate approval. Monitor unresolved UNKNOWN and pending age, not just 2xx.
7. Rollback: pause AI queue and both AI schedules first. Stop tasks-mode admission
   on every serving revision and drain active requests; queue pause does not cancel
   dispatched requests. Inspect durable states and quarantine interrupted paid
   work through recovery. Only then activate exactly one supported legacy mode on
   every revision (scheduler + its old round schedule, or cron). Prefer retaining
   this safety-enhanced code with legacy mode over reverting fencing safeguards.
   Preserve queue contents/DB results; stale task bodies are inert while tasks mode
   is off. On later re-enable, generation/claim checks and repair handle old or
   exhausted tasks. Never clear UNKNOWN, reset attempts or purge jobs as rollback.

## Operational checks and remaining acceptance

New structured events: document_ai_task_claimed (job/stage/attempt),
document_ai_enqueue_failed, document_ai_unknown (job/local attempt ID),
document_ai_attention, document_ai_repair (enqueued/failed/UNKNOWN count).
Alert on enqueue failures, sustained repair failures, 401/403, UNKNOWN count >0,
stale leased jobs, due READY/RESULT_SAVED age and backlog growth. Use job ID to join
provider request ID in protected DB diagnostics. Do not log raw responses, document
bytes, prompts, tokens, secrets or user identity. Existing UNKNOWN holds keep compatible jobs pending without a paid retry;
investigate rather than clearing the hold.

Offline mocks cover rollback/commit gap, duplicate delivery, serialized workers,
global ceiling, paid lease loss, response/save failure, ambiguous timeout, saved
completion, due dates, stale/terminal work, repair names, OIDC and Gmail/Outlook
handoff. They do not prove real MySQL lock behavior/query plans, Google IAM/token
minting, queue quotas, production latency, hard-kill behavior or provider billing.
Those are unexecuted live acceptance checks requiring separate authorization. No
frontend change: Angular build is outside scope. Exact commands/results are in the
[task record](../tasks/active/document-ai-cloud-tasks.md).
