import { FullTransactionCache } from './full-transaction-cache.entity';
import { NotFoundException } from '@nestjs/common';
import { ArchiveItemStatus, ExpenseReportScope, RecordSource } from '../enum';
import { DocumentsService } from '../documents/documents.service';
import { Expense } from '../expenses/expenses.entity';
import { ReportReviewService } from '../reports/report-review.service';
import { SlimTransaction } from './slim-transaction.entity';
import { TransactionProcessingService } from './transaction-processing.service';

const CACHE_ROW = {
  externalTransactionId: 'tx-1',
  userId: 'owner-1',
  billId: 9,
  businessNumber: '515151515',
  merchantName: 'Fuel Station',
  transactionDate: new Date('2026-09-15'),
  amount: -120.5,
  currency: 'USD',
  ilsAmount: 452.25,
};

describe('pending classified transaction archive', () => {
  it('stores classification and source reference without bank financial snapshots', async () => {
    const upsertSlimTransactions = jest.fn().mockResolvedValue(undefined);
    const cacheRepo = {
      findOne: jest.fn().mockResolvedValue(CACHE_ROW),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const fakeThis = {
      expensesService: { effectiveTransactionClassification: jest.fn().mockResolvedValue({}) },
      cacheRepo,
      slimRepo: { findOne: jest.fn().mockResolvedValue(null) },
      resolveStampPeriod: jest.fn().mockResolvedValue('9-10/2026'),
      upsertSlimTransactions,
      slimSourceReference: (TransactionProcessingService.prototype as any).slimSourceReference,
    };

    await TransactionProcessingService.prototype.classifyManually.call(
      fakeThis as any,
      'owner-1',
      {
        externalTransactionId: 'tx-1',
        category: 'Vehicle',
        subCategory: 'Fuel',
        vatPercent: 66,
        taxPercent: 45,
        reductionPercent: 0,
        isEquipment: false,
        isRecognized: true,
        reportScope: ExpenseReportScope.PNL,
      },
    );

    expect(upsertSlimTransactions).toHaveBeenCalledWith([
      expect.objectContaining({
        sourceRecordId: null,
        confirmed: false,
      }),
    ]);
    expect(Object.keys(upsertSlimTransactions.mock.calls[0][0][0]).some(key => key.endsWith('Snapshot'))).toBe(false);
  });

  it('projects unmatched recognized slim rows as pending TRANSACTION archive items', async () => {
    const queryBuilder: any = {
      innerJoinAndMapOne: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    const slimRepo = {
      find: jest.fn().mockResolvedValue([{
        id: 71,
        externalTransactionId: 'tx-1',
        cache: CACHE_ROW,
        vatReportingDate: '9-10/2026',
        annualReportingYear: 2026,
        createdAt: new Date('2026-10-01'),
      }]),
    };
    const fakeThis = {
      userRepo: { findOne: jest.fn().mockResolvedValue({ index: 4 }) },
      businessRepo: { findOne: jest.fn().mockResolvedValue({ id: 5 }) },
      sharedService: { isRepresentedByAccountant: jest.fn().mockResolvedValue(false) },
      extractedDocRepo: { createQueryBuilder: jest.fn().mockReturnValue(queryBuilder) },
      expenseRepo: { find: jest.fn().mockResolvedValue([]) },
      slimTransactionRepo: slimRepo,
      assertBusinessOwnership: (DocumentsService.prototype as any).assertBusinessOwnership,
    };
    const slimQuery = { ...queryBuilder, getMany: slimRepo.find };
    (slimRepo as any).createQueryBuilder = jest.fn().mockReturnValue(slimQuery);

    const result = await DocumentsService.prototype.getArchivedForUser.call(
      fakeThis as any,
      'owner-1',
      '515151515',
      false,
    );

    expect((slimRepo as any).createQueryBuilder).toHaveBeenCalledWith('slim');
    expect(slimQuery.where).toHaveBeenCalledWith(expect.any(String), { uid: 'owner-1', bn: '515151515' });
    expect(slimQuery.andWhere).toHaveBeenCalledWith(expect.stringContaining('DIRECT_CARD_BANK_PAYMENT'));
    expect(slimQuery.andWhere).toHaveBeenCalledWith('slim.isRejected = false');
    expect(slimQuery.innerJoinAndMapOne).toHaveBeenCalledWith('slim.cache', FullTransactionCache, 'cache',
      'cache.userId = slim.userId AND cache.externalTransactionId = slim.externalTransactionId');
    expect(result).toEqual([
      expect.objectContaining({
        id: 71,
        itemType: 'TRANSACTION',
        name: 'Fuel Station',
        source: RecordSource.OPEN_BANKING,
        status: ArchiveItemStatus.PENDING,
        canResolve: true,
        amount: 452.25,
        originalAmount: 120.5,
        currency: 'USD',
      }),
    ]);

    fakeThis.sharedService.isRepresentedByAccountant.mockResolvedValue(true);
    const representedResult = await DocumentsService.prototype.getArchivedForUser.call(
      fakeThis as any,
      'owner-1',
      '515151515',
      false,
    );
    expect(representedResult[0]).toEqual(expect.objectContaining({
      itemType: 'TRANSACTION',
      canResolve: false,
      canManageExpenses: false,
    }));
    slimRepo.find.mockResolvedValue([]);
    expect(await DocumentsService.prototype.getArchivedForUser.call(fakeThis as any, 'owner-1', '515151515', false)).toEqual([]);
  });

  it('cannot approve an old row after its cache has been cleared, even if legacy snapshots exist', async () => {
    const slim = {
      id: 71,
      externalTransactionId: 'tx-1',
      userId: 'owner-1',
      billId: 9,
      businessNumber: '515151515',
      confirmed: false,
      merchantNameSnapshot: 'Fuel Station',
      transactionDateSnapshot: new Date('2026-09-15'),
      amountSnapshot: -120.5,
      currencySnapshot: 'USD',
      ilsAmountSnapshot: 452.25,
    };
    const fakeThis = {
      slimRepo: {
        findOne: jest.fn().mockResolvedValue(slim),
        createQueryBuilder: () => ({
          where() { return this; }, andWhere() { return this; }, getCount: async () => 0,
        }),
      },
      cacheRepo: { findOne: jest.fn().mockResolvedValue(null) },
    };

    await expect((ReportReviewService.prototype as any).loadTxPair.call(
      fakeThis,
      'owner-1',
      '515151515',
      71,
    )).rejects.toBeInstanceOf(NotFoundException);
  });

  it('preserves the slim reporting period when archive approval creates the expense', async () => {
    const slim = {
      id: 71,
      userId: 'owner-1',
      hasPhysicalDocument: true,
      externalTransactionId: 'tx-1',
      category: 'Vehicle',
      subCategory: 'Fuel',
      vatPercent: 66,
      taxPercent: 45,
      reductionPercent: 0,
      vatReportingDate: '9-10/2026',
    };
    const cache = { ...CACHE_ROW, currency: 'ILS', ilsAmount: null };
    const expenseUpdate = jest.fn().mockResolvedValue({ affected: 1 });
    const slimUpdate = jest.fn().mockResolvedValue({ affected: 1 });
    const cacheUpdate = jest.fn().mockResolvedValue({ affected: 1 });
    const manager = {
      getRepository: jest.fn((entity) => {
        if (entity === Expense) return { update: expenseUpdate };
        if (entity === SlimTransaction) return { update: slimUpdate };
        if (entity === FullTransactionCache) return { update: cacheUpdate };
        throw new Error('Unexpected repository');
      }),
    };
    const fakeThis = {
      lockPhysicalDocumentTransaction: jest.fn().mockResolvedValue(slim),
      loadTxPair: jest.fn().mockResolvedValue({ slim, cache }),
      absIls: (ReportReviewService.prototype as any).absIls,
      dataSource: { transaction: jest.fn(async (run) => run(manager)) },
      expensesService: { addExpense: jest.fn().mockResolvedValue({ id: 88 }) },
      businessRepo: { findOne: jest.fn().mockResolvedValue({}) },
      sharedService: { buildReportPeriodLabel: jest.fn().mockReturnValue('11-12/2026') },
      logger: { log: jest.fn() },
    };

    await ReportReviewService.prototype.approveTxNoDoc.call(
      fakeThis as any,
      'owner-1',
      '515151515',
      71,
    );

    expect(expenseUpdate).toHaveBeenCalledWith(
      { id: 88 },
      { vatReportingDate: '9-10/2026', hasPhysicalDocumentSnapshot: true },
    );
    expect(slimUpdate).toHaveBeenCalledWith(
      { id: 71 },
      { confirmed: true, vatReportingDate: '9-10/2026' },
    );
    expect(cacheUpdate).toHaveBeenCalledWith(
      { userId: 'owner-1', externalTransactionId: 'tx-1' },
      { confirmed: true, vatReportingDate: '9-10/2026' },
    );
  });
});
