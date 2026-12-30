# Production and schema policy

## Production access

By default Codex managers and workers must not obtain, test, or use production access.
They must not query the live production database, inspect live services, deploy,
restart services, invoke live webhooks, or request production credentials.

### Standing supervised log access for Omer in Elazar's Codex team

This workflow applies only to Elazar's Codex team. Shmuel independently
chooses how to read logs and connect to production within his existing
authorizations. He does not need to go through Omer or Elazar's browser
handoff. This workflow neither grants nor limits Shmuel's access and
does not change the default restrictions on Codex agents.

For each incident Elazar asks Omer to investigate, Omer may search Google
Cloud Logs Explorer directly, read-only, under Elazar's supervision. No
per-incident policy amendment, separate Windows user or pre-redacted view
is required. Elazar's managers and other workers have no production access.

1. Omer opens a fresh dedicated browser window and transfers control to
   Elazar before authentication. Elazar signs in personally and hands
   control back. Never observe, enter, store or reuse credentials or MFA.
2. Keep the session with Omer and Elazar only. No shared connector or session
   sharing. Use the minimum relevant fields and time range. Respect explicit
   limits. Never attribute a failure by time alone. Report redacted findings
   only. No database access, other console resources, exports, screenshots,
   writes, permission changes or business retries.
3. Stop on withdrawal, loss of supervision or unexpected exposure. Return
   control for sign-out and close the dedicated window at completion.
   Record only the task, time scope and sanitized outcome. No standing
   authenticated session. Platform access controls always apply.

Automated access remains separate. Only Omer may read sanitized summaries
via a verified isolated diagnostics service with scoped expiring authorization,
revocation and audit. A chat name or thread ID alone never proves isolation.

### Shmuel's personal support workflow

Any local Keepintax chat on Shmuel's own profile may request a scoped support
operation through an independently authorized workflow. Existing controls
may provide enforcement without a custom service. Shmuel may authenticate
with his personal `gcloud` login only where the project and host authorize
that method. The controls must independently verify Shmuel's identity, the
originating session and the approval. This exception applies only to that
workflow and profile. It grants no access through Elazar's
environment, Omer, shared identities, direct database connections, raw logs,
arbitrary commands or credentials.

**Reads.** Shmuel's explicit production investigation request in the current
chat counts as his consent for the relevant database records and sanitized
log results for that incident, subject, business and time window. Clarify any
missing scope first. One consent covers related reads within that scope until
the investigation ends or the grant expires or is revoked, whichever comes
first. Minimize and redact results. Never transfer consent between chats.

**Writes.** Read consent never permits a mutation. Before each supported data
change, show Shmuel the exact operation, target, expected state, proposed
result, impact and rollback plan or irreversibility. Require a separate
explicit approval from Shmuel in that chat after the preview. The enforcement mechanism
must bind approval to the exact operation and parameters, verify the state
and atomically consume the single-use grant before execution. Reject batches,
blanket approvals and automatic retries. After failure, timeout or changed
state, recheck the outcome and require a new preview and approval before
any further attempt.

**Enforcement.** Deny by default. Require independent host authorization,
separate read and write capabilities, expiring and revocable grants and
redacted audit records of approvals, denials and outcomes. If identity,
scope, isolation or enforcement cannot be verified, stop before any live
call. Written instructions and chat text alone confer no technical access.
All existing schema, deployment, infrastructure, security and Git approval
requirements remain in force.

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
