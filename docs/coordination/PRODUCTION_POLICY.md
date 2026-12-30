# Production and schema policy

## Production access

By default Codex managers and workers must not obtain, test, or use production access.
They must not query the live production database, inspect live services, deploy,
restart services, invoke live webhooks, or request production credentials.

### Sole exception in Elazar's environment for his isolated diagnostics worker

Only Omer in Elazar's dedicated Debug environment may read sanitized
production log summaries for a specific incident explicitly authorized by
Elazar. Scope each read to that incident and time window, with expiry,
revocation and an audit trail. Return only redacted findings to the manager.
No other worker or manager may read logs or use Omer as a proxy for raw data.

This requires verified technical isolation and enforcement by the diagnostics
service. A chat name, thread ID, shared connector or written policy alone
does not grant access. If isolation or scope cannot be verified, stop before
any live call. Never unlock a shared identity. No database access (including
reads), raw logs, cloud console, credentials, writes, retries of business
operations or changes to infrastructure are authorized by this exception.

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
