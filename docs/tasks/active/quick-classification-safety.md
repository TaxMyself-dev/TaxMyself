# Quick classification confirmation and undo

- Branch `codex/quick-classification-safety`
- Base `e2fde370`
- Task manager and worker Codex

- Status `INTEGRATED_LOCAL`

## Behavior

Home and cash flow open the same confirmation dialog. A classified row shows the current category and subcategory and requires explicit replacement. Declining performs no write. An unexpected server-side classification triggers a new decision. Ordinary manual and rule overrides only prompt on typed conflicts. Report locks cannot be overridden. Quick classification remains one-time and uses the existing miscellaneous catalog resolution.

The in-page notification exposes undo for ten seconds. Each successful change refreshes the originating list. A client switch removes pending confirmations and receipts. Each opaque handle belongs to the acting and effective users. The server retains the snapshots in process for 15 seconds including transport allowance. A restart or request routed to a different process can invalidate undo. Multi-instance hosting needs sticky routing or a shared short-lived receipt store. No previous financial values are accepted from the browser.

## Contracts and checks

Deploy both packages together. POST /transactions/quick-classify requires confirmed=true and the transaction identifier. To replace a classification also send confirmOverride=true and expectedCategory/expectedSubCategory. The server checks business attribution and existing row state under write locks. POST /transactions/quick-classify/undo accepts undoToken. Invalid, expired and stale handles fail closed. Lock and permission checks apply before both operations. Expense updates join the same transaction, including journal and depreciation work. No schema changes.

Node 20.20.2. Commands run from the feature root after running `npm ci --offline --no-audit --no-fund` independently in backend and frontend.

```bash
(cd frontend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ngc -p tsconfig.app.json --noEmit)
(cd backend && NODE_OPTIONS=--max-old-space-size=4096 node_modules/.bin/jest --runInBand --runTestsByPath src/transactions/quick-classification.spec.ts src/transactions/effective-classification.spec.ts src/transactions/transaction-catalog-scope.spec.ts src/transactions/transaction-classification-permissions.spec.ts src/expenses/expense-classification.spec.ts)
(cd backend && NODE_OPTIONS=--max-old-space-size=4096 node_modules/.bin/jest --runInBand --runTestsByPath src/transactions/quick-classification.spec.ts src/transactions/effective-classification.spec.ts src/transactions/transaction-catalog-scope.spec.ts src/transactions/transaction-classification-permissions.spec.ts)
(cd frontend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.quick-classification.spec.json --include=src/app/components/quick-classification/quick-classification.component.spec.ts --include=src/app/components/classify-tran/classify-tran.component.spec.ts --include=src/app/pages/transactions/transactions-disconnected.spec.ts --include=src/app/pages/my-account/my-account-profile-refresh.spec.ts)
(cd backend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 npm run build)
(cd frontend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 npm run build -- --configuration production --progress=false)
git diff --cached --check
```

The first Angular compiler check found invalid alias syntax on an else-if branch. The corrected template compiled in Chrome. All 49 Chrome Headless tests passed. The new cases called both page handlers with sample rows from the only business or the second business and exercised the rendered confirmation and notification at widths 320, 390 and 1366. The tests check hit targets, cancellation, repeat clicks, a stale classification, report locking, client switching, the 9,999 ms and 10,000 ms boundaries and the refresh event. No full signed-in session or physical phone was used.

Initial Jest run passed 63 of 64. An added undefined argument changed the existing manual sync call. The correction uses the scoped repository manager when a transaction is active. The second run passed 28 of 28 including a new rule-conflict case. The 37 passing expense cases from the first run cover the unchanged expense implementation. Those results span two revisions. Tests use isolated repositories, with HTTP responses simulated in the browser. No real financial records, external banking services, migrations or live database tests.

Both package production builds passed. Angular reported bundle and style size warnings, unused imports and CommonJS warnings. The initial bundle is 3.73 MB against the 2 MB warning threshold. Local integration approved on 2026-12-20. No remote push.
