# Webinar mailbox flow and transaction amounts

Local work on main at 0b55cd1ab. Center the provider panel below navigation,
use shared black buttons for mail, and remove failure simulation and the
results reset from the owner flow. Mask synthetic mailbox addresses and
keep the existing mailbox keys and access checks. The bank prompt uses
the displayed code. Existing stored accounts and imports were not reset.

The fixture changes 228 of 318 transactions and 73 linked documents.
Fresh rehearsals pick up the new values. No schema changes or live writes.

Focused checks

- Backend Jest passed 18 tests with --runInBand --runTestsByPath for
  src/demo-data/onboarding/{registration.fixture,webinar-scenario}.spec.ts.
- Angular ChromeHeadless passed all nine provider tests. The separate
  setup rendering check exposed a 40px overflow at 428px viewport height.
  After compacting the results layout at short heights, setup.render.spec.ts
  and webinar-connections.component.spec.ts passed together (6/6).
  Tests use isolated includes extending tsconfig.setup-spec.json with
  polyfills, ChromeHeadless, no watch and no progress. After updating the
  two setup mail entry buttons, setup.render.spec.ts passed again (3/3).
- No authenticated live walkthrough, deployment, or external provider calls.
