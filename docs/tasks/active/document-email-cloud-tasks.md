# Document recipient email Cloud Tasks

- Status: WORKER_COMPLETE (local commit; no integration/push/deployment)
- Base: dd76f9b522cf743113c4b32769a3d99ba353c761 (verified local main)
- Branch: codex/document-generation-speed; existing clean related worktree fast-forwarded to base.
- Scope: document_email_outbox recipient signed-PDF email only; no billing/intake policy changes.
- Authorization: implement/test/document/local commit only; no main integration/push/deploy/live mail or schema execution.

## Plan / acceptance

Reuse the billing Google transport while isolating queues/configuration and exact
OIDC worker/recovery identities. Retain atomic outbox insertion in issuance,
bounded enqueue only after commit, id-only tasks and DB-authoritative due/claim/
lease/terminal states. Scheduler becomes an enqueue-only recovery scan in tasks
mode. Preserve legacy cron/scheduler/off behavior. Use existing columns (no DDL).
Verify rollback, enqueue outage/deadline, two workers/duplicate/terminal/UNKNOWN,
future RETRY and retry policy, exhausted/lost-task repair, fencing and no waiting
for mail. Build backend and run focused document + shared billing transport tests.
Document env/IAM/OIDC/rate limits/Scheduler and safe rolling cutover/rollback.

## Outcome / boundaries

Implemented ID-only bounded post-commit enqueue, dedicated queue + exact worker/
repair OIDC configuration, ID-scoped atomic claims and DB-driven retry schedules.
Kept existing UNKNOWN/lease/mail policies and old off/cron/scheduler modes.
Scheduler in tasks mode only re-enqueues, with fresh minute generations and age
fairness/200-job/45-second admission cap. Shared Google transport preserves
billing defaults and does not couple its configuration or queue. No schema needed.

Combined 10 suites / 163 tests passed (76.593s), then affected queue-ID/cancellation
checks rerun after narrow refinements; final backend build passed. No frontend
source changes, live DB/cloud/mail/production operations, app servers, main merge
or push. Exact commands, intermediate checks and cloud limitations are in
[runbook](../../features/document-email-cloud-tasks.md).

Final scoped refinements: transport/config/billing task checks 46/46 (35.416s),
then recovery/legacy queue/OIDC/config 83/83 (23.581s). Final backend build exit 0.
These overlap the 163-case combined check; not unique totals or a full-suite
claim on one revision. No executable change followed the final checks.
