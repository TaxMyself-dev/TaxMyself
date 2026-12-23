# Nightly email sync logs

Base revision `2af5c804e7cd8049b85fcfc2cc56d1d71d7fdd5a`.

The 02:00 Israel-time sync writes structured INFO events to stdout for Cloud
Logging. Search for `jsonPayload.event="nightly_email_sync_started"` or
`jsonPayload.event="nightly_email_sync_completed"`. The completion event gives
total counts and separate Gmail and Outlook counts for eligible, queued,
succeeded, skipped and failed dispatches. A queued scan completes asynchronously.
The summary contains only aggregate counts and the dispatch duration.

The cron timing, account selection, concurrency limit and global Nest log levels
stay as configured. No schema or deployment configuration change is required.

Focused backend checks use the repository's Jest TypeScript diagnostics.

- `npm.cmd test -- --runInBand --runTestsByPath src/integrations/services/gmail-sync-cron.service.spec.ts src/integrations/services/gmail-sync.service.spec.ts` passed the cron suite (3 tests), with exit 1 overall due to two TypeScript cast errors in the new service test fixture.
- After fixing the fixture, `npm.cmd test -- --runInBand --runTestsByPath src/integrations/services/gmail-sync.service.spec.ts` passed (15 tests, exit 0). The cron suite evidence is reused because its executable inputs did not change.
- No separate production build under the focused-backend compilation gate. Live Cloud Logging verification is pending deployment.
