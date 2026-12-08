## Purpose

Mixed-VAT review uses actual document VAT for recognized totals; no extra table
columns. The edit draft carries the source-currency taxable/exempt split.
Manually linked/uploaded rows keep bank display amounts separately from
`documentAmounts`, which drive editing, approval and recognized totals. Never
overwrite a linked document's VAT evidence with null bank-only defaults.

Routed pre-flight review page for extracted documents and bank/card
transactions before they become expenses. It handles `matched`, `doc_only`,
and `tx_only` rows and replaces the former overlay review dialog.

## Key entities/files

- `report-review.page.ts` owns query context, row loading, selection, row
  actions, duplicate handling, linking and approval orchestration.
- `report-review.page.html` renders the table and delegates editing to
  `app-report-review-edit-dialog`.
- `report-review.module.ts` and `report-review-routing.module.ts` expose the
  `/report-review` route.
- `src/app/services/report-review.service.ts` calls the backend preview,
  persistent edit, link, approve, archive and reject endpoints.

## Main flows
- The classification chooser handles document-only, matched and transaction-only
  rows. Annual/deferred choices remove the row after server success; tx_only
  calls `route-tx`, document-bearing rows retain the archive/annual endpoints.
  These are durable routing decisions and annual is only a saved classification.

- Regular review shows a muted-gold bank icon for transaction-backed rows and
  a gray document icon for document-only rows, followed by the supplier. The
  document type/preview link is below it; missing files show a red upload link.
  The saved/new supplier bookmark sits next to the approval checkbox in the
  selection cell, vertically centered with it, and still opens supplier editing.
- `hasPhysicalDocument` is a persisted boolean on the slim transaction, not a
  file URL or document ID. The status checkbox saves via PATCH before approval
  becomes available. Clearing it deselects the row and blocks approval again.
  A green circled check requires complete extraction or declared physical
  evidence AND a classified expense row. A missing document uses an orange
  circled exclamation. Extraction, missing data/classification/mapping and
  server-reported failures/conflicts use a red warning triangle with the specific
  explanation in its tooltip. Unclassified amounts
  show "ממתין לסיווג" instead of misleading zero percentages. Missing source
  amounts show a dash rather than zero. Permissions still gate approval separately.
- `documents_only` comes from the backend owner's Open Banking state. It has
  document-only wording and no transaction linking/upload/declaration controls.
- Exempt businesses (including exempt partnerships) hide VAT recognition and
  reporting-period columns. In regular view the recognition heading is "מוכר למס",
  with the amount and smaller percentage in separate blocks. Recognition, status
  and actions retain fixed widths; descriptive columns share the remaining width,
  preventing wide screens from spreading the status away from the amount.
  Review editing hides VAT, allocation number and
  period fields; the supplier dialog hides VAT. Column caching includes the
  exempt state so switching business cannot retain the previous layout.
- Professional layout is retained; its transaction actions allow setting and
  clearing physical evidence because the server approval guard is shared.


- Optional server routingNote identifies AI-driven business reassignment in the
  document-type cell and shared edit details. Preserve it when mapping a loaded
  document summary; never derive or change business routing in this page.
Uploaded transaction documents are analyzed asynchronously through the shared queue. The backend revalidates and locks both link targets at completion. Polling must retain the original business context; a late result must not modify a different business's view.


- `reviewRowActions` implements the unified generic-table `actions` contract.
  Regular view uses a dedicated menu in the leftmost column, after the document
  status, so actions never cover the status or attachment button. Professional
  view retains the generic-table hover/mobile actions.
- Document previews in the side panel and edit dialog use the authenticated
  `DocumentFilePreviewComponent`, scoped by document ID and business number.
  Do not embed direct Google Drive URLs that require a separate Google login.

- VAT/P&L pre-flight enters with business and period query parameters; archive
  approval may add `focusDocumentId` to load exactly one pending document.
- Editing opens `ReportReviewEditDialogComponent`. Save is blocking and
  persistent: document-owned fields use `updateDocFields`; transaction-owned
  fields use `updateTxFields`. A successful response updates the local row
  before the dialog closes.
- Matched-row classification follows the backend ownership rules. Supplier
  cascade and account/category changes must remain synchronized with approve
  payloads; do not reintroduce display-only inline edits.
- Foreign-currency document rows retain `originalCurrency` and `originalSum`;
  ILS conversion is a distinct value and must not replace the original amount.
- Bulk approval dispatches by row kind to matched, document-cash, or
  transaction-without-document endpoints. Duplicate conflicts require explicit
  user confirmation before retry.
- When no rows remain, navigation returns to the caller and marks the review as
  completed so the report/archive can refresh.
- The preview response carries `canManageExpenses`. Represented owners and
  read-only delegates retain preview/file viewing but do not receive edit,
  classify, reject, link, supplier-management, selection, or approval actions;
  backend `EXPENSES_APPROVE` checks remain authoritative.
- The regular/professional selector is actor-role UX, independent of represented
  owner context: only the real logged-in `ACCOUNTANT` or `ADMIN` may see it or
  enter professional mode. Every other actor is forced to regular view even if
  local storage contains an older professional preference. Admin view-as of a
  demo profile is an explicit exception: it behaves like a regular client and
  never exposes professional mode or its selector.

## Related topics

- `frontend/src/app/components/report-review-edit-dialog/AGENTS.md`
- `frontend/src/app/pages/vat-report-journal/AGENTS.md`
- `frontend/src/app/pages/pnl-report-journal/AGENTS.md`
- `backend/src/reports/AGENTS.md`
- `backend/src/expenses/AGENTS.md`


Every row exposes one `דחה` action and a final confirmation describing its scope. A matched row uses `reject-matched` to reject both the transaction and document atomically; tx_only uses `reject-tx`, doc_only uses `delete-doc`. Document-bearing rows retain an optional rejection reason. Cancellation sends no request; errors retain the row and confirmation. Success removes only that row, stays in review while other rows remain, and returns to the caller when empty. Auto-close is blocked while loading. Rejection persists slim.isRejected without changing isRecognized. Missing-cache transactions are silently absent; there is no financial fallback in slim.
