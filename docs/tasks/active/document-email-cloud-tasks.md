# Document recipient email Cloud Tasks

- Status: INTEGRATED_LOCAL (authorized; no push/deployment)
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

## Authorized local-main integration — 2026-11-28

Elazar explicitly requested local integration without push. Clean local main
dd76f9b522cf743113c4b32769a3d99ba353c761 was fast-forwarded without conflicts to
a1cb1b3abcfc0ffcf9942ea7c64ad3ac5ffebfa2, containing the Cloud Tasks implementation
and foreground 500ms limit; background retry/recovery budget stays 3000ms.

Integration verification ran on that exact main source:
`npm test -- --runInBand --silent --runTestsByPath src/documents/document-email-tasks.spec.ts src/documents/document-email-task-worker.spec.ts src/documents/document-email-issuance.spec.ts src/cloud-tasks/google-task-transport.spec.ts src/billing/services/billing-tasks.service.spec.ts` — exit 0, 5 suites / 82 tests, zero snapshots, 38.410s.
`npm run build` in backend — exit 0. Diff/commit whitespace checks passed. No
frontend changes, so no unrelated frontend build. Main launch defaults verified
4200/3000 with API http://localhost:3000/; backend ignored PORT=3000. No worktree
port/env overrides copied to main. No app servers, live mail, DB/schema/cloud
operations, main push or deployment. Documentation-only recording follows the
verified executable revision; no executable changes after this checkpoint.

Completed feature worktree cleanup: its exact path/branch/HEAD and clean Git
status were checked against main; feature commits remain reachable and branch
is preserved. No feature Node/Python/editor process or 4202/3002 listener was
found. Unique ignored environment/config/test data were backed up privately
outside Git (313 files, 92,110,624 bytes) and SHA256-verified before removal.
git worktree remove was used without force and unregistered the worktree/removed
its contents, but returned exit 1 because Windows could not remove the empty
root directory. A checked non-recursive empty-directory removal also found a
process handle holding that directory. The empty folder is retained; no force
or termination of an unidentified user process was used. This is a filesystem
cleanup limitation, not a Git/source-integration failure. The private backup path is recorded
in the ignored .test-tmp/document-email-integration-cleanup.json and the chat;
no secrets/local configuration were committed. Storage recovered was not measured.

Manual main verification and separate main-push approval remain outstanding.
Cloud Tasks resources/configuration still require separately authorized rollout.
