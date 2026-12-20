# Quick classification without undo

- Status: INTEGRATED_LOCAL
- Branch: codex/remove-quick-undo
- Worktree: TaxMyself-remove-quick-undo
- Base: a0740c0138a7e1214693ce8d561e7c3e7e53c2d1

## Outcome
Quick classification returns { classified: true }. Removed the process-local receipt, restore path and undo action. The user can cancel before saving. The success toast remains at bottom right for ten seconds. The affected row stays busy until refresh. Home lists pending rows only. To change a classification after saving, open the refreshed cash-flow row, choose a category and subcategory and confirm replacement.

Keep the client and backend in sync on rollout. An older open tab may offer an obsolete undo action and should be refreshed. No database, environment or infrastructure change. Local integration approved. No push.

## Verification
Node 24.14.0, Chrome Headless 158, isolated dependencies. From worktree root in separate shells:

```bash
cd backend && npm test -- --runInBand --runTestsByPath src/transactions/{quick-classification,transaction-classification-permissions,transaction-catalog-scope,effective-classification,classification-upsert-columns}.spec.ts src/bookkeeping/pending-classification.spec.ts
cd frontend && NG_BUILD_MAX_WORKERS=2 NODE_OPTIONS=--max-old-space-size=5000 node_modules/.bin/ng test --watch=false --progress=false --browsers=ChromeHeadless --ts-config=tsconfig.quick-classification.spec.json --include=src/app/components/quick-classification/quick-classification.component.spec.ts
git diff --check
```

36/36 server checks in six suites and 17/17 browser checks passed. The 12 matrix cases use the page handlers and refreshed row mapping with rendered confirmation, toast and manual classification components. Each starts at Home or cash flow at 320, 390 or 1366 px with one or two businesses. Checks include business scope, override consent, loading through refresh, stale cache invalidation, failed refresh, permission and reported locks, and retry on deadlock. Mock HTTP and repository fixtures. No live data, physical device or release run. Earlier release results for the base do not verify this commit.

## Local integration

Fast-forwarded main from a0740c01 to e3c7517d. Verified identical tested tree and git diff --check a0740c01 HEAD. Before integration, node frontend/scripts/start-local.js --print-config, environment.ts, backend PORT and process checks confirmed configured frontend 4200 (not listening), active backend 3000, API http://localhost:3000/ and no port override. Remote main ef5048ea checked read-only. Full release verification is recorded separately in the deployment log.
