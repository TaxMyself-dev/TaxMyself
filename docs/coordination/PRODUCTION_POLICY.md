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

This requires verified technical isolation and enforcement by the diagnostics
service. A chat name, thread ID, shared connector or written policy alone
does not grant access. If isolation or scope cannot be verified, stop before
any live call. Never unlock a shared identity. No database access (including
reads), raw logs, cloud console, credentials, writes, retries of business
operations or changes to infrastructure are authorized by this exception.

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
