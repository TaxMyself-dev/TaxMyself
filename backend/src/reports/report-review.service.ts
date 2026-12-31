import { sharedInvoices, withoutSharedInvoice } from '../transactions/installment-evidence';
import { recordClassificationWrite } from '../auto-classification/classification-feedback';
import { VatBreakdown, validateVatBreakdown } from '../expenses/vat-breakdown';

import { emailRoutingNote } from '../email-intake/email-routing.policy';
import { Optional } from '@nestjs/common';
import { EmailIntakeStore } from '../email-intake/email-intake.store';
import { cashflowExcludedSql } from '../transactions/cashflow-exclusion';
import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
  forwardRef,
  Inject,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, EntityManager, IsNull } from 'typeorm';
import { User } from '../users/user.entity';
import { Business } from '../business/business.entity';
import { Expense } from '../expenses/expenses.entity';
import {
  ExtractedDocument,
  ExtractedDocStatus,
} from '../documents/extracted-document.entity';
import { SlimTransaction } from '../transactions/slim-transaction.entity';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';
import { Supplier } from '../expenses/suppliers.entity';
import { ExpensesService } from '../expenses/expenses.service';
import { DocumentsService } from '../documents/documents.service';
import { getReviewExtractionStatus } from '../documents/document-kind.util';
import { DocumentPairingService } from '../documents/document-pairing.service';
import { SharedService } from '../shared/shared.service';
import { FxRateService } from '../shared/fx-rate.service';
import { CatalogService } from '../bookkeeping/catalog.service';
import { CatalogContextService } from '../bookkeeping/catalog-context.service';
import { SubCategory } from '../bookkeeping/sub-category.entity';
import { buildExpenseDescription } from '../expenses/expense-description.util';
import {
  buildSupplierIdentityIndexes,
  findSupplierByIdentity,
  normalizeSupplierName,
} from '../shared/supplier-identity.util';
import { applyReviewOverrides, loadItemOverrides, matchingItem } from './home-beta.overrides';
import { isDemoEmail } from '../demo-data/profiles';
import { ApprovalStatus, BusinessType, DocumentKind, OwnerType, UserRole, VATReportingType, VAT_RATES } from '../enum';
import { MatchingService } from './matching.service';
import {
  ReportPreviewResponse,
  ReviewClassification,
  ReviewDocSummary,
  ReviewRow,
  ReviewTxSummary,
} from './dtos/report-review.dto';

/**
 * Inline edits the user made in the review modal before clicking approve.
 * Every field is optional — anything left undefined falls back to the
 * source row's value (doc-side for matched/doc_only, slim-side for
 * tx_only). When `reportPeriod` is supplied we stamp it directly on the
 * resulting Expense.vatReportingDate instead of computing it from the
 * date + business cadence.
 */
export interface ReviewOverrides {
  /** Actual document amounts, in source currency; independent of recognition. */
  documentVatAmount?: number | null;
  vatTaxableBase?: number | null;
  vatExemptAmount?: number | null;
  /** D1/Phase 4.1: direct sub_category pointer — wins over the name pair and
   *  over the doc/slim-side names. */
  subCategoryId?: number;
  category?: string;
  subCategory?: string;
  vatPercent?: number;
  taxPercent?: number;
  /** Slim transactions store this value; document-only rows derive it from
   *  the selected catalog card because ExtractedDocument has no column. */
  reductionPercent?: number;
  isEquipment?: boolean;
  /** "M/YYYY" or "M1-M2/YYYY" — overrides the auto-derived period label. */
  reportPeriod?: string;
  /** Acknowledges a soft duplicate (same supplier/sum/date, different or
   *  missing document number). When true, addExpense saves despite the
   *  match instead of throwing DUPLICATE_WARNING. Set by the review modal
   *  after the user confirms "save anyway" on a flagged row. Never
   *  overrides the hard DUPLICATE_EXACT block. */
  acknowledgeDuplicate?: boolean;
  /** Invoice/receipt number — becomes Expense.expenseNumber (also the
   *  duplicate-detection key alongside supplier/sum/date). Safe on every
   *  row type. */
  invoiceNumber?: string;
  /** Israeli tax allocation number (מספר הקצאה). Written back onto the
   *  source ExtractedDocument (matched/doc_only only — no document on
   *  tx_only rows to attach it to); purely display metadata, not used in
   *  any matching/duplicate logic. */
  allocationNumber?: string;
  /** Supplier tax ID. Feeds addExpense's find-or-create Supplier lookup
   *  (same as the doc/slim-derived value it replaces) — free-text, not
   *  validated against an existing Supplier row. Safe on every row type. */
  supplierId?: string;
  /** Supplier display name — safe on every row type, purely descriptive. */
  supplier?: string;
  /** OCR document-type classification (invoice/receipt/...). Written back
   *  onto the source ExtractedDocument, same as allocationNumber — no
   *  document on tx_only rows to attach it to. Only affects display + the
   *  "unpair" action's invoice_receipt_pair check; not used in accounting
   *  math. */
  documentType?: string;
  /** ISO date (YYYY-MM-DD). Explicit product decision (per Elazar):
   *  applies to EVERY row type, including matched/tx_only which are
   *  anchored to a real synced bank transaction — there is no
   *  reconciliation check anywhere in the codebase, so this can silently
   *  desync the posted expense from the bank statement it came from. */
  date?: string;
  /** Same as `date` — applies to every row type. For foreign documents this
   *  is the edited amount in the source currency; addExpense derives ILS. */
  amount?: number;
  /** ISO-4217 currency for `amount`. Pending documents keep amount in the
   *  source currency; the ILS value is always derived server-side. */
  currency?: string;
}

/**
 * Fields the review edit dialog can persist directly onto a pending
 * ExtractedDocument BEFORE approval (see ReportReviewService.
 * updateDocFields) — every ReviewOverrides field that actually has a
 * backing column on this entity. Excludes acknowledgeDuplicate
 * (approve-time-only behavior flag, no column anywhere).
 */
export type UpdateDocFields = Pick<ReviewOverrides,
  | 'category' | 'subCategory' | 'subCategoryId'
  | 'vatPercent' | 'taxPercent' | 'isEquipment'
  | 'date' | 'amount' | 'supplierId' | 'supplier'
  | 'currency' | 'documentVatAmount' | 'vatTaxableBase' | 'vatExemptAmount'
  | 'invoiceNumber' | 'allocationNumber' | 'documentType'
  | 'reportPeriod'
>;

/**
 * Fields the review edit dialog can persist directly onto a pending
 * SlimTransaction BEFORE approval (see ReportReviewService.
 * updateTxFields). A bank transaction has no document-side concept
 * (supplier identity, invoice/allocation number, document type) and no
 * date/amount column of its own (those live on FullTransactionCache,
 * synced from the bank feed — not user-editable here) — so this is a much
 * narrower subset than UpdateDocFields.
 */
export type UpdateTxFields = Pick<ReviewOverrides,
  | 'category' | 'subCategory' | 'subCategoryId'
  | 'vatPercent' | 'taxPercent' | 'reductionPercent' | 'isEquipment'
  | 'reportPeriod'
>;

/**
 * Owns the unified report-review pre-flight: the pipeline that runs before
 * the VAT or P&L report renders, gathering anything the user still needs
 * to decide (un-reviewed OCR'd documents + un-confirmed expense
 * transactions) into one modal.
 *
 * This service is intentionally separate from ReportsService — which is
 * about *generating* reports — so the pre-flight surface can grow without
 * tangling with the heavier report-generation code paths.
 */
@Injectable()
export class ReportReviewService {
  private readonly logger = new Logger(ReportReviewService.name);

  constructor(
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(Business) private readonly businessRepo: Repository<Business>,
    @InjectRepository(Expense) private readonly expenseRepo: Repository<Expense>,
    @InjectRepository(ExtractedDocument)
    private readonly docRepo: Repository<ExtractedDocument>,
    @InjectRepository(SlimTransaction)
    private readonly slimRepo: Repository<SlimTransaction>,
    @InjectRepository(FullTransactionCache)
    private readonly cacheRepo: Repository<FullTransactionCache>,
    @InjectRepository(Supplier) private readonly supplierRepo: Repository<Supplier>,
    private readonly expensesService: ExpensesService,
    private readonly sharedService: SharedService,
    private readonly fxRateService: FxRateService,
    private readonly matchingService: MatchingService,
    // DocumentsService imports UsersService which lives in a different module
    // graph; forwardRef avoids a circular DI error at boot.
    @Inject(forwardRef(() => DocumentsService))
    private readonly documentsService: DocumentsService,
    private readonly documentPairingService: DocumentPairingService,
    // Phase 6.1 (D9): server-side resolution preview per review row — the
    // same delegation-aware merge the approve path runs.
    private readonly catalogService: CatalogService,
    private readonly catalogContextService: CatalogContextService,
    private readonly dataSource: DataSource,
    @Optional() private readonly emailStore?: EmailIntakeStore,
  ) {}

  // ====================================================================
  // PREVIEW
  // ====================================================================

  /**
   * The endpoint behind GET /reports/me/preview.
   *
   *   1. Process any new files in Drive `inbox/` (best-effort per file).
   *   2. If the user has Open Banking → run the auto-matcher over the
   *      period.
   *   3. Build the discriminated union of review rows. Documents are
   *      scoped to "all pending_review for this business" (no date
   *      filter — legacy docs from outside the period still need a
   *      decision); transactions are scoped to the requested period.
   *   4. Counts in the response drive the modal subtitle.
   */
  /**
   * Cheap pre-flight: does this user have ANYTHING worth reviewing for
   * this business right now? Two signals:
   *   - `hasPendingDocs`        — EITHER (a) files sitting in Drive inbox/
   *     that haven't been OCR'd yet, OR (b) extracted_document rows already
   *     OCR'd but still in status=PENDING_REVIEW (i.e. surfaced in a prior
   *     review modal that the user closed without resolving). Either case
   *     means "the user has docs to triage".
   *   - `hasUnconfirmedExpenses` — slim transactions that the user already
   *     classified (isRecognized=true) but hasn't yet confirmed as Expense.
   *
   * Used by the report-page submit flow to decide whether to open the
   * full review modal — both false → skip straight to the report data
   * load. Skips Open-Banking-only users' second signal when
   * `hasOpenBanking=false`.
   *
   * `isAgentRequest` is true when the caller is an accountant acting on
   * behalf of the client (via the office panel's `x-client-user-id`
   * header — see FirebaseAuthGuard). In that case the represented-client
   * suppression below must NOT apply: the accountant is exactly who is
   * authorized to approve the expenses, so they still need to see the
   * review table when submitting a report for that client.
   *
   * Intentionally CHEAP — no OCR, no matcher — just a folder listing
   * and two `SELECT 1`s. Sub-second so it's free to call on every submit.
   */
  async previewCheck(
    firebaseId: string,
    businessNumber: string,
    periodEnd: Date,
    isAgentRequest = false,
  ): Promise<{
    hasPendingDocs: boolean;
    hasUnconfirmedExpenses: boolean;
    documentsProcessing: boolean;
    inboxDocumentsPending: number;
    canManageExpenses: boolean;
  }> {
    const user = await this.userRepo.findOne({ where: { firebaseId } });
    if (!user) throw new NotFoundException(`User not found for firebaseId`);
    await this.assertBusinessOwnership(firebaseId, businessNumber);

    if (!isAgentRequest && await this.sharedService.isRepresentedByAccountant(firebaseId)) {
      // Only the accountant may approve this client's expenses, so keep the
      // review signals suppressed for the represented client's self-service
      // submit. Still return the inbox status: the report page starts the
      // separate processing request while keeping approval signals hidden.
      const inboxStatus = await this.documentsService.getInboxProcessingStatus(
        firebaseId,
        businessNumber,
      );
      return {
        hasPendingDocs: false,
        hasUnconfirmedExpenses: false,
        documentsProcessing: inboxStatus.processing,
        inboxDocumentsPending: inboxStatus.pendingDocuments,
        canManageExpenses: false,
      };
    }

    let hasPendingDocs = false;

    // Already-OCR'd-but-pending docs: keyed by businessNumber so the
    // check survives Firebase user re-creations (testReset etc.). This
    // catches the "user skipped the modal without approving anything"
    // case where inbox is empty (files moved to processed/) but rows
    // still need a decision.
    //
    // Date-bounded the same way getReportPreview's own docs query is
    // (date IS NULL OR date <= periodEnd) — without this, a pending doc
    // dated after the selected period (e.g. an invoice for next month,
    // uploaded early) tripped this flag, sent the user to "review now?",
    // and the review page — correctly period-scoped — showed nothing and
    // bounced straight back to the report, looking like a false alarm.
    const pendingDocsCount = await this.docRepo
      .createQueryBuilder('d')
      .where('d.userId = :uid', { uid: user.index })
      .andWhere('d.businessNumber = :bn', { bn: businessNumber })
      .andWhere('d.status = :st', { st: ExtractedDocStatus.PENDING_REVIEW })
      .andWhere('d.deletedAt IS NULL')
      .andWhere('(d.date IS NULL OR d.date <= :to)', { to: periodEnd })
      .getCount();
    hasPendingDocs = pendingDocsCount > 0;

    // Inbox files are not reviewable yet. Report them separately so the
    // browser can start one long-running processing request while the report
    // itself loads immediately.
    let inboxDocumentsPending = 0;
    let documentsProcessing = false;
    try {
      const inboxStatus = await this.documentsService.getInboxProcessingStatus(
        firebaseId,
        businessNumber,
      );
      inboxDocumentsPending = inboxStatus.pendingDocuments;
      documentsProcessing = inboxStatus.processing;
    } catch (err: any) {
      this.logger.warn(
        `previewCheck: inbox status failed for biz=${businessNumber}: ${err?.message ?? err}`,
      );
    }

    // Unconfirmed-expense check: only meaningful when Open Banking is on
    // (otherwise no slim rows ever exist for the user). Same periodEnd
    // bound as loadTransactionsInRange's cache.transactionDate <= :to.
    let hasUnconfirmedExpenses = false;
    if (user.hasOpenBanking) {
      const count = await this.slimRepo
        .createQueryBuilder('slim')
        .innerJoin(
          FullTransactionCache, 'cache',
          'cache.userId = slim.userId AND cache.externalTransactionId = slim.externalTransactionId',
        )
        .where('slim.userId = :uid', { uid: firebaseId })
        .andWhere('slim.businessNumber = :bn', { bn: businessNumber })
        .andWhere('slim.isRecognized = true')
        .andWhere('slim.isRejected = false')
      .andWhere('slim.reviewDisposition IS NULL')
        .andWhere('slim.confirmed = false')
        .andWhere('NOT (' + cashflowExcludedSql('slim') + ')')
        .andWhere(withoutSharedInvoice)
        .andWhere('cache.transactionDate <= :to', { to: periodEnd })
        .getCount();
      hasUnconfirmedExpenses = count > 0;
    }

    return {
      hasPendingDocs,
      hasUnconfirmedExpenses,
      documentsProcessing,
      inboxDocumentsPending,
      canManageExpenses: true,
    };
  }

  async getReportPreview(
    firebaseId: string,
    businessNumber: string,
    range: { from: Date; to: Date },
    // readOnly (the AI agent's readiness read): skip steps 1, 1.5 and 2 —
    // the inbox processing, invoice/receipt pairing and matcher that write —
    // and only load and classify the rows as they already stand. The review
    // screen never passes it, so its behavior is unchanged.
    options: { focusDocumentId?: number; readOnly?: boolean } = {},
  ): Promise<ReportPreviewResponse> {
    const user = await this.userRepo.findOne({ where: { firebaseId } });
    if (!user) throw new NotFoundException(`User not found for firebaseId`);
    await this.assertBusinessOwnership(firebaseId, businessNumber);
    if (options.readOnly !== true)
      await this.catalogService.refreshPendingClassifications({ userId: firebaseId, businessNumber });
    const runsWritingSteps = options.focusDocumentId == null && options.readOnly !== true;

    // Step 1 — pull anything new from inbox/. Failures here don't sink the
    // preview; the inbox processor logs per-file errors and the user can
    // retry next time. Wrapping the whole preview in a try would mask
    // genuine bugs in matching / row assembly, so we let processInboxForUser
    // surface its own errors but tolerate them.
    // Count of byte-identical re-uploads the inbox loop auto-rejected this
    // pass — surfaced to the user as a non-blocking notice (the rows never
    // enter the review table; they're skipped before OCR).
    let duplicatesSkipped = 0;
    let deletedDocumentsRestored = 0;
    if (runsWritingSteps) {
      try {
        const inboxResult = await this.documentsService.processInboxForUser(firebaseId, businessNumber);
        duplicatesSkipped = inboxResult?.duplicates ?? 0;
        deletedDocumentsRestored = inboxResult?.restored ?? 0;
      } catch (err: any) {
        this.logger.warn(
          `getReportPreview step 1 (processInboxForUser) failed for biz=${businessNumber}: ${err?.message ?? err}`,
        );
      }
    }

    // Step 1.5 — pair invoices↔receipts that describe the same purchase.
    // Runs BEFORE the matcher so a paired row (one combined receipt with
    // documentType=invoice_receipt_pair) competes for the bank transaction
    // as a single candidate, not as two siblings fighting each other.
    // Best-effort: a pairing failure shows up as extra unpaired doc_only
    // rows, which the user can still link manually.
    if (runsWritingSteps) {
      try {
        if (user.index != null) {
          await this.documentPairingService
            .pairInvoicesAndReceiptsForBusiness(user.index, businessNumber);
        }
      } catch (err: any) {
        this.logger.warn(
          `getReportPreview step 1.5 (pairing) failed for biz=${businessNumber}: ${err?.message ?? err}`,
        );
      }
    }

    // Step 2 — decide mode + (if Open Banking is on) run the matcher.
    const mode: ReportPreviewResponse['mode'] = user.hasOpenBanking
      ? 'with_banking'
      : 'documents_only';

    if (mode === 'with_banking' && runsWritingSteps) {
      try {
        await this.matchingService.matchDocumentsForBusiness(
          firebaseId,
          user.index,
          businessNumber,
          range,
        );
      } catch (err: any) {
        this.logger.warn(
          `getReportPreview step 2 (matcher) failed for biz=${businessNumber}: ${err?.message ?? err}`,
        );
      }
    }

    // Step 3 — load review rows.
    // Date scope: include docs dated on or before the period end. Docs
    // with no OCR'd date stay visible (the user still needs to triage
    // them); docs AFTER the period end are hidden (they belong to a
    // later report). Lower bound intentionally omitted so late-arriving
    // docs from prior periods still surface.
    const docsQuery = this.docRepo
      .createQueryBuilder('d')
      .where('d.userId = :uid', { uid: user.index })
      .andWhere('d.businessNumber = :bn', { bn: businessNumber })
      .andWhere('d.status = :st', { st: ExtractedDocStatus.PENDING_REVIEW })
      .andWhere('d.deletedAt IS NULL');
    if (options.focusDocumentId != null) {
      docsQuery.andWhere('d.id = :focusDocumentId', { focusDocumentId: options.focusDocumentId });
    } else {
      docsQuery.andWhere('(d.date IS NULL OR d.date <= :to)', { to: range.to });
    }
    const docs = await docsQuery
      .orderBy('d.date', 'ASC')
      .addOrderBy('d.id', 'ASC')
      .getMany();

    for (const doc of docs) await this.hydratePairedInvoiceVat(doc);

    // For with_banking mode, also pull eligible slim transactions in the
    // window. `isRecognized && !confirmed` is the existing definition of
    // "classified as expense but not yet committed to expense table".
    let txCacheRows: Array<{ slim: SlimTransaction; cache: FullTransactionCache }> = [];
    if (mode === 'with_banking') {
      const focusedMatchedTransactionId = options.focusDocumentId != null
        ? docs[0]?.matchedTransactionId
        : null;
      txCacheRows = focusedMatchedTransactionId != null
        ? [await this.loadTxPair(firebaseId, businessNumber, focusedMatchedTransactionId)]
        : options.focusDocumentId == null
          ? await this.loadTransactionsInRange(firebaseId, businessNumber, range)
          : [];
    }

    // Load the supplier master once for both document and transaction rows.
    const allBusinessSuppliers = docs.length > 0 || txCacheRows.length > 0
      ? await this.supplierRepo.find({ where: { businessNumber } })
      : [];
    // Only unambiguous normalised IDs/names enter these indexes. A saved
    // supplier's classification remains authoritative over the OCR guess.
    const supplierIndexes = buildSupplierIdentityIndexes(allBusinessSuppliers);

    // Step 3.5 — load the merged catalog ONCE (delegation-aware: the
    // client's ACCOUNTANT chart layers join the merge, Phase 5.1) so every
    // row's classification can be resolved in-memory. This is the same
    // resolution the approve path runs — the professional-view columns show
    // exactly what approval would post (D9 live-resolution preview).
    const catalogCtx = await this.catalogContextService.forUser(firebaseId, businessNumber);
    const mergedCatalog = await this.catalogService.getMergedExpenseCatalog(catalogCtx);
    const itemOverrides = (isDemoEmail(user.email) || user.role?.includes(UserRole.ADMIN))
      ? await loadItemOverrides(this.dataSource, firebaseId, businessNumber,
        txCacheRows.map(r => r.slim.id), docs.map(d => d.id))
      : new Map();
    const summarizeDocument = (doc: ExtractedDocument) => {
      const summary = this.toDocSummary(doc, supplierIndexes);
      // The owner's explicit selection for this document takes priority over supplier defaults.
      if (matchingItem(itemOverrides, 'document', doc.id, doc.category, doc.subCategory)) {
        summary.category = doc.category;
        summary.subCategory = doc.subCategory;
      }
      return summary;
    };

    // Step 4 — assemble rows.
    const matchedDocIds = new Set<number>();
    const matchedTxIds = new Set<number>();
    const rows: ReviewRow[] = [];

    // Index transactions by slim id for the matched-row join.
    const txBySlimId = new Map<number, { slim: SlimTransaction; cache: FullTransactionCache }>();
    for (const r of txCacheRows) txBySlimId.set(r.slim.id, r);

    // First pass: matched rows. Linkage is symmetric (doc.matchedTransactionId
    // ↔ slim.matchedDocumentId), so iterating docs is sufficient.
    for (const doc of docs) {
      if (!doc.matchedTransactionId) continue;
      const tx = txBySlimId.get(doc.matchedTransactionId);
      if (!tx) continue;
      const document = summarizeDocument(doc);
      const transaction = this.toTxSummary(tx.slim, tx.cache);
      rows.push({
        type: 'matched',
        document,
        transaction,
        // tx wins over doc for classification (D9 flip) — the document
        // remains only the evidence (driveFileId/invoiceNumber/
        // allocationNumber/documentType, untouched by this). See
        // classifyReviewRow's own doc comment for the match-order rules.
        classification: this.classifyReviewRow(mergedCatalog, firebaseId, {
          tx: { category: transaction.category, subCategory: transaction.subCategory, subCategoryId: transaction.subCategoryId },
          doc: {
            category: document.category, subCategory: document.subCategory, subCategoryId: doc.subCategoryId,
            documentType: document.documentType, supplier: document.supplier, invoiceNumber: document.invoiceNumber,
          },
        }),
      });
      matchedDocIds.add(doc.id);
      matchedTxIds.add(doc.matchedTransactionId);
    }

    // Second pass: doc_only — every pending doc not consumed above. No tx
    // side exists yet, so classification stays doc-sourced (unaffected by
    // the matched-row tx-wins flip — there's nothing to prefer over here).
    for (const doc of docs) {
      if (matchedDocIds.has(doc.id)) continue;
      const document = summarizeDocument(doc);
      rows.push({
        type: 'doc_only',
        document,
        classification: this.classifyReviewRow(mergedCatalog, firebaseId, {
          doc: {
            category: document.category, subCategory: document.subCategory, subCategoryId: doc.subCategoryId,
            documentType: document.documentType, supplier: document.supplier, invoiceNumber: document.invoiceNumber,
          },
        }),
      });
    }

    // Third pass: tx_only — every eligible tx not consumed above (only in
    // with_banking mode; documents_only never sees transactions).
    const pendingTxRows = mode === 'with_banking'
      ? txCacheRows.filter(r => !matchedTxIds.has(r.slim.id))
      : [];

    // A raw bank transaction has no tax ID, so tx_only rows use the same
    // unambiguous normalised-name index.
    for (const { slim, cache } of pendingTxRows) {
      const transaction = this.toTxSummary(slim, cache, supplierIndexes.byName);
      rows.push({
        type: 'tx_only',
        transaction,
        // Now includes subCategoryId as the stamped-id fallback (previously
        // hardcoded null — name-matching only) so an edit persisted via
        // updateTxFields actually round-trips on the next preview load.
        classification: this.classifyReviewRow(mergedCatalog, firebaseId, {
          tx: { category: transaction.category, subCategory: transaction.subCategory, subCategoryId: transaction.subCategoryId },
        }),
      });
    }

    if (itemOverrides.size) applyReviewOverrides(itemOverrides, rows);
    return {
      mode,
      rows,
      vatRatesByYear: VAT_RATES,
      counts: {
        matched: rows.filter(r => r.type === 'matched').length,
        docOnly: rows.filter(r => r.type === 'doc_only').length,
        txOnly: rows.filter(r => r.type === 'tx_only').length,
      },
      duplicatesSkipped,
      deletedDocumentsRestored,
      // D9: with an ACTIVE delegation, missing-mapping rows read
      // "חסר מיפוי — אצל הרו״ח" (disabled checkbox); without one the client
      // gets the simple picker so they are never stuck.
      clientHasActiveDelegation: (catalogCtx.accountantIds?.length ?? 0) > 0,
    };
  }

  /**
   * Phase 6.1 (D9), revised for the matched-row tx-wins flip: resolve one
   * review row's classification against the merged catalog, in-memory.
   * `source.tx` and `source.doc` are each an independent classification
   * candidate — matched rows send both (tx wins), doc_only sends only
   * `doc`, tx_only sends only `tx`. Match order:
   *   1. tx candidate's exact (category, subCategory) name pair, else its
   *      bare subCategory name (Claude/legacy rows sometimes carry a bare
   *      sub name or a stale parent) — same fallback matchCatalogSubCategoryId
   *      uses at OCR-insert time. If tx yields NO match at all (not even a
   *      bare-name one), retry the same two steps against the doc
   *      candidate — names are never mixed field-by-field across the two
   *      candidates, one candidate's pair wins outright.
   *   2. stamped subCategoryId (tx's, else doc's) — when neither candidate
   *      matched by name (e.g. a CLIENT row renamed since OCR/classify).
   *   3. UNCLASSIFIED.
   * The doc candidate is also the sole source for the D7 description's
   * doc-type-label fallback (documentType/supplier/invoiceNumber — doc-only
   * concepts, independent of which candidate wins the classification).
   */
  private classifyReviewRow(
    catalog: SubCategory[],
    ownerFirebaseId: string,
    source: {
      /** tx-side classification candidate — tried first (tx wins). Present
       *  for matched + tx_only rows; omitted for doc_only (no tx side). */
      tx?: { category?: string | null; subCategory?: string | null; subCategoryId?: number | null } | null;
      /** doc-side classification candidate — tried only when tx yields no
       *  match at all. Present for matched + doc_only rows; omitted for
       *  tx_only (no doc side). */
      doc?: {
        category?: string | null; subCategory?: string | null; subCategoryId?: number | null;
        documentType?: string | null; supplier?: string | null; invoiceNumber?: string | null;
      } | null;
    },
  ): ReviewClassification {
    const tryMatch = (
      cand?: { category?: string | null; subCategory?: string | null } | null,
    ): SubCategory | undefined => {
      const catName = cand?.category?.trim() || null;
      const subName = cand?.subCategory?.trim() || null;
      if (!subName) return undefined;
      const bySubName = catalog.filter(s => s.name === subName);
      return (catName ? bySubName.find(s => s.category?.name === catName) : undefined)
        ?? bySubName[0];
    };

    let sub = tryMatch(source.tx) ?? tryMatch(source.doc);

    if (!sub) {
      const stampedId = source.tx?.subCategoryId ?? source.doc?.subCategoryId;
      if (stampedId != null) sub = catalog.find(s => s.id === stampedId);
    }

    // Defensive fallback text for the (normally unreachable — sub always
    // has a category FK) case sub.category is null; tx wins here too.
    const catName = (source.tx?.category?.trim() || source.doc?.category?.trim()) || null;

    const doc = source.doc;
    const docInput = doc?.documentType
      ? {
          documentType: doc.documentType as any,
          supplier: doc.supplier ?? null,
          invoiceNumber: doc.invoiceNumber ?? null,
        }
      : null;

    if (!sub) {
      return {
        subCategoryId: null,
        categoryName: null,
        subCategoryName: null,
        status: 'UNCLASSIFIED',
        description: buildExpenseDescription({ category: null, subCategory: null }, docInput),
        mappedByAccountant: false,
        sectionCode: null,
        sectionName: null,
        accountId: null,
        accountCode: null,
        accountName: null,
        vatPercent: null,
        taxPercent: null,
        reductionPercent: null,
        isEquipment: null,
      };
    }

    const account = sub.account ?? null;
    const section = account?.section ?? null;
    const status: ReviewClassification['status'] = sub.isPrivate
      ? 'PRIVATE'
      : account != null && sub.approvalStatus === ApprovalStatus.APPROVED
        ? 'READY'
        : 'MISSING_MAPPING';

    return {
      subCategoryId: sub.id,
      categoryName: sub.category?.name ?? catName,
      subCategoryName: sub.name,
      status,
      description: buildExpenseDescription(
        { category: sub.category?.name ?? catName, subCategory: sub.name },
        docInput,
      ),
      // Accountant-owned row, or a mapping completed/approved by someone
      // other than the client themself (D9's "מופה ע״י רו״ח" badge).
      mappedByAccountant:
        sub.ownerType === OwnerType.ACCOUNTANT ||
        (sub.approvedByUserId != null && sub.approvedByUserId !== ownerFirebaseId),
      sectionCode: section?.code ?? null,
      sectionName: section?.name ?? null,
      accountId: account?.id ?? null,
      accountCode: account?.code ?? null,
      accountName: account?.name ?? null,
      vatPercent: account?.vatPercent != null ? Number(account.vatPercent) : null,
      taxPercent: account?.taxPercent != null ? Number(account.taxPercent) : null,
      reductionPercent: account?.reductionPercent != null ? Number(account.reductionPercent) : null,
      isEquipment: account?.isEquipment ?? null,
    };
  }

  // ====================================================================
  // APPROVE — "matched" row (document + transaction)
  // ====================================================================

  /**
   * One DB transaction:
   *   1. Create the Expense via the existing addExpense pipeline (handles
   *      VAT/tax math, FX conversion, isEquipment resolution).
   *   2. Stamp source_document_id + externalTransactionId on the new
   *      Expense (provenance).
   *   3. Flip extracted_document.status → approved + record
   *      confirmed_expense_id.
   *   4. Flip slim_transaction.confirmed = true + stamp vatReportingDate.
   *
   * If any step throws, the transaction rolls back — partial state would
   * leave us with an Expense whose source rows still show as pending,
   * which the review modal would re-surface on the next preview.
   */
  async approveMatched(
    firebaseId: string,
    businessNumber: string,
    documentId: number,
    slimTransactionId: number,
    overrides: ReviewOverrides = {},
    actorUserId: string = firebaseId,
  ): Promise<{ expenseId: number }> {
    const { doc, slim, cache } = await this.loadMatchedPair(
      firebaseId,
      businessNumber,
      documentId,
      slimTransactionId,
    );

    // D8 (Phase 4.3): annual documents are never expenses — route to "תייק".
    if (doc.documentKind === DocumentKind.ANNUAL_DOCUMENT) {
      throw new BadRequestException('מסמך שנתי — לא הוצאה; יש לתייק אותו לדוח השנתי');
    }

    // Resolve final values: override > slim > doc. Slim (tx) wins over doc
    // for classification — the user approves these numbers themselves in
    // the review table regardless of source, and the document remains only
    // the evidence (driveFileId/invoiceNumber/allocationNumber/documentType,
    // untouched by this). In practice this fallback rarely fires: the review
    // page's overridesFromRow always sends concrete values (mirroring
    // classifyReviewRow's own tx-wins resolution, see getReportPreview's
    // matched-row pass) — kept for defensive correctness on any caller that
    // sends a partial overrides object.
    const finalCategory    = overrides.category    ?? slim.category    ?? doc.category;
    const finalSubCategory = overrides.subCategory ?? slim.subCategory ?? doc.subCategory;
    const finalVatPercent  = Number(overrides.vatPercent ?? slim.vatPercent ?? doc.vatPercent);
    const finalTaxPercent  = Number(overrides.taxPercent ?? slim.taxPercent ?? doc.taxPercent);
    // Don't fall back to doc/slim's stale isEquipment guess here — unlike
    // vatPercent/taxPercent, a definite boolean unconditionally wins over the
    // resolved card in applyClassificationToExpense (`dtoOverrides.isEquipment
    // ?? resolved.isEquipment`, and `false ?? x` is `false`, not `x`). Leaving
    // this undefined when there's no genuine user override lets the card's
    // real isEquipment win, matching what classifyReviewRow already shows in
    // the preview (D9: "the professional-view columns show exactly what
    // approval would post" — this was the one path that didn't).
    const finalEquipment   = overrides.isEquipment;

    // Non-ILS docs go through addExpense's FX conversion path; ILS docs
    // pass their amount as `sum` directly. For matched rows we still
    // prefer the document-side amount (it's the OCR'd invoice total) and
    // only fall back to the cache's ILS amount when the doc had no
    // amount at all. Amount/currency overrides replace the document-side
    // source values and still go through addExpense's authoritative FX path.
    const amounts = overrides.amount != null || doc.amount != null
      ? this.buildExpenseAmountFromDoc(doc, overrides)
      : { sum: this.absIls(cache), originalCurrency: null, originalSum: null };
    const finalSum = amounts.sum;
    // Product decision: date override applies even on matched rows,
    // despite them being anchored to a real bank transaction (see
    // ReviewOverrides.date).
    const finalDate = overrides.date ? new Date(overrides.date) : (doc.date ? new Date(doc.date) : new Date(cache.transactionDate as any));

    return this.dataSource.transaction(async manager => {
      const current = await manager.getRepository(SlimTransaction).findOne({
        where: { id: slim.id, userId: firebaseId, businessNumber }, lock: { mode: 'pessimistic_write' },
      });
      if (!current || current.isRejected || current.reviewDisposition || current.confirmed || current.isLocked || current.matchedDocumentId !== doc.id) {
        throw new BadRequestException('התנועה אינה זמינה לאישור; יש לרענן את הרשימה');
      }
      await this.emailStore?.assertRetained(doc.driveFileId,manager);
      // Phase 4.1: addExpense JOINS this transaction via `manager` (it used
      // to open its own nested one) — expense + journal + doc/slim flips are
      // now genuinely atomic. subCategoryId (override > slim-side backfill,
      // doc as last resort) wins over the name pair; the doc rides along for
      // the D7 description fallback chain regardless of which side won.
      const expense = await this.expensesService.addExpense(
        {
          supplier: overrides.supplier ?? doc.supplier ?? cache.merchantName,
          supplierID: overrides.supplierId ?? doc.supplierId ?? '',
          // expenseNumber is misnamed — it carries the invoice number from
          // the OCR'd document, NOT a separate user-entered reference.
          // Override wins; otherwise whatever OCR captured (null when the
          // doc has no printed number — rare for invoices, common for
          // cash receipts).
          expenseNumber: overrides.invoiceNumber ?? doc.invoiceNumber ?? undefined as any,
          subCategoryId: overrides.subCategoryId ?? slim.subCategoryId ?? doc.subCategoryId ?? undefined,
          category: finalCategory,
          subCategory: finalSubCategory,
          sum: finalSum,
          ...this.documentVatBreakdown(doc, overrides),
          taxPercent: finalTaxPercent,
          vatPercent: finalVatPercent,
          acknowledgeDuplicate: overrides.acknowledgeDuplicate ?? false,
          date: finalDate as any,
          note: undefined as any,
          file: undefined as any,
          // reductionPercent is intentionally omitted (not 0) — there's no
          // ReviewOverrides.reductionPercent and no doc-side column to
          // compete with; letting the key stay absent lets
          // applyClassificationToExpense's `dtoOverrides.reductionPercent ??
          // resolved.reductionPercent` pull the real value off the resolved
          // catalog card (by the now-tx-first subCategoryId), same pattern
          // as isEquipment below. Previously hardcoded to 0, which silently
          // discarded the catalog's resolved depreciation law on every
          // matched-row approval.
          isEquipment: finalEquipment,
          originalCurrency: amounts.originalCurrency as any,
          originalSum: amounts.originalSum as any,
          ...({
            externalTransactionId: slim.externalTransactionId,
          } as any),
        } as any,
        firebaseId,
        businessNumber,
        // Approving an expense never auto-creates/updates a Supplier row —
        // that's an explicit, separate action only via the supplier
        // bookmark dialog (ExpensesController's add-supplier/update-supplier,
        // called directly from the UI). Product decision 2026-08-21:
        // approval used to default this to true, silently polluting the
        // supplier master list on every "ספק חדש" row regardless of
        // whether the user ever touched the bookmark dialog.
        false,
        manager,
        { documentType: doc.documentType, supplier: doc.supplier, invoiceNumber: doc.invoiceNumber },
        undefined,
        false,
        actorUserId,
      );

      // Resolve the VAT report period once and stamp it on BOTH the Expense
      // and the slim transaction so neither side is left with a NULL period.
      // The bookkeeping table's period column and the period-stamped report
      // queries both rely on expense.vatReportingDate — and addExpense does
      // NOT compute it, so without this the Expense would carry NULL and fall
      // back to date-only filtering. User override wins; otherwise derive
      // from the business cadence. The Expense uses its own date (the doc
      // date when present); the slim keeps the bank-transaction date.
      const business = await this.businessRepo.findOne({
        where: { firebaseId, businessNumber },
      });
      const businessType = business?.businessType ?? BusinessType.LICENSED;
      const vatReportingType = business?.vatReportingType ?? VATReportingType.MONTHLY_REPORT;
      const expensePeriod = overrides.reportPeriod
        ?? this.sharedService.buildReportPeriodLabel(businessType, vatReportingType, finalDate);

      // Stamp document-side provenance + the resolved period on the fresh
      // Expense. The period is ALWAYS written now (not only on override).
      // (Phase 4.4/D3: expense.pnlCategory is dead — the P&L groups by the
      // accounting-section of the posted account; nothing resolves
      // pnlCategory anymore.)
      await manager.getRepository(Expense).update(
        { id: expense.id },
        { sourceDocumentId: doc.id, vatReportingDate: expensePeriod as any },
      );

      await manager.getRepository(ExtractedDocument).update(
        { id: doc.id },
        {
          status: ExtractedDocStatus.APPROVED,
          confirmedExpenseId: expense.id,
          ...this.documentVatPatch(doc, overrides, expense),
          // D8: an approved doc IS an expense invoice — flips UNIDENTIFIED
          // rows that were approved with an explicit classification.
          documentKind: DocumentKind.EXPENSE_INVOICE,
          ...(overrides.allocationNumber !== undefined ? { allocationNumber: overrides.allocationNumber } : {}),
          ...(overrides.documentType !== undefined ? { documentType: overrides.documentType as any } : {}),
        },
      );

      // Cascade approval to the paired invoice (if any). The receipt is
      // the primary in a pair; approving it covers both halves of the
      // expense, so the invoice should follow into APPROVED rather than
      // staying in PAIRED (which would re-surface if someone unpaired).
      if (doc.pairedWithDocumentId) {
        await manager.getRepository(ExtractedDocument).update(
          { id: doc.pairedWithDocumentId },
          { status: ExtractedDocStatus.APPROVED, confirmedExpenseId: expense.id },
        );
      }

      // Slim-side period: override wins, otherwise derive from the bank
      // transaction date (kept separate from the Expense date above).
      const slimPeriod = overrides.reportPeriod
        ?? this.sharedService.buildReportPeriodLabel(
          businessType,
          vatReportingType,
          new Date(cache.transactionDate as any),
        );
      await manager.getRepository(SlimTransaction).update(
        { id: slim.id },
        { confirmed: true, vatReportingDate: slimPeriod as any },
      );
      recordClassificationWrite(manager, firebaseId, businessNumber, 'feedback.expense_confirmed', slim.externalTransactionId,
        () => ({ subCategoryId: slim.subCategoryId }));
      // The transactions page reads the cache, not slim. Persist the same
      // confirmation in this transaction so an approved payment cannot appear
      // pending until the next provider refresh. Missing cache is valid (archive).
      await manager.getRepository(FullTransactionCache).update(
        { userId: firebaseId, externalTransactionId: slim.externalTransactionId },
        { confirmed: true, vatReportingDate: slimPeriod as any },
      );

      this.logger.log(
        `approveMatched: doc=${doc.id} + tx=${slim.id} → expense=${expense.id} (biz=${businessNumber})`,
      );
      return { expenseId: expense.id };
    });
  }

  // ====================================================================
  // APPROVE — "doc_only" row (cash receipt, no transaction)
  // ====================================================================

  async approveDocCash(
    firebaseId: string,
    businessNumber: string,
    documentId: number,
    overrides: ReviewOverrides = {},
    actorUserId: string = firebaseId,
  ): Promise<{ expenseId: number }> {
    const doc = await this.docRepo.findOne({ where: { id: documentId } });
    if (!doc) throw new NotFoundException(`Document ${documentId} not found`);
    await this.assertDocOwnership(doc, firebaseId, businessNumber);
    await this.hydratePairedInvoiceVat(doc);
    if (doc.deletedAt) {
      throw new BadRequestException(`Document ${documentId} is deleted; restore it before approval`);
    }
    if (doc.status !== ExtractedDocStatus.PENDING_REVIEW) {
      throw new BadRequestException(
        `Document ${documentId} is not pending_review (status=${doc.status})`,
      );
    }

    // D8 (Phase 4.3): annual documents are never expenses — route to "תייק".
    if (doc.documentKind === DocumentKind.ANNUAL_DOCUMENT) {
      throw new BadRequestException('מסמך שנתי — לא הוצאה; יש לתייק אותו לדוח השנתי');
    }

    const finalCategory    = overrides.category    ?? doc.category    ?? '';
    const finalSubCategory = overrides.subCategory ?? doc.subCategory ?? '';
    const finalVatPercent  = Number(overrides.vatPercent ?? doc.vatPercent ?? 0);
    const finalTaxPercent  = Number(overrides.taxPercent ?? doc.taxPercent ?? 0);
    // See approveMatched's comment: leaving this undefined (rather than
    // falling back to doc.isEquipment) lets the resolved card's isEquipment
    // win in applyClassificationToExpense.
    const finalEquipment   = overrides.isEquipment;
    // No linked bank transaction on a doc_only row, so a date/amount
    // override here has always been unambiguously safe — nothing for it
    // to diverge from. FX docs keep their derived sum (see
    // buildExpenseAmountFromDoc + the ReviewOverrides.amount doc comment).
    const dateInput=overrides.date||doc.date;
    if(!dateInput||!/^\d{4}-\d{2}-\d{2}$/.test(String(dateInput).slice(0,10))||(!Number.isFinite(new Date(dateInput).getTime()) || new Date(dateInput).toISOString().slice(0,10)!==String(dateInput).slice(0,10)))throw new BadRequestException('יש להשלים תאריך תקין לפני האישור');
    const finalDate = new Date(dateInput);

    const amounts = this.buildExpenseAmountFromDoc(doc, overrides);
    const finalSum = amounts.sum;

    return this.dataSource.transaction(async manager => {
      await this.emailStore?.assertRetained(doc.driveFileId,manager);
      const current = await manager.getRepository(ExtractedDocument).findOne({
        where: { id: doc.id, userId: doc.userId, businessNumber },
        lock: { mode: 'pessimistic_write' },
      });
      if (!current || current.deletedAt || current.status !== ExtractedDocStatus.PENDING_REVIEW)
        throw new BadRequestException('המסמך השתנה ואינו זמין לאישור');
      // Phase 4.1: joins this transaction (see approveMatched).
      const expense = await this.expensesService.addExpense(
        {
          supplier: overrides.supplier ?? doc.supplier ?? '',
          supplierID: overrides.supplierId ?? doc.supplierId ?? '',
          // expenseNumber is misnamed — it carries the invoice number from
          // the OCR'd document, NOT a separate user-entered reference.
          // Override wins; otherwise whatever OCR captured (null when the
          // doc has no printed number — rare for invoices, common for
          // cash receipts).
          expenseNumber: overrides.invoiceNumber ?? doc.invoiceNumber ?? undefined as any,
          subCategoryId: overrides.subCategoryId ?? doc.subCategoryId ?? undefined,
          category: finalCategory,
          subCategory: finalSubCategory,
          sum: finalSum,
          ...this.documentVatBreakdown(doc, overrides),
          taxPercent: finalTaxPercent,
          vatPercent: finalVatPercent,
          acknowledgeDuplicate: overrides.acknowledgeDuplicate ?? false,
          date: finalDate as any,
          note: undefined as any,
          file: undefined as any,
          // See approveMatched's comment — omitted (not 0) so the resolved
          // catalog card's reductionPercent wins instead of being silently
          // discarded. doc_only has no doc-vs-slim question either way
          // (there is no slim side), same fix regardless.
          isEquipment: finalEquipment,
          originalCurrency: amounts.originalCurrency as any,
          originalSum: amounts.originalSum as any,
        } as any,
        firebaseId,
        businessNumber,
        // See approveMatched's comment — supplier creation is opt-in only
        // via the explicit bookmark dialog, never a side effect of approval.
        false,
        manager,
        { documentType: doc.documentType, supplier: doc.supplier, invoiceNumber: doc.invoiceNumber },
        undefined,
        false,
        actorUserId,
      );

      // Resolve + stamp the VAT report period on the Expense — ALWAYS, not
      // just on override. addExpense doesn't compute it, so without this the
      // row would carry a NULL vatReportingDate. User override wins; else
      // derive from the business cadence + the (possibly overridden) date.
      const business = await this.businessRepo.findOne({
        where: { firebaseId, businessNumber },
      });
      const reportPeriod = overrides.reportPeriod
        ?? this.sharedService.buildReportPeriodLabel(
          business?.businessType ?? BusinessType.LICENSED,
          business?.vatReportingType ?? VATReportingType.MONTHLY_REPORT,
          finalDate,
        );

      // (Phase 4.4/D3: expense.pnlCategory is dead — P&L groups by section.)
      await manager.getRepository(Expense).update(
        { id: expense.id },
        { sourceDocumentId: doc.id, vatReportingDate: reportPeriod as any },
      );

      await manager.getRepository(ExtractedDocument).update(
        { id: doc.id },
        {
          status: ExtractedDocStatus.APPROVED,
          confirmedExpenseId: expense.id,
          ...this.documentVatPatch(doc, overrides, expense),
          // D8: an approved doc IS an expense invoice — flips UNIDENTIFIED
          // rows that were approved with an explicit classification.
          documentKind: DocumentKind.EXPENSE_INVOICE,
          ...(overrides.allocationNumber !== undefined ? { allocationNumber: overrides.allocationNumber } : {}),
          ...(overrides.documentType !== undefined ? { documentType: overrides.documentType as any } : {}),
        },
      );

      // Cascade approval to the paired invoice (see approveMatched for
      // the same logic + rationale).
      if (doc.pairedWithDocumentId) {
        await manager.getRepository(ExtractedDocument).update(
          { id: doc.pairedWithDocumentId },
          { status: ExtractedDocStatus.APPROVED, confirmedExpenseId: expense.id },
        );
      }

      this.logger.log(
        `approveDocCash: doc=${doc.id} → expense=${expense.id} (biz=${businessNumber})`,
      );
      return { expenseId: expense.id };
    });
  }

  // ====================================================================
  // APPROVE — "tx_only" row (transaction without a document)
  // ====================================================================

  /**
   * Approve a transaction whose physical-document declaration was already saved.
   * We use the category/sub_category/vat/tax already on the slim_transaction
   * — those were set at classification time — so no inline picker UI is
   * needed in the review modal.
   */
  async approveTxNoDoc(
    firebaseId: string,
    businessNumber: string,
    slimTransactionId: number,
    overrides: ReviewOverrides = {},
    actorUserId: string = firebaseId,
  ): Promise<{ expenseId: number }> {
    const { slim, cache } = await this.loadTxPair(firebaseId, businessNumber, slimTransactionId);
    if (slim.userId !== firebaseId) throw new ForbiddenException('Transaction does not belong to caller');

    const finalCategory    = overrides.category    ?? slim.category;
    const finalSubCategory = overrides.subCategory ?? slim.subCategory;
    const finalVatPercent  = Number(overrides.vatPercent ?? slim.vatPercent);
    const finalTaxPercent  = Number(overrides.taxPercent ?? slim.taxPercent);
    // See approveMatched's comment: leaving this undefined (rather than
    // falling back to slim.isEquipment) lets the resolved card's isEquipment
    // win in applyClassificationToExpense.
    const finalEquipment   = overrides.isEquipment;

    // Product decision: date override applies even on tx_only rows,
    // despite them being a real bank transaction (see ReviewOverrides.date).
    const finalDate = overrides.date ? new Date(overrides.date) : new Date(cache.transactionDate as any);
    const finalSum = overrides.amount ?? this.absIls(cache);

    return this.dataSource.transaction(async manager => {
      const current = await this.lockPhysicalDocumentTransaction(manager, firebaseId, businessNumber, slim.id);
      if (cache.installmentNumber > 1 && (await sharedInvoices(manager, firebaseId, businessNumber, [slim.id])).has(slim.id)) {
        throw new BadRequestException('מסמך העסקה כבר משויך לתשלום הראשון');
      }
      if (!current.hasPhysicalDocument) {
        throw new BadRequestException('יש לצרף מסמך או לסמן שיש ברשותך מסמך פיזי לפני האישור');
      }
      // Phase 4.1: joins this transaction (see approveMatched). tx_only rows
      // have no document, so no subCategoryId backfill source beyond an
      // explicit override and no D7 doc context.
      const expense = await this.expensesService.addExpense(
        {
          supplier: overrides.supplier ?? cache.merchantName,
          supplierID: overrides.supplierId ?? '',
          expenseNumber: overrides.invoiceNumber ?? undefined as any,
          subCategoryId: overrides.subCategoryId ?? undefined,
          category: finalCategory,
          subCategory: finalSubCategory,
          sum: finalSum,
          taxPercent: finalTaxPercent,
          vatPercent: finalVatPercent,
          acknowledgeDuplicate: overrides.acknowledgeDuplicate ?? false,
          date: finalDate as any,
          note: undefined as any,
          file: undefined as any,
          reductionPercent: slim.reductionPercent ?? 0,
          isEquipment: finalEquipment,
          ...({
            externalTransactionId: slim.externalTransactionId,
          } as any),
        } as any,
        firebaseId,
        businessNumber,
        // See approveMatched's comment — supplier creation is opt-in only
        // via the explicit bookmark dialog, never a side effect of approval.
        false,
        manager,
        undefined,
        undefined,
        false,
        actorUserId,
      );

      // Resolve the VAT report period once and stamp it on BOTH the Expense
      // and the slim transaction. ALWAYS written (not just on override) —
      // addExpense doesn't compute the Expense period.
      const business = await this.businessRepo.findOne({
        where: { firebaseId, businessNumber },
      });
      const reportPeriod = overrides.reportPeriod
        ?? slim.vatReportingDate
        ?? this.sharedService.buildReportPeriodLabel(
          business?.businessType ?? BusinessType.LICENSED,
          business?.vatReportingType ?? VATReportingType.MONTHLY_REPORT,
          finalDate,
        );

      // (Phase 4.4/D3: expense.pnlCategory is dead — P&L groups by section.)
      await manager.getRepository(Expense).update(
        { id: expense.id },
        { vatReportingDate: reportPeriod as any, hasPhysicalDocumentSnapshot: true },
      );
      await manager.getRepository(SlimTransaction).update(
        { id: slim.id },
        { confirmed: true, vatReportingDate: reportPeriod as any },
      );
      recordClassificationWrite(manager, firebaseId, businessNumber, 'feedback.expense_confirmed', slim.externalTransactionId,
        () => ({ subCategoryId: slim.subCategoryId }));
      // The transactions page reads the cache, not slim. Persist the same
      // confirmation in this transaction so an approved payment cannot appear
      // pending until the next provider refresh. Missing cache is valid (archive).
      await manager.getRepository(FullTransactionCache).update(
        { userId: firebaseId, externalTransactionId: slim.externalTransactionId },
        { confirmed: true, vatReportingDate: reportPeriod as any },
      );

      this.logger.log(
        `approveTxNoDoc: tx=${slim.id} → expense=${expense.id} (biz=${businessNumber})`,
      );
      return { expenseId: expense.id };
    });
  }

  // ====================================================================
  // LINK — manual pair from a tx_only row
  // ====================================================================

  /** Symmetric writeback through MatchingService; we just verify the user
   *  owns both sides before delegating. */
  async linkDocToTx(
    firebaseId: string,
    businessNumber: string,
    documentId: number,
    slimTransactionId: number,
  ): Promise<{ ok: true }> {
    const doc = await this.docRepo.findOne({ where: { id: documentId } });
    if (!doc) throw new NotFoundException(`Document ${documentId} not found`);
    await this.assertDocOwnership(doc, firebaseId, businessNumber);
    await this.hydratePairedInvoiceVat(doc);
    await this.linkOwnershipCheckTx(firebaseId, businessNumber, slimTransactionId);

    await this.matchingService.linkDocToTx(
      firebaseId,
      businessNumber,
      documentId,
      slimTransactionId,
    );
    return { ok: true };
  }

  // ====================================================================
  // ARCHIVE — delegate to the existing per-row archive in DocumentsService
  // ====================================================================

  archiveDoc(
    firebaseId: string,
    documentId: number,
  ): Promise<{ ok: true; documentId: number; movedFile: boolean }> {
    return this.documentsService.archiveDocument(firebaseId, documentId);
  }

  // ====================================================================
  // D8 (Phase 4.3) — "תייק" + kind triage, delegated to DocumentsService
  // ====================================================================

  /** File an ANNUAL_DOCUMENT (or anything the user says belongs on the
   *  annual report) — terminal NOT_AN_EXPENSE, never an expense/journal. */
  fileDocAsAnnual(
    firebaseId: string,
    documentId: number,
  ): Promise<{ ok: true; documentId: number }> {
    return this.documentsService.fileDocumentAsAnnual(firebaseId, documentId);
  }

  /** Re-kind a PENDING_REVIEW row (UNIDENTIFIED triage). */
  setDocKind(
    firebaseId: string,
    documentId: number,
    documentKind: DocumentKind,
  ): Promise<{ ok: true; documentId: number; documentKind: DocumentKind }> {
    return this.documentsService.setDocumentKind(firebaseId, documentId, documentKind);
  }

  // ====================================================================
  // UNPAIR — "פצל" on an invoice_receipt_pair row
  // ====================================================================

  /**
   * Reverse a pair set by DocumentPairingService. Receipt reverts to
   * documentType=RECEIPT, invoice reverts to status=PENDING_REVIEW; both
   * back-pointers cleared. Either side of the pair can be the entry
   * point — the service follows the back-pointer to find the partner.
   *
   * Defensive: refuses to unpair if either half is APPROVED (the receipt
   * has already become an Expense's sourceDocumentId; un-pairing would
   * orphan the invoice and confuse audit trails). User would have to
   * reverse the Expense first.
   */
  async unpair(
    firebaseId: string,
    documentId: number,
  ): Promise<{ ok: true }> {
    const doc = await this.docRepo.findOne({ where: { id: documentId } });
    if (!doc) throw new NotFoundException(`Document ${documentId} not found`);
    await this.assertDocOwnership(doc, firebaseId, doc.businessNumber ?? '');
    if (!doc.pairedWithDocumentId) {
      throw new BadRequestException(`Document ${documentId} is not paired`);
    }
    if (doc.status === ExtractedDocStatus.APPROVED) {
      throw new BadRequestException(
        `Cannot unpair an APPROVED row — reverse the Expense first`,
      );
    }
    const partner = await this.docRepo.findOne({
      where: { id: doc.pairedWithDocumentId },
    });
    if (partner?.status === ExtractedDocStatus.APPROVED) {
      throw new BadRequestException(
        `Cannot unpair: partner row is APPROVED — reverse the Expense first`,
      );
    }
    await this.documentPairingService.unpair(documentId);
    return { ok: true };
  }
  /** Validate immediately; queued completion rechecks and links atomically after the AI wait. */
  async uploadDocAndLinkToTx(firebaseId:string,businessNumber:string,slimTransactionId:number,file:{buffer:Buffer;originalname:string;mimetype:string;size:number},actor=firebaseId,homeEvidenceOnly=false):Promise<any>{
    const {slim}=await this.loadTxPair(firebaseId,businessNumber,slimTransactionId,homeEvidenceOnly);
    if(slim.matchedDocumentId && !homeEvidenceOnly)throw new BadRequestException('Transaction is already linked');
    return this.documentsService.uploadAndOcrDoc(firebaseId,businessNumber,file.buffer,file.originalname,file.mimetype,slimTransactionId,actor,homeEvidenceOnly);
  }


  // ====================================================================
  // DELETE — same shape as archive, different terminal status
  // ====================================================================

  /**
   * "מחק" on a doc-side row. Same handling as archive (file stays in
   * processed/, slim matched row gets reset) — the only difference vs
   * archive is `status = REJECTED` instead of ARCHIVED.
   *
   *   ARCHIVED — "I'm not claiming it now but the doc is real, keep for audit."
   *   REJECTED — "This isn't a real expense doc — OCR junk, duplicate, etc."
   *
   * Both leave the DB row in place (soft-delete) so a future reports/admin
   * UI can re-surface rejected docs if needed.
   *
   * Implementation: delegates to documentsService.archiveDocument with the
   * REJECTED target status — the matched-slim reset logic is single-sourced
   * there.
   */
  async deleteDoc(
    firebaseId: string,
    documentId: number,
    rejectionReason?: string | null,
  ): Promise<{ ok: true; documentId: number; movedFile: boolean }> {
    return this.documentsService.archiveDocument(
      firebaseId,
      documentId,
      ExtractedDocStatus.REJECTED,
      rejectionReason,
    );
  }

  // ====================================================================
  // REJECT — "this transaction is NOT an expense, don't surface it again"
  // ====================================================================

  /** Route an unmatched payment out of review without changing catalog law. */
  async routeTx(firebaseId: string, businessNumber: string, transactionId: number,
    disposition: 'deferred' | 'annual'): Promise<{ ok: true }> {
    if (!['deferred', 'annual'].includes(disposition)) throw new BadRequestException('Invalid review disposition');
    await this.assertBusinessOwnership(firebaseId, businessNumber);
    await this.dataSource.transaction(async manager => {
      const repository = manager.getRepository(SlimTransaction);
      const slim = await repository.findOne({ where: { id: transactionId, userId: firebaseId, businessNumber }, lock: { mode: 'pessimistic_write' } });
      if (!slim) throw new NotFoundException('Transaction not found');
      if (slim.confirmed || slim.isLocked || slim.isRejected || slim.matchedDocumentId) {
        throw new BadRequestException('התנועה השתנתה או אינה זמינה לסיווג. יש לרענן את הרשימה');
      }
      await repository.update({ id: slim.id, userId: firebaseId, businessNumber }, {
        reviewDisposition: disposition, reviewDispositionDocumentId: null,
      });
    });
    return { ok: true };
  }

  /** Reject the displayed matched aggregate in one DB transaction. Never
   * call the separate document/transaction endpoints sequentially here. */
  async rejectMatched(
    firebaseId: string,
    businessNumber: string,
    documentId: number,
    transactionId: number,
    rejectionReason?: string | null,
  ): Promise<{ ok: true }> {
    const reason = rejectionReason?.trim() || null;
    if (reason && reason.length > 500) throw new BadRequestException('Rejection reason must not exceed 500 characters');
    await this.assertBusinessOwnership(firebaseId, businessNumber);
    await this.dataSource.transaction(async manager => {
      const user = await manager.getRepository(User).findOneOrFail({ where: { firebaseId } });
      const slimRepo = manager.getRepository(SlimTransaction);
      const docRepo = manager.getRepository(ExtractedDocument);
      const slim = await slimRepo.findOne({ where: { id: transactionId, userId: firebaseId, businessNumber }, lock: { mode: 'pessimistic_write' } });
      const doc = await docRepo.findOne({ where: { id: documentId, userId: user.index, businessNumber }, lock: { mode: 'pessimistic_write' } });
      if (!slim || !doc) throw new NotFoundException('Review row not found');
      if (slim.confirmed || slim.isLocked || doc.confirmedExpenseId != null || doc.status === ExtractedDocStatus.APPROVED) {
        throw new BadRequestException('לא ניתן לדחות הוצאה שאושרה או ננעלה');
      }
      if (slim.isRejected || doc.deletedAt || doc.status !== ExtractedDocStatus.PENDING_REVIEW
        || slim.matchedDocumentId !== doc.id || doc.matchedTransactionId !== slim.id) {
        throw new ConflictException('הקישור או מצב ההוצאה השתנו. יש לרענן את הרשימה ולנסות שוב');
      }
      const documents = [doc];
      // A displayed invoice/receipt pair is one document-side aggregate.
      if (doc.pairedWithDocumentId) {
        const partner = await docRepo.findOne({ where: { id: doc.pairedWithDocumentId, userId: user.index, businessNumber }, lock: { mode: 'pessimistic_write' } });
        if (!partner || partner.deletedAt || partner.confirmedExpenseId != null
          || partner.status !== ExtractedDocStatus.PAIRED || partner.pairedWithDocumentId !== doc.id
          || (partner.matchedTransactionId != null && partner.matchedTransactionId !== slim.id)) {
          throw new ConflictException('צמד המסמכים השתנה. יש לרענן את הרשימה ולנסות שוב');
        }
        documents.push(partner);
      }
      for (const document of documents) {
        await docRepo.update({ id: document.id, userId: user.index, businessNumber }, {
          status: ExtractedDocStatus.REJECTED, rejectionReason: reason,
          matchedTransactionId: null, matchStatus: null,
        });
      }
      await slimRepo.update({ id: slim.id, userId: firebaseId, businessNumber }, {
        isRejected: true, matchedDocumentId: null,
      });
      recordClassificationWrite(manager, firebaseId, businessNumber, 'feedback.expense_rejected', slim.externalTransactionId,
        () => ({ subCategoryId: slim.subCategoryId }));
    });
    return { ok: true };
  }

  /** Durable user decision, independent of the category's recognition law. */
  async rejectTx(
    firebaseId: string,
    businessNumber: string,
    slimTransactionId: number,
  ): Promise<{ ok: true }> {
    await this.setTransactionRejected(firebaseId, businessNumber, slimTransactionId, true);
    return { ok: true };
  }

  async restoreTx(firebaseId: string, businessNumber: string, transactionId: number): Promise<{ ok: true }> {
    await this.setTransactionRejected(firebaseId, businessNumber, transactionId, false);
    return { ok: true };
  }

  private async setTransactionRejected(firebaseId: string, businessNumber: string, transactionId: number, isRejected: boolean): Promise<void> {
    await this.assertBusinessOwnership(firebaseId, businessNumber);
    await this.dataSource.transaction(async manager => {
      const repository = manager.getRepository(SlimTransaction);
      const slim = await repository.findOne({ where: { id: transactionId, userId: firebaseId, businessNumber }, lock: { mode: 'pessimistic_write' } });
      if (!slim) throw new NotFoundException('Transaction not found');
      if (slim.confirmed || slim.isLocked) throw new BadRequestException('לא ניתן לדחות או להחזיר תנועה שאושרה או ננעלה');
      if (isRejected) {
        const user = await manager.getRepository(User).findOneOrFail({ where: { firebaseId } });
        // The matching document can belong to another business of this owner.
        // Detach the payment without changing the document's review lifecycle.
        await manager.getRepository(ExtractedDocument).update(
          { userId: user.index, matchedTransactionId: slim.id },
          { matchedTransactionId: null, matchStatus: null },
        );
      }
      await repository.update({ id: slim.id, userId: firebaseId, businessNumber },
        { isRejected, ...(isRejected ? { matchedDocumentId: null } : {}) });
      recordClassificationWrite(manager, firebaseId, businessNumber,
        isRejected ? 'feedback.expense_rejected' : 'feedback.expense_restored', slim.externalTransactionId,
        () => ({ subCategoryId: slim.subCategoryId }));
    });
  }

  // ====================================================================
  // HELPERS
  // ====================================================================

  /** A business number alone is not an ownership boundary. */
  private async assertBusinessOwnership(
    firebaseId: string,
    businessNumber: string,
  ): Promise<void> {
    const ownedBusiness = await this.businessRepo.findOne({
      where: { firebaseId, businessNumber },
      select: ['id'],
    });
    if (!ownedBusiness) {
      throw new ForbiddenException('Business does not belong to the current user');
    }
  }

  /** Load eligible (expense-classified, not-yet-confirmed) slim
   *  transactions whose date is on or before the period end. Upper
   *  bound only — late-classified transactions from prior periods stay
   *  visible until the user resolves them, matching the doc-side scope
   *  in `getReportPreview` step 3. */
  private async loadTransactionsInRange(
    firebaseId: string,
    businessNumber: string,
    range: { from: Date; to: Date },
  ): Promise<Array<{ slim: SlimTransaction; cache: FullTransactionCache }>> {
    const rows = await this.slimRepo
      .createQueryBuilder('slim')
      .innerJoinAndMapOne(
        'slim.cache',
        FullTransactionCache,
        'cache',
        'cache.userId = slim.userId AND cache.externalTransactionId = slim.externalTransactionId',
      )
      .where('slim.userId = :uid', { uid: firebaseId })
      .andWhere('slim.businessNumber = :bn', { bn: businessNumber })
      .andWhere('slim.isRecognized = true')
      .andWhere('slim.isRejected = false')
      .andWhere('slim.reviewDisposition IS NULL')
      .andWhere('slim.confirmed = false')
      .andWhere('NOT (' + cashflowExcludedSql('slim') + ')')
      .andWhere(withoutSharedInvoice)
      .andWhere('cache.transactionDate <= :to', { to: range.to })
      .orderBy('cache.transactionDate', 'ASC')
      .getMany();

    // joinAndMapOne attaches `.cache` to the slim row at runtime.
    return rows.map(r => ({
      slim: r,
      cache: (r as any).cache as FullTransactionCache,
    }));
  }

  /** Both halves of a matched pair must (a) exist, (b) belong to the
   *  caller, (c) be in a state where approve makes sense. Throws with a
   *  specific message on any failure so the UI can surface what went wrong
   *  rather than a generic 500. */
  private async loadMatchedPair(
    firebaseId: string,
    businessNumber: string,
    documentId: number,
    slimTransactionId: number,
  ): Promise<{ doc: ExtractedDocument; slim: SlimTransaction; cache: FullTransactionCache }> {
    const doc = await this.docRepo.findOne({ where: { id: documentId } });
    if (!doc) throw new NotFoundException(`Document ${documentId} not found`);
    await this.assertDocOwnership(doc, firebaseId, businessNumber);
    await this.hydratePairedInvoiceVat(doc);
    if (doc.deletedAt) {
      throw new BadRequestException(`Document ${documentId} is deleted; restore it before approval`);
    }
    if (doc.status !== ExtractedDocStatus.PENDING_REVIEW) {
      throw new BadRequestException(
        `Document ${documentId} is not pending_review (status=${doc.status})`,
      );
    }
    if (doc.matchedTransactionId !== slimTransactionId) {
      throw new BadRequestException(
        `Document ${documentId} is not paired with transaction ${slimTransactionId} ` +
        `(current pair: ${doc.matchedTransactionId ?? 'none'})`,
      );
    }
    const { slim, cache } = await this.loadTxPair(firebaseId, businessNumber, slimTransactionId);
    return { doc, slim, cache };
  }

  /** Single-tx loader for the tx-side action paths. */
  private async loadTxPair(
    firebaseId: string,
    businessNumber: string,
    slimTransactionId: number,
    homeEvidenceOnly = false,
  ): Promise<{ slim: SlimTransaction; cache: FullTransactionCache }> {
    const slim = await this.slimRepo.findOne({ where: { id: slimTransactionId } });
    if (!slim) throw new NotFoundException(`Transaction ${slimTransactionId} not found`);
    if (slim.userId !== firebaseId) throw new ForbiddenException('Transaction does not belong to caller');
    const annualEvidence = homeEvidenceOnly && slim.reviewDisposition === 'annual';
    if (slim.reviewDisposition && !annualEvidence)
      throw new BadRequestException('התנועה סווגה לטיפול אחר; יש לשנות את הסיווג לפני אישור או קישור');
    if (slim.isRejected) throw new BadRequestException('התנועה נדחתה; יש לבטל את הדחייה לפני אישור או קישור');
    if (slim.businessNumber !== businessNumber) {
      throw new ForbiddenException(`Transaction ${slimTransactionId} is not in business ${businessNumber}`);
    }
    const excluded = await this.slimRepo.createQueryBuilder('slim')
      .where('slim.id = :id AND slim.userId = :uid', { id: slim.id, uid: slim.userId })
      .andWhere(cashflowExcludedSql('slim')).getCount();
    if (excluded) throw new BadRequestException('התנועה מוחרגת מהתזרים ולא ניתן לאשרה כהוצאה');
    if (slim.confirmed && !homeEvidenceOnly) {
      throw new BadRequestException(`Transaction ${slimTransactionId} is already confirmed`);
    }
    const cache = await this.cacheRepo.findOne({
      where: {
        userId: slim.userId,
        externalTransactionId: slim.externalTransactionId,
      },
    });
    if (!cache) {
      // Cache eviction is expected. Never reconstruct bank financial data from slim.
      throw new NotFoundException(
        `FullTransactionCache for slim ${slimTransactionId} not found`,
      );
    }
    return { slim, cache };
  }

  private async assertDocOwnership(
    doc: ExtractedDocument,
    firebaseId: string,
    businessNumber: string,
  ): Promise<void> {
    if (doc.businessNumber !== businessNumber) {
      throw new ForbiddenException(`Document ${doc.id} is not in business ${businessNumber}`);
    }
    // Document-side ownership is enforced via userId (numeric user.index).
    // Cheap re-check so manual API calls can't act on someone else's docs.
    const user = await this.userRepo.findOne({ where: { firebaseId } });
    if (!user || doc.userId !== user.index) {
      throw new ForbiddenException(`Document ${doc.id} does not belong to caller`);
    }
  }

  // ====================================================================
  // IN-PROGRESS EDIT SAVE (blocking — not approve, no status change)
  // ====================================================================

  /**
   * Persist an in-progress edit onto the pending document row itself.
   * NOT an approve — status/confirmedExpenseId/documentKind are untouched
   * (this row still needs approve-time classification resolution, D9
   * mapping, journal posting, etc.). Lets the review edit dialog save
   * immediately instead of only carrying the change in-memory until the
   * user clicks approve — which could be minutes/rows later, or never,
   * if they navigate away first (loadPreview would then re-fetch the
   * un-edited raw DB row and silently drop the edit).
   *
   * Covers matched rows too (source of truth is the document — see
   * approveMatched's "doc wins over slim" comment).
   */
  async updateDocFields(
    firebaseId: string,
    businessNumber: string,
    documentId: number,
    fields: UpdateDocFields,
  ): Promise<{ ok: true; amount: number | null; currency: string; ilsAmount: number | null; fxRateToIls: number | null; extractionStatus: 'complete' | 'issue' }> {
    const doc = await this.docRepo.findOne({ where: { id: documentId } });
    if (!doc) throw new NotFoundException(`Document ${documentId} not found`);
    await this.assertDocOwnership(doc, firebaseId, businessNumber);
    await this.hydratePairedInvoiceVat(doc);
    if (doc.deletedAt) {
      throw new BadRequestException(`Document ${documentId} is deleted; restore it before editing`);
    }
    if (doc.status !== ExtractedDocStatus.PENDING_REVIEW) {
      throw new BadRequestException(
        `Document ${documentId} is not pending_review (status=${doc.status})`,
      );
    }
    // Same guard approveMatched applies — an annual document is never an
    // expense, so classifying it doesn't make sense.
    if (doc.documentKind === DocumentKind.ANNUAL_DOCUMENT) {
      throw new BadRequestException('מסמך שנתי — לא ניתן לערוך סיווג הוצאה עבורו');
    }

    const breakdown = this.documentVatBreakdown(doc, fields);
    validateVatBreakdown(Number(fields.amount ?? doc.amount), breakdown);
    const patch: Partial<ExtractedDocument> = {};
    if (fields.documentVatAmount !== undefined) patch.vat = fields.documentVatAmount == null ? null : String(fields.documentVatAmount);
    if (fields.vatTaxableBase !== undefined) patch.vatTaxableBase = fields.vatTaxableBase == null ? null : String(fields.vatTaxableBase);
    if (fields.vatExemptAmount !== undefined) patch.vatExemptAmount = fields.vatExemptAmount == null ? null : String(fields.vatExemptAmount);
    if (fields.amount !== undefined || fields.documentVatAmount !== undefined) {
      patch.amountBeforeVat = breakdown.documentVatAmount == null ? null
        : (Number(fields.amount ?? doc.amount) - breakdown.documentVatAmount).toFixed(2);
    }
    if (fields.category !== undefined) patch.category = fields.category ?? null;
    if (fields.subCategory !== undefined) patch.subCategory = fields.subCategory ?? null;
    if (fields.subCategoryId !== undefined) patch.subCategoryId = fields.subCategoryId ?? null;
    if (fields.vatPercent !== undefined) patch.vatPercent = fields.vatPercent as any;
    if (fields.taxPercent !== undefined) patch.taxPercent = fields.taxPercent as any;
    if (fields.isEquipment !== undefined) patch.isEquipment = fields.isEquipment ?? null;
    if (fields.date !== undefined) patch.date = fields.date ?? null;
    if (fields.amount !== undefined) patch.amount = fields.amount as any;
    if (fields.currency !== undefined) patch.currency = this.normalizeReviewCurrency(fields.currency);
    if (fields.supplierId !== undefined) patch.supplierId = fields.supplierId ?? null;
    if (fields.supplier !== undefined) patch.supplier = fields.supplier ?? null;
    if (fields.invoiceNumber !== undefined) patch.invoiceNumber = fields.invoiceNumber ?? null;
    if (fields.allocationNumber !== undefined) patch.allocationNumber = fields.allocationNumber ?? null;
    if (fields.documentType !== undefined) patch.documentType = (fields.documentType as any) ?? null;
    if (fields.reportPeriod !== undefined) patch.vatReportingDate = (fields.reportPeriod as any) ?? null;

    const fxInputsChanged = fields.amount !== undefined || fields.currency !== undefined || fields.date !== undefined;
    if (fxInputsChanged) {
      const amount = Number(fields.amount ?? doc.amount ?? 0);
      const currency = this.normalizeReviewCurrency(fields.currency ?? doc.currency ?? 'ILS');
      const date = new Date(fields.date ?? doc.date ?? new Date());
      const quote = await this.quoteFxAmount(amount, currency, date);
      patch.currency = quote.currency;
      patch.ilsAmount = quote.ilsAmount == null ? null : String(quote.ilsAmount);
      patch.fxRateToIls = quote.fxRateToIls == null ? null : String(quote.fxRateToIls);
    }

    if (Object.keys(patch).length > 0) {
      await this.docRepo.update({ id: documentId }, patch);
    }
    return {
      ok: true,
      extractionStatus: getReviewExtractionStatus({ ...doc, ...patch }),
      amount: fields.amount !== undefined ? Number(fields.amount) : (doc.amount == null ? null : Number(doc.amount)),
      currency: (patch.currency ?? doc.currency ?? 'ILS') as string,
      ilsAmount: patch.ilsAmount !== undefined
        ? (patch.ilsAmount == null ? null : Number(patch.ilsAmount))
        : (doc.ilsAmount == null ? null : Number(doc.ilsAmount)),
      fxRateToIls: patch.fxRateToIls !== undefined
        ? (patch.fxRateToIls == null ? null : Number(patch.fxRateToIls))
        : (doc.fxRateToIls == null ? null : Number(doc.fxRateToIls)),
    };
  }

  /**
   * Persist an in-progress edit onto the pending slim transaction itself.
   * NOT an approve — `confirmed`/`isRecognized` are untouched. See
   * updateDocFields's doc comment for the "why persist before approve"
   * rationale. Reuses loadTxPair's existing ownership/businessNumber/
   * not-already-confirmed guard.
   */
  async updateTxFields(
    firebaseId: string,
    businessNumber: string,
    slimTransactionId: number,
    fields: UpdateTxFields,
  ): Promise<{ ok: true }> {
    const { slim } = await this.loadTxPair(firebaseId, businessNumber, slimTransactionId);

    const patch: Partial<SlimTransaction> = {};
    if (fields.category !== undefined && fields.category != null) patch.category = fields.category;
    if (fields.subCategory !== undefined && fields.subCategory != null) patch.subCategory = fields.subCategory;
    if (fields.subCategoryId !== undefined) patch.subCategoryId = fields.subCategoryId ?? null;
    if (fields.vatPercent !== undefined) patch.vatPercent = fields.vatPercent;
    if (fields.taxPercent !== undefined) patch.taxPercent = fields.taxPercent;
    if (fields.reductionPercent !== undefined) patch.reductionPercent = fields.reductionPercent;
    if (fields.isEquipment !== undefined) patch.isEquipment = fields.isEquipment ?? false;
    if (fields.reportPeriod !== undefined) patch.vatReportingDate = (fields.reportPeriod as any) ?? null;

    if (Object.keys(patch).length > 0) {
      await this.slimRepo.update({ id: slim.id }, patch);
    }
    return { ok: true };
  }

  /** Explicit evidence declaration, independent of classification and cache refresh. */
  async setPhysicalDocument(
    firebaseId: string,
    businessNumber: string,
    transactionId: number,
    hasPhysicalDocument: boolean,
  ): Promise<{ hasPhysicalDocument: boolean }> {
    if (typeof hasPhysicalDocument !== 'boolean') throw new BadRequestException('hasPhysicalDocument must be boolean');
    return this.dataSource.transaction(async manager => {
      const slim = await this.lockPhysicalDocumentTransaction(manager, firebaseId, businessNumber, transactionId);
      await manager.getRepository(SlimTransaction).update({ id: slim.id }, { hasPhysicalDocument });
      return { hasPhysicalDocument };
    });
  }

  private async lockPhysicalDocumentTransaction(
    manager: EntityManager, firebaseId: string, businessNumber: string, transactionId: number,
  ): Promise<SlimTransaction> {
    const slim = await manager.getRepository(SlimTransaction).findOne({
      where: { id: transactionId, userId: firebaseId, businessNumber },
      lock: { mode: 'pessimistic_write' },
    });
    if (!slim) throw new NotFoundException('Transaction not found');
    if (slim.reviewDisposition) throw new BadRequestException('התנועה סווגה לטיפול אחר; יש לשנות את הסיווג תחילה');
    if (slim.isRejected) throw new BadRequestException('התנועה נדחתה; יש לבטל את הדחייה תחילה');
    if (slim.confirmed || slim.isLocked) throw new BadRequestException('לא ניתן לשנות תנועה שאושרה או ננעלה');
    if (slim.matchedDocumentId != null) throw new BadRequestException('לתנועה כבר מקושר מסמך; יש לרענן את הרשימה');
    return slim;
  }

  private async linkOwnershipCheckTx(
    firebaseId: string,
    businessNumber: string,
    slimTransactionId: number,
  ): Promise<void> {
    const slim = await this.slimRepo.findOne({ where: { id: slimTransactionId } });
    if (!slim) throw new NotFoundException(`Transaction ${slimTransactionId} not found`);
    if (slim.userId !== firebaseId) throw new ForbiddenException('Transaction does not belong to caller');
    if (slim.reviewDisposition) throw new BadRequestException('התנועה סווגה לטיפול אחר; יש לשנות את הסיווג לפני קישור');
    if (slim.isRejected) throw new BadRequestException('התנועה נדחתה; יש לבטל את הדחייה לפני קישור');
    if (slim.businessNumber !== businessNumber) {
      throw new ForbiddenException(`Transaction ${slimTransactionId} is not in business ${businessNumber}`);
    }
  }

  /** Document row → wire shape. Number casts protect against TypeORM
   *  returning decimals as strings from MySQL. `supplierIndexes` contains
   *  the pre-computed unambiguous saved-supplier identity matches.
   *
   *  When the doc's supplier is in that map, the row's classification
   *  (category / sub-category / vat% / tax% / isEquipment) is hydrated from
   *  the saved supplier rather than from the OCR guess — the master record
   *  is the user's authoritative classification for that vendor, so a known
   *  supplier should land in the review modal already filled in. The OCR
   *  values remain the fallback when the doc has no known supplier (or the
   *  saved field is blank). */
  private toDocSummary(
    d: ExtractedDocument,
    supplierIndexes: { byTaxId: Map<string, Supplier>; byName: Map<string, Supplier> },
  ): ReviewDocSummary {
    const savedSupplier = findSupplierByIdentity(
      d.supplierId,
      d.supplier,
      supplierIndexes,
    );

    return {
      documentId: d.id,
      routingNote: emailRoutingNote(d.emailRouting),
      driveFileId: d.driveFileId,
      driveFileName: d.driveFileName,
      supplier: d.supplier,
      supplierId: d.supplierId,
      date: d.date,
      invoiceNumber: d.invoiceNumber,
      allocationNumber: d.allocationNumber,
      amount: d.amount != null ? Number(d.amount) : null,
      documentVatAmount: d.vat == null ? null : Number(d.vat),
      vatTaxableBase: d.vatTaxableBase == null ? null : Number(d.vatTaxableBase),
      vatExemptAmount: d.vatExemptAmount == null ? null : Number(d.vatExemptAmount),
      // Saved-supplier classification wins over the OCR guess for known
      // vendors; fall back to the OCR'd value when no master row exists.
      category: savedSupplier?.category || d.category,
      subCategory: savedSupplier?.subCategory || d.subCategory,
      vatPercent: savedSupplier?.vatPercent != null
        ? Number(savedSupplier.vatPercent)
        : (d.vatPercent != null ? Number(d.vatPercent) : null),
      taxPercent: savedSupplier?.taxPercent != null
        ? Number(savedSupplier.taxPercent)
        : (d.taxPercent != null ? Number(d.taxPercent) : null),
      isEquipment: savedSupplier?.isEquipment ?? d.isEquipment,
      uploadDate: d.uploadDate ? d.uploadDate.toISOString() : null,
      documentType: d.documentType,
      documentKind: d.documentKind,
      extractionStatus: getReviewExtractionStatus(d),
      currency: d.currency ?? 'ILS',
      ilsAmount: d.ilsAmount != null ? Number(d.ilsAmount) : null,
      fxRateToIls: d.fxRateToIls != null ? Number(d.fxRateToIls) : null,
      matchedSupplierKnown: !!savedSupplier,
    };
  }

  /** Slim+cache → wire shape. Amount is the positive ILS value; original
   *  currency is surfaced separately so the modal can show "$50 (₪185)". */
  /** knownSupplierByName is only passed for tx_only rows (see the third
   *  pass below) — a raw bank merchant has no supplierId to match on, so
   *  matchedSupplierKnown falls back to a name comparison there. Matched-
   *  row calls omit it (the frontend derives supplierStatusLabel from the
   *  doc side for those), so it defaults to false and is simply unused. */
  private toTxSummary(
    slim: SlimTransaction,
    cache: FullTransactionCache,
    knownSupplierByName?: Map<string, Supplier>,
  ): ReviewTxSummary {
    const isNonIls = cache.currency && cache.currency !== 'ILS';
    return {
      slimTransactionId: slim.id,
      hasPhysicalDocument: slim.hasPhysicalDocument === true,
      externalTransactionId: slim.externalTransactionId,
      date: this.dateToYmd(cache.transactionDate),
      amount: this.absIls(cache),
      merchantName: cache.merchantName,
      category: slim.category,
      subCategory: slim.subCategory,
      subCategoryId: slim.subCategoryId,
      vatPercent: slim.vatPercent,
      taxPercent: slim.taxPercent,
      isEquipment: slim.isEquipment,
      originalAmount: isNonIls ? Math.abs(Number(cache.amount)) : null,
      originalCurrency: isNonIls ? cache.currency : null,
      ilsConversionRecorded: !isNonIls || cache.ilsAmount != null,
      matchedSupplierKnown: knownSupplierByName
        ? knownSupplierByName.has(normalizeSupplierName(cache.merchantName))
        : false,
    };
  }

  /** Positive ILS value for a cache row, mirroring the FX rule used
   *  everywhere else: prefer pre-converted ilsAmount, fall back to
   *  abs(amount) since expenses are stored negative. */
  private absIls(cache: FullTransactionCache): number {
    if (cache.ilsAmount != null) return Number(cache.ilsAmount);
    return Math.abs(Number(cache.amount));
  }

  /**
   * Build the sum/originalCurrency/originalSum trio to feed into
   * `ExpensesService.addExpense` from an OCR'd document. addExpense's
   * internal FX path activates whenever `originalCurrency` is set and
   * not 'ILS' AND `originalSum` is present — it pulls the BOI rate at
   * the expense date and stamps `originalCurrency` + `originalSum` on
   * the resulting Expense for the dashboard's "$X (₪Y)" rendering. For
   * ILS docs we just pass `sum` and leave the original fields null so
   * that branch doesn't fire.
   */
  private async hydratePairedInvoiceVat(doc: ExtractedDocument): Promise<void> {
    if (doc.documentType !== 'invoice_receipt_pair' || !doc.pairedWithDocumentId || doc.vat != null) return;
    const invoice = await this.docRepo.findOne({ where: {
      id: doc.pairedWithDocumentId, userId: doc.userId, businessNumber: doc.businessNumber,
    } });
    if (!invoice || invoice.deletedAt || invoice.pairedWithDocumentId !== doc.id || invoice.vat == null
      || (invoice.currency ?? 'ILS') !== (doc.currency ?? 'ILS') || doc.amount == null || invoice.amount == null
      || Math.abs(Number(doc.amount) - Number(invoice.amount)) > .01) return;
    doc.vat = invoice.vat;
    doc.vatTaxableBase = invoice.vatTaxableBase;
    doc.vatExemptAmount = invoice.vatExemptAmount;
    doc.amountBeforeVat = invoice.amountBeforeVat;
  }

  private documentVatPatch(doc: ExtractedDocument, overrides: ReviewOverrides, expense: Expense): Partial<ExtractedDocument> {
    const values = this.documentVatBreakdown(doc, overrides);
    const amount = Number(overrides.amount ?? doc.amount ?? expense.originalSum ?? expense.sum);
    return {
      ...(doc.documentKind === DocumentKind.UNIDENTIFIED && {
        ...(overrides.supplier !== undefined && {supplier:overrides.supplier}),
        ...(overrides.supplierId !== undefined && {supplierId:overrides.supplierId}),
        ...(overrides.invoiceNumber !== undefined && {invoiceNumber:overrides.invoiceNumber}),
      }),
      amount: String(amount),
      currency: overrides.currency ?? doc.currency,
      ...(overrides.date !== undefined ? { date: overrides.date } : {}),
      ilsAmount: expense.originalCurrency ? String(expense.sum) : null,
      fxRateToIls: expense.originalCurrency && expense.originalSum ? String(Number(expense.sum) / Number(expense.originalSum)) : null,
      vat: values.documentVatAmount == null ? null : String(values.documentVatAmount),
      vatTaxableBase: values.vatTaxableBase == null ? null : String(values.vatTaxableBase),
      vatExemptAmount: values.vatExemptAmount == null ? null : String(values.vatExemptAmount),
      amountBeforeVat: values.documentVatAmount == null ? doc.amountBeforeVat : (amount - values.documentVatAmount).toFixed(2),
    };
  }

  private documentVatBreakdown(doc: ExtractedDocument, overrides: ReviewOverrides): VatBreakdown {
    const read = (key: keyof VatBreakdown, stored: string | null | undefined): number | null => {
      const value = overrides[key] === undefined ? stored : overrides[key];
      if (value == null) return null;
      if (typeof value === 'boolean' || String(value).trim() === '' || !Number.isFinite(Number(value))) {
        throw new BadRequestException('סכומי פירוט המע״מ אינם תקינים');
      }
      return Number(value);
    };
    const result = {
      documentVatAmount: read('documentVatAmount', doc.vat),
      vatTaxableBase: read('vatTaxableBase', doc.vatTaxableBase),
      vatExemptAmount: read('vatExemptAmount', doc.vatExemptAmount),
    };
    validateVatBreakdown(Number(overrides.amount ?? doc.amount), result);
    return result;
  }

  private buildExpenseAmountFromDoc(doc: ExtractedDocument, overrides: ReviewOverrides = {}): {
    sum: number;
    originalCurrency: string | null;
    originalSum: number | null;
  } {
    if (doc.documentKind === DocumentKind.UNIDENTIFIED && doc.currency == null && doc.amount == null &&
        !/^[A-Z]{3}$/.test(overrides.currency ?? '')) {
      throw new BadRequestException('יש לבחור מטבע לפני האישור');
    }
    const candidate=overrides.amount ?? doc.amount;
    if(candidate==null||String(candidate).trim()===''||!Number.isFinite(Number(candidate)))throw new BadRequestException('יש להשלים סכום לפני האישור');
    const rawAmount = Number(candidate);
    const currency = this.normalizeReviewCurrency(overrides.currency ?? doc.currency ?? 'ILS');
    if (currency !== 'ILS') {
      return {
        // sum gets overwritten by the FX conversion inside addExpense,
        // but the create() helper still needs a numeric value so the
        // entity field has the right type during the intermediate step.
        sum: rawAmount,
        originalCurrency: currency,
        originalSum: rawAmount,
      };
    }
    return { sum: rawAmount, originalCurrency: null, originalSum: null };
  }

  /** Authoritative FX preview for pending-document edits. Approval performs
   *  its own conversion again through ExpensesService, so this value is for
   *  synchronized display/persistence and is never trusted as accounting input. */
  async quoteFxAmount(
    amountInput: number,
    currencyInput: string,
    dateInput: Date,
  ): Promise<{ amount: number; currency: string; ilsAmount: number | null; fxRateToIls: number | null }> {
    const amount = Number(amountInput);
    if (!Number.isFinite(amount)) throw new BadRequestException('Invalid expense amount');
    const currency = this.normalizeReviewCurrency(currencyInput);
    if (currency === 'ILS') {
      return { amount, currency, ilsAmount: null, fxRateToIls: null };
    }
    if (Number.isNaN(dateInput.getTime())) throw new BadRequestException('Invalid expense date');
    const rate = await this.fxRateService.getRate(dateInput, currency);
    if (rate == null) throw new BadRequestException(`Unsupported currency for FX conversion: ${currency}`);
    return {
      amount,
      currency,
      ilsAmount: Number((amount * rate).toFixed(2)),
      fxRateToIls: rate,
    };
  }

  private normalizeReviewCurrency(value: string | null | undefined): string {
    return (value ?? 'ILS').trim().toUpperCase() || 'ILS';
  }

  private dateToYmd(d: Date): string {
    const dt = d instanceof Date ? d : new Date(d);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }
}
