# Admin mobile cards

- Status: INTEGRATED_LOCAL
- Task manager and worker: Codex
- Worktree: TaxMyself-admin-cards
- Branch: codex/admin-cards
- Base: 444e2d21b4065e1c5954aca19c917f2dd82b394a

## Outcome and acceptance

- [x] Use the shared mobile card layout for admin lists, including AI cost breakdowns, catalog, billing, client documents and bank diagnostics. Keep desktop tables.
- [x] Keep row actions and expandable details reachable. Keep Feezback progress and action feedback inline.
- [x] Exercise all 11 tabs, billing and catalog sub-tabs, populated rows, empty states and action routing in Chrome at mobile and desktop widths.

## Handoff

Frontend templates, shared card rendering, admin adapter, responsive dialog styles, fixtures and scoped test config only. No API, schema, accounting or provider changes. Fast-forwarded local main from 444e2d21 to 7c157bc1 with explicit approval. No push.

Chrome Headless 158 with Node 20.20.2, final source before documentation and commit. From worktree root, in separate shells:

```sh
cd frontend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.admin-layout.spec.json --include=src/app/pages/admin-panel/admin-layout.spec.ts --include=src/app/pages/admin-panel/admin-panel.page.spec.ts
# 8 passed
cd frontend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.admin-cards.spec.json --include=src/app/components/feezback-transactions-dialog/feezback-transactions-dialog.component.spec.ts --include=src/app/components/generic-table/generic-table.component.spec.ts --include=src/app/components/generic-table/table-actions.spec.ts --include=src/app/components/table-row-actions-menu/table-row-actions-menu.component.spec.ts --include=src/app/pages/admin-panel/admin-ai-costs.component.spec.ts --include=src/app/pages/admin-panel/admin-content.component.spec.ts --include=src/app/pages/admin-panel/admin-documentation.component.spec.ts --include=src/app/pages/admin-panel/admin-feezback.component.spec.ts --include=src/app/pages/admin-panel/tax-file-planning.spec.ts --include=src/app/shared/admin-billing/pending-receipts/pending-receipts.component.spec.ts --include=src/app/shared/admin-billing/plans/billing-plans.component.spec.ts --include=src/app/shared/admin-billing/subscriptions/billing-refund-dialog.component.spec.ts --include=src/app/shared/admin-billing/subscriptions/billing-subscriptions.component.spec.ts --include=src/app/shared/admin-billing/subscriptions/billing-subscriptions.presentation.spec.ts --include=src/app/shared/category-management/category-management.component.spec.ts --include=src/app/shared/clients-dashboard/clients-dashboard.component.spec.ts --include=src/app/shared/trans-management/trans-management.component.spec.ts --include=src/app/pages/admin-panel/admin-cards.spec.ts
# 169 passed
```

Early combined runs had 26 fixture/dependency failures and then 3 desktop assertions at mobile width. Resolved with CDK viewport observation, HTTP test providers and explicit viewport sizing. No remaining failures in the selected suites. Focused Angular compilation only. No production build or live provider calls.

Tests use fixtures, intercepted HTTP and callback assertions for sensitive actions. They verify row selection and command dispatch without real charges, refunds, deletion or user impersonation. For manual review, sign in as an admin and compare 320, 360 and 390 px with 1366 px. Expand populated rows, check the action menu, and inspect banking feedback and nested dialogs.

## Integration verification

Before integration, node frontend/scripts/start-local.js --print-config, backend PORT, server process directories, process overrides and listeners confirmed 4200, 3000 and http://localhost:3000/. After integration, git diff --exit-code 7c157bc1 HEAD and git diff --check 444e2d21 HEAD passed. Reused the 169 + 8 passing checks on the identical tree.
