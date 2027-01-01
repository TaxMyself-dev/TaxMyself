import { ConflictException } from '@nestjs/common';
import { DocumentStatusType, DocumentType } from '../enum';
import { DocumentsService } from './documents.service';

describe('DocumentsService explicit saved draft consumption', () => {
  function setup() {
    const manager = { getRepository: () => ({ findOne: jest.fn().mockResolvedValue(null), update: jest.fn() }) };
    const runner = {manager, connect: jest.fn(), startTransaction: jest.fn(), commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(), release: jest.fn()};
    const service = Object.create(DocumentsService.prototype) as any;
    service.dataSource = {createQueryRunner: () => runner};
    const draft = {id: 12, version: 3};
    service.drafts = {lockForIssuance: jest.fn().mockResolvedValue(draft), consume: jest.fn()};
    service.incrementGeneralIndex = jest.fn().mockResolvedValue({currentIndex: 700001});
    service.incrementCurrentIndex = jest.fn().mockResolvedValue({currentIndex: 60001});
    service.deleteDraft = jest.fn();
    service.saveDocInfo = jest.fn().mockResolvedValue({id: 72});
    service.saveLinesInfo = jest.fn();
    service.savePaymentsInfo = jest.fn();
    service.sharedService = { normalizeToMySqlDate: jest.fn(), buildReportPeriodLabel: jest.fn() };
    service.bookkeepingService = { createJournalEntry: jest.fn().mockResolvedValue({id: 1, entryNumber: 1}) };
    service.businessService = {getBusinessByNumber: jest.fn().mockResolvedValue({businessType: 'LICENSED'})};
    const payload = {draftId: 12, draftVersion: 3, docData: {issuerBusinessNumber: '777777715',
      docType: DocumentType.TAX_INVOICE, recipientId: '012345674', docDate: new Date().toISOString().slice(0, 10),
        sumBefDisBefVat: 100, disSum: 0, sumAftDisBefVAT: 100, vatSum: 18, sumAftDisWithVAT: 118, docNumber: '60000', docStatus: DocumentStatusType.PENDING_ALLOCATION},
      linesData: [{ unitQuantity: 1, sumBefVatPerUnit: 100, disBefVatPerLine: 0,
        sumAftDisBefVatPerLine: 100, vatPerLine: 18, sumAftDisWithVat: 118, vatOpts: 'EXCLUDE', vatRate: 18 }], paymentData: []};
    return {service, runner, payload, draft};
  }

  it('locks exact source before counters and consumes it before committing pending document', async () => {
    const {service, runner, payload, draft} = setup();
    const result = await service.createDoc(payload, 'owner');
    expect(result.id).toBe(72);
    expect(service.drafts.lockForIssuance).toHaveBeenCalledWith(runner.manager, 'owner', '777777715',
      12, 3, DocumentType.TAX_INVOICE);
    expect(service.drafts.lockForIssuance.mock.invocationCallOrder[0])
      .toBeLessThan(service.incrementGeneralIndex.mock.invocationCallOrder[0]);
    expect(service.drafts.consume).toHaveBeenCalledWith(runner.manager, draft, 72);
    expect(service.drafts.consume.mock.invocationCallOrder[0]).toBeLessThan(runner.commitTransaction.mock.invocationCallOrder[0]);
    expect(runner.commitTransaction).toHaveBeenCalledTimes(1);
    expect(runner.rollbackTransaction).not.toHaveBeenCalled();
  });

  it('rejects replay/concurrent issuance before reserving another official number', async () => {
    const {service, runner, payload} = setup();
    service.drafts.lockForIssuance.mockRejectedValue(new ConflictException('DRAFT_VERSION_CONFLICT'));
    await expect(service.createDoc(payload, 'owner')).rejects.toBeInstanceOf(ConflictException);
    expect(service.incrementGeneralIndex).not.toHaveBeenCalled();
    expect(service.saveDocInfo).not.toHaveBeenCalled();
    expect(service.drafts.consume).not.toHaveBeenCalled();
    expect(runner.rollbackTransaction).toHaveBeenCalledTimes(1);
  });

  it('leaves saved draft available when document persistence fails', async () => {
    const {service, runner, payload} = setup();
    service.saveDocInfo.mockRejectedValue(new Error('save failed'));
    await expect(service.createDoc(payload, 'owner')).rejects.toThrow('save failed');
    expect(service.drafts.consume).not.toHaveBeenCalled();
    expect(runner.commitTransaction).not.toHaveBeenCalled();
    expect(runner.rollbackTransaction).toHaveBeenCalledTimes(1);
  });

  it('rolls back source consumption when transaction commit fails', async () => {
    const {service, runner, payload} = setup();
    runner.commitTransaction.mockRejectedValue(new Error('commit failed'));
    await expect(service.createDoc(payload, 'owner')).rejects.toThrow('commit failed');
    expect(service.drafts.consume).toHaveBeenCalledTimes(1);
    expect(runner.rollbackTransaction).toHaveBeenCalledTimes(1);
  });

  it('retains ordinary issuance behavior when no explicit draft is supplied', async () => {
    const {service, payload} = setup();
    delete payload.draftId; delete payload.draftVersion;
    await expect(service.createDoc(payload, 'owner')).resolves.toMatchObject({success: true});
    expect(service.drafts.lockForIssuance).not.toHaveBeenCalled();
    expect(service.drafts.consume).not.toHaveBeenCalled();
  });
});
