# Quick classification loading feedback

- Status: INTEGRATED_LOCAL
- Task manager and worker: Codex
- Worktree: TaxMyself-quick-loader
- Branch: codex/quick-loader
- Base commit: f910947f

## Business outcome

Keep the affected row busy until its page publishes refreshed data after classification or undo. Keep undo visible while the original row is absent.

## Acceptance criteria

- [x] Home and cash flow show progress through the write and the list refresh.
- [x] Mobile menu trigger and desktop action use the selected transaction ID.
- [x] Preserve the ten-second undo deadline. An accepted undo can finish after that deadline.
- [x] End loading on errors and distinguish failed reads from failed writes.

## Scope and constraints

Frontend shared table, mobile cards, actions, quick classification and its two consumers. No API or schema changes.

## Handoff

Node 20.20.2. From the feature root after npm ci --offline --no-audit --no-fund in frontend:

- cd frontend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.quick-classification.spec.json --include=src/app/components/quick-classification/quick-classification.component.spec.ts --include=src/app/pages/transactions/transactions-disconnected.spec.ts --include=src/app/pages/my-account/my-account-profile-refresh.spec.ts
- cd frontend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.table-actions.spec.json --include=src/app/components/table-row-actions-menu/table-row-actions-menu.component.spec.ts --include=src/app/components/generic-table/table-actions.spec.ts --include=src/app/components/generic-table/generic-table.component.spec.ts
- cd frontend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.quick-classification.spec.json --include=src/app/components/quick-classification/quick-classification.component.spec.ts

ChromeHeadless 40/40 page and classification tests plus 50/50 table and menu tests. After final toast copy and icon changes, 21/21 affected quick classification tests passed again. Reused remaining results. Real components, page methods and simulated HTTP with delayed responses at widths 320, 390 and 1366, one or two businesses. No live session, physical device or release build.

## Integration

Approved local fast-forward from f910947f to 3b13a68c on 2026-12-20. Verified local launch config, frontend 4200, backend 3000, process directories and API http://localhost:3000/ before merging. git diff --exit-code 3b13a68c main and git diff --check f910947f..main passed. Identical tree 9834a2d5, so the focused results above were reused. Clean worktree removed after verified backup. Branch preserved. No push. Manually verify row progress and click undo while the table is still refreshing.
