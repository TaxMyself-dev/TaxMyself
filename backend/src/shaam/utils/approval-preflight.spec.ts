import { DocumentStatusType, DocumentType } from '../../enum';
import { DocumentsService } from '../../documents/documents.service';
import { checkAllocationInput, checkAllocationNumbers, checkInvoiceDate, checkPendingInvoice } from './approval-preflight';

describe('allocation checks before numbering', () => {
  const now = new Date('2026-12-30T22:05:00Z'); // Dec 31 in Israel
  const invoice = {
    issuerBusinessNumber: '777777715', recipientId: '012345674',
    docType: DocumentType.TAX_INVOICE_RECEIPT, docStatus: DocumentStatusType.PENDING_ALLOCATION,
    docDate: '2026-12-31', docNumber: '10', sumBefDisBefVat: 120, disSum: 10,
    sumAftDisBefVAT: 110, vatSum: 16.2, sumAftDisWithVAT: 126.2, sumWithoutVat: 20,
  };
  const line = { unitQuantity: 2, sumBefVatPerUnit: 50, disBefVatPerLine: 10,
    sumAftDisBefVatPerLine: 90, vatPerLine: 16.2, sumAftDisWithVat: 106.2, vatOpts: 'INCLUDE', vatRate: 18 };
  const exempt = { ...line, unitQuantity: 1, sumBefVatPerUnit: 20, disBefVatPerLine: 0,
    sumAftDisBefVatPerLine: 20, vatPerLine: 0, sumAftDisWithVat: 20, vatOpts: 'WITHOUT' };
  it('allows mixed taxable and exempt items with a discount', () => {
    checkPendingInvoice(invoice, [line, exempt], now);
  });
  it('checks the actual transformed invoice before issuing, including exempt lines', async () => {
    const service = Object.create(DocumentsService.prototype);
    service.businessService = {getBusinessByNumber: jest.fn().mockResolvedValue({ businessType: 'LICENSED' })};
    const input = { docData: { ...invoice, docDate: new Date().toISOString().slice(0, 10),
      docVatRate: 18, totalVatApplicable: 100, totalWithoutVat: 20, totalDiscount: 10, totalVat: 16.2 },
      linesData: [line, exempt], paymentData: [] };
    const transformed = await service.transformDocumentData(input, 'owner');
    checkPendingInvoice(transformed.docData, transformed.linesData);
    input.docData.docDate = '2026-02-30';
    await expect(service.transformDocumentData(input, 'owner')).rejects.toMatchObject({
      response: { code: 'ALLOCATION_PREFLIGHT', field: 'invoice_date' },
    });
  });
  it('uses inclusive Israeli calendar bounds, including leap day', () => {
    for (const date of ['2025-12-31', '2027-01-30']) expect(checkInvoiceDate(date, now)).toBe(date);
    for (const date of ['2025-12-30', '2027-01-31', '2026-02-29', '2026-12-31x', ''])
      expect(() => checkInvoiceDate(date, now)).toThrow();
    expect(checkInvoiceDate('2023-02-28', new Date('2024-02-29T12:00Z'))).toBe('2023-02-28');
  });
  it('rejects excess precision before DTO rounding', () => {
    expect(() => checkAllocationInput({docDate: new Date(), totalVatApplicable: 1,
      totalWithoutVat: 0, totalDiscount: 0.001, totalVat: 0.18})).toThrow();
  });
  it.each([
    { recipientId: '012345675' }, { issuerBusinessNumber: '123456789' },
    { docType: DocumentType.RECEIPT }, { allocationNum: '111111111' },
    { disSum: 121 }, { sumAftDisBefVAT: 0 }, { sumAftDisWithVAT: 127 },
    { docVatRate: 17 }, { sumWithoutVat: 0 }, { vatSum: NaN }, { disSum: -1 }, { sumBefDisBefVat: 100000000 },
  ])('blocks malformed invoice %j', change => {
    expect(() => checkPendingInvoice({ ...invoice, ...change }, [line, exempt], now)).toThrow();
  });
  it.each([{ vatRate: 17 }, { vatPerLine: 0 }, { disBefVatPerLine: 11 },
    { sumAftDisBefVatPerLine: 100 }, { unitQuantity: 0 }, { unitQuantity: 2.00001 }, { sumBefVatPerUnit: 1000000 }, { vatOpts: 'BAD' }])('rejects line mismatch %j', change => {
    expect(() => checkPendingInvoice(invoice, [{ ...line, ...change }, exempt], now)).toThrow();
  });
  it('checks actual local counter limits', () => {
    checkAllocationNumbers(invoice.issuerBusinessNumber, 9999999, 30001);
    expect(() => checkAllocationNumbers(invoice.issuerBusinessNumber, 10000000, 30001)).toThrow();
    for (const n of ['000', '1e3', 2147483647, '1'.repeat(21)]) {
      expect(() => checkAllocationNumbers(invoice.issuerBusinessNumber, 1, n)).toThrow();
    }
  });
  it('does not open a transaction or consume a draft on a rejected invoice receipt', async () => {
    const service = Object.create(DocumentsService.prototype);
    service.dataSource = { createQueryRunner: jest.fn() };
    service.bookkeepingService = { createJournalEntry: jest.fn() };
    service.incrementGeneralIndex = jest.fn();
    service.incrementCurrentIndex = jest.fn();
    service.deleteDraft = jest.fn();
    service.savePaymentsInfo = jest.fn();
    await expect(service.createDoc({ docData: { ...invoice, recipientId: '012345675' },
      linesData: [line, exempt], draftId: 42 }, 'owner')).rejects.toMatchObject({
      response: { code: 'ALLOCATION_PREFLIGHT', field: 'customer_vat_number' },
    });
    for (const fn of [service.dataSource.createQueryRunner, service.incrementGeneralIndex,
      service.incrementCurrentIndex, service.deleteDraft, service.savePaymentsInfo,
      service.bookkeepingService.createJournalEntry]) expect(fn).not.toHaveBeenCalled();
  });
  it('rejects an exhausted locked series before either increment', async () => {
    const service = Object.create(DocumentsService.prototype);
    const findOne = jest.fn().mockResolvedValueOnce({currentIndex: 700000}).mockResolvedValueOnce({currentIndex: 0});
    const runner = { manager: {getRepository: () => ({ findOne })}, connect: jest.fn(),
      startTransaction: jest.fn(), rollbackTransaction: jest.fn(), release: jest.fn() };
    service.dataSource = { createQueryRunner: () => runner };
    service.incrementGeneralIndex = jest.fn();
    await expect(service.createDoc({ docData: { ...invoice, docDate: new Date() },
      linesData: [line, exempt] }, 'owner')).rejects.toMatchObject({response: { field: 'invoice_reference_number' }});
    expect(service.incrementGeneralIndex).not.toHaveBeenCalled();
    expect(runner.rollbackTransaction).toHaveBeenCalled();
  });
});
