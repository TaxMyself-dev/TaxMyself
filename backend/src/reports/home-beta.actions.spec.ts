import { linkHomeDocuments, protectHistory, classifyHome } from './home-beta.actions';
import { ExtractedDocument } from '../documents/extracted-document.entity';
import { SlimTransaction } from '../transactions/slim-transaction.entity';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';
import { Bill } from '../transactions/bill.entity';

describe('home beta writes', () => {
  const row: any = {
    id: 'tx',
    name: 'Shop',
    billId: 2,
    amount: -118,
    currency: 'ILS',
    transactionId: 1,
    category: 'work',
    subCategory: 'office',
    documentId: null,
  };
  const cache: any = { ...row, merchantName: 'Shop', businessNumber: 'A', externalTransactionId: 'tx' };
  const slim: any = { ...cache, id: 1, isRecognized: true };
  const doc: any = {
    id: 10,
    status: 'pending_review',
    documentType: 'invoice',
    businessNumber: 'A',
    supplierId: 'abc',
    amount: '118',
    vat: '18',
    currency: 'ILS',
    driveFileId: 'A',
    documentKind: 'EXPENSE_INVOICE',
  };
  const receipt = { ...doc, id: 11, documentType: 'receipt', vat: null };
  function fixture() {
    const manager: any = {
      update: jest.fn(),
      query: jest.fn().mockResolvedValue([]),
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(async (entity, { where }) => {
        if (entity === FullTransactionCache) return cache;
        if (entity === SlimTransaction) return slim;
        if (entity === Bill) return { id: 2, businessNumber: 'A' };
        if (entity === ExtractedDocument && where.userId === 1 && where.businessNumber === 'A')
          return where.id === 10 ? doc : receipt;
        return null;
      }),
    };
    return manager;
  }
  it('links the receipt as primary and keeps the original invoice and VAT', async () => {
    const m = fixture();
    await linkHomeDocuments(m, 'owner', 1, 'A', row, [11, 10]);
    expect(m.update).toHaveBeenCalledWith(
      ExtractedDocument,
      expect.objectContaining({ id: 10 }),
      expect.objectContaining({ status: 'paired', pairedWithDocumentId: 11 }),
    );
    expect(m.update).toHaveBeenCalledWith(
      ExtractedDocument,
      expect.objectContaining({ id: 11 }),
      expect.objectContaining({ documentType: 'invoice_receipt_pair', vat: '18', pairedWithDocumentId: 10 }),
    );
    expect(m.update).toHaveBeenCalledWith(
      SlimTransaction,
      { id: 1, userId: 'owner' },
      { matchedDocumentId: 11 },
    );
  });
  it('rejects stale, foreign or locked targets before writes', async () => {
    for (const changed of [
      { ...cache, confirmed: true },
      { ...cache, isLocked: true },
      { ...cache, amount: -119 },
    ]) {
      const m = fixture();
      m.findOne.mockResolvedValueOnce(changed);
      await expect(linkHomeDocuments(m, 'owner', 1, 'A', row, [10])).rejects.toThrow();
      expect(m.update).not.toHaveBeenCalled();
    }
    await expect(linkHomeDocuments(fixture(), 'owner', 2, 'A', row, [10])).rejects.toThrow();
  });
  it('excludes protected, one-time and other bill or business rows across prior dates', async () => {
    const m = fixture();
    m.find.mockResolvedValue([{ externalTransactionId: '4', approvalStatus: 'APPROVED' }]);
    m.query.mockResolvedValue([{ kind: 'transaction', id: 5, vat: 1, tax: 2 }]);
    const rows = [
      {},
      { billId: 3 },
      { businessNumber: 'B' },
      { merchantName: 'Other' },
      {},
      {},
      {},
      { isLocked: true },
      { amount: 118 },
    ].map((v, i) => ({ ...cache, ...v, externalTransactionId: String(i) }));
    const entries = new Map<string, any>([
      ['5', { id: 5 }],
      ['6', { id: 6, classificationType: 'ONE_TIME' }],
    ]);
    expect(await protectHistory(m, 'owner', 1, 'A', row)(rows, entries)).toEqual(
      new Set(['1', '2', '3', '4', '5', '6', '7', '8']),
    );
  });
  it('uses scoped catalog defaults for the rule and saves custom decimals only for the focused payment', async () => {
    const m = fixture(),
      service: any = { classifyForHome: jest.fn() };
    const sub = {
      id: 6,
      name: 'fuel',
      category: { name: 'car' },
      approvalStatus: 'APPROVED',
      isPrivate: false,
      account: {
        isActive: true,
        type: 'expense',
        sectionId: 2,
        reportScope: 'pnl',
        recognitionType: 'RECOGNIZED',
        taxPercent: 45,
        vatPercent: 66.67,
      },
    };
    const catalog: any = {
      getMergedExpenseCatalog: async () => [sub],
      resolveSubCategory: async () => ({ subCategory: sub, ...sub.account }),
    };
    m.findOne
      .mockResolvedValueOnce(cache)
      .mockResolvedValueOnce(slim)
      .mockResolvedValueOnce({ businessNumber: 'A' })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...slim, subCategoryId: 6 });
    await classifyHome(
      m,
      service,
      catalog,
      { userId: 'owner', businessNumber: 'A' } as any,
      1,
      row,
      {
        id: 'tx',
        business: 'A',
        period: '2026-11',
        subId: 6,
        applyToMerchant: true,
        tax: 60,
        vat: 25.12,
        expectedCategory: 'work',
        expectedSubCategory: 'office',
        expectedDocument: null,
        billId: 2,
        name: 'Shop',
      },
      true,
    );
    expect(service.classifyForHome).toHaveBeenCalledWith(
      m,
      'owner',
      expect.objectContaining({ vatPercent: 66.67, taxPercent: 45 }),
      expect.any(Function),
    );
    expect(m.query).toHaveBeenCalledWith(expect.stringContaining('INSERT'), [
      'owner',
      'A',
      'transaction',
      1,
      'car',
      'fuel',
      25.12,
      60,
    ]);
  });
});
