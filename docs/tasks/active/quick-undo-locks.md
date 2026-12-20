# Quick classification undo under contention

- Status: INTEGRATED_LOCAL
- Task manager and worker: Codex
- Worktree: TaxMyself-quick-undo-locks
- Branch: codex/quick-undo-locks
- Base commit: 86ef312e

## Business outcome

Home and cash flow can undo a quick classification after a transient MySQL deadlock. Persistent contention shows a Hebrew message.

## Acceptance criteria

- [x] Lock the prior rule before cache and slim, matching rule deletion. Expense follows slim. The original production lock graph is unknown.
- [x] Retry only MySQL deadlock 1213 up to three times after the initial attempt. Recheck receipt expiry, transaction state, locks and classification permissions. Exclude concurrent use of one receipt.
- [x] Cover both entry points, one and two businesses, mobile and desktop, and prevent raw database errors from reaching the dialog.

## Scope and constraints

Undo service, shared component and focused specs. No migrations, remote data access or push. Existing process-local receipts and 10-second UI window remain unchanged.

## Handoff

Node 20.20.2. Independent npm ci --offline --no-audit --no-fund in backend and frontend.

- cd backend && NODE_OPTIONS=--max-old-space-size=4096 node_modules/.bin/jest --runInBand --runTestsByPath src/transactions/quick-classification.spec.ts
- cd frontend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.quick-classification.spec.json --include=src/app/components/quick-classification/quick-classification.component.spec.ts
- cd backend && node -r ts-node/register/transpile-only -r tsconfig-paths/register /tmp/kit-ul-db/check.cjs

Two initial Jest compiles stopped on test double typing and a misplaced fixture change. Corrected both. Final Jest 20/20. ChromeHeadless 18/18 using rendered controls, real page handlers, simulated HTTP and 320/390/1366 px frames. No signed-in live account or physical device.
The last command used a temporary local diagnostic script with a socket-only MySQL 8.0.36 instance, reduced TypeORM tables, test catalog and period responses. A competing transaction locked slim and requested cache while undo held cache and requested slim. MySQL picked undo as victim (1213) once per case. Both recovered on attempt two. Compared all rows before classification and after undo for an unclassified transaction and a previously classified transaction in the second business. Temporary schema dropped and server stopped. No assertion that this was the exact collision in the screenshot.
No known failing focused tests. No release build.

## Integration

Approved local fast-forward from 86ef312e to 713def5c on 2026-12-20. Verified the local launch configuration, API http://localhost:3000/ and running main frontend/backend listeners on 4200/3000 before integration. git diff --exit-code 713def5c main and git diff --check 86ef312e..main passed. Identical tree 8eb1647e, so the above tests were reused. Clean worktree removed after backup, branch preserved. No push. Manually check quick classification and undo within ten seconds from both pages.
