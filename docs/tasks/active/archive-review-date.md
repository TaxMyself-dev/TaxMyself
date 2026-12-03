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
