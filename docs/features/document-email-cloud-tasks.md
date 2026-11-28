# Document recipient PDF email: Cloud Tasks + outbox recovery

Implemented on codex/document-generation-speed from verified local-main base
dd76f9b522cf743113c4b32769a3d99ba353c761. This is business-issued document
recipient email from document_email_outbox, not Keepintax billing receipts or
inbound mailbox intake. No resources/deployments/real email/database changes
were performed. No new schema is needed; do not run the historical CREATE again.

## Data flow and guarantees

1. Issuance inserts the frozen mail payload into document_email_outbox using the
   same transaction/EntityManager as the document. Rollback never invokes Cloud
   Tasks. Existing draft consumption/commit ordering is preserved.
2. Only AFTER successful commit, issuance awaits task creation, not mail delivery.
   It includes only JSON `{ "id": 123 }`. No recipient, body, PDF, storage path,
   document model or billing event is sent to Cloud Tasks. Task creation, including
   credential acquisition, is bounded by 500ms for issuance. Retry/recovery enqueue
   keeps a separate 3000ms budget outside issuance. Timeout aborts the HTTP request;
   late ADC completion cannot issue a late create request. The document wire path
   uses the caller-owned abort signal without a competing Gaxios timeout (which
   could replace an already-aborted signal after token refresh); billing retains
   its original 10-second request timeout. An ambiguous enqueue
   can already have succeeded, so failed enqueue never resets the DB state and
   never changes the committed document response to failure.
3. POST /internal/document-email/task validates exact OIDC and the one-key positive
   numeric id body, then atomically claims only that id when PENDING/RETRY, due by
   DB UTC time, with fewer than five attempts. Existing 120-second lease/token
   fencing, committed-document original-path check, bounded download and isolated
   30-second mail transport are reused. No in-memory PDF is retained in tasks mode.
4. Concurrent/duplicate tasks cannot acquire a second live claim. SENT, FAILED,
   CANCELLED, UNKNOWN and missing rows acknowledge without sending. An expired
   SENDING lease is quarantined as UNKNOWN, never reclaimed for automatic send.
   The ID worker expires only its own row; the recovery sweep can expire all.
5. Safe preparation failures and explicit mail 429 keep the existing application
   retry policy: five attempts total and 30/60/120/240-second delays, held in the
   database. Other ambiguous provider failures/timeouts remain UNKNOWN, definite
   permanent rejections remain FAILED. The worker publishes the DB retry date as
   a new scheduled task. Early task delivery cannot bypass the DB due date or
   increment attempts. Failed retry-task enqueue returns HTTP 503; repeated Cloud
   Tasks delivery rechecks DB state/date and can republish without early sending.
6. Unknown/terminal work returns 200, preventing a Cloud Tasks retry loop from
   triggering more mail. A provider acceptance followed by process/DB failure
   may remain UNKNOWN. No exactly-once inbox/provider delivery promise is made.

## Recovery, gaps, lost and exhausted tasks

POST /internal/document-email/repair is an enqueue-only recovery route. In tasks
mode /round is retained as a recovery alias; neither route sends mail. Local cron
ticks are inactive in tasks mode. Legacy scheduler mode retains /round delivery,
but the new /repair route never falls back to direct sending in any mode.

Scheduler runs every minute. The scanner selects due PENDING/RETRY work with
attempts < 5 and updated_at at least 60 seconds old. It covers DB commit followed
by process crash/failed initial enqueue, retry-task enqueue failure, tasks deleted
or exhausted outside the application, and deployment interruptions. Names use
hashed id + minute repair generation, independent of the previous task name;
normal creation and DB-attempt/date retry names are deterministic. ALREADY_EXISTS
is safe, but not assumed to prove delivery. A later recovery generation bypasses
completed/deleted task-name retention. DB claim/state remains the final authority.

Recovery enqueues at most 200 admissions per round and admits work for at most
45 seconds. An already-started 3-second enqueue and DB queries can extend wall
time: 45 seconds is NOT a hard SQL/request deadline. Oldest updated_at/id order
and keyset pagination progress past failed jobs. Each enqueue admission, successful or failed, changes ONLY
updated_at as a recovery admission/fairness marker; it does not change attempts,
state, next_attempt_at, recipients or content. This makes later IDs eligible
ahead of repeatedly republished or slow/failing low IDs under a backlog. Failed
admission is rotated as well, so reaching a time cap cannot repeatedly starve
later jobs; it remains pending and eligible after the 60-second cooldown. No new column/index is
required. Scans are bounded in returned rows, not a guarantee of SQL scan cost.
Partial failure or a cap returns 503 for Scheduler retry. Terminal/UNKNOWN jobs
are excluded. Monitor old PENDING/RETRY, UNKNOWN, expired SENDING, enqueue errors,
repair failures/caps and queue backlog. Recovery is eventual, not immediate: age
cooldown plus periodic scheduling, workload/caps and cloud delay can add time.

## Operating modes and environment

| Setting | Behavior |
| --- | --- |
| DOCUMENT_EMAIL_QUEUE_ENABLED=false/unset | Existing best-effort synchronous recipient email; no outbox/Google Tasks activation. Do not use this to migrate an already-active outbox. |
| enabled=true; runner unset/cron | Existing local timer/kick and bounded PDF cache; local development only. Cloud Run rejects cron mode. |
| enabled=true; runner=scheduler | Existing authenticated /round sender, up to five jobs per round; rollback/legacy option. |
| enabled=true; runner=tasks | New ID task worker, bounded post-commit enqueue and enqueue-only Scheduler recovery; supported on Cloud Run. |

Set these without putting credentials in source control:

```dotenv
DOCUMENT_EMAIL_QUEUE_ENABLED=true
DOCUMENT_EMAIL_QUEUE_RUNNER=tasks
DOCUMENT_EMAIL_TASKS_PROJECT_ID=<PROJECT_ID>
DOCUMENT_EMAIL_TASKS_LOCATION=<REGION>
DOCUMENT_EMAIL_TASKS_QUEUE=document-email-<ENV>
DOCUMENT_EMAIL_TASKS_TARGET_URL=https://<BACKEND_HOST>/internal/document-email/task
DOCUMENT_EMAIL_TASKS_AUDIENCE=https://<BACKEND_HOST>
DOCUMENT_EMAIL_TASKS_SERVICE_ACCOUNT=document-email-worker@<PROJECT_ID>.iam.gserviceaccount.com
DOCUMENT_EMAIL_TASKS_SERVICE_ACCOUNT_SUB=<WORKER_UNIQUE_ID>
DOCUMENT_EMAIL_TASKS_EXPECTED_DATABASE=<EXACT_DATABASE_NAME>
DOCUMENT_EMAIL_RECOVERY_AUDIENCE=https://<BACKEND_HOST>
DOCUMENT_EMAIL_RECOVERY_SERVICE_ACCOUNT=document-email-recovery@<PROJECT_ID>.iam.gserviceaccount.com
DOCUMENT_EMAIL_RECOVERY_SERVICE_ACCOUNT_SUB=<RECOVERY_UNIQUE_ID>
```

All 11 new TASKS/RECOVERY settings are required only in enabled tasks mode.
Task/recovery audience must both be the exact backend HTTPS origin, no path or
trailing slash. Task URL must be that origin plus the fixed worker path. Both
service accounts must belong to the queue project; configure distinct identities
and numeric unique IDs. Startup checks expected DB against DataSource's configured
database and rejects missing/invalid values or a queue name shared with billing.
This is configuration binding, not a live production database/schema inspection.
Use separate resources/settings per environment, verified by the operator.

For Belgium use europe-west1 only if that is the verified deployment region;
no production location was queried here. Existing BREVO_* and storage settings
remain. Keep BILLING_TASKS_* and BILLING_CHARGE_TASKS_* unchanged. The shared
GoogleHttpTaskTransport is wire-only; billing configuration, body formats,
identity policy, completion behavior and retry rules are unchanged.

In tasks mode document email no longer uses DOCUMENT_AI_SCHEDULER_AUDIENCE,
DOCUMENT_AI_SCHEDULER_SERVICE_ACCOUNT or its SUB. Do not remove/change those if
AI scheduling still uses them, or if retaining legacy rollback configuration.
No new provider API key, service-account JSON key or frontend setting is needed.
Local development can retain runner=cron with its existing DEV outbox setup;
tests inject fake tasks/mail and never require Google credentials. Local tasks
end-to-end requires an explicitly configured authenticated HTTPS dev endpoint;
there is no unauthenticated production/local bypass in the task guard.

## Manual cloud setup (instructions only, NOT executed)

PowerShell examples: replace placeholders and verify project/region/environment
first. Queue identity is separate from Keepintax billing queues. Backend runtime
SA creates tasks and also runs worker/repair code; worker/recovery SAs below are
HTTP caller identities, not accounts receiving storage/database/Brevo secrets.

```powershell
$Project = '<PROJECT_ID>'
$Region = '<REGION>'
$Queue = 'document-email-<ENV>'
$Backend = 'https://<BACKEND_HOST>'
$Service = '<CLOUD_RUN_BACKEND_SERVICE>'
$RuntimeSa = '<EXISTING_BACKEND_RUNTIME_SA>'
$WorkerSa = "document-email-worker@$Project.iam.gserviceaccount.com"
$RecoverySa = "document-email-recovery@$Project.iam.gserviceaccount.com"

gcloud services enable cloudtasks.googleapis.com cloudscheduler.googleapis.com --project=$Project
gcloud iam service-accounts create document-email-worker --project=$Project
gcloud iam service-accounts create document-email-recovery --project=$Project
gcloud iam service-accounts describe $WorkerSa --project=$Project --format='value(uniqueId)'
gcloud iam service-accounts describe $RecoverySa --project=$Project --format='value(uniqueId)'
gcloud tasks queues create $Queue --project=$Project --location=$Region --max-dispatches-per-second=1 --max-concurrent-dispatches=1 --max-attempts=5 --min-backoff=10s --max-backoff=60s --max-retry-duration=0s
gcloud tasks queues pause $Queue --project=$Project --location=$Region

gcloud tasks queues add-iam-policy-binding $Queue --project=$Project --location=$Region --member="serviceAccount:$RuntimeSa" --role=roles/cloudtasks.enqueuer
gcloud iam service-accounts add-iam-policy-binding $WorkerSa --project=$Project --member="serviceAccount:$RuntimeSa" --role=roles/iam.serviceAccountUser
gcloud run services add-iam-policy-binding $Service --project=$Project --region=$Region --member="serviceAccount:$WorkerSa" --role=roles/run.invoker
gcloud run services add-iam-policy-binding $Service --project=$Project --region=$Region --member="serviceAccount:$RecoverySa" --role=roles/run.invoker
$ProjectNumber = gcloud projects describe $Project --format='value(projectNumber)'
$TasksAgent = "service-$ProjectNumber@gcp-sa-cloudtasks.iam.gserviceaccount.com"
gcloud iam service-accounts add-iam-policy-binding $WorkerSa --project=$Project --member="serviceAccount:$TasksAgent" --role=roles/iam.serviceAccountUser
```

Verify Cloud Tasks' primary service agent has roles/cloudtasks.serviceAgent.
Enabling the API normally provisions it; old projects might need that role
restored explicitly. Preserve roles/cloudscheduler.serviceAgent on Scheduler's
primary agent; do not use either Google primary agent as the application caller.
The Scheduler-job creator needs iam.serviceAccounts.actAs on RecoverySa plus
the required Scheduler job administration permission. RuntimeSa needs actAs
only on WorkerSa, and task create only on the document queue. Avoid broad Editor,
Owner or blanket service-account impersonation grants. Existing public frontend
API access need not be changed: application OIDC guards still protect these
internal routes even if the whole Cloud Run service permits public invocation.
Do not install queue-level routing/OIDC overrides that replace these task values.

The proposed queue rate is an initial conservative ceiling, not a provider
capacity claim or mail throughput guarantee. Concurrency 1 is deliberate. Brevo
capacity is shared with billing/other mail; lower rate or coordinate account-wide
limits if necessary. 429 is handled with the existing DB backoff. Cloud Tasks'
five transport attempts are distinct from the application's five mail attempts.
The example uses max-retry-duration=0s with max-attempts=5 so the attempt limit
remains the bound; a positive retry duration combined with attempts uses Cloud
Tasks' documented both-conditions stop rule, not an earlier-of-two limit.
Set backend request timeout at least 180s; each task dispatch deadline is 120s.
No keepalive/min-instance change is made.

## Recovery Scheduler setup

Create with code still on legacy mode, then immediately pause until cutover:

```powershell
gcloud scheduler jobs create http "document-email-recovery-<ENV>" --project=$Project --location=$Region --schedule='* * * * *' --time-zone='Asia/Jerusalem' --uri="$Backend/internal/document-email/repair" --http-method=POST --headers='Content-Type=application/json' --message-body='{}' --oidc-service-account-email=$RecoverySa --oidc-token-audience=$Backend --attempt-deadline=120s --max-retry-attempts=3 --min-backoff=10s --max-backoff=60s
gcloud scheduler jobs pause "document-email-recovery-<ENV>" --project=$Project --location=$Region
```

The token is verified by Google's client plus exact audience, Google issuer,
email, unique subject ID, email_verified=true and future expiry. Task worker
identity cannot authorize recovery when separate accounts are configured, and
vice versa. X-CloudTasks-* or scheduler headers never authorize a request.
Google auth verification has a five-second bound. No Firebase user token or
shared secret substitutes for this system identity.

## Safe cutover and rollback

1. Review source, verify the actual project/region/DB binding, existing table,
   queue and SA identities. Deploy code initially with the CURRENT runner and
   outbox enabled. Create paused queue/new recovery job and verify IAM/config.
2. Pause the OLD document-email sending Scheduler (not billing/AI/intake jobs).
   Let in-flight old /round requests/sends drain. Confirm old senders are no longer
   active; inspect SENDING/UNKNOWN operationally. Never reset UNKNOWN to PENDING
   to make a deployment appear healthy. Keep outbox enabled for new issuance.
3. Deploy the new settings with runner=tasks, keeping queue/recovery paused.
   New committed documents can already enqueue into the paused queue. Old
   scheduler-mode revisions may still leave pending DB rows during rolling
   deployment; these remain recoverable. Drain old revisions/in-flight senders
   before admitting normal task sends, not two live normal delivery mechanisms.
4. Resume the document queue and the NEW recovery Scheduler only after those
   checks. Existing due PENDING/RETRY records are recovered; do not bulk resend or
   rewrite states. Monitor successful claims, 2xx/503/auth errors, due backlog,
   recovery caps, 429 and UNKNOWN. Any real mail smoke test needs separate consent.
5. Keep old sending Scheduler paused/disabled. The old /round path in tasks mode
   only recovers, but do not rely on this during mixed old-revision rollout.

Rollback: pause Cloud Tasks queue and new recovery job, wait for active task
requests/sends (including the configured Cloud Run request timeout) to drain,
then restore runner=scheduler and its legacy identity configuration and resume
the OLD sender. Keep outbox enabled throughout. Do not purge pending DB rows,
blindly reclaim UNKNOWN, delete queues/tasks, or run two senders as a shortcut.
Pending work is still DB-authoritative; old queued task IDs are harmless against
terminal rows if tasks mode is enabled later. Off/synchronous mode is not the
recommended migration rollback because it stops creating new outbox work.

## Verification and boundaries

Tests exercise the real services with fake Google/mail transports and a shared
in-memory atomic-SQL outbox model: rollback/post-commit gating, committed enqueue
failure, stalled ADC/create cancellation, id-only bodies, exact OIDC, wrong DB,
duplicate workers/terminal/UNKNOWN handling, early retries, rate-limit caps,
lease fencing, recovery generations/caps/fairness and local/disabled modes.
The model is not a live MySQL concurrency test. No actual Cloud Tasks queue,
Google token/IAM integration, Cloud Run scale/rollout, real mail or live DB query
was exercised. Operational commands are reviewable instructions, not actions.
No schema/SQL changes are required or prepared for this increment. Frontend,
PDF renderer and accounting behavior are unchanged, so no frontend build or
paid PDF/signing benchmark was repeated.

## Official sources checked on 2026-11-28

- [HTTP task creation and authentication](https://docs.cloud.google.com/tasks/docs/creating-http-target-tasks)
- [Task API and duplicate task-name handling](https://docs.cloud.google.com/tasks/docs/reference/rest/v2/projects.locations.queues.tasks/create)
- [Queue routing, rates and retry controls](https://docs.cloud.google.com/tasks/docs/configuring-queues)
- [Duplicate execution, delays and limitations](https://docs.cloud.google.com/tasks/docs/common-pitfalls)
- [Scheduler HTTP authentication and IAM](https://docs.cloud.google.com/scheduler/docs/http-target-auth)

## Executed checks (2026-11-28)

Backend worktree dependencies independently refreshed with
`npm ci --ignore-scripts --no-audit --no-fund`: exit 0, 1179 packages. Existing
deprecation warnings; no lockfile/package change, no audit/security-fix claim.

From backend, combined check:
`npm test -- --runInBand --silent --runTestsByPath src/documents/document-email-tasks.spec.ts src/documents/document-email-task-worker.spec.ts src/cloud-tasks/google-task-transport.spec.ts src/documents/document-email-queue.spec.ts src/documents/document-email-scheduler.guard.spec.ts src/documents/document-email-issuance.spec.ts src/documents/documents-explicit-draft-issuance.spec.ts src/billing/services/billing-tasks.service.spec.ts src/billing/services/billing-completion-recovery.service.spec.ts src/billing/services/billing-hosted-completion.service.spec.ts`
— exit 0, 10 suites / 163 tests, zero snapshots, 76.593s. Mocked delivery/billing
failure cases intentionally log sanitized warnings/errors; no real mail or charge.
Then one additional queue-ID validation test was added (31 task/config tests
passed, 20.741s) and wire cancellation hardened after reviewing the actual
googleapis-resolved Gaxios 7.1.4 implementation. The final affected transport,
configuration and billing task checks were rerun, recorded below. Other tests
are reused with unchanged inputs; this is not a claimed full-suite run on the
final revision. `npm run build` after final executable changes: exit 0.

An initial build caught TS2339 from the legacy round's too-narrow return type;
the type was corrected to describe optional recovery counters. Subsequent builds
passed. Earlier bounded diagnostics passed 87 tests / 6 suites (22.287s) and
33 worker/issuance tests / 2 suites (19.525s); they are not additional unique
coverage to add to the combined count.

No frontend/build/rendering/paid signing checks were needed: those sources and
interfaces were not changed. No application server was started. Actual cloud
queue/IAM/OIDC-token delivery, live MySQL concurrency and production rollout
remain unexecuted acceptance checks for a separately authorized dev/cloud trial.
Local ignored env target was asserted keepintax-dev without opening a database
connection. No SQL/schema/data operation, external email, main integration,
push or cloud resource change occurred.

Final scoped checkpoints:

- After strict queue-ID/cancellation refinement: `npm test -- --runInBand --silent --runTestsByPath src/documents/document-email-tasks.spec.ts src/cloud-tasks/google-task-transport.spec.ts src/billing/services/billing-tasks.service.spec.ts` — exit 0,
  3 suites / 46 tests, zero snapshots, 35.416s. Billing's existing task contract
  and 10-second default remain verified. Followed by successful backend build.
- After rotating failed recovery admissions as well as successful ones:
  `npm test -- --runInBand --silent --runTestsByPath src/documents/document-email-task-worker.spec.ts src/documents/document-email-queue.spec.ts src/documents/document-email-scheduler.guard.spec.ts src/documents/document-email-tasks.spec.ts` — exit 0, 4 suites / 83 tests, zero snapshots, 23.581s.
  This includes a new slow-failure/time-cap starvation regression. Followed by
  successful `npm run build` on final executable sources. These checks overlap
  the combined 163-case run and must not be added as unique coverage counts.
- `git diff --check` passed and 11 scoped relative Markdown links were checked.

Failed enqueue admissions update only the recovery fairness marker, just like
successful admissions; this avoids repeatedly spending a round's whole time
budget on the same low IDs. Jobs remain PENDING/RETRY with the original DB send
attempt count and next_attempt_at, eligible again after the cooldown.

## Issuance wait follow-up: 500ms — 2026-11-28

Reduced only foreground post-commit task creation from 3000ms to 500ms.
Worker retry/recovery publication explicitly uses a separate 3000ms budget,
outside the issuance request, so a slow API can still recover queued work.
No environment/IAM/Scheduler/schema change is needed for this follow-up.

New composed regression uses actual DocumentsService, DocumentEmailQueue,
DocumentEmailTasks and Scheduler controller with fake Google/mail and the shared
atomic-SQL state model. It checks that outbox INSERT is before commit and create
Task is after commit, issuance stays pending through 499ms and succeeds at the
500ms timeout without rollback or mail. It simulates an accepted initial task
whose response is lost; Scheduler then publishes another task via a 1000ms API
call, proving the background path is not limited to 500ms. Concurrent deliveries
and another redelivery of that outbox ID produce one simulated send and SENT.
The repair runs after the existing age cooldown; timeout does not imply an
immediate email or exactly-once provider delivery in production.

From backend: `npm test -- --runInBand --silent --runTestsByPath src/documents/document-email-tasks.spec.ts src/documents/document-email-task-worker.spec.ts src/documents/document-email-issuance.spec.ts` — exit 0, 3 suites / 67 tests, no snapshots, 29.552s.
No real cloud/DB/mail/production check or app server was run. This simulated
clock result is a deadline correctness check, not measured cloud latency.

Backend build after the 500ms follow-up: npm run build, exit 0. Application servers were not started; no live mail, cloud/DB changes, main integration or push.
