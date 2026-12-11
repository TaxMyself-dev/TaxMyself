# Archive approval without an extracted document date

- Branch: codex/archive-review-date
- Base: main 95bfc846 (clean at worktree creation)
- Scope: frontend archive preview date selection only.
- Acceptance: an unanalysed document with no documentDate uses its original uploadDate to open focused review; missing/invalid metadata never produces NaN date bounds; existing ISO document dates keep their year.

The table previously replaced a missing document date with the display string `-`. The dialog binding treated it as present, skipped uploadDate and constructed NaN date bounds. Archive rows now retain a separate raw reviewDate before display formatting. The dialog extracts a bounded year from supported date formats and uses the current year if metadata is absent or malformed.

Verification complete: 25 focused tests passed, Angular production build passed, full diff reviewed. No backend, database, accounting, permission, or production configuration changes. No production calls were made during implementation. Main integration, push and deployment remain unapproved.

## Focused verification

- `npm ci --no-audit --no-fund` (frontend): exit 0; 1492 packages installed independently. Existing Node engine/deprecation and optional cleanup warnings were emitted (host Node 24.13.0, declared Node ^20.11.1).
- `node node_modules/@angular/cli/bin/ng.js test --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.archive-review-date.spec.json --include=src/app/components/archive-expense-approval-dialog/archive-expense-approval-dialog.component.spec.ts --include=src/app/pages/book-keeping/archived-documents/document-retry.spec.ts`: 25/25 passed, exit 0. Includes nine dialog date cases and direct archive fallback regression. An earlier invocation with unsupported `--port=9887` stopped before tests; removed the unsupported argument.
- `git diff --check`: passed.
- Scope tier: component behavior plus direct consumer input binding. No backend tests or unrelated frontend suites required. Production build passed on the unchanged executable tree.
- Ignored backend/.env copied from primary checkout after git check-ignore verification; no root/frontend local .env files found. No secrets printed or committed. No development servers launched in this worktree.
- First production build compiled browser bundles successfully, then failed copying assets with ENOSPC (C: free space 0). Removed only this task's completed test webpack cache after verifying its absolute path, recovering 577,223,561 logical bytes; retained production webpack cache and reran the same build. No source changes since passing tests.
`n- Final `npm run build -- --configuration production`: exit 0, hash 8b430b2e42c176ae, 156504 ms. Warnings: unused InboundEmailComponent, existing CSS/bundle budgets and CommonJS dependencies in unrelated files. No production verification or backend suites run. Status: ready for explicit local main integration approval.

## Authorized local main integration — 2026-12-03

Elazar explicitly approved local main integration only, with no push or deployment. Main and feature were clean before a fast-forward from 95bfc846 to 3c7bea35. Effective main configuration was checked with `node frontend/scripts/start-local.js --print-config` and `node backend/scripts/start-watch.js --print-config`: frontend 4200, backend 3000, API http://localhost:3000/. Port 4200 was listening; backend 3000 was not listening at that check.

Post-integration focused command: `node node_modules/@angular/cli/bin/ng.js test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.archive-review-date.spec.json --include=src/app/components/archive-expense-approval-dialog/archive-expense-approval-dialog.component.spec.ts --include=src/app/pages/book-keeping/archived-documents/document-retry.spec.ts`. Result: 25/25 SUCCESS on main at 3c7bea35; Chrome launcher reported delayed shutdown. The process subsequently exited 0. The earlier post-integration session lost its tool handle without a final result and is not counted as passing evidence. Final log is stored outside the repository in the task workspace output/archive-review-date-main-tests.log.

Reused passing production-build evidence from the identical executable commit (hash 8b430b2e42c176ae); no redundant full build or backend suite. No executable change after that verification.

Feature cleanup: exact worktree C:/Users/user/Keepintax/TaxMyself-archive-review-date was clean, on codex/archive-review-date at the same HEAD as local main, without active dependent processes. Only retained ignored non-generated file was backend/.env. Backed it up privately at C:/Users/user/AppData/Local/CodexPrivateBackups/archive-review-date-20261203/backend.env and verified SHA-256 equality without printing secrets. Worktree logical size before cleanup: 1,550,668,412 bytes. Removal invoked with git worktree remove, without force; branch and commits retained. No push, production API calls or deployment performed.
`nCleanup completed successfully: worktree removed without force, branch retained. Measured drive free-space increase during removal: 1,157,648,384 bytes (concurrent machine activity may affect this measurement). Primary main checkout retained.
