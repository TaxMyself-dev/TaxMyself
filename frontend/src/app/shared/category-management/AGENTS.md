## Purpose
Admin-only screen for maintaining the global list of default sub-categories (the master categorization rules — tax %, VAT %, depreciation %, recognized/expense flags — that back every user's expense/income categories). Also exports/imports that list as Excel.

## Key entities/files
- `category-management.component.ts` — signal-based state (`subCategories`, filters, add/edit dialog state); CRUD against `ExpenseDataService` (`getAllDefaultSubCategories`/`addDefaultSubCategory`/`updateDefaultSubCategory`/`deleteDefaultSubCategory`); Excel export built with `exceljs`.
- `category-management.component.html` — `app-filter-tab` filter bar, results table, add/edit `p-dialog`s. The bulk-upload `app-load-file` control (backed by `load-default-categories`) was removed in Phase 2.6 of the categories redesign — that endpoint was deleted, superseded by the flat idempotent seeder (D13).
- `category-management.component.scss` — styling.

## Main flows
- The table header keeps the title on the right and add/export actions grouped
  on the left in RTL. Tax recognition (`taxPercent`) and depreciation
  (`reductionPercent`) have separate columns, including equipment rows; the
  empty state spans all 14 columns. Neither display field replaces the other.
- Header add/export buttons and add/edit dialog footer buttons use the shared
  BLACK button style. Confirmation-dialog accept/reject buttons also use the
  shared black class; table icon actions remain transparent.
- Load and filter default sub-categories (by category, isExpense, isRecognized, reportScope, isEquipment). Since Phase 6.2c the table shows the row's CARD (accountCode - accountName) and חתך (sectionName) — fields the backend's legacy shape now carries — instead of the retired `pnlCategory` string (D3); private rows (D5) show 'פרטית' in the מוכר column.
- Add a sub-category (pick existing parent category or create a new one); percent/recognition fields resolve to a SYSTEM card via the variant-card path (D1/D10) — `pnlCategory` input removed.
- Edit a sub-category: names are read-only; the selected existing SYSTEM card repoints the row, without editing card fields. The dialog closes and confirms success only after PATCH succeeds; failure keeps it open and shows an error. Delete via confirm dialog (soft delete server-side).
- The edit dialog displays read-only details of the selected SYSTEM card:
  identity, separate tax/VAT/depreciation percentages, recognition/equipment,
  account type, section/report scope, 6111 classification, status and business
  visibility. It reacts to both picker changes and asynchronously loaded cards.
  Missing/loading/error states are explicit; null values display a dash and
  zero remains zero. Preview fields never enter the sub-category PATCH payload.
  Each detail uses one full-width row with its label on the right and value
  on the left, including narrow screens; long text wraps within its column.
- Export all sub-categories to a 3-sheet Excel workbook (recognized / not-recognized / accountant view) — card name/section/code6111 come straight from the rows; the retired subAccountCode column is gone (D2).

## Related topics
- Backend: expenses (default-sub-category CRUD via `ExpenseDataService`)
- Frontend pages: admin-panel (embeds `<app-category-management>`)
