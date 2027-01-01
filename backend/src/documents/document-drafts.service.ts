import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { DocumentType } from '../enum';
import { BusinessService } from '../business/business.service';
import { DocumentDraft, DocumentDraftPayload } from './document-draft.entity';
import { SaveDocumentDraftDto } from './dtos/document-draft.dto';

const documentTypes = [DocumentType.RECEIPT, DocumentType.TAX_INVOICE, DocumentType.TAX_INVOICE_RECEIPT,
  DocumentType.TRANSACTION_INVOICE, DocumentType.CREDIT_INVOICE, DocumentType.PRICE_QUOTE, DocumentType.WORK_ORDER];

@Injectable()
export class DocumentDraftsService {
  constructor(@InjectRepository(DocumentDraft) private readonly repo: Repository<DocumentDraft>,
    private readonly businesses: BusinessService, private readonly dataSource: DataSource) {}

  private async authorize(owner: string, business: string): Promise<void> {
    if (!owner || !business || !await this.businesses.getBusinessByNumber(business, owner)) {
      throw new ForbiddenException('Business access denied');
    }
  }

  private normalize(dto: SaveDocumentDraftDto): { payload: DocumentDraftPayload; editorState: Record<string, any> | null } {
    if (!documentTypes.includes(dto.docType)) throw new BadRequestException('Unsupported document type');
    if (dto.editorState != null && (typeof dto.editorState !== 'object' || Array.isArray(dto.editorState))) throw new BadRequestException('Invalid editor state');
    const p = dto.payload;
    if (!p || !p.docData || Array.isArray(p.docData) || typeof p.docData !== 'object'
      || !Array.isArray(p.linesData) || !Array.isArray(p.paymentData)
      || p.linesData.length > 500 || p.paymentData.length > 500
      || [...p.linesData, ...p.paymentData].some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
      throw new BadRequestException('Invalid draft payload');
    }
    let serialized: string;
    try { serialized = JSON.stringify({payload: p, editorState: dto.editorState ?? null}); }
    catch { throw new BadRequestException('Invalid draft payload'); }
    if (Buffer.byteLength(serialized, 'utf8') > 512 * 1024) throw new BadRequestException('Draft is too large');
    const clean = JSON.parse(serialized);
    // Identity is set by the authorized envelope; mutable drafts never own official identities.
    Object.assign(clean.payload.docData, {issuerBusinessNumber: dto.businessNumber, docType: dto.docType});
    for (const field of ['id', 'docNumber', 'generalDocIndex', 'allocationNum', 'docStatus', 'file', 'copyFile',
      'journalEntryId', 'journalEntryNumber', 'billingAttemptId', 'issueDate', 'issueHour']) delete clean.payload.docData[field];
    for (const row of [...clean.payload.linesData, ...clean.payload.paymentData]) {
      delete row.id; delete row.generalDocIndex; delete row.docNumber;
      row.issuerBusinessNumber = dto.businessNumber;
    }
    return {payload: clean.payload, editorState: clean.editorState};
  }

  /** Trusted agent adapters use this service with verified owner/actor context, never an HTTP source flag. */
  async create(owner: string, actor: string, dto: SaveDocumentDraftDto, source: 'USER' | 'AGENT' = 'USER', manager?: EntityManager) {
    await this.authorize(owner, dto.businessNumber);
    if (!actor) throw new ForbiddenException('Actor required');
    const clean = this.normalize(dto);
    const repo = manager ? manager.getRepository(DocumentDraft) : this.repo;
    return repo.save(repo.create({...clean, ownerFirebaseId: owner, businessNumber: dto.businessNumber,
      docType: dto.docType, schemaVersion: 1, version: 1, status: 'ACTIVE', source,
      createdBy: actor, updatedBy: actor, documentId: null}));
  }

  async list(owner: string, business: string) {
    await this.authorize(owner, business);
    // Do not transfer editor state or full content in list responses.
    const rows = await this.repo.find({where: {ownerFirebaseId: owner, businessNumber: business, status: 'ACTIVE'},
      order: {updatedAt: 'DESC', id: 'DESC'}, take: 200});
    return rows.map(row => ({id: row.id, businessNumber: row.businessNumber, docType: row.docType,
      version: row.version, source: row.source, createdAt: row.createdAt, updatedAt: row.updatedAt,
      recipientName: typeof row.payload.docData.recipientName === 'string' ? row.payload.docData.recipientName : null,
      amount: row.payload.docData.sumAftDisWithVAT ?? row.payload.docData.totalAmount ?? null}));
  }

  async get(owner: string, business: string, id: number) {
    await this.authorize(owner, business);
    const row = await this.repo.findOne({where: {id, ownerFirebaseId: owner, businessNumber: business, status: In(['ACTIVE', 'ALLOC_WAIT'])}});
    if (!row) throw new NotFoundException('Draft not found');
    if (row.status === 'ALLOC_WAIT') row.editorState = null;
    return row;
  }

  async update(owner: string, actor: string, id: number, dto: SaveDocumentDraftDto, manager?: EntityManager) {
    await this.authorize(owner, dto.businessNumber);
    if (!actor) throw new ForbiddenException('Actor required');
    if (!Number.isInteger(dto.version) || dto.version < 1) throw new BadRequestException('Draft version required');
    const clean = this.normalize(dto);
    const apply = async (manager: EntityManager) => {
      const repo = manager.getRepository(DocumentDraft);
      const row = await repo.findOne({where: {id, ownerFirebaseId: owner, businessNumber: dto.businessNumber},
        lock: {mode: 'pessimistic_write'}});
      this.assertVersion(row, dto.version);
      Object.assign(row, clean, {docType: dto.docType, updatedBy: actor, version: row.version + 1});
      return repo.save(row);
    };
    return manager ? apply(manager) : this.dataSource.transaction(apply);
  }

  async remove(owner: string, business: string, id: number, version: number) {
    await this.authorize(owner, business);
    if (!Number.isInteger(version) || version < 1) throw new BadRequestException('Draft version required');
    const result = await this.repo.delete({id, ownerFirebaseId: owner, businessNumber: business, status: 'ACTIVE', version});
    if (result.affected !== 1) throw new ConflictException({code: 'DRAFT_VERSION_CONFLICT', message: 'Draft changed or is no longer available'});
    return {success: true};
  }

  private assertVersion(row: DocumentDraft, version: number): void {
    if (!row || row.status !== 'ACTIVE' || row.version !== version) {
      throw new ConflictException({code: 'DRAFT_VERSION_CONFLICT', message: 'Draft changed or is no longer available'});
    }
  }

  /** Lock first, before reserving document counters. The caller's transaction owns consumption/rollback. */
  async lockForIssuance(manager: EntityManager, owner: string, business: string, id: number, version: number, docType: DocumentType) {
    await this.authorize(owner, business);
    if (!Number.isInteger(id) || !Number.isInteger(version) || version < 1) throw new BadRequestException('Draft identity required');
    const row = await manager.getRepository(DocumentDraft).findOne({
      where: {id, ownerFirebaseId: owner, businessNumber: business}, lock: {mode: 'pessimistic_write'}});
    if (row?.status !== 'ALLOC_WAIT' || row.version !== version) this.assertVersion(row, version);
    if (row.docType !== docType) throw new BadRequestException('Draft document type mismatch');
    return row;
  }

  async consume(manager: EntityManager, row: DocumentDraft, documentId: number) {
    row.status = 'CONSUMED';
    row.documentId = documentId;
    row.version += 1;
    await manager.getRepository(DocumentDraft).save(row);
  }
}
