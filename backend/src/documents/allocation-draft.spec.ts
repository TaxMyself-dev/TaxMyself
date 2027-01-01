import { ConflictException, HttpException } from '@nestjs/common';
import { DocumentStatusType, DocumentType } from '../enum';
import { DocumentDraft } from './document-draft.entity';
import { DocumentDraftsService } from './document-drafts.service';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { SettingDocuments } from './settingDocuments.entity';
import { ShaamAllocationOrchestratorService } from '../shaam/services/shaam-allocation-orchestrator.service';
import { guardSeries, summary, work } from './allocation-draft';

const business = '777777715';
const owner = 'owner';
const day = new Date().toISOString().slice(0, 10);
const success = {status: 200, approved: true, confirmation_number: '123456789'};
const copy = (value: any) => JSON.parse(JSON.stringify(value));

function setup(docType: DocumentType, invoiceDay = day) {
  const commit = jest.fn();
  let rows: any[] = [];
  let series: any = {[DocumentType.GENERAL]: 1000000, [docType]: 100};
  const repo = {
    create: (v: any) => v,
    save: async (v: any) => {
      if (!v.id) v.id = rows.length + 1;
      rows[v.id - 1] = copy(v);
      return v;
    },
    findOne: async ({where}: any) => copy(rows.find(row =>
      Object.entries(where).every(([key, value]) => row[key] === value)) ?? null),
    find: async () => rows.filter(row => row.status === 'ALLOC_HELD'),
  };
  const counters = {
    findOne: async ({where}: any) => ({...where, currentIndex: series[where.docType]}),
    save: async (row: any) => {series[row.docType] = row.currentIndex; return row;},
  };
  const docs = {update: jest.fn(), save: jest.fn()};
  const manager: any = {getRepository: (entity: any) =>
    entity === SettingDocuments ? counters : entity === DocumentDraft ? repo : docs};
  const dataSource: any = {...manager, manager, transaction: (fn: any) => fn(manager),
    createQueryRunner: () => {
      const before = copy({series, rows});
      return {manager, connect: jest.fn(), startTransaction: jest.fn(), commitTransaction: commit,
        rollbackTransaction: () => {series = before.series; rows = before.rows;}, release: jest.fn()};
    }};
  const businesses: any = {getBusinessByNumber: async () => ({businessType: 'LICENSED'})};
  const drafts = new DocumentDraftsService(repo as any, businesses, dataSource);
  const documents = Object.assign(Object.create(DocumentsService.prototype), {
    drafts, dataSource, businessService: businesses, deleteDraft: jest.fn(),
    saveDocInfo: jest.fn().mockImplementation(async () => ({id: 1})), saveLinesInfo: jest.fn(), savePaymentsInfo: jest.fn(),
    generatePdfPair: jest.fn().mockResolvedValue({originalFilePath: 'original', copyFilePath: 'copy'}),
    closeLinkedTransactionInvoiceParent: jest.fn(),
    sharedService: {normalizeToMySqlDate: (date: Date) => date.toISOString().slice(0, 10), buildReportPeriodLabel: () => 'period'},
    bookkeepingService: {createJournalEntry: jest.fn().mockResolvedValue({id: 10, entryNumber: 11})},
  });
  const controller = Object.assign(Object.create(DocumentsController.prototype), {documentsService: documents});
  const invoices = {submitApproval: jest.fn().mockResolvedValue(success)};
  const api = new ShaamAllocationOrchestratorService(docs as any, {find: async () => []} as any,
    dataSource, invoices as any, documents);
  const stage = (draft?: any, manual = false) => controller.createDoc({
    draftId: draft?.draftId, draftVersion: draft?.version,
    docData: {issuerBusinessNumber: business, businessType: 'LICENSED', docType, docNumber: '100',
      docStatus: DocumentStatusType.PENDING_ALLOCATION, manualReservation: manual,
      recipientId: draft ? '123456782' : '012345674', docDate: invoiceDay, docVatRate: 18,
      totalVatApplicable: 100, totalDiscount: 0, totalWithoutVat: 0, totalVat: 18},
    linesData: [{lineNumber: 1, unitQuantity: 1, sum: 100, vatOpts: 'EXCLUDE', vatRate: 18,
      vatPerLine: 18, sumAftDisWithVat: 118}],
    paymentData: docType === DocumentType.TAX_INVOICE_RECEIPT ?
      [{paymentMethod: 'CASH', paymentLineNumber: 1, paymentAmount: 118, paymentDate: invoiceDay}] : [],
  }, {user: {firebaseId: owner}});
  const send = (row: any) => api.requestDraft('fake', owner, business, {...row, action: 'request'});
  const finish = (row: any, action = 'without', allocationNumber?: string) =>
    api.finishDraft(owner, business, {...row, action, allocationNumber});
  return {stage, send, finish, documents, invoices, api, manager, drafts, commit,
    row: () => rows[0], next: () => series[docType]};
}

describe.each([DocumentType.TAX_INVOICE, DocumentType.TAX_INVOICE_RECEIPT])('allocation draft %s', type => {
  it('keeps a rejected draft out of the books and recomputes 100 → 101 with a fresh request identity', async () => {
    const c = setup(type);
    const first = await c.stage();
    expect(first.docNumber).toBeUndefined();
    c.invoices.submitApproval.mockRejectedValueOnce(new HttpException({errors: [
      {param: 'customer_vat_number', message: 'private-value'}]}, 400));
    const failed: any = await c.send(first);
    expect(failed.allocation).toMatchObject({state: 'VALIDATION_FAILED', field: 'customer_vat_number'});
    expect(JSON.stringify(c.row())).not.toContain('private-value');
    expect(c.next()).toBe(100);
    expect(c.documents.saveDocInfo).not.toHaveBeenCalled();
    expect(c.documents.savePaymentsInfo).not.toHaveBeenCalled();
    expect(c.documents.bookkeepingService.createJournalEntry).not.toHaveBeenCalled();
    expect(c.documents.generatePdfPair).not.toHaveBeenCalled();
    await expect(c.send(await c.stage())).resolves.toMatchObject({docNumber: '100'});
    const edited = await c.stage(failed);
    await expect(c.send(edited)).resolves.toMatchObject({docNumber: '101', allocationNum: '123456789'});
    const requests = c.invoices.submitApproval.mock.calls.map(([, payload]) => payload);
    expect(requests.map(p => p.invoice_reference_number)).toEqual(['100','100','101']);
    expect(new Set(requests.map(p => p.invoice_id)).size).toBe(3);
    expect(requests[2].customer_vat_number).toBe(123456782);
    expect(c.documents.bookkeepingService.createJournalEntry).toHaveBeenCalledTimes(2);
    expect(c.documents.savePaymentsInfo.mock.calls[1][1]).toHaveLength(type === DocumentType.TAX_INVOICE ? 0 : 1);
    expect(c.row().status).toBe('CONSUMED');
    await expect(c.send(edited)).rejects.toThrow();
  });

  it('issues once without allocation and needs no external connection', async () => {
    const c = setup(type);
    const draft = await c.stage();
    await expect(c.finish(draft)).resolves.toMatchObject({docNumber: '100', allocationNum: null});
    await expect(c.finish(draft)).rejects.toThrow();
    expect(c.documents.generatePdfPair).toHaveBeenCalledTimes(1);
    expect(c.documents.bookkeepingService.createJournalEntry).toHaveBeenCalledTimes(1);
    expect(c.invoices.submitApproval).not.toHaveBeenCalled();
  });

  it.each([400, 422, 401, 403, 429])('releases number on definitive HTTP %s and supports confirmed local issuance', async status => {
    const c = setup(type);
    c.invoices.submitApproval.mockRejectedValueOnce(new HttpException({errors:[{param:'invoice_date'}]},status));
    const waiting = await c.send(await c.stage());
    expect(c.next()).toBe(100);
    await expect(c.finish(waiting)).resolves.toMatchObject({docNumber:'100'});
    expect(c.invoices.submitApproval).toHaveBeenCalledTimes(1);
  });

  it('keeps a substantive refusal locked and resumes after verified approval without a second call', async () => {
    const c = setup(type);
    c.invoices.submitApproval.mockResolvedValueOnce({status:200,approved:false,confirmation_number:'0'});
    const held: any = await c.send(await c.stage());
    expect(held.allocation.state).toBe('REJECTED');
    await expect(c.finish(held)).rejects.toThrow();
    await expect(c.send(held)).rejects.toThrow();
    const [item] = await c.api.listUnknownAttempts();
    await c.api.resolveUnknown(item.attemptId,'admin',{action:'CONFIRMED_APPROVED',allocationNumber:'123456789',
      evidenceReference:'verified'} as any);
    await expect(c.finish(summary(c.row()),'approved')).resolves.toMatchObject({docNumber:'100'});
    expect(c.invoices.submitApproval).toHaveBeenCalledTimes(1);
  });

  it.each([408, 500])('holds the series on %s until verified resolution, rejects stale and foreign actions', async status => {
    const c = setup(type);
    const draft = await c.stage();
    await expect(c.api.requestDraft('fake','other',business,draft)).rejects.toThrow();
    await expect(c.api.requestDraft('fake',owner,'other',draft)).rejects.toThrow();
    c.invoices.submitApproval.mockRejectedValueOnce(new HttpException({}, status));
    const unknown = await c.send(draft);
    await expect(c.finish(unknown)).rejects.toThrow();
    await expect(c.send(unknown)).rejects.toThrow();
    await expect(c.stage(unknown)).rejects.toThrow();
    await expect(guardSeries(c.manager, owner, business, type)).rejects.toThrow(ConflictException);
    const [held] = await c.api.listUnknownAttempts();
    await c.api.resolveUnknown(held.attemptId, 'admin', {action:'CONFIRMED_NOT_ACCEPTED', evidenceReference:'ticket'} as any);
    await expect(c.api.resolveUnknown(held.attemptId, 'admin', {} as any)).rejects.toThrow();
    await expect(c.send(summary(c.row()))).resolves.toMatchObject({docNumber:'100'});
  });

  it('persists approval before local failure and retries local work only', async () => {
    const c = setup(type);
    c.documents.generatePdfPair.mockRejectedValueOnce(new Error('PDF failed'));
    await expect(c.send(await c.stage())).rejects.toThrow('PDF failed');
    expect(c.next()).toBe(100);
    expect(work(c.row()).last.state).toBe('APPROVED');
    const saved = summary(c.row());
    await expect(c.finish(saved)).rejects.toThrow();
    await expect(c.finish(saved,'approved')).resolves.toMatchObject({docNumber:'100'});
    expect(c.invoices.submitApproval).toHaveBeenCalledTimes(1);
  });

  it('completes the approved snapshot exactly once across Israeli midnight after PDF rollback', async () => {
    const invoiceDay = '2025-12-31';
    jest.useFakeTimers({now: new Date('2026-12-31T21:59:59Z')});
    try {
      const c = setup(type, invoiceDay);
      const draft = await c.stage();
      const original = copy(c.row().payload);
      const unsubmitted = await c.stage();
      c.documents.generatePdfPair.mockRejectedValueOnce(new Error('PDF failed'));
      await expect(c.send(draft)).rejects.toThrow('PDF failed');
      const saved = summary(c.row());
      expect(saved.allocation.state).toBe('APPROVED');
      expect(c.commit).not.toHaveBeenCalled();
      expect(c.next()).toBe(100);
      jest.setSystemTime(new Date('2026-12-31T22:00:01Z'));
      const expired = {response: {code: 'ALLOCATION_PREFLIGHT', field: 'invoice_date'}};
      await expect(c.stage()).rejects.toMatchObject(expired);
      await expect(c.send(unsubmitted)).rejects.toMatchObject(expired);
      await expect(c.finish(unsubmitted, 'approved')).rejects.toThrow();
      await expect(c.api.finishDraft('other', business, {...saved, action: 'approved'})).rejects.toThrow();
      await expect(c.finish(draft, 'approved')).rejects.toThrow();
      const stored = c.row().payload.docData;
      stored.docDate = '2025-02-30';
      await expect(c.finish(saved, 'approved')).rejects.toMatchObject(expired);
      stored.docDate = invoiceDay;
      stored.totalVat = 17;
      await expect(c.finish(saved, 'approved')).rejects.toMatchObject({response: {code: 'ALLOCATION_PREFLIGHT'}});
      stored.totalVat = original.docData.totalVat;
      await expect(c.finish(saved, 'approved')).resolves.toMatchObject({docNumber:'100', allocationNum:'123456789'});
      await expect(c.finish(saved, 'approved')).rejects.toThrow();
      expect(c.invoices.submitApproval).toHaveBeenCalledTimes(1);
      expect(c.row().payload).toEqual(original);
      expect(c.row().status).toBe('CONSUMED');
      expect(c.documents.generatePdfPair.mock.calls[1][0].docData).toMatchObject({
        docDate: new Date(invoiceDay), docNumber:'100', recipientId: '012345674', allocationNum: '123456789',
      });
      expect(c.documents.bookkeepingService.createJournalEntry.mock.calls[1][0]).toMatchObject({
        date: invoiceDay, documentTotal: 118, referenceId: 100,
      });
      expect(c.documents.savePaymentsInfo.mock.calls[1][1]).toHaveLength(type === DocumentType.TAX_INVOICE ? 0 : 1);
      expect(c.commit).toHaveBeenCalledTimes(1);
      expect(c.next()).toBe(101);
      await expect(guardSeries(c.manager, owner, business, type)).resolves.toBeUndefined();
    } finally {
      jest.useRealTimers();
    }
  });

  it('blocks an expired new submission if waiting for the series crosses midnight', async () => {
    jest.useFakeTimers({now: new Date('2026-12-31T21:59:59Z')});
    try {
      const c = setup(type, '2025-12-31');
      const draft = await c.stage();
      const counters = c.manager.getRepository(SettingDocuments);
      const current = counters.findOne;
      counters.findOne = async (query: any) => {
        jest.setSystemTime(new Date('2026-12-31T22:00:01Z'));
        return current(query);
      };
      await expect(c.send(draft)).rejects.toMatchObject({response:{code:'ALLOCATION_PREFLIGHT', field:'invoice_date'}});
      expect(c.invoices.submitApproval).not.toHaveBeenCalled();
      expect(c.row().status).toBe('ALLOC_WAIT');
      expect(c.next()).toBe(100);
    } finally {
      jest.useRealTimers();
    }
  });

  it('blocks double clicks and unknown malformed successes', async () => {
    const c = setup(type);
    const first = await c.stage();
    c.invoices.submitApproval.mockImplementationOnce(async () => {
      await expect(c.send(first)).rejects.toThrow();
      await expect(c.send(await c.stage())).rejects.toThrow();
      return {...success, confirmation_number: '0'};
    });
    await expect(c.send(first)).resolves.toMatchObject({allocation: {state:'UNKNOWN_OUTCOME'}});
    expect(c.invoices.submitApproval).toHaveBeenCalledTimes(1);
  });

  it('reserves but never posts on an explicit manual request until a valid number arrives', async () => {
    const c = setup(type);
    const first = await c.stage(undefined, true);
    expect(first.manual.docNumber).toBe('100');
    expect(c.documents.saveDocInfo).not.toHaveBeenCalled();
    await expect(c.finish(first,'manual','0')).rejects.toThrow();
    await expect(c.finish(first,'manual','123456789')).resolves.toMatchObject({docNumber:'100'});
  });
});
