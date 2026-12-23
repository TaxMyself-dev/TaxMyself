# Local Gmail scan interrupted in shared DEV

Historical runs on integration 25 failed after their first page. The Composio
DEV journal showed successful Gmail message calls through 10:07:57 and no later
tool execution for the failed run. The locally configured key verified the
connected account and fetched a second page of 50 IDs. The key configured in
Cloud Run DEV returned HTTP 401, Invalid API Key, both on direct account lookup
and on the owner-scoped list. The legacy classifier mapped that response to
mailbox ACCESS.

The instrumented local reproduction used the same initial import dates and the
existing mailbox connection. Run 6aabf80b-d67d-4658-b14e-f3acae974edb saved two
pages, scanned 62 messages and recorded 11 completed or duplicate files before
the local runner exited. A separate MySQL timeout recovered during the run.
After the local process exited, the same row changed from RUNNING to PARTIAL
with ACCESS, showing another scanner could claim the scoped run. The identity
of that scanner was not recovered from its original log.

Pull logs now record first/next page, the connection lookup and tool execution
stages, and a sanitized error category. A rejected project key is CONFIG. New
local runs are tagged local in keepintax-dev and updated unscoped DEV scanners
cannot acquire a lease on local or test runs. The installed DEV schema already
has worker_scope. All scanners sharing DEV need the updated code before this
boundary applies across the environment.

The live run used the logging patch on base 08f68719d. Backend build exited 0 at
10:21:00 +02:00 on 2026-12-23. Local run PID 8700, session 70791, exited 0 at
10:23:00. The workspace verification record is email-access-repro-live.log.
The live threshold validates local source progress, rather than completion of
the full mailbox date range.

The targeted test invocations from backend were:

```text
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/integrations/services/composio-client.service.spec.ts src/email-intake/email-intake-runs.spec.ts src/email-intake/email-intake-failure.spec.ts
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/email-intake/email-worker-scope.spec.ts src/email-intake/email-intake.store.spec.ts
npm run build
```

The first invocation passed 47 tests on the logging and classification patch.
The second passed 43 tests on the final routing patch. The final build exited 0
at 10:27:46 +02:00. Session 6667 holds the routing and final build evidence.
A rolled-back DEV MySQL transaction exercised the actual compiled lease method:
the shared scanner was denied and the matching test scanner acquired the lease.
No production database, application build or credential was modified.
