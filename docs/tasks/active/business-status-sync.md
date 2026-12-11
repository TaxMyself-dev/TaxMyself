# Business status after settings mutations

- Status: VERIFIED — local main integration explicitly authorized on 2026-12-11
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

## Approved local main integration — 2026-12-11

Elazar explicitly requested integrating worktree 21 into local main. This supersedes the earlier task boundary excluding main integration. No push is authorized. Keep this worktree and branch: the same request explicitly retained the other worktrees.

Prepared the candidate by merging local main `abf4b177` into feature HEAD `5bc3e75b`, without automatic commit. Git resolved the settings code and topic documentation without conflicts. The candidate differs from main only in the original eight feature files. No source correction, schema change, provider call, live DB operation, tax/accounting change or authorization expansion was required.

Verification on this combined executable tree (not reused from the old feature base):

- Backend: `node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/business/business-status.spec.ts src/business/business.service.spec.ts src/business/business.controller.spec.ts --json --outputFile=<private-record>/business-status-backend-results.json` — PASS, 3 suites / 25 tests, exit 0; TypeScript diagnostics enabled. Covers owner locking, owner-scoped count/mutations, status transitions, callback failure atomicity, ownership/delegation restrictions and post-commit Drive provisioning.
- Frontend: `node node_modules/@angular/cli/bin/ng.js test --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.business-status.spec.json --include=src/app/pages/settings/business-status-refresh.spec.ts --progress=false` — PASS, exactly 5 tests, exit 0; real ChromeHeadless and Angular/TypeScript compilation. Covers profile refresh after create/delete, null/offline fallback, failed mutation and represented-client separation.
- Environment diagnostic: independent existing feature dependencies resolve Jest 29.5.0, Angular 19.2.14 and AJV 8.12.0 on host Node v24.13.0. Frontend lockfile matches main. The main backend lockfile adds the explicit AJV root declaration; the independently installed feature already resolves the same required root version, so no dependency reinstall or lockfile change was needed.
- `git diff --check` and `git diff --cached --check` — PASS. Reviewed the main-relative executable diff and existing nearest topic documentation; both topic AGENTS files already describe the transaction and identity-safe refresh changes.
- Main local-port gate on unchanged main abf4b177: `node frontend/scripts/start-local.js --print-config` reported frontend4200/backend3000/API http://localhost:3000/ from main defaults; `node backend/scripts/start-watch.js --print-config` reported backend3000 and synchronize=false. Main has no worktree ports.json, its backend/.env PORT is3000, tracked frontend API URL is http://localhost:3000/, and no process PORT override was present. Candidate changes do not touch these configurations.

The selected tiers are backend service and frontend state. Focused diagnostics/Angular test compilation cover the changed graph; there is no template, lazy-route, dependency/toolchain or API-contract change relative to main, so no full production builds or unrelated suites were rerun. These are development integration checks, not release verification. Real MySQL concurrency/rollback and authenticated browser business mutations were not run; transaction boundaries were reviewed and mocked service regressions passed. No live database, external provider or paid model was used.

Only this documentation was updated after the passing executable-tree checks; their evidence remains applicable. Deliver by exact fast-forward of local main to the committed verified candidate. The private integration audit records the resulting commit and final main state. Elazar's personal verification of that main revision and a separate explicit approval remain required before any main push.