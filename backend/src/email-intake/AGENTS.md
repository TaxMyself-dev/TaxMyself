# Durable Gmail intake

## Linked email documents

`links/` discovers and downloads public linked PDFs into the same source-item and
storage pipeline. See ../../../docs/features/email-document-links.md. Preserve
pre-attempt durable reservation, no automatic paid replay, owner/current sender
checks, scoped manual upload, pinned public-only network sockets and the separate
sandboxed browser. Ordinary mailbox pulls currently process attachments only. The opt-in staged
diagnostic pipeline retains its source selector. The offline browser fixture never grants production loopback access.

Owns persisted scan/work state. Pull, processing and confirmed-negative deletion are always available; no runtime feature switches or test-subject override. The reviewed schema must be present before starting this release. Schema preparation is not schema authorization. All claims, decisions and tombstones are owner/business scoped; never use attachment IDs as content identity. Only a complete explicit negative permits an exact-file deletion, after ownership/reference/race checks. Unknown AI outcomes are never replayed blindly. Do not start Nest, connect live databases, run imports/AI or delete files during development. No main integration, push or deploy.


## Outlook through Composio

Settings now supports Microsoft Outlook alongside Gmail. OAuth state is provider-bound;
the backend validates managed auth config, toolkit, owner, active account and identity.
Read tools are allowlisted separately per toolkit. The persisted provider selects the
reader; date windows, durable runs, owner restrictions and content-hash dedup are shared.
Historical GMAIL source/metadata names identify this shared email pipeline internally.
See `docs/features/outlook-email.md` for configuration and the verified DEV-only schema and pending live OAuth verification.
## Shared DEV worker routing

User-authorized email routing is separate from feature availability. Optional
EMAIL_WORKER_SCOPE=local/test tags runs and filters both scan and downstream claims;
unset preserves production SQL and does not require the new column. Scoped startup
requires exact keepintax-dev identity and reviewed schema. NULL historical work is
not adopted. Keep owner/business fences, global content dedup and retention intact.
See docs/features/email-worker-scope.md for guarded DEV application and the required
all-worker update before removing temporary exclusive ownership.
## Business routing

See ../../../docs/features/gmail-business-routing.md. Mailbox settings and sender
rules are owner-only; every provider call and new AI call rechecks current rules.
Block beats all defaults. Exact buyer tax identity beats sender/mailbox routing.
Source dedup is owner + mailbox + message + MIME path, independent of final
business; preserve immutable runs/items when moving the retained import row.
ROUTING_PENDING freezes the saved result/decision before a same-file move to the
existing target processed folder. Resume after Drive success/DB failure without
AI or upload. Only unedited PROCESSING claims can move. A verified completed
target duplicate is reused by relinking owned source items,
retiring the unedited source claim and marking the source import REPLACED in one
transaction. Recheck ownership/leases/claims after target Drive checksum and folder
verification. Blocked, active, rejected or unverifiable targets remain for handling.
Preserve both files; never delete duplicates in the target. Resolve classification
against the final catalog or clear it.
Three nullable JSON columns are prepared only; no database application authorized.

## Manual processing retry
Owners can explicitly retry blocked imported files via DocumentRetryService. Explicit user retry reuses saved results, follows live/queued work, and otherwise permits another analysis even after an unknown attempt. Automatic paid replay remains prohibited. Preserve transaction/advisory locking, sender rules and worker scopes. Settings retries all eligible historical work of one exact mailbox; it must not reset scans or duplicate attachments. See ../../../docs/features/document-processing-retry.md.

The scan worker drains ready leased steps within bounded bursts (100 steps or
30 seconds between step starts), retaining existing advisory/run/item locks,
worker scope and due-time checks. The 10-second cron is an idle wake-up, not a
mandatory gap after each ready step. No-progress work ends a burst immediately.

## Staged diagnostics

See docs/features/email-staged-pipeline.md. Staged runs are opt-in and use DIAGNOSTIC cursor rows, held imports and PAUSED analysis jobs. Preserve scope, ownership, paid-attempt reservations and exact-hash inspection reuse. Never persist telemetry through a second connection while holding the run row lock. The schema script is preparation only.

## Mail settings
EmailPipelineController requires FirebaseAuthGuard and AdminGuard in addition to
the mailbox owner boundary. Keep the ordinary sync-status response free of raw
provider queries. Retry visibility is a read-only policy preview; always recheck
ownership, routing, leases, AI outcomes and file metadata on execution.


## Mail inactivity

The ordinary mail lifecycle now persists one-minute delay/five-minute inactivity stops and owner retry/cancel without deleting retained files. See docs/features/email-run-inactivity.md. Polls/leases are not progress; diagnostics are excluded. Preserve queue admission fences and post-commit notifications.


## Trial-history UI integration

The merged regular-mail path is attachment-only. Lifecycle and completion checks exclude legacy @link-scan/link:* placeholders; preserve independent administrator diagnostics. See docs/tasks/active/trial-history-ui-refresh.md for source merge and combined verification.

## Decorative email images

Ordinary durable scans inspect newly discovered PNG/JPEG attachments before
storage. The legacy reader shares the same bounded image check. A generated
name plus fully decoded icon or divider geometry is required. Accounting keywords
in filename, subject or snippet and missing context restrict skips to tiny icons
and dividers. Persist only the boolean context with existing MIME metadata.
FILTERED with IMAGE_ICON or IMAGE_DIVIDER leaves the mailbox intact, creates
no Drive copy and schedules no AI job. Recovery retries and retained imports
continue on the existing path. Diagnostic staged runs are independent.
