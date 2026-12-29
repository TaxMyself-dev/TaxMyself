# onboarding-mail-lifecycle

Task-local handoff, W4, base b1350d9995f7fcb1df504548c8ab73390b970562.

Requires onboarding-isolation 142a41876bdffad824c09fad1fae479fea31362a and its
backend/scripts/migrations/2026-12-29_onboarding_sessions.sql **before startup**.
No DB, schema, provider or Drive operation was performed.

* After verified OAuth, only the scoped session scan may fetch attachments into
  Drive staging. Setup does not grant general email authorization. Admission
  checks are shared across ordinary pulls, Drive work and Gmail AI claims.
  A setup hold does not consume the inactivity budget.
* Explicit onboarding authorization with findDocuments=true binds the complete
  set of active verified mailboxes and releases analysis. No unrelated Drive
  inbox walk for tracked sessions. Registration and run creation share a
  transaction and a per-mailbox lock. Existing sync-recent?source=onboarding
  follows that session. Adding &retry=true retries a failed session with current
  time eligibility and existing paid-attempt protections.
* The ten-second scheduler resumes missing starts after an interrupted client,
  refreshes derived states, and waits for all mailboxes. Individual file
  attention is terminal success. A stopped pull or terminal provider failure is
  an error. Existing five-minute inactivity handling remains active once admitted.
  A missing start fails after five minutes. A two-hour run deadline asks the
  existing lifecycle to stop further admissions before ending the session.
  Saving and acknowledgement are handled by the adjacent Home task.
* No production or real cloud validation. Existing in-flight requests may settle.
  Requires all reading processes to be upgraded together. The 10-second cadence
  depends on a healthy scheduler. Deliberate holds never replay paid AI attempts.

## Offline checks in backend

Shared helper was a temporary, untracked copy from W2 during verification.
The final helper's later business-rebind and saving-CAS additions do not alter
the functions called here with these parameters. Combine with W2 before use.

- Initial Jest direct dependencies passed (9 suites, 180 tests).
- Additional typed Jest pass (5 suites, 81 tests, overlapping above) included
  setup hold across midnight, safe admission, launch-all recovery and outcomes.
- node_modules/.bin/tsc --project tsconfig.build.json --noEmit --incremental false
  emitted no diagnostics before the final parked-duplicate and hard-stop edits.
- Final transpile-only Jest pass covered 12 suites, 205 tests. It does not
  constitute combined-branch type checking. Command below.
- git diff --check passed.

```
node_modules/.bin/jest --runInBand --globals='{"ts-jest":{"isolatedModules":true}}' --runTestsByPath src/integrations/services/onboarding-mail.service.spec.ts src/email-intake/email-run-summary.spec.ts src/email-intake/email-intake.store.spec.ts src/email-intake/email-run-lifecycle.spec.ts src/email-intake/email-worker-scope.spec.ts src/integrations/services/gmail-sync.admin-history.spec.ts src/integrations/services/email-connections.service.spec.ts src/integrations/providers/connected-email.provider.spec.ts src/integrations/integrations.controller.spec.ts src/email-intake/email-normal-mode.spec.ts src/integrations/services/user-integrations.service.spec.ts src/email-intake/email-content-intake.spec.ts
```
