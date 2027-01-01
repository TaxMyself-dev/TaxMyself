## Purpose
Page for creating and managing SHAAM-compliant business documents (receipts, tax invoices, tax invoice-receipts, transaction invoices, credit invoices, price quotes, work orders) — including line items, payment details, drafts, PDF preview/generation, and the SHAAM allocation-number flow.

## Allocation requests

Submit `PENDING_ALLOCATION` to stage an invoice before supplier Approval.
`ALLOCATION_REQUEST_IN_PROGRESS` and `ALLOCATION_OUTCOME_UNKNOWN` are blocking
UI states, not retry prompts.

## Key entities/files
- `doc-create.page.ts` — main component: doc-type selection, general/user/payment forms, line items (add/edit/delete), totals calculation, draft save/load, PDF preview & create, persisted-document SHAAM allocation flow, "opposite document" flow (e.g. credit invoice generated from a tax invoice).
- `doc-create-builder.service.ts` — builds form field configs, line-item table columns, summary rows, currency/card-company option lists.
- `doc-create.service.ts` — HTTP calls to backend `documents` module: doc indexes/settings, doc lines, create/preview/generate-pdf, rollback, drafts (save/load/delete), client CRUD.
- `document-leave.guard.ts` — route departure protection, delegating the save/discard decision to the current editor.
- `doc-create.interface.ts` — `IClient`, section/field data shapes.
- `doc-cerate.enum.ts` (sic) — `DocumentType` enum + Hebrew display names, default doc-number start ranges, `LineItem`/`DocumentTotals`/`DocumentSummary` types, bank list.
- `doc-create.module.ts` / `doc_create-routing.module.ts` — Angular module wiring (PrimeNG dialog/table/etc.), routed at `/doc-create`.

## Main flows

- Original and copy downloads from issuance and incomes use `<Hebrew document type> - <recipient name>.pdf`. Omit the separator and recipient when blank. Storage paths and uploaded-file naming stay unchanged.
- The optional recipient ID field checks nine digits and the Israeli check digit during entry and on prefill. Allocation preflight repeats the check. This does not verify identity or VAT registration.
- SHAAM draft restoration requires the callback's explicit continue-document
  action and scopes browser-session context to the effective user's businesses.
  A dedicated `:shaam-return` snapshot freezes the exact editor before OAuth,
  independently of ordinary workspace autosaves. Both invoice types stage
  the same versioned allocation draft before leaving, so it also remains in
  the incomplete list if OAuth is abandoned. Continuation uses its new version,
  or loads that exact ID if the snapshot is missing. For older continuations,
  legacy server recovery queries only that business/type, never other drafts.
  Stale or missing context leaves the editor empty. Persisted
  payment rows are normalized from the database's `paymentAmount` field to the
  frontend's `paymentSum` field, retain sequential line numbers, and immediately
  recalculate the payment total before the restored document can be issued.
- Immediate automatic allocation checks the outgoing invoice date, issuer and
  recipient number formats and amount ranges before creating the pending
  document. Local failures leave the editor and draft intact. Manual and
  deferred issuance continue to use their existing validation paths.
- On allocation failure after persistence, use the shared allocation-feedback
  formatter for guidance and support metadata. Never display raw provider text.
  Continue to the incomes page where the pending warning reads durable status.
- For tax invoices and combined invoice receipts, the page first receives
  draftId/version. Approval takes the locked draft identity only. Deferral
  leaves a visible unissued draft with no number, journal or PDF. Display the
  unfinished status and reporting exclusion in a compact editor notice.
  Combined invoices also warn that the receipt is unissued and that any
  payment received must be recorded on time.
  White actions in the allocation decision
dialog use the shared `WHITE_BORDER` variant and therefore have a black outline.
  The dialog's X updates its visibility via `visibleChange` and returns to
  editing the same document without starting issuance or requesting allocation.
  Choosing "הפק מספר הקצאה באופן ידני" holds the reference on the draft,
  then navigates to the incomes page with `autoOpenAllocationFor` so the existing
  populated manual dialog opens immediately.
  Automatic allocation immediately shows a continuous loading dialog. Its
  first phase says the Tax Authority connection is being checked; after a usable
  connection is confirmed it switches to allocation issuance and remains open
  while the pending document is saved and the SHAAM request completes.
- Select document type and issuing business; auto-fill/select recipient client (create/update/delete clients).
- Above document details, show the type and next number from the selected
  business/type counter without thousands separators. The initial-number dialog
  can be reopened only when the server says the owner can edit that unused series. Save through the
  business numbering endpoint. Conflict refreshes numbering and editability;
  switching business/type cancels stale reads and saves in the editor state.
- Build line items with VAT/discount calculation, running totals.
- Configure payment details per method (bank transfer, credit card, check, cash, app). The desktop selector uses the current PrimeNG `Tabs` API; do not reintroduce deprecated `TabMenu`, whose PrimeNG 19 dynamic styles conflict with `Tabs`/legacy `TabView` based on load order.
  Saved desktop payments can be edited (pencil → "עדכן תשלום"/"ביטול") via `editingPaymentIndex`; mobile edits share `replacePayment`. `paymentLineNumber` is renumbered on delete.
- Save/load/delete drafts before finalizing.
- Preview PDF, create the document, and roll back a created document if needed.
  Preview rendering is platform-split: desktop browsers open a normal browser tab
  (`FilesService.previewFile3`), while mobile viewports and installed PWAs render
  the same Blob in-app via `components/pdf-preview-dialog` (pdf.js → canvas),
  with explicit `dir="ltr"` on each PDF canvas while the surrounding dialog stays
  RTL. Inherited RTL canvas direction corrupts glyph placement, including Hebrew,
  Latin, dates and amounts; PDF coordinates already define the text positions.
  because Chrome on Android never displays an embedded PDF inline.
  Desktop preview does not request a fixed-size popup. It uses the available
  browser window area; browser full-screen/F11 remains user-controlled.
- `documentRequestBusy` combines create, preview and persisted-allocation loading.
  Both action buttons are disabled while busy, and create/preview/pending-create
  entry points also reject overlapping calls. Each owning observable releases its
  loading flag via finalize, including synchronous payload errors through defer.
  Merely rejecting a confirmation does not release another request's lock.
- Desktop preview opens synchronously in the click handler and immediately writes
  an accessible RTL loading page through `services/pdf-preview-tab.ts`. Success
  replaces that document with the PDF viewer; failure leaves a static error with
  a close action and a toast, without upstream details. Blocked tabs fall back to
  the existing in-app viewer. Closed/navigated tabs do not strand the lock.
  FilesService opens a replacement document before writing the final viewer,
  attaches URL cleanup after replacement, and revokes the URL if writing fails.
- Focused request tests: `ng test --watch=false --browsers=ChromeHeadless
  --ts-config=tsconfig.doc-preview.spec.json
  --include=src/app/pages/doc-create/doc-create-request.spec.ts --progress=false`.
- Manage allocation numbers: the above-threshold decision dialog starts SHAAM
  OAuth when needed. With a valid connection it stages the invoice,
  requests allocation, and finalizes it as one user-visible action.
  Deferring leaves the same pending record resumable from the incomes page.
  Tax invoices and tax invoice-receipts at or below the applicable threshold
  may request the same flow voluntarily. This choice is off by default, requires
  a recipient business/tax number, and resets when document or business context
  changes; the mandatory above-threshold dialog and wording remain separate.
  The connection pre-flight redirects to OAuth only when the backend explicitly
  reports that no usable grant exists. Refresh/network/server errors show a
  retry/support message and never start another authorization. A tsandbox
  business outside the backend allowlist gets a dedicated demo-business message.
- "Opposite document" flow: generate a related document (e.g. credit invoice) prefilled from a parent/source document, optionally closing the parent.
  The caller passes the selection in transient Router navigation `info`, captured
  at page construction and consumed once. Never restore it from `history.state`:
  refresh and Back/Forward must not replay an earlier source-document action.
- Negative-receipt prefill reconstructs persisted line totals even when VAT
  is zero, retains the source currency and normalizes original payments with
  negative amounts and their method/date/bank/check/card metadata. Complete
  negative receipts pass issuance readiness only with matching negative
  payments; other document types retain positive-amount validation. Missing,
  zero or mismatched payments still block preview/create. The negative amount
  remaining can also prefill the payment entry form for manual completion.
  Focused regression: `ng test --watch=false --browsers=ChromeHeadless
  --ts-config=tsconfig.negative-receipt.spec.json
  --include=src/app/pages/doc-create/negative-receipt.spec.ts --progress=false`.

## Related topics
Backend: documents, clients, shaam
Frontend pages: my-account (entry point via "create document" dashboard card)
Frontend components: add-client (`AddClientComponent` — opened via PrimeNG `DialogService` for "add new client", in both create and edit mode), input-autoComplete (`app-input-autocomplete` — the recipient picker that selects an existing client)

## Profile avatar
- The document-page header uses the currently selected business logo through `AccountImageComponent` with its business ID. Without a valid selection it falls back to the effective user’s primary business number, then PRIMARY proprietor/first available business. A selected business without a logo shows the existing placeholder, never another business or the user profile image. The component reloads/cancels on business/context changes; issuance and payment flows are unchanged.

## Discount calculation

`calculateVatFieldsForLine` converts an INCLUDE discount to net in
`disBefVatPerLine`; `updateDocumentTotalsFromLines` aggregates that before-VAT
value rather than the gross `line.discount`. Synthetic 1180 incl VAT / 118
discount / 18% therefore produces a net discount of 100 and matching line and
document totals of 1062. EXCLUDE/WITHOUT continue to use the entered discount
unchanged. `doc-create-discount-audit.spec.ts` covers all three paths;
`tsconfig.doc-discount.spec.json` isolates its ChromeHeadless tests.

## Bank transfer instructions

Only transaction invoices and tax invoices allow optional `transferDetails`
(bank, branch, accountNumber, beneficiary). This is a nullable document snapshot,
separate from received payments; it never affects accounting or payment totals.
The four fields are always visible on supported document forms. They must be all
blank or all complete; blank forms send null and omit the PDF section. Text
preserves leading zeros. Drafts
and pending-allocation finalization retain the snapshot. Business/type changes reload business defaults; reset clears the form.
Draft restoration retains its own snapshot. See `docs/features/business-bank-defaults.md`
from repository root for the explicit pre-issuance save decision and schema rollout. PDF output escapes values and isolates account
and branch identifiers LTR. Apply the additive nullable JSON column SQL before
boot/deployment; see `docs/features/document-bank-details.md` from repository root.


## Partial workspace and explicit drafts

Normal entry and refresh start with blank document content; browser workspace
snapshots are never loaded automatically. DocumentWorkspaceStore remains an
internal snapshot store, keyed by authenticated actor/effective owner and cleared
on logout. Explicit saved drafts preserve partial forms, uncommitted inputs,
expanded fields and editing positions. The separate SHAAM return snapshot is
loaded only by explicit continuation after OAuth. Restore uses current businesses
and fresh server indexes; it does not trust saved numbering/allocation. Save as Draft clears
the whole page only on successful server confirmation. The standalone Clear action
was removed on 2026-11-26; automatic document reset remains. A committed pending
allocation also clears the mutable workspace to prevent a second issuance.

After a successful issuance, draft save, or any shared document reset, reselect
the sole currently available business and hide its selector. Multiple/zero
businesses retain the blank selection and visible selector. Restore the business
through `setSelectedBusiness` after clearing document content and before saving
the empty workspace/marking it clean; recipient, rows, payments and draft identity
remain cleared. The workspace regression covers zero, one and two businesses.
Run it in isolation with `npm test -- --watch=false --browsers=ChromeHeadless
--ts-config=tsconfig.document-reset.spec.json
--include=src/app/pages/doc-create/document-workspace.spec.ts --progress=false`.

Durable drafts use /documents/drafts with id/version. Opening replaces work only
after explicit confirmation. Conflict responses preserve the local work and expose
Save as Separate Draft. The agent adapter uses the
shared backend contract in docs/features/document-drafts.md from repository root.

Focused entry checks: npm test -- --watch=false --browsers=ChromeHeadless
--ts-config=tsconfig.document-entry.spec.json
--include=src/app/pages/doc-create/document-leave.guard.spec.ts
--include=src/app/pages/doc-create/document-workspace.spec.ts
--include=src/app/pages/doc-create/negative-receipt.spec.ts
--include=src/app/pages/shaam-callback/shaam-callback.page.spec.ts --progress=false.

### Unsaved document departure

The lazy editor route has a canDeactivate guard. Changed form content (including
unfinished line/payment inputs), committed rows and source metadata trigger the
existing confirmation dialog with Save as Draft / No need. X/Escape stays; only
explicit discard permits leaving without saving. Concurrent navigation shares
one pending decision. Save returns an awaited success result; errors, version
conflicts, missing business/type and active document requests prevent departure.
The page clears only after server confirmation. Fresh empty pages, unchanged
explicitly loaded drafts and successfully reset editors are clean. Section
expansion and asynchronously fetched numbering defaults do not count as edits.

Attach beforeunload only while content is unsaved, removing it on reset/destroy.
Tab close/reload uses the browser's generic leave/stay warning; custom save
buttons and reliable asynchronous saving are unavailable there. This never
authorizes automatic restoration. The exact successfully stored SHAAM return
snapshot bypasses the native warning during OAuth departure; subsequent edits
or an OAuth initiation error restore protection. In-app departures still ask.

## Business-owned transfer defaults (2026-11-25)
Supported new document forms fill the selected business's saved transferDetails;
draft snapshots take precedence. Before issuance, new/changed/cleared defaults
require an explicit permanent vs document-only vs return-to-edit choice.
Preview does not save defaults. Existing issued snapshots are unchanged.
See docs/features/business-bank-defaults.md from repository root.

Bank transfer fields use app-input-select with the existing document bank list.
Store bank names in transfer snapshots; retain legacy saved values as a visible
choice until explicitly replaced. Local preview requires the configured PDF
renderer (currently loopback 8082) as well as backend/frontend. See
docs/features/business-bank-defaults.md from repository root for repair evidence.

Desktop Saved Drafts lives in the upper-left header and appears only for confirmed
saved drafts in any available business. The availability scan is identity-scoped,
bounded to four concurrent existing business-list requests and refreshed on scope
changes and draft mutations. Keep it independent of the selected editor business.
Mobile retains the shared draft menu with no Clear action.

## Advisory PDF entry preload

`setSelectedBusiness` starts the selected issuer preload once per business
selection/page entry, including draft/opposite context restoration. It sends
only issuer number, does not join documentRequestBusy, and silently tolerates
failure. Subscription cancels on business change/destruction; backend current
ownership remains authoritative. See docs/features/pdf-entry-logo-2026-11-26.md.

## Document action placement (2026-11-29)

Desktop create/preview/Save as Draft and conflict-only separate-save share the
bottom action group. The desktop page uses a full-height flex column to keep
actions at the bottom even before document fields appear, while long forms push
them below the content. Do not add a desktop fixed banner, shadow or border.
Only Saved Drafts remains in the top-left header, conditional on hasSavedDrafts().
Save remains visible without existing drafts; preserve its disabled predicates.
Mobile (<=768px) retains its fixed 50px action row plus safe-area inset/menu.
Use the application's shared app-p-button for desktop draft actions.

## Chat draft entry
Authenticated links with draftId/businessNumber require confirmation before any full draft load, including on a blank page or after refresh. Explicit selection in Saved Drafts opens directly on a blank editor and confirms replacement when work exists. Payload-only drafts restore email preference and expand fields needed to retain currency/address/withholding values. Customer lookup uses the selected issuing business and clears suggestions on business changes. See docs/features/agent-document-drafts.md.

Validate pending allocation before automatic, deferred and manual creation.
Keep the draft and display the server's ALLOCATION_PREFLIGHT guidance on failure.
