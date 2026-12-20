# Quick classification and automated list refresh

- Status: INTEGRATED_LOCAL
- Task manager and worker: Codex
- Worktree: TaxMyself-quick-refresh
- Branch: codex/quick-refresh
- Base commit: 1a0867f4

## Business outcome

Classification and undo update both attached transaction lists. A transient MySQL deadlock restarts the entire operation at most three times after the original attempt.

## Acceptance criteria

- [x] Reproduce a cycle between pending catalog refresh and quick classification. Update affected rows in rule, cache, slim order per category pair. Skip unchanged records and retain SQL guards.
- [x] Repeat business, confirmation and lock checks before each attempted write. Only a commit creates a receipt. Show a Hebrew failure after exhausted retries.
- [x] Invalidate the matching owner/client cache and cancel superseded reads. Refresh both retained page instances after success.
- [x] Exercise both entry points at 320, 390 and 1366 CSS pixels with one and two businesses.

## Scope and constraints

Backend transaction processing and pending catalog reconciliation. Frontend shared transaction service and quick classification control. No migration, external financial records or push.

## Handoff

Node 20.20.2. Installed per package with npm ci --offline --no-audit --no-fund. Commands from the feature root:

- cd backend && NODE_OPTIONS=--max-old-space-size=4096 node_modules/.bin/jest --runInBand --runTestsByPath src/transactions/quick-classification.spec.ts src/bookkeeping/pending-classification.spec.ts
- cd frontend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.quick-classification.spec.json --include=src/app/components/quick-classification/quick-classification.component.spec.ts --include=src/app/pages/transactions/transactions-disconnected.spec.ts --include=src/app/pages/my-account/my-account-profile-refresh.spec.ts
- cd frontend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.quick-classification.spec.json --include=src/app/components/quick-classification/quick-classification.component.spec.ts
- cd backend && node -r ts-node/register/transpile-only -r tsconfig-paths/register /tmp/kit-ul-db/refresh.cjs
- cd backend && NODE_PATH=$PWD/node_modules node -r ts-node/register/transpile-only -r tsconfig-paths/register /tmp/kit-ul-db/compare.cjs

Jest 28/28. ChromeHeadless 38/38 followed by 20/20 focused cases after adding one test only (39 distinct browser cases). Real component clicks, both page read methods and table data with simulated HTTP, including undo before earlier reads complete. No signed-in session or physical device.

Temporary local diagnostics used socket-only MySQL 8.0.36, reduced TypeORM tables, synthetic transactions and stub catalog, business and period resolution. Four forced 1213 victims (classification and undo in businesses A and B) recovered on attempt two. Four concurrent classification/undo rounds with paired refreshes restored initial rows. With a pending correction held at its first UPDATE and concurrent quick classification, the base reconciliation code hit one deadlock (slim first), current code none (cache first). Both comparisons used the new retry handler. This demonstrates the mechanism, not the specific production lock graph. Temporary schemas removed and server stopped. No known focused failures. No release build.

## Integration

Approved local fast-forward from 1a0867f4 to 3579d614 on 2026-12-20. Verified local start configuration, frontend 4200, backend 3000, process directories and API http://localhost:3000/ before merging. git diff --exit-code 3579d614 main and git diff --check 1a0867f4..main passed. Identical tree 353fed4c, so the above focused results were reused. Clean worktree removed after verified backup. Branch preserved. No push. Check a quick classification followed immediately by undo and switch between home and cash flow without manually reloading.
