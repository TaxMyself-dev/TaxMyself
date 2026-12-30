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
