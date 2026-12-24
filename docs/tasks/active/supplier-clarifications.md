# Group clarification questions by supplier

Base: c030b71e4. The home continuation response groups eligible unanswered
transactions within the current owner and business by normalized merchant name.
Individual saved drafts are preserved when more than one exists for a merchant.
Follow-up questions with different answer histories retain their own groups.
Technical and manual-review items retain their existing behavior.

The dialog shows the transactions covered by each question. One answer is saved
as a draft on the group representative and queued for every eligible member in
one transaction. A group version covers its members so stale submissions cannot
silently include transactions the user has not seen. Each transaction is passed
through the existing model and guarded persistence flow. No schema change.

## Verification

The pre-change localhost home displayed eight open clarification transactions.
The regression fixture models three Alexander Divka entries, two Leumi Visa
entries, two Bi Practi entries and one other supplier.

On 2026-12-24, on the feature tree based on c030b71e4:

- Backend (10:31 local, session 28630): `npm test -- --runInBand --runTestsByPath src/auto-classification/continuation.spec.ts src/auto-classification/auto-classification.service.spec.ts src/auto-classification/auto-classification.http.spec.ts src/auto-classification/auto-classification.mysql.spec.ts`. 88 passed, 14 MySQL tests skipped, exit 0. A disposable MySQL run was attempted, but the Docker engine socket went away before container startup.
- Frontend (10:23 local, session 95571): `npm test -- --watch=false --progress=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/continuation.component.spec.ts`. 20 passed across both viewports, exit 0. The later backend edits did not change the tested frontend sources.
- Logs are in the Codex project workspace under supplier-clarifications-backend-retry.log and supplier-clarifications-frontend-test.log.
- Production compilation (same session): npm run build in backend and frontend both exited 0. Angular reported CommonJS and initial bundle budget warnings. See supplier-clarifications-backend-build.log and supplier-clarifications-frontend-build.log.
