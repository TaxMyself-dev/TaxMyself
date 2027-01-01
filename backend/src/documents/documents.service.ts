import { confirmCurrency } from '../document-ai/confirm-currency';
import { orientedImage, renderForRetry } from '../document-ai/document-media';
import { DocumentDraft } from './document-draft.entity';
import { checkCompletion, guardSeries, lockedDraft, reserve, summary, usesAllocationDraft, work } from './allocation-draft';
import { savedEmailPipelineState } from '../email-intake/email-pipeline.policy';
import { onboardingDemoKey } from '../demo-data/onboarding/access';
import { webinarZipDownload } from '../demo-data/onboarding/webinar-zip';
import type { AuthenticatedRequest } from '../interfaces/authenticated-request.interface';
import { DocumentDraftsService } from './document-drafts.service';

import { DocumentEmailQueue } from './document-email-queue.service';
import { normalizeTransferDetails } from './transfer-details';
import { EmailIntakeStore, EmailWork } from '../email-intake/email-intake.store';
import { EmailRoutingService } from '../email-intake/email-routing.service';
import { emailRoutingNote, EmailRoutingDecision, resolveAiBusiness } from '../email-intake/email-routing.policy';
import { isDeepStrictEqual } from 'util';
import { DocumentAiStore } from '../document-ai/document-ai.store';
import { invalidResponseDiagnostic, reviewOf } from '../document-ai/invalid-response-diagnostic';
import { AnalysisInput, AnalysisInputError, AnalysisJob, AnalysisOutcome, AnalysisPurpose, AnalysisReceipt, analysisContext } from '../document-ai/document-ai.types';
import { CapacityProfile, capacityProfile } from '../document-ai/document-ai.capacity';
import { GMAIL_POLICY_VERSION } from './gmail-document-policy';
import { MatchingService } from '../reports/matching.service';
import { cashflowExcludedSql } from '../transactions/cashflow-exclusion';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';
import { createPdfTimings, measurePdfStage } from './pdf/pdf-diagnostics';
import { forwardRef, Inject, Injectable, HttpException, HttpStatus, Logger, NotFoundException, BadRequestException, ConflictException, ForbiddenException, Optional } from '@nestjs/common';
import { ProtectedPdfService } from '../protected-pdf/protected-pdf.service';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository, In, Not, IsNull } from 'typeorm';
import { checkAllocationNumbers, checkAllocationInput, checkPendingInvoice } from '../shaam/utils/approval-preflight';
import { SettingDocuments } from './settingDocuments.entity';
import { Documents } from './documents.entity';
import { DocLines } from './doc-lines.entity';
import { JournalEntry } from 'src/bookkeeping/jouranl-entry.entity';
import { JournalLine } from 'src/bookkeeping/jouranl-line.entity';
import { BookingAccount } from 'src/bookkeeping/account.entity'
import { ArchiveDocumentClassification, DocumentType, DocumentStatusType, DocumentKind, JournalReferenceType, PaymentMethodType, VatOptions, Currency, UnitOfMeasure, CardCompany, CreditTransactionType, BusinessType, isExemptBusinessType, ExpenseApprovalStatus, RecordSource, ArchiveItemStatus } from 'src/enum';
import { Business } from 'src/business/business.entity';
import { SharedService } from 'src/shared/shared.service';
import { FxRateService } from 'src/shared/fx-rate.service';
import { BookkeepingService } from 'src/bookkeeping/bookkeeping.service';
import { DocPayments } from './doc-payments.entity';
import { DataSource } from 'typeorm';
import * as admin from 'firebase-admin';
import { createHash, randomUUID } from 'crypto';
import { ImportedDocument } from 'src/document-import/entities/imported-document.entity';
import { DocumentImportSource } from 'src/document-import/enums/document-import.enums';
import * as path from 'path';
import { CreateDocDto } from './dtos/create-doc.dto';
import { BusinessService } from 'src/business/business.service';
import { MailService } from 'src/mail/mail.service';
import { User } from 'src/users/user.entity';
import { ExtractedDocument, ExtractedDocStatus, ExtractedDocumentType } from './extracted-document.entity';
import { SlimTransaction } from '../transactions/slim-transaction.entity';
import { DocumentProcessorService, CatalogEntry } from './document-processor.service';
import { deriveDocumentKind, getReviewExtractionStatus } from './document-kind.util';
import { isNoInvoiceOutcome } from './document-outcome.util';
import { GoogleDriveService } from '../google-drive/google-drive.service';
import { Supplier } from '../expenses/suppliers.entity';
import { Expense } from '../expenses/expenses.entity';
import { CatalogService } from 'src/bookkeeping/catalog.service';
import { CatalogContextService } from 'src/bookkeeping/catalog-context.service';
import { UsersService } from '../users/users.service';
import { DocumentPdfRenderer } from './pdf/document-pdf-renderer.service';
import { FillFasterSigner } from './pdf/fillfaster-signer.service';
import { DocumentPdfModel } from './pdf/document-pdf.template';
import { ImageStorageService } from '../identity-images/image-storage.service';
import { ShaamInvoiceAllocationAttempt } from '../shaam/entities/shaam-invoice-allocation-attempt.entity';
import { ShaamInvoiceAllocationAttemptState } from '../shaam/entities/shaam.enums';
// Business is already imported above as part of Bookkeeping/Issued-Documents logic.

/**
 * Build journal lines for a single-entry (חד-צידית) income document.
 * Returns null when the docType does not produce a journal entry.
 *
 * Exported so unit tests can exercise the routing logic in isolation,
 * without standing up the full DocumentsService provider tree.
 *
 * For CREDIT_INVOICE, pass parentDocType so the counter account correctly
 * reverses the original entry: TAX_INVOICE_RECEIPT used 1100 (bank),
 * TAX_INVOICE used 1200 (A/R). Without parentDocType the credit defaults
 * to 1200.
 */
export function buildDocumentJournalLines(params: {
  docType: DocumentType;
  parentDocType?: DocumentType | null;
  net: number;
  vat: number;
  full: number;
  isLicensed: boolean;
}): { journalLines: any[]; counterAccountCode: string | null } | null {
  const { docType, parentDocType, net, vat, full, isLicensed } = params;
  const isReceipt    = docType === DocumentType.RECEIPT;
  const isCreditNote = docType === DocumentType.CREDIT_INVOICE;

  if (isReceipt && isLicensed) {
    // Licensed RECEIPT: bank receives payment (1100), clears A/R opened by TAX_INVOICE (1200).
    return {
      counterAccountCode: null,
      journalLines: [
        { accountCode: '1100', debit: full,  amountBeforeVat: 0, vatAmount: 0, isEquipment: false, taxPercent: 0, vatPercent: 0, amountForTax: 0, subCategoryName: null },
        { accountCode: '1200', credit: full, amountBeforeVat: 0, vatAmount: 0, isEquipment: false, taxPercent: 0, vatPercent: 0, amountForTax: 0, subCategoryName: null },
      ],
    };
  }

  if (isReceipt) {
    // Exempt RECEIPT: cash-basis income — bank receives payment, income recognized.
    return {
      counterAccountCode: '1100',
      journalLines: [
        { accountCode: '1100', debit: net,  amountBeforeVat: 0, vatAmount: 0, isEquipment: false, taxPercent: 0, vatPercent: 0, amountForTax: 0, subCategoryName: null },
        { accountCode: '40000', credit: net, amountBeforeVat: net, vatAmount: 0, isEquipment: false, taxPercent: 100, vatPercent: 0, amountForTax: net, subCategoryName: null },
      ],
    };
  }

  if (isCreditNote) {
    // Use the PARENT document's type to pick the right counter account.
    // TAX_INVOICE_RECEIPT debited 1100 (bank) → credit 1100 to reverse.
    // TAX_INVOICE debited 1200 (A/R) → credit 1200 to reverse.
    const counterCode = parentDocType === DocumentType.TAX_INVOICE_RECEIPT ? '1100' : '1200';
    return {
      counterAccountCode: counterCode,
      journalLines: [
        { accountCode: counterCode, credit: full, amountBeforeVat: 0, vatAmount: 0, isEquipment: false, taxPercent: 0, vatPercent: 0, amountForTax: 0, subCategoryName: null },
        { accountCode: '40000',     debit: net,  amountBeforeVat: net, vatAmount: 0,   isEquipment: false, taxPercent: 100, vatPercent: 100, amountForTax: net, subCategoryName: null },
        ...(vat > 0 ? [{ accountCode: '2400', debit: vat, amountBeforeVat: 0, vatAmount: vat, isEquipment: false, taxPercent: 0, vatPercent: 100, amountForTax: 0, subCategoryName: null }] : []),
      ],
    };
  }

  if (docType === DocumentType.TAX_INVOICE || docType === DocumentType.TAX_INVOICE_RECEIPT) {
    // TAX_INVOICE_RECEIPT → payment immediate: debit bank (1100)
    // TAX_INVOICE         → payment deferred:  debit A/R (1200)
    const counterCode = docType === DocumentType.TAX_INVOICE_RECEIPT ? '1100' : '1200';
    return {
      counterAccountCode: counterCode,
      journalLines: [
        { accountCode: counterCode, debit: full, amountBeforeVat: 0, vatAmount: 0, isEquipment: false, taxPercent: 0, vatPercent: 0, amountForTax: 0, subCategoryName: null },
        { accountCode: '40000',     credit: net, amountBeforeVat: net, vatAmount: 0,   isEquipment: false, taxPercent: 100, vatPercent: 100, amountForTax: net, subCategoryName: null },
        ...(vat > 0 ? [{ accountCode: '2400', credit: vat, amountBeforeVat: 0, vatAmount: vat, isEquipment: false, taxPercent: 0, vatPercent: 100, amountForTax: 0, subCategoryName: null }] : []),
      ],
    };
  }

  return null;
}

/**
 * Standard starting document number per docType for a business's first
 * document of that type. Shared by ensureDocumentSettingsExist() and any
 * other caller that needs a business's default numbering series (e.g.
 * billing-system receipts) — never hardcode a separate starting number
 * elsewhere.
 *
 * This is the source of truth — kept in sync with the frontend's
 * DocTypeDefaultStart (frontend/src/app/pages/doc-create/doc-cerate.enum.ts),
 * which mirrors these same values for the "first document of this type"
 * setup dialog. If you change one, change the other.
 */
export const DEFAULT_INITIAL_DOC_INDEX: Record<DocumentType, number> = {
  [DocumentType.RECEIPT]: 10000,
  [DocumentType.TAX_INVOICE]: 20000,
  [DocumentType.TAX_INVOICE_RECEIPT]: 30000,
  [DocumentType.TRANSACTION_INVOICE]: 40000,
  [DocumentType.CREDIT_INVOICE]: 50000,
  [DocumentType.PRICE_QUOTE]: 60000,
  [DocumentType.WORK_ORDER]: 70000,
  [DocumentType.GENERAL]: 1000000,
  [DocumentType.JOURNAL_ENTRY]: 10000000,
};

const configurableNumberTypes = (Object.keys(DEFAULT_INITIAL_DOC_INDEX) as DocumentType[])
  .filter(type => type !== DocumentType.GENERAL && type !== DocumentType.JOURNAL_ENTRY);

const exemptNumberTypes = [
  DocumentType.RECEIPT, DocumentType.TRANSACTION_INVOICE, DocumentType.PRICE_QUOTE, DocumentType.WORK_ORDER,
];

export interface InboxProcessingResult {
  processed: number;
  queued?: number;
  failed: number;
  skipped: number;
  duplicates: number;
  restored: number;
  total: number;
  inboxFolderId: string;
  processedFolderId: string;
  alreadyProcessing: boolean;
}

@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);
  private readonly maxConcurrentInboxOcr = 3;
  private activeInboxOcr = 0;
  private readonly inboxOcrWaiters: Array<() => void> = [];

  sessionID: string;

  constructor(
    private readonly sharedService: SharedService,
    private readonly businessService: BusinessService,
    private readonly bookkeepingService: BookkeepingService,
    private readonly mailService: MailService,
    @InjectRepository(SettingDocuments)
    private settingDocuments: Repository<SettingDocuments>,
    @InjectRepository(Documents)
    private documentsRepo: Repository<Documents>,
    @InjectRepository(DocLines)
    private docLinesRepo: Repository<DocLines>,
    @InjectRepository(DocPayments)
    private docPaymentsRepo: Repository<DocPayments>,
    @InjectRepository(JournalEntry)
    private journalEntryRepo: Repository<JournalEntry>,
    @InjectRepository(JournalLine)
    private journalLineRepo: Repository<JournalLine>,
    @InjectRepository(BookingAccount)
    private defaultBookingAccountRepo: Repository<BookingAccount>,
    @InjectRepository(Business)
    private businessRepo: Repository<Business>,
    @InjectRepository(User)
    private userRepo: Repository<User>,
    @InjectRepository(ExtractedDocument)
    private extractedDocRepo: Repository<ExtractedDocument>,
    @InjectRepository(Supplier)
    private supplierRepo: Repository<Supplier>,
    @InjectRepository(SlimTransaction)
    private slimTransactionRepo: Repository<SlimTransaction>,
    @InjectRepository(Expense)
    private expenseRepo: Repository<Expense>,
    @InjectRepository(ImportedDocument)
    private importedDocumentRepo: Repository<ImportedDocument>,
    @InjectRepository(ShaamInvoiceAllocationAttempt)
    private shaamAllocationAttemptRepo: Repository<ShaamInvoiceAllocationAttempt>,
    private readonly catalogService: CatalogService,
    private readonly catalogContextService: CatalogContextService,
    private readonly documentProcessor: DocumentProcessorService,
    private readonly googleDriveService: GoogleDriveService,
    @Inject(forwardRef(() => UsersService))
    private readonly usersService: UsersService,
    private readonly fxRateService: FxRateService,
    private dataSource: DataSource,
    private readonly documentPdfRenderer: DocumentPdfRenderer,
    private readonly fillFasterSigner: FillFasterSigner,
    private readonly imageStorage: ImageStorageService,
    @Optional() private readonly protectedPdf?: ProtectedPdfService,
    @Optional() private readonly emailStore?: EmailIntakeStore,
    @Optional() private readonly analysisQueue?: DocumentAiStore,
    @Optional() private readonly queuedMatching?: MatchingService,
    @Optional() private readonly emailRouting?: EmailRoutingService,
    @Optional() private readonly drafts?: DocumentDraftsService,

    @Optional() private readonly documentEmailQueue?: DocumentEmailQueue,
  ) { }

  isIncrement: boolean = false;
  isGeneralIncrement: boolean = false;


  private readonly pendingPdfPreloads = new Map<string, Promise<void>>();

  async preloadPdf(issuerBusinessNumber: string, firebaseId: string): Promise<void> {
    // Re-authorize on every request before touching cached private assets.
    const business = await this.businessService.getBusinessByNumber(issuerBusinessNumber, firebaseId);
    if (!business) throw new HttpException('Business not found or not owned by user', HttpStatus.FORBIDDEN);
    const key = `${firebaseId}:${issuerBusinessNumber}:${business.logoPath || ""}`;
    const pending = this.pendingPdfPreloads.get(key);
    if (pending) return pending;
    const work = (async () => {
      await Promise.allSettled([this.documentPdfRenderer.warmup(),
        business.logoPath ? this.imageStorage.download(business.logoPath, 'pdf') : Promise.resolve()]);
    })();
    if (this.pendingPdfPreloads.size < 128) this.pendingPdfPreloads.set(key, work);
    try { await work; } finally { if (this.pendingPdfPreloads.get(key) === work) this.pendingPdfPreloads.delete(key); }
  }

  async getDocuments(
    issuerBusinessNumber: string,
    firebaseId: string,
    startDate?: string,
    endDate?: string,
    docType?: DocumentType
  ): Promise<Documents[]> {

    // Ownership check: issuerBusinessNumber must belong to the caller, not
    // just be a string they happen to know/guess.
    const business = await this.businessService.getBusinessByNumber(issuerBusinessNumber, firebaseId);
    if (!business) {
      throw new HttpException('Business not found or not owned by user', HttpStatus.FORBIDDEN);
    }

    // -------------------------------
    // 1) Convert dates safely
    // -------------------------------
    let startDateSql: Date | null = null;
    let endDateSql: Date | null = null;

    if (startDate && typeof startDate === 'string') {
      try {
        startDateSql = this.sharedService.convertStringToDateObject(startDate);
      } catch {
        console.warn("Invalid startDate format:", startDate);
      }
    }

    if (endDate && typeof endDate === 'string') {
      try {
        endDateSql = this.sharedService.convertStringToDateObject(endDate);
      } catch {
        console.warn("Invalid endDate format:", endDate);
      }
    }

    // -------------------------------
    // 2) Base Query
    // -------------------------------
    const query = this.documentsRepo
      .createQueryBuilder('doc')
      .where('doc.issuerBusinessNumber = :issuerBusinessNumber', { issuerBusinessNumber })
      .andWhere('doc.docStatus != :draftStatus', {
        draftStatus: DocumentStatusType.DRAFT,
      });

    // docType filter
    if (docType) {
      query.andWhere('doc.docType = :docType', { docType });
    }

    // -------------------------------
    // 3) Date logic
    // -------------------------------
    const hasDateFilter = !!startDateSql || !!endDateSql;
    const hasDocTypeFilter = !!docType;

    // Case 1: User provided real date filters
    if (startDateSql && endDateSql) {
      query.andWhere('doc.docDate BETWEEN :start AND :end', {
        start: startDateSql,
        end: endDateSql,
      });
    }
    else if (startDateSql) {
      query.andWhere('doc.docDate >= :start', { start: startDateSql });
    }
    else if (endDateSql) {
      query.andWhere('doc.docDate <= :end', { end: endDateSql });
    }
    else {
      // Case 2: NO DATES PROVIDED
      if (!hasDocTypeFilter) {
        // --------- ⭐ RETURN ALL DOCS ⭐ ---------
        // Do NOT add any date filter
      } else {
        // Case 3: No dates but YES docType → default range
        const now = new Date();
        const startOfYear = new Date(now.getFullYear(), 0, 1);

        query.andWhere('doc.docDate BETWEEN :start AND :end', {
          start: startOfYear,
          end: now,
        });
      }
    }

    // -------------------------------
    // 4) Execute
    // -------------------------------
    const docs = await query
      .orderBy('doc.docDate', 'DESC')
      .addOrderBy('doc.id', 'DESC')
      .getMany();

    return docs;
  }

  async getDocLinesByDocNumber(
    issuerBusinessNumber: string,
    docNumber: string,
  ): Promise<DocLines[]> {
    if (!issuerBusinessNumber || !issuerBusinessNumber.trim()) {
      throw new BadRequestException('issuerBusinessNumber is required');
    }
    if (!docNumber || !docNumber.trim()) {
      throw new BadRequestException('docNumber is required');
    }

    const doc = await this.documentsRepo.findOne({
      where: { issuerBusinessNumber, docNumber },
      select: ['generalDocIndex'],
    });

    if (!doc?.generalDocIndex) {
      throw new NotFoundException('Document not found for given issuer and docNumber');
    }

    return this.docLinesRepo.find({
      where: {
        issuerBusinessNumber,
        generalDocIndex: doc.generalDocIndex,
      },
      order: { lineNumber: 'ASC' },
    });
  }

  async getDocDetails(firebaseId: string, issuerBusinessNumber: string, docNumber: string, docType: DocumentType) {
    if (!firebaseId || !issuerBusinessNumber?.trim() || !docNumber?.trim() || !Object.values(DocumentType).includes(docType)) {
      throw new BadRequestException('issuerBusinessNumber, docNumber and a valid docType are required');
    }
    const business = await this.businessService.getBusinessByNumber(issuerBusinessNumber, firebaseId);
    if (!business) {
      throw new HttpException('Business not found or not owned by user', HttpStatus.FORBIDDEN);
    }
    const docData = await this.documentsRepo.findOne({ where: { issuerBusinessNumber, docNumber, docType } });
    if (!docData?.generalDocIndex || docData.docStatus === DocumentStatusType.DRAFT) {
      throw new NotFoundException('Issued document not found');
    }
    const where = { issuerBusinessNumber, generalDocIndex: docData.generalDocIndex };
    const [linesData, paymentData] = await Promise.all([
      this.docLinesRepo.find({ where: { ...where, docType }, order: { lineNumber: 'ASC' } }),
      this.docPaymentsRepo.find({ where, order: { paymentLineNumber: 'ASC' } }),
    ]);
    return { docData, linesData, paymentData };
  }

  /**
   * A receipt or tax-invoice-receipt issued for a transaction invoice closes
   * that parent only when the child is actually finalized. Callers pass their
   * transaction-scoped repository so the child and parent lifecycle changes
   * commit or roll back together.
   */
  private async closeLinkedTransactionInvoiceParent(
    doc: Pick<Documents, 'issuerBusinessNumber' | 'docType' | 'parentDocType' | 'parentDocNumber'>,
    documentsRepo: Repository<Documents>,
  ): Promise<void> {
    const closesTransactionInvoice =
      doc.parentDocType === DocumentType.TRANSACTION_INVOICE
      && Boolean(doc.parentDocNumber)
      && [DocumentType.RECEIPT, DocumentType.TAX_INVOICE_RECEIPT].includes(doc.docType);

    if (!closesTransactionInvoice) return;

    await documentsRepo.update(
      {
        issuerBusinessNumber: doc.issuerBusinessNumber,
        docType: DocumentType.TRANSACTION_INVOICE,
        docNumber: doc.parentDocNumber,
        docStatus: DocumentStatusType.OPEN,
      },
      { docStatus: DocumentStatusType.CLOSE },
    );
  }


  async getSettingDocByType(userId: string, docType: DocumentType) {

    try {
      const docDetails = await this.settingDocuments.findOne({ where: { userId, docType } });
      if (!docDetails) {
        throw new NotFoundException("not found userId or documentType")
      }
      return docDetails;
    }
    catch (error) {
      throw error;
    }
  }

  /**
   * Upload a PDF buffer to Firebase Storage
   * @returns fullPath in Firebase Storage
   */
  private async uploadToFirebase(
    pdfBuffer: Buffer,
    issuerBusinessNumber: string,
    generalDocIndex: string,
    docType: string,
    fileName: string,
    fileType: 'original' | 'copy',
    customerFirebaseId?: string | null
  ): Promise<string> {

    try {
      const bucket = admin.storage().bucket(process.env.FIREBASE_STORAGE_BUCKET);
      const uniqueId = randomUUID();
      // Billing receipts pass customerFirebaseId so Firebase folders group by
      // the paying user, even though the document is issued under the company.
      const filePath = customerFirebaseId
        ? `systemDocs/${issuerBusinessNumber}/${customerFirebaseId}/${docType}/${fileType}/${uniqueId}/${fileName}.pdf`
        : `systemDocs/${issuerBusinessNumber}/${docType}/${fileType}/${uniqueId}/${fileName}.pdf`;
      const file = bucket.file(filePath);
      await file.save(pdfBuffer, {
        metadata: {
          contentType: 'application/pdf',
        },
      });

      return filePath; // Return the fullPath
    } catch (error) {
      console.log('Error uploading to Firebase:', error);
      throw new HttpException(
        {
          message: 'Failed to upload PDF to Firebase',
          error: error.message || error.toString(),
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Delete a file from Firebase Storage (best-effort, no throw)
   */
  private async deleteFromFirebase(fullPath: string): Promise<void> {
    try {
      const bucket = admin.storage().bucket(process.env.FIREBASE_STORAGE_BUCKET);
      await bucket.file(fullPath).delete();
      console.log(`Deleted Firebase file: ${fullPath}`);
    } catch (error) {
      console.error(`Failed to delete Firebase file: ${fullPath}`, error);
    }
  }

  /**
   * Download a file from Firebase Storage
   */
  private async downloadFromFirebase(filePath: string): Promise<Buffer> {
    try {
      const bucket = admin.storage().bucket(process.env.FIREBASE_STORAGE_BUCKET);
      const file = bucket.file(filePath);
      const [buffer] = await file.download();
      return buffer;
    } catch (error) {
      console.error(`Failed to download Firebase file: ${filePath}`, error);
      throw new HttpException(
        `Failed to download file from Firebase: ${error.message}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  async rollbackDocumentAndIndexes(
    issuerBusinessNumber: string,
    generalDocIndex: string,
  ): Promise<{ rolledBack: boolean }> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const documentsRepo = queryRunner.manager.getRepository(Documents);
      const docLinesRepo = queryRunner.manager.getRepository(DocLines);
      const docPaymentsRepo = queryRunner.manager.getRepository(DocPayments);
      const settingsRepo = queryRunner.manager.getRepository(SettingDocuments);

      const doc = await documentsRepo.findOne({ where: { issuerBusinessNumber, generalDocIndex } });
      if (!doc) {
        throw new NotFoundException('Document not found to rollback');
      }

      const docType = doc.docType;

      // Delete Firebase files if they exist (best-effort)
      if (doc.file) {
        await this.deleteFromFirebase(doc.file);
      }
      if (doc.copyFile) {
        await this.deleteFromFirebase(doc.copyFile);
      }

      await docPaymentsRepo.delete({ issuerBusinessNumber, generalDocIndex });
      await docLinesRepo.delete({ issuerBusinessNumber, generalDocIndex });
      await documentsRepo.delete({ issuerBusinessNumber, generalDocIndex });

      const generalSetting = await settingsRepo.findOne({ where: { issuerBusinessNumber, docType: DocumentType.GENERAL } });
      if (generalSetting && generalSetting.currentIndex > generalSetting.initialIndex) {
        generalSetting.currentIndex -= 1;
        await settingsRepo.save(generalSetting);
      }

      const typeSetting = await settingsRepo.findOne({ where: { issuerBusinessNumber, docType } });
      if (typeSetting && typeSetting.currentIndex > typeSetting.initialIndex) {
        typeSetting.currentIndex -= 1;
        if (typeSetting.currentIndex === typeSetting.initialIndex) {
          await settingsRepo.delete({ issuerBusinessNumber, docType });
        } else {
          await settingsRepo.save(typeSetting);
        }
      }

      await queryRunner.commitTransaction();
      return { rolledBack: true };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  async getCurrentIndexes(
    userId: string,
    docType: DocumentType,
    issuerBusinessNumber: string,
    includeInitialEditability = false,
  ): Promise<{ docIndex: number; generalIndex: number; isInitial: boolean; canEditInitialIndex?: boolean }> {
    if (docType !== DocumentType.GENERAL) {
      if (!issuerBusinessNumber || !issuerBusinessNumber.trim()) {
        throw new BadRequestException('issuerBusinessNumber is required');
      }
    }
    const [docSetting, generalSetting] = await Promise.all([
      this.settingDocuments.findOne({ where: { userId, issuerBusinessNumber, docType } }),
      this.settingDocuments.findOne({ where: { userId, issuerBusinessNumber, docType: DocumentType.GENERAL } }),
    ]);

    const docIndex = docSetting?.currentIndex ?? 0;                // 0 means uninitialized
    const generalIndex = generalSetting?.currentIndex ?? 1000001;  // 1000001 means is the first doc
    const isInitial = !docSetting || docIndex === 0 || docIndex == null;

    if (!includeInitialEditability || !configurableNumberTypes.includes(docType)) {
      return { docIndex, generalIndex, isInitial };
    }
    const business = await this.businessService.getBusinessByNumber(issuerBusinessNumber, userId);
    const canEditInitialIndex = !!business &&
      (!isExemptBusinessType(business.businessType) || exemptNumberTypes.includes(docType)) &&
      await this.canSetInitialNumber(issuerBusinessNumber, docType, docSetting, this.documentsRepo);
    return { docIndex, generalIndex, isInitial, canEditInitialIndex };
  }



  private async requireNumberingBusiness(userId: string, value?: string) {
    if (typeof value !== 'string' || !value.trim() || value.length > 32) {
      throw new BadRequestException('issuerBusinessNumber is required');
    }
    const businessNumber = value.trim();
    const business = await this.businessService.getBusinessByNumber(businessNumber, userId);
    if (!business) {
      throw new ForbiddenException('Business not owned by caller');
    }
    return {
      issuerBusinessNumber: businessNumber,
      types: isExemptBusinessType(business.businessType) ? exemptNumberTypes : configurableNumberTypes,
    };
  }

  private async canSetInitialNumber(
    issuerBusinessNumber: string, docType: DocumentType, setting: SettingDocuments | undefined | null,
    documents: Repository<Documents>,
  ): Promise<boolean> {
    return (!setting || setting.currentIndex === setting.initialIndex) &&
      !await documents.exist({
        where: { issuerBusinessNumber, docType, docStatus: Not(DocumentStatusType.DRAFT) },
      });
  }

  async getInitialNumberSettings(userId: string, businessNumber: string) {
    const { issuerBusinessNumber, types } = await this.requireNumberingBusiness(userId, businessNumber);
    const settings = await this.settingDocuments.find({
      where: { userId, issuerBusinessNumber, docType: In(types) },
    });
    return Promise.all(types.map(async docType => {
      const setting = settings.find(row => row.docType === docType);
      const editable = await this.canSetInitialNumber(issuerBusinessNumber, docType, setting, this.documentsRepo);
      return {
        docType, editable,
        initialIndex: setting?.initialIndex ?? (editable ? DEFAULT_INITIAL_DOC_INDEX[docType] : null),
      };
    }));
  }

  async saveInitialNumbers(userId: string, businessNumber: string | undefined, changes: unknown) {
    const { issuerBusinessNumber, types } = await this.requireNumberingBusiness(userId, businessNumber);
    if (!Array.isArray(changes) || changes.length === 0 || changes.length > types.length) {
      throw new BadRequestException('Invalid document numbering changes');
    }
    const requested = new Map<DocumentType, number>();
    for (const change of changes) {
      const docType: DocumentType = change?.docType;
      const initialIndex: number = change?.initialIndex;
      if (!types.includes(docType) || requested.has(docType) ||
          !Number.isInteger(initialIndex) || initialIndex < 1 || initialIndex > 2_147_483_646) {
        throw new BadRequestException('Invalid document type or initial number');
      }
      requested.set(docType, initialIndex);
    }
    await this.dataSource.transaction(async manager => {
      const counters = manager.getRepository(SettingDocuments);
      const documents = manager.getRepository(Documents);
      // Match issuance's lock order and use a stable type order for concurrent edits.
      await counters.findOne({
        where: { userId, issuerBusinessNumber, docType: DocumentType.GENERAL },
        lock: { mode: 'pessimistic_write' },
      });
      const pending: SettingDocuments[] = [];
      for (const docType of types.filter(type => requested.has(type)).sort()) {
        const where = { userId, issuerBusinessNumber, docType };
        const setting = await counters.findOne({ where, lock: { mode: 'pessimistic_write' } });
        await guardSeries(manager, userId, issuerBusinessNumber, docType);
        if (!await this.canSetInitialNumber(issuerBusinessNumber, docType, setting, documents)) {
          throw new ConflictException('Initial document number is no longer editable');
        }
        const initialIndex = requested.get(docType)!;
        pending.push(Object.assign(setting ?? counters.create(where), { initialIndex, currentIndex: initialIndex }));
      }
      await counters.save(pending);
    });
    return Array.from(requested, ([docType, initialIndex]) => ({ docType, initialIndex, editable: true }));
  }

  async setInitialDocDetails(userId: string, docType: DocumentType, initialIndex: number, issuerBusinessNumber: string) {

    try {
      if (docType !== DocumentType.GENERAL) {
        if (!issuerBusinessNumber || !issuerBusinessNumber.trim()) {
          throw new BadRequestException('issuerBusinessNumber is required');
        }
      }
      await this.settingGeneralIndex(userId, issuerBusinessNumber);
      let docDetails = await this.settingDocuments.findOne({ where: { userId, issuerBusinessNumber, docType } });
      if (!docDetails) {
        docDetails = await this.settingDocuments.save({ userId, issuerBusinessNumber, docType, initialIndex, currentIndex: initialIndex });
        if (!docDetails) {
          throw new HttpException('Error in save', HttpStatus.INTERNAL_SERVER_ERROR);
        }
      }
      return docDetails;
    }
    catch (error) {
      throw error;
    }
  }

  async settingGeneralIndex(userId: string, issuerBusinessNumber: string) {
    let generalIndex: any;
    generalIndex = await this.settingDocuments.findOne({ where: { userId, issuerBusinessNumber, docType: DocumentType.GENERAL } });
    if (!generalIndex) {
      generalIndex = await this.settingDocuments.insert({ userId, issuerBusinessNumber, docType: DocumentType.GENERAL, initialIndex: 1000000, currentIndex: 1000000 });
      if (!generalIndex) {
        throw new HttpException('Error in add general serial number', HttpStatus.INTERNAL_SERVER_ERROR);
      }
    }
  }


  async incrementGeneralIndex(userId: string, issuerBusinessNumber: string, manager?: EntityManager): Promise<SettingDocuments> {
    try {
      const repo = manager
        ? manager.getRepository(SettingDocuments)
        : this.settingDocuments;

      // Lock the counter row so two concurrent transactions can't read the
      // same currentIndex. Only valid inside a transaction (manager present).
      let generalIndex = await repo.findOne({
        where: { userId, issuerBusinessNumber, docType: DocumentType.GENERAL },
        lock: manager ? { mode: 'pessimistic_write' } : undefined,
      });

      if (!generalIndex) {
        // First-time setup: initialize with default starting value.
        // A concurrent transaction may be creating the same row right now —
        // the unique constraint on (userId, issuerBusinessNumber, docType)
        // turns that race into a duplicate-key error we can recover from.
        try {
          generalIndex = await repo.save(
            repo.create({
              userId,
              issuerBusinessNumber,
              docType: DocumentType.GENERAL,
              initialIndex: 1000001,
              currentIndex: 1000002,
            }),
          );
          this.isGeneralIncrement = true;
          return generalIndex;
        } catch (err) {
          if (!this.isDuplicateKeyError(err)) throw err;
          // Lost the race — re-select with the lock so we wait for the
          // winner's transaction to commit, then increment its real value.
          generalIndex = await repo.findOneOrFail({
            where: { userId, issuerBusinessNumber, docType: DocumentType.GENERAL },
            lock: manager ? { mode: 'pessimistic_write' } : undefined,
          });
        }
      }

      generalIndex.currentIndex += 1;
      const updated = await repo.save(generalIndex);
      this.isGeneralIncrement = true;

      return updated;
    } catch (error) {
      throw error;
    }
  }

  /** MySQL duplicate-key error, from either the driver or TypeORM's wrapper. */
  private isDuplicateKeyError(err: any): boolean {
    return err?.code === 'ER_DUP_ENTRY' || err?.driverError?.code === 'ER_DUP_ENTRY';
  }

  private allocationNumberForDisplay(value: unknown): string | null {
    const normalized = String(value ?? '').trim();
    return normalized ? normalized.slice(-9) : null;
  }

  private async preparePdfModel(data: any, preview: boolean, isCopy: boolean): Promise<DocumentPdfModel> {
    const doc = data.docData;
    const names: Partial<Record<DocumentType, string>> = {
      [DocumentType.RECEIPT]: 'קבלה', [DocumentType.TAX_INVOICE]: 'חשבונית מס',
      [DocumentType.TAX_INVOICE_RECEIPT]: 'חשבונית מס קבלה', [DocumentType.TRANSACTION_INVOICE]: 'חשבון עסקה',
      [DocumentType.CREDIT_INVOICE]: 'חשבונית זיכוי', [DocumentType.PRICE_QUOTE]: 'הצעת מחיר', [DocumentType.WORK_ORDER]: 'הזמנת עבודה',
    };
    if (!names[doc.docType]) throw new BadRequestException('Unsupported document type for local PDF');
    // Resolve current branding at PDF generation, including pending-allocation
    // documents. Already-issued PDFs are served from their existing stored files.
    // System billing receipts explicitly provide their company identity instead.
    const business = doc.issuerIdentitySource === 'system' ? null
      : await measurePdfStage('BUSINESS_LOOKUP', () => this.businessService.getBusinessByNumber(doc.issuerBusinessNumber));
    const identity = business ? {
      issuerName: business.businessName,
      issuerAddress: business.businessAddress,
      issuerPhone: business.businessPhone,
      issuerEmail: business.businessEmail,
      logoPath: business.logoPath,
    } : { ...doc, logoPath: null };
    let logoDataUri: string;
    if (identity.logoPath) {
      const logo = await measurePdfStage('LOGO_DOWNLOAD', () => this.imageStorage.download(identity.logoPath, 'pdf'));
      logoDataUri = `data:${logo.contentType};base64,${logo.buffer.toString('base64')}`;
    }
    const lines = data.linesData ?? [];
    // `doc.sumWithoutVat` comes from different sources: fresh requests carry
    // the pre-discount untaxed amount, while persisted-document reconstruction
    // carries the after-discount amount. Derive the PDF split from line facts so
    // both paths label taxable and untaxed totals consistently.
    const sumWithoutVatAfterDiscount = lines
      .filter((line: any) => String(line.vatOpts).toUpperCase() === 'WITHOUT'
        || Number(line.vatOpts) === VatOptions.WITHOUT)
      .reduce((sum: number, line: any) => {
        const unitPrice = Number(line.sumBefVatPerUnit || line.sum || 0);
        const quantity = Number(line.unitQuantity || 1);
        const discount = Number(line.disBefVatPerLine ?? line.discount ?? 0);
        return sum + Number(line.sumAftDisBefVatPerLine
          ?? (unitPrice * quantity - discount));
      }, 0);
    const pdfDoc = lines.length > 0
      ? { ...doc, sumWithoutVat: sumWithoutVatAfterDiscount }
      : doc;
    const summary = await this.transformSumsToSumTable(pdfDoc, doc.issuerBusinessNumber);
    // Credit invoices used the separate legacy VAT fields rather than VAT rows
    // in sumTable. Preserve those displayed values in the local summary too.
    if (doc.docType === DocumentType.CREDIT_INVOICE && !isExemptBusinessType(doc.businessType)) {
      const creditVatRows = [
        { 'תיאור': 'סה״כ חייב במע״מ:', 'סכום': `₪${this.formatNumberWithCommas(Number(pdfDoc.sumAftDisBefVAT || 0) - Number(pdfDoc.sumWithoutVat || 0))}` },
        { 'תיאור': 'מע״מ:', 'סכום': `₪${this.formatNumberWithCommas(Number(doc.vatSum || 0))}` },
      ];
      if (Number(pdfDoc.sumWithoutVat || 0) > 0) {
        creditVatRows.push({
          'תיאור': 'סה״כ ללא מע״מ:',
          'סכום': `₪${this.formatNumberWithCommas(Number(pdfDoc.sumWithoutVat))}`,
        });
      }
      summary.splice(Math.max(0, summary.length - 1), 0, ...creditVatRows);
    }
    const allocationNumber = this.allocationNumberForDisplay(doc.allocationNum);
    const model: DocumentPdfModel = {
      title: `${names[doc.docType]} מספר ${doc.docNumber}`,
      issuerName: identity.issuerName ? `שם העסק: ${identity.issuerName}` : null,
      issuerDetails: [
        doc.issuerBusinessNumber ? `מ.ע. / ח.פ.: ${doc.issuerBusinessNumber}` : null,
        identity.issuerPhone ? `טלפון: ${identity.issuerPhone}` : null,
        identity.issuerEmail ? `כתובת אימייל: ${identity.issuerEmail}` : null,
        identity.issuerAddress ? `כתובת: ${identity.issuerAddress}` : null,
      ].filter(Boolean).join('\n'),
      recipientName: doc.recipientName,
      recipientTaxNumber: doc.recipientId ? `מספר עוסק: ${doc.recipientId}` : null,
      date: this.formatDateToDDMMYYYY(doc.docDate), documentType: isCopy ? 'העתק נאמן למקור' : 'מקור',
      subtitle: doc.docSubtitle, note: doc.docDescription,
      transferDetails: normalizeTransferDetails(doc.docType, doc.transferDetails),
      allocation: allocationNumber ? `מספר הקצאה: ${allocationNumber}` : null,
      logoDataUri, preview,
      items: await this.transformLinesToItemsTable(data.linesData ?? []),
      totals: summary,
      payments: await this.transformLinesToPaymentsTable(data.paymentData ?? []),
      paymentTotals: await this.transformPaymentsToSumTable(data.paymentData ?? [], doc),
    };
    return model;
  }

  private async generateLocalPdf(data: any, preview: boolean, isCopy: boolean): Promise<Buffer> {
    const model = await this.preparePdfModel(data, preview, isCopy);
    return measurePdfStage(isCopy ? 'COPY_RENDER' : 'ORIGINAL_RENDER', () => this.documentPdfRenderer.render(model));
  }

  private async generatePdfPair(data: any): Promise<{ original: Buffer; copy: Buffer; originalFilePath: string; copyFilePath: string }> {
    const model = await measurePdfStage('SHARED_PREPARE', () => this.preparePdfModel(data, false, false));
    const originalPdf = await measurePdfStage('ORIGINAL_RENDER', () => this.documentPdfRenderer.render(model));
    // Provider confirmed two parallel signing requests, including the same template.
    // Rendering stays sequential. Set false to opt out; never retry paid signing calls.
    const parallelSigning = process.env.PDF_PARALLEL_SIGNING !== 'false';
    const originalSigning = measurePdfStage('ORIGINAL_SIGN', () => this.fillFasterSigner.sign(originalPdf));
    const copyWork = async () => {
      const rendered = await measurePdfStage('COPY_RENDER', () => this.documentPdfRenderer.render({ ...model, documentType: 'העתק נאמן למקור' }));
      // Serial signing waits for the original signature, never its upload.
      if (!parallelSigning) await originalSigning;
      return measurePdfStage('COPY_SIGN', () => this.fillFasterSigner.sign(rendered));
    };
    const copySigning = copyWork();
    // Attach both chains immediately: each signed PDF uploads independently.
    // The helper drains both chains and cleans successful files on ANY failure.
    const [originalFilePath, copyFilePath] = await this.uploadPdfPair(data, originalSigning, copySigning);
    return { original: await originalSigning, copy: await copySigning, originalFilePath, copyFilePath };
  }

  private async uploadPdfPair(data: any, original: Buffer | Promise<Buffer>, copy: Buffer | Promise<Buffer>): Promise<[string, string]> {
    const upload = async (signed: Buffer | Promise<Buffer>, kind: 'original' | 'copy') => {
      const bytes = await signed;
      return measurePdfStage(kind === 'original' ? 'UPLOAD_ORIGINAL' : 'UPLOAD_COPY', () =>
        this.uploadToFirebase(bytes, data.docData.issuerBusinessNumber, data.docData.generalDocIndex,
          data.docData.docType, data.docData.docDescription, kind));
    };
    const outcomes = await Promise.allSettled([upload(original, 'original'), upload(copy, 'copy')]);
    const failure = outcomes.find(outcome => outcome.status === 'rejected');
    if (failure?.status === 'rejected') {
      // Wait for both render/sign/upload chains, then remove every successful file before rollback.
      // Preserve the triggering error even if cleanup itself fails.
      await Promise.allSettled(outcomes.filter((outcome): outcome is PromiseFulfilledResult<string> =>
        outcome.status === 'fulfilled').map(outcome => this.deleteFromFirebase(outcome.value)));
      throw failure.reason;
    }
    return outcomes.map(outcome => (outcome as PromiseFulfilledResult<string>).value) as [string, string];
  }

  async generatePDF(data: any, templateType: string, isCopy: boolean = false): Promise<Blob> {
    if (!['previewDoc', 'createDoc'].includes(templateType)) {
      throw new BadRequestException('Unknown document operation');
    }
    const preview = templateType === 'previewDoc';
    const pdf = await measurePdfStage(isCopy ? 'COPY_PREPARE_RENDER' : 'ORIGINAL_PREPARE_RENDER', () => this.generateLocalPdf(data, preview, isCopy));
    return (preview ? pdf : await measurePdfStage(isCopy ? 'COPY_SIGN' : 'ORIGINAL_SIGN', () => this.fillFasterSigner.sign(pdf))) as unknown as Blob;
  }

  /**
   * Format a number with commas as thousand separators and 2 decimal places
   * @param num - The number to format
   * @returns Formatted string (e.g., "1,000.00")
   */
  private formatNumberWithCommas(num: number): string {
    return num.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  async transformSumsToSumTable(docData: any, _issuerBusinessNumber?: string): Promise<any[]> {
    // Use businessType from docData (DTO) to avoid an extra DB query
    const businessType = docData.businessType ?? null;
    const docType = docData.docType;
    const sumBefDisBefVat = Number(docData.sumBefDisBefVat || 0);
    const disSum = Number(docData.disSum || 0);
    const sumAftDisWithVAT = Number(docData.sumAftDisWithVAT || 0);
    const sumAftDisBefVAT = Number(docData.sumAftDisBefVAT || 0);
    const vatSum = Number(docData.vatSum || 0);
    const sumWithoutVat = Number(docData.sumWithoutVat || 0);

    const sumTable: any[] = [];

    if (disSum > 0) {
      sumTable.push(
        {
          'תיאור': 'סה"כ לפני הנחה:',
          'סכום': `₪${this.formatNumberWithCommas(sumBefDisBefVat)}`,
        },
        {
          'תיאור': 'הנחה:',
          'סכום': `₪${this.formatNumberWithCommas(disSum)}`,
        },
      );
    }

    // For EXEMPT (עוסק פטור / שותפות פטורה)
    if (isExemptBusinessType(businessType)) {
      // Always show: סה"כ 
      sumTable.push({
        'תיאור': 'סה"כ:',
        'סכום': `₪${this.formatNumberWithCommas(sumAftDisWithVAT)}`,
      });
    } else {
      // For LICENSED (עוסק מורשה) or LIMITED_COMPANY/AUTHORIZED_PARTNERSHIP (חברה)
      // For TAX_INVOICE and TAX_INVOICE_RECEIPT

      if (docType === DocumentType.TAX_INVOICE || docType === DocumentType.TAX_INVOICE_RECEIPT || docType === DocumentType.TRANSACTION_INVOICE || docType === DocumentType.PRICE_QUOTE || docType === DocumentType.WORK_ORDER) {
        // סה"כ חייב במע"מ
        sumTable.push({
          'תיאור': 'סה"כ חייב במע"מ:',
          'סכום': `₪${this.formatNumberWithCommas(sumAftDisBefVAT - sumWithoutVat)}`,
        });

        // מע"מ
        sumTable.push({
          'תיאור': 'מע"מ:',
          'סכום': `₪${this.formatNumberWithCommas(vatSum)}`,
        });

        // סה"כ ללא מע"מ (רק אם שונה מאפס)
        if (sumWithoutVat > 0) {
          sumTable.push({
            'תיאור': 'סה"כ ללא מע"מ:',
            'סכום': `₪${this.formatNumberWithCommas(sumWithoutVat)}`,
          });
        }

        // סה"כ
        sumTable.push({
          'תיאור': 'סה"כ:',
          'סכום': `₪${this.formatNumberWithCommas(sumAftDisWithVAT)}`,
        });
      } else {
        // For other document types, return default structure
        sumTable.push({
          'תיאור': 'סה"כ:',
          'סכום': `₪${this.formatNumberWithCommas(sumAftDisWithVAT)}`,
        });
      }
    }

    return sumTable;
  }


  async transformLinesToItemsTable(lines: any[]): Promise<any[]> {
    return lines.map(line => {
      const unitQuantity = Number(line.unitQuantity);
      const sumBefVatPerUnit = Number(line.sumBefVatPerUnit);
      const discount = Number(line.disBefVatPerLine || 0);
      const totalAfterDiscount = Number(
        line.sumAftDisBefVatPerLine ?? (sumBefVatPerUnit * unitQuantity - discount),
      );
      return {
        'סה"כ': `₪${this.formatNumberWithCommas(totalAfterDiscount)}`,
        'הנחה': `₪${this.formatNumberWithCommas(discount)}`,
        'מחיר': `₪${this.formatNumberWithCommas(sumBefVatPerUnit)}`,
        'כמות': this.formatNumberWithCommas(unitQuantity),
        'פירוט': line.description || ""
      };
    });
  }


  async transformLinesToPaymentsTable(PaymentLines: any[]): Promise<any[]> {
    return PaymentLines.map(line => {
      let details: string;
      let paymentMethodHebrew: string;

      switch (line.paymentMethod) {
        case 'CASH':
          details = 'שולם במזומן';
          paymentMethodHebrew = 'מזומן';
          break;

        case 'BANK_TRANSFER':
          const bankDetails: string[] = [];

          if (line.bankNumber) bankDetails.push(`בנק ${line.hebrewBankName}`);
          if (line.branchNumber) bankDetails.push(`סניף ${line.branchNumber}`);
          if (line.accountNumber) bankDetails.push(`חשבון ${line.accountNumber}`);

          details = bankDetails.join(', ');
          paymentMethodHebrew = 'העברה בנקאית';
          break;

        case 'CHECK':
          details = line.checkNumber ? `מספר המחאה ${line.checkNumber}` : '';
          paymentMethodHebrew = 'צ׳ק';
          break;

        case 'CREDIT_CARD':
          const creditDetails: string[] = [];

          if (line.cardCompany) creditDetails.push(`${line.cardCompany}`);
          if (line.card4Number) creditDetails.push(`${line.card4Number}`);

          details = creditDetails.join(' - ');
          paymentMethodHebrew = 'כרטיס אשראי';
          break;

        case 'APP':
          details = line.appName || 'שולם דרך אפליקציה';
          paymentMethodHebrew = 'אפליקציה';
          break;

        default:
          throw new Error(`אמצעי תשלום לא ידוע: ${line.paymentMethod}`);
      }

      return {
        "סכום": `₪${this.formatNumberWithCommas(line.paymentAmount)}`,
        "תאריך": this.formatDateToDDMMYYYY(line.paymentDate),
        "פירוט": details,
        "אמצעי תשלום": paymentMethodHebrew
      };
    });
  }

  /**
   * Transform payments data to sum payments table with withholding tax logic
   * @param paymentData - Array of payment objects
   * @param docData - Document data containing withholdingTaxAmount
   * @returns Array of table rows with description and amount
   */
  async transformPaymentsToSumTable(paymentData: any[], docData: any): Promise<any[]> {
    // Calculate total payments amount
    const totalPayments = paymentData.reduce((sum, payment) => {
      const paymentAmount = Number(payment.paymentAmount || payment.paymentSum || 0);
      return sum + paymentAmount;
    }, 0);

    const withholdingTaxAmount = Number(docData.withholdingTaxAmount || 0);
    const sumPaymentsTable: any[] = [];

    if (withholdingTaxAmount === 0) {
      // If withholding tax is 0, show only total
      sumPaymentsTable.push({
        'תיאור': 'סה"כ',
        'סכום': `₪${this.formatNumberWithCommas(totalPayments)}`,
      });
    } else {
      sumPaymentsTable.push({
        'תיאור': 'התקבל:',
        'סכום': `₪${this.formatNumberWithCommas(totalPayments - withholdingTaxAmount)}`,
      });

      sumPaymentsTable.push({
        'תיאור': 'ניכוי מס במקור:',
        'סכום': `₪${this.formatNumberWithCommas(withholdingTaxAmount)}`,
      });

      sumPaymentsTable.push({
        'תיאור': 'סה"כ:',
        'סכום': `₪${this.formatNumberWithCommas(totalPayments)}`,
      });
    }

    return sumPaymentsTable;
  }


  async transformDocumentData(dto: CreateDocDto, firebaseId?: string, allocationAsOf?: Date): Promise<any> {

    // ============================================================================
    // 1. TRANSFORM DOCDATA (Documents entity fields)
    // ============================================================================
    const docData = dto.docData;
    // Reject impossible dates before Date normalizes e.g. February 30 into March.
    if (docData.docStatus === DocumentStatusType.PENDING_ALLOCATION) checkAllocationInput(docData, allocationAsOf);
    console.log('📧 [transformDocumentData] sendEmailToRecipient from DTO:', docData.sendEmailToRecipient);
    console.log('📧 [transformDocumentData] withholdingTaxAmount from DTO:', docData.withholdingTaxAmount, 'type:', typeof docData.withholdingTaxAmount);

    // Calculate totals
    let sumBefDisBefVat = 0;
    let disSum = 0;
    let sumAftDisBefVAT = 0;
    let vatSum = 0;
    let sumAftDisWithVAT = 0;

    disSum = docData.totalDiscount;

    if (isExemptBusinessType(docData.businessType)) {
      sumBefDisBefVat = docData.totalWithoutVat;
      sumAftDisBefVAT = docData.totalWithoutVat - docData.totalDiscount;
      vatSum = 0;
      sumAftDisWithVAT = sumAftDisBefVAT;
    } else {
      sumBefDisBefVat = docData.totalVatApplicable + docData.totalWithoutVat;
      sumAftDisBefVAT = sumBefDisBefVat - docData.totalDiscount;
      vatSum = docData.totalVat;
      sumAftDisWithVAT = sumAftDisBefVAT + vatSum;
    }

    // Get business details
    const business = await this.businessService.getBusinessByNumber(docData.issuerBusinessNumber, firebaseId);
    if (!business) throw new ForbiddenException('Business not found or not owned by user');

    // Transform Documents entity fields
    const transformedDocData: any = {
      // Issuer details
      issuerBusinessNumber: docData.issuerBusinessNumber,
      issuerName: business?.businessName,
      issuerAddress: business?.businessAddress,
      issuerPhone: business?.businessPhone,
      issuerEmail: business?.businessEmail,
      // Recipient details
      recipientName: docData.recipientName,
      recipientId: docData.recipientId,
      recipientPhone: docData.recipientPhone || null,
      recipientEmail: docData.recipientEmail || null,
      // Document details
      docType: docData.docType,
      generalDocIndex: String(docData.generalDocIndex),
      allocationNum: docData.allocationNum || null,
      // Preserve client-supplied docStatus so PENDING_ALLOCATION (and DRAFT) survive
      // the transform — saveDocInfo only sets a default when this is undefined.
      ...(docData.docStatus ? { docStatus: docData.docStatus } : {}),
      docDescription: docData.docDescription || null,
      transferDetails: normalizeTransferDetails(docData.docType, docData.transferDetails),
      docSubtitle: docData.docSubtitle || null,
      docNumber: String(docData.docNumber),
      docVatRate: Number(docData.docVatRate),
      currency: docData.currency || Currency.ILS,
      // Summary totals
      sumBefDisBefVat: Number(sumBefDisBefVat.toFixed(2)),
      disSum: Number(disSum.toFixed(2)),
      sumAftDisBefVAT: Number(sumAftDisBefVAT.toFixed(2)),
      vatSum: Number(vatSum.toFixed(2)),
      sumAftDisWithVAT: Number(sumAftDisWithVAT.toFixed(2)),
      withholdingTaxAmount: docData.withholdingTaxAmount !== undefined && docData.withholdingTaxAmount !== null ? Number(docData.withholdingTaxAmount) : 0,
      sumWithoutVat: docData.totalWithoutVat || 0,
      // Dates
      docDate: new Date(docData.docDate),
      valueDate: new Date(docData.docDate), // TODO: Need to understand if we should support this value 
      customerKey: (docData as any).customerKey || null,
      matchField: (docData as any).matchField || null,
      isCancelled: (docData as any).isCancelled ?? false,
      branchCode: (docData as any).branchCode || null,
      operationPerformer: (docData as any).operationPerformer || null,
      // Parent document details
      parentDocType: docData.parentDocType || null,
      parentDocNumber: docData.parentDocNumber || null,
      // Email sending flag
      sendEmailToRecipient: docData.sendEmailToRecipient || false,
      // Business type (from DTO, used by transformSumsToSumTable without extra DB call)
      businessType: docData.businessType ?? business?.businessType ?? null,
    };

    // ============================================================================
    // 2. TRANSFORM LINESDATA (DocLines entity fields)
    // ============================================================================
    const transformedLinesData = dto.linesData.map((line, index) => {

      return {
        // Required fields
        issuerBusinessNumber: docData.issuerBusinessNumber,
        generalDocIndex: docData.generalDocIndex,
        lineNumber: String(line.lineNumber),
        docType: docData.docType,
        transType: line.transType || '3', // varchar(1), default '3'
        description: line.description || '', // string

        // Optional product fields (may not be in DTO)
        internalNumber: (line as any).internalNumber || null, // varchar(20), nullable
        manufacturerName: (line as any).manufacturerName || null, // varchar, nullable
        productSerialNumber: (line as any).productSerialNumber || null, // varchar, nullable

        // Unit and quantity
        unitType: line.unitType, // enum UnitOfMeasure, default UNIT
        unitQuantity: Number(line.unitQuantity),

        // Amounts
        sumBefVatPerUnit: Number((line.sumBefVatPerUnit || line.sum || 0).toFixed(4)),
        disBefVatPerLine: Number((line.disBefVatPerLine || line.discount || 0).toFixed(2)),
        sumAftDisBefVatPerLine: Number((line.sumAftDisBefVatPerLine ||
          ((line.sumBefVatPerUnit || line.sum || 0) * (line.unitQuantity || 1) - (line.discount || 0))
        ).toFixed(2)),

        // VAT
        vatOpts: line.vatOpts, // enum VatOptions, default INCLUDE
        vatRate: Number(line.vatRate), // decimal(5,2)
        vatPerLine: Number((line.vatPerLine || 0).toFixed(2)), // decimal(10,2)
        sumAftDisWithVat: Number((line.sumAftDisWithVat ||
          (line.sumAftDisBefVatPerLine || ((line.sumBefVatPerUnit || line.sum || 0) * (line.unitQuantity || 1) - (line.discount || 0))) + (line.vatPerLine || 0)
        ).toFixed(2)), // decimal(10,2)

        // Journal entry (may not be in DTO)
        journalEntryMainId: (line as any).journalEntryMainId || null, // varchar, nullable
      };
    });

    // ============================================================================
    // 3. TRANSFORM PAYMENTDATA (DocPayments entity fields)
    // ============================================================================
    const transformedPaymentData = (dto.paymentData || []).map((payment) => {
      // Convert cardCompany to enum if needed
      let cardCompany: CardCompany | null = null;
      if (payment.cardCompany !== undefined && payment.cardCompany !== null) {
        if (typeof payment.cardCompany === 'number') {
          cardCompany = payment.cardCompany as CardCompany;
        } else if (typeof payment.cardCompany === 'string') {
          const cardCompanyUpper = payment.cardCompany.toUpperCase();
          cardCompany = CardCompany[cardCompanyUpper as keyof typeof CardCompany] || null;
        }
      }

      // Convert creditTransType to enum if needed (may not be in DTO)
      let creditTransType: CreditTransactionType | null = null;
      const creditTransTypeValue = (payment as any).creditTransType;
      if (creditTransTypeValue !== undefined && creditTransTypeValue !== null) {
        if (typeof creditTransTypeValue === 'number') {
          creditTransType = creditTransTypeValue as CreditTransactionType;
        } else if (typeof creditTransTypeValue === 'string') {
          const creditTransTypeUpper = creditTransTypeValue.toUpperCase();
          creditTransType = CreditTransactionType[creditTransTypeUpper as keyof typeof CreditTransactionType] || null;
        }
      }

      // Convert paymentDate to Date
      const paymentDate = payment.paymentDate ? new Date(payment.paymentDate) : new Date();

      return {
        // Required fields
        issuerBusinessNumber: docData.issuerBusinessNumber, // string
        generalDocIndex: docData.generalDocIndex, // varchar(7), nullable
        paymentLineNumber: String(payment.paymentLineNumber), // varchar(4), nullable
        paymentMethod: payment.paymentMethod, // varchar (not enum in entity)
        paymentDate: paymentDate, // date
        paymentAmount: Number(payment.paymentAmount || payment.paymentSum || 0), // decimal(10,4)

        // Bank transfer fields
        hebrewBankName: payment.hebrewBankName || null, // varchar(20), nullable
        bankNumber: payment.bankNumber || null, // varchar(10), nullable
        branchNumber: payment.branchNumber || null, // varchar(10), nullable
        accountNumber: payment.accountNumber || null, // varchar(15), nullable

        // Check fields
        checkNumber: payment.checkNumber || null, // varchar(10), nullable

        // Credit card fields
        cardCompany: cardCompany, // enum CardCompany, nullable
        creditCardName: payment.creditCardName || null, // varchar(20), nullable
        creditTransType: creditTransType, // enum CreditTransactionType, nullable
        card4Number: payment.card4Number || null, // varchar(4), nullable
        creditPayNumber: (payment as any).creditPayNumber || null, // varchar(3), nullable

        // App payment fields
        appName: (payment as any).appName || null, // varchar(50), nullable
      };
    });

    // ============================================================================
    // 4. RETURN TRANSFORMED DATA
    // ============================================================================
    return {
      docData: transformedDocData,
      linesData: transformedLinesData,
      paymentData: transformedPaymentData,
      ...(dto.draftId !== undefined ? {draftId: dto.draftId, draftVersion: dto.draftVersion} : {}),
    };
  }


  /** Holds only a validated form, never an issued Documents row, payment or journal. */
  async stageAllocation(dto: CreateDocDto, data: any, owner: string, actor: string) {
    const {docType, issuerBusinessNumber: businessNumber, docNumber} = data.docData;
    if (!usesAllocationDraft(docType) || owner !== actor) throw new ForbiddenException();
    checkPendingInvoice(data.docData, data.linesData);
    const payload = {docData: {...dto.docData}, linesData: dto.linesData, paymentData: dto.paymentData ?? []};
    delete payload.docData.manualReservation;
    delete payload.docData.docStatus;
    delete payload.docData.allocationNum;
    delete payload.docData.generalDocIndex;
    delete payload.docData.docNumber;
    if (Buffer.byteLength(JSON.stringify(payload)) > 512 * 1024) throw new BadRequestException('Draft is too large');
    return this.dataSource.transaction(async manager => {
      const row = dto.draftId !== undefined
        ? await this.drafts.lockForIssuance(manager, owner, businessNumber, dto.draftId, dto.draftVersion, docType)
        : await this.drafts.create(owner, actor, {businessNumber, docType, payload}, 'USER', manager);
      const previous = row.status === 'ALLOC_WAIT' ? work(row) : undefined;
      row.payload = payload;
      const history = previous?.last.requestId ? [...previous.history.slice(-18), previous.last] : previous?.history ?? [];
      row.editorState = {initial: Number(docNumber), last: {state: 'NEVER_SENT'}, history};
      row.status = 'ALLOC_WAIT';
      row.version++;
      row.updatedBy = actor;
      await manager.getRepository(DocumentDraft).save(row);
      if (dto.docData.manualReservation) await reserve(manager, row, true);
      return summary(row);
    });
  }

  async completeAllocationDraft(owner: string, business: string, id: number, version: number,
    mode: 'approved' | 'without' | 'manual', value?: string) {
    // Only server-staged, DTO-validated payloads can enter this path.
    const row = await this.dataSource.getRepository(DocumentDraft).findOne({
      where: {id, ownerFirebaseId: owner, businessNumber: business},
    });
    if (!row || row.version !== version) throw new ConflictException('Draft changed or already issued');
    const allocationNum = checkCompletion(row, mode, value);
    // A local retry validates the same approved invoice against its original
    // submission window. Never take this clock from the client or change docDate.
    const allocationAsOf = mode === 'approved' ? new Date(work(row).last.submittedAt) : undefined;
    const data = await this.transformDocumentData({
      ...row.payload, docData: {...row.payload.docData, docNumber: String(work(row).initial),
        generalDocIndex: '0', docStatus: DocumentStatusType.PENDING_ALLOCATION},
    } as CreateDocDto, owner, allocationAsOf);
    checkPendingInvoice(data.docData, data.linesData, allocationAsOf);
    delete data.docData.docStatus;
    data.docData.allocationNum = allocationNum;
    const result = await this.createDoc({...data, draftId: id, draftVersion: version}, owner, true, mode);
    return {...result, allocationNum};
  }

  async createDoc(data: any, userId: string, generatePdf: boolean = true,
    completion?: 'approved' | 'without' | 'manual'): Promise<any> {

    const pdfTimings = createPdfTimings('pdf_create_stages');
    // Ensure docStatus is not DRAFT when creating actual document
    // Remove any DRAFT status that might have been set from draft restoration
    if (data.docData && data.docData.docStatus === DocumentStatusType.DRAFT) {
      console.log('⚠️ Removing DRAFT status from docData before document creation');
      delete data.docData.docStatus;
    }

    // Legacy pending issuance (including credits). The invoice form stages both
    // tax invoice types before this method and enters here only to finalize.
    const isPendingAllocation = data.docData?.docStatus === DocumentStatusType.PENDING_ALLOCATION;
    if (isPendingAllocation) {
      checkPendingInvoice(data.docData, data.linesData);
      generatePdf = false;
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    pdfTimings.mark('DB_CONNECT_BEGIN');
    let queuedEmail: { id: number; original: Buffer } | undefined;

    try {

      // Lock this exact draft before counters; rollback preserves it on any issuance failure.
      const workingDraft = completion
        ? await lockedDraft(queryRunner.manager, userId, data.docData.issuerBusinessNumber, data.draftId, data.draftVersion)
        : data.draftId !== undefined
        ? await this.drafts.lockForIssuance(queryRunner.manager, userId, data.docData.issuerBusinessNumber,
            data.draftId, data.draftVersion, data.docData.docType)
        : null;

      if (completion) {
        const expected = checkCompletion(workingDraft, completion, data.docData.allocationNum);
        if (expected !== data.docData.allocationNum || workingDraft.docType !== data.docData.docType)
          throw new ConflictException('Draft approval changed');
      } else if (workingDraft?.status === 'ALLOC_WAIT') {
        checkPendingInvoice(data.docData, data.linesData);
      }

      if (isPendingAllocation) {
        // Use the same lock order as issuance. A browser's number is only a hint for a new series.
        const { issuerBusinessNumber, docType, docNumber } = data.docData;
        const counters = queryRunner.manager.getRepository(SettingDocuments);
        const current = (type: DocumentType) => counters.findOne({
          where: { userId, issuerBusinessNumber, docType: type }, lock: { mode: 'pessimistic_write' },
        });
        const general = await current(DocumentType.GENERAL);
        const series = await current(docType);
        checkAllocationNumbers(issuerBusinessNumber, (general?.currentIndex ?? 1000001) + 1,
          series?.currentIndex ?? docNumber);
      }

      // 1. Increment general index (use manager for DB operation)
      const updatedGeneralIndex = await this.incrementGeneralIndex(userId, data.docData.issuerBusinessNumber, queryRunner.manager);
      // IMPORTANT: Use the NEW incremented generalIndex from the database, not from the request
      // This ensures we always use a fresh, incremented value, not the parent document's index
      const newGeneralDocIndex = String(updatedGeneralIndex.currentIndex);
      data.docData.generalDocIndex = newGeneralDocIndex;

      // Update all lines and payments to use the new generalDocIndex
      if (data.linesData && Array.isArray(data.linesData)) {
        data.linesData.forEach(line => {
          line.generalDocIndex = newGeneralDocIndex;
        });
      }
      if (data.paymentData && Array.isArray(data.paymentData)) {
        data.paymentData.forEach(payment => {
          payment.generalDocIndex = newGeneralDocIndex;
        });
      }

      console.log(new Date().toLocaleTimeString(), 'Step 1 complete - General index reserved');
      pdfTimings.mark('RESERVE_GENERAL_INDEX');

      // 2. Increment document-specific index
      const docDetails = await this.incrementCurrentIndex(userId, data.docData.issuerBusinessNumber, data.docData.docType, queryRunner.manager, data.docData.docNumber);
      if (!docDetails) {
        throw new HttpException('Error in update currentIndex', HttpStatus.INTERNAL_SERVER_ERROR);
      }
      // The docNumber the caller sent along was only ever a "peek" of the
      // counter at some earlier point (frontend page load / createBillingSystemReceipt's
      // getCurrentIndexes call) — it can go stale if another document was created
      // in between. The row lock above guarantees currentIndex-1 is the number
      // this call actually reserved, so that — not the caller-supplied value —
      // is the only safe source of truth for the document being saved.
      data.docData.docNumber = String(docDetails.currentIndex - 1);
      await guardSeries(queryRunner.manager, userId, data.docData.issuerBusinessNumber,
        data.docData.docType, completion ? workingDraft.id : undefined);
      if (completion && completion !== 'without' && work(workingDraft).last.reference !== data.docData.docNumber)
        throw new ConflictException('Reserved reference mismatch');
      if (isPendingAllocation || completion || workingDraft?.status === 'ALLOC_WAIT') checkAllocationNumbers(data.docData.issuerBusinessNumber,
        updatedGeneralIndex.currentIndex, data.docData.docNumber);
      console.log(new Date().toLocaleTimeString(), 'Step 2 complete - Document number reserved');
      pdfTimings.mark('RESERVE_DOCUMENT_NUMBER');

      // A saved OAuth draft may still hold the same peeked document number that
      // was just reserved above. Remove that draft inside this transaction before
      // inserting the official/PENDING_ALLOCATION row, otherwise the document
      // uniqueness constraint rejects the legitimate draft-to-document transition.
      // Strict mode propagates cleanup errors so the counter increment and draft
      // deletion roll back together instead of leaving either side half-applied.
      await this.deleteDraft(
        userId,
        data.docData.issuerBusinessNumber,
        data.docData.docType,
        queryRunner.manager,
        false,
      );

      // 3. Save main document info (now with the correct incremented generalDocIndex)
      const newDoc = await this.saveDocInfo(userId, data.docData, queryRunner.manager);
      if (!newDoc) {
        throw new HttpException('Error in saveDocInfo', HttpStatus.INTERNAL_SERVER_ERROR);
      }
      console.log(new Date().toLocaleTimeString(), "Step 3 complete - Document info saved");
      pdfTimings.mark('DRAFT_CLEANUP_DOCUMENT_SAVE');

      // 4. Save line items (now with the correct incremented generalDocIndex)
      await this.saveLinesInfo(userId, data.linesData, queryRunner.manager);
      console.log(new Date().toLocaleTimeString(), "Step 4 complete - Lines info saved");
      pdfTimings.mark('LINES_SAVE');

      // 5. Save payments (now with the correct incremented generalDocIndex)
      await this.savePaymentsInfo(userId, data.paymentData, queryRunner.manager);
      console.log(new Date().toLocaleTimeString(), "Step 5 complete - Payments info saved");
      pdfTimings.mark('PAYMENTS_SAVE');

      // 6. Bookkeeping entry - only for specific document types
      const docTypesWithJournalEntry = [
        DocumentType.TAX_INVOICE,           // חשבונית מס
        DocumentType.TAX_INVOICE_RECEIPT,   // חשבונית מס קבלה
        DocumentType.RECEIPT,                // קבלה
        DocumentType.CREDIT_INVOICE,        // חשבונית זיכוי
      ];

      if (docTypesWithJournalEntry.includes(data.docData.docType)) {
        // Single-entry (חד-צידית): credit net revenue (4000) + output VAT (2400).
        // No contra A/R (1000) line. חשבונית זיכוי reverses both sides.
        const net = Number(data.docData.sumAftDisBefVAT) || 0;
        const vat = Number(data.docData.vatSum) || 0;
        const docDateSql = this.sharedService.normalizeToMySqlDate(data.docData.docDate);
        // Bucket the income entry into the same VAT/income reporting period the
        // legacy reports use. Document lines are never equipment (isEquipment=false).
        // Pass userId so that when a business number belongs to multiple users (or
        // has both EXEMPT and LICENSED rows), we always get the correct record.
        const business = await this.businessService.getBusinessByNumber(data.docData.issuerBusinessNumber, userId);
        const vatReportingPeriod = business
          ? this.sharedService.buildReportPeriodLabel(business.businessType, business.vatReportingType, new Date(data.docData.docDate))
          : null;
        const isLicensed = !isExemptBusinessType(business?.businessType);
        const full = net + vat;
        const linesResult = buildDocumentJournalLines({
          docType: data.docData.docType,
          parentDocType: data.docData.parentDocType ?? null,
          net, vat, full, isLicensed,
        });
        if (!linesResult) throw new HttpException(`Unsupported docType for journal entry: ${data.docData.docType}`, HttpStatus.INTERNAL_SERVER_ERROR);
        const { journalLines, counterAccountCode } = linesResult;
        const createdEntry = await this.bookkeepingService.createJournalEntry({
          firebaseId: userId,
          issuerBusinessNumber: data.docData.issuerBusinessNumber,
          subCategory: null,
          counterAccountCode,
          counterPartyName: data.docData.recipientName ?? null,
          documentTotal: full,
          date: docDateSql,
          valueDate: docDateSql,   // תאריך ערך = document date
          vatDate: docDateSql,     // תאריך למע"מ = document date
          vatReportingPeriod,
          referenceType: data.docData.docType,
          referenceId: parseInt(data.docData.docNumber),
          description: `${data.docData.docType} #${data.docData.docNumber} for ${data.docData.recipientName}`,
          lines: journalLines,
        }, queryRunner.manager);
        // Save the back-link on the document row so queries can join directly.
        const docRepoTx = queryRunner.manager.getRepository(Documents);
        await docRepoTx.update(newDoc.id, {
          journalEntryNumber: createdEntry.entryNumber,
          journalEntryId:     createdEntry.id,
        });
        newDoc.journalEntryNumber = createdEntry.entryNumber;
        newDoc.journalEntryId     = createdEntry.id;
        console.log(new Date().toLocaleTimeString(), "Step 6 complete - BookKeeping info saved");
      } else {
        console.log(new Date().toLocaleTimeString(), "Step 6 skipped - Document type does not require journal entry");
      }

      pdfTimings.mark('JOURNAL');
      // 7. Generate both PDFs (original and copy)
      let originalFilePath: string | null = null;
      let copyFilePath: string | null = null;

      if (generatePdf) {
        try {
          const pair = await this.generatePdfPair(data);
          const originalBuffer = pair.original;
          originalFilePath = pair.originalFilePath;
          copyFilePath = pair.copyFilePath;
          // One wall-clock phase: upload now overlaps signing/rendering.
          pdfTimings.mark('PREPARE_RENDER_SIGN_UPLOAD_PAIR');

          // 9. Update document with Firebase paths
          const documentsRepo = queryRunner.manager.getRepository(Documents);
          newDoc.file = originalFilePath;
          newDoc.copyFile = copyFilePath;
          await documentsRepo.save(newDoc);
          console.log(new Date().toLocaleTimeString(), "Step 9 complete - files paths saved to document");
          pdfTimings.mark('FILE_PATHS_SAVE');

          // 10. Update parent document status to CLOSE if this is a closing document (RECEIPT or TAX_INVOICE_RECEIPT) for TRANSACTION_INVOICE
          await this.closeLinkedTransactionInvoiceParent(data.docData, documentsRepo);

          pdfTimings.mark('PARENT_STATUS_UPDATE');
          // Queue atomically with the document. Only dispatch after commit below.
          if (data.docData.sendEmailToRecipient && data.docData.recipientEmail) {
            if (this.documentEmailQueue?.enabled()) {
              const payload = await this.prepareRecipientEmail(data, originalFilePath);
              const id = await this.documentEmailQueue.enqueue(queryRunner.manager, newDoc.id, payload);
              queuedEmail = { id, original: originalBuffer };
            } else {
              // Compatibility path until the explicitly prepared outbox SQL is applied.
              try {
                const payload = await this.prepareRecipientEmail(data, originalFilePath);
                await this.mailService.sendMailWithAttachment(payload.to, payload.subject,
                  payload.text, originalBuffer, payload.attachmentName);
              } catch {
                console.error('DOCUMENT_RECIPIENT_EMAIL_FAILED');
              }
            }
          }

        } catch (uploadError) {
          // If upload fails, delete any uploaded files
          if (originalFilePath) {
            await this.deleteFromFirebase(originalFilePath);
          }
          if (copyFilePath) {
            await this.deleteFromFirebase(copyFilePath);
          }
          throw uploadError;
        }

      }

      pdfTimings.mark('OPTIONAL_EMAIL');
      if (workingDraft) {
        try {
          await this.drafts.consume(queryRunner.manager, workingDraft, newDoc.id);
        } catch (draftError) {
          // No commit has started: drain cleanup for both already-uploaded files.
          // Preserve the draft failure if best-effort storage cleanup also fails.
          await Promise.allSettled([originalFilePath, copyFilePath]
            .filter((path): path is string => !!path).map(path => this.deleteFromFirebase(path)));
          throw draftError;
        }
      }
      // ✅ All good – commit the transaction
      await queryRunner.commitTransaction();
      pdfTimings.mark('COMMIT');
      if (queuedEmail) {
        // Only task creation is awaited, never mail delivery. A committed document must stay successful.
        try { await this.documentEmailQueue.kick(queuedEmail.id, queuedEmail.original); }
        catch { console.warn('DOCUMENT_EMAIL_DISPATCH_FAILED'); }
      }

      console.log(`📄 Document created — docType: ${data.docData.docType}`);

      return {
        success: true,
        id: newDoc.id,
        docType: data.docData.docType,
        message: 'Document created successfully',
        generalDocIndex: data.docData.generalDocIndex,
        docNumber: data.docData.docNumber,
        file: originalFilePath,
        copyFile: copyFilePath,
        ...(queuedEmail ? { emailStatus: 'QUEUED' } : {}),
      };

    } catch (error) {

      pdfTimings.mark('FAILED_STAGE');
      console.error('❌ Error in createDoc transaction:', error);
      // 🔁 Rollback anything saved so far
      await queryRunner.rollbackTransaction();
      pdfTimings.mark('ROLLBACK');
      throw error;

    } finally {
      await queryRunner.release();
      pdfTimings.mark('RELEASE_OR_ERROR_CLEANUP');
      pdfTimings.finish();
    }
  }


  private async prepareRecipientEmail(data: any, filePath: string) {
    const doc = data.docData;
    const business = await this.businessService.getBusinessByNumber(doc.issuerBusinessNumber);
    const businessName = business?.businessName || doc.issuerBusinessNumber;
    let ownerName = doc.issuerName;
    if (!ownerName && business?.firebaseId) {
      const user = await this.userRepo.findOne({ where: { firebaseId: business.firebaseId } });
      ownerName = user ? [user.fName, user.lName].filter(Boolean).join(' ').trim() : null;
    }
    const names: Partial<Record<DocumentType, string>> = {
      [DocumentType.RECEIPT]: 'קבלה', [DocumentType.TAX_INVOICE]: 'חשבונית מס',
      [DocumentType.TAX_INVOICE_RECEIPT]: 'חשבונית מס קבלה', [DocumentType.CREDIT_INVOICE]: 'חשבונית זיכוי',
      [DocumentType.TRANSACTION_INVOICE]: 'חשבון עסקה', [DocumentType.PRICE_QUOTE]: 'הצעת מחיר',
      [DocumentType.WORK_ORDER]: 'הזמנת עבודה', [DocumentType.GENERAL]: 'מסמך כללי',
    };
    const typeName = names[doc.docType] || doc.docType;
    return {
      to: doc.recipientEmail, subject: `${typeName} #${doc.docNumber}`,
      text: `שלום ${doc.recipientName || 'לקוח נכבד'},\n\nמצורף בזאת ${typeName} מספר ${doc.docNumber}.\n\nבברכה,\n${ownerName?.trim() || businessName}`,
      attachmentName: `${doc.docType}_${doc.docNumber}_${doc.generalDocIndex}.pdf`, filePath,
    };
  }

  async previewDoc(data: any, generatePdf: boolean = true): Promise<any> {

    try {
      // Generate the PDF
      let pdfBlob = null;
      if (generatePdf) {
        // Only generate the PDF if requested
        pdfBlob = await this.generatePDF(data, "previewDoc");
      }
      return pdfBlob;
    }
    catch (error) {
      console.error('❌ Error in createDoc:', error);
      throw error;
    }

  }


  /**
   * Finalizes a PENDING_ALLOCATION document: optionally attaches an allocation
   * number, generates the original + copy PDFs, uploads them to Firebase,
   * ensures a legacy missing journal entry exists, and flips status to
   * OPEN/CLOSE. Current pending documents already have their journal entry.
   *
   * Called from "the docs I issued" page when the user decides how to handle
   * a doc that was saved without a PDF because it required an allocation #.
   */
  async finalizeAllocation(
    userId: string,
    params: {
      issuerBusinessNumber: string;
      docNumber: string;
      docType: DocumentType;
      allocationNum?: string | null;
    }
  ): Promise<any> {
    const { issuerBusinessNumber, docNumber, docType, allocationNum } = params;

    const doc = await this.documentsRepo.findOne({
      where: { issuerBusinessNumber, docNumber, docType },
    });

    if (!doc) {
      throw new NotFoundException('Document not found');
    }

    if (!doc.allocationNum) {
      const latestAllocationAttempt = await this.shaamAllocationAttemptRepo.findOne({
        where: { documentId: doc.id },
        order: { attemptNumber: 'DESC' },
      });
      if (
        latestAllocationAttempt?.state === ShaamInvoiceAllocationAttemptState.PROCESSING &&
        (!latestAllocationAttempt.leaseExpiresAt || latestAllocationAttempt.leaseExpiresAt.getTime() <= Date.now())
      ) {
        latestAllocationAttempt.state = ShaamInvoiceAllocationAttemptState.UNKNOWN_OUTCOME;
        latestAllocationAttempt.unknownSince = new Date();
        latestAllocationAttempt.completedAt = new Date();
        latestAllocationAttempt.leaseExpiresAt = null;
        latestAllocationAttempt.failureCategory = 'lease_expired';
        await this.shaamAllocationAttemptRepo.save(latestAllocationAttempt);
        this.logger.warn('SHAAM allocation lease expired during local finalization check', {
          operation: 'invoice_allocation',
          stage: 'lease_expired',
          requestId: latestAllocationAttempt.requestId,
          attemptId: latestAllocationAttempt.id,
          fromState: ShaamInvoiceAllocationAttemptState.PROCESSING,
          toState: ShaamInvoiceAllocationAttemptState.UNKNOWN_OUTCOME,
          environment: latestAllocationAttempt.environment,
        });
      }
      if (
        latestAllocationAttempt &&
        [
          ShaamInvoiceAllocationAttemptState.PROCESSING,
          ShaamInvoiceAllocationAttemptState.UNKNOWN_OUTCOME,
        ].includes(latestAllocationAttempt.state)
      ) {
        throw new ConflictException({
          code: latestAllocationAttempt.state === ShaamInvoiceAllocationAttemptState.PROCESSING
            ? 'ALLOCATION_REQUEST_IN_PROGRESS'
            : 'ALLOCATION_OUTCOME_UNKNOWN',
          message: 'Cannot finalize while the Tax Authority allocation outcome is unresolved',
        });
      }
    }

    // PENDING means the PDF was never finalized. Current rows already have a
    // journal entry; legacy pending rows receive a missing one below. ISSUED
    // (OPEN/CLOSE) means it's already on file and we're only regenerating PDFs
    // so the new allocation number appears on them.
    const wasPending = doc.docStatus === DocumentStatusType.PENDING_ALLOCATION;
    if (!wasPending && doc.allocationNum) {
      throw new BadRequestException('Document already has an allocation number');
    }

    // Load lines & payments scoped to THIS doc. generalDocIndex is the
    // per-business counter and is unique per doc, so it's a safe key.
    // Lines also carry docType (existing entity field) — keeping that filter
    // is essentially free and gives a defense-in-depth check; payments don't
    // have it (intentional — see DocPayments entity).
    const lines = await this.docLinesRepo.find({
      where: { issuerBusinessNumber, generalDocIndex: doc.generalDocIndex, docType: doc.docType },
      order: { lineNumber: 'ASC' },
    });
    const payments = await this.docPaymentsRepo.find({
      where: { issuerBusinessNumber, generalDocIndex: doc.generalDocIndex },
      order: { paymentLineNumber: 'ASC' },
    });

    // Issuer details aren't stored on the entity — rebuild from Business.
    // Pass userId so duplicate business numbers (EXEMPT/LICENSED on same number) resolve correctly.
    const business = await this.businessService.getBusinessByNumber(issuerBusinessNumber, userId);

    // Compute sumWithoutVat from lines (not persisted on the entity).
    const sumWithoutVat = lines
      .filter(l => l.vatOpts === VatOptions.WITHOUT)
      .reduce((s, l) => s + Number(l.sumAftDisBefVatPerLine || 0), 0);

    const dataForPdf: any = {
      docData: {
        ...doc,
        allocationNum: allocationNum ?? doc.allocationNum ?? null,
        issuerName: business?.businessName,
        issuerAddress: business?.businessAddress,
        issuerPhone: business?.businessPhone,
        issuerEmail: business?.businessEmail,
        businessType: business?.businessType ?? null,
        sumWithoutVat,
      },
      linesData: lines,
      paymentData: payments,
    };

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    let originalFilePath: string | null = null;
    let copyFilePath: string | null = null;

    try {
      if (wasPending) {
        // Serialize PDF creation with recipient correction, including a manual
        // finalization that read the document just before the retry began.
        const current = await queryRunner.manager.findOne(Documents, {
          where: { id: doc.id }, lock: { mode: 'pessimistic_write' },
        });
        if (!current || current.docStatus !== doc.docStatus || current.allocationNum !== doc.allocationNum ||
            current.recipientId !== doc.recipientId || current.recipientName !== doc.recipientName ||
            current.journalEntryId !== doc.journalEntryId) {
          throw new ConflictException('Pending document changed before finalization');
        }
        if (!current.allocationNum) {
          const active = await queryRunner.manager.findOne(ShaamInvoiceAllocationAttempt, {
            where: { documentId: doc.id }, order: { attemptNumber: 'DESC' }, lock: { mode: 'pessimistic_read' },
          });
          if (active && [ShaamInvoiceAllocationAttemptState.PROCESSING,
            ShaamInvoiceAllocationAttemptState.UNKNOWN_OUTCOME].includes(active.state)) {
            throw new ConflictException('Allocation is unresolved');
          }
        }
      }
      const pair = await this.generatePdfPair(dataForPdf);
      originalFilePath = pair.originalFilePath;
      copyFilePath = pair.copyFilePath;

      // Persist file paths, allocation #. For pending docs flip status to
      // OPEN/CLOSE; for already-issued docs leave the existing status alone.
      const autoClosedTypes = [
        DocumentType.RECEIPT,
        DocumentType.TAX_INVOICE_RECEIPT,
        DocumentType.CREDIT_INVOICE,
      ];
      const docsRepo = queryRunner.manager.getRepository(Documents);
      doc.file = originalFilePath;
      doc.copyFile = copyFilePath;
      // Never erase an allocation number that was already persisted before
      // finalization. A null input means "finalize without allocation" only
      // when the document does not already have one.
      if (allocationNum != null) {
        doc.allocationNum = allocationNum;
      }
      if (wasPending) {
        doc.docStatus = autoClosedTypes.includes(doc.docType)
          ? DocumentStatusType.CLOSE
          : DocumentStatusType.OPEN;
      }
      await docsRepo.save(doc);
      await this.closeLinkedTransactionInvoiceParent(doc, docsRepo);

      // Current pending documents post their journal entry when their final
      // number is reserved, so they participate in reports before the
      // allocation/PDF step. Older pending rows may predate that behavior;
      // finalize those by creating the missing entry exactly once.
      const docTypesWithJournalEntry = [
        DocumentType.TAX_INVOICE,
        DocumentType.TAX_INVOICE_RECEIPT,
        DocumentType.RECEIPT,
        DocumentType.CREDIT_INVOICE,
      ];
      if (
        wasPending &&
        !doc.journalEntryId &&
        docTypesWithJournalEntry.includes(doc.docType)
      ) {
        // Single-entry (חד-צידית), same logic as createDoc: credit net revenue
        // (4000) + output VAT (2400). No contra A/R (1000) line.
        // חשבונית זיכוי reverses both sides.
        const net = Number(doc.sumAftDisBefVAT) || 0;
        const vat = Number(doc.vatSum) || 0;
        const docDateSql = this.sharedService.normalizeToMySqlDate(doc.docDate);
        // Same period bucketing as createDoc; reuse the `business` fetched above.
        // Document lines are never equipment (isEquipment=false).
        const vatReportingPeriod = business
          ? this.sharedService.buildReportPeriodLabel(business.businessType, business.vatReportingType, new Date(doc.docDate))
          : null;
        const isLicensed = !isExemptBusinessType(business?.businessType);
        const full = net + vat;
        const linesResult = buildDocumentJournalLines({
          docType: doc.docType,
          parentDocType: doc.parentDocType ?? null,
          net, vat, full, isLicensed,
        });
        if (!linesResult) throw new HttpException(`Unsupported docType for journal entry: ${doc.docType}`, HttpStatus.INTERNAL_SERVER_ERROR);
        const { journalLines, counterAccountCode } = linesResult;
        const createdEntry = await this.bookkeepingService.createJournalEntry({
          firebaseId: userId,
          issuerBusinessNumber,
          subCategory: null,
          counterAccountCode,
          counterPartyName: doc.recipientName ?? null,
          documentTotal: full,
          date: docDateSql,
          valueDate: docDateSql,   // תאריך ערך = document date
          vatDate: docDateSql,     // תאריך למע"מ = document date
          vatReportingPeriod,
          // DocumentType and JournalReferenceType share string values for the
          // subset checked above; cast across the parallel enums.
          referenceType: doc.docType as unknown as JournalReferenceType,
          referenceId: parseInt(doc.docNumber),
          description: `${doc.docType} #${doc.docNumber} for ${doc.recipientName}`,
          lines: journalLines,
        }, queryRunner.manager);
        // Save the back-link on the document row.
        const docRepoTx = queryRunner.manager.getRepository(Documents);
        await docRepoTx.update(doc.id, {
          journalEntryNumber: createdEntry.entryNumber,
          journalEntryId:     createdEntry.id,
        });
        doc.journalEntryNumber = createdEntry.entryNumber;
        doc.journalEntryId     = createdEntry.id;
      }

      await queryRunner.commitTransaction();

      return {
        success: true,
        docType: doc.docType,
        docNumber: doc.docNumber,
        generalDocIndex: doc.generalDocIndex,
        allocationNum: doc.allocationNum,
        file: originalFilePath,
        copyFile: copyFilePath,
        docStatus: doc.docStatus,
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      if (originalFilePath) await this.deleteFromFirebase(originalFilePath);
      if (copyFilePath) await this.deleteFromFirebase(copyFilePath);
      console.error('❌ Error in finalizeAllocation:', error);
      throw error;
    } finally {
      await queryRunner.release();
    }
  }


  convertPaymentMethod(paymentMethod: string): string {
    switch (paymentMethod) {
      case 'מזומן':
        return 'CASH';
      case 'העברה בנקאית':
        return 'TRANSFER';
      case 'ביט':
        return 'BIT';
      case 'פייבוקס':
        return 'PAYBOX';
      case "צ'ק":
        return 'CHECK';
      case 'כרטיס אשראי':
        return 'CREDIT_CARD';
      case 'אפליקציה':
        return 'APP';
    }
  }


  async incrementCurrentIndex(
    userId: string,
    issuerBusinessNumber: string,
    docType: DocumentType,
    manager?: EntityManager,
    initialDocIndex?: number // optional starting value from frontend
  ): Promise<SettingDocuments> {
    try {
      if (docType !== DocumentType.GENERAL) {
        if (!issuerBusinessNumber || !issuerBusinessNumber.trim()) {
          throw new BadRequestException('issuerBusinessNumber is required');
        }
      }
      const repo = manager
        ? manager.getRepository(SettingDocuments)
        : this.settingDocuments;

      // Lock the counter row for the duration of this transaction so two
      // concurrent createDoc calls for the same business/docType can never
      // read the same currentIndex and both assign the same docNumber.
      // Requires `manager` (i.e. must run inside a transaction) — the only
      // caller (createDoc) always passes queryRunner.manager.
      let docSetting = await repo.findOne({
        where: { userId, issuerBusinessNumber, docType },
        ...(manager ? { lock: { mode: 'pessimistic_write' as const } } : {}),
      });

      // First time
      if (!docSetting) {
        if (initialDocIndex == null) {
          throw new BadRequestException(
            `Initial document index required for first-time setup of ${docType}`
          );
        }
        // initialDocIndex arrives as data.docData.docNumber, which is always a
        // string (createDoc/transformDocumentData stringify it) — coerce to a
        // number before arithmetic, or "30000" + 1 concatenates to "300001"
        // instead of adding to 30001.
        const initialIndexNum = Number(initialDocIndex);
        // Create new setting with initial index
        docSetting = repo.create({
          userId,
          issuerBusinessNumber,
          docType,
          initialIndex: initialIndexNum,
          currentIndex: initialIndexNum + 1,
        });
        return await repo.save(docSetting);
      }

      // Existing setting — increment currentIndex
      docSetting.currentIndex += 1;
      return await repo.save(docSetting);
    } catch (error) {
      throw error;
    }
  }


  async saveDocInfo(userId: string, data: any, manager?: EntityManager): Promise<Documents> {

    try {
      const repo = manager
        ? manager.getRepository(Documents)
        : this.documentsRepo;

      // Get current time in HHMM format
      const now = new Date();
      const hours = now.getHours().toString().padStart(2, '0');
      const minutes = now.getMinutes().toString().padStart(2, '0');
      const issueHour = `${hours}${minutes}`;

      const autoClosedTypes = [
        DocumentType.RECEIPT,
        DocumentType.TAX_INVOICE_RECEIPT,
        DocumentType.CREDIT_INVOICE
      ];

      // Default values set on the server
      // Don't override docStatus if it's already set (e.g., for DRAFT)
      const serverGeneratedValues: any = {
        issueDate: new Date(),
        docDate: data.docDate ? new Date(data.docDate) : new Date(),
        valueDate: data.valueDate ? new Date(data.valueDate) : new Date(),
        issueHour,
        transferDetails: normalizeTransferDetails(data.docType, data.transferDetails),
        isCancelled: data.isCancelled ?? false,
        docNumber: data.docNumber.toString(),
      };

      // Only set docStatus if it's not already set (e.g., not DRAFT / PENDING_ALLOCATION)
      if (!data.docStatus) {
        serverGeneratedValues.docStatus = autoClosedTypes.includes(data.docType) ? 'CLOSE' : 'OPEN';
      }

      // Merge all values
      const docData: Partial<Documents> = { userId, ...data, ...serverGeneratedValues };

      // Save and return the inserted document
      const savedDoc = await repo.save(docData);

      if (!savedDoc) {
        throw new HttpException('Error in saveDocInfo', HttpStatus.INTERNAL_SERVER_ERROR);
      }

      return savedDoc;
    } catch (error) {
      console.error("❌ Error in saveDocInfo:", error);
      throw new HttpException(error.message, error.status || HttpStatus.INTERNAL_SERVER_ERROR);
    }
  }


  async saveLinesInfo(userId: string, data: any[], manager?: EntityManager): Promise<void> {

    if (!Array.isArray(data)) {
      throw new HttpException('Expected an array of data', HttpStatus.BAD_REQUEST);
    }

    try {
      const repo = manager
        ? manager.getRepository(DocLines)
        : this.docLinesRepo;

      for (const item of data) {
        const vatOptsRaw = item.vatOpts;
        let vatOpts: VatOptions;

        // Handle different input types
        if (typeof vatOptsRaw === 'number') {
          // Already a number (enum value), validate it's a valid enum value
          if (vatOptsRaw === VatOptions.INCLUDE || vatOptsRaw === VatOptions.EXCLUDE || vatOptsRaw === VatOptions.WITHOUT) {
            vatOpts = vatOptsRaw as VatOptions;
          } else {
            throw new HttpException(`Invalid vatOpts numeric value: ${vatOptsRaw}`, HttpStatus.BAD_REQUEST);
          }
        } else if (typeof vatOptsRaw === 'string') {
          // Convert string to enum
          const vatOptsUpper = vatOptsRaw.toUpperCase();
          if (vatOptsUpper === 'INCLUDE') {
            vatOpts = VatOptions.INCLUDE;
          } else if (vatOptsUpper === 'EXCLUDE') {
            vatOpts = VatOptions.EXCLUDE;
          } else if (vatOptsUpper === 'WITHOUT') {
            vatOpts = VatOptions.WITHOUT;
          } else {
            // Try enum key lookup
            const enumValue = VatOptions[vatOptsUpper as keyof typeof VatOptions];
            if (enumValue !== undefined) {
              vatOpts = enumValue;
            } else {
              throw new HttpException(`Invalid vatOpts string value: ${vatOptsRaw}`, HttpStatus.BAD_REQUEST);
            }
          }
        } else {
          throw new HttpException(`Invalid vatOpts type: ${typeof vatOptsRaw}, value: ${vatOptsRaw}`, HttpStatus.BAD_REQUEST);
        }

        const linesData = { userId, ...item, vatOpts };

        await repo.insert(linesData); // Will throw if insert fails
      }
    } catch (error) {
      console.error("❌ Error in saveLinesInfo:", error);
      throw new HttpException(error.message, error.status || HttpStatus.INTERNAL_SERVER_ERROR);
    }
  }


  async savePaymentsInfo(userId: string, data: any[], manager?: EntityManager): Promise<void> {
    if (!Array.isArray(data)) {
      throw new HttpException('Expected an array of data', HttpStatus.BAD_REQUEST);
    }

    try {
      const repo = manager
        ? manager.getRepository(DocPayments)
        : this.docPaymentsRepo;

      const payments = data.map(item => {
        // Normalize date to YYYY-MM-DD for MySQL DATE column
        const paymentDate = this.sharedService.normalizeToMySqlDate(item.paymentDate);

        // Map paymentSum (from frontend) to paymentAmount (DB column)
        const paymentAmount = item.paymentAmount ?? item.paymentSum ?? 0;

        return {
          userId,
          ...item,
          paymentAmount,
          paymentDate,
        } as Partial<DocPayments>;
      });

      await repo.insert(payments); // Insert all at once

    } catch (error) {
      console.error("❌ Error in savePaymentsInfo:", error);
      throw new HttpException(error.message, error.status || HttpStatus.INTERNAL_SERVER_ERROR);
    }
  }


  /**
   * Generates original and copy PDFs for a billing receipt document already
   * persisted by createBillingSystemReceipt(), uploads both to Firebase, and
   * updates Documents.file / Documents.copyFile.
   *
   * Idempotent: if Documents.file is already set, skips generation and
   * returns existing paths with the original PDF re-downloaded from Firebase.
   *
   * Issuer details are supplied by the caller — no Business entity lookup.
   * generatePDF() and uploadToFirebase() remain private; this method is the
   * single public entry point for the billing PDF lifecycle.
   */
  async finalizeBillingReceipt(params: {
    docId: number;
    issuerName: string;
    issuerPhone: string | null;
    issuerEmail: string | null;
    issuerAddress: string | null;
    businessType: BusinessType;
    customerFirebaseId?: string | null;
  }): Promise<{
    originalPath: string;
    copyPath: string;
    originalBuffer: Buffer;
    recipientEmail: string | null;
    recipientName: string;
    docNumber: string;
  }> {
    const { docId, issuerName, issuerPhone, issuerEmail, issuerAddress, businessType, customerFirebaseId } = params;

    const doc = await this.documentsRepo.findOneOrFail({ where: { id: docId } });

    // Idempotency: PDFs already generated and uploaded on a prior attempt.
    if (doc.file && doc.copyFile) {
      const originalBuffer = await this.downloadFromFirebase(doc.file);
      return {
        originalPath: doc.file,
        copyPath: doc.copyFile,
        originalBuffer,
        recipientEmail: doc.recipientEmail ?? null,
        recipientName: doc.recipientName,
        docNumber: doc.docNumber,
      };
    }

    const [lines, payments] = await Promise.all([
      this.docLinesRepo.find({
        where: { issuerBusinessNumber: doc.issuerBusinessNumber, generalDocIndex: doc.generalDocIndex },
        order: { lineNumber: 'ASC' },
      }),
      this.docPaymentsRepo.find({
        where: { issuerBusinessNumber: doc.issuerBusinessNumber, generalDocIndex: doc.generalDocIndex },
        order: { paymentLineNumber: 'ASC' },
      }),
    ]);

    // sumWithoutVat = lines with VatOptions.WITHOUT; always 0 for billing receipts
    // (all lines use VatOptions.EXCLUDE), computed for correctness.
    const sumWithoutVat = lines
      .filter(l => l.vatOpts === VatOptions.WITHOUT)
      .reduce((s, l) => s + Number(l.sumAftDisBefVatPerLine || 0), 0);

    const data = {
      docData: {
        ...doc,
        issuerName,
        issuerPhone,
        issuerEmail,
        issuerAddress,
        issuerIdentitySource: 'system',
        businessType,
        sumWithoutVat,
        paymentMethod: null,
      },
      linesData: lines,
      paymentData: payments,
    };

    // Generate both PDFs (same path as createDoc step 7)
    const originalPdfBlob = await this.generatePDF(data, 'createDoc');
    const originalBuffer = Buffer.from(originalPdfBlob as any);

    const copyPdfBlob = await this.generatePDF(data, 'createDoc', true);
    const copyBuffer = Buffer.from(copyPdfBlob as any);

    // Upload both to Firebase (same path as createDoc step 8)
    const docFileName = `${doc.docType}_${doc.docNumber}`;
    const originalPath = await this.uploadToFirebase(
      originalBuffer,
      doc.issuerBusinessNumber,
      doc.generalDocIndex,
      doc.docType,
      docFileName,
      'original',
      customerFirebaseId,
    );
    const copyPath = await this.uploadToFirebase(
      copyBuffer,
      doc.issuerBusinessNumber,
      doc.generalDocIndex,
      doc.docType,
      docFileName,
      'copy',
      customerFirebaseId,
    );

    // Update Documents.file and Documents.copyFile (same as createDoc step 9)
    doc.file = originalPath;
    doc.copyFile = copyPath;
    await this.documentsRepo.save(doc);

    return {
      originalPath,
      copyPath,
      originalBuffer,
      recipientEmail: doc.recipientEmail ?? null,
      recipientName: doc.recipientName,
      docNumber: doc.docNumber,
    };
  }

  /**
   * Downloads the original PDF for a billing receipt from Firebase Storage and
   * returns it together with the document fields needed to compose an email.
   * Throws if the document has no file path (finalizeBillingReceipt not yet run).
   */
  /**
   * True when a billing-receipt document actually exists AND has a downloadable
   * file path. Lets callers verify availability BEFORE calling
   * getBillingReceiptPdf, so a missing/incomplete document is reported as a
   * clean 404 instead of surfacing as an unhandled EntityNotFoundError.
   */
  async isBillingReceiptDownloadable(docId: number): Promise<boolean> {
    const doc = await this.documentsRepo.findOne({
      where: { id: docId },
      select: ['id', 'file'],
    });
    return !!doc && !!doc.file && String(doc.file).trim() !== '';
  }

  /**
   * Returns the subset of the given billing-receipt document ids that are
   * actually downloadable — the Documents row exists AND has a non-empty file
   * path. Used by the payment-history endpoint to report a truthful
   * `receiptAvailable` without relying on exceptions for control flow.
   */
  async findDownloadableBillingReceiptDocIds(docIds: number[]): Promise<Set<number>> {
    if (docIds.length === 0) return new Set<number>();
    const docs = await this.documentsRepo.find({
      where: { id: In(docIds) },
      select: ['id', 'file'],
    });
    return new Set<number>(
      docs.filter(d => !!d.file && String(d.file).trim() !== '').map(d => d.id),
    );
  }

  async getBillingReceiptPdf(docId: number): Promise<{
    buffer: Buffer;
    recipientEmail: string | null;
    recipientName: string;
    docNumber: string;
    docType: string;
    generalDocIndex: string;
  }> {
    const doc = await this.documentsRepo.findOneOrFail({ where: { id: docId } });
    if (!doc.file) {
      throw new Error(
        `Billing receipt docId=${docId} has no PDF path — finalizeBillingReceipt may not have completed`,
      );
    }
    const buffer = await this.downloadFromFirebase(doc.file);
    return {
      buffer,
      recipientEmail: doc.recipientEmail ?? null,
      recipientName: doc.recipientName,
      docNumber: doc.docNumber,
      docType: doc.docType,
      generalDocIndex: doc.generalDocIndex,
    };
  }

  /**
   * The receipt already issued for a canonical billing attempt, if any. Used to
   * make receipt (and its atomically-created journal entry) creation
   * idempotent: createDoc persists header, lines, payments and the journal
   * entry in ONE transaction, so a row here implies the journal work exists.
   */
  async findBillingReceiptByAttemptId(
    billingAttemptId: number,
  ): Promise<{ receiptDocId: number; docNumber: string; generalDocIndex: string } | null> {
    const doc = await this.documentsRepo.findOne({
      where: { billingAttemptId },
      select: ['id', 'docNumber', 'generalDocIndex'],
    });
    return doc
      ? { receiptDocId: doc.id, docNumber: doc.docNumber, generalDocIndex: doc.generalDocIndex }
      : null;
  }

  /** Same numbering/journal transaction as billing receipts; provenance is UNIQUE.
   * Amounts are the refund's frozen allocation of the original VAT, never today's price/rate. */
  async createBillingSystemCredit(params: {
    issuer: { systemUserId: string; issuerBusinessNumber: string; issuerBusinessType: BusinessType };
    sourceDocId: number; billingAttemptId: number; amountAgorot: number;
    amountBeforeVatAgorot: number; vatAmountAgorot: number; reason: string;
  }): Promise<{ receiptDocId: number; docNumber: string; generalDocIndex: string }> {
    const existing = await this.findBillingReceiptByAttemptId(params.billingAttemptId);
    if (existing) return existing;
    const source = await this.documentsRepo.findOneByOrFail({ id: params.sourceDocId });
    if (source.issuerBusinessNumber !== params.issuer.issuerBusinessNumber ||
      source.docType !== DocumentType.TAX_INVOICE_RECEIPT || source.currency !== Currency.ILS ||
      ![params.amountAgorot, params.amountBeforeVatAgorot, params.vatAmountAgorot].every(Number.isSafeInteger) ||
      params.amountAgorot <= 0 || params.amountBeforeVatAgorot < 0 || params.vatAmountAgorot < 0 ||
      params.amountBeforeVatAgorot + params.vatAmountAgorot !== params.amountAgorot) {
      throw new BadRequestException('Invalid billing credit source or amounts');
    }
    const { issuer } = params;
    const docType = DocumentType.CREDIT_INVOICE;
    const { docIndex, isInitial } = await this.getCurrentIndexes(issuer.systemUserId, docType, issuer.issuerBusinessNumber);
    const amount = params.amountAgorot / 100, net = params.amountBeforeVatAgorot / 100, vat = params.vatAmountAgorot / 100;
    try {
      const result = await this.createDoc({ docData: {
        issuerBusinessNumber: issuer.issuerBusinessNumber, businessType: issuer.issuerBusinessType,
        docType, docNumber: String(isInitial ? DEFAULT_INITIAL_DOC_INDEX[docType] : docIndex),
        docVatRate: Number(source.docVatRate), currency: source.currency,
        sumBefDisBefVat: net, disSum: 0, sumAftDisBefVAT: net, vatSum: vat, sumAftDisWithVAT: amount,
        withholdingTaxAmount: 0, recipientName: source.recipientName, recipientEmail: source.recipientEmail,
        recipientId: source.recipientId, docDate: new Date(),
        parentDocType: source.docType, parentDocNumber: source.docNumber,
        docSubtitle: `זיכוי עבור מסמך ${source.docNumber}`, docDescription: params.reason,
        billingAttemptId: params.billingAttemptId,
      }, linesData: [{ issuerBusinessNumber: issuer.issuerBusinessNumber, docType,
        lineNumber: '1', transType: '3', description: `זיכוי מנוי KeepInTax — מסמך ${source.docNumber}`,
        unitType: UnitOfMeasure.UNIT, unitQuantity: 1, sumBefVatPerUnit: net, disBefVatPerLine: 0,
        sumAftDisBefVatPerLine: net, vatOpts: VatOptions.EXCLUDE, vatRate: Number(source.docVatRate), vatPerLine: vat,
      }], paymentData: [{ issuerBusinessNumber: issuer.issuerBusinessNumber, paymentLineNumber: '1',
        paymentMethod: 'CREDIT_CARD', paymentDate: new Date(), paymentAmount: amount }] }, issuer.systemUserId, false);
      return { receiptDocId: result.id, docNumber: result.docNumber, generalDocIndex: result.generalDocIndex };
    } catch (error) {
      // A concurrent creator may have won the document key. Its entire document/
      // numbering/journal transaction committed, so reuse it after our rollback.
      const winner = await this.findBillingReceiptByAttemptId(params.billingAttemptId);
      if (winner) return winner;
      throw error;
    }
  }

  /**
   * Creates a billing receipt for a KeepInTax subscription payment through the
   * same createDoc() flow used by manual document creation — so it gets a
   * journal entry too. PDF generation/Firebase upload are still deferred to
   * finalizeBillingReceipt() (generatePdf=false here), same as before.
   * Issuer details come from the caller — no Business entity lookup required.
   * Returns the DB document id, doc number, and general doc index for storage
   * on the corresponding PAYMENT_SUCCESS billing_event row.
   */
  async createBillingSystemReceipt(params: {
    systemUserId: string;
    issuerBusinessNumber: string;
    issuerBusinessType: BusinessType;
    recipientName: string;
    recipientEmail: string | null;
    amountBeforeVatAgorot: number;
    vatAmountAgorot: number;
    amountIncludingVatAgorot: number;
    planName: string;
    periodStart: Date;
    periodEnd: Date;
    docDate: Date;
    /**
     * Canonical billing attempt this receipt belongs to. Stored on the
     * existing UNIQUE documents.billing_attempt_id provenance column, so a
     * retry can never issue a second document/journal entry for one attempt.
     */
    billingAttemptId?: number | null;
    periods?: Array<{
      planName: string; periodStart: Date; periodEnd: Date;
      amountBeforeVatAgorot: number; vatAmountAgorot: number; amountIncludingVatAgorot: number;
    }>;
  }): Promise<{ receiptDocId: number; docNumber: string; generalDocIndex: string }> {
    const {
      systemUserId, issuerBusinessNumber, issuerBusinessType,
      recipientName, recipientEmail,
      amountBeforeVatAgorot, vatAmountAgorot, amountIncludingVatAgorot,
      planName, periodStart, periodEnd, docDate, billingAttemptId,
    } = params;
    const initialReceiptIndex = DEFAULT_INITIAL_DOC_INDEX[DocumentType.TAX_INVOICE_RECEIPT];

    const formattedPeriodStart = this.formatDateDotDDMMYYYY(periodStart);
    const formattedPeriodEnd = this.formatDateDotDDMMYYYY(periodEnd);
    const lineDescription =
      `מנוי KeepInTax - תוכנית ${planName}\n` +
      `תקופת שירות: ${formattedPeriodStart} עד ${formattedPeriodEnd}`;

    const amountBeforeVatShekels = +(amountBeforeVatAgorot / 100).toFixed(2);
    const vatAmountShekels = +(vatAmountAgorot / 100).toFixed(2);
    const amountIncludingVatShekels = +(amountIncludingVatAgorot / 100).toFixed(2);

    // Peek the next TAX_INVOICE_RECEIPT number — createDoc() expects the
    // caller to already know it (it only syncs the counter, same contract
    // the manual create-document flow relies on via this same helper).
    // First-ever receipt for this business uses the same standard starting
    // number any business gets for this docType (DEFAULT_INITIAL_DOC_INDEX) —
    // not a business-specific override. This is a lock-free peek: createDoc()
    // takes the real pessimistic_write lock and reserves the actual number,
    // so a stale peek here is harmless (see createDoc's docNumber comment).
    const { docIndex, isInitial } = await this.getCurrentIndexes(
      systemUserId, DocumentType.TAX_INVOICE_RECEIPT, issuerBusinessNumber,
    );
    const docNumber = String(isInitial ? initialReceiptIndex : docIndex);

    const docData = {
      issuerBusinessNumber,
      businessType: issuerBusinessType,
      docType: DocumentType.TAX_INVOICE_RECEIPT,
      docNumber,
      docVatRate: 18,
      currency: Currency.ILS,
      sumBefDisBefVat: amountBeforeVatShekels,
      disSum: 0,
      sumAftDisBefVAT: amountBeforeVatShekels,
      vatSum: vatAmountShekels,
      sumAftDisWithVAT: amountIncludingVatShekels,
      withholdingTaxAmount: 0,
      recipientName,
      recipientEmail,
      docDate,
      ...(billingAttemptId != null ? { billingAttemptId } : {}),
    };

    const periods = params.periods ?? [{ planName, periodStart, periodEnd,
      amountBeforeVatAgorot, vatAmountAgorot, amountIncludingVatAgorot }];
    if (!periods.length || periods.some(period =>
      !Number.isInteger(period.amountBeforeVatAgorot) || !Number.isInteger(period.vatAmountAgorot) ||
      !Number.isInteger(period.amountIncludingVatAgorot) || period.amountBeforeVatAgorot < 0 ||
      period.vatAmountAgorot < 0 || period.amountBeforeVatAgorot + period.vatAmountAgorot !== period.amountIncludingVatAgorot) ||
      periods.reduce((sum, period) => sum + period.amountBeforeVatAgorot, 0) !== amountBeforeVatAgorot ||
      periods.reduce((sum, period) => sum + period.vatAmountAgorot, 0) !== vatAmountAgorot ||
      periods.reduce((sum, period) => sum + period.amountIncludingVatAgorot, 0) !== amountIncludingVatAgorot) {
      throw new Error('Billing receipt period totals do not match captured payment');
    }
    const linesData = periods.map((period, index) => ({
      issuerBusinessNumber,
      docType: DocumentType.TAX_INVOICE_RECEIPT,
      lineNumber: String(index + 1),
      transType: '3',
      description: `מנוי KeepInTax - תוכנית ${period.planName}\nתקופת שירות: ${this.formatDateDotDDMMYYYY(period.periodStart)} עד ${this.formatDateDotDDMMYYYY(period.periodEnd)}`,
      unitType: UnitOfMeasure.UNIT,
      unitQuantity: 1,
      sumBefVatPerUnit: period.amountBeforeVatAgorot / 100,
      disBefVatPerLine: 0,
      sumAftDisBefVatPerLine: period.amountBeforeVatAgorot / 100,
      vatOpts: VatOptions.EXCLUDE,
      vatRate: 18,
      vatPerLine: period.vatAmountAgorot / 100,
    }));

    // VAT-inclusive total — what was actually charged.
    const paymentData = [{
      issuerBusinessNumber,
      paymentLineNumber: '1',
      paymentMethod: 'CREDIT_CARD',
      paymentDate: docDate,
      paymentAmount: amountIncludingVatShekels,
    }];

    const result = await this.createDoc(
      { docData, linesData, paymentData },
      systemUserId,
      /* generatePdf */ false,
    );

    return {
      receiptDocId: result.id,
      docNumber: result.docNumber,
      generalDocIndex: result.generalDocIndex,
    };
  }

  // Save draft before SHAAM redirect
  async saveDraft(userId: string, data: any): Promise<Documents> {
    console.log('=== SAVING DRAFT TO DATABASE ===');
    console.log('User ID:', userId);
    console.log('Business Number (issuerBusinessNumber):', data.docData.issuerBusinessNumber);
    console.log('Document Type:', data.docData.docType);
    console.log('Lines Count:', data.linesData?.length || 0);
    console.log('Payments Count:', data.paymentData?.length || 0);

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      // 1. Delete existing draft for this user/business/docType
      console.log('Deleting existing draft if exists...');
      await this.deleteDraft(userId, data.docData.issuerBusinessNumber, data.docData.docType, queryRunner.manager);

      // 2. Generate temporary generalDocIndex for draft (not incrementing real index)
      // Use a short hash based on timestamp to fit in varchar(7)
      // Format: D + last 6 digits of timestamp (e.g., D123456)
      const timestamp = Date.now();
      const shortHash = timestamp % 1000000; // Last 6 digits
      const draftGeneralDocIndex = `D${String(shortHash).padStart(6, '0')}`;
      data.docData.generalDocIndex = draftGeneralDocIndex;
      console.log('Generated draft generalDocIndex:', draftGeneralDocIndex, '(from timestamp:', timestamp, ')');

      // Update lines and payments with draft index
      if (data.linesData && Array.isArray(data.linesData)) {
        data.linesData.forEach(line => {
          line.generalDocIndex = draftGeneralDocIndex;
        });
      }
      if (data.paymentData && Array.isArray(data.paymentData)) {
        data.paymentData.forEach(payment => {
          payment.generalDocIndex = draftGeneralDocIndex;
        });
      }

      // 3. Set docStatus to DRAFT
      data.docData.docStatus = DocumentStatusType.DRAFT;

      // 4. Set docNumber to temporary value (not incrementing real index)
      if (!data.docData.docNumber || data.docData.docNumber === '') {
        data.docData.docNumber = 'DRAFT';
      }

      // 5. Save document with DRAFT status
      console.log('Saving draft document to database...');
      const draftDoc = await this.saveDocInfo(userId, data.docData, queryRunner.manager);
      if (!draftDoc) {
        throw new HttpException('Error saving draft document', HttpStatus.INTERNAL_SERVER_ERROR);
      }
      console.log('✅ Draft document saved with ID:', draftDoc.id);

      // 6. Save lines
      if (data.linesData && data.linesData.length > 0) {
        console.log('Saving draft lines to database...');
        await this.saveLinesInfo(userId, data.linesData, queryRunner.manager);
        console.log(`✅ Saved ${data.linesData.length} lines`);
      }

      // 7. Save payments
      if (data.paymentData && data.paymentData.length > 0) {
        console.log('Saving draft payments to database...');
        await this.savePaymentsInfo(userId, data.paymentData, queryRunner.manager);
        console.log(`✅ Saved ${data.paymentData.length} payments`);
      }

      await queryRunner.commitTransaction();
      console.log('=== DRAFT SAVED SUCCESSFULLY ===');
      return draftDoc;

    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  // Load draft after returning from SHAAM
  async loadDraft(userId: string, issuerBusinessNumber: string, docType: DocumentType): Promise<any | null> {
    console.log('=== LOADING DRAFT FROM DATABASE ===');
    console.log('Business Number:', issuerBusinessNumber);
    console.log('Document Type:', docType);
    console.log('User ID:', userId);

    try {
      // Find draft document
      console.log('Querying database for draft document...');
      const draftDoc = await this.documentsRepo.findOne({
        where: {
          issuerBusinessNumber,
          docType,
          docStatus: DocumentStatusType.DRAFT,
        },
        order: { id: 'DESC' }
      });

      if (!draftDoc) {
        console.log('❌ No draft found in database');
        return null;
      }

      console.log('✅ Draft document found with ID:', draftDoc.id);
      console.log('Draft generalDocIndex:', draftDoc.generalDocIndex);

      // Get lines and payments
      console.log('Querying database for draft lines...');
      const lines = await this.docLinesRepo.find({
        where: {
          issuerBusinessNumber,
          generalDocIndex: draftDoc.generalDocIndex,
          docType
        }
      });
      console.log(`✅ Found ${lines.length} lines`);

      console.log('Querying database for draft payments...');
      const payments = await this.docPaymentsRepo.find({
        where: {
          issuerBusinessNumber,
          generalDocIndex: draftDoc.generalDocIndex
        }
      });
      console.log(`✅ Found ${payments.length} payments`);

      console.log('=== DRAFT LOADED SUCCESSFULLY ===');
      return {
        docData: draftDoc,
        linesData: lines,
        paymentData: payments
      };
    } catch (error) {
      console.error('❌ Error loading draft:', error);
      return null;
    }
  }

  // Delete draft (called before saving new draft or after creating document)
  async deleteDraft(
    userId: string,
    issuerBusinessNumber: string,
    docType: DocumentType,
    manager?: EntityManager,
    suppressErrors: boolean = true,
  ): Promise<void> {
    try {
      const repo = manager
        ? manager.getRepository(Documents)
        : this.documentsRepo;

      // Find all drafts for this business/docType
      const drafts = await repo.find({
        where: {
          issuerBusinessNumber,
          docType,
          docStatus: DocumentStatusType.DRAFT
        }
      });

      if (drafts.length === 0) {
        return;
      }

      // Get all generalDocIndexes of drafts
      const draftIndexes = drafts.map(d => d.generalDocIndex).filter(Boolean);

      if (draftIndexes.length === 0) {
        return;
      }

      // Delete lines
      const linesRepo = manager
        ? manager.getRepository(DocLines)
        : this.docLinesRepo;
      await linesRepo.delete({
        issuerBusinessNumber,
        generalDocIndex: In(draftIndexes),
        docType
      });

      // Delete payments
      const paymentsRepo = manager
        ? manager.getRepository(DocPayments)
        : this.docPaymentsRepo;
      await paymentsRepo.delete({
        issuerBusinessNumber,
        generalDocIndex: In(draftIndexes)
      });

      // Delete documents
      await repo.delete({
        issuerBusinessNumber,
        docType,
        docStatus: DocumentStatusType.DRAFT
      });
    } catch (error) {
      console.error('Error deleting draft:', error);
      if (!suppressErrors) throw error;
      // Best-effort callers may continue even if draft cleanup fails.
    }
  }

  async generateMultipleDocs(userId: string): Promise<any[]> {

    const docs = [];

    // Ensure settings exist before starting
    // Use the same issuer business number used in generateDocData()
    const issuerBusinessNumber = '204245724';
    await this.ensureDocumentSettingsExist(userId, issuerBusinessNumber);

    const docCounters: Record<string, number> = {
      RECEIPT: 1000,
      TAX_INVOICE: 2000,
      TAX_INVOICE_RECEIPT: 3000,
      TRANSACTION_INVOICE: 4000,
      CREDIT_INVOICE: 5000,
    };

    for (let i = 0; i < 500; i++) {
      const data = this.generateDocData(i, docCounters);
      try {
        const pdfBlob = await this.createDoc(data, userId, false);
        docs.push(pdfBlob);
        console.log(`[${new Date().toLocaleTimeString()}] Document ${i + 1} created successfully. Total so far: ${docs.length}`);
      } catch (error) {
        console.error(`Error generating document ${i + 1}`, error);
      }
    }

    return docs;
  }


  async ensureDocumentSettingsExist(userId: string, issuerBusinessNumber: string): Promise<void> {

    const docTypes: DocumentType[] = [
      DocumentType.RECEIPT,
      DocumentType.TAX_INVOICE,
      DocumentType.TAX_INVOICE_RECEIPT,
      DocumentType.TRANSACTION_INVOICE,
      DocumentType.CREDIT_INVOICE,
      DocumentType.PRICE_QUOTE,
      DocumentType.WORK_ORDER,
      DocumentType.GENERAL,
      DocumentType.JOURNAL_ENTRY,
    ];

    for (const docType of docTypes) {
      const whereClause = { userId, issuerBusinessNumber, docType };

      const existing = await this.settingDocuments.findOne({ where: whereClause });

      if (!existing) {
        const payload: any = {
          userId,
          issuerBusinessNumber,
          docType,
          initialIndex: DEFAULT_INITIAL_DOC_INDEX[docType],
          currentIndex: DEFAULT_INITIAL_DOC_INDEX[docType],
        };
        await this.settingDocuments.save(payload);
      }
    }
  }


  generateDocData(index: number, docCounters: Record<string, number>): any {

    const docTypes: DocumentType[] = [
      DocumentType.RECEIPT,
      DocumentType.TAX_INVOICE,
      DocumentType.TAX_INVOICE_RECEIPT,
      DocumentType.TRANSACTION_INVOICE,
      DocumentType.CREDIT_INVOICE,
    ];

    // Randomly select a docType
    const docType = docTypes[Math.floor(Math.random() * docTypes.length)];

    // Increment the counter for the specific docType
    const docNumber = (docCounters[docType]++).toString();

    // General document index (always incrementing by all docs)
    const generalDocIndex = (1000000 + index).toString();

    // Random description
    const descriptions = ['בדיקה אוטומטית', 'מסמך בדיקה', 'בדיקה מספרית', 'בדיקה מהירה', 'בדיקה אקראית'];
    const randomDescription = descriptions[Math.floor(Math.random() * descriptions.length)];

    // Random recipient names
    const recipientNames = ['אבי אוחיון', 'נועה כהן', 'רועי לוי', 'טל שרון', 'דנה יעקב', 'אורן מזרחי', 'יובל בן דוד', 'מיכל ישראלי', 'עדי פרידמן', 'איתי ברקוביץ'];
    const randomRecipient = recipientNames[Math.floor(Math.random() * recipientNames.length)];

    // Random sum (before VAT)
    const possibleSums = [100, 1000, 500, 750, 2500, 300, 400];
    const sumBefDisBefVat = possibleSums[Math.floor(Math.random() * possibleSums.length)];
    const vatRate = 18;
    // Calculate dependent sums
    const disSum = 0;
    const sumAftDisBefVat = sumBefDisBefVat - disSum;
    const vatSum = (sumAftDisBefVat * vatRate) / 100;
    const sumAftDisWithVat = sumAftDisBefVat + vatSum;

    // const docDate = new Date(2025, 9, 3).toISOString().split('T')[0]; // 2025-04-18
    const docDate = new Date(
      new Date(2025, 7, 1).getTime() + Math.random() * (new Date(2025, 8, 30).getTime() - new Date(2025, 7, 1).getTime())
    ).toISOString().split('T')[0];

    return {
      docData: {
        issuerBusinessNumber: '204245724',
        issuerName: 'אוריה הראל אדריכלות',
        issuerAddress: null,
        issuerPhone: '0545401296',
        issuerEmail: 'harelazar@gmail.com',
        recipientName: randomRecipient,
        recipientId: null,
        recipientStreet: null,
        recipientHomeNumber: null,
        recipientCity: null,
        recipientPostalCode: null,
        recipientState: null,
        recipientStateCode: null,
        recipientPhone: null,
        recipientEmail: null,
        docType: docType,
        hebrewNameDoc: '',
        generalDocIndex: generalDocIndex,
        docDescription: randomDescription,
        docNumber: docNumber,
        docVatRate: 18,
        transType: 3,
        amountForeign: 0,
        currency: 'ILS',
        sumBefDisBefVat: sumBefDisBefVat,
        disSum: 0,
        sumAftDisBefVAT: sumAftDisBefVat,
        vatSum: vatSum,
        sumAftDisWithVAT: sumAftDisWithVat,
        withholdingTaxAmount: 0,
        docDate: docDate,
        issueDate: docDate,
        customerKey: null,
        matchField: null,
        isCancelled: false,
        branchCode: null,
        operationPerformer: null,
        parentDocType: null,
        parentDocNumber: null,
        parentBranchCode: null
      },
      linesData: [
        {
          issuerBusinessNumber: '204245724',
          generalDocIndex: generalDocIndex,
          docType: docType,
          lineNumber: '1',
          description: 'דוגמה',
          unitQuantity: 1,
          vatOpts: 'EXCLUDE',
          vatRate: 18,
          sum: sumBefDisBefVat,
          discount: disSum,
          sumBefVatPerUnit: sumBefDisBefVat,
          disBefVatPerLine: disSum,
          sumAftDisBefVatPerLine: sumAftDisBefVat,
          vatPerLine: vatSum,
          sumAftDisWithVat: sumAftDisWithVat,
          unitType: 1,
          transType: '3',
        }
      ],
      paymentData: [DocumentType.RECEIPT, DocumentType.TAX_INVOICE_RECEIPT].includes(docType) ? [
        {
          issuerBusinessNumber: '204245724',
          generalDocIndex: generalDocIndex,
          paymentLineNumber: 1,
          paymentDate: docDate,
          bankName: 'LEUMI',
          branchNumber: null,
          accountNumber: null,
          paymentAmount: sumAftDisWithVat,
          paymentMethod: 'BANK_TRANSFER',
          hebrewBankName: 'לאומי',
          bankNumber: '10'
        }
      ] : []
    };
  }


  private formatDateToDDMMYYYY(dateInput: string | Date): string {
    const date = new Date(dateInput);
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0'); // months are zero-based
    const year = date.getFullYear();
    return `${day}-${month}-${year}`;
  }

  /**
   * Used for the subscription service-period text in billing receipt line items.
   * Uses "." separators instead of "/" because the generated CardCom PDF mixes
   * this Hebrew RTL text with the date, and "/" triggers bidi reordering that
   * scrambles the digits (e.g. "24/07/2026" rendering as "62026/07/2").
   */
  private formatDateDotDDMMYYYY(dateInput: string | Date): string {
    const date = new Date(dateInput);
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = date.getFullYear();
    return `${day}.${month}.${year}`;
  }

  /**
   * Update document status
   */
  async updateDocStatus(
    issuerBusinessNumber: string,
    docNumber: string,
    docType: DocumentType,
    status: DocumentStatusType
  ): Promise<{ success: boolean; message: string }> {
    const doc = await this.documentsRepo.findOne({
      where: {
        issuerBusinessNumber,
        docNumber,
        docType,
      },
    });

    if (!doc) {
      throw new NotFoundException('Document not found');
    }

    doc.docStatus = status;
    await this.documentsRepo.save(doc);

    return {
      success: true,
      message: 'Document status updated successfully',
    };
  }


  // =====================================================================
  // Drive-folder sync + Claude OCR extraction
  // (separate domain from the invoice-issuing logic above; consider splitting
  // out into its own service if this grows beyond a few methods.)
  // =====================================================================

  /**
   * Walk the business's `inbox/` folder, OCR every file we haven't seen
   * before, and move successfully-processed files to `processed/`. Files
   * that fail OCR get an `error` row and stay in `inbox/` so the user (or
   * a retry) can see them. The inbox/processed sub-folders are provisioned
   * lazily via UsersService.provisionDriveStructure — backfilled if missing.
   *
   * Called from the VAT/P&L report-page pre-flight. Idempotent: re-running
   * after a successful pass is a cheap "list files, find nothing new" no-op.
   *
   * @returns counters scoped to this run (total = files seen in inbox now;
   *          NOT a cumulative count of all-time-processed files).
   */
  async findPendingDocumentsForOnboarding(owner: string, businessNumber: string): Promise<void> {
    const operations = await Promise.allSettled([
      this.processInboxForUser(owner, businessNumber),
      this.tryMatchReadyDocuments(owner, businessNumber),
    ]);
    for (const operation of operations) {
      if (operation.status === 'rejected') {
        this.logger.warn('Could not scan the onboarding Drive inbox', operation.reason);
      }
    }
  }

  private async tryMatchReadyDocuments(owner: string, businessNumber: string, driveFileId?: string,jobId?:string): Promise<void> {
    try {
      const linked=await this.queuedMatching?.matchPendingDocuments(owner, { businessNumber, ...(driveFileId ? { driveFileId } : {}) });
      this.logger?.debug?.(JSON.stringify({event:'document_match',jobId,enabled:!!this.queuedMatching,linked}));
    } catch {
      this.logger.warn(JSON.stringify({event:'document_match_failed',jobId}));
    }
  }

  async processInboxForUser(
    firebaseId: string,
    businessNumber: string,
  ): Promise<InboxProcessingResult> {
    if (!businessNumber) {
      throw new BadRequestException('businessNumber is required');
    }

    // A named MySQL lock occupies one pool connection while OCR is active.
    // Keep enough connections free for the OCR pipeline's normal repository
    // queries even when Cloud Run accepts many requests concurrently.
    await this.acquireInboxOcrSlot();
    try {
      return await this.processInboxWithDistributedLock(firebaseId, businessNumber);
    } finally {
      this.releaseInboxOcrSlot();
    }
  }

  private async processInboxWithDistributedLock(
    firebaseId: string,
    businessNumber: string,
  ): Promise<InboxProcessingResult> {

    // MySQL advisory locks make the OCR scan single-flight across every
    // Cloud Run instance. The lock lives on this dedicated connection for
    // the duration of the HTTP request and is automatically released if the
    // instance/connection disappears.
    const lockName = this.inboxProcessingLockName(firebaseId, businessNumber);
    const lockRunner = this.dataSource.createQueryRunner();
    await lockRunner.connect();
    let acquired = false;
    try {
      const rows = await lockRunner.query(
        'SELECT GET_LOCK(?, 0) AS acquired',
        [lockName],
      );
      acquired = Number(rows?.[0]?.acquired) === 1;
      if (!acquired) {
        return {
          processed: 0,
          failed: 0,
          skipped: 0,
          duplicates: 0,
          restored: 0,
          total: 0,
          inboxFolderId: '',
          processedFolderId: '',
          alreadyProcessing: true,
        };
      }

      const result = await this.processInboxForUserUnlocked(
        firebaseId,
        businessNumber,
      );
      return { ...result, alreadyProcessing: false };
    } finally {
      if (acquired) {
        try {
          await lockRunner.query('SELECT RELEASE_LOCK(?)', [lockName]);
        } catch (error: any) {
          this.logger.warn(
            `Failed to release inbox OCR lock for biz=${businessNumber}: ${error?.message ?? error}`,
          );
        }
      }
      await lockRunner.release();
    }
  }
  async getInboxProcessingStatus(firebaseId:string,businessNumber:string):Promise<{pendingDocuments:number;processing:boolean}>{
    await this.assertBusinessOwnership(firebaseId,businessNumber);
    const jobs=await this.queueStore().pendingForBusiness(firebaseId,businessNumber);
    const active=jobs.filter(j=>['UPLOADING','READY','PREPARING','IN_FLIGHT','RESULT_SAVED','COMPLETING'].includes(j.state));
    return {pendingDocuments:active.length,processing:active.length>0};
  }


  private inboxProcessingLockName(
    firebaseId: string,
    businessNumber: string,
  ): string {
    const digest = createHash('sha256')
      .update(`${firebaseId}\0${businessNumber}`)
      .digest('hex');
    return `inbox-ocr:${digest.slice(0, 48)}`;
  }

  private async acquireInboxOcrSlot(): Promise<void> {
    if (this.activeInboxOcr < this.maxConcurrentInboxOcr) {
      this.activeInboxOcr += 1;
      return;
    }
    await new Promise<void>(resolve => this.inboxOcrWaiters.push(resolve));
  }

  private releaseInboxOcrSlot(): void {
    const next = this.inboxOcrWaiters.shift();
    if (next) {
      // Transfer the released slot directly to the oldest waiting request.
      next();
      return;
    }
    this.activeInboxOcr = Math.max(0, this.activeInboxOcr - 1);
  }
  /** Discover and register durable work only. No provider call is allowed in an INBOX sweep. */
  private async processInboxForUserUnlocked(
    firebaseId: string,
    businessNumber: string,
  ): Promise<{
    processed: number;
    queued: number;
    failed: number;
    skipped: number;
    duplicates: number;
    restored: number;
    total: number;
    inboxFolderId: string;
    processedFolderId: string;
  }> {
    const user = await this.userRepo.findOne({ where: { firebaseId } });
    if (!user) throw new NotFoundException(`User not found for firebaseId`);

    // Ensure the sub-folder ids exist on the business row (backfills the
    // inbox/processed sub-folders for businesses created pre-refactor).
    const business = await this.ensureBusinessAndSubFolders(user, businessNumber);

    const inboxFolderId = business.driveInboxFolderId!;
    const processedFolderId = business.driveProcessedFolderId!;

    const listedFiles = await this.googleDriveService.listFolderFiles(inboxFolderId);
    const managedIds = this.emailStore?.enabled()?await this.emailStore.managedFileIds(listedFiles.map(file=>file.id)):new Set<string>();
    const files=listedFiles.filter(file=>!managedIds.has(file.id));
    this.logger.log(
      `processInboxForUser: fid=${firebaseId.substring(0, 8)} biz=${businessNumber} ` +
      `inbox=${inboxFolderId} files=${files.length}`,
    );

    // Extraction and catalog loading belong to the shared worker.

    // Dedup: if a row already exists for this driveFileId with any status
    // OTHER than `error`, the file's been seen — skip it. Error rows are
    // retried so transient OCR failures can recover on the next pass.
    const existingRows = files.length
      ? await this.extractedDocRepo.find({
        where: { driveFileId: In(files.map(f => f.id)),userId:user.index,businessNumber },
      })
      : [];
    const existingByDriveId = new Map<string, ExtractedDocument[]>();
    for (const row of existingRows) {
      const list = existingByDriveId.get(row.driveFileId) ?? [];
      list.push(row);
      existingByDriveId.set(row.driveFileId, list);
    }

    // Preserve the original intake channel after the Drive inbox hands the
    // file to OCR. Drive is transport/storage here, not necessarily source.
    const importRows = files.length
      ? await this.importedDocumentRepo.find({
        where: {
          firebaseId,
          businessNumber,
          driveFileId: In(files.map(f => f.id)),
        },
      })
      : [];
    const sourceByDriveId = new Map(
      importRows.map(row => [
        row.driveFileId,
        this.recordSourceForImport(row.source),
      ]),
    );

    // Byte-identical dedup setup. A file re-uploaded to inbox gets a fresh
    // driveFileId, so the driveFileId check above can't see it — but its
    // md5Checksum matches a prior row. Look up which content hashes are
    // already represented by ANY live row for this business. Every status,
    // including PROCESSING, ERROR, and REJECTED, counts as handled: the same
    // bytes must never reach Claude again under a new Drive file id.
    // Map md5 → the original's driveFileId for the duplicate row's audit trail.
    const batchMd5s = Array.from(
      new Set(files.map(f => f.md5Checksum).filter((m): m is string => !!m)),
    );
    const priorMd5Rows = batchMd5s.length
      ? await this.extractedDocRepo.find({
        where: {
          userId: user.index,
          businessNumber,
          driveFileMd5: In(batchMd5s),
          deletedAt: IsNull(),
        },
      })
      : [];
    const handledMd5ToFileId = new Map<string, string>();
    for (const row of priorMd5Rows) {
      if (row.driveFileMd5 && !handledMd5ToFileId.has(row.driveFileMd5)) {
        handledMd5ToFileId.set(row.driveFileMd5, row.driveFileId);
      }
    }
    const deletedMd5Rows = batchMd5s.length
      ? await this.extractedDocRepo.find({
        where: {
          userId: user.index,
          businessNumber,
          driveFileMd5: In(batchMd5s),
          deletedAt: Not(IsNull()),
        },
      })
      : [];
    const deletedMd5ToRows = new Map<string, ExtractedDocument[]>();
    for (const row of deletedMd5Rows) {
      if (!row.driveFileMd5 || handledMd5ToFileId.has(row.driveFileMd5)) continue;
      if (!deletedMd5ToRows.has(row.driveFileMd5)) {
        deletedMd5ToRows.set(
          row.driveFileMd5,
          deletedMd5Rows.filter(candidate => candidate.driveFileId === row.driveFileId),
        );
      }
    }
    // md5s OCR'd successfully earlier in THIS batch, so two identical files
    // dropped together also dedup (first OCRs, the rest are rejected).
    const seenMd5InBatch = new Map<string, string>();

    let processed = 0;
    let queued = 0;
    let failed = 0;
    let skipped = 0;
    let duplicates = 0;
    let restored = 0;

    for (const file of files) {
      const recordSource = sourceByDriveId.get(file.id) ?? RecordSource.DRIVE;
      const priorRows = existingByDriveId.get(file.id) ?? [];
      const activePriorRows = priorRows.filter(row => row.deletedAt == null);
      const deletedPriorRows = priorRows.filter(row => row.deletedAt != null);
      // Any live row is a durable record that OCR was already claimed for this
      // Drive file. This includes PROCESSING (the process may have died during
      // Claude), ERROR (the provider/parser failed), and every terminal/success
      // state. Never delete the row and retry: at-most-once is more important
      // than automatic recovery from an ambiguous paid-provider outcome.
      const alreadyHandled = activePriorRows.length > 0;
      if (alreadyHandled) {
        skipped++;
        await this.safelyMoveToProcessed(file.id, inboxFolderId, processedFolderId);
        continue;
      }

      if (deletedPriorRows.length > 0) {
        if (activePriorRows.length > 0) {
          await this.extractedDocRepo.remove(activePriorRows);
        }
        await this.restoreDeletedDocumentRows(deletedPriorRows);
        await this.safelyMoveToProcessed(file.id, inboxFolderId, processedFolderId);
        if (file.md5Checksum) {
          deletedMd5ToRows.delete(file.md5Checksum);
          handledMd5ToFileId.set(file.md5Checksum, file.id);
        }
        restored++;
        this.logger.log(`Restored soft-deleted document ${file.name} (id=${file.id})`);
        continue;
      }

      if (!this.documentProcessor.isSupportedMimeType(file.mimeType)) {
        this.logger.warn(
          `Skipping unsupported file ${file.name} (${file.mimeType})`,
        );
        skipped++;
        continue;
      }

      const uploadDate = file.createdTime ? new Date(file.createdTime) : null;

      // Byte-identical dedup. If this file's content hash already has a
      // non-error row (prior run) or was OCR'd earlier in this batch, it's
      // a re-upload of a document we already have. Skip OCR, record a
      // REJECTED "duplicate" row for the audit trail, and move it out of
      // inbox. Zero false-positive risk: identical bytes are always the
      // same document (a re-scan/photo never matches byte-for-byte).
      const md5 = file.md5Checksum;
      const originalFileId = md5
        ? (handledMd5ToFileId.get(md5) ?? seenMd5InBatch.get(md5))
        : undefined;
      if (originalFileId) {
        // Clear any stale error rows for this driveFileId first so the
        // rejected row is the only one we keep for this file.
        if (priorRows.length > 0) {
          await this.extractedDocRepo.remove(priorRows);
        }
        await this.saveDuplicateRow(
          user.index, businessNumber, file, uploadDate, originalFileId,
          recordSource,
        );
        await this.safelyMoveToProcessed(file.id, inboxFolderId, processedFolderId);
        duplicates++;
        this.logger.log(
          `Skipped duplicate ${file.name} (id=${file.id}) — same content hash as ${originalFileId}`,
        );
        continue;
      }

      const deletedOriginalRows = md5 ? deletedMd5ToRows.get(md5) : undefined;
      if (deletedOriginalRows?.length) {
        if (priorRows.length > 0) {
          await this.extractedDocRepo.remove(priorRows);
        }
        await this.restoreDeletedDocumentRows(deletedOriginalRows);
        await this.safelyMoveToProcessed(file.id, inboxFolderId, processedFolderId);
        if (md5) {
          deletedMd5ToRows.delete(md5);
          handledMd5ToFileId.set(md5, deletedOriginalRows[0].driveFileId);
        }
        restored++;
        this.logger.log(
          `Restored soft-deleted document for ${file.name} (id=${file.id}) ` +
          `from retained Drive file ${deletedOriginalRows[0].driveFileId}`,
        );
        continue;
      }

      try {
        const prior=importRows.find(row=>row.driveFileId===file.id);
        const buffer=await this.googleDriveService.downloadFile(file.id);
        if(this.protectedPdf?.enabled()&&file.mimeType==='application/pdf'&&(await this.protectedPdf.inspection.inspect(buffer)).kind==='password_required'){
          await this.protectedPdf.storeLocked({firebaseId,businessNumber,filename:file.name,content:buffer,source:prior?.source||DocumentImportSource.MANUAL_UPLOAD});
          skipped++;continue;
        }
        const hash=createHash('sha256').update(buffer).digest('hex');
        const job=await this.queueStore().enqueue({owner:firebaseId,business:businessNumber,purpose:'DOCUMENT',source:prior?.source||DocumentImportSource.MANUAL_UPLOAD,hash,filename:file.name,mimeType:file.mimeType,size:buffer.length,policy:'manual-extraction-v1',fileId:file.id,folderId:inboxFolderId},capacityProfile());
        if(file.md5Checksum)seenMd5InBatch.set(file.md5Checksum,file.id);
        if(job.state==='COMPLETED')duplicates++;else queued++;
      }catch{failed++;}

    }

    return {
      queued,
      processed,
      failed,
      skipped,
      duplicates,
      restored,
      total: files.length,
      inboxFolderId,
      processedFolderId,
    };
  }


  /** Best-effort move so a Drive throttle / 5xx doesn't undo a successful
   *  OCR. If the move fails we'll catch the orphaned file on the next inbox
   *  scan (the `alreadyHandled` branch retries the move). */
  private async persistExtractedRows(user:Pick<User,'index'>, businessNumber:string, file:{id:string;name:string;md5Checksum?:string}, uploadDate:Date|null, recordSource:RecordSource, ocrClaim:ExtractedDocument, invoices:any[], rawResponse:string, catalog:CatalogEntry[], repository=this.extractedDocRepo, existingRows:ExtractedDocument[]=[]) {
        const extractedRows: ExtractedDocument[] = [];
        for (let i = 0; i < invoices.length; i++) {
          const inv = invoices[i];
          const normalizedDocumentType = this.normalizeDocumentType(inv.document_type);
          const normalizedCurrency = this.normalizeCurrency(inv.currency);
          // FX conversion: stamp the ILS-normalized amount on non-ILS docs
          // so MatchingService can compare doc.ilsAmount against the tx
          // side's cache.ilsAmount in a single currency. ILS docs keep
          // both columns NULL (matcher's COALESCE falls back to doc.amount,
          // preserving the pre-migration behavior). FxRateService.getRate
          // is null-safe and BOI-cached, so this adds at most one cache
          // miss per (date, currency) pair across the whole OCR batch.
          const fxResolved =
            normalizedCurrency && normalizedCurrency !== 'ILS' && inv.amount != null && inv.date
              ? await this.fxRateService.getRate(new Date(inv.date), normalizedCurrency)
              : null;
          const ilsAmount =
            fxResolved != null && inv.amount != null
              ? Number((Number(inv.amount) * fxResolved).toFixed(2))
              : null;
          const values = {
              userId: user.index,
              businessNumber,
              driveFileId: file.id,
              driveFileName: file.name,
              driveFileMd5: file.md5Checksum,
              // The `month` column predates the inbox refactor. Keep it
              // populated from the OCR'd invoice date so legacy queries
              // that filter by month still work; fall back to the upload
              // month if Claude couldn't parse the date.
              month: this.deriveMonthFromExtraction(inv.date, uploadDate),
              subIndex: i,
              documentType: normalizedDocumentType,
              // D8 (Phase 4.3): routing kind + catalog FK stamped at insert
              // time — new docs no longer land with documentKind = NULL.
              documentKind: deriveDocumentKind(normalizedDocumentType),
              subCategoryId: this.matchCatalogSubCategoryId(catalog, inv.category, inv.sub_category),
              uploadDate,
              supplier: inv.supplier ?? null,
              supplierId: inv.supplier_id ?? null,
              date: inv.date ?? null,
              invoiceNumber: inv.invoice_number ?? null,
              allocationNumber: this.normalizeAllocationNumber(inv.allocation_number),
              amount: inv.amount != null ? String(inv.amount) : null,
              vat: inv.vat != null ? String(inv.vat) : null,
              vatTaxableBase: inv.vat_taxable_base != null ? String(inv.vat_taxable_base) : null,
              vatExemptAmount: inv.vat_exempt_amount != null ? String(inv.vat_exempt_amount) : null,
              amountBeforeVat:
                inv.amount_before_vat != null ? String(inv.amount_before_vat) : null,
              currency: normalizedCurrency,
              ilsAmount: ilsAmount != null ? String(ilsAmount) : null,
              fxRateToIls: fxResolved != null ? String(fxResolved) : null,
              category: inv.category ?? null,
              subCategory: inv.sub_category ?? null,
              taxPercent: inv.tax_percent != null ? String(inv.tax_percent) : null,
              vatPercent: inv.vat_percent != null ? String(inv.vat_percent) : null,
              isEquipment: typeof inv.is_equipment === 'boolean' ? inv.is_equipment : null,
              description: inv.description ?? null,
              status: ExtractedDocStatus.PENDING_REVIEW,
              source: recordSource,
              rawResponse: i === 0 ? rawResponse : null,
          };
          extractedRows.push(
            i === 0
              ? Object.assign(ocrClaim, values)
              : Object.assign(existingRows.find(row=>row.subIndex===i) || repository.create(values), values),
          );
        }
        await repository.save(extractedRows);
  }
  private queueStore():DocumentAiStore {
    if(!this.analysisQueue)throw new ConflictException('Shared document analysis queue unavailable');
    return this.analysisQueue;
  }
  private analysisReceipt(job:AnalysisJob):AnalysisReceipt {
    return {queued:true,jobId:job.id,state:job.state,driveFileId:job.drive_file_id,filename:job.filename};
  }
  private async analysisBusiness(owner:string,businessNumber:string){
    await this.assertBusinessOwnership(owner,businessNumber);
    const user=await this.userRepo.findOneBy({firebaseId:owner});
    if(!user)throw new NotFoundException('User not found');
    const business=await this.ensureBusinessAndSubFolders(user,businessNumber);
    return {user,business};
  }
  async queueBufferAnalysis(owner:string,businessNumber:string,bytes:Buffer,filename:string,mimeType:string,purpose:AnalysisPurpose,context:Record<string,any>={},actor=owner):Promise<AnalysisReceipt>{
    if(!this.documentProcessor.isSupportedMimeType(mimeType)||!bytes?.length||bytes.length>10*1024*1024)throw new BadRequestException('Unsupported document or size');
    const {business}=await this.analysisBusiness(owner,businessNumber),store=this.queueStore(),profile=capacityProfile();
    const hash=createHash('sha256').update(bytes).digest('hex');
    const safeName=(filename||'document').replace(/[\\/\x00-\x1f]/g,'-').slice(0,500);
    if(purpose!=='FORM_FILL'&&mimeType==='application/pdf'&&this.protectedPdf&&(await this.protectedPdf.inspection.inspect(bytes)).kind==='password_required'){
      const locked=await this.protectedPdf.storeLocked({firebaseId:owner,businessNumber,filename:safeName,content:bytes,source:DocumentImportSource.MANUAL_UPLOAD});
      const parents=await this.googleDriveService.getFolderParents(locked.driveFileId);
      const job=await store.enqueue({owner,business:businessNumber,actor,purpose,source:DocumentImportSource.MANUAL_UPLOAD,hash,filename:safeName,mimeType,size:bytes.length,policy:'manual-extraction-v1',context:{...context,protectedOriginal:true},contextKey:context.transactionId?(context.homeEvidenceOnly ? 'home:' : '')+String(context.transactionId):'',fileId:locked.driveFileId,folderId:parents[0]},profile);
      return this.analysisReceipt(await store.markPassword(job));
    }
    // Reuse only retained owned content; never resurrect a Gmail negative tombstone.
    const existing=await this.importedDocumentRepo.findOne({where:{firebaseId:owner,businessNumber,contentHash:hash}})||await store.canonicalFile(owner,businessNumber,hash);
    const reusable=!!existing?.driveFileId&&await this.isRetainedForQueue(existing.driveFileId);
    if(reusable&&purpose!=='FORM_FILL'){
      const {user}=await this.analysisBusiness(owner,businessNumber);
      const deleted=await this.extractedDocRepo.find({where:{userId:user.index,businessNumber,driveFileId:existing.driveFileId,deletedAt:Not(IsNull())}});
      if(deleted.length)await this.restoreDeletedDocumentRows(deleted);
    }
    const folder=reusable?existing.driveFolderId:purpose==='FORM_FILL'?await this.googleDriveService.ensureAnalysisTemporary(business.driveFolderId):await this.googleDriveService.ensureIntakeStaging(business.driveFolderId);
    let job=await store.enqueue({owner,business:businessNumber,actor,purpose,source:DocumentImportSource.MANUAL_UPLOAD,hash,filename:safeName,mimeType,size:bytes.length,policy:'manual-extraction-v1',context:{...context,temporaryUpload:purpose==='FORM_FILL'&&!reusable},contextKey:context.transactionId?(context.homeEvidenceOnly ? 'home:' : '')+String(context.transactionId):purpose==='FORM_FILL'?String(Math.floor(Date.now()/(24*3600000))):'',expiresAt:purpose==='FORM_FILL'?new Date(Date.now()+24*3600000):undefined,fileId:reusable?existing.driveFileId:undefined,folderId:reusable?folder:undefined},profile);
    if(job.state==='BLOCKED'&&job.error_code==='UPLOAD_NOT_FOUND_REUPLOAD_REQUIRED')job=await store.retryMissingUpload(job);
    if(job.state==='COMPLETED'&&purpose==='TRANSACTION_LINK'&&reusable)job=await store.resumeCompletedLink(job);
    if(job.state==='UPLOADING'){
      const claimed=await store.claimUpload(job);
      if(claimed){
        const candidates=await this.googleDriveService.findProtectedUploads(folder,job.id);
        let fileId:string|undefined;
        for(const id of candidates){const actual=await this.googleDriveService.downloadFile(id);if(createHash('sha256').update(actual).digest('hex')===hash){fileId=id;break;}}
        if(candidates.length&&!fileId)throw new ConflictException('Reserved upload content mismatch');
        fileId=fileId||await this.googleDriveService.uploadProtectedFile(folder,safeName,bytes,job.id,mimeType);
        job=await store.bindUpload(claimed,fileId,folder);
      }
    }
    if(job.state==='COMPLETED'&&!reusable&&job.drive_file_id)throw new ConflictException('Previously imported document is unavailable; no analysis was repeated');
    return this.analysisReceipt(job);
  }
  private async isRetainedForQueue(fileId:string):Promise<boolean>{
    try{await this.emailStore?.assertRetained(fileId);const meta=await this.googleDriveService.getIntakeFileMetadata(fileId);return !meta.trashed;}catch{return false;}
  }
  async queueEmailWork(work:EmailWork,token:string):Promise<void>{
    await this.assertBusinessOwnership(work.firebase_id,work.business_number);
    let analysisId:string;
    await this.emailStore.transaction(async manager=>{
      const current=await this.emailStore.work(work.id,work.firebase_id,work.business_number,manager);
      if(!current||current.email_lease_token!==token)throw new Error('Email lease changed');
      const queued=await this.queueStore().enqueue({owner:work.firebase_id,business:work.business_number,purpose:'GMAIL',source:'GMAIL',hash:work.content_hash,filename:work.filename,mimeType:work.mime_type,size:Number((current as any).size||0),policy:GMAIL_POLICY_VERSION,context:{importId:work.id,emailRunId:work.email_run_id},contextKey:String(work.id),fileId:work.drive_file_id,folderId:work.drive_folder_id},capacityProfile(),manager);
      analysisId=queued.id;
      if(current.email_error_code==='USER_RETRY'&&current.email_claim_id)await this.queueStore().patch(queued,{claim_id:current.email_claim_id},manager);
      const result=await this.emailStore.query("UPDATE imported_documents SET email_work_state='AI_QUEUED',email_ai_state='NOT_SENT',email_policy_version=? WHERE id=? AND firebase_id=? AND business_number=? AND email_lease_token=?",[GMAIL_POLICY_VERSION,work.id,work.firebase_id,work.business_number,token],manager);
      if(result.affectedRows!==1)throw new Error('Email handoff lease changed');
    });
    // Handoff transaction committed; rollback never creates a task.
    if(process.env.DOCUMENT_AI_DISPATCH_MODE==='tasks')await this.queueStore().dispatch(analysisId);
    work.email_work_state='AI_QUEUED';
  }
  async prepareQueuedAnalysis(job:AnalysisJob,profile:CapacityProfile):Promise<AnalysisInput&{cached?:AnalysisOutcome}>{
    const {user,business}=await this.analysisBusiness(job.owner,job.business);
    if(!job.drive_file_id)throw new AnalysisInputError('UPLOAD_NOT_READY');
    const meta=await this.googleDriveService.getIntakeFileMetadata(job.drive_file_id);
    if(meta.trashed||meta.parents?.length!==1)throw new AnalysisInputError('DOCUMENT_NOT_RETAINED');
    const parent=meta.parents[0];
    if(![business.driveInboxFolderId,business.driveProcessedFolderId,business.driveFolderId].includes(parent)){
      const folder=await this.googleDriveService.getIntakeFileMetadata(parent);
      if(!folder.parents?.includes(business.driveFolderId))throw new AnalysisInputError('FOREIGN_DOCUMENT_FOLDER');
    }
    if(!this.documentProcessor.isSupportedMimeType(job.mime_type))throw new AnalysisInputError('UNSUPPORTED_DOCUMENT');
    const bytes=await this.googleDriveService.downloadFile(job.drive_file_id);
    if(bytes.length>10*1024*1024||createHash('sha256').update(bytes).digest('hex')!==job.content_hash)throw new AnalysisInputError('CONTENT_CHANGED_OR_TOO_LARGE');
    let pages=1;
    if(job.mime_type==='application/pdf'){
      const inspection=await this.protectedPdf.inspection.inspect(bytes);
      if(inspection.kind!=='readable')throw new AnalysisInputError(inspection.kind==='password_required'?'PASSWORD_REQUIRED':inspection.kind==='limit'?'PDF_LIMIT':'INVALID_PDF');
      pages=inspection.pages;
    }
    const context = analysisContext(job.context_json);
    const retry = context.freshAnalysis === true || context.automaticPdfRetry === true;
    let cached:AnalysisOutcome|undefined=retry ? undefined : (await this.queueStore().reusableResult(job))||undefined;
    if(job.purpose!=='FORM_FILL')await this.dataSource.transaction(async manager=>{
      const current=await this.queueStore().get(job.id,job.owner,job.business,manager);
      if(current.lease_token!==job.lease_token)throw new Error('Analysis preparation lease changed');
      const repository=manager.getRepository(ExtractedDocument);
      let claim=await repository.findOne({where:{driveFileId:job.drive_file_id,subIndex:0},lock:{mode:'pessimistic_write'}});
      if(claim&&(claim.userId!==user.index||claim.businessNumber!==job.business||claim.deletedAt))throw new AnalysisInputError('FOREIGN_OR_DELETED_CLAIM');
      if(claim&&claim.status!==ExtractedDocStatus.PROCESSING){
        if(!claim.driveFileMd5||claim.driveFileMd5!==meta.md5Checksum)throw new AnalysisInputError('PREVIOUS_CONTENT_CHANGED');
        if(claim.status===ExtractedDocStatus.ERROR)throw new AnalysisInputError('EXISTING_OUTCOME_UNKNOWN');
        cached={invoices:[],rawResponse:'',technicalCode:'EXISTING_RESULT'};
      }else if(claim&&current.claim_id!==claim.id&&!cached)throw new AnalysisInputError('EXISTING_OUTCOME_UNKNOWN');
      if(!claim)claim=await repository.save(repository.create({userId:user.index,businessNumber:job.business,driveFileId:job.drive_file_id,driveFileName:job.filename,driveFileMd5:meta.md5Checksum,subIndex:0,month:this.deriveMonthFromExtraction(null,meta.createdTime?new Date(meta.createdTime):null),uploadDate:meta.createdTime?new Date(meta.createdTime):new Date(),status:ExtractedDocStatus.PROCESSING,source:this.recordSourceForImport(job.source as DocumentImportSource)}));
      await this.queueStore().patch(job,{claim_id:claim.id},manager);
    });
    const catalog=cached?[]:await this.buildExtractionCatalog(job.owner,job.business);
    const beforeAnalyze=job.purpose==='GMAIL'&&this.emailRouting?()=>this.emailRouting.assertImportedAllowed(job.owner,Number(analysisContext(job.context_json).importId)):undefined;
    const media = !cached && job.provider === 'openai' ? await orientedImage(bytes,job.mime_type) : {bytes,mimeType:job.mime_type};
    const render = retry && !cached && job.provider==='openai' && job.mime_type==='application/pdf'
      && analysisContext(job.context_json).renderPdf === true;
    let renderedPages:Buffer[] | undefined;
    if(render){
      try { renderedPages=await renderForRetry(bytes,pages); }
      catch(error){
        // A failed local render must not trigger a paid repeat with identical input.
        const retained = context.previousResult ?? context.originalPdfResult;
        if (!retained || !(error instanceof AnalysisInputError)) throw error;
        cached=analysisContext(retained) as AnalysisOutcome;
        this.logger.warn(JSON.stringify({event:'document_pdf_render_failed',jobId:job.id,code:error.code}));
      }
    }
    const uploadedAt = job.created_at ? new Date(job.created_at).toISOString() : undefined;
    return {...media,uploadedAt,renderedPages,allowIlsCandidate:job.purpose==='DOCUMENT',catalog,gmailPolicy:job.source==='GMAIL',cached,beforeAnalyze,images:job.mime_type==='application/pdf'?pages:1,estimatedInput:Math.max(1,this.documentProcessor.estimatePromptTokens(catalog,job.source==='GMAIL')+(job.mime_type==='application/pdf'?pages*(render?Math.max(profile.pdfPageTokens,profile.imageTokens):profile.pdfPageTokens):profile.imageTokens)),maxOutputTokens:profile.maxOutputTokens};
  }
  async completeQueuedAnalysis(job:AnalysisJob,outcome:AnalysisOutcome):Promise<Record<string,any>>{
    const {user,business}=await this.analysisBusiness(job.owner,job.business),context=analysisContext(job.context_json);
    const persisted=analysisContext(job.completion_json).persistenceComplete===true;
    if(outcome.ilsCandidate && !persisted){
      outcome=await confirmCurrency(this.dataSource,job,outcome);
      this.logger?.debug?.(JSON.stringify({event:'document_currency_evidence',jobId:job.id,
        result:outcome.invoices ? 'corroborated' : 'review'}));
    }
    if (job.purpose !== 'GMAIL' && outcome.invoices === null && !(persisted && outcome.ilsCandidate)) {
      this.logger.warn(JSON.stringify(invalidResponseDiagnostic(job, outcome)));
      throw new AnalysisInputError('INVALID_AI_RESPONSE');
    }
    if(job.purpose==='FORM_FILL')return {invoice:outcome.invoices?.[0]||null,invoicesCount:outcome.invoices?.length||0};
    if(job.purpose==='GMAIL'){
      await this.dataSource.transaction(async manager=>{
        const current=await this.queueStore().get(job.id,job.owner,job.business,manager);
        if(current.lease_token!==job.lease_token)throw new Error('Analysis completion lease changed');
        const [row]=await this.emailStore.query('SELECT * FROM imported_documents WHERE id=? AND firebase_id=? AND business_number=? FOR UPDATE',[context.importId,job.owner,job.business],manager);
        if(!row||row.content_hash!==job.content_hash||(row.drive_file_id!==job.drive_file_id&&row.email_work_state!=='DELETED'))throw new AnalysisInputError('GMAIL_ORIGIN_CHANGED');
        const savedState=savedEmailPipelineState(context,row.email_run_id,outcome.technicalCode==='EXISTING_RESULT');
        if(row.email_work_state==='AI_QUEUED'){
          if(outcome.technicalCode==='EXISTING_RESULT')await this.emailStore.query(`UPDATE imported_documents SET email_claim_id=?,email_work_state='${savedState}',email_ai_state='EXISTING_RESULT',email_decision='UNCERTAIN',email_error_code='EXISTING_RESULT_ADOPTED' WHERE id=? AND email_work_state='AI_QUEUED'`,[job.claim_id,row.id],manager);
          else await this.emailStore.query(`UPDATE imported_documents SET email_claim_id=?,email_work_state='${savedState}',email_ai_state='RESULT_SAVED',email_result_json=?,email_policy_version=? WHERE id=? AND email_work_state='AI_QUEUED'`,[job.claim_id,JSON.stringify(outcome),job.policy_version,row.id],manager);
        }
        else if(row.email_claim_id!==job.claim_id||!['PIPELINE_RESULT_HELD','PIPELINE_MOVE_HELD','RESULT_SAVED','MOVE_PROCESSED','AWAITING_APPROVAL','DELETE_PENDING','DELETE_RETRY','DELETED'].includes(row.email_work_state))throw new AnalysisInputError('GMAIL_COMPLETION_CONFLICT');
      });
      return {importedDocumentId:context.importId,analysisComplete:true};
    }
    const catalog=await this.buildExtractionCatalog(job.owner,job.business);
    await this.dataSource.transaction(async manager=>{
      const current=await this.queueStore().get(job.id,job.owner,job.business,manager);
      if(current.lease_token!==job.lease_token)throw new Error('Analysis completion lease changed');
      if(analysisContext(current.completion_json).persistenceComplete)return;
      const repository=manager.getRepository(ExtractedDocument);
      const claim=await repository.findOne({where:{id:job.claim_id,userId:user.index,businessNumber:job.business,driveFileId:job.drive_file_id},lock:{mode:'pessimistic_write'}});
      if(!claim||claim.deletedAt)throw new AnalysisInputError('DOCUMENT_CLAIM_UNAVAILABLE');
      if(outcome.technicalCode!=='EXISTING_RESULT'){
        if(claim.status!==ExtractedDocStatus.PROCESSING&&claim.status!==ExtractedDocStatus.PENDING_REVIEW&&claim.status!==ExtractedDocStatus.NO_INVOICE_FOUND)throw new AnalysisInputError('DOCUMENT_REVIEW_CHANGED');
        if(outcome.invoices?.length)await this.persistExtractedRows(user,job.business,{id:job.drive_file_id,name:job.filename,md5Checksum:claim.driveFileMd5},claim.uploadDate,claim.source,claim,outcome.invoices,outcome.rawResponse,catalog,repository,await repository.find({where:{driveFileId:job.drive_file_id,userId:user.index,businessNumber:job.business}}));
        else {claim.status=Array.isArray(outcome.invoices)?ExtractedDocStatus.NO_INVOICE_FOUND:ExtractedDocStatus.PENDING_REVIEW;claim.documentKind=DocumentKind.UNIDENTIFIED;claim.documentType=ExtractedDocumentType.UNKNOWN;claim.rejectionReason=null;claim.rawResponse=outcome.rawResponse||null;await repository.save(claim);}
      }
      await this.queueStore().patch(job,{completion_json:JSON.stringify({persistenceComplete:true,documentId:claim.id})},manager);
    });
    const meta=await this.googleDriveService.getIntakeFileMetadata(job.drive_file_id);
    if(meta.trashed||meta.parents?.length!==1||![job.drive_folder_id,business.driveInboxFolderId,business.driveProcessedFolderId].includes(meta.parents[0]))throw new AnalysisInputError('DOCUMENT_LOCATION_CHANGED');
    if(meta.parents[0]!==business.driveProcessedFolderId){await this.googleDriveService.moveFile(job.drive_file_id,meta.parents[0],business.driveProcessedFolderId);}
    const claim=await this.extractedDocRepo.findOneBy({id:job.claim_id,userId:user.index,businessNumber:job.business});
    if(job.purpose==='TRANSACTION_LINK'){
      if(claim.status===ExtractedDocStatus.NO_INVOICE_FOUND)return {ok:false,code:'NO_ACCOUNTING_DOCUMENT',documentId:claim.id};
      try{await this.queuedMatching.linkQueuedDocToTx(job.owner,user.index,job.business,claim.id,Number(context.transactionId),context.homeEvidenceOnly === true);}
      catch{throw new AnalysisInputError('TRANSACTION_LINK_TARGET_CHANGED');}
    } else {
      await this.tryMatchReadyDocuments(job.owner, job.business, job.drive_file_id,job.id);
    }
    return {
      ok: true,
      documentId: claim.id,
      driveFileId: claim.driveFileId,
      driveFileName: claim.driveFileName,
      invoiceNumber: claim.invoiceNumber,
      allocationNumber: claim.allocationNumber,
      documentType: claim.documentType,
      extractionStatus: getReviewExtractionStatus(claim),
      amount: claim.amount == null ? null : Number(claim.amount),
      currency: claim.currency,
      ilsAmount: claim.ilsAmount == null ? null : Number(claim.ilsAmount),
      fxRateToIls: claim.fxRateToIls == null ? null : Number(claim.fxRateToIls),
      documentVatAmount: claim.vat == null ? null : Number(claim.vat),
      vatTaxableBase: claim.vatTaxableBase == null ? null : Number(claim.vatTaxableBase),
      vatExemptAmount: claim.vatExemptAmount == null ? null : Number(claim.vatExemptAmount),
    };
  }
  async recoverQueuedUploads(shouldContinue:()=>boolean=()=>true):Promise<void>{
    const store=this.queueStore();
    if(!shouldContinue())return;
    const uploads=await store.unfinishedUploads();
    const cleanups=await store.expiredPrefills();
    // Both lists are bounded to ten by the store. Alternate lanes so cleanup
    // is not hidden behind every slow upload in the batch.
    for(let i=0;i<Math.max(uploads.length,cleanups.length);i++){
      if(!shouldContinue())return;
      if(uploads[i]){
        try{await this.recoverQueuedUpload(uploads[i],shouldContinue);}
        catch{this.logger.warn('Document upload recovery retained for retry');}
      }
      if(!shouldContinue())return;
      if(cleanups[i]){
        const job=await store.claimCleanup(cleanups[i]);if(!job)continue;
        try{await this.cleanupQueuedPrefill(job);}catch{await store.finishCleanup(job,'RETRY');}
      }
    }
  }
  private async recoverQueuedUpload(pending:AnalysisJob,shouldContinue:()=>boolean):Promise<void>{
    const store=this.queueStore();
    const job=await store.claimUpload(pending);if(!job)return;
    const {business}=await this.analysisBusiness(job.owner,job.business);
    const context=analysisContext(job.context_json);
    const folder=context.temporaryUpload?await this.googleDriveService.ensureAnalysisTemporary(business.driveFolderId):await this.googleDriveService.ensureIntakeStaging(business.driveFolderId);
    const candidates=await this.googleDriveService.findProtectedUploads(folder,job.id);
    let found:string|undefined;
    for(const fileId of candidates){
      // A partial candidate scan must never produce a false missing-upload verdict.
      if(!shouldContinue())return;
      const bytes=await this.googleDriveService.downloadFile(fileId);
      if(createHash('sha256').update(bytes).digest('hex')===job.content_hash){found=fileId;break;}
    }
    if(found)await store.bindUpload(job,found,folder);
    else if(shouldContinue())await store.patch(job,{state:'BLOCKED',error_code:'UPLOAD_NOT_FOUND_REUPLOAD_REQUIRED',lease_token:null,lease_expires_at:null});
  }
  private async cleanupQueuedPrefill(job:AnalysisJob){
    const store=this.queueStore(),context=analysisContext(job.context_json);
    if(!job.drive_file_id||!context.temporaryUpload){await store.finishCleanup(job,'DONE');return;}
    const {business}=await this.analysisBusiness(job.owner,job.business);
    const folder=await this.googleDriveService.ensureAnalysisTemporary(business.driveFolderId);
    let meta;
    try{meta=await this.googleDriveService.getIntakeFileMetadata(job.drive_file_id);}
    catch(error:any){if(Number(error?.code||error?.response?.status)===404){await store.finishCleanup(job,'DONE');return;}throw error;}
    if(meta.parents?.length!==1||meta.parents[0]!==folder||meta.appProperties?.keepintaxProtectedOperation!==job.id){await store.finishCleanup(job,'ATTENTION');return;}
    const refs=await store.query(`SELECT 'import' AS reason FROM imported_documents WHERE drive_file_id=?
      UNION ALL SELECT 'document' FROM extracted_document WHERE drive_file_id=?
      UNION ALL SELECT 'expense' FROM expense WHERE file LIKE ?
      UNION ALL SELECT 'original' FROM protected_documents WHERE original_drive_id=?
      UNION ALL SELECT 'replacement' FROM document_replacement_operations WHERE candidate_drive_id=?
      UNION ALL SELECT 'job' FROM document_processing_jobs WHERE drive_file_id=? AND id<>?`,[job.drive_file_id,job.drive_file_id,'%'+job.drive_file_id+'%',job.drive_file_id,job.drive_file_id,job.drive_file_id,job.id]);
    if(refs.length){await store.finishCleanup(job,'SHARED');return;}
    const bytes=await this.googleDriveService.downloadFile(job.drive_file_id);
    if(createHash('sha256').update(bytes).digest('hex')!==job.content_hash){await store.finishCleanup(job,'ATTENTION');return;}
    if(await this.googleDriveService.deleteIntakeFile(job.drive_file_id)!=='DELETED')throw new Error('Temporary deletion unconfirmed');
    await store.finishCleanup(job,'DONE');
  }
  async getAnalysisStatus(owner:string,businessNumber:string,id:string){
    await this.assertBusinessOwnership(owner,businessNumber);
    const job=await this.queueStore().get(id,owner,businessNumber);
    if(job.purpose==='FORM_FILL'&&job.expires_at&&new Date(job.expires_at).getTime()<Date.now())throw new NotFoundException('Analysis expired');
    return {jobId:job.id,state:job.state,errorCode:job.error_code,completion:job.state==='COMPLETED'?analysisContext(job.completion_json):null};
  }
  async recordQueuedFailure(job:AnalysisJob,code:string):Promise<void>{
    if(job.purpose!=='GMAIL'){
      if(job.purpose!=='FORM_FILL'&&job.claim_id){
        const {user}=await this.analysisBusiness(job.owner,job.business);
        await this.extractedDocRepo.update({id:job.claim_id,userId:user.index,businessNumber:job.business,driveFileId:job.drive_file_id,status:ExtractedDocStatus.PROCESSING},{status:ExtractedDocStatus.ERROR,rejectionReason:code});
      }
      return;
    }
    const context=analysisContext(job.context_json);
    await this.emailStore.query("UPDATE imported_documents SET email_work_state='WORK_BLOCKED',email_error_code=?,email_ai_state=? WHERE id=? AND firebase_id=? AND business_number=? AND email_work_state='AI_QUEUED'",[code,job.attempt_id?'UNKNOWN':'NOT_SENT',context.importId,job.owner,job.business]);
    const rows=await this.emailStore.query('SELECT r.* FROM email_import_runs r JOIN imported_documents d ON d.email_run_id=r.id WHERE d.id=? AND r.firebase_id=? AND r.business_number=?',[context.importId,job.owner,job.business]);
    if(rows[0])await this.emailStore.refreshRun(rows[0]);
  }
  private async decorateQueuedArchive(owner:string,business:string,items:any[],canManage:boolean):Promise<any[]>{
    if(!this.analysisQueue)return items;
    const result=[...items];
    for(const job of await this.queueStore().pendingForBusiness(owner,business)){
      if(job.error_code==='MANUAL_REVIEW'){
        // Reopen the scoped manual flow without returning draft values in the archive list.
        if(job.purpose==='DOCUMENT' && job.result_json && canManage){
          const pending=result.find(item=>item.itemType==='DOCUMENT' && item.canResolve &&
            item.driveFileId===job.drive_file_id && Number(item.id)===Number(job.claim_id));
          if(pending)pending.manualReviewRequired=true;
        }
        continue;
      }
      const active=['READY','UPLOADING','PREPARING','IN_FLIGHT','RESULT_SAVED','COMPLETING'].includes(job.state);
      const issue=job.error_code==='PDF_LIMIT'||job.error_code==='CONTENT_CHANGED_OR_TOO_LARGE'?'LIMIT_EXCEEDED':job.error_code==='INVALID_PDF'||job.error_code==='UNSUPPORTED_DOCUMENT'?'INVALID_FILE':'ANALYSIS_FAILED';
      const review=reviewOf(job);
      const extras={...(review && {freshAnalysis:review.freshAnalysis}),
        analysisActive:active,processingIssue:issue,processingBlocked:!active,
        canRetryProcessing:!active && issue==='ANALYSIS_FAILED' && (review ? review.freshAnalysis : canManage),manualReviewRequired:canManage&&!active&&issue!=='INVALID_FILE',canResolve:canManage&&!active&&issue!=='INVALID_FILE'};
      const represented=result.filter(item=>item.driveFileId===job.drive_file_id);
      if(represented.length){if(job.state!=='PASSWORD_REQUIRED')represented.forEach(item=>Object.assign(item,extras));continue;}
      if(!job.drive_file_id||job.state==='PASSWORD_REQUIRED')continue;
      result.push({...extras,id:-(2**41+Number(job.sequence)),itemType:'DOCUMENT',documentType:null,documentKind:null,name:job.filename,documentDate:null,uploadDate:job.created_at,source:job.source==='GMAIL'?'EMAIL':'DRIVE',status:'ERROR',canReclassify:false,canManageExpenses:canManage,driveFileId:job.drive_file_id,rejectionReason:null,vatReportPeriod:null,annualReportingYear:null});
    }
    return result;
  }
  /** Existing claim/catalog/extraction/persistence, bounded to one managed file. */
  async prepareEmailWork(work: EmailWork, token: string, allowNewClaim = true) {
    if (!this.emailStore?.enabled()) throw new Error('Durable email disabled');
    await this.assertBusinessOwnership(work.firebase_id, work.business_number);
    const user = await this.userRepo.findOneBy({ firebaseId: work.firebase_id });
    if (!user) throw new NotFoundException('User not found');
    const file = await this.googleDriveService.getIntakeFileMetadata(work.drive_file_id);
    const bytes = await this.googleDriveService.downloadFile(work.drive_file_id);
    if (createHash('sha256').update(bytes).digest('hex') !== work.content_hash) throw new Error('Email content changed');
    const prepared = await this.emailStore.transaction(async manager => {
      const current = await this.emailStore.work(work.id, work.firebase_id, work.business_number, manager);
      if (current.email_lease_token !== token) throw new Error('Email lease changed');
      const repository = manager.getRepository(ExtractedDocument);
      let row = await repository.findOne({ where: { driveFileId: work.drive_file_id, subIndex: 0 }, lock: { mode: 'pessimistic_write' } });
      if (row && (row.userId !== user.index || row.businessNumber !== work.business_number)) throw new Error('Foreign document claim');
      if (row?.status === ExtractedDocStatus.PENDING_REVIEW) {
        if (!row.driveFileMd5 || row.driveFileMd5 !== file.md5Checksum) throw new Error('Previously processed content changed');
        const saved = await this.emailStore.query("UPDATE imported_documents SET email_claim_id=?,email_work_state='MOVE_PROCESSED',email_decision='UNCERTAIN',email_ai_state='EXISTING_RESULT',email_error_code='EXISTING_RESULT_ADOPTED' WHERE id=? AND email_lease_token=?", [row.id, work.id, token], manager);
        if (saved.affectedRows !== 1) throw new Error('Email lease changed');
        return { claim: row, alreadyHandled: true };
      }
      if (row && row.status !== ExtractedDocStatus.PROCESSING) throw new Error('Document already handled');
      // A PROCESSING row created by another/older consumer is not proof that it is safe to pay again.
      if (row && (current.email_claim_id !== row.id || current.email_ai_state !== 'NOT_SENT')) throw new Error('Existing OCR outcome is unknown');
      if (!row && !allowNewClaim) throw new Error('Processed file has no safe prior result');
      if (!row) row = await repository.save(repository.create({ userId: user.index, businessNumber: work.business_number, driveFileId: work.drive_file_id, driveFileName: work.filename, driveFileMd5: file.md5Checksum, subIndex: 0, month: this.deriveMonthFromExtraction(null, file.createdTime ? new Date(file.createdTime) : null), uploadDate: file.createdTime ? new Date(file.createdTime) : new Date(), status: ExtractedDocStatus.PROCESSING, source: RecordSource.EMAIL }));
      const saved = await this.emailStore.query('UPDATE imported_documents SET email_claim_id=? WHERE id=? AND email_lease_token=?', [row.id, work.id, token], manager);
      if (saved.affectedRows !== 1) throw new Error('Email lease changed');
      return { claim: row, alreadyHandled: false };
    });
    work.email_claim_id = prepared.claim.id;
    if (prepared.alreadyHandled) Object.assign(work, { email_work_state: 'MOVE_PROCESSED', email_decision: 'UNCERTAIN', email_ai_state: 'EXISTING_RESULT', email_error_code: 'EXISTING_RESULT_ADOPTED' });
    return { user, file, bytes, ...prepared, catalog: prepared.alreadyHandled ? [] : await this.buildExtractionCatalog(work.firebase_id, work.business_number) };
  }


  async persistEmailWork(work:EmailWork,token:string,outcome:any,context?:any) {
    if(!this.emailStore?.enabled())throw new Error('Durable email disabled');
    let routing:EmailRoutingDecision=work.email_routing_json?analysisContext(work.email_routing_json) as EmailRoutingDecision:null;
    if(this.emailRouting&&outcome.intakeDecision==='accounting'&&outcome.invoices?.length){
      const businesses=await this.emailRouting.ownedBusinesses(work.firebase_id);
      const identified=businesses.length>1?resolveAiBusiness(outcome.invoices,businesses):null;
      routing=routing||{version:'recipient-v1',initialBusiness:work.business_number,finalBusiness:work.business_number,source:businesses.length===1?'SINGLE_BUSINESS':'MAILBOX',decidedAt:new Date().toISOString()};
      if(identified){routing={...routing,finalBusiness:identified.businessNumber,recipient:identified.recipient,decidedAt:new Date().toISOString(),...(identified.businessNumber!==routing.initialBusiness?{source:'AI' as const}:{} )};}
      if(routing.finalBusiness!==work.business_number){
        // Freeze the decision before any cross-business Drive mutation. Result stays saved.
        await this.emailStore.updateWork(work,token,{email_routing_json:JSON.stringify(routing),email_work_state:'ROUTING_PENDING'});
        return;
      }
    }
    const catalog=context?.catalog || await this.buildExtractionCatalog(work.firebase_id,work.business_number);
    await this.emailStore.transaction(async manager=>{
      const current=await this.emailStore.work(work.id,work.firebase_id,work.business_number,manager);
      if(current.email_lease_token!==token)throw new Error('Email lease changed');
      const repository=manager.getRepository(ExtractedDocument);const claim=await repository.findOneBy({id:current.email_claim_id,driveFileId:work.drive_file_id,businessNumber:work.business_number});
      if(!claim)throw new Error('Email claim missing');
      const negative=outcome.intakeDecision==='not_accounting'&&Array.isArray(outcome.invoices)&&outcome.invoices.length===0;
      const relevant=outcome.intakeDecision==='accounting'&&Array.isArray(outcome.invoices)&&outcome.invoices.length>0;
      if(relevant){
        if(routing)claim.emailRouting=routing;
        await this.persistExtractedRows({index:claim.userId},work.business_number,{id:work.drive_file_id,name:work.filename,md5Checksum:claim.driveFileMd5},claim.uploadDate,RecordSource.EMAIL,claim,outcome.invoices,outcome.rawResponse||'',catalog,repository,await repository.find({where:{driveFileId:work.drive_file_id}}));
        if(routing)await this.emailStore.query('UPDATE extracted_document SET email_routing_json=? WHERE drive_file_id=? AND user_id=? AND business_number=?',[JSON.stringify(routing),work.drive_file_id,claim.userId,work.business_number],manager);
        if(routing)await this.emailStore.query('UPDATE imported_documents SET email_routing_json=? WHERE id=? AND firebase_id=? AND business_number=? AND email_lease_token=?',[JSON.stringify(routing),work.id,work.firebase_id,work.business_number,token],manager);
      }
      else {claim.status=negative?ExtractedDocStatus.REJECTED:ExtractedDocStatus.PENDING_REVIEW;claim.documentKind=DocumentKind.UNIDENTIFIED;claim.documentType=ExtractedDocumentType.UNKNOWN;claim.rejectionReason=null;claim.rawResponse=null;await repository.save(claim)}
      const result=await this.emailStore.query('UPDATE imported_documents SET email_work_state=?,email_decision=?,email_error_code=?,email_decided_at=UTC_TIMESTAMP(3) WHERE id=? AND email_lease_token=?',[negative?'DELETE_PENDING':'MOVE_PROCESSED',negative?'NOT_ACCOUNTING':relevant?'ACCOUNTING':'UNCERTAIN',outcome.technicalCode||null,work.id,token],manager);if(result.affectedRows!==1)throw new Error('Email lease changed');
      work.email_work_state=negative?'DELETE_PENDING':'MOVE_PROCESSED';work.email_decision=negative?'NOT_ACCOUNTING':relevant?'ACCOUNTING':'UNCERTAIN';
    });
  }
  async matchAnalyzedEmail(work: EmailWork): Promise<void> {
    if (work.email_decision === 'ACCOUNTING') {
      await this.tryMatchReadyDocuments(work.firebase_id, work.business_number, work.drive_file_id);
    }
  }

  /** The source run/job remain immutable audit records; only retained document ownership moves. */
  async completeEmailRouting(work: EmailWork, token: string): Promise<void> {
    const plan = analysisContext(
      work.email_routing_json,
    ) as EmailRoutingDecision;
    if (
      plan.version !== 'recipient-v1' ||
      plan.initialBusiness !== work.business_number ||
      plan.source !== 'AI' ||
      !plan.finalBusiness
    )
      throw new Error('Invalid saved routing decision');
    const outcome = analysisContext(work.email_result_json);
    if (
      outcome.intakeDecision !== 'accounting' ||
      !outcome.invoices?.length ||
      resolveAiBusiness(outcome.invoices, [
        { businessNumber: plan.finalBusiness },
      ])?.businessNumber !== plan.finalBusiness
    )
      throw new Error('Saved extraction unavailable or inconsistent');
    const source = await this.businessRepo.findOneBy({
      firebaseId: work.firebase_id,
      businessNumber: work.business_number,
    });
    const target = await this.businessRepo.findOneBy({
      firebaseId: work.firebase_id,
      businessNumber: plan.finalBusiness,
    });
    if (
      !source?.driveInboxFolderId ||
      !source.driveProcessedFolderId ||
      !target?.driveProcessedFolderId ||
      source.firebaseId !== work.firebase_id ||
      target.firebaseId !== work.firebase_id
    )
      throw new Error('Routing business folders unavailable');
    const check = async (manager: EntityManager) => {
      // Revalidate ownership/folders inside both short DB transactions: Drive may
      // have succeeded while a user removed or changed one of the businesses.
      for (const expected of [source, target].sort((a, b) =>
        a.businessNumber.localeCompare(b.businessNumber),
      )) {
        const currentBusiness = await manager.getRepository(Business).findOne({
          where: {
            firebaseId: work.firebase_id,
            businessNumber: expected.businessNumber,
          },
          lock: { mode: 'pessimistic_read' },
        });
        if (
          !currentBusiness ||
          currentBusiness.driveProcessedFolderId !==
            expected.driveProcessedFolderId ||
          currentBusiness.driveInboxFolderId !== expected.driveInboxFolderId
        )
          throw new Error('Routing business changed during transfer');
      }
      const current = await this.emailStore.work(
        work.id,
        work.firebase_id,
        work.business_number,
        manager,
      );
      if (
        !current ||
        current.drive_file_id !== work.drive_file_id ||
        current.content_hash !== work.content_hash ||
        current.email_lease_token !== token ||
        current.email_work_state !== 'ROUTING_PENDING' ||
        !isDeepStrictEqual(analysisContext(current.email_routing_json), plan)
      )
        throw new Error('Routing lease or decision changed');
      const duplicate = await this.emailStore.query(
        'SELECT id FROM imported_documents WHERE firebase_id=? AND business_number=? AND content_hash=? AND id<>? FOR UPDATE',
        [work.firebase_id, plan.finalBusiness, work.content_hash, work.id],
        manager,
      );
      const claim = await manager.getRepository(ExtractedDocument).findOne({
        where: {
          id: current.email_claim_id,
          driveFileId: work.drive_file_id,
          businessNumber: work.business_number,
        },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        !claim ||
        claim.status !== ExtractedDocStatus.PROCESSING ||
        claim.deletedAt ||
        claim.confirmedExpenseId
      )
        throw new Error('Routing document is no longer pending');
      let retained: { work: EmailWork; claim: ExtractedDocument } | undefined;
      if (duplicate.length) {
        const existing = await this.emailStore.work(
          duplicate[0].id,
          work.firebase_id,
          plan.finalBusiness,
          manager,
        );
        if (
          !existing ||
          existing.content_hash !== work.content_hash ||
          existing.email_work_state !== 'AWAITING_APPROVAL' ||
          existing.email_ai_state !== 'RESULT_SAVED' ||
          existing.email_lease_token ||
          !existing.drive_file_id ||
          existing.drive_file_id === work.drive_file_id ||
          existing.drive_folder_id !== target.driveProcessedFolderId
        )
          throw new Error('Routing duplicate is not safely completed');
        const existingClaim = await manager
          .getRepository(ExtractedDocument)
          .findOne({
            where: {
              id: existing.email_claim_id,
              userId: claim.userId,
              businessNumber: plan.finalBusiness,
              driveFileId: existing.drive_file_id,
            },
            lock: { mode: 'pessimistic_read' },
          });
        if (
          !existingClaim ||
          existingClaim.deletedAt ||
          !existingClaim.driveFileMd5 ||
          ![
            ExtractedDocStatus.PENDING_REVIEW,
            ExtractedDocStatus.APPROVED,
            ExtractedDocStatus.ARCHIVED,
            ExtractedDocStatus.NOT_AN_EXPENSE,
          ].includes(existingClaim.status)
        )
          throw new Error('Routing duplicate is not safely completed');
        retained = { work: existing, claim: existingClaim };
      }
      return { current, claim, retained };
    };
    const initial = await this.emailStore.transaction(check);
    if (initial.retained) {
      // Read Drive outside the transaction, then recheck the same retained identity
      // under locks. Neither the target nor the redundant source file is deleted.
      const retained = initial.retained;
      const metadata = await this.googleDriveService.getIntakeFileMetadata(
        retained.work.drive_file_id,
      );
      if (
        metadata.trashed ||
        metadata.parents?.length !== 1 ||
        metadata.parents[0] !== target.driveProcessedFolderId ||
        metadata.md5Checksum !== retained.claim.driveFileMd5
      )
        throw new Error('Routing duplicate file is unavailable or changed');
      const resolved = {
        ...plan,
        duplicateImportId: retained.work.id,
        duplicateClaimId: retained.claim.id,
        duplicateResolvedAt: new Date().toISOString(),
      };
      await this.emailStore.transaction(async (manager) => {
        const fresh = await check(manager);
        if (
          !fresh.retained ||
          fresh.retained.work.id !== retained.work.id ||
          fresh.retained.work.drive_file_id !== retained.work.drive_file_id ||
          fresh.retained.claim.id !== retained.claim.id ||
          fresh.retained.claim.driveFileMd5 !== metadata.md5Checksum
        )
          throw new Error('Routing duplicate changed during verification');
        const updated = await this.emailStore.query(
          "UPDATE imported_documents SET email_work_state='REPLACED',email_routing_json=?,email_result_json=NULL,email_error_code=NULL,email_decided_at=UTC_TIMESTAMP(3) WHERE id=? AND firebase_id=? AND business_number=? AND email_lease_token=? AND email_work_state='ROUTING_PENDING'",
          [
            JSON.stringify(resolved),
            work.id,
            work.firebase_id,
            work.business_number,
            token,
          ],
          manager,
        );
        if (updated.affectedRows !== 1)
          throw new Error('Routing commit lease changed');
        const retired = await this.emailStore.query(
          "UPDATE extracted_document SET status=?,rejection_reason='ROUTING_DUPLICATE',email_routing_json=? WHERE id=? AND user_id=? AND business_number=? AND drive_file_id=? AND status=? AND deleted_at IS NULL AND confirmed_expense_id IS NULL",
          [
            ExtractedDocStatus.REJECTED,
            JSON.stringify(resolved),
            fresh.claim.id,
            fresh.claim.userId,
            work.business_number,
            work.drive_file_id,
            ExtractedDocStatus.PROCESSING,
          ],
          manager,
        );
        if (retired.affectedRows !== 1)
          throw new Error('Routing document is no longer pending');
        await this.emailStore.query(
          "UPDATE email_import_items i JOIN email_import_runs r ON r.id=i.run_id SET i.state='DUPLICATE',i.imported_document_id=?,i.error_code=NULL,i.source_metadata_json=JSON_SET(COALESCE(i.source_metadata_json,JSON_OBJECT()),'$.routingDuplicate',CAST(? AS JSON)) WHERE i.imported_document_id=? AND r.firebase_id=?",
          [
            retained.work.id,
            JSON.stringify({ sourceImportId: work.id, ...resolved }),
            work.id,
            work.firebase_id,
          ],
          manager,
        );
      });
      Object.assign(work, {
        email_work_state: 'REPLACED',
        email_routing_json: resolved,
        email_result_json: null,
        email_error_code: null,
      });
      return;
    }
    const metadata = await this.googleDriveService.getIntakeFileMetadata(
      work.drive_file_id,
    );
    const parents = metadata.parents || [];
    if (
      metadata.trashed ||
      parents.length !== 1 ||
      ![
        source.driveInboxFolderId,
        source.driveProcessedFolderId,
        target.driveProcessedFolderId,
      ].includes(parents[0])
    )
      throw new Error('Routing file outside expected folders');
    if (parents[0] !== target.driveProcessedFolderId)
      await this.googleDriveService.moveFile(
        work.drive_file_id,
        parents[0],
        target.driveProcessedFolderId,
      );
    const verified = await this.googleDriveService.getIntakeFileMetadata(
      work.drive_file_id,
    );
    if (
      verified.trashed ||
      verified.parents?.length !== 1 ||
      verified.parents[0] !== target.driveProcessedFolderId
    )
      throw new Error('Routing move not confirmed');
    const catalog = await this.buildExtractionCatalog(
      work.firebase_id,
      plan.finalBusiness,
    );
    const invoices = outcome.invoices.map((invoice: any) => {
      const match = catalog.find(
        (entry) =>
          entry.categoryName === invoice.category &&
          entry.subCategoryName === invoice.sub_category,
      );
      return {
        ...invoice,
        category: match?.categoryName || null,
        sub_category: match?.subCategoryName || null,
        tax_percent: match?.taxPercent ?? null,
        vat_percent: match?.vatPercent ?? null,
        is_equipment: match?.isEquipment ?? null,
      };
    });
    const completed = { ...plan, movedAt: new Date().toISOString() };
    await this.emailStore.transaction(async (manager) => {
      const { claim, retained } = await check(manager);
      if (retained) throw new Error('Routing target already contains this content');
      const repository = manager.getRepository(ExtractedDocument);
      claim.emailRouting = completed;
      await this.persistExtractedRows(
        { index: claim.userId },
        plan.finalBusiness,
        {
          id: work.drive_file_id,
          name: work.filename,
          md5Checksum: claim.driveFileMd5,
        },
        claim.uploadDate,
        RecordSource.EMAIL,
        claim,
        invoices,
        outcome.rawResponse || '',
        catalog,
        repository,
        await repository.find({ where: { driveFileId: work.drive_file_id } }),
      );
      await this.emailStore.query(
        'UPDATE extracted_document SET email_routing_json=? WHERE drive_file_id=? AND user_id=? AND business_number=?',
        [
          JSON.stringify(completed),
          work.drive_file_id,
          claim.userId,
          plan.finalBusiness,
        ],
        manager,
      );
      const result = await this.emailStore.query(
        "UPDATE imported_documents SET business_number=?,drive_folder_id=?,email_routing_json=?,email_work_state='MOVE_PROCESSED',email_decision='ACCOUNTING',email_result_json=NULL,email_error_code=NULL,email_decided_at=UTC_TIMESTAMP(3) WHERE id=? AND firebase_id=? AND business_number=? AND email_lease_token=? AND email_work_state='ROUTING_PENDING'",
        [
          plan.finalBusiness,
          target.driveProcessedFolderId,
          JSON.stringify(completed),
          work.id,
          work.firebase_id,
          work.business_number,
          token,
        ],
        manager,
      );
      if (result.affectedRows !== 1)
        throw new Error('Routing commit lease changed');
    });
    Object.assign(work, {
      business_number: plan.finalBusiness,
      drive_folder_id: target.driveProcessedFolderId,
      email_routing_json: completed,
      email_work_state: 'MOVE_PROCESSED',
      email_decision: 'ACCOUNTING',
      email_result_json: null,
    });
  }
  private async safelyMoveToProcessed(
    fileId: string,
    fromInbox: string,
    toProcessed: string,
  ): Promise<void> {
    try {
      await this.googleDriveService.moveFile(fileId, fromInbox, toProcessed);
    } catch (err: any) {
      this.logger.error(
        `safelyMoveToProcessed: fileId=${fileId} from=${fromInbox} to=${toProcessed} failed: ${err?.message ?? err}`,
      );
    }
  }

  /** YYYY-MM month for the legacy `month` column. Use the OCR'd invoice date
   *  if it parses; fall back to the file's upload date; final fallback is
   *  the current month so we never write NULL into a NOT NULL column. */
  private deriveMonthFromExtraction(invoiceDate: string | null, uploadDate: Date | null): string {
    if (invoiceDate && /^\d{4}-\d{2}-\d{2}$/.test(invoiceDate)) {
      return invoiceDate.slice(0, 7);
    }
    const d = uploadDate ?? new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }

  /** Coerce Claude's `document_type` string into the canonical enum value
   *  (or null when it's missing/unknown to us). */
  private normalizeDocumentType(raw: string | null | undefined): ExtractedDocumentType | null {
    if (!raw) return null;
    const lower = raw.toLowerCase().trim();
    const known = Object.values(ExtractedDocumentType) as string[];
    if (known.includes(lower)) return lower as ExtractedDocumentType;
    return ExtractedDocumentType.UNKNOWN;
  }

  /**
   * Israeli tax-authority allocation numbers (מספר הקצאה) are exactly 9
   * digits. OCR sometimes returns them with surrounding noise — a leading
   * confirmation prefix, an embedded dash, the full barcode line — so the
   * raw value can be longer than 9 chars. Strip non-digits and, when more
   * than 9 digits remain, keep the rightmost 9 (the suffix is the actual
   * allocation; any extra leading digits are header/sequence noise).
   */
  private normalizeAllocationNumber(raw: string | null | undefined): string | null {
    if (!raw) return null;
    const digits = String(raw).replace(/\D/g, '');
    if (!digits) return null;
    return digits.length > 9 ? digits.slice(-9) : digits;
  }

  /**
   * Normalize Claude's `currency` extraction to a canonical ISO-4217
   * uppercase code, defaulting to "ILS" when the value is missing or
   * unrecognized. Downstream code treats null as "legacy/unknown" and the
   * approve flow checks for `!== 'ILS'` to decide whether to run the BOI
   * rate conversion — so we want consistent uppercase strings here.
   */
  private normalizeCurrency(raw: string | null | undefined): string | null {
    if (!raw) return 'ILS';
    const code = raw.trim().toUpperCase();
    // Sanity: ISO-4217 is always 3 letters. Anything else is junk —
    // fall back to ILS so the approve flow doesn't try to look up an
    // FX rate for a phantom currency.
    if (!/^[A-Z]{3}$/.test(code)) return 'ILS';
    return code;
  }

  /**
   * Resolve the business + ensure the inbox/processed sub-folders
   * exist on it. Returns the refreshed business row with the folder ids
   * populated. Throws if provisioning didn't produce them
   * (means Drive is down or the user lacks permissions).
   */
  private async ensureBusinessAndSubFolders(
    user: User,
    businessNumber: string,
  ): Promise<Business> {
    const accountantEmails = await this.usersService.getActiveAccountantEmailsForUser(user.firebaseId);
    await this.usersService.provisionDriveStructure(user, accountantEmails);

    const business = await this.businessRepo.findOne({
      where: { firebaseId: user.firebaseId, businessNumber },
    });
    if (!business) {
      throw new BadRequestException(`Business ${businessNumber} not found for this user`);
    }
    if (!business.driveInboxFolderId || !business.driveProcessedFolderId) {
      throw new HttpException(
        `Business ${businessNumber} is missing inbox or processed folder id ` +
        `after provisioning — check the [Drive] logs above.`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    return business;
  }

  /**
   * Resolve a doc out of the review queue. Two terminal statuses are
   * supported:
   *
   *   ARCHIVED — "I reviewed and decided no, keep the doc for reference."
   *              For audit / future browsing.
   *   REJECTED — "This isn't a real expense doc (OCR junk, duplicate, etc.)."
   *              Distinguished from ARCHIVED only in the DB status so
   *              reports can filter REJECTED out cleanly from "archived
   *              but real".
   *
   * The underlying Drive file STAYS in processed/ in both cases. The DB
   * `status` column (plus the optional rejection explanation) is the signal;
   * file location no longer reflects the row's lifecycle.
   *
   * If the doc was matched to a slim transaction, that slim row gets reset
   * too (matchedDocumentId=null, isRecognized=false) so the bank tx returns
   * to "unclassified" on the dashboard rather than disappearing into a
   * dangling matched-to-a-gone-doc state.
   *
   * Idempotent: re-running on an already-terminal doc returns
   * { movedFile: false } without DB churn.
   */
  /** Read through the system Drive credentials, scoped to the effective owner and business. */
  async getExtractedDocumentFile(firebaseId: string, businessNumber: string, documentId: number, request?: AuthenticatedRequest) {
    const user = await this.userRepo.findOne({ where: { firebaseId } });
    if (!user) throw new NotFoundException('User not found');
    await this.assertBusinessOwnership(firebaseId, businessNumber);
    const doc = await this.extractedDocRepo.findOne({
      where: { id: documentId, userId: user.index, businessNumber, deletedAt: IsNull() },
    });
    if (!doc?.driveFileId) throw new NotFoundException('Document file not found');
    if (onboardingDemoKey(firebaseId)) {
      if (request?.user?.firebaseId !== firebaseId) throw new ForbiddenException();
      const download = await webinarZipDownload(this.dataSource, request, businessNumber, [doc]);
      return {...await download(documentId), contentType: 'application/pdf'};
    }
    if (doc.driveFileId.startsWith('synthetic-onboarding:')) throw new ForbiddenException();
    return this.readDriveDocumentPreview(doc.driveFileId, doc.driveFileName);
  }

  async getImportedEmailFile(firebaseId: string, businessNumber: string, importId: number) {
    await this.assertBusinessOwnership(firebaseId, businessNumber);
    const [file] = await this.dataSource.query(
      `SELECT drive_file_id AS id, COALESCE(drive_file_name, filename) AS name
         FROM imported_documents
        WHERE id=? AND firebase_id=? AND business_number=? AND source='GMAIL'
          AND drive_file_id IS NOT NULL
          AND email_work_state NOT IN ('STAGING','REPLACED','DELETED','DELETE_PENDING','DELETE_RETRY')
          AND COALESCE(email_decision,'') <> 'NOT_ACCOUNTING'`,
      [importId, firebaseId, businessNumber],
    );
    if (!file) throw new NotFoundException('Document file not found');
    return this.readDriveDocumentPreview(file.id, file.name);
  }

  private async readDriveDocumentPreview(fileId: string, sourceName: string | null) {
    const filename = (sourceName || 'document').replace(/[\r\n"]/g, '_');
    const extension = filename.split('.').pop()?.toLowerCase();
    const types: Record<string, string> = {
      pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
    };
    return {
      buffer: await this.googleDriveService.downloadFile(fileId),
      filename,
      contentType: types[extension] || 'application/octet-stream',
    };
  }

  async archiveDocument(
    firebaseId: string,
    documentId: number,
    targetStatus: ExtractedDocStatus.ARCHIVED | ExtractedDocStatus.REJECTED = ExtractedDocStatus.ARCHIVED,
    rejectionReason?: string | null,
  ): Promise<{ ok: true; documentId: number; movedFile: boolean }> {
    const user = await this.userRepo.findOne({ where: { firebaseId } });
    if (!user) throw new NotFoundException(`User not found for firebaseId`);

    const doc = await this.extractedDocRepo.findOne({ where: { id: documentId } });
    if (!doc) throw new NotFoundException(`Extracted document #${documentId} not found`);
    if (doc.userId !== user.index) {
      throw new HttpException('Not your document', HttpStatus.FORBIDDEN);
    }
    if (doc.deletedAt) {
      throw new BadRequestException('Document is deleted; restore it before changing its status');
    }
    if (doc.status === ExtractedDocStatus.APPROVED || doc.confirmedExpenseId != null) {
      throw new BadRequestException('מסמך מאושר ניתן לשינוי רק דרך ההוצאה המקושרת');
    }
    const normalizedRejectionReason = targetStatus === ExtractedDocStatus.REJECTED
      ? (rejectionReason?.trim() || null)
      : null;
    if (normalizedRejectionReason && normalizedRejectionReason.length > 500) {
      throw new BadRequestException('Rejection reason must not exceed 500 characters');
    }

    // Idempotent on terminal states. Re-clicking archive on an already-
    // archived row is a no-op. A repeated rejection may still update its
    // optional explanation.
    if (doc.status === targetStatus) {
      if (
        targetStatus === ExtractedDocStatus.REJECTED
        && doc.rejectionReason !== normalizedRejectionReason
      ) {
        await this.extractedDocRepo.update(
          { id: documentId },
          { rejectionReason: normalizedRejectionReason },
        );
      }
      return { ok: true, documentId, movedFile: false };
    }

    // Flip ONLY the clicked row, never the siblings — a multi-invoice file
    // (e.g. monthly fuel statement OCR'd into N rows) shares one driveFileId,
    // and the user may want to approve some and archive/reject others.
    await this.extractedDocRepo.update(
      { id: documentId },
      { status: targetStatus, rejectionReason: normalizedRejectionReason },
    );

    await this.resetMatchedSlimAndCascadePair(doc, targetStatus, normalizedRejectionReason);

    // No Drive move on archive/reject: the file stays in processed/
    // forever. The DB `status` column is the source of truth for what
    // shows in the review modal; file location is no longer a signal
    // anyone reads. `movedFile` stays in the response shape for callers
    // that still read it (will always be false now).
    return { ok: true, documentId, movedFile: false };
  }

  /**
   * Shared tail of every doc-terminal transition (archive / reject /
   * file-as-annual), factored out of archiveDocument (Phase 4.3):
   *
   * Review routing is a durable user decision, not catalog recognition.
   * Keep an origin-document reference after unlinking so changing the
   * archive classification can release/update the same payment later.
   *
   * Paired row: cascade the terminal status to the partner so a terminal
   * receipt doesn't leave its sibling invoice stuck in status=PAIRED with
   * no primary to act on.
   */
  private async resetMatchedSlimAndCascadePair(
    doc: ExtractedDocument,
    targetStatus: ExtractedDocStatus,
    rejectionReason: string | null = null,
  ): Promise<void> {
    const reviewDisposition: SlimTransaction['reviewDisposition'] =
      targetStatus === ExtractedDocStatus.ARCHIVED ? 'deferred'
        : targetStatus === ExtractedDocStatus.NOT_AN_EXPENSE ? 'annual' : null;
    const routing = {
      reviewDisposition,
      reviewDispositionDocumentId: reviewDisposition ? doc.id : null,
      ...(targetStatus === ExtractedDocStatus.REJECTED ? { isRejected: true } : {}),
    };
    // A previously filed document no longer has a live bank match. Its
    // origin reference survives refreshes until explicit reclassification.
    await this.slimTransactionRepo.update(
      { reviewDispositionDocumentId: doc.id, businessNumber: doc.businessNumber }, routing,
    );
    if (doc.matchedTransactionId) {
      await this.slimTransactionRepo.update(
        { id: doc.matchedTransactionId, matchedDocumentId: doc.id, businessNumber: doc.businessNumber },
        { matchedDocumentId: null, ...routing },
      );
      // A document may be evidence for a payment owned by the same user
      // in another business, or a payment that has no classification yet.
      await this.slimTransactionRepo.update(
        { id: doc.matchedTransactionId, matchedDocumentId: doc.id },
        { matchedDocumentId: null },
      );
    }
    await this.extractedDocRepo.update(
      { id: doc.id },
      { matchedTransactionId: null, matchStatus: null },
    );
    if (doc.pairedWithDocumentId) {
      await this.extractedDocRepo.update(
        { id: doc.pairedWithDocumentId },
        {
          status: targetStatus,
          rejectionReason,
          matchedTransactionId: null,
          matchStatus: null,
        },
      );
    }
  }

  /**
   * D8 "תייק" (Phase 4.3, minimal per Elazar's decision): file a document
   * for the ANNUAL report instead of a periodic one. Terminal state on the
   * extracted_document only — NEVER creates an expense or journal entry;
   * the Drive file stays in processed/. Filed docs remain queryable by
   * (documentKind=ANNUAL_DOCUMENT, status=NOT_AN_EXPENSE); the
   * annual_report_file bridge is deferred to Phase 6.
   *
   * Idempotent: re-filing an already-filed doc is a no-op.
   */
  async fileDocumentAsAnnual(
    firebaseId: string,
    documentId: number,
  ): Promise<{ ok: true; documentId: number }> {
    const user = await this.userRepo.findOne({ where: { firebaseId } });
    if (!user) throw new NotFoundException(`User not found for firebaseId`);

    const doc = await this.extractedDocRepo.findOne({ where: { id: documentId } });
    if (!doc) throw new NotFoundException(`Extracted document #${documentId} not found`);
    if (doc.userId !== user.index) {
      throw new HttpException('Not your document', HttpStatus.FORBIDDEN);
    }
    if (doc.deletedAt) {
      throw new BadRequestException('Document is deleted; restore it before filing it');
    }
    if (doc.confirmedExpenseId != null) {
      throw new BadRequestException('מסמך המקושר להוצאה ניתן לשינוי רק דרך ההוצאה');
    }
    if (doc.status === ExtractedDocStatus.NOT_AN_EXPENSE) {
      return { ok: true, documentId };
    }
    if (doc.status === ExtractedDocStatus.APPROVED) {
      throw new BadRequestException(
        'המסמך כבר אושר כהוצאה — יש לבטל את האישור לפני תיוק לדוח השנתי',
      );
    }

    await this.extractedDocRepo.update(
      { id: documentId },
      {
        status: ExtractedDocStatus.NOT_AN_EXPENSE,
        documentKind: DocumentKind.ANNUAL_DOCUMENT,
      },
    );
    await this.resetMatchedSlimAndCascadePair(doc, ExtractedDocStatus.NOT_AN_EXPENSE);
    return { ok: true, documentId };
  }

  /**
   * D8 triage (Phase 4.3): manually re-kind a PENDING_REVIEW document —
   * e.g. an UNIDENTIFIED contract the user recognizes as an expense
   * invoice, or a mis-typed 106 form. Restricted to PENDING_REVIEW rows:
   * terminal rows' kind is part of how they were resolved.
   */
  async setDocumentKind(
    firebaseId: string,
    documentId: number,
    documentKind: DocumentKind,
  ): Promise<{ ok: true; documentId: number; documentKind: DocumentKind }> {
    if (!Object.values(DocumentKind).includes(documentKind)) {
      throw new BadRequestException(`documentKind לא חוקי: ${documentKind}`);
    }
    const user = await this.userRepo.findOne({ where: { firebaseId } });
    if (!user) throw new NotFoundException(`User not found for firebaseId`);

    const doc = await this.extractedDocRepo.findOne({ where: { id: documentId } });
    if (!doc) throw new NotFoundException(`Extracted document #${documentId} not found`);
    if (doc.userId !== user.index) {
      throw new HttpException('Not your document', HttpStatus.FORBIDDEN);
    }
    if (doc.confirmedExpenseId != null) {
      throw new BadRequestException('מסמך המקושר להוצאה ניתן לשינוי רק דרך ההוצאה');
    }
    if (doc.deletedAt) {
      throw new BadRequestException('Document is deleted; restore it before editing it');
    }
    if (doc.status !== ExtractedDocStatus.PENDING_REVIEW) {
      throw new BadRequestException(
        `ניתן לשנות סוג מסמך רק למסמך בהמתנה לבדיקה (status=${doc.status})`,
      );
    }

    await this.extractedDocRepo.update({ id: documentId }, { documentKind });
    return { ok: true, documentId, documentKind };
  }
  /** Interactive transaction uploads return a durable job; linking happens after extraction. */
  async uploadAndOcrDoc(firebaseId:string,businessNumber:string,fileBuffer:Buffer,originalName:string,mimeType:string,transactionId?:number,actor=firebaseId,homeEvidenceOnly=false):Promise<AnalysisReceipt>{
    if(!Number.isSafeInteger(transactionId)||transactionId<1)throw new BadRequestException('Transaction is required');
    return this.queueBufferAnalysis(firebaseId,businessNumber,fileBuffer,originalName,mimeType,'TRANSACTION_LINK',homeEvidenceOnly ? {transactionId,homeEvidenceOnly} : {transactionId},actor);
  }
  /** Upload acknowledgment is separate from completed document analysis. */
  async uploadFilesToInbox(firebaseId:string,businessNumber:string,files:{buffer:Buffer;originalname:string;mimetype:string}[],actor=firebaseId):Promise<any[]>{
    const uploaded=[];
    for(const file of files){
      this.assertAllowedInboxUploadFile(file);
      const receipt=await this.queueBufferAnalysis(firebaseId,businessNumber,file.buffer,file.originalname,file.mimetype,'DOCUMENT',{},actor);
      uploaded.push({...receipt,fileId:receipt.driveFileId,fileName:receipt.filename,passwordRequired:receipt.state==='PASSWORD_REQUIRED'});
    }
    return uploaded;
  }


  /** Whitelist for direct inbox uploads (Home Quick Upload / Settings). */
  private static readonly INBOX_UPLOAD_MIME_BY_EXT: Record<string, readonly string[]> = {
    '.pdf': ['application/pdf'],
    '.jpg': ['image/jpeg'],
    '.jpeg': ['image/jpeg'],
    '.png': ['image/png'],
  };

  private assertAllowedInboxUploadFile(file: {
    originalname: string;
    mimetype: string;
  }): void {
    const name = file.originalname?.trim() || '';
    const ext = path.extname(name).toLowerCase();
    const mime = (file.mimetype || '').toLowerCase().trim();
    const allowedMimes = DocumentsService.INBOX_UPLOAD_MIME_BY_EXT[ext];
    if (!allowedMimes || !mime || !allowedMimes.includes(mime)) {
      throw new BadRequestException(
        `Unsupported file type: "${name || 'unknown'}". Allowed: PDF, JPG, JPEG, PNG.`,
      );
    }
  }
  /** Form fill is queued and privately temporary, not an accounting/archive document. */
  async ocrSingleFile(firebaseId:string,businessNumber:string,fileBuffer:Buffer,mimeType:string,filename='document',actor=firebaseId):Promise<AnalysisReceipt>{
    return this.queueBufferAnalysis(firebaseId,businessNumber,fileBuffer,filename,mimeType,'FORM_FILL',{},actor);
  }


  /**
   * Build the sub-category catalog passed to Claude for classification AND
   * served to the frontend so the review dialog can render dropdowns sourced
   * from the same list. Ported to CatalogService's merged catalog (D1/D4)
   * in the same 2.4 legacy-DTO-shape strategy — CLIENT > ACCOUNTANT > SYSTEM
   * by name, EXPENSE categories only. Since 5.1 `firebaseId` is load-bearing:
   * it drives the delegation lookup that adds the client's ACCOUNTANT chart
   * layer to the merge.
   */
  async buildExtractionCatalog(
    firebaseId: string,
    businessNumber: string,
  ): Promise<CatalogEntry[]> {
    const subCategories = await this.catalogService.getMergedExpenseCatalog(
      await this.catalogContextService.forUser(firebaseId, businessNumber),
    );
    return subCategories.map((sub) => ({
      subCategoryName: sub.name,
      categoryName: sub.category?.name ?? '',
      taxPercent: Number(sub.account?.taxPercent ?? 0),
      vatPercent: Number(sub.account?.vatPercent ?? 0),
      isEquipment: !!sub.account?.isEquipment,
      subCategoryId: sub.id,
    }));
  }

  /**
   * D8 (Phase 4.3): name-match Claude's returned (category, sub_category)
   * pair back to the SAME in-memory catalog it classified from, so the
   * extracted row gets a concrete subCategoryId at insert time. Claude
   * classifies FROM this catalog, so a hit is the normal case; misses
   * (hallucinated / free-text answers) stay NULL.
   */
  private matchCatalogSubCategoryId(
    catalog: CatalogEntry[],
    category: string | null | undefined,
    subCategory: string | null | undefined,
  ): number | null {
    const subName = subCategory?.trim();
    if (!subName) return null;
    const bySubName = catalog.filter((c) => c.subCategoryName === subName);
    if (bySubName.length === 0) return null;
    const catName = category?.trim();
    const exact = catName ? bySubName.find((c) => c.categoryName === catName) : undefined;
    return (exact ?? bySubName[0]).subCategoryId ?? null;
  }

  /**
   * Reserve sub_index=0 before the paid OCR call. The existing unique index on
   * (drive_file_id, sub_index) is the durable at-most-once boundary; no schema
   * change is required. PROCESSING remains as evidence if the process dies.
   */
  private async claimOcrAttempt(
    userIndex: number,
    businessNumber: string,
    file: { id: string; name: string; md5Checksum?: string | null },
    uploadDate: Date | null,
    source: RecordSource = RecordSource.DRIVE,
  ): Promise<ExtractedDocument> {
    const fallbackMonth = (uploadDate ?? new Date());
    return this.extractedDocRepo.save(
      this.extractedDocRepo.create({
        userId: userIndex,
        businessNumber,
        driveFileId: file.id,
        driveFileName: file.name,
        driveFileMd5: file.md5Checksum ?? null,
        // Legacy NOT NULL column — the pre-provider claim has no OCR'd date,
        // so use the upload month as the bucket.
        month: `${fallbackMonth.getFullYear()}-${String(fallbackMonth.getMonth() + 1).padStart(2, '0')}`,
        subIndex: 0,
        uploadDate,
        status: ExtractedDocStatus.PROCESSING,
        source,
      }),
    );
  }

  private async finalizeOcrClaimAsError(
    claim: ExtractedDocument,
    rawResponse: string,
  ): Promise<void> {
    claim.status = ExtractedDocStatus.ERROR;
    claim.rawResponse = rawResponse;
    await this.extractedDocRepo.save(claim);
  }

  /** Records a byte-identical re-upload as a REJECTED row (reason:
   *  duplicate) instead of OCR'ing it again. Keeps an audit trail of the
   *  skipped file (so it doesn't silently vanish from inbox) and, together
   *  with the move to processed/, keeps it out of future scans.
   *  `originalDriveFileId` is the file we already have the content from. */
  private async saveDuplicateRow(
    userIndex: number,
    businessNumber: string,
    file: { id: string; name: string; md5Checksum: string | null },
    uploadDate: Date | null,
    originalDriveFileId: string,
    source: RecordSource = RecordSource.DRIVE,
  ): Promise<void> {
    const fallbackMonth = (uploadDate ?? new Date());
    await this.extractedDocRepo.save(
      this.extractedDocRepo.create({
        userId: userIndex,
        businessNumber,
        driveFileId: file.id,
        driveFileName: file.name,
        driveFileMd5: file.md5Checksum,
        // Legacy NOT NULL column — no OCR'd date, bucket by upload month.
        month: `${fallbackMonth.getFullYear()}-${String(fallbackMonth.getMonth() + 1).padStart(2, '0')}`,
        subIndex: 0,
        uploadDate,
        status: ExtractedDocStatus.REJECTED,
        rejectionReason: 'קובץ כפול',
        source,
        rawResponse: `Duplicate of drive file ${originalDriveFileId} (identical content hash) — skipped OCR.`,
      }),
    );
  }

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

  /**
   * All rows for this user+business that are awaiting review, enriched with
   * the matching Supplier (if any) so the review dialog can pre-fill category
   * / sub-category / VAT% / tax% for known suppliers. Scope is purely
   * `status = pending_review` — no month filter, since the new inbox flow
   * doesn't slice by period.
   */
  async getReviewableForUser(
    firebaseId: string,
    businessNumber: string,
  ): Promise<Array<ExtractedDocument & { matchedSupplier: Supplier | null }>> {
    const user = await this.userRepo.findOne({ where: { firebaseId } });
    if (!user) throw new NotFoundException(`User not found for firebaseId`);
    await this.assertBusinessOwnership(firebaseId, businessNumber);

    const docs = await this.extractedDocRepo
      .createQueryBuilder('d')
      .where('d.userId = :uid', { uid: user.index })
      .andWhere('d.businessNumber = :bn', { bn: businessNumber })
      .andWhere('d.status = :st', { st: ExtractedDocStatus.PENDING_REVIEW })
      .andWhere('d.deletedAt IS NULL')
      .orderBy('d.date', 'DESC')
      .addOrderBy('d.id', 'DESC')
      .getMany();

    const supplierIds = Array.from(
      new Set(docs.map(d => d.supplierId).filter((v): v is string => !!v)),
    );

    const suppliers = supplierIds.length
      ? await this.supplierRepo.find({
        where: { userId: firebaseId, supplierID: In(supplierIds) },
      })
      : [];
    const supplierById = new Map(suppliers.map(s => [s.supplierID, s]));

    return docs.map(d => ({
      ...d,
      matchedSupplier: d.supplierId ? (supplierById.get(d.supplierId) ?? null) : null,
    }));
  }

  /**
   * All rows for this user+business, for the ארכיון שלי (unified archive)
   * page: every uploaded document (ExtractedDocument) PLUS every Expense
   * with no underlying source document — bank/card transactions classified
   * as an expense (ReportReviewService.approveTxNoDoc, source=OPEN_BANKING)
   * and plain manual entries (ExpensesController's add-expense, no
   * transaction either, source=MANUAL). Document-derived expenses are NOT
   * duplicated here — they already surface via their ExtractedDocument row,
   * keyed by `confirmedExpenseId`. PAIRED document rows (secondary half of
   * an invoice<->receipt pair) are excluded, same as the review modal.
   */
  async getArchivedForUser(
    firebaseId: string,
    businessNumber: string,
    hasExpenseApprovalCapability = false,
  ): Promise<ArchivedItem[]> {
    const user = await this.userRepo.findOne({ where: { firebaseId } });
    if (!user) throw new NotFoundException(`User not found for firebaseId`);
    await this.assertBusinessOwnership(firebaseId, businessNumber);
    const canManageExpenses = hasExpenseApprovalCapability
      || !(await this.sharedService.isRepresentedByAccountant(firebaseId));

    const docs = await this.extractedDocRepo
      .createQueryBuilder('d')
      .where('d.userId = :uid', { uid: user.index })
      .andWhere('d.businessNumber = :bn', { bn: businessNumber })
      .andWhere('d.status != :paired', { paired: ExtractedDocStatus.PAIRED })
      .orderBy('d.date', 'DESC')
      .addOrderBy('d.id', 'DESC')
      .getMany();

    const expenseIds = Array.from(
      new Set(docs.map(d => d.confirmedExpenseId).filter((id): id is number => id != null)),
    );
    const linkedExpenses = expenseIds.length
      ? await this.expenseRepo.find({
          where: { id: In(expenseIds), userId: firebaseId, businessNumber },
          select: ['id', 'approvalStatus', 'vatReportingDate', 'annualReportingYear'],
        })
      : [];
    const approvalStatusByExpenseId = new Map(linkedExpenses.map(e => [e.id, e.approvalStatus]));
    const vatReportPeriodByExpenseId = new Map(
      linkedExpenses.map(e => [e.id, e.vatReportingDate ? String(e.vatReportingDate) : null]),
    );
    const annualReportingYearByExpenseId = new Map(
      linkedExpenses.map(e => [e.id, e.annualReportingYear ?? null]),
    );

    const docItems: ArchivedItem[] = docs.filter(d => d.status !== ExtractedDocStatus.PROCESSING && this.archiveRejectionReasonForDocument(d) !== 'קובץ כפול').map(d => ({
      id: d.id,
      itemType: 'DOCUMENT',
      documentType: d.documentType,
      documentKind: d.documentKind,
      name: d.supplier || d.driveFileName,
      ...(d.status !== ExtractedDocStatus.ERROR && d.status !== ExtractedDocStatus.NO_INVOICE_FOUND && d.amount != null ? {
        currency: d.currency || 'ILS',
        amount: !d.currency || d.currency === 'ILS' ? Number(d.amount) : d.ilsAmount == null ? null : Number(d.ilsAmount),
        originalAmount: d.currency && d.currency !== 'ILS' ? Number(d.amount) : null,
      } : {}),
      documentDate: d.date,
      uploadDate: d.uploadDate ?? (d.date ? new Date(d.date) : null),
      source: d.source,
      routingNote: emailRoutingNote(d.emailRouting),
      status: d.deletedAt
        ? ArchiveItemStatus.DELETED
        : this.archiveItemStatusForDocument(d, approvalStatusByExpenseId),
      canResolve: canManageExpenses && !d.deletedAt && d.status === ExtractedDocStatus.PENDING_REVIEW,
      canReclassify: canManageExpenses && !d.deletedAt
        && d.confirmedExpenseId == null
        && [
          ExtractedDocStatus.PENDING_REVIEW,
          ExtractedDocStatus.NOT_AN_EXPENSE,
          ExtractedDocStatus.ARCHIVED,
          ExtractedDocStatus.REJECTED,
        ].includes(d.status),
      driveFileId: d.driveFileId,
      rejectionReason: this.archiveRejectionReasonForDocument(d),
      vatReportPeriod: d.confirmedExpenseId != null
        ? (vatReportPeriodByExpenseId.get(d.confirmedExpenseId) ?? null)
        : null,
      annualReportingYear: d.confirmedExpenseId != null
        ? (annualReportingYearByExpenseId.get(d.confirmedExpenseId) ?? null)
        : null,
      canManageExpenses,
  }));

    // Unprocessed inbox files are published only after their automatic work ends.
    const pendingInboxItems: ArchivedItem[] = [];

    // Every Expense not backed by a source document: bank/card transactions
    // classified as an expense (approveTxNoDoc, source=OPEN_BANKING) AND
    // plain manual entries (source=MANUAL, no transaction either) — both are
    // "the ידני / בנקאות פתוחה" rows the archive's מקור העלאה filter offers.
    const nonDocExpenses = await this.expenseRepo.find({
      where: {
        userId: firebaseId,
        businessNumber,
        sourceDocumentId: IsNull(),
      },
      order: { date: 'DESC', id: 'DESC' },
    });

    const txItems: ArchivedItem[] = nonDocExpenses.map(e => ({
      id: e.id,
      itemType: 'EXPENSE',
      documentType: null,
      documentKind: null,
      name: e.supplier,
      amount: e.sum == null ? null : Number(e.sum),
      originalAmount: e.originalSum == null ? null : Number(e.originalSum),
      currency: e.originalCurrency || 'ILS',
      documentDate: e.date ? String(e.date) : null,
      uploadDate: e.loadingDate,
      source: e.source ?? (e.externalTransactionId ? RecordSource.OPEN_BANKING : RecordSource.MANUAL),
      status: this.simplifyExpenseStatus(e.approvalStatus),
      canResolve: canManageExpenses && e.approvalStatus === ExpenseApprovalStatus.PENDING,
      canReclassify: false,
      driveFileId: null,
      rejectionReason: null,
      vatReportPeriod: e.vatReportingDate ? String(e.vatReportingDate) : null,
      annualReportingYear: e.annualReportingYear ?? null,
      canManageExpenses,
    }));

    // Pending decisions live in slim; financial/display fields exist only in
    // the temporary bank cache. Missing cache is normal: do not project a row.
    const pendingSlimTransactions = await this.slimTransactionRepo.createQueryBuilder('slim')
      .innerJoinAndMapOne('slim.cache', FullTransactionCache, 'cache',
        'cache.userId = slim.userId AND cache.externalTransactionId = slim.externalTransactionId')
      .where('slim.userId = :uid AND slim.businessNumber = :bn', { uid: firebaseId, bn: businessNumber })
      .andWhere('slim.isRecognized = true AND slim.confirmed = false AND slim.matched_document_id IS NULL')
      .andWhere('slim.isRejected = false')
      .andWhere('slim.reviewDisposition IS NULL')
      .andWhere('NOT (' + cashflowExcludedSql('slim') + ')')
      .orderBy('cache.transactionDate', 'DESC').addOrderBy('slim.id', 'DESC').getMany();

    const pendingTransactionItems: ArchivedItem[] = pendingSlimTransactions.map(s => {
      const cache = (s as SlimTransaction & { cache: FullTransactionCache }).cache;
      const currency = (cache.currency ?? 'ILS').toUpperCase();
      const originalAmount = currency === 'ILS' || cache.amount == null
        ? null
        : Math.abs(Number(cache.amount));
      return {
        id: s.id,
        itemType: 'TRANSACTION',
        documentType: null,
        documentKind: null,
        name: cache.merchantName,
        documentDate: cache.transactionDate,
        uploadDate: s.createdAt,
        source: RecordSource.OPEN_BANKING,
        status: ArchiveItemStatus.PENDING,
        canResolve: canManageExpenses,
        canReclassify: false,
        driveFileId: null,
        rejectionReason: null,
        vatReportPeriod: s.vatReportingDate ? String(s.vatReportingDate) : null,
        annualReportingYear: s.annualReportingYear ?? null,
        canManageExpenses,
        amount: cache.ilsAmount != null
          ? Math.abs(Number(cache.ilsAmount))
          : cache.amount == null ? null : Math.abs(Number(cache.amount)),
        originalAmount,
        currency,
      };
    });

    const archiveItems = [...docItems, ...pendingInboxItems, ...txItems, ...pendingTransactionItems];
    const visibleItems = this.protectedPdf?.enabled()
      ? await this.protectedPdf.decorateArchive(firebaseId, businessNumber, archiveItems, canManageExpenses)
      : archiveItems;
    const scopedVisibleItems=this.emailStore?.enabled()?await this.emailStore.decorateArchive(firebaseId,businessNumber,visibleItems,canManageExpenses):visibleItems;
    const projected=this.analysisQueue?await this.decorateQueuedArchive(firebaseId,businessNumber,scopedVisibleItems,canManageExpenses):scopedVisibleItems;
    const completed=this.emailStore?.enabled()?await this.emailStore.completedArchive(firebaseId,businessNumber,projected):projected;
    if(this.emailStore?.enabled() && this.emailRouting){
      const seenSources=new Set<string>();
      for(const row of await this.emailStore.archiveSources(firebaseId)){
        try{
          const meta=typeof row.source_metadata_json==='string'?JSON.parse(row.source_metadata_json):row.source_metadata_json||{};
          const route=await this.emailRouting.initial(firebaseId,row.integration_id,meta.gmailFrom);
          if(route.initialBusiness!==businessNumber)continue;
          if(row.part_path.startsWith('link:')&&seenSources.has(row.part_path))continue;
          seenSources.add(row.part_path);
          await this.emailRouting.assertAllowed(firebaseId,row.integration_id,meta.gmailFrom);
          completed.push({id:-(2**42+parseInt(createHash('sha256').update(row.id).digest('hex').slice(0,8),16)),itemType:'DOCUMENT',documentType:null,documentKind:null,name:meta.gmailSubject||row.filename||'מסמך מהמייל',documentDate:null,uploadDate:row.created_at,source:RecordSource.EMAIL,status:ArchiveItemStatus.ERROR,sourceItemId:row.id,sourceIsLink:row.part_path.startsWith('link:'),processingIssue:row.error_code==='LINK_INVALID_FILE'?'INVALID_FILE':'DOWNLOAD_REQUIRED',sourceReason:row.error_code,canResolve:false,canReclassify:false,canManageExpenses,driveFileId:null,rejectionReason:null,vatReportPeriod:null,annualReportingYear:null} as any);
        }catch{}
      }
    }
    return completed.filter(item=>!(item as any).analysisActive).sort((a, b) => {
      const at = a.uploadDate ? new Date(a.uploadDate).getTime() : 0;
      const bt = b.uploadDate ? new Date(b.uploadDate).getTime() : 0;
      return bt - at;
    });
  }

  private recordSourceForImport(source: DocumentImportSource): RecordSource {
    if (
      source === DocumentImportSource.GMAIL ||
      source === DocumentImportSource.EMAIL_FORWARDING
    ) {
      return RecordSource.EMAIL;
    }
    if (source === DocumentImportSource.API_IMPORT) {
      return RecordSource.WHATSAPP;
    }
    return RecordSource.DRIVE;
  }

  private pendingInboxArchiveId(driveFileId: string): number {
    const prefix = createHash('sha256').update(driveFileId).digest('hex').slice(0, 8);
    return -Number.parseInt(prefix, 16) - 1;
  }

  /** Change a non-approved document between the archive's business
   * classifications. Moving back to PENDING also makes it an expense
   * candidate again; approval itself remains a separate atomic operation. */
  async reclassifyArchivedDocument(
    firebaseId: string,
    documentId: number,
    classification: ArchiveDocumentClassification,
    rejectionReason?: string | null,
  ): Promise<{ ok: true; documentId: number; classification: ArchiveDocumentClassification }> {
    if (classification === ArchiveDocumentClassification.FILED_ANNUAL) {
      await this.fileDocumentAsAnnual(firebaseId, documentId);
      return { ok: true, documentId, classification };
    }
    if (classification === ArchiveDocumentClassification.ARCHIVED) {
      await this.archiveDocument(firebaseId, documentId, ExtractedDocStatus.ARCHIVED);
      return { ok: true, documentId, classification };
    }
    if (classification === ArchiveDocumentClassification.REJECTED) {
      await this.archiveDocument(
        firebaseId,
        documentId,
        ExtractedDocStatus.REJECTED,
        rejectionReason,
      );
      return { ok: true, documentId, classification };
    }

    const user = await this.userRepo.findOne({ where: { firebaseId } });
    if (!user) throw new NotFoundException(`User not found for firebaseId`);
    const doc = await this.extractedDocRepo.findOne({ where: { id: documentId } });
    if (!doc) throw new NotFoundException(`Extracted document #${documentId} not found`);
    if (doc.userId !== user.index) {
      throw new HttpException('Not your document', HttpStatus.FORBIDDEN);
    }
    if (doc.deletedAt) {
      throw new BadRequestException('Document is deleted; restore it before changing its classification');
    }
    if (doc.status === ExtractedDocStatus.APPROVED || doc.confirmedExpenseId != null) {
      throw new BadRequestException('מסמך מאושר ניתן לשינוי רק דרך ההוצאה המקושרת');
    }

    await this.resetMatchedSlimAndCascadePair(doc, ExtractedDocStatus.PENDING_REVIEW);
    await this.extractedDocRepo.update(
      { id: documentId },
      {
        status: ExtractedDocStatus.PENDING_REVIEW,
        documentKind: DocumentKind.EXPENSE_INVOICE,
        confirmedExpenseId: null,
        rejectionReason: null,
        matchedTransactionId: null,
        matchStatus: null,
      },
    );
    if (doc.pairedWithDocumentId) {
      await this.extractedDocRepo.update(
        { id: doc.pairedWithDocumentId },
        {
          status: ExtractedDocStatus.PAIRED,
          confirmedExpenseId: null,
          rejectionReason: null,
          matchedTransactionId: null,
          matchStatus: null,
        },
      );
    }
    return { ok: true, documentId, classification };
  }

  /**
   * Soft-delete one Drive-backed document from "My archive". A multi-invoice
   * upload can have several ExtractedDocument rows sharing one driveFileId,
   * so the deletion timestamp is physical-file scoped rather than row scoped.
   *
   * The Drive file, OCR rows, accounting records and every link between them
   * are retained. The default archive view hides DELETED rows; users can
   * still select the deleted-status filter and preview the retained file.
   */
  async deleteArchivedDocument(
    firebaseId: string,
    documentId: number,
  ): Promise<{ ok: true; documentId: number; deletedDocumentRows: number }> {
    const user = await this.userRepo.findOne({ where: { firebaseId } });
    if (!user) throw new NotFoundException(`User not found for firebaseId`);

    const selected = await this.extractedDocRepo.findOne({ where: { id: documentId } });
    if (!selected) throw new NotFoundException(`Extracted document #${documentId} not found`);
    if (selected.userId !== user.index) {
      throw new HttpException('Not your document', HttpStatus.FORBIDDEN);
    }
    if (selected.status === ExtractedDocStatus.APPROVED || selected.confirmedExpenseId != null) {
      throw new BadRequestException('לא ניתן למחוק מסמך מאושר מהארכיון; יש למחוק את ההוצאה המקושרת');
    }

    const fileRows = await this.extractedDocRepo.find({
      where: { driveFileId: selected.driveFileId },
    });
    if (fileRows.some(row => row.userId !== user.index)) {
      throw new HttpException('Drive file is referenced by another user', HttpStatus.FORBIDDEN);
    }
    if (fileRows.some(row => row.status === ExtractedDocStatus.APPROVED || row.confirmedExpenseId != null)) {
      throw new BadRequestException('לא ניתן למחוק קובץ הכולל מסמך מאושר; יש למחוק את ההוצאה המקושרת');
    }
    const documentIds = fileRows.map(row => row.id);
    if (!documentIds.length) {
      throw new NotFoundException(`No document rows found for Drive file`);
    }

    await this.extractedDocRepo.update(
      { id: In(documentIds) },
      { deletedAt: new Date() },
    );

    return {
      ok: true,
      documentId,
      deletedDocumentRows: documentIds.length,
    };
  }

  /** Restore a soft-deleted physical Drive document and every OCR row that
   * belongs to it. Its original lifecycle status and accounting links stay
   * untouched, which is why deletion is modeled separately from `status`. */
  async restoreArchivedDocument(
    firebaseId: string,
    documentId: number,
  ): Promise<{ ok: true; documentId: number; restoredDocumentRows: number }> {
    const user = await this.userRepo.findOne({ where: { firebaseId } });
    if (!user) throw new NotFoundException(`User not found for firebaseId`);

    const selected = await this.extractedDocRepo.findOne({ where: { id: documentId } });
    if (!selected) throw new NotFoundException(`Extracted document #${documentId} not found`);
    if (selected.userId !== user.index) {
      throw new HttpException('Not your document', HttpStatus.FORBIDDEN);
    }

    await this.emailStore?.assertRetained(selected.driveFileId);
    const fileRows = await this.extractedDocRepo.find({
      where: { driveFileId: selected.driveFileId },
    });
    if (fileRows.some(row => row.userId !== user.index)) {
      throw new HttpException('Drive file is referenced by another user', HttpStatus.FORBIDDEN);
    }

    const restoredDocumentRows = await this.restoreDeletedDocumentRows(fileRows);
    return { ok: true, documentId, restoredDocumentRows };
  }

  private async restoreDeletedDocumentRows(rows: ExtractedDocument[]): Promise<number> {
    const documentIds = rows.filter(row => row.deletedAt != null).map(row => row.id);
    if (!documentIds.length) return 0;
    await this.extractedDocRepo.update(
      { id: In(documentIds) },
      { deletedAt: null },
    );
    return documentIds.length;
  }

  /** Older automatically rejected duplicate rows predate rejectionReason.
   * Their raw diagnostic is durable, so project the same user-facing reason
   * without mutating production history. */
  private archiveRejectionReasonForDocument(doc: ExtractedDocument): string | null {
    if (doc.rejectionReason) return doc.rejectionReason;
    return doc.status === ExtractedDocStatus.REJECTED
      && doc.rawResponse?.startsWith('Duplicate of drive file ')
      ? 'קובץ כפול'
      : null;
  }

  /** Keep terminal document outcomes distinct so the archive never offers
   * pending-only actions for an archived/error row or labels an annual filing
   * as a generic approved expense. */
  private archiveItemStatusForDocument(
    doc: ExtractedDocument,
    approvalStatusByExpenseId: Map<number, ExpenseApprovalStatus | null>,
  ): ArchiveItemStatus {
    if (isNoInvoiceOutcome(doc)) return ArchiveItemStatus.NO_INVOICE_FOUND;
    if (doc.status === ExtractedDocStatus.REJECTED) return ArchiveItemStatus.REJECTED;
    if (doc.status === ExtractedDocStatus.NOT_AN_EXPENSE) return ArchiveItemStatus.FILED_ANNUAL;
    if (doc.status === ExtractedDocStatus.ARCHIVED) return ArchiveItemStatus.ARCHIVED;
    if (doc.status === ExtractedDocStatus.ERROR) return ArchiveItemStatus.ERROR;
    const linkedApprovalStatus = doc.confirmedExpenseId != null
      ? approvalStatusByExpenseId.get(doc.confirmedExpenseId)
      : null;
    if (linkedApprovalStatus === ExpenseApprovalStatus.APPROVED) return ArchiveItemStatus.APPROVED;
    return ArchiveItemStatus.PENDING;
  }

  /** Folds ExpenseApprovalStatus into the archive page's 3-state vocabulary. */
  private simplifyExpenseStatus(status: ExpenseApprovalStatus | null): ArchiveItemStatus {
    if (status === ExpenseApprovalStatus.REJECTED || status === ExpenseApprovalStatus.NOT_AN_EXPENSE) {
      return ArchiveItemStatus.REJECTED;
    }
    if (status === ExpenseApprovalStatus.APPROVED) return ArchiveItemStatus.APPROVED;
    return ArchiveItemStatus.PENDING;
  }

}

/** A row on the ארכיון שלי (unified archive) page — `GET /documents/me/archived`. */
export interface ArchivedItem {
  routingNote?: string | null;
  /** ExtractedDocument.id, Expense.id or SlimTransaction.id — not globally
   *  unique across item types, so callers must disambiguate with `itemType`. */
  id: number;
  itemType: 'DOCUMENT' | 'EXPENSE' | 'TRANSACTION';
  /** ExtractedDocumentType value, or null for a transaction with no document. */
  documentType: string | null;
  /** D8 routing kind. Null for expense-only rows. */
  documentKind: DocumentKind | null;
  name: string;
  /** OCR'd document/expense date, independent of the upload timestamp. */
  documentDate: Date | string | null;
  uploadDate: Date | string | null;
  source: RecordSource;
  status: ArchiveItemStatus;
  /** True only for a visible ExtractedDocument still in PENDING_REVIEW. */
  canResolve: boolean;
  /** True for non-approved business classifications that may be changed. */
  canReclassify: boolean;
  canManageExpenses: boolean;
  driveFileId: string | null;
  rejectionReason: string | null;
  /** Expense.vatReportingDate for approved expenses and their source document. */
  vatReportPeriod: string | null;
  /** Expense.annualReportingYear for approved expenses and their source document. */
  annualReportingYear: number | null;
  /** ILS display amount; transaction rows retain originalAmount/currency too. */
  amount?: number | null;
  originalAmount?: number | null;
  currency?: string | null;
}
