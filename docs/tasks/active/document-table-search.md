# Document table search

- Status: `MANAGER_REVIEW`
- Branch: `codex/document-table-search`
- Base commit: `de4ad3d41`

## Business outcome

Users can search the Home document list using the same controls as the transaction list.

## Acceptance criteria

- Search matches name, type, date and amount across the full list.
- The search combines with approval and linkage filters and resets pagination.
- Users can clear document search without changing transaction search.
- The field and clear control fit the desktop and mobile list widths.

## Scope and constraints

The change is local to Home Beta. It has no schema, security, accounting,
production or external contract impact. Local main integration and push
require explicit approval.

## Verification

- Chrome Headless: 36 passed on the feature source based on de4ad3d41.
- Command: npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts --include=src/app/pages/my-account/my-account-profile-refresh.spec.ts
- Focused Angular compilation covered the changed component and template.
