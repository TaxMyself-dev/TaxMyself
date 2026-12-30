# Production and schema policy

## Production access

By default Codex managers and workers must not obtain, test, or use production access.
They must not query the live production database, inspect live services, deploy,
restart services, invoke live webhooks, or request production credentials.

### Sole exception for Elazar's isolated diagnostics worker

Only Omer in Elazar's dedicated Debug environment may read sanitized
production log summaries for a specific incident explicitly authorized by
Elazar. Scope each read to that incident and time window, with expiry,
revocation and an audit trail. Return only redacted findings to the manager.
No other worker or manager may read logs or use Omer as a proxy for raw data.

The automated route requires verified isolation enforced by the diagnostics
service. A chat name, thread ID, shared connector or written policy alone
does not grant access. If isolation or scope cannot be verified, stop before
any live call. Never unlock a shared identity. No database access (including
reads), raw logs, general cloud console access, credentials, writes, retries of business
operations or changes to infrastructure are authorized by this exception.

### Supervised browser route for Omer only

Effective only once this section is integrated into main. For each incident
Elazar must explicitly authorize the incident and time range and supervise
the entire session. This route permits only the dedicated, pre-filtered,
redacted read-only Logs Explorer view. All common restrictions above apply.
Verify the browser session is exclusive to Omer and Elazar and the account
cannot access other resources or unredacted data. Supervision alone does
not establish isolation. If any condition fails, stop before opening logs.

Omer opens a fresh isolated browser session and hands control to Elazar for
sign-in and MFA. Never observe, enter, save or reuse credentials, sessions or
tokens. Resume only after Elazar hands control back. No shared connector,
other console pages, database, exports, screenshots, changes or retries.
Stop immediately on revocation, expiry, loss of supervision or unexpected
data. Hand back for sign-out and close the isolated session. Record only the
task, approved window, start/end and sanitized outcome. Platform restrictions
remain binding regardless of route.

#### Task 56 only — supervised direct search

Pending integration of this subsection into main. The private task record
defines the sole approved invoice and five-minute UTC window. Do not put
customer data in this repository. Only Omer may search for this incident
in Google Cloud Logs Explorer after Elazar signs in personally, explicitly
returns control and continuously supervises. Use the approved read-only
account and a fresh session exclusive to them. A separate OS account is
not prescribed. Other chats must not be able to use the session. If that
cannot be established, stop. Never use a shared connector.

Only for this session, a pre-created redacted view is optional. Elazar
must return control on an empty or already narrowly filtered search.
Restrict the query before execution to the approved time, service and
incident correlation evidence. Inspect only the minimum relevant status,
category and safe error fields. No broad browsing, raw payloads, identifiers
in reports, or access to unrelated records. Do not associate events by
time alone. Stop on unexpected data or inability to constrain the search.
Redact before any reporting. No credentials, database, exports, screenshots,
retries, writes or permission changes. All other safeguards above remain
binding, including audit, revocation and platform controls. Authorization
ends at the first of session end, expiry, withdrawal or loss of supervision.

Pushing `main` is source delivery only and is never a production deployment.

## Schema and data changes

- Any schema, migration, cutover SQL, or production-data change requires
  Elazar's explicit approval before implementation or execution.
- The categories/accounting redesign has no automatic migration runner. Every
  approved production schema/data change must follow the binding redesign plan
  and be appended to `docs/redesign/cutover.sql` when that plan requires it.
- Development may use only explicitly authorized development databases or
  isolated production copies and must follow their documented safeguards.
- Never start the full Nest application against `keepintax_prodcopy` without
  `NODE_ENV=production` and `SKIP_BOOT_SEED=true`.

## External systems

Changing credentials, paid services, production callbacks, API contracts, or
live webhook configuration requires explicit approval. Local mocks, unit tests,
and documented manual test procedures remain allowed within task scope.
