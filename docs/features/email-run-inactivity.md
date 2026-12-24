# Bounded mailbox inactivity

Approved behavior: warn at 60 seconds without progress; stop at 300 seconds.
Applies to ordinary Gmail/Outlook durable runs, including existing historical work.
Staged administrator diagnostics retain their separate lifecycle.

The server stores a lifecycle clock inside existing email_import_runs.summary_json.
The signature includes scan cursor/state, normalized source totals, document stages
and normalized AI job stages. Polling, attempts, heartbeat/lease renewal and READY/PREPARING
retry cycles do not renew it. The first observation of old work starts from retained
run/source/document/job timestamps, not from the time the screen opens. Stop/retry
state persists across process restarts. Status refresh merges its summary without
erasing lifecycle metadata. Source rows are aggregated rather than loaded individually.

A ten-second watchdog and owner status checks enforce inactivity. The sweep is scoped,
processes bounded batches fairly and contains each run failure independently. Database
unavailability defers enforcement; no system can commit a stop while its database is unavailable.
No new schema, external OAuth scope, provider contract or credential is required.

WAIT_TIMEOUT and USER_STOPPED fence new scan/file/AI admission. Queued work retains
its prior stage in a short error marker and becomes blocked. Live leases are not
revoked: a submitted operation settles safely, displaying STOPPING, before its next
stage can be blocked. Drive move attempts use a 30-second timeout per account and no
implicit retries. Recovery of expired AI leases and reporting unknown paid outcomes
remain available; neither may replay a possibly paid request. Automatic initial/nightly
imports do not recreate a stopped latest run.

Owner-only POST integrations/email/runs/:runId/retry and /cancel revalidate owner and
worker scope under the run lock. Delegation/impersonation are rejected. Retrying restores
only paused stages/sources/jobs, keeps durable identities/results, rechecks current mail
date entitlement when sources remain, and never resumes unknown paid outcomes or
approved/linked/negative/deleted document work. Generic document retry cannot replace
a paused stage with a new analysis. Queue generations rotate when counters are reset;
notifications occur after commit. Cancellation preserves imported files/results and
is not a delete or refund. A completed run cannot be retroactively canceled.

Settings shows waiting, active treatment, delayed, safely stopping, stopped and canceled
states, last progress time and inline action outcomes. Waiting/delayed/stopped states
have no analysis spinner. Cancel is confirmed, and remains available after timeout. Older stopped runs remain in a closed history section with their own actions, even when a newer run starts. Action feedback stays visible at mailbox level after a canceled historical row disappears.
A retry never resets the inactivity budget merely by polling it. Existing document
error/processing retry controls remain available for completed non-lifecycle failures.

## Verification (2026-12-24)

See docs/tasks/active/mail-inactivity.md for commands, revision-specific results and
live development checks. No main integration or push is included.


## Compatibility with the new Home

The Home mail banner and onboarding collector use the same server activity labels as
settings. Retain the actual recent-run ID; a new owner entry reads retained run status
without scheduling another pull. Successful settings retry/cancel actions update Home
tracking in this tab. Ordinary pulls now process attachments only, matching main; legacy
link placeholders do not extend their completion/inactivity clocks. DEV local/test worker
isolation is preserved and does not reassign earlier unscoped QA runs.
