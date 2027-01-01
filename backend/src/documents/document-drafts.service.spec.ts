import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { In } from 'typeorm';
import { validate } from 'class-validator';
import { DocumentType } from '../enum';
import { DocumentDraft } from './document-draft.entity';
import { DocumentDraftsService } from './document-drafts.service';
import { SaveDocumentDraftDto } from './dtos/document-draft.dto';
import { CreateDocDto } from './dtos/create-doc.dto';

const dto = (): SaveDocumentDraftDto => ({businessNumber: 'business', docType: DocumentType.RECEIPT,
  payload: {docData: {recipientName: '', docDate: null}, linesData: [], paymentData: []}});
const active = () => ({id: 1, ownerFirebaseId: 'owner', businessNumber: 'business', version: 2,
  docType: DocumentType.RECEIPT, status: 'ACTIVE', payload: dto().payload} as DocumentDraft);

describe('DocumentDraftsService', () => {
  let repo: any, business: any, manager: any, service: DocumentDraftsService;
  beforeEach(() => {
    repo = {create: jest.fn(x => x), save: jest.fn(async x => x), find: jest.fn(async () => []),
      findOne: jest.fn(async () => active()), delete: jest.fn(async () => ({affected: 1}))};
    business = {getBusinessByNumber: jest.fn(async () => ({businessNumber: 'business'}))};
    manager = {getRepository: jest.fn(() => repo)};
    service = new DocumentDraftsService(repo, business, {transaction: async fn => fn(manager)} as any);
  });

  it('stores a partial draft without issuing or reserving a document number', async () => {
    const input = dto();
    Object.assign(input.payload.docData, {id: 99, docNumber: '123', generalDocIndex: '456', allocationNum: 'allocation', file: 'path'});
    const saved = await service.create('owner', 'verified-actor', input);
    expect(saved).toMatchObject({ownerFirebaseId: 'owner', createdBy: 'verified-actor',
      updatedBy: 'verified-actor', source: 'USER', status: 'ACTIVE', version: 1,
      payload: {docData: {issuerBusinessNumber: 'business', docType: DocumentType.RECEIPT, recipientName: ''}}});
    expect(saved.payload.docData.docNumber).toBeUndefined();
    expect(saved.payload.docData.id).toBeUndefined();
    expect(saved.payload.docData.allocationNum).toBeUndefined();
    expect(input.payload.docData.docNumber).toBe('123');
  });

  it.each(['create', 'list', 'get', 'update', 'remove'] as const)('checks business ownership for %s', async method => {
    business.getBusinessByNumber.mockResolvedValue(null);
    const calls = {
      create: () => service.create('owner', 'actor', dto()),
      list: () => service.list('owner', 'business'),
      get: () => service.get('owner', 'business', 1),
      update: () => service.update('owner', 'actor', 1, {...dto(), version: 2}),
      remove: () => service.remove('owner', 'business', 1, 2),
    };
    await expect(calls[method]()).rejects.toBeInstanceOf(ForbiddenException);
    expect(business.getBusinessByNumber).toHaveBeenCalledWith('business', 'owner');
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('does not query business lookup without a verified owner', async () => {
    await expect(service.list('', 'business')).rejects.toBeInstanceOf(ForbiddenException);
    expect(business.getBusinessByNumber).not.toHaveBeenCalled();
  });

  it('creates multiple drafts independently without saving official identities', async () => {
    const input = dto();
    Object.assign(input.payload.docData, {docNumber: '10000', generalDocIndex: '700001', allocationNum: '123',
      file: 'file', copyFile: 'copy', journalEntryId: 45, docStatus: 'OPEN'});
    input.payload.linesData = [{id: 8, generalDocIndex: '700001', description: 'partial line'}];
    const first = await service.create('owner', 'actor', input);
    const second = await service.create('owner', 'agent-actor', dto(), 'AGENT');
    expect(repo.save).toHaveBeenCalledTimes(2);
    expect(repo.delete).not.toHaveBeenCalled();
    expect(first.payload.docData).toMatchObject({issuerBusinessNumber: 'business', docType: DocumentType.RECEIPT});
    for (const key of ['docNumber', 'generalDocIndex', 'allocationNum', 'file', 'copyFile', 'journalEntryId', 'docStatus']) {
      expect(first.payload.docData).not.toHaveProperty(key);
    }
    expect(first.payload.linesData[0]).toEqual({description: 'partial line', issuerBusinessNumber: 'business'});
    expect(input.payload.docData.docNumber).toBe('10000');
    expect(second.source).toBe('AGENT');
  });

  it('lists summaries without exposing full payload or editor state', async () => {
    repo.find.mockResolvedValue([{...active(), editorState: {private: 'editor'}, payload: {
      docData: {recipientName: 'Customer', totalAmount: 118}, linesData: [{description: 'private'}], paymentData: []}}]);
    const result = await service.list('owner', 'business');
    expect(result[0]).toMatchObject({id: 1, recipientName: 'Customer', amount: 118});
    expect(result[0]).not.toHaveProperty('payload');
    expect(result[0]).not.toHaveProperty('editorState');
    expect(repo.find).toHaveBeenCalledWith(expect.objectContaining({where: {
      ownerFirebaseId: 'owner', businessNumber: 'business', status: 'ACTIVE'}}));
  });

  it('returns 404 for another owner draft without revealing it', async () => {
    repo.findOne.mockResolvedValue(null);
    await expect(service.get('owner', 'business', 15)).rejects.toBeInstanceOf(NotFoundException);
    expect(repo.findOne).toHaveBeenCalledWith({where: {
      id: 15, ownerFirebaseId: 'owner', businessNumber: 'business', status: In(['ACTIVE','ALLOC_WAIT'])}});
  });

  it('never exposes server-owned issuance state to the editor', async () => {
    repo.findOne.mockResolvedValue({...active(), status: 'ALLOC_WAIT', editorState: {last: {actor: 'private'}}});
    expect((await service.get('owner','business',1)).editorState).toBeNull();
  });

  it('updates exactly the requested draft under a row lock with version increment', async () => {
    const result = await service.update('owner', 'actor', 1, {...dto(), version: 2});
    expect(result.version).toBe(3);
    expect(result.updatedBy).toBe('actor');
    expect(repo.findOne).toHaveBeenCalledWith(expect.objectContaining({lock: {mode: 'pessimistic_write'}}));
  });

  it.each([undefined, 1, 3])('rejects missing or stale update version %s', async version => {
    await expect(service.update('owner', 'actor', 1, {...dto(), version}))
      .rejects.toBeInstanceOf(version === undefined ? BadRequestException : ConflictException);
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('refuses to edit or issue consumed drafts', async () => {
    repo.findOne.mockResolvedValue({...active(), status: 'CONSUMED', documentId: 72});
    await expect(service.update('owner', 'actor', 1, {...dto(), version: 2})).rejects.toBeInstanceOf(ConflictException);
    await expect(service.lockForIssuance(manager, 'owner', 'business', 1, 2, DocumentType.RECEIPT))
      .rejects.toBeInstanceOf(ConflictException);
  });

  it('deletes only the exact active owned draft/version', async () => {
    await service.remove('owner', 'business', 1, 2);
    expect(repo.delete).toHaveBeenCalledWith({id: 1, ownerFirebaseId: 'owner',
      businessNumber: 'business', status: 'ACTIVE', version: 2});
    repo.delete.mockResolvedValue({affected: 0});
    await expect(service.remove('owner', 'business', 1, 2)).rejects.toBeInstanceOf(ConflictException);
  });

  it('locks before issuance and consumes within the caller transaction', async () => {
    const row = await service.lockForIssuance(manager, 'owner', 'business', 1, 2, DocumentType.RECEIPT);
    await service.consume(manager, row, 72);
    expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({status: 'CONSUMED', documentId: 72, version: 3}));
    expect(repo.findOne).toHaveBeenCalledWith({where: {id: 1, ownerFirebaseId: 'owner',
      businessNumber: 'business'}, lock: {mode: 'pessimistic_write'}});
  });

  it('refuses type mismatch and stale issuance versions', async () => {
    await expect(service.lockForIssuance(manager, 'owner', 'business', 1, 2, DocumentType.TAX_INVOICE))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(service.lockForIssuance(manager, 'owner', 'business', 1, 1, DocumentType.RECEIPT))
      .rejects.toBeInstanceOf(ConflictException);
  });

  it.each([
    {docData: {}, linesData: [null], paymentData: []},
    {docData: [], linesData: [], paymentData: []},
    {docData: {}, linesData: {}, paymentData: []},
    {docData: {}, linesData: Array(501).fill({}), paymentData: []},
    {docData: {note: 'x'.repeat(512 * 1024)}, linesData: [], paymentData: []},
  ])('rejects malformed/oversized payload before persistence', async payload => {
    await expect(service.create('owner', 'actor', {...dto(), payload} as any)).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('bounds editor state along with payload and rejects non-object editor state', async () => {
    await expect(service.create('owner', 'actor', {...dto(), editorState: {text: 'x'.repeat(512 * 1024)}}))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(service.create('owner', 'actor', {...dto(), editorState: []} as any))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('does not allow HTTP callers to spoof actor or source', async () => {
    const errors = await validate(plainToInstance(SaveDocumentDraftDto, {...dto(), source: 'AGENT', createdBy: 'someone'}),
      {whitelist: true, forbidNonWhitelisted: true});
    expect(errors.map(e => e.property)).toEqual(expect.arrayContaining(['source', 'createdBy']));
  });

  it.each([{draftId: 1}, {draftVersion: 2}, {draftId: 1, draftVersion: null}])('requires paired issuance identity %j', async identity => {
    const errors = await validate(plainToInstance(CreateDocDto, identity));
    expect(errors.some(error => ['draftId', 'draftVersion'].includes(error.property))).toBe(true);
  });
});
