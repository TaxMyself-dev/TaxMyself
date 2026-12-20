# Transaction classification by business

- Status `INTEGRATED_LOCAL`
- Task manager and worker Codex
- Branch `codex/transaction-catalog-scope`
- Worktree TaxMyself-transaction-catalog-scope
- Base `ef5048ea`

## Acceptance criteria

- [x] Both cash flow and home use the classification form's selected business. Only one business is selected automatically when there is a single choice.
- [x] Changing business or category cancels pending dependent reads and removes stale choices and tax fields. A failed load offers a scoped retry.
- [x] Category creation starts with the current selection. Adding a child requires a visible parent in the same business and income or expense catalog.
- [x] The server checks ownership, direction from the transaction amount, visibility of the pair, and any supplied child ID before a classification write. Both one-time and rule requests are covered.
- [x] Test mobile and desktop with one and two businesses.

## Scope and handoff

The interactive classification endpoint uses the current visible catalog with D4 precedence, including applicable shared entries. D10 locks and approved manual tax values retain their existing behavior. Quick classification and stored rule replay retain their separate resolution paths. No schema changes or production data access. The settings feature is on a separate branch. Main integration and publication remain pending approval.

The classification form sends an explicit businessnumber header for reads, additions and submission. Classification also carries businessNumber in the body. Missing or unavailable selections fail closed. A legacy request omitting a business can still use the transaction's effective business. A stale child ID or missing parent now requires refreshing the selection.

## Local verification

Node 20.20.2. Run each line from the repository root after installing the locked dependencies in each package.

```bash
(cd backend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 node_modules/.bin/jest --runInBand --runTestsByPath src/transactions/transaction-catalog-scope.spec.ts src/transactions/effective-classification.spec.ts src/transactions/transaction-classification-permissions.spec.ts src/bookkeeping/catalog.service.spec.ts src/expenses/expense-classification.spec.ts)
(cd frontend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.transaction-catalog-scope.spec.json --include=src/app/components/classify-tran/classify-tran.component.spec.ts)
(cd frontend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ngc -p tsconfig.app.json --noEmit)
git diff --cached --check
```

The five Jest suites passed 99 tests with isolated repositories. All 15 browser tests and application template compilation passed. Angular reported an unused import warning in the unchanged settings page. The component tests use rendered PrimeNG controls in Chrome Headless at 320, 390 and 1366 pixels with mocked HTTP. They cover business selection, submission, canceled requests, empty/error states, retry and nested creation. The initial browser run exposed leaked drawers in test teardown. The initial application compilation exposed missing signal initializers on both parent pages. Both were corrected.

No live database, authenticated end-to-end, physical device, release, Docker or cloud verification. For an integrated smoke test, open classification from both entry points, switch between businesses with distinct catalogs, add a child, and check the saved classification in the selected business.
