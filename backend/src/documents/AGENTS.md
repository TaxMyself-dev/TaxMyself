## Purpose

Automatic inbox scans count missing-owner NotFoundException failures in
businessErrors without repeating the exact "User not found for firebaseId"
warning every minute. All other business errors retain their warning logs.

The shared document worker can also select provider `openai`, implemented by
`OpenAiDocumentProvider` and the agent bundle's `analyzeDocument` export. Both
providers use existing scoped preparation and purpose-specific completion.
Prompt editing and activation are documented in backend/agent/GUIDE.md.

Inbound mixed-VAT extraction keeps actual `vat`, plus nullable `vatTaxableBase`
and `vatExemptAmount` in document currency. `amountBeforeVat` includes exempt
amounts. Never infer exempt/zero-rated splits from a presumed VAT rate. Invalid
breakdowns surface as review issues and cannot be approved. Equal-total,
same-currency invoice/receipt pairing carries the invoice's VAT evidence to the
composite receipt; existing pairs with missing VAT read it from the linked invoice.
Review edits and approval preserve the reviewed values; approved expense copies
are normalized to ILS independently. No change to issued-document VAT logic.

Annual filing and deferred archive classification persist corresponding slim
`reviewDisposition` and origin document ID before clearing bank/document links.
They do not change catalog-derived isRecognized. Reclassifying that document
from the archive updates/releases its payment using the retained origin ID;
automatic recognition refresh cannot return it to review. Annual filing remains
an archive classification, without integration into the future annual module.
System subscription refunds use createBillingSystemCredit: one credit invoice
per refund attempt via existing UNIQUE documents.billing_attempt_id. It links
the original company TAX_INVOICE_RECEIPT and freezes its recipient/VAT rate;
amounts come from the validated refund allocation. Numbering, document and journal
are created in the existing createDoc transaction; signed PDFs/email follow via
the billing finalizer. Retries reuse the document, never create another journal.

Handles the full lifecycle of official documents the user issues (invoices, receipts, credit notes — Israeli tax-authority formats), plus the inbound OCR pipeline that extracts structured data from documents received from suppliers via Google Drive.

## SHAAM allocation finalization

`finalizeAllocation` rejects finalization without a stored allocation while
the latest attempt is `PROCESSING` or `UNKNOWN_OUTCOME`. With a stored
allocation, retries perform local work only and never call SHAAM again.
Finalizing a pending receipt or tax-invoice-receipt linked to a transaction
invoice closes that open parent in the same database transaction as the child
status/file update. Saving the child as `PENDING_ALLOCATION` does not close the
parent early.

## PDF rendering and signing

- `pdf/document-pdf-renderer.service.ts` renders escaped, RTL HTML with bundled Simpler TrueType fonts via Chromium. Both local and standalone rendering must use the converted `.ttf` assets and `font/ttf` CSS, including the footer. The original CFF/OTF assets produced Type3 fonts that failed in Mi Reader after FillFaster signing; the converted assets produce embedded Type0/CIDFontType2 fonts. Do not switch PDF rendering back to the frontend OTF assets. Layout follows the approved spacious mockup: logo left, issuer right, recipient/date band, centered title/underline, framed tables and centered footer. Scripts and non-data requests are blocked; concurrency, row count and HTML size are bounded.
- Local development and the standalone PDF service reuse one Chromium process with a fresh BrowserContext per render; contexts close on success/error. Disconnected browsers relaunch on the next request, without retrying a failed issuance. Service failures/timeouts retire the process; failed local context cleanup also retires it. Browser cleanup is bounded and module destruction/service shutdown closes the cached browser. Recycle after 100 renders (local recycling waits until no other render is active). Existing concurrency limits remain unchanged. HTML waits for load followed by explicit font readiness and image decoding; failed assets prevent printing. The standalone deadline and bounded cleanup still apply.
- Development-only `pdf/pdf-diagnostics.ts` correlates full create/preview HTTP requests via AsyncLocalStorage and `X-Pdf-Diagnostic-Id`. It records DTO prep, sequential creation stages, original/copy rendering/signing and transport spans, linking HTTP render IDs to service logs. Optional `PDF_DIAGNOSTICS_FILE` captures sanitized JSONL only in development. Parent and nested spans overlap; do not sum both. Never include document/user data or credentials in diagnostic events. Signing failures expose only a development-only HTTP status/allowlisted network code or invalid-envelope category; response bodies and tokens remain hidden. Failed creation timing separates the interrupted stage from rollback/release.
- Manual `createDoc` and allocation finalization share one request-scoped PDF model/logo, sequential rendering with original-sign/copy-render overlap, and concurrent signed-PDF uploads. Each upload starts immediately after its own signature, while the other PDF can still render/sign. Both full chains settle and successful siblings are cleaned before failure propagates. Creation reports one PREPARE_RENDER_SIGN_UPLOAD_PAIR wall-clock phase; do not add overlapping nested spans. Following provider confirmation on 2026-11-25, signing overlaps two calls per pair by default, including the same template; `PDF_PARALLEL_SIGNING=false` restores sequential signing. Numeric account/rate limits remain unspecified; no account-wide limit was inferred. In-flight work settles before rollback; no signing retries or unsigned fallback.
- Recipient email reuses the signed original buffer. `DOCUMENT_EMAIL_QUEUE_ENABLED=true` atomically inserts an outbox row in the creation transaction, then dispatches only after commit; the flag stays off until the prepared SQL is separately applied. No ORM entity/synchronize path creates the table. Background delivery has bounded safe retries and explicit UNKNOWN states for ambiguous sends. Cloud Run supports authenticated tasks mode with an enqueue-only recovery Scheduler, or the existing legacy OIDC-guarded scheduler sender. Pending-allocation creation and system billing email policies remain unchanged. See `../../../docs/features/document-generation-speed.md` for activation, leases, failure handling and unexecuted integration gates.
- Identity-image downloads cache validated immutable UUID paths (32 MiB/128 entries, ten-minute TTL), deduplicate concurrent downloads and return independent buffers. Current identity lookup still governs replacement/removal; authorization occurs before controller reads. No cross-request issuer/PDF model cache is introduced. PDF preparation selects a separately keyed 640px centered-cover variant (PNG for alpha/efficient artwork; quality-92 4:4:4 JPEG for opaque images when at least 20% smaller) for the existing 38mm circular logo; original downloads/uploads stay unchanged. Both variants share the same cache bounds. See `../../../docs/features/pdf-logo-rendering-2026-11-25.md` for measurements/quality checks.
- Numeric/date columns and headings remain on one line. Automatic table layout allocates numeric columns their intrinsic width, including grouped digits and cents; descriptions/payment details may wrap. Summary labels and amounts do not wrap or shrink; the summary block can expand rightward. Browser layout checks cover large and negative amounts without changing the strings or accounting calculations.
- `PDF_SERVICE_URL` routes previews and issuance rendering to the private standalone `pdf-service` over synchronous IAM-authenticated HTTP. Cloud Run fails closed if it is missing; never fall back to launching a browser in the backend after a remote failure. Local development without it retains the installed-browser renderer. The backend Dockerfile/Node 18 environment is unchanged. See `pdf-service/README.md` for setup, verification and future queue boundaries.
- Previews are unsigned; issuance always calls FillFaster in the backend. Never return an unsigned PDF on signing failure. `FILLFASTER_API_TOKEN` remains backend-only. Signing uses the verified clean template `3IfhJjgmAp`, fixed in code. Signing envelope presence is checked in code; certificate trust is separate.
- Issuer details and `Business.logoPath` are resolved from the current business when generating a PDF, including pending-allocation finalization. No issuer snapshot column is required. Already-issued PDFs are served from their stored paths; changing a logo does not rewrite them. System billing receipts retain the explicitly supplied company identity. Only the two image-path columns require schema preparation.
- Renderer reuses existing sums/item/payment transforms and does not alter accounting calculations. Payment details column appears only when populated. Both `docSubtitle` (linked-document text) and `docDescription` (free note) are rendered; empty allocation/note fields are omitted.
- Standalone `scripts/render-document-samples.ts` produces visual fixtures without starting Nest, a database, or a provider session. See `docs/features/document-pdf-redesign.md` for configuration and rollout evidence.

## Discount behavior

- PDFs show before-discount and discount summary rows for every business and
  supported document type when a positive discount exists. Item tables expose
  the net line discount and display the net line total after discount. Exempt
  summaries read the persisted `sumBefDisBefVat` field rather than reconstructed
  `sumWithoutVat`.
- Mixed-VAT PDFs derive the after-discount untaxed amount from document lines
  for both fresh string VAT options and persisted numeric enum values. The
  taxable row excludes that amount, and credit invoices include the untaxed row,
  so displayed components reconcile with the final total.
- Frontend document aggregation uses each line's before-VAT discount. For
  VAT-inclusive input, the gross discount entered by the user is converted once
  at line level and the net value is used consistently by the document summary,
  persisted header, allocation payload and journal flow.

## Key entities/files
Gmail recipient extraction extends the same AI response with buyer identity,
separate from supplier_id. A frozen ROUTING_PENDING decision can move the existing
file and unedited claim to an owned target business before approval. Destination
classification uses its own catalog; raw model percentages are not copied across
businesses. Transfer retries consume the saved result, never another AI call.
Minimal routingNote is exposed in archive/review/details; full identity audit stays
in nullable email_routing_json. See ../../../docs/features/gmail-business-routing.md.

Shared analysis queue: inbound AI entry points register durable work in `document-ai/`; only its provider adapter calls `DocumentProcessorService.extract`. `processInboxForUser` performs discovery/dedup/restoration, not AI. Upload/OCR endpoints return job receipts; scoped polling returns completion. Preserve original source policies and do not reintroduce inline AI. See `docs/features/document-ai-shared-queue.md` for prepared schema, capacity measurement and activation boundaries.

- `documents.entity.ts` — `Documents`: issued document header (issuer/recipient details, doc type/number, sums, VAT, dates, parent-doc linkage for credit notes, `journalEntryNumber`/`journalEntryId` FK to bookkeeping). Unique per `(issuerBusinessNumber, docType, docNumber)`. The nullable UNIQUE `billingAttemptId` is reserved for the future atomic billing finalization path; KT-032 registers the provenance FK but does not wire document creation to it yet.
- `doc-lines.entity.ts` — `DocLines`: line items of an issued document (quantity, unit price, discount, VAT per line).
- `doc-payments.entity.ts` — `DocPayments`: payment details attached to an issued document (bank/check/credit-card info).
- `settingDocuments.entity.ts` — `SettingDocuments`: per-user/business/docType running-number counters (`currentIndex`/`initialIndex`); also reused by other modules as a generic per-business counter (e.g. journal entry numbers).
- `extracted-document.entity.ts` — `ExtractedDocument`: OCR results (Claude) for documents received from suppliers via Drive inbox — one row per invoice/receipt found in a Drive file, with status workflow (`PENDING_REVIEW`→`APPROVED`/`ARCHIVED`/`REJECTED`/`PAIRED`/`ERROR`), independent nullable `deletedAt` archive visibility, invoice/receipt pairing fields, currency/FX normalization, and matching to bank transactions.
- `documents.service.ts` — `DocumentsService`: the large core service — issued-document CRUD/PDF generation (`createDoc`, `previewDoc`, `saveDocInfo`/`saveLinesInfo`/`savePaymentsInfo`, `rollbackDocumentAndIndexes`, `finalizeAllocation`, drafts), running-number index management, plus inbound OCR flow (`processInboxForUser`, `ocrSingleFile`, `uploadAndOcrDoc`, `buildExtractionCatalog`, `getReviewableForUser`, `archiveDocument`). `buildExtractionCatalog` was a Phase 2.4 leftover (fixed 2026-07-12): it now delegates to `bookkeeping/catalog.service.ts`'s `CatalogService.getMergedExpenseCatalog`, not the frozen `DefaultSubCategory`/`UserSubCategory` tables directly — that direct read 500'd against real prod data (`subAccountCode` was never actually present there, only synced into dev by the shared dev DB's `synchronize=true`). Since Phase 5.1 its ctx is delegation-aware (`CatalogContextService.forUser`), so the client's accountant-layer catalog rows appear in the OCR classification hint and review dropdowns.
- `document-processor.service.ts` — `DocumentProcessorService.extract()`: calls out to Claude to OCR/classify a document file.
- `document-pairing.service.ts` — `DocumentPairingService`: auto-pairs INVOICE + RECEIPT `ExtractedDocument` rows from the same supplier/invoice number (`pairInvoicesAndReceiptsForBusiness`, `unpair`).
- `documents.controller.ts` — `DocumentsController` at route `documents`, gated by `FirebaseAuthGuard` + `SubscriptionGuard` + `RequireModule(INVOICES)`.

## Main flows

- Restored draft line payloads are normalized at the DTO boundary: MySQL
  `DECIMAL` strings become numbers, numeric VAT options become their enum names,
  and `unitType` is validated as `UnitOfMeasure`. A malformed legacy derived
  gross value may be rebuilt only from that line's validated net and VAT values.
- `POST /documents/create-doc`, `POST /documents/preview-doc` — validate + transform a `CreateDocDto`, persist header/lines/payments, generate PDF, post a journal entry (via bookkeeping) for revenue-generating types.
- `GET /documents/get-docs`, `GET /documents/get-doc-lines` — list/filter issued documents.
- `GET /documents/get-doc-details` reads a non-draft header, lines and payments
  for receipt-cancellation prefill. It verifies the effective user's business
  ownership before resolving the exact issuer/type/number, then scopes both
  child collections to that issuer and general index. It performs no writes.
- `GET|POST /documents/get-setting-doc-by-type/:typeDoc`, `setting-initial-index` — manage per-business running-number counters.
- `POST /documents/rollback`, `POST /documents/finalize-allocation`, `PATCH /documents/update-status` — document lifecycle/allocation-number operations.
- `GET /documents/get-docs` returns issued and pending-allocation documents but
  excludes OAuth recovery drafts; drafts are restored only through the draft
  endpoint and never appear in "documents I issued".
- New tax invoices and combined tax invoice receipts requesting allocation
  use document_draft ALLOC_WAIT or ALLOC_HELD. No document, journal, payment,
  parent closure or final number until issuance. Retain the series hold on
  ambiguous outcomes. See docs/features/shaam-allocation-state-machine.md.
  For legacy numbered documents and credits SHAAM saves `allocationNum`
  independently before `finalizeAllocation` generates PDFs and changes the
  status. Finalization reuses the existing journal link and creates one only
  for legacy pending rows that do not have it. It never clears an already
  persisted allocation number, so a PDF/upload failure is safely retryable.
- `allocationNum` is `varchar(50)` because the production Invoice Information
  v2 portal schema permits `confirmation_number` values up to 50 characters;
  never truncate an upstream allocation number in storage. The issued PDF
  displays only its nine rightmost characters under `מספר הקצאה`, as required
  by the Tax Authority's software guidance.
- `POST|GET|DELETE /documents/save-draft|load-draft|delete-draft` — draft persistence.
  Issuance removes the matching saved draft inside the same transaction after
  reserving the official number and before inserting the document row. This
  prevents a restored OAuth draft holding the peeked number from colliding with
  the unique official document identity; rollback restores both draft and counters.
- PDF generation and draft persistence must not log document payloads, line
  descriptions, recipient/issuer identifiers, amounts, allocation numbers or
  upstream response bodies. Operational logs may include status/error codes and
  template identifiers only.
- `POST /documents/me/process-inbox` — scans a business's Drive inbox folder, OCRs new files via `DocumentProcessorService`, dedupes by content hash, auto-restores a retained soft-deleted document when identical bytes are re-uploaded, runs pairing, moves processed files. Before Claude is called it persists a unique `PROCESSING` row for `(driveFileId, subIndex=0)` and claims the checksum in the current batch; every live row in every status is a permanent automatic-processing claim. A provider/parser failure is finalized as `ERROR` and moved to `processed/`, never deleted or retried by cron/report navigation. Byte-identical content represented by any live row also dedupes under a new Drive file id. This is intentionally at-most-once: an ambiguous crash may leave `PROCESSING`, but cannot create a second paid Claude call.
- Provisioned Drive inboxes are also scanned automatically every minute by
  `InboxOcrCronService`, independently of report navigation. Browser Drive
  uploads and WhatsApp intake trigger the same locked processor immediately;
  the periodic sweep is the recovery path and detects files dropped directly
  into Drive. No separate processing lifecycle is exposed in the archive:
  successful OCR rows enter as `PENDING_REVIEW`.
- Archive rows are published after automatic work terminates; unprocessed Drive
  inbox files and PROCESSING claims are not projected. Email origin runs must finish
  both pull and analysis before their rows appear. Retained analysis failures and
  limits support owner-only preparation of existing manual review/approval. No
  accounting writes occur when preparing review.
- Byte-identical duplicates retain their existing audit records but produce no
  extra archive row, including legacy duplicate diagnostics. Definitive negative
  email results retain the existing automatic deletion/visibility policy.
- `POST /documents/me/ocr-file` — stateless OCR of a single uploaded file on demand for form prefill; it is not a Drive-backed archive item and is outside the durable at-most-once claim boundary.
- `GET /documents/me/catalog`, `GET /documents/me/review` — build the review UI's list of extracted/matched documents.
- `GET /documents/me/extracted/:documentId/file` — read-only private file proxy.
  Webinar owners receive a private PDF through the same current-generation
  document check as ZIP. Synthetic keys never fall back to Drive.
  The ordinary path resolves the effective owner, verifies business ownership and selects only a
  nondeleted extracted document in that owner/business scope before downloading
  via system Drive credentials. Returns non-cacheable bytes for review/edit
  previews without requiring the browser's Google account to have Drive access.
- `POST /documents/me/archive/:documentId` — archive a reviewed `ExtractedDocument`.
- `GET /documents/me/archived`, `DELETE /documents/me/archived/:documentId`, `PATCH /documents/me/archived/:documentId/restore` — unified archive list plus file-scoped soft delete/restore. The list preserves distinct user-facing states for approved expenses, annual filings, archived/rejected/error rows and exposes `canResolve` only for visible `PENDING_REVIEW` documents. Delete sets `deletedAt` without changing lifecycle status or removing the Drive file/accounting links; operational review, pairing and matching queries exclude deleted rows.

- The unified archive also includes manual/open-banking `Expense` rows and
  unmatched recognized `SlimTransaction` rows awaiting approval. Pending
  transaction rows join slim with the temporary financial cache by owner and external transaction ID. Missing-cache and explicitly rejected transactions are omitted.
  Transient `canResolve`/`canManageExpenses` capabilities are true only for an
  unrepresented owner, an admin, or an agent holding `EXPENSES_APPROVE`;
  represented owners and read-only delegates receive no accounting actions.

## Related topics
- `createBillingSystemReceipt` accepts optional frozen subscription periods
  (KT-040): validates their net/VAT/gross totals against the captured payment,
  then creates one TAX_INVOICE_RECEIPT with one numbered line per period and
  one card payment through the existing createDoc/journal transaction. Canonical
  billingAttemptId still enforces one document per attempt; numbering, PDF and
  email paths are unchanged. Missing periods retain the single-line fallback.
- bookkeeping (`JournalEntry`/`JournalLine`/`BookingAccount` — renamed from `DefaultBookingAccount`, Phase 1.2 of the categories redesign — `BookkeepingService` — journal entries posted for issued documents; `CatalogService.getMergedExpenseCatalog` — the OCR extraction catalog, since 2026-07-12)
- expenses (`Expense`, `Supplier` — OCR'd documents become expenses)
- transactions (`SlimTransaction` — matching extracted documents to bank transactions)
- business (`Business`, `BusinessService` — per-business folders and settings)
- users (`UsersModule`, `User` entity)
- billing (`BillingModule` — subscription/module gating)
- google-drive (`GoogleDriveModule` — inbox scanning, file move/download)
- mail (`MailModule`)
- shared (`SharedService`, `FxRateService`/`FxRate` — currency normalization for non-ILS OCR'd documents)
- delegation (`Delegation` entity registered in module)
- demo-data (depends on this module: `DocumentsService.createDoc` used to seed demo income documents)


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

## Explicit saved drafts (2026-11-25)

DocumentDraftsService/Controller use a separate document_draft table for partial, multiple drafts. All operations verify effective-user business ownership. Updates and deletes require the exact version. create-doc accepts paired draftId/draftVersion, locks before counters and consumes the exact source only on final issuance. Rollback preserves the source draft. Official identities are never saved in mutable draft payloads. Apply docs/features/document-drafts.sql manually before boot. See docs/features/document-drafts.md.

## Business-owned transfer defaults (2026-11-25)
Supported new document forms fill the selected business's saved transferDetails;
draft snapshots take precedence. Before issuance, new/changed/cleared defaults
require an explicit permanent vs document-only vs return-to-edit choice.
Preview does not save defaults. Existing issued snapshots are unchanged.
See docs/features/business-bank-defaults.md from repository root.

## Entry-screen PDF preload

`POST /documents/preload-pdf` checks subscription/auth and current business
ownership before concurrently preloading its private logo and probing PDF
readiness. Best-effort failures do not prevent issuance. Standalone uses validated
URL/service IAM `/healthz` (startup already renders synthetically before ready);
local mode warms via unsigned synthetic render. Renderer probes coalesce with a
60-second success cooldown. No signing, numbering, journal or DB write occurs.
See ../../../docs/features/pdf-entry-logo-2026-11-26.md for before/after evidence.

## Recipient email Cloud Tasks

`DOCUMENT_EMAIL_QUEUE_RUNNER=tasks` keeps document_email_outbox transactional and
awaits only bounded (500ms) id-only task creation after commit; failure cannot roll
back a committed document. Worker claims are ID-scoped, due-date/attempt/lease
fenced. UNKNOWN and terminal work never automatically send again. Retry policy
is unchanged. Scheduler /repair (and /round in tasks mode) only republishes due
DB work, with new repair generations and oldest-updated fairness markers; it
does not send mail. Local cron and legacy scheduler/off modes remain supported.
Task and recovery routes use separate exact OIDC configuration, independent of
billing/AI identities. Shared Google transport changes no billing policy. No new
schema. See ../../../docs/features/document-email-cloud-tasks.md for full env,
IAM/OIDC, queue rates, recovery, rolling cutover/rollback and test limitations.

Retry/recovery enqueue keeps a separate 3-second budget, outside issuance.

Runtime profiles, complete environment inventory and safe transition/rollback: docs/features/ai-provider-profiles.md (repository root). OpenAI calls share durable explicit quota pools; no automatic provider/model fallback.

## Chat draft adapter
DocumentDraftsService create/update accept an optional EntityManager to participate atomically in an agent operation receipt transaction. Source AGENT is trusted server metadata. All existing ownership/version/issuance-consumption guards remain. The adapter cannot issue or send. See docs/features/agent-document-drafts.md.

## Starting number corrections

`GET /documents/initial-number-settings` lists supported types for an owned
business, using the issuance defaults for unused types without counters.
`PATCH /documents/initial-number-settings` sets both indices for changed unused
types in one transaction, acquiring the general and type locks in issuance order.
Delegated and impersonated requests are denied. A consumed counter or any
non-draft document of the same business and type blocks correction, including
pending allocation. General and journal counters are excluded. No schema change.

The existing `GET /documents/get-setting-doc-by-type/:typeDoc` response includes
`canEditInitialIndex` for supported types in direct-owner sessions when requested
by the controller. This is advisory; the save transaction rechecks the counter
under the issuance lock.

Pending allocation PDF completion locks and rechecks recipient details, journal
link, status and allocation before rendering, to serialize with SHAAM corrections.

For pending allocation, validate the original date and totals before conversion,
then the transformed invoice and lines before starting issuance. Check both
locked series before numbering. Keep draft, preview and ordinary issuance separate.
