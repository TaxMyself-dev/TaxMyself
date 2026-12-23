# Bound stalled mailbox work

User-approved feature extension on codex/trial-history, base d3fa0099.
Acceptance: delayed notice after one minute; persistent stop after five minutes
without progress; safe owner retry/cancel; recovery of existing stuck documents.

Risk tier: backend queue admission and owner API / frontend service and component.
Focused tests cover the modified boundaries and queue consumers. Builds cover module
wiring and the new backend/frontend contract. No full release suite, paid provider
eval, new migration, main integration or push is claimed.

## Commands and evidence

Backend (backend directory):

```sh
npm test -- --runInBand --runTestsByPath src/email-intake/email-run-lifecycle.spec.ts src/email-intake/email-worker-scope.spec.ts src/email-intake/email-run-summary.spec.ts src/email-intake/email-intake-runs.spec.ts src/integrations/integrations.controller.spec.ts src/document-ai/document-ai.store.spec.ts src/document-ai/document-ai-scheduler.store.spec.ts src/document-ai/document-ai.worker.spec.ts
npm test -- --runInBand --runTestsByPath src/email-intake/email-run-lifecycle.spec.ts src/email-intake/document-retry.policy.spec.ts src/email-intake/document-retry.service.spec.ts
npm test -- --runInBand --runTestsByPath src/email-intake/email-run-lifecycle.spec.ts
npm test -- --runInBand --runTestsByPath src/email-intake/email-run-summary.spec.ts src/email-intake/email-worker-scope.spec.ts
npm test -- --runInBand --runTestsByPath src/google-drive/google-drive.service.move-timeout.spec.ts
./node_modules/.bin/nest build --config nest-mail-wait-local.json --path tsconfig.mail-wait-local.json
node --test scripts/qa/trial-history-bootstrap.test.cjs
```

The broad focused pass was 8 suites / 117 tests passed before final lifecycle
hardening. The affected resume-policy/service pass then passed 3 suites / 111 tests.
The final lifecycle-only pass passed 19 tests. The final summary/routing pass passed 2 suites / 24 tests. Builds and bootstrap results are recorded below.
These counts overlap and are mixed-revision development evidence, not one full run.
The Drive timeout test passed 1 test. Initial diagnostic invocations had a nonexistent
spec path and an outdated routing-test assertion; corrected before passing results.

Frontend (frontend directory):

```sh
NG_BUILD_MAX_WORKERS=1 NODE_OPTIONS=--max-old-space-size=3072 ./node_modules/.bin/ng test --ts-config tsconfig.mail-wait-local.json --watch=false --browsers=ChromeHeadless --progress=false --source-map=false --include=src/app/pages/settings/gmail-integration/gmail-integration.component.spec.ts --include=src/app/services/gmail-sync-state.spec.ts --include=src/app/services/email-sync-messages.spec.ts
NG_BUILD_MAX_WORKERS=1 NODE_OPTIONS=--max-old-space-size=3072 npm run build -- --output-path=/tmp/keepintax-mail-wait-frontend
```

UI: 59 passed on final frontend inputs, including rendered wait/delay/stop, retry
feedback, confirmed cancellation and stopping without retry. Older stopped runs stay actionable after a new run starts, and cancellation feedback stays visible when an old row leaves the list. Production build passed
with CommonJS/style/initial-budget warnings (initial 3.95 MB), no errors. Earlier ngc
also passed with the existing unused InboundEmailComponent warning. Temporary UI config
extends tsconfig.spec.json, skipLibCheck:true, types node/jasmine; includes only the
three named specs and src/**/*.d.ts. Temporary Nest config extends nest-cli.json with
deleteOutDir:false; TS config extends tsconfig.build.json with incremental:false.
Temporary configs are removed before commit; no environment files are changed.

## Existing owner data

Owner-specific development inspection used the existing mailbox integration 22 for
שמואל הראל 10. No general sweep or provider was launched by the verification script.
The existing development process had already applied WAIT_TIMEOUT to old work.
Five retained runs now report STOPPED. The latest run 0ca6bd42-910d-42e9-8b9e-9febd6f624c5
has three retained files blocked with WAIT_TIMEOUT:MOVE_PENDING and one password-required
file. Older runs include 20, 6 and 13 additional timed-out move-pending files. Other
existing errors, 47 awaiting-approval records, 36 existing deletion tombstones and
password-required records were preserved.

An initial SQL diagnostic was rolled back. Owner-scoped inspect then verified persisted
stop state; retry and cancel were exercised on the latest actual run in separate
rolled-back transactions. Retry returned WAITING, cancel returned CANCELLED. All
retained document IDs and Drive file IDs compared equal before/after. No re-import,
new analysis/provider call, file deletion, account/subscription change or charge was
performed. Private state snapshot: /tmp/keepintax-mail-wait/before.json (mode 600).
Logs: /tmp/mail-lifecycle-live-dry.log and /tmp/mail-lifecycle-live-verify.log.
A temporary database connection timeout succeeded on bounded retry. Automatic permission
review timed out once; a narrower retry succeeded without weakening safeguards.

Final backend checkpoint: lifecycle 19 passed; summary/routing 24 passed; resume policy/service 111 passed (overlap as described above); Drive timeout 1 passed. Bootstrap 4 passed, verifying original billing/bank dependencies and the lifecycle store/AI-queue dependencies. Production frontend build passed on final frontend inputs; final backend build passed (exit 0) after the last SQL change. The final exact-byte Drive-claim query was also executed successfully in the rolled-back owner-specific SQL check (/tmp/mail-lifecycle-live-final-dry.log). No passing result is claimed for a repository-wide release suite.
