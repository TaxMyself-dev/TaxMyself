import { DocumentDraft } from '../../documents/document-draft.entity';
import { listAllocationDrafts, lockedDraft, Outcome, reserve, summary, work } from '../../documents/allocation-draft';
import { CreateDocDto } from '../../documents/dtos/create-doc.dto';
import { checkPendingInvoice } from '../utils/approval-preflight';
import { isValidIsraeliId } from '../../shared/israeli-id';
import { encodeIssue, readIssue } from '../utils/allocation-issue';
import { isShaamAuthorizationRejection, markShaamAuthorizationRejection } from '../utils/shaam-authorization-error.util';
import {
  BadGatewayException, BadRequestException, ConflictException, HttpException,
  Injectable, Logger, NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomUUID } from 'crypto';
import { DataSource, Repository } from 'typeorm';
import { Documents } from '../../documents/documents.entity';
import { DocumentsService } from '../../documents/documents.service';
import { DocumentStatusType, DocumentType } from '../../enum';
import { ShaamApprovalDto } from '../dto/shaam-approval.dto';
import { DraftAllocationDto, RecipientCorrectionDto, ShaamAllocationResolutionDto } from '../dto/shaam-document-allocation.dto';
import { REQUEST_TIMEOUT_MS, ShaamEnvironment } from '../shaam.constants';
import { ShaamInvoiceAllocationAttempt } from '../entities/shaam-invoice-allocation-attempt.entity';
import {
  ShaamInvoiceAllocationAttemptState as AttemptState,
  ShaamInvoiceAllocationResolutionAction as ResolutionAction,
} from '../entities/shaam.enums';
import { ShaamInvoicesService } from './shaam-invoices.service';

import { ACCOUNTING_SOFTWARE_NUMBER } from '../utils/approval-preflight';
const LEASE_BUFFER_MS = 5000;

@Injectable()
export class ShaamAllocationOrchestratorService {
  private readonly logger = new Logger(ShaamAllocationOrchestratorService.name);

  constructor(
    @InjectRepository(Documents) private readonly documentsRepo: Repository<Documents>,
    @InjectRepository(ShaamInvoiceAllocationAttempt) private readonly attemptsRepo: Repository<ShaamInvoiceAllocationAttempt>,
    private readonly dataSource: DataSource,
    private readonly invoices: ShaamInvoicesService,
    private readonly documentsService: DocumentsService,
  ) {}

  async outstanding(owner: string, business: string) {
    return listAllocationDrafts(this.dataSource.manager, owner, business);
  }

  async finishDraft(owner: string, business: string, dto: DraftAllocationDto) {
    if (dto.action === 'request') throw new BadRequestException('Approval required');
    return this.documentsService.completeAllocationDraft(owner, business, dto.draftId, dto.version,
      dto.action, dto.allocationNumber);
  }

  async requestDraft(token: string, owner: string, business: string, dto: DraftAllocationDto) {
    const started = await this.dataSource.transaction(async manager => {
      const draft = await lockedDraft(manager, owner, business, dto.draftId, dto.version);
      const data = await this.documentsService.transformDocumentData({
        ...draft.payload, docData: {...draft.payload.docData, docStatus: DocumentStatusType.PENDING_ALLOCATION,
          docNumber: String(work(draft).initial), generalDocIndex: '0'},
      } as CreateDocDto, owner);
      checkPendingInvoice(data.docData, data.linesData);
      const attempt = await reserve(manager, draft);
      const payload = this.buildApprovalPayload({...data.docData, docNumber: attempt.reference,
        issueDate: new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Jerusalem'}).format(new Date(attempt.submittedAt))});
      // A technical identifier belongs to this submission, never to the provisional number.
      payload.invoice_id = attempt.requestId;
      return {payload, version: draft.version};
    });

    // Never hold a database transaction across the network. Lost/invalid responses
    // retain the reservation until an administrator reconciles this exact version.
    let state: Outcome = 'UNKNOWN_OUTCOME';
    let code: string | null = null;
    let allocation: string | null = null;
    let authFailure = false;
    try {
      const reply = await this.invoices.submitApproval(token, started.payload);
      const number = this.extractAllocationNumber(reply);
      if (reply.approved === true && number && /[1-9]/.test(number)) {
        state = 'APPROVED';
        allocation = number;
      } else if (reply.approved === false && (!number || !/[1-9]/.test(number))) {
        state = 'REJECTED';
        code = encodeIssue(reply);
      }
    } catch (error) {
      const failure = this.classifyFailure(error);
      if (failure.state === AttemptState.VALIDATION_FAILED) state = 'VALIDATION_FAILED';
      if (failure.state === AttemptState.DEFINITIVE_FAILURE) state = 'DEFINITIVE_FAILURE';
      code = failure.providerErrorCode;
      authFailure = isShaamAuthorizationRejection(error);
    }

    const staged = await this.dataSource.transaction(async manager => {
      const row = await lockedDraft(manager, owner, business, dto.draftId, started.version);
      const last = work(row).last;
      if (last.state !== 'PROCESSING' || last.requestId !== started.payload.invoice_id)
        throw new ConflictException('Stale provider response');
      Object.assign(last, {state, code, allocation});
      if (state === 'VALIDATION_FAILED' || state === 'DEFINITIVE_FAILURE') row.status = 'ALLOC_WAIT';
      row.version++;
      await manager.getRepository(DocumentDraft).save(row);
      return summary(row);
    });
    if (authFailure) throw markShaamAuthorizationRejection(new HttpException({allocation: staged.allocation}, 401));
    if (!allocation) return staged;
    return this.documentsService.completeAllocationDraft(owner, business, staged.draftId, staged.version, 'approved');
  }

  // Negative IDs distinguish draft reservations from legacy attempts on issued rows.
  // Include the version so stale admin decisions cannot resolve a later retry.
  private draftAttemptId(row: DocumentDraft) {
    return -(row.id * 1000000 + row.version);
  }

  private async resolveDraft(key: number, actor: string, dto: ShaamAllocationResolutionDto) {
    return this.dataSource.transaction(async manager => {
      const repo = manager.getRepository(DocumentDraft);
      const row = await repo.findOne({where: {id: Math.floor(-key / 1000000), status: 'ALLOC_HELD'},
        lock: {mode: 'pessimistic_write'}});
      if (!row || key !== this.draftAttemptId(row) ||
        !['UNKNOWN_OUTCOME', 'REJECTED', 'MANUAL'].includes(summary(row).allocation.state))
        throw new ConflictException('Draft no longer awaiting resolution');
      const last = work(row).last;
      const retry = dto.action === ResolutionAction.CONFIRMED_NOT_ACCEPTED;
      if (retry ? !!dto.allocationNumber : !/[1-9]/.test(dto.allocationNumber ?? ''))
        throw new BadRequestException('Invalid resolution');
      Object.assign(last, {state: retry ? 'NEVER_SENT' : 'APPROVED', allocation: dto.allocationNumber,
        resolution: dto.action, evidence: dto.evidenceReference, resolvedBy: actor, resolvedAt: new Date().toISOString()});
      row.status = retry ? 'ALLOC_WAIT' : 'ALLOC_HELD';
      row.version++;
      await repo.save(row);
      return {state: retry ? AttemptState.SAFE_TO_RETRY : AttemptState.APPROVED_MANUAL};
    });
  }

  async requestAndFinalize(
    accessToken: string, effectiveFirebaseId: string, actorFirebaseId: string,
    issuerBusinessNumber: string, docNumber: string, docType: DocumentType,
    correction?: RecipientCorrectionDto,
  ): Promise<any> {
    const document = await this.getDocument(issuerBusinessNumber, docNumber, docType);
    if (correction && (document.allocationNum || !actorFirebaseId || actorFirebaseId !== effectiveFirebaseId ||
        correction.confirmed !== true || !isValidIsraeliId(correction.recipientId) ||
        Number(correction.recipientId) < 10 || (correction.recipientName != null && !correction.recipientName.trim()))) {
      throw new BadRequestException('Invalid recipient correction');
    }
    if (document.allocationNum) return this.finalizeOrReturnExisting(effectiveFirebaseId, document);
    this.assertPending(document);
    const payload = this.buildApprovalPayload(document);
    if (correction) payload.customer_vat_number = Number(correction.recipientId);
    const started = await this.beginAttempt(
      document.id, this.hashPayload(payload), actorFirebaseId, effectiveFirebaseId, correction,
    );
    if (started.blockCode) this.throwBlocked(started.blockCode, await this.latestAttempt(document.id));
    const attempt = started.attempt!;
    this.logTransition(attempt, null, AttemptState.PROCESSING, 'approval_submit');

    try {
      const response = await this.invoices.submitApproval(accessToken, payload);
      const providerHttpStatus = response.status;
      const allocationNumber = this.extractAllocationNumber(response);
      if ((response?.approved === true && !allocationNumber) || (response?.approved === false && allocationNumber)) {
        await this.finishFailure(attempt, AttemptState.UNKNOWN_OUTCOME, providerHttpStatus, 'malformed_success');
        this.throwBlocked('ALLOCATION_OUTCOME_UNKNOWN', attempt);
      }
      if (response?.approved === false) {
        await this.finishFailure(attempt, AttemptState.REJECTED, providerHttpStatus, 'provider_rejection', encodeIssue(response));
        return { approved: false, allocationState: AttemptState.REJECTED, allocation: this.summary(attempt) };
      }
      if (response?.approved !== true) {
        await this.finishFailure(attempt, AttemptState.UNKNOWN_OUTCOME, providerHttpStatus, 'malformed_success');
        this.throwBlocked('ALLOCATION_OUTCOME_UNKNOWN', attempt);
      }
      await this.persistApproval(
        attempt.id,
        document.id,
        allocationNumber!,
        providerHttpStatus,
      );
      // The transaction reloads its own entity instance. Mirror the persisted
      // status on the caller instance so the transition log is accurate too.
      attempt.providerHttpStatus = providerHttpStatus;
      this.logTransition(attempt, AttemptState.PROCESSING, AttemptState.APPROVED, 'approval_persisted');
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      const failure = this.classifyFailure(error);
      await this.finishFailure(attempt, failure.state, failure.httpStatus, failure.category, failure.providerErrorCode);
      if (failure.state === AttemptState.UNKNOWN_OUTCOME) this.throwBlocked('ALLOCATION_OUTCOME_UNKNOWN', attempt);
      const safe = new HttpException({ allocation: this.summary(attempt) }, failure.httpStatus ?? 400);
      throw isShaamAuthorizationRejection(error) ? markShaamAuthorizationRejection(safe) : safe;
    }

    // Local finalization is deliberately outside the provider-call catch.
    // If PDF/upload/journal work fails, the persisted allocation remains
    // authoritative and a retry performs local work only.
    return this.finalizeOrReturnExisting(effectiveFirebaseId, document, attempt);
  }

  async getStatus(issuerBusinessNumber: string, docNumber: string, docType: DocumentType, admin = false): Promise<any> {
    const document = await this.getDocument(issuerBusinessNumber, docNumber, docType);
    const latest = await this.latestAttempt(document.id);
    if (latest?.state === AttemptState.PROCESSING && this.leaseExpired(latest)) {
      await this.finishFailure(latest, AttemptState.UNKNOWN_OUTCOME, null, 'lease_expired');
      latest.state = AttemptState.UNKNOWN_OUTCOME;
    }
    const state = document.allocationNum
      ? document.docStatus === DocumentStatusType.PENDING_ALLOCATION
        ? 'ALLOCATED_LOCAL_FINALIZATION_PENDING' : 'FINALIZED'
      : latest?.state ?? 'NEVER_SENT';
    const history = admin ? await this.attemptsRepo.find({
      where: { documentId: document.id }, order: { attemptNumber: 'DESC' }, take: 5,
    }) : undefined;
    let localField: string | undefined;
    if (state === 'NEVER_SENT' && document.docStatus === DocumentStatusType.PENDING_ALLOCATION) {
      try {
        this.buildApprovalPayload(document);
      } catch (error) {
        if (!(error instanceof BadRequestException)) throw error;
        localField = (error.getResponse() as any).allocation?.field;
      }
    }
    return {
      ...(latest ? this.summary(latest) : {}),
      ...(history ? { history: history.map(attempt => this.summary(attempt)) } : {}),
      ...(localField ? { field: localField } : {}),
      state,
      canCorrectRecipient: this.canCorrectRecipient(document, latest),
      canRequest: ['NEVER_SENT', AttemptState.SAFE_TO_RETRY, AttemptState.DEFINITIVE_FAILURE].includes(state),
      canFinalizeLocally: Boolean(document.allocationNum),
      requiresAdminResolution: state === AttemptState.UNKNOWN_OUTCOME,
      requestId: latest?.requestId ?? null,
      updatedAt: latest?.updatedAt ?? null,
    };
  }

  async listUnknownAttempts(): Promise<any[]> {
    const attempts = await this.attemptsRepo.find({
      where: { state: AttemptState.UNKNOWN_OUTCOME }, relations: { document: true }, order: { createdAt: 'ASC' },
    });
    const held = await this.dataSource.getRepository(DocumentDraft).find({where: {status: 'ALLOC_HELD'}});
    const drafts = held.filter(row => ['UNKNOWN_OUTCOME','REJECTED','MANUAL'].includes(summary(row).allocation.state))
      .map(row => {
        const {last} = work(row);
        return {attemptId: this.draftAttemptId(row), requestId: last.requestId,
          issuerBusinessNumber: row.businessNumber, docNumber: last.reference, docType: row.docType,
          state: summary(row).allocation.state, environment: this.environment(),
          submittedAt: last.submittedAt, unknownSince: row.updatedAt, failureCategory: 'draft',
          providerErrorCode: readIssue(last.code).code};
      });
    return [...drafts, ...attempts.map((attempt) => ({
      attemptId: attempt.id, requestId: attempt.requestId,
      issuerBusinessNumber: attempt.document.issuerBusinessNumber,
      docNumber: attempt.document.docNumber, docType: attempt.document.docType,
      state: attempt.state, environment: attempt.environment,
      submittedAt: attempt.submittedAt, unknownSince: attempt.unknownSince,
      httpStatus: attempt.providerHttpStatus, failureCategory: attempt.failureCategory,
      providerErrorCode: readIssue(attempt.providerErrorCode).code,
    }))];
  }

  async resolveUnknown(attemptId: number, actorFirebaseId: string, dto: ShaamAllocationResolutionDto): Promise<{ state: AttemptState }> {
    if (attemptId < 0) return this.resolveDraft(attemptId, actorFirebaseId, dto);
    const result = await this.dataSource.transaction(async (manager) => {
      const attemptRepo = manager.getRepository(ShaamInvoiceAllocationAttempt);
      const attempt = await attemptRepo.findOne({ where: { id: attemptId }, lock: { mode: 'pessimistic_write' } });
      if (!attempt) throw new NotFoundException('Allocation attempt not found');
      if (attempt.state !== AttemptState.UNKNOWN_OUTCOME) {
        throw new ConflictException({ code: 'ALLOCATION_ATTEMPT_NOT_UNKNOWN', message: 'Only an unknown attempt can be resolved' });
      }
      const now = new Date();
      attempt.resolutionAction = dto.action;
      attempt.resolutionEvidence = dto.evidenceReference;
      attempt.resolvedByFirebaseId = actorFirebaseId;
      attempt.resolvedAt = now;
      attempt.completedAt = now;
      if (dto.action === ResolutionAction.CONFIRMED_NOT_ACCEPTED) {
        if (dto.allocationNumber) throw new BadRequestException('allocationNumber is not allowed for this action');
        attempt.state = AttemptState.SAFE_TO_RETRY;
      } else {
        if (!dto.allocationNumber) throw new BadRequestException('allocationNumber is required');
        const document = await manager.getRepository(Documents).findOne({
          where: { id: attempt.documentId }, lock: { mode: 'pessimistic_write' },
        });
        if (!document) throw new NotFoundException('Document not found');
        if (document.allocationNum && document.allocationNum !== dto.allocationNumber) {
          throw new ConflictException('Document already has a different allocation number');
        }
        document.allocationNum = dto.allocationNumber;
        await manager.getRepository(Documents).save(document);
        attempt.state = AttemptState.APPROVED_MANUAL;
      }
      await attemptRepo.save(attempt);
      return attempt;
    });
    this.logTransition(result, AttemptState.UNKNOWN_OUTCOME, result.state, 'admin_resolution');
    return { state: result.state };
  }

  private canCorrectRecipient(doc: Documents, last: ShaamInvoiceAllocationAttempt | null): boolean {
    if (!last || !last.completedAt || last.environment !== this.environment() ||
        doc.docStatus !== DocumentStatusType.PENDING_ALLOCATION || doc.file || doc.copyFile ||
        doc.allocationNum || !doc.journalEntryId || !doc.recipientId ||
        ![DocumentType.TAX_INVOICE, DocumentType.TAX_INVOICE_RECEIPT].includes(doc.docType)) return false;
    const { field, code } = readIssue(last.providerErrorCode);
    if (code || (field && field !== 'customer_vat_number')) return false;
    const rejected = last.state === AttemptState.REJECTED && last.failureCategory === 'provider_rejection'
      && field === 'customer_vat_number';
    const invalid = last.state === AttemptState.VALIDATION_FAILED &&
      [400, 422].includes(last.providerHttpStatus ?? 0) &&
      ['validation', 'provider_validation'].includes(last.failureCategory ?? '') &&
      (field === 'customer_vat_number' || (!field && !isValidIsraeliId(doc.recipientId)));
    if (!rejected && !invalid) return false;
    try {
      const original = this.buildApprovalPayload(doc);
      return Math.abs(original.payment_amount + original.vat_amount - original.payment_amount_including_vat) <= 0.01 &&
        this.hashPayload(original) === last.payloadSha256;
    } catch { return false; }
  }

  private async beginAttempt(
    documentId: number, payloadSha256: string, actorFirebaseId: string, effectiveFirebaseId: string,
    correction?: RecipientCorrectionDto,
  ): Promise<{ attempt?: ShaamInvoiceAllocationAttempt; blockCode?: string }> {
    return this.dataSource.transaction(async (manager) => {
      const document = await manager.getRepository(Documents).findOne({
        where: { id: documentId }, lock: { mode: 'pessimistic_write' },
      });
      if (!document) throw new NotFoundException('Persisted invoice not found');
      if (document.allocationNum) return { blockCode: 'ALLOCATION_ALREADY_PERSISTED' };
      this.assertPending(document);
      const repo = manager.getRepository(ShaamInvoiceAllocationAttempt);
      const latest = await repo.findOne({
        where: { documentId }, order: { attemptNumber: 'DESC' }, lock: { mode: 'pessimistic_write' },
      });
      if (latest?.state === AttemptState.PROCESSING) {
        if (!this.leaseExpired(latest)) return { blockCode: 'ALLOCATION_REQUEST_IN_PROGRESS' };
        latest.state = AttemptState.UNKNOWN_OUTCOME;
        latest.unknownSince = new Date();
        latest.leaseExpiresAt = null;
        latest.failureCategory = 'lease_expired';
        await repo.save(latest);
        this.logTransition(latest, AttemptState.PROCESSING, AttemptState.UNKNOWN_OUTCOME, 'lease_expired');
        return { blockCode: 'ALLOCATION_OUTCOME_UNKNOWN' };
      }
      if (correction) {
        if (!latest || latest.requestId !== correction.rejectedRequestId ||
            !this.canCorrectRecipient(document, latest) || document.recipientId === correction.recipientId) {
          return { blockCode: 'ALLOCATION_CORRECTION_BLOCKED' };
        }
        const corrected = this.buildApprovalPayload(document);
        corrected.customer_vat_number = Number(correction.recipientId);
        if (this.hashPayload(corrected) !== payloadSha256) return { blockCode: 'ALLOCATION_DOCUMENT_CHANGED' };
      } else if (latest && ![AttemptState.SAFE_TO_RETRY, AttemptState.DEFINITIVE_FAILURE].includes(latest.state)) {
        return { blockCode: latest.state === AttemptState.UNKNOWN_OUTCOME ? 'ALLOCATION_OUTCOME_UNKNOWN' : 'ALLOCATION_ATTEMPT_TERMINAL' };
      }
      if (!correction && latest && latest.payloadSha256 !== payloadSha256) return { blockCode: 'ALLOCATION_DOCUMENT_CHANGED' };
      const now = new Date();
      const attempt = repo.create({
        documentId, attemptNumber: (latest?.attemptNumber ?? 0) + 1,
        requestId: randomUUID(), actorFirebaseId, effectiveFirebaseId,
        environment: this.environment(), state: AttemptState.PROCESSING, payloadSha256,
        leaseExpiresAt: new Date(now.getTime() + REQUEST_TIMEOUT_MS + LEASE_BUFFER_MS), submittedAt: now,
        providerHttpStatus: null, failureCategory: null, providerErrorCode: null,
        unknownSince: null, completedAt: null, resolutionAction: null,
        resolutionEvidence: null, resolvedByFirebaseId: null, resolvedAt: null,
        correctedAttemptId: correction ? latest!.id : null,
        previousRecipientId: correction ? document.recipientId : null,
        previousRecipientName: correction ? document.recipientName : null,
        portalRejectionConfirmed: correction?.confirmed ?? null,
      });
      await repo.save(attempt);
      if (correction && latest) {
        const recipientName = correction.recipientName?.trim() || document.recipientName;
        await manager.getRepository(Documents).update(documentId, {
          recipientId: correction.recipientId, recipientName,
        });
      }
      return { attempt };
    });
  }

  private async persistApproval(
    attemptId: number,
    documentId: number,
    allocationNum: string,
    providerHttpStatus: number,
  ): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const attemptRepo = manager.getRepository(ShaamInvoiceAllocationAttempt);
      const documentRepo = manager.getRepository(Documents);
      const attempt = await attemptRepo.findOne({ where: { id: attemptId }, lock: { mode: 'pessimistic_write' } });
      const document = await documentRepo.findOne({ where: { id: documentId }, lock: { mode: 'pessimistic_write' } });
      if (!attempt || !document) throw new NotFoundException('Allocation state disappeared');
      if (attempt.state !== AttemptState.PROCESSING) throw new ConflictException('Allocation attempt is no longer active');
      document.allocationNum = allocationNum;
      attempt.state = AttemptState.APPROVED;
      attempt.providerHttpStatus = providerHttpStatus;
      attempt.leaseExpiresAt = null;
      attempt.completedAt = new Date();
      await documentRepo.save(document);
      await attemptRepo.save(attempt);
    });
  }

  private async finishFailure(
    attempt: ShaamInvoiceAllocationAttempt, state: AttemptState, httpStatus: number | null,
    category: string, providerErrorCode: string | null = null,
  ): Promise<void> {
    const previous = attempt.state;
    attempt.state = state;
    attempt.providerHttpStatus = httpStatus;
    attempt.failureCategory = category.slice(0, 64);
    attempt.providerErrorCode = providerErrorCode;
    attempt.leaseExpiresAt = null;
    attempt.completedAt = new Date();
    attempt.unknownSince = state === AttemptState.UNKNOWN_OUTCOME ? new Date() : null;
    await this.attemptsRepo.save(attempt);
    this.logTransition(attempt, previous, state, category);
  }

  private classifyFailure(error: any): { state: AttemptState; httpStatus: number | null; category: string; providerErrorCode: string | null } {
    const status = error instanceof HttpException ? error.getStatus() : Number(error?.response?.status) || null;
    const response = error instanceof HttpException ? error.getResponse() : error?.response?.data;
    if (error instanceof BadRequestException && response?.['code'] === 'LOCAL_AMOUNT_MISMATCH') {
      return { state: AttemptState.VALIDATION_FAILED, httpStatus: null, category: 'local_amount_mismatch', providerErrorCode: null };
    }
    const providerErrorCode = encodeIssue(response);
    if (status === 400 || status === 422) return { state: AttemptState.VALIDATION_FAILED, httpStatus: status, category: 'provider_validation', providerErrorCode };
    if ([401, 403, 404, 406, 429].includes(status as number)) return { state: AttemptState.DEFINITIVE_FAILURE, httpStatus: status, category: 'provider_client_failure', providerErrorCode };
    return { state: AttemptState.UNKNOWN_OUTCOME, httpStatus: status, category: status && status >= 500 ? 'provider_server_failure' : 'transport_or_unknown', providerErrorCode };
  }

  private throwBlocked(code: string, attempt?: ShaamInvoiceAllocationAttempt | null): never {
    const messages: Record<string, string> = {
      ALLOCATION_REQUEST_IN_PROGRESS: 'בקשת ההקצאה עדיין מתבצעת. אין לשלוח בקשה נוספת.',
      ALLOCATION_OUTCOME_UNKNOWN: 'תוצאת הבקשה לרשות המסים אינה ידועה. השליחה החוזרת חסומה עד לבירור מנהל.',
      ALLOCATION_CORRECTION_BLOCKED: 'לא ניתן לתקן את הבקשה. יש לבדוק את פרטי הלקוח ואת מצב המסמך מחדש.',
      ALLOCATION_ATTEMPT_TERMINAL: 'הבקשה הסתיימה ללא הקצאה. יש לבדוק את הסטטוס לפני ניסיון נוסף.',
      ALLOCATION_DOCUMENT_CHANGED: 'פרטי המסמך השתנו מאז הניסיון הקודם ולכן השליחה החוזרת חסומה.',
      ALLOCATION_ALREADY_PERSISTED: 'מספר ההקצאה כבר נשמר; יש להשלים את ההפקה המקומית.',
    };
    throw new ConflictException({ code, ...(attempt ? { allocation: this.summary(attempt) } : {}), message: messages[code] ?? 'Allocation request is blocked' });
  }

  private async getDocument(issuerBusinessNumber: string, docNumber: string, docType: DocumentType): Promise<Documents> {
    const document = await this.documentsRepo.findOne({ where: { issuerBusinessNumber, docNumber, docType } });
    if (!document) throw new NotFoundException('Persisted invoice not found');
    return document;
  }
  private latestAttempt(documentId: number): Promise<ShaamInvoiceAllocationAttempt | null> {
    return this.attemptsRepo.findOne({ where: { documentId }, order: { attemptNumber: 'DESC' } });
  }
  private assertPending(document: Documents): void {
    if (document.docStatus !== DocumentStatusType.PENDING_ALLOCATION) throw new BadRequestException('Invoice is not pending allocation');
  }
  private async finalizeOrReturnExisting(userId: string, document: Documents, attempt?: ShaamInvoiceAllocationAttempt): Promise<any> {
    if (document.docStatus === DocumentStatusType.PENDING_ALLOCATION) {
      try {
        return await this.documentsService.finalizeAllocation(userId, {
          issuerBusinessNumber: document.issuerBusinessNumber, docNumber: document.docNumber, docType: document.docType,
        });
      } catch (error) {
        const latest = attempt ?? await this.latestAttempt(document.id);
        throw new HttpException({ allocation: {
          ...(latest ? this.summary(latest) : {}), state: 'ALLOCATED_LOCAL_FINALIZATION_PENDING',
        } }, error instanceof HttpException ? error.getStatus() : 500);
      }
    }
    return { success: true, docType: document.docType, docNumber: document.docNumber,
      generalDocIndex: document.generalDocIndex, allocationNum: document.allocationNum,
      file: document.file, copyFile: document.copyFile, docStatus: document.docStatus, alreadyFinalized: true };
  }

  private buildApprovalPayload(document: Documents): ShaamApprovalDto {
    const vatNumber = this.requiredVatNumber(document.issuerBusinessNumber, 'issuerBusinessNumber');
    return Object.assign(new ShaamApprovalDto(), {
      user_id: vatNumber, accounting_software_number: ACCOUNTING_SOFTWARE_NUMBER,
      amount_before_discount: Number(document.sumBefDisBefVat),
      customer_vat_number: this.requiredVatNumber(document.recipientId, 'recipientId'),
      discount: Number(document.disSum || 0), invoice_date: this.toApiDate(document.docDate, 'docDate'),
      invoice_id: `KT-${document.issuerBusinessNumber}-${document.generalDocIndex}`,
      invoice_issuance_date: this.toApiDate(document.issueDate, 'issueDate'),
      invoice_reference_number: document.docNumber, invoice_type: this.toShaamInvoiceType(document.docType),
      payment_amount: Number(document.sumAftDisBefVAT),
      payment_amount_including_vat: Number(document.sumAftDisWithVAT),
      vat_amount: Number(document.vatSum), vat_number: vatNumber,
    });
  }
  private hashPayload(payload: ShaamApprovalDto): string {
    const ordered = Object.keys(payload).sort().reduce<Record<string, unknown>>((value, key) => {
      value[key] = (payload as any)[key]; return value;
    }, {});
    return createHash('sha256').update(JSON.stringify(ordered)).digest('hex');
  }
  private leaseExpired(attempt: ShaamInvoiceAllocationAttempt): boolean {
    return !attempt.leaseExpiresAt || attempt.leaseExpiresAt.getTime() <= Date.now();
  }
  private environment(): ShaamEnvironment {
    return (process.env.SHAAM_ENV || '').toLowerCase() === ShaamEnvironment.PRODUCTION
      ? ShaamEnvironment.PRODUCTION : ShaamEnvironment.TSANDBOX;
  }
  private logTransition(attempt: ShaamInvoiceAllocationAttempt, fromState: AttemptState | null, toState: AttemptState, stage: string): void {
    this.logger.log('SHAAM allocation state transition', {
      operation: 'invoice_allocation', stage, requestId: attempt.requestId, attemptId: attempt.id,
      fromState, toState, environment: attempt.environment,
      httpStatus: attempt.providerHttpStatus, failureCategory: attempt.failureCategory,
    });
  }
  private summary(attempt: ShaamInvoiceAllocationAttempt) {
    return {
      state: attempt.state, requestId: attempt.requestId, submittedAt: attempt.submittedAt,
      ...readIssue(attempt.providerErrorCode),
      ...(attempt.failureCategory === 'provider_validation' ? { providerValidation: true } : {}),
      ...(attempt.failureCategory === 'local_amount_mismatch'
        ? { localAmountMismatch: true, field: 'payment_amount_including_vat' } : {}),
    };
  }
  private invalidField(field: string): never {
    throw new BadRequestException({ allocation: { state: 'LOCAL_VALIDATION', field } });
  }
  private requiredVatNumber(value: string | null | undefined, field: string): number {
    const normalized = String(value ?? '').trim();
    if (!/^\d{9}$/.test(normalized)) this.invalidField(field === 'recipientId' ? 'customer_vat_number' : 'vat_number');
    return Number(normalized);
  }
  private toApiDate(value: Date | string, field: string): string {
    const raw = String(value ?? '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) this.invalidField(field === 'docDate' ? 'invoice_date' : 'invoice_issuance_date');
    return [parsed.getFullYear(), String(parsed.getMonth() + 1).padStart(2, '0'), String(parsed.getDate()).padStart(2, '0')].join('-');
  }
  private toShaamInvoiceType(docType: DocumentType): number {
    if (docType === DocumentType.TAX_INVOICE) return 305;
    if (docType === DocumentType.TAX_INVOICE_RECEIPT) return 320;
    if (docType === DocumentType.CREDIT_INVOICE) return 330;
    this.invalidField('invoice_type');
  }
  private extractAllocationNumber(response: any): string | null {
    const value = response?.confirmation_number ?? response?.Confirmation_Number
      ?? response?.message?.confirmation_number ?? response?.message?.Confirmation_Number;
    if (value == null || String(value).trim() === '') return null;
    const normalized = String(value).trim();
    if (!/^\d{1,50}$/.test(normalized)) throw new BadGatewayException('SHAAM returned an invalid allocation number');
    return normalized;
  }
}
