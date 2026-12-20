## Purpose
Container page + tab shell for day-to-day bookkeeping: issued documents (incomes), expenses, clients, suppliers, and (currently hidden) tasks — each a lazy-loaded child route/module under `book-keeping/`.

## Pending allocation documents

The incomes page reads the sanitized allocation status before acting. It never
calls customer-side recovery. `PROCESSING` and `UNKNOWN_OUTCOME` block resend
and finalization without an allocation; a stored allocation resumes local work.
Pending documents already have their journal entry and participate in reports,
but have no PDF until allocation is completed or the user explicitly finalizes
without one. The allocation action opens one choice: automatic SHAAM allocation
(or navigation to the connection settings when disconnected) or the manual
document-details, Tax Authority link and allocation-number entry flow. Every
white action button in this allocation-completion flow uses the shared
`WHITE_BORDER` variant so it retains a visible black outline. The manual dialog
shows the portal-ready request type, reference number, customer identifier,
date, pre-VAT amount, VAT amount and line descriptions as selectable read-only
fields, so the user does not need to open the pending document/PDF.
The method-choice dialog's `onHide` must preserve `pendingFinalizeRow` while
the manual allocation dialog is open; PrimeNG also emits that event for the
programmatic hide that occurs during the transition.

## Key entities/files
- `book-keeping.page.ts` — `BookKeepingPage`; renders the current PrimeNG `Tabs` navigation for child routes, filtered by feature access (`AccessService.getFeatureState` for `DOCUMENTS_LIST_TAB` / `EXPENSES_LIST_TAB`), and tracks the active tab from the current URL. Do not reintroduce deprecated `TabMenu`: in PrimeNG 19 it collides with legacy `TabView` dynamic styles under the shared `tabs` style key.
- `book-keeping-routing.module.ts` — lazy-loads child modules: `incomes`, `expenses`, `clients`, `suppliers`, `archived-documents`, `tasks` (client-tasks); `incomes`/`expenses` are gated by `ModuleAccessGuard`.
- `incomes/incomes.page.ts` — `IncomesPage`: lists issued documents (invoices/receipts), supports client-side free-text search across the displayed document fields, and resumes pending SHAAM allocation. Resume requires explicit confirmation containing the document number, then attempts official recovery first; only a definitive not-found result permits a new Approval request. Uses `DocumentsService` and `ShaamService`.
- `expenses/expenses.page.ts` — `ExpensesPage`: lists/manages P&L and annual-report-only expenses and file attachments by document date (independent of VAT claim periods), with client-side free-text search in both expense tables. An asset acquisition appears only in its acquisition-date range while generated depreciation remains journal-only. Its formatted table amount is display-only; it retains a separate raw ILS amount for edit prefill, while the manual-expense dialog prefills foreign rows from `originalSum`/`originalCurrency` and sends those source values back for server-side conversion. Fixed assets expose both the statutory depreciation rate and the separate income-tax recognition percentage. Uses `ExpenseDataService`, `FilesService`.
- `clients/clients.page.ts` — `ClientsPage`: lists/edits/deletes the business's own clients (used for invoicing), via `DocCreateService.getClients/deleteClient` and the shared `AddClientComponent` dialog.
- `suppliers/suppliers.page.ts` — `SuppliersPage`: lists/edits suppliers via `ExpenseDataService` and the shared `AddSupplierComponent` dialog.
- `archived-documents/archived-documents.page.ts` — unified document/expense archive with client-side free-text search that composes with status and document-type filters. It also shows recognized unmatched bank/card transactions from `slim_transactions` while they await approval and routes their approval through the existing transaction-without-document flow. Deleted Drive documents are hidden by default, visible through the deleted-status filter, previewable, and manually restorable; delete/restore are file-scoped and preserve accounting history.
- `client-tasks/client-tasks.page.ts` — `ClientTasksPage` (route `tasks`, tab currently hidden in `book-keeping.page.ts`): shows the user's own report workflows (VAT/advance-tax/annual), lets self-served users mark/dismiss/file, or delegated users confirm upload-completion to their accountant. Uses `ReportWorkflowService`.

## Main flows

- The archive uses one uniform table for final document and source outcomes.
  Email rows appear only after both pull and analysis terminate. Download failures
  share one status with per-row original-source/upload actions. No separate panel
  or bulk retry toolbar. Owner/business checks and stale-response guards remain.
  See ../../../../../docs/features/email-document-links.md.

- Archive rows include the server's optional routingNote in a searchable 'שיוך
  לעסק' column. AI-driven business transfers retain source-mail identities and
  the existing Drive file ID; archive approval details show the same note.

- All issued-document, expense, archive, client and supplier tables pass the
  unified generic-table `actions` input; mobile menus are automatic and use
  the same predicates as desktop. File-independent page actions have no file
  requirement. Issued-document preview/download/cancel/opposite actions retain
  their stored-file requirement; allocation actions remain available without
  a file and precede them. Opposite-document visibility reads docStatusOriginal
  before the translated status label. Archive permission/status predicates now
  apply on mobile too.
- Tab navigation between incomes/expenses/clients/suppliers (tasks hidden), each tab lazy-loaded as its own module/route.
- Incomes: list documents and safely recover/resume Tax Authority allocation for persisted pending invoices; a stored allocation finalizes without another Approval request.
- Cancelling a receipt loads its complete source through `getDocDetails`
  (issuer, receipt type and number), including raw amounts and payments,
  before opening the negative receipt. A failed read keeps the user on the
  list with an error; formatted table totals are not used for this prefill.
  Opposite-document selections travel in transient Router `info`, not persisted
  navigation state, so refresh/Back cannot replay the cancellation or its parent link.
- Expenses: list/filter expenses, split between regular and annual-report-only.
- Clients/Suppliers: simple CRUD lists backing invoice/expense creation elsewhere.
- Archive: filter/preview Drive documents, pending classified transactions and transaction-only expenses; approve authorized pending transactions, or soft-delete/restore Drive documents without deleting their retained file.
- Archive source cells distinguish transactions, Drive, email, WhatsApp and
  manual expenses with a compact, source-colored icon plus label on desktop
  and mobile. The archive filter bar includes an independent source selector
  whose default is all sources. The open page refreshes quietly while
  background intake creates new review rows.
- Client tasks (when enabled): confirm data upload to accountant, self-mark VAT/advance-tax/annual reports as filed, view stored report PDFs.

- Expense edit/delete/file actions follow server-provided
  `canManageExpenses`. In the archive an authorized accountant can edit and
  explicitly approve pending manual expenses; represented owners see the
  pending item without edit/approval actions.

## Related topics
- Backend `documents` (incomes/`DocumentsService`), `expenses` (expenses & suppliers/`ExpenseDataService`), `clients` (clients tab), `report-workflow` (client-tasks tab).
- Frontend `doc-create` — `clients.page.ts` uses `DocCreateService` to fetch/delete clients (the client list feeds document creation).
- Frontend shared `add-supplier`, `add-bill`/`AddClientComponent` (dialogs opened from these list pages).
- Gated by `AppFeature`/`AppRoute` access-control (`ModuleAccessGuard`, `AccessService`) — ties into `billing` module plans.

## Manual retry in archive
Final blocked rows expose server-validated per-row retry and manual review actions; there is no selection toolbar. Never infer a paid-call retry from ERROR alone or change accounting approval. See ../../../../../docs/features/document-processing-retry.md.

Blocked file rows expose a server-validated retry action; selected retry uses Drive identities and itemType/id checkbox keys. Never infer a paid-call retry from ERROR alone or change accounting approval. See ../../../../../docs/features/document-processing-retry.md.

## Business customer lists
The customers tab lists and manages contacts in the chosen business. It defaults to the numbered PRIMARY business or the first numbered business in server order, preserving a valid manual choice. The picker is hidden for a single business. The accountant clients panel is a separate delegation feature. See docs/features/agent-document-drafts.md.
