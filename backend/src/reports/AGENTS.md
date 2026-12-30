## Purpose
Generates every report view/export (VAT, P&L, ledger, advance income tax, depreciation/Form 1342, SHAAM uniform file) from journal entries, expenses and transactions, and owns the pre-report "review" pipeline that reconciles OCR'd documents with bank transactions before a report is generated.

## AI agent read-only use (Phase 3)

`AgentBooksService` calls the existing journal P&L, VAT and advance-tax
builders without changing their calculations. It does not run P&L
depreciation preparation. `getReportPreview` accepts `readOnly: true` to
skip inbox processing, pairing and matching; existing screen callers keep
their behavior. `ReviewTxSummary.ilsConversionRecorded` distinguishes a
stamped ILS amount (including a valid 1:1 conversion) from the original
foreign-amount fallback. The agent never labels that fallback as shekels.

## Key entities/files

- Document-side review summaries expose only a minimal optional routingNote for
  AI business reassignment. Buyer identity audit remains on the stored document;
  no raw AI response/contact payload is added to report-review responses.
- `reports.service.ts` — `ReportsService`: VAT/P&L/ledger builders (from journal entries), advance income tax, Form 1342 depreciation, SHAAM uniform-file export (`createUniformFile`), PDF export wrappers, submission tracking (`markReportAsSubmitted`/`getReportSubmissionStatus`). Uniform-file counters and summaries are scoped to one generation (never service-wide), and `createUniformFile` returns the Windows-1255 `INI.TXT` and `BKMVDATA.TXT` buffers alongside the backward-compatible ZIP result so a later SHAAM uploader can transmit the two files separately. Callers may provide a validated 15-digit generation ID and generation timestamp; those values make the raw artifacts reproducible for persisted SHAAM idempotency/restart checks while the download flow keeps its random/current defaults. Before packaging, `uniform-file-validator.ts` enforces the format-1.31 byte lengths, CRLF framing, sequential BKMVDATA numbering, opening/closing records, INI totals, shared identifiers, lexical date/time/number/amount formats, B100-account references to B110, required C100-to-D110/D120 detail records, and reconciliation of C100 document totals with their detail/payment totals. D110 field 1267 retains the pre-discount line amount so it reconciles with C100 field 1219, while field 1266 carries the negative discount. D120 payment types are normalized from either numeric enum values stored as varchar or symbolic enum keys, so field 1306 always contains the required one-digit code. B110 reads the business's active effective CLIENT > ACCOUNTANT > SYSTEM chart, emits its section as the trial-balance identity and `code6111` when available, and calculates opening balance before the cut plus debit/credit movement inside it from business- and user-scoped journal rows. Alphanumeric uniform-file fields are right-padded and numeric fields left-padded. Customer/vendor address and tax-ID fields remain placeholders because there is no dedicated counterparty sub-ledger; M100 is deliberately empty because there is no inventory ledger, rather than emitting synthetic inventory. VAT and advance-income-tax turnover share the same journal income summary (`40000`, `40010`, and output VAT `2400`) and VAT-period membership rule, so their automatic income figures cannot diverge for the same period; withholding at source remains document-derived. VAT membership follows `journal_entry.vatReportingPeriod` (with a legacy NULL/date fallback); its input breakdown also returns both legacy `expense.file` and Drive `sourceDocumentId`/source filename metadata so the UI can open the same evidence shown on the expenses screen. P&L membership follows `journal_entry.date` only, so changing VAT cadence cannot remove entries from its accounting year. Generated depreciation keeps its full accounting amount while the P&L-recognized `amountForTax` follows the source asset's immutable `taxPercentSnapshot`; already-materialized years are refreshed when the asset is edited.
- `report-review.service.ts` — `ReportReviewService`: unified pre-report review pre-flight (`previewCheck`, `getReportPreview`, `approveMatched`/`approveDocCash`/`approveTxNoDoc`, `linkDocToTx`, `uploadDocAndLinkToTx`, `archiveDoc`/`deleteDoc`/`unpair`/`rejectTx`). Kept separate from `ReportsService` (generation) by design. `approveTxNoDoc` preserves the slim row's already-selected reporting period and requires a current financial cache row; missing-cache transactions are silently omitted from review and archive. Since Phase 6.1 (D9), `getReportPreview` resolves every row's classification against the merged catalog ONCE per preview (`classifyReviewRow`, via `CatalogService.getMergedExpenseCatalog` + delegation-aware `CatalogContextService.forUser`) — names win over the OCR-time stamped `extracted_document.subCategoryId` (a saved supplier's names override the OCR guess in `toDocSummary`), the stamped id is the fallback for renamed rows. Tested in `report-review-classification.spec.ts`.
- `matching.service.ts` — `MatchingService.matchDocumentsForBusiness`: auto-pairs pending `ExtractedDocument`s with unmatched `SlimTransaction`s per business/period (type-specific windows up to 60 days, exact amount and stronger merchant evidence beyond three days, close competitors left open; see evidence-window.md and evidence-recommendations.md).
- `vat-report-pdf.ts` / `pnl-report-pdf.ts` / `depreciation-report-pdf.ts` — PDFKit renderers for the RTL Hebrew report PDFs. The depreciation renderer follows the Form 1342 eleven-column layout and avoids browser print headers.
- `pdf-shared.ts` — shared PDF helpers; owns the full VAT compliance footer, the creator-only footer used by P&L/depreciation, and the RTL/Hebrew word-order layout fix for pdfkit.
- `dtos/*` — one request/response DTO pair per report type, plus `report-review.dto.ts` (`ReviewRow` discriminated union: `matched` / `doc_only` / `tx_only`, `ReportPreviewResponse`; since Phase 6.1 every row carries a `classification: ReviewClassification` — the D9 server-side resolution preview: effective `subCategoryId`, canonical names, `status` `READY`/`MISSING_MAPPING`/`PRIVATE`/`UNCLASSIFIED`, D7 `description` preview, `mappedByAccountant` badge signal, and the card's section/account/law fields — and the response carries `clientHasActiveDelegation` for the "חסר מיפוי — אצל הרו״ח" vs simple-picker branch).
- `reports.controller.ts` — REST endpoints under `/reports` (**has pending local changes — read on disk, not git history**).
- `GET /reports/summary` is Firebase-authenticated and verifies business
  ownership through `ReportsService.getDocsSummary` before reading document
  totals. `POST /reports/upload-and-debug` is an ADMIN-actor-only maintenance
  endpoint; its role check uses `actorFirebaseId`, not an impersonated client id.
- `reports.module.ts` — wires Documents/GoogleDrive/Bookkeeping/Billing/Shared/Users modules.

## Main flows
- `POST me/review/route-tx` lets the review chooser route an unmatched payment
  to deferred/annual treatment under the usual banking and approval scope guards.
  A lock rejects changed/matched/confirmed/locked/rejected targets. Routing is
  durable in slim; preview checks, row loading, matching and approval all exclude
  it independently of isRecognized. Document-bearing rows use existing archive/
  annual routes, which also persist routing for their linked payment.
- `PATCH /reports/me/review/physical-document/:slimTransactionId` persists a
  strict boolean declaration for an owned, business-scoped, unlocked/unapproved,
  unmatched slim transaction. It requires `EXPENSES_APPROVE` and Open Banking
  access. The setter and `approveTxNoDoc` use a pessimistic row lock; approval
  rechecks the persisted flag and freezes `expense.hasPhysicalDocumentSnapshot`
  in the same transaction as expense creation and confirmation. Preview exposes
  the slim flag; no fake file URL or `matchedDocumentId` is used.
- `GET /reports/me/preview-check`, `POST /reports/me/preview` — cheap/full review pre-flight before report submission. Optional `focusDocumentId` loads one pending archive document without scanning the inbox, pairing/matching new rows or returning unrelated transactions.
- `POST /reports/me/review/*` (approve-matched, approve-doc-cash, approve-tx-no-doc, link-doc-to-tx, upload-doc-to-tx/:id, archive-doc/:id, delete-doc/:id, unpair/:id, reject-tx) — resolve rows surfaced by the review modal.
- `GET /reports/vat-report-journal`, `/pnl-report-journal`, `/ledger-report`, `/advance-income-tax-report`, `/depreciation-report`, `/journal-entry/:entryId`, `/ledger-accounts`, `/ledger-entry-accounts` — report data endpoints, computed from journal entries.
- P&L `businessOwnerName` is the personal name selected by `Business.proprietorRole` (primary user or spouse); `businessName` remains the separate trade-name field used in the same report/PDF.
- `GET /reports/vat-report-pdf`, `/pnl-report-pdf`, `/depreciation-report-pdf` — server-rendered PDF export.
- `POST /reports/mark-submitted`, `GET /reports/submission-status` — self-employed "mark as reported" locking (transaction-period lock, distinct from report-workflow's accountant-facing state machine).
- `POST /reports/create-uniform-file` — SHAAM/Tax-Authority "מבנה אחיד" zip export. The controller accepts the legacy UI `DD/MM/YYYY` form as well as ISO dates, validates the range, and normalizes both values to `YYYY-MM-DD` before any MySQL query.

- Form 1342 filters source assets to `APPROVED`; pending submissions cannot
  appear in depreciation output. Its response includes the transient
  `canManageExpenses` UI capability, while write endpoints remain authoritative.

## Related topics
Depends on: shared (`SharedService`), users (`UsersService`, `User`), expenses (`ExpensesService`), documents (`DocumentsService`, `DocumentPairingService`, `Documents`/`DocLines`/`DocPayments`/`ExtractedDocument`), google-drive (inbox listing), bookkeeping (`JournalEntry`/`JournalLine`/`BookingAccount`/`AccountingSection` — since Phase 4.4 the P&L groups by `AccountingSection` via the posted account's `sectionId` (D3; `pnlCategory` is dead), and the ledger's expense-line "פירוט" reads the stored `journal_entry.description` (D7); since Phase 5.1 the P&L booking-account join and the `ledger-entry-accounts` manual-entry dropdown also include the `ACCOUNTANT_<agentId>` charts of the owner's ACTIVE delegations, via `CatalogContextService.accountantIdsForUser`), business (`Business`), transactions (`SlimTransaction`, `FullTransactionCache`, `ClassifiedTransactions`, `Bill`, `Source`), billing, delegation. Depended on by: report-workflow (VAT PDF snapshot generation on submit). Note: `ExpensePnlDto.category` was renamed to `sectionName` in Phase 4.4.


## Direct-card cashflow update (2026-11-04)

This section supersedes earlier bank-only / skipped_direct descriptions. Direct
cards now import through the ordinary card feed and retain readiness/consent/error
checks. New outcomes are success/failed, with legacy skipped outcomes retried.
The owner's persisted opt-in preference excludes only owned bank-source rows
classified to the immutable SYSTEM subcategory identified by
DIRECT_CARD_BANK_PAYMENT; no per-row visibility flag or name matching. One SQL
predicate serves cashflow lists/charts, pending archives/previews and approval
guards. Existing approved expenses/journals are preserved. Settings stores the
preference on the server; the cashflow list follows it without a show-excluded toggle.
Apply docs/features/direct-card-cashflow.sql manually before booting this version.
The script is also appended to cutover.sql and was applied only to keepintax-dev.
See docs/features/direct-card-cashflow.md for schema, demo, testing and limits.

Review approval confirmation: approveMatched and approveTxNoDoc update both SlimTransaction and the owned FullTransactionCache confirmation/report period through the same transaction manager as Expense creation. A financial cache row is required when loading the approval; cache write failures must abort the transaction.


## Durable transaction rejection (2026-11-27)

`slim_transactions.isRejected` is a user decision, default false, independent of catalog-derived `isRecognized`. Classification and sync never reset it. Review, pending archive and matching exclude rejected rows; approval rechecks under lock. Reject/restore are owner/business-scoped, EXPENSES_APPROVE + OPEN_BANKING operations. The review UI has one `דחה` action. Matched rows call `POST me/review/reject-matched`: lock and validate both owned identities, their reciprocal link and unapproved state, then set slim.isRejected and document REJECTED in one transaction, clearing links. A paired invoice is rejected with its displayed receipt; other documents sharing the file are untouched. Stale links or terminal/approved partners fail before writes. No Drive files are deleted. The lower-level reject-tx endpoint still only rejects a transaction and detaches evidence; review uses it only for tx_only rows. The bank ledger retains the payment and exposes an explicit restore action (this does not restore rejected documents). Missing cache is silently omitted with no financial fallback. No new schema is required for the unified action; the existing rejection field is prepared by `docs/features/transaction-rejection-and-cache-only.sql`, not cumulative cutover.sql.

## Home beta

KT-130 exposes the current Bill (ID, name and usage) only through a join scoped
to the payment owner and selected business. Provider code and last four digits
describe the payment method independently of that Bill. Flag standalone pending
or approved expense invoices for display only, excluding matched documents and
the secondary half of a pair. Never add synthetic payments to the server's
calculation, evidence checks or export scope.

For verified webinar owners the overview marks eligible missing payments with
`webinarReceipt`. POST `home-beta/webinar-evidence` requires the current business,
period, payment ID and snapshot version. Under the owner lock it validates the
purchase, creates one pending sample and links it atomically. It neither approves
expenses nor posts journals. Real uploads stay unavailable to webinar owners.

HomeBetaController enforces profile eligibility, ownership and module access.
The overview reads one calendar month for VAT-exempt businesses (e.g. 2026M02),
a calendar pair for other businesses (YYYY-MM, odd start month), or a full
calendar year for either (YYYY, January 1 through December 31). Verify the period
against the scoped business type and share its exclusive upper bound across
payments, documents, matching and ZIP naming. The optional webinarStart=1
overview request reads the active rehearsal month through the verified owner.
The dashboard reads from cache and scoped evidence without
triggering inbox processing or posting. A separate opt-in registers the business.
Manual matching passes an allowlist to MatchingService. Legacy report matching
keeps its original open lower bound. Evidence upload reuses review linking.
Private overrides on שונות need no document. Business payments under the
same label keep their usual evidence requirements.
The home projection is independent of approval and reports. calculateHome
groups business payments by parent and subcategory. It uses posted expense snapshots and document evidence, including standalone
documents. Pending invoices contribute VAT, receipts contribute income-tax
recognition, and combined or paired documents contribute both once. The yellow card adds a separate projection for missing business payments
using the period VAT rate and effective recognition percentages. Pending manual
or automatic match candidates reserve each possible payment. An unclassified
pending document contributes once to completion and full potential when its
eligible payments agree on the exact ILS amount and recognition to the agora.
Use its document type and actual VAT. Competing documents or conflicting
outcomes leave it unpriced. The completion filter uses all candidate estimateIds
while estimateCount counts contributions. Rejected items, missing FX and incomplete links stay
unpriced. Exempt profiles get income tax recognition only. Aggregates sum rounded lines.

POST home-beta/classification-rule verifies business scope, eligibility and the
target in the displayed period. This period selects the source, not the scope
of the rule. A subcategory edit uses the scoped catalog, a client-specific
card variant and the existing pending refresh across all periods. Never change
SYSTEM or accountant mappings. Frozen rows and approved snapshots stay fixed.
A single-item edit can reassign one pending payment or invoice and optionally
store decimal percentages in home_beta_item_override. Validate the current
pair, locks and linked expenses in the same transaction. Linked payments take
precedence. Standalone invoices are separate from the bank totals.
Home and the eligible owner's review preview resolve explicit exceptions
against the current category pair before falling back to effective card law.
The existing approval screen sends its displayed classification values.
The earlier home_beta_estimate_rule table is retained for rollback only.
Do not silently turn historical estimates into accounting instructions.

The period-named ZIP contains only eligible pending and approved invoice files,
deduplicated by source file, in the linked and unlinked folders as applicable.
Webinar users get locally rendered PDFs after owner and generation verification.
Other accounts use Drive. Shared originals with ineligible sibling rows
are withheld. Dashboard ZIP downloads exclude documentless payments and do not track delivery.
Both eligible files of a reciprocal invoice/receipt pair may be downloaded.
The dashboard document column shows the primary reciprocal link and supporting
documents linked with status ATTACHED. Supporting documents may be added to a
closed payment or alongside a primary document, without replacing that evidence
or entering expense review. The ordinary report-review upload retains its
stricter eligibility. Automatic matching and classification still require an
editable row.
POST home-beta/link locks owned evidence and payment records, keeping the receipt
as the primary. POST home-beta/classify validates the pending row, catalog and
business, and applies one-time or merchant/bill classification and item rates
atomically. Home writes do not approve expenses, mutate reports or create journals.
See the HOME BETA block in docs/redesign/cutover.sql. The development helper
backend/scripts/home-beta-dev-schema.cjs checks the development target, applies
only these four additive tables with --apply and checks column names with --check.


### Home beta classification

Home payment classification accepts open annual (including manual annual routing) and technical payments. Recheck protection under lock on save. Keep deferred, rejected, locked and approved payments protected. These categories are separate from recognition options and cannot take custom tax rates or private overrides. Classifying a payment does not grant permission to unlink or attach evidence.

Open income editing uses the target business income catalog and saves one payment. Income selection is validated by category type at save time.

The home editor distinguishes source business from targetBusiness. Validate both via scope before reading the target catalog or writing. An explicit linked payment moves the pending document and reciprocal partner together, including the imported file ledger and Drive parents. A shared multi-document file, duplicate import, unexpected parent, frozen expense or incomplete pair must not partially cross businesses. HomeFileMove is per-request and restores attempted Drive moves on a failed save. Historical transfers only include open rows without a document, retaining one-time decisions. No change to report approval permissions.

## KT-128 — GET reports/me/document-estimate

Authenticated owners use the selected business and date range. Active accountant
delegations are currently owner-wide. Check management per business and check
representation again before returning estimates. For official mode return
only the mode flag. Only issued income documents and classified evidence enter
the estimate. Use scoped pending rules and frozen approved expense amounts,
honor VAT labels and count depreciation at year end via the pure schedule.
Never call approval, OCR, workflow, ensureForReport or journal services here.
The P&L screen is the annual view requested for this feature. Annual-only
documents stay out of P&L. External sales are temporary UI input only.

## KT-131 — external turnover

Only VAT estimates add a fractional `vatRate` from the same annual VAT_RATES
table used by SharedService. A missing year or different rates in the selected
range returns null. Document totals remain available. P&L and official responses
are unchanged. The estimate endpoint never receives the entered turnover.

- Home primary evidence unlink and single-use undo require direct owner access and both modules. Preserve the paired invoice, both source rows and the audit trail. See docs/tasks/active/home-unlink.md.

### Home evidence eligibility

Evidence is independent of recognition. Include annual donations (including
reviewDisposition annual), private categories and cache-only debits. Respect
explicit private overrides, physical evidence, rejected/deferred payments and
dismissed pairs during matching. Never turn an attachment into recognition.
Open primary links can be removed with the usual direct-owner controls.
Closed payments accept supporting evidence only. See
[Home evidence handoff](../../../docs/tasks/active/evidence-independent.md).

### Incremental evidence correction
Use evidence-rank.ts for the symmetric 60-day eligibility boundary and graded confidence.
Only intake events can reconsider existing automatic links. Preserve explicit decisions,
unknown history and paired documents. Apply docs/features/evidence-delta.sql before rollout.
See docs/tasks/active/evidence-delta.md for replay and locking invariants.
