import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';
import { SlimTransaction } from '../transactions/slim-transaction.entity';
import { Expense } from '../expenses/expenses.entity';
/**
 * Unit tests: ReportReviewService approve-* — supplier creation is never a
 * side effect of approving an expense (product decision, 2026-08-21).
 *
 * Context: expense approval used to default `saveAsSupplier` to `true`
 * (either from `overrides.saveAsSupplier ?? true`, or the row itself
 * always sending `true`), silently writing every "ספק חדש" row into the
 * Supplier master table on approve regardless of whether the user ever
 * opened the supplier bookmark dialog. Fixed by hardcoding `false` at
 * every ExpensesService.addExpense call site in approveMatched/
 * approveDocCash/approveTxNoDoc — the ONLY way a Supplier row gets
 * created/updated is now the explicit bookmark dialog
 * (ExpensesController's add-supplier/update-supplier).
 *
 * Uses the same `Object.create(ReportReviewService.prototype)` pattern as
 * report-review-classification.spec.ts's fakeThis, extended here to
 * exercise the real private helpers (loadMatchedPair/loadTxPair/
 * assertDocOwnership/buildExpenseAmountFromDoc/absIls — all resolve via
 * the real prototype chain) while mocking only the injected repos/services.
 */
import { ReportReviewService } from './report-review.service';
import { ExtractedDocument, ExtractedDocStatus } from '../documents/extracted-document.entity';
import { DocumentKind } from '../enum';

const FIREBASE_ID = 'client-1';
const BUSINESS_NUMBER = '123456789';

function makeFakeManager(findSlim: any, findDocument: any) {
  const update = jest.fn().mockResolvedValue({ affected: 1 });
  return { getRepository: jest.fn((entity) => ({
    findOne: entity === ExtractedDocument ? findDocument : findSlim,
    update,
  })) };
}

function makeService(addExpenseResult: any = { id: 999 }) {
  const svc: any = Object.create(ReportReviewService.prototype);
  svc.logger = { log: jest.fn(), error: jest.fn(), warn: jest.fn() };
  svc.docRepo = { findOne: jest.fn() };
  // These supplier-creation scenarios use transactions included in cashflow.
  const cashflowQuery = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getCount: jest.fn().mockResolvedValue(0),
  };
  svc.slimRepo = {
    findOne: jest.fn(),
    createQueryBuilder: jest.fn().mockReturnValue(cashflowQuery),
  };
  svc.cacheRepo = { findOne: jest.fn() };
  svc.userRepo = { findOne: jest.fn().mockResolvedValue({ index: 42 }) };
  svc.businessRepo = { findOne: jest.fn().mockResolvedValue({ businessType: 'LICENSED', vatReportingType: 'MONTHLY_REPORT' }) };
  svc.expensesService = { addExpense: jest.fn().mockResolvedValue(addExpenseResult) };
  svc.sharedService = { buildReportPeriodLabel: jest.fn().mockReturnValue('1/2026') };
  svc.dataSource = { transaction: jest.fn((cb: any) => cb(makeFakeManager(svc.slimRepo.findOne, svc.docRepo.findOne))) };
  return svc;
}

const baseDoc = {
  id: 1,
  status: ExtractedDocStatus.PENDING_REVIEW,
  businessNumber: BUSINESS_NUMBER,
  userId: 42,
  documentKind: DocumentKind.EXPENSE_INVOICE,
  matchedTransactionId: 5,
  pairedWithDocumentId: null,
  category: 'רכב ותחבורה',
  subCategory: 'דלק',
  vatPercent: 17,
  taxPercent: 45,
  supplier: 'דלק בע"מ',
  supplierId: '12345',
  invoiceNumber: 'INV-1',
  amount: 100,
  currency: 'ILS',
  date: '2026-01-05',
};

const baseSlim = {
  id: 5,
  businessNumber: BUSINESS_NUMBER,
  userId: FIREBASE_ID,
  hasPhysicalDocument: true,
  matchedDocumentId: null,
  isLocked: false,
  confirmed: false,
  externalTransactionId: 'ext-1',
  category: 'רכב ותחבורה',
  subCategory: 'דלק',
  vatPercent: 17,
  taxPercent: 45,
  subCategoryId: 10,
  reductionPercent: 0,
};

const baseCache = {
  userId: 42,
  externalTransactionId: 'ext-1',
  ilsAmount: 100,
  amount: 100,
  transactionDate: '2026-01-05',
  merchantName: 'דלק בע"מ',
};

describe('review approval preserves mixed document VAT', () => {
  it.each(['approveMatched', 'approveDocCash'])('%s forwards actual VAT and the split into the expense', async method => {
    const svc = makeService({ id: 999, sum: 1680 });
    svc.docRepo.findOne.mockResolvedValue({ ...baseDoc, amount: '1680', vat: '180', vatTaxableBase: '1000', vatExemptAmount: '500' });
    svc.slimRepo.findOne.mockResolvedValue({ ...baseSlim, matchedDocumentId: 1 });
    svc.cacheRepo.findOne.mockResolvedValue({ ...baseCache, amount: 1680, ilsAmount: 1680 });
    if (method === 'approveMatched') await svc.approveMatched(FIREBASE_ID, BUSINESS_NUMBER, 1, 5);
    else await svc.approveDocCash(FIREBASE_ID, BUSINESS_NUMBER, 1);
    expect(svc.expensesService.addExpense.mock.calls[0][0]).toEqual(expect.objectContaining({
      sum: 1680, documentVatAmount: 180, vatTaxableBase: 1000, vatExemptAmount: 500,
    }));
  });

  it('rejects inconsistent split before creating an expense', async () => {
    const svc = makeService();
    svc.docRepo.findOne.mockResolvedValue({ ...baseDoc, amount: '1680', vat: '180', vatTaxableBase: '1000', vatExemptAmount: '400' });
    await expect(svc.approveDocCash(FIREBASE_ID, BUSINESS_NUMBER, 1)).rejects.toThrow();
    expect(svc.expensesService.addExpense).not.toHaveBeenCalled();
  });
});

describe('ReportReviewService — approval never auto-creates a Supplier', () => {
  // The core guarantee: even if a caller still sends a legacy
  // `saveAsSupplier: true` in overrides (stale frontend build, direct API
  // call, etc.), it's ignored — the value is a hardcoded literal, not read
  // from the input at all.
  const rogueOverrides = { saveAsSupplier: true } as any;

  it('approveMatched: addExpense is always called with saveAsSupplier=false', async () => {
    const svc = makeService();
    svc.docRepo.findOne.mockResolvedValue({ ...baseDoc });
    svc.slimRepo.findOne.mockResolvedValue({ ...baseSlim, matchedDocumentId: 1 });
    svc.cacheRepo.findOne.mockResolvedValue({ ...baseCache });

    await svc.approveMatched(FIREBASE_ID, BUSINESS_NUMBER, 1, 5, rogueOverrides);

    expect(svc.expensesService.addExpense).toHaveBeenCalledTimes(1);
    const call = svc.expensesService.addExpense.mock.calls[0];
    expect(call[3]).toBe(false); // (dto, firebaseId, businessNumber, saveAsSupplier, ...)
  });

  it('approveDocCash: addExpense is always called with saveAsSupplier=false', async () => {
    const svc = makeService();
    svc.docRepo.findOne.mockResolvedValue({ ...baseDoc, matchedTransactionId: null });

    await svc.approveDocCash(FIREBASE_ID, BUSINESS_NUMBER, 1, rogueOverrides);

    expect(svc.expensesService.addExpense).toHaveBeenCalledTimes(1);
    const call = svc.expensesService.addExpense.mock.calls[0];
    expect(call[3]).toBe(false);
  });

  it('approveTxNoDoc: addExpense is always called with saveAsSupplier=false', async () => {
    const svc = makeService();
    svc.slimRepo.findOne.mockResolvedValue({ ...baseSlim });
    svc.cacheRepo.findOne.mockResolvedValue({ ...baseCache });

    await svc.approveTxNoDoc(FIREBASE_ID, BUSINESS_NUMBER, 5, rogueOverrides);

    expect(svc.expensesService.addExpense).toHaveBeenCalledTimes(1);
    const call = svc.expensesService.addExpense.mock.calls[0];
    expect(call[3]).toBe(false);
  });

  it('approveMatched: still false with no overrides at all (the default/common case)', async () => {
    const svc = makeService();
    svc.docRepo.findOne.mockResolvedValue({ ...baseDoc });
    svc.slimRepo.findOne.mockResolvedValue({ ...baseSlim, matchedDocumentId: 1 });
    svc.cacheRepo.findOne.mockResolvedValue({ ...baseCache });

    await svc.approveMatched(FIREBASE_ID, BUSINESS_NUMBER, 1, 5);

    const call = svc.expensesService.addExpense.mock.calls[0];
    expect(call[3]).toBe(false);
  });
});


describe('review approval keeps cache confirmation atomic with slim', () => {
  it.each(['approveMatched', 'approveTxNoDoc'])('%s mirrors confirmation and period in the same transaction', async method => {
    const svc = makeService();
    svc.docRepo.findOne.mockResolvedValue({...baseDoc});
    svc.slimRepo.findOne.mockResolvedValue({...baseSlim, matchedDocumentId: method === 'approveMatched' ? 1 : null});
    svc.cacheRepo.findOne.mockResolvedValue({...baseCache});
    const updates = new Map<any, any>();
    const manager = {getRepository: (entity: any) => {
      if (!updates.has(entity)) updates.set(entity, {findOne: svc.slimRepo.findOne, update: jest.fn().mockResolvedValue({affected: 1})});
      return updates.get(entity);
    }};
    svc.dataSource.transaction.mockImplementation(async cb => cb(manager));
    if (method === 'approveMatched') await svc.approveMatched(FIREBASE_ID, BUSINESS_NUMBER, 1, 5);
    else await svc.approveTxNoDoc(FIREBASE_ID, BUSINESS_NUMBER, 5);
    expect(updates.get(SlimTransaction).update).toHaveBeenCalledWith({id: 5}, {confirmed: true, vatReportingDate: '1/2026'});
    expect(updates.get(FullTransactionCache).update).toHaveBeenCalledWith(
      {userId: FIREBASE_ID, externalTransactionId: 'ext-1'}, {confirmed: true, vatReportingDate: '1/2026'});
    expect(svc.expensesService.addExpense.mock.calls[0][4]).toBe(manager);
    if (method === 'approveTxNoDoc') {
      expect(updates.get(Expense).update).toHaveBeenCalledWith({id: 999}, expect.objectContaining({hasPhysicalDocumentSnapshot: true}));
    }
  });
  it.each(['approveMatched', 'approveTxNoDoc'])('%s does not swallow a cache write failure', async method => {
    const svc = makeService();
    svc.docRepo.findOne.mockResolvedValue({...baseDoc});
    svc.slimRepo.findOne.mockResolvedValue({...baseSlim, matchedDocumentId: method === 'approveMatched' ? 1 : null});
    svc.cacheRepo.findOne.mockResolvedValue({...baseCache});
    svc.dataSource.transaction.mockImplementation(async cb => cb({getRepository: entity => ({
      findOne: svc.slimRepo.findOne,
      update: entity === FullTransactionCache ? jest.fn().mockRejectedValue(new Error('cache write failed')) : jest.fn().mockResolvedValue({affected: 1})
    })}));
    const result = method === 'approveMatched' ? svc.approveMatched(FIREBASE_ID, BUSINESS_NUMBER, 1, 5) : svc.approveTxNoDoc(FIREBASE_ID, BUSINESS_NUMBER, 5);
    await expect(result).rejects.toThrow('cache write failed');
  });
});

describe('physical document declaration', () => {
  it('persists both setting and clearing under an owner/business scoped row lock', async () => {
    const svc = makeService();
    const row = { ...baseSlim, hasPhysicalDocument: false };
    const findOne = jest.fn().mockResolvedValue(row);
    const update = jest.fn().mockImplementation(async (_id, changes) => { Object.assign(row, changes); });
    svc.dataSource.transaction.mockImplementation(cb => cb({getRepository: () => ({findOne, update})}));
    await expect(svc.setPhysicalDocument(FIREBASE_ID, BUSINESS_NUMBER, 5, true)).resolves.toEqual({hasPhysicalDocument: true});
    expect(row.hasPhysicalDocument).toBe(true);
    await expect(svc.setPhysicalDocument(FIREBASE_ID, BUSINESS_NUMBER, 5, false)).resolves.toEqual({hasPhysicalDocument: false});
    expect(row.hasPhysicalDocument).toBe(false);
    expect(findOne).toHaveBeenCalledWith({where: {id: 5, userId: FIREBASE_ID, businessNumber: BUSINESS_NUMBER}, lock: {mode: 'pessimistic_write'}});
    expect(update).toHaveBeenLastCalledWith({id: 5}, {hasPhysicalDocument: false});
  });

  it.each([null, { ...baseSlim, confirmed: true }, { ...baseSlim, isLocked: true },
    { ...baseSlim, matchedDocumentId: 4 }])('rejects missing, approved, locked or digitally linked transactions', async row => {
    const svc = makeService();
    svc.slimRepo.findOne.mockResolvedValue(row);
    await expect(svc.setPhysicalDocument(FIREBASE_ID, BUSINESS_NUMBER, 5, true)).rejects.toThrow();
  });

  it.each(['true', 'false', 1, null, undefined])('rejects non-boolean declarations: %s', async value => {
    const svc = makeService();
    await expect(svc.setPhysicalDocument(FIREBASE_ID, BUSINESS_NUMBER, 5, value)).rejects.toThrow();
    expect(svc.dataSource.transaction).not.toHaveBeenCalled();
  });

  it('rechecks the persisted declaration at approval, even if a previous read was true', async () => {
    const svc = makeService();
    svc.slimRepo.findOne.mockResolvedValueOnce({...baseSlim}).mockResolvedValueOnce({...baseSlim, hasPhysicalDocument: false});
    svc.cacheRepo.findOne.mockResolvedValue({...baseCache});
    await expect(svc.approveTxNoDoc(FIREBASE_ID, BUSINESS_NUMBER, 5)).rejects.toThrow('מסמך פיזי');
    expect(svc.expensesService.addExpense).not.toHaveBeenCalled();
  });

  it('does not approve a transaction owned by a different user', async () => {
    const svc = makeService();
    svc.slimRepo.findOne.mockResolvedValue({...baseSlim, userId: 'another-owner'});
    svc.cacheRepo.findOne.mockResolvedValue({...baseCache});
    await expect(svc.approveTxNoDoc(FIREBASE_ID, BUSINESS_NUMBER, 5)).rejects.toThrow('caller');
    expect(svc.expensesService.addExpense).not.toHaveBeenCalled();
  });

  it('returns the persisted declaration in preview even without a digital document', () => {
    const svc = makeService();
    expect(svc.toTxSummary({...baseSlim, hasPhysicalDocument: true}, {...baseCache, transactionDate: '2026-01-05'}).hasPhysicalDocument).toBe(true);
    expect(svc.toTxSummary({...baseSlim, hasPhysicalDocument: false}, {...baseCache, transactionDate: '2026-01-05'}).hasPhysicalDocument).toBe(false);
  });
});
