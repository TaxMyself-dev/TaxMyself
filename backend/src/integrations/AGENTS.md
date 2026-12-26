## Purpose

Ordinary Gmail and Outlook pulls currently discover and download attachments only.
Frozen and custom queries are preserved. The staged diagnostic pipeline supports
explicit link discovery. See
../../../docs/features/email-document-links.md for budgets, manual upload and runtime.

Gmail business routing: owner-only GET/POST google/:integrationId/routing manages
a mailbox default and up to 100 exact sender rules. Provider read boundaries
reload all current rules; blocked senders never reach attachment/AI calls. Query
changes restart durable pagination without discarding source identities. See
../../../docs/features/gmail-business-routing.md and email-intake/AGENTS.md.

Owns connected third-party user integrations, currently Composio-managed Gmail
document import/synchronization.

Before Google connect, the owner selects an owned business (single-business UI
goes straight to Google). GET google/routing-options returns only owned choices.
The business is frozen in oauth_states.business_number, never a callback URL
parameter. Callback revalidates ownership before provider reads and before save.
Reconnect updates only the default JSON key via JSON_SET, preserving sender rules
and sync cursors, including concurrent settings edits. The nullable state column
was explicitly authorized/applied to keepintax-dev on 2026-11-23; not production.

## Key entities/files

- `integrations.controller.ts` exposes authenticated connect, callback, import,
  status and disconnect endpoints.
- `user-integration.entity.ts` and `oauth-state.entity.ts` persist connection
  and short-lived OAuth state.
- `email-connections.service.ts` verifies managed OAuth attempts and handles revocation.
- `composio-client.service.ts` is the explicit-account, read-tool allowlist boundary.
- `providers/email-provider.ts` and `composio-gmail.provider.ts` isolate provider contracts.
- `gmail-reader.service.ts`, `gmail-drive-import.service.ts` and
  `gmail-sync.service.ts` scan, filter, import and track runs.
- `gmail-sync-cron.service.ts` performs scheduled synchronization.

## Main flows

- OAuth state must bind callback to the initiating owner and exact pending account.
  Credentials stay at Composio; never expose SDK state, signed download URLs or raw errors.
- Mailbox endpoints are owner-only; delegated/admin impersonation cannot read mail.
- Gmail integration and nightly eligible-account synchronization are available without feature switches. Preserve the separate system Drive OAuth credentials. See `docs/features/composio-email.md`.
- Manual/initial/nightly sync share date-range, overlap, concurrency and status
  rules. Imports pass through `DocumentImportService`.
- External OAuth scopes, credentials, provider contracts and live callbacks are
  approval-gated changes.

## Related topics

- `backend/src/document-import/AGENTS.md`
- `backend/src/inbound-email/AGENTS.md`
- `frontend/src/app/pages/settings/AGENTS.md`

## Manual Gmail pull date range

The manual pull dialog accepts dates shared by selected connected accounts without requiring an initial import. Server dates use the owner entitlement (trial recent calendar window; paid fixed first-bank-connection minus one year, with the documented no-bank fallback). Partial dates and combining dates with q remain rejected. Verified Gmail/Outlook connection starts the current Jerusalem month and two previous months automatically for trial and paid owners. Onboarding uses the recent endpoint with `source=onboarding`. It follows an active pull only when its query covers the required interval. Otherwise the client waits and asks again. Eligible manual pulls from the last five minutes can cover all or part of the interval. Fill missing ranges serially without advancing the automatic cursor. With verified coverage it uses the automatic NIGHTLY worker path, overlapping the last successful cursor by 24 hours, bounded by both the plan and recent calendar window. Missing coverage requires an INITIAL scan. Manual settings scans keep their own range and do not advance the cursor. Older mail is requested manually in settings after upgrade. Internal initial markers and incremental cursors remain bookkeeping, never a customer prerequisite. Nightly jobs recover uninitialized mailboxes and bound their overlap to the recent window.


## Outlook through Composio

Settings now supports Microsoft Outlook alongside Gmail. OAuth state is provider-bound;
the backend validates managed auth config, toolkit, owner, active account and identity.
Read tools are allowlisted separately per toolkit. The persisted provider selects the
reader; date windows, durable runs, owner restrictions and content-hash dedup are shared.
Historical GMAIL source/metadata names identify this shared email pipeline internally.
See `docs/features/outlook-email.md` for configuration and the verified DEV-only schema and pending live OAuth verification.

## Admin historical email import

Explicit admin routes GET admin/users/:firebaseId/email-accounts and POST admin/users/:firebaseId/email-import require FirebaseAuthGuard followed by AdminGuard (real actor). They are the narrow exception to owner-only mailbox actions: list safe mailbox metadata and start a selected owned active mailbox scan. Valid historical dates have no current-year lower bound; future and reversed/invalid ranges remain rejected. The run is MANUAL and never changes initial completion or nightly cursors. Gmail and Outlook are supported. Settings owner routes remain owner-only.

The two synthetic webinar UIDs must not reach the Composio SDK. Keep the
owner check in ComposioClientService.userId so account linking, background
reads and retries are fenced even when invoked outside an HTTP request.
