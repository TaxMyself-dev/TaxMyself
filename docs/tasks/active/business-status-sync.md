# Business status after settings mutations

- Status: LOCAL_REVIEW_CANDIDATE
- Branch: codex/business-status-sync
- Base: 95bfc846 (verified clean local main)
- Worktree: C:/Users/user/Keepintax/TaxMyself-business-status-sync

## Acceptance

Create and delete recompute user.businessStatus from the owner's actual Business rows: zero NO_BUSINESS, one SINGLE_BUSINESS, two or more MULTI_BUSINESS. Business mutation and status update are atomic and serialized by owner; unauthorized/missing/failed operations do not change either. Drive provisioning runs only after create commits. Settings refreshes the real-owner profile through the existing identity-safe API so subsequent account creation sees the updated status without login. No schema, production access, tax/accounting changes, authorization changes, main integration or push. Existing stale rows are corrected by the next successful create/delete; no bulk data repair is executed.

## Verification plan

Focused business service/controller and new mutation regression tests; focused settings mutation/profile-refresh tests; Nest build and Angular production build. No live DB writes or provider calls. Dependencies installed independently; ignored backend/.env copied from primary without displaying secrets. No local servers started.

## Verification evidence

- Independent installs: backend and frontend `npm ci --no-audit --no-fund` exited 0. Frontend reported the existing Node engine range warning (package ^20.11.1 vs host v24.13.0) and an npm cleanup EPERM warning. No dependency versions or lockfiles changed.
- Backend: `npm test -- --runInBand --runTestsByPath src/business/business-status.spec.ts src/business/business.service.spec.ts src/business/business.controller.spec.ts` passed 3 suites / 25 tests, exit 0, 107.54s. Checks cover 0/1/many transitions, owner-scoped queries, owner lock, failed writes aborting the transaction callback, foreign/missing ownership and post-commit-only Drive provisioning. Existing VAT/proprietor checks and delegated write restrictions also passed.
- Backend: `npm run build` passed exit 0.
- Frontend: `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.business-status.spec.json --include=src/app/pages/settings/business-status-refresh.spec.ts` passed exactly 5 tests, exit 0. Covers success after create/delete, zero remaining businesses, refresh null fallback, no refresh after failed mutation and represented-client separation.
- `git diff --check` passed. Updated instructions are in the existing nearest AGENTS.md files. No secrets or environment files staged.

## Limits

Tests use repository/API mocks; no live MySQL rollback/concurrency experiment or authenticated browser mutation was run. Transaction failure and serialization boundaries were reviewed in source and covered by focused service tests. Broader suites are not required by the selected service/component-behavior tier: no shared auth contract or accounting behavior was changed. No schema, migration, production, paid service or provider action. No bulk repair of existing statuses. New worktree servers were not started; the user's manually running onboarding worktree remains untouched.

## Final production build

Frontend `npm run build -- --configuration production` passed exit 0, hash a13f688d4e63ef9b, 297620ms, initial bundle 3.19 MB, main.95abffcbf08fbb94.js. Existing stylesheet/initial bundle budgets, CommonJS dependencies and unused InboundEmailComponent warnings remain; no limits were changed. The 25 backend and 5 frontend tests and both builds all used the final executable source; only documentation changed afterwards.

Implementation and local verification are complete. No main integration or GitHub push. Manual testing may be done from this isolated worktree; no existing user statuses were manually changed.
