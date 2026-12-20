# Category settings — isolate each selected business

- Status: `INTEGRATED_LOCAL`
- Task manager and worker: Codex
- Worktree: TaxMyself-category-business-scope
- Branch: `codex/category-business-scope`
- Base commit: `ef5048ea`

## Business outcome

The settings selector, classification rules and custom categories must agree even when requests fail or complete out of order.

## Acceptance criteria

- [x] A switch cancels both reads, closes outdated dialogs and immediately removes old rows.
- [x] A partial failure leaves no actions or false empty state. Retry uses the current business.
- [x] Editing and deleting require a rule owned by the effective user in the selected business.
- [x] Verify mobile and desktop layouts with isolated HTTP responses and server tests.

## Scope and constraints

Applies to both category settings templates and classification rule endpoints. No schema changes, production access, data migration, integration into main or push. The redesign plan D4 and D10 and the existing delegation and report locks remain applicable.

## API and handoff

GET /transactions/rules and PATCH or DELETE /transactions/rules/:id require a nonblank businessNumber query parameter. PATCH cannot transfer a rule between businesses. The service locks the owned rule, using its explicit business when present and otherwise the owned bill's business. Missing scope returns 400. Unavailable and out-of-scope rules return 404. Deploy frontend and backend together because earlier clients omit the query parameter on writes.

Manual check: with distinct data in two businesses, switch rapidly, then interrupt a load and retry. Verify the selector and both lists agree and that open dialogs do not survive the switch. Use test accounts for mutation checks.

## Verification

Node 20.20.2, independent npm ci in each package. Run each command from the repository root.

```bash
cd backend && node_modules/.bin/jest --runInBand --runTestsByPath src/transactions/rule-business-scope.spec.ts src/transactions/effective-classification.spec.ts src/transactions/transaction-classification-permissions.spec.ts
cd backend && NODE_OPTIONS=--max-old-space-size=4096 node_modules/.bin/jest --runInBand --runTestsByPath src/transactions/rule-business-scope.spec.ts src/transactions/transaction-classification-permissions.spec.ts
cd frontend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.category-business-scope.spec.json --include=src/app/pages/settings-new/category-business-scope.spec.ts --include=src/app/pages/settings-new/settings-new-categories.component.spec.ts --include=src/app/pages/settings/my-categories-tab/direct-card-preference.spec.ts
cd frontend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.category-business-scope.spec.json --include=src/app/pages/settings-new/category-business-scope.spec.ts
```

- The initial Jest process passed the six effective-classification tests before running out of heap. The remaining two suites passed 12/12 with a larger heap. No server code changed between runs.
- The initial Chrome run passed 21/22 including all seven existing checks. The desktop test incorrectly selected the row button behind the confirmation dialog. After restricting the second click to the dialog and adding a second-business edit/delete journey, all 18 focused scenarios passed in Chrome Headless 158 at 320×640, 360×640 and 1366×640. No app code changed between Chrome runs. The existing Angular reactive-form disabled-attribute warning remains.
- No live database, real financial records, external services, full release build or physical devices used. No schema or accounting policy changes.
