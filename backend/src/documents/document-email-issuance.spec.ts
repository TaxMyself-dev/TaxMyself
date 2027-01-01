import { DocumentEmailQueue } from './document-email-queue.service';
import { DocumentsService } from './documents.service';
import { DocumentStatusType, DocumentType } from '../enum';
describe('recipient email issuance transaction', () => {
  let service: any;
  let runner: any;
  let payload: any;
  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const repo = { findOne: jest.fn().mockResolvedValue(null), save: jest.fn(async (row) => row), update: jest.fn() };
    runner = {
      manager: { getRepository: () => repo },
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
    };
    service = Object.create(DocumentsService.prototype);
    service.dataSource = { createQueryRunner: () => runner };
    service.incrementGeneralIndex = jest
      .fn()
      .mockResolvedValue({ currentIndex: 100 });
    service.incrementCurrentIndex = jest
      .fn()
      .mockResolvedValue({ currentIndex: 20 });
    service.deleteDraft = jest.fn();
    service.saveDocInfo = jest.fn().mockResolvedValue({ id: 99 });
    service.saveLinesInfo = jest.fn();
    service.savePaymentsInfo = jest.fn();
    service.generatePdfPair = jest
      .fn()
      .mockResolvedValue({
        original: Buffer.from('signed-original'),
        copy: Buffer.from('signed-copy'),
        originalFilePath: 'original-path', copyFilePath: 'copy-path',
      });
    service.deleteFromFirebase = jest.fn();
    service.businessService = {
      getBusinessByNumber: jest
        .fn()
        .mockResolvedValue({ businessName: 'Business' }),
    };
    service.documentEmailQueue = {
      enabled: () => true,
      enqueue: jest.fn().mockResolvedValue(7),
      kick: jest.fn(),
    };
    service.mailService = { sendMailWithAttachment: jest.fn() };
    service.downloadFromFirebase = jest.fn();
    payload = {
      docData: {
        issuerBusinessNumber: 'test',
        docType: DocumentType.PRICE_QUOTE,
        recipientName: 'Customer',
        recipientEmail: 'customer@example.test',
        sendEmailToRecipient: true,
      },
      linesData: [],
      paymentData: [],
    };
  });
  afterEach(() => jest.restoreAllMocks());
  it('persists email in the document transaction and dispatches only after commit', async () => {
    runner.commitTransaction.mockImplementation(() => {
      expect(service.documentEmailQueue.enqueue).toHaveBeenCalledWith(
        runner.manager,
        99,
        expect.objectContaining({
          to: 'customer@example.test',
          filePath: 'original-path',
        }),
      );
      expect(service.documentEmailQueue.kick).not.toHaveBeenCalled();
    });
    const result = await service.createDoc(payload, 'owner');
    expect(result.emailStatus).toBe('QUEUED');
    expect(service.documentEmailQueue.kick).toHaveBeenCalledWith(
      7,
      Buffer.from('signed-original'),
    );
    expect(service.mailService.sendMailWithAttachment).not.toHaveBeenCalled();
    expect(service.downloadFromFirebase).not.toHaveBeenCalled();
  });
  it('consumes the explicit draft in the same transaction before email dispatch', async () => {
    const draft={id:12,version:3};payload.draftId=12;payload.draftVersion=3;
    service.drafts={lockForIssuance:jest.fn().mockResolvedValue(draft),consume:jest.fn()};
    const result=await service.createDoc(payload,'owner');
    expect(result.emailStatus).toBe('QUEUED');
    expect(service.drafts.lockForIssuance).toHaveBeenCalledWith(runner.manager,'owner','test',12,3,DocumentType.PRICE_QUOTE);
    expect(service.drafts.consume).toHaveBeenCalledWith(runner.manager,draft,99);
    expect(service.documentEmailQueue.enqueue.mock.invocationCallOrder[0]).toBeLessThan(service.drafts.consume.mock.invocationCallOrder[0]);
    expect(service.drafts.consume.mock.invocationCallOrder[0]).toBeLessThan(runner.commitTransaction.mock.invocationCallOrder[0]);
    expect(runner.commitTransaction.mock.invocationCallOrder[0]).toBeLessThan(service.documentEmailQueue.kick.mock.invocationCallOrder[0]);
  });
  it('rolls back queued mail and signed files if consuming the source draft fails', async () => {
    payload.draftId=12;payload.draftVersion=3;
    service.drafts={lockForIssuance:jest.fn().mockResolvedValue({id:12}),consume:jest.fn().mockRejectedValue(Error('DRAFT_CONFLICT'))};
    await expect(service.createDoc(payload,'owner')).rejects.toThrow('DRAFT_CONFLICT');
    expect(service.documentEmailQueue.enqueue).toHaveBeenCalled();
    expect(runner.rollbackTransaction).toHaveBeenCalled();expect(runner.commitTransaction).not.toHaveBeenCalled();
    expect(service.documentEmailQueue.kick).not.toHaveBeenCalled();
    expect(service.deleteFromFirebase).toHaveBeenCalledWith('original-path');
    expect(service.deleteFromFirebase).toHaveBeenCalledWith('copy-path');
  });
  it('keeps an already committed document successful even if task activation unexpectedly throws',async()=>{
    service.documentEmailQueue.kick.mockRejectedValue(Error('enqueue unavailable'));
    const result=await service.createDoc(payload,'owner');expect(result.success).toBe(true);expect(result.emailStatus).toBe('QUEUED');
    expect(runner.commitTransaction).toHaveBeenCalledTimes(1);expect(runner.rollbackTransaction).not.toHaveBeenCalled();
  });
  it('actual tasks-mode issuance awaits only task creation, never the mail transport',async()=>{
    const env={...process.env};
    try {
      process.env.DOCUMENT_EMAIL_QUEUE_ENABLED='true';process.env.DOCUMENT_EMAIL_QUEUE_RUNNER='tasks';
      const delivery={sendMailWithAttachment:jest.fn(()=>new Promise(()=>{}))};
      const taskApi={enqueue:jest.fn().mockResolvedValue(false)};
      const queue=new DocumentEmailQueue({} as any,delivery as any,taskApi as any);
      jest.spyOn(queue,'enqueue').mockResolvedValue(7);service.documentEmailQueue=queue;
      const result=await service.createDoc(payload,'owner');
      expect(result.success).toBe(true);expect(result.emailStatus).toBe('QUEUED');
      expect(taskApi.enqueue).toHaveBeenCalledWith(7);expect(delivery.sendMailWithAttachment).not.toHaveBeenCalled();
      expect(runner.rollbackTransaction).not.toHaveBeenCalled();
    } finally {process.env=env;}
  });
  it('never activates external work while commit is unresolved',async()=>{
    let finish:()=>void;runner.commitTransaction.mockImplementation(()=>new Promise<void>(r=>finish=r));
    const creation=service.createDoc(payload,'owner');
    while(!runner.commitTransaction.mock.calls.length)await Promise.resolve();
    expect(service.documentEmailQueue.kick).not.toHaveBeenCalled();finish();await creation;
    expect(service.documentEmailQueue.kick).toHaveBeenCalledWith(7,Buffer.from('signed-original'));
    expect(service.mailService.sendMailWithAttachment).not.toHaveBeenCalled();
  });
  it('does not enqueue or commit while the copy upload is still in flight', async () => {
    delete service.generatePdfPair;
    service.preparePdfModel = jest.fn().mockResolvedValue({});
    service.documentPdfRenderer = {render:jest.fn().mockResolvedValue(Buffer.from('%PDF-rendered'))};
    service.fillFasterSigner = {sign:jest.fn().mockResolvedValue(Buffer.from('signed-original'))};
    let releaseCopy: (value: string) => void;
    let markCopyStarted: () => void;
    const copyStarted = new Promise<void>(resolve => {markCopyStarted=resolve;});
    service.uploadToFirebase = jest.fn(async (...args) => {
      if(args[5]==='original')return 'original-path';
      markCopyStarted();return new Promise<string>(resolve => {releaseCopy=resolve;});
    });
    const operation=service.createDoc(payload,'owner');
    await copyStarted;
    expect(service.documentEmailQueue.enqueue).not.toHaveBeenCalled();
    expect(runner.commitTransaction).not.toHaveBeenCalled();
    expect(service.documentEmailQueue.kick).not.toHaveBeenCalled();
    releaseCopy('copy-path');await operation;
    expect(runner.commitTransaction).toHaveBeenCalledTimes(1);
    expect(service.documentEmailQueue.kick).toHaveBeenCalledWith(7,Buffer.from('signed-original'));
  });
  it.each(['not-selected', 'no-recipient', 'pending-allocation'])(
    'does not queue/send when %s',
    async (reason) => {
      if (reason === 'not-selected')
        payload.docData.sendEmailToRecipient = false;
      if (reason === 'no-recipient') payload.docData.recipientEmail = null;
      if (reason === 'pending-allocation') {
        Object.assign(payload.docData, {
          issuerBusinessNumber: '777777715', docType: DocumentType.TAX_INVOICE, docNumber: '19',
          docStatus: DocumentStatusType.PENDING_ALLOCATION, recipientId: '012345674', docDate: new Date().toISOString().slice(0, 10),
        sumBefDisBefVat: 100, disSum: 0, sumAftDisBefVAT: 100, vatSum: 18, sumAftDisWithVAT: 118,
        });
        payload.linesData = [{ unitQuantity: 1, sumBefVatPerUnit: 100, disBefVatPerLine: 0,
        sumAftDisBefVatPerLine: 100, vatPerLine: 18, sumAftDisWithVat: 118, vatOpts: 'EXCLUDE', vatRate: 18 }];
        service.sharedService = { normalizeToMySqlDate: jest.fn(), buildReportPeriodLabel: jest.fn() };
        service.bookkeepingService = { createJournalEntry: jest.fn().mockResolvedValue({id: 1, entryNumber: 1}) };
      }
      await service.createDoc(payload, 'owner');
      expect(service.documentEmailQueue.enqueue).not.toHaveBeenCalled();
      expect(service.documentEmailQueue.kick).not.toHaveBeenCalled();
    },
  );
  it('never dispatches when commit fails', async () => {
    runner.commitTransaction.mockRejectedValue(Error('commit failed'));
    await expect(service.createDoc(payload, 'owner')).rejects.toThrow(
      'commit failed',
    );
    expect(runner.rollbackTransaction).toHaveBeenCalledTimes(1);
    expect(service.documentEmailQueue.kick).not.toHaveBeenCalled();
  });
  it('rolls back and cleans files if atomic enqueue fails', async () => {
    service.documentEmailQueue.enqueue.mockRejectedValue(
      Error('outbox unavailable'),
    );
    await expect(service.createDoc(payload, 'owner')).rejects.toThrow(
      'outbox unavailable',
    );
    expect(runner.commitTransaction).not.toHaveBeenCalled();
    expect(runner.rollbackTransaction).toHaveBeenCalledTimes(1);
    expect(service.deleteFromFirebase).toHaveBeenCalledTimes(2);
    expect(service.documentEmailQueue.kick).not.toHaveBeenCalled();
  });
  it('reuses signed original in compatibility mode without a storage roundtrip', async () => {
    service.documentEmailQueue.enabled = () => false;
    await service.createDoc(payload, 'owner');
    expect(service.mailService.sendMailWithAttachment).toHaveBeenCalledWith(
      'customer@example.test',
      expect.any(String),
      expect.any(String),
      Buffer.from('signed-original'),
      expect.any(String),
    );
    expect(service.downloadFromFirebase).not.toHaveBeenCalled();
  });
  it('preserves best-effort email behavior when compatibility delivery fails', async () => {
    service.documentEmailQueue.enabled = () => false;
    service.mailService.sendMailWithAttachment.mockRejectedValue(
      Error('mail down'),
    );
    await expect(service.createDoc(payload, 'owner')).resolves.toEqual(
      expect.objectContaining({ success: true }),
    );
    expect(runner.commitTransaction).toHaveBeenCalledTimes(1);
  });
});
