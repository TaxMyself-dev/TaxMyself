import { TransactionProcessingService } from './transaction-processing.service';
import { ClassificationType } from './enums/classification-type.enum';
import { ExpensesService } from '../expenses/expenses.service';
import { CategoryType, ExpenseReportScope, RecognitionType } from '../enum';

describe('effective transaction classification and approval boundary', () => {
  function fixture(confirmed: boolean, isLocked = false) {
    const service: any = Object.create(TransactionProcessingService.prototype);
    const slim = { confirmed, isLocked, businessNumber: 'biz' };
    const personal = { category: 'vehicle', subCategory: 'fuel', subCategoryId: 91,
      vatPercent: 100, taxPercent: 100, reductionPercent: 0, isEquipment: false, isRecognized: true };
    Object.assign(service, {
      cacheRepo: { findOne: jest.fn().mockResolvedValue({ billId: 2, businessNumber: 'biz' }), update: jest.fn() },
      slimRepo: { findOne: jest.fn().mockResolvedValue(slim) },
      expensesService: {
        effectiveTransactionClassification: jest.fn().mockResolvedValue(personal),
        resolveTransactionSubCategory: jest.fn(),
      },
      resolveStampPeriod: jest.fn().mockResolvedValue('11/2026'),
      upsertSlimTransactions: jest.fn(), syncExpenseFromSlim: jest.fn(), slimSourceReference: jest.fn().mockReturnValue({}),
    });
    const dto = { externalTransactionId: 'tx', category: 'vehicle', subCategory: 'fuel', vatPercent: 66, taxPercent: 45 };
    return { service, dto, personal };
  }
  it('canonicalizes an unapproved manual pick to personal law even with stale input percentages', async () => {
    const { service, dto, personal } = fixture(false);
    await service.classifyManually('owner', dto);
    expect(service.upsertSlimTransactions).toHaveBeenCalledWith([expect.objectContaining({ ...personal, classificationType: ClassificationType.ONE_TIME })]);
    expect(service.cacheRepo.update).toHaveBeenCalledWith(expect.anything(), expect.objectContaining(personal));
    expect(service.syncExpenseFromSlim).not.toHaveBeenCalled();
  });
  it('uses the effective resolver to validate a system pick once and fails before persisting an invalid pick', async () => {
    const { service, dto, personal } = fixture(false);
    const pick = { ...dto, subCategoryId: 91 };
    await service.classifyManually('owner', pick, true, 'SYSTEM');
    expect(service.expensesService.resolveTransactionSubCategory).not.toHaveBeenCalled();
    expect(service.expensesService.effectiveTransactionClassification).toHaveBeenCalledTimes(1);
    expect(service.upsertSlimTransactions).toHaveBeenCalledWith([
      expect.objectContaining({ ...personal, classificationSource: 'SYSTEM' }),
    ]);

    service.upsertSlimTransactions.mockClear();
    service.cacheRepo.update.mockClear();
    service.expensesService.effectiveTransactionClassification.mockRejectedValueOnce(
      new Error('invalid category'),
    );
    await expect(service.classifyManually('owner', pick, true, 'SYSTEM')).rejects.toThrow('invalid category');
    expect(service.upsertSlimTransactions).not.toHaveBeenCalled();
    expect(service.cacheRepo.update).not.toHaveBeenCalled();
  });
  it('reuses a locked cache and absent slim row but still checks the submitted period', async () => {
    const { service, dto } = fixture(false);
    const cache = {
      userId: 'owner',
      externalTransactionId: 'tx',
      billId: 2,
      businessNumber: 'biz',
      transactionDate: new Date('2026-11-05'),
    };
    delete service.resolveStampPeriod;
    service.slimRepo.findOne.mockResolvedValue({ isLocked: true });
    service.businessRepo = { findOne: jest.fn().mockResolvedValue({}) };
    service.sharedService = {
      buildReportPeriodLabel: () => '11/2026',
      nextOpenPeriodLabels: () => ['12/2026'],
    };
    await expect(service.classifyManually('owner', dto, true, 'SYSTEM', {
      cache,
      slim: null,
    })).rejects.toMatchObject({ status: 423 });
    expect(service.cacheRepo.findOne).not.toHaveBeenCalled();
    expect(service.slimRepo.findOne).toHaveBeenCalledTimes(1);
    expect(service.slimRepo.findOne).toHaveBeenCalledWith({
      where: { userId: 'owner', businessNumber: 'biz', vatReportingDate: '11/2026', isLocked: true },
    });
    expect(service.upsertSlimTransactions).not.toHaveBeenCalled();
  });
  it('releases annual/deferred routing only when the user explicitly classifies that payment', async () => {
    const { service, dto } = fixture(false);
    service.slimRepo.findOne.mockResolvedValue({ id: 8, confirmed: false, businessNumber: 'biz', reviewDisposition: 'annual' });
    service.slimRepo.update = jest.fn();
    await service.classifyManually('owner', dto);
    expect(service.slimRepo.update).toHaveBeenCalledWith({ id: 8, userId: 'owner' }, {
      reviewDisposition: null, reviewDispositionDocumentId: null,
    });
  });
  it('keeps authorized manual editing of approved but unsubmitted transactions available', async () => {
    const { service, dto } = fixture(true);
    await service.classifyManually('owner', dto, false);
    expect(service.expensesService.effectiveTransactionClassification).not.toHaveBeenCalled();
    expect(service.syncExpenseFromSlim).toHaveBeenCalledWith('owner', expect.anything(), expect.objectContaining({ vatPercent: 66, taxPercent: 45 }));
  });
  it('blocks agent/represented classification mode on an approved transaction', async () => {
    const { service, dto } = fixture(true);
    await expect(service.classifyManually('owner', dto, true)).rejects.toThrow();
    expect(service.upsertSlimTransactions).not.toHaveBeenCalled();
  });
  it('blocks a submitted transaction for manual users as well', async () => {
    const { service, dto } = fixture(true, true);
    await expect(service.classifyManually('owner', dto, false)).rejects.toMatchObject({ status: 423 });
    expect(service.upsertSlimTransactions).not.toHaveBeenCalled();
  });
  it.each(['USER', 'SYSTEM'])('saves %s private fuel and reapplies it on a repeated pull', async (origin) => {
    const { service, dto, personal } = fixture(false);
    const expenseService = Object.create(ExpensesService.prototype);
    const resolved = {
      ...personal,
      subCategory: { id: 91, name: 'fuel', isPrivate: false, category: { name: 'vehicle', type: CategoryType.EXPENSE } },
      reportScope: ExpenseReportScope.PNL,
      recognitionType: RecognitionType.RECOGNIZED,
    };
    Object.assign(expenseService, {
      catalogContextService: { forUser: jest.fn() },
      catalogService: {
        resolveByName: jest.fn().mockResolvedValue(resolved),
        refreshPendingClassifications: jest.fn(),
      },
    });
    service.expensesService = expenseService;
    await service.classifyManually('owner', { ...dto, privateOverride: true }, origin === 'SYSTEM', origin);
    const [[slim]] = service.upsertSlimTransactions.mock.calls[0];
    const expected = {
      category: 'vehicle', subCategory: 'fuel', subCategoryId: 91,
      vatPercent: 0, taxPercent: 0, reductionPercent: 0, isRecognized: false,
      privateOverride: true, classificationType: ClassificationType.ONE_TIME, classificationSource: origin,
    };
    expect(slim).toMatchObject(expected);
    expect(service.cacheRepo.update).toHaveBeenCalledWith(
      { userId: 'owner', externalTransactionId: 'tx' }, expect.objectContaining(expected),
    );

    const builder: any = {};
    for (const method of ['insert', 'into', 'values', 'orUpdate', 'updateEntity', 'select', 'where', 'andWhere'])
      builder[method] = jest.fn().mockReturnValue(builder);
    builder.execute = jest.fn().mockResolvedValue({ affected: 1 });
    builder.getCount = jest.fn().mockResolvedValue(1);
    Object.assign(service, {
      buildBillMap: jest.fn().mockResolvedValue(new Map()),
      loadSlimMap: jest.fn().mockResolvedValue(new Map([['tx', slim]])),
      rulesRepo: { find: jest.fn().mockResolvedValue([]) },
      cacheRepo: {
        createQueryBuilder: () => builder,
        metadata: { findColumnWithPropertyName: (key: string) => ({ databaseName: key }) },
        find: jest.fn().mockResolvedValue([{
          externalTransactionId: 'tx', paymentIdentifier: 'card',
          merchantName: 'station', amount: -100, transactionDate: '2026-11-18',
        }]),
      },
      slimRepo: { find: jest.fn().mockResolvedValue([slim]), update: jest.fn() },
      updateCacheState: jest.fn(),
    });
    const tx = {
      billId: 2, merchantName: 'station', amount: -100, currency: 'ILS',
      paymentIdentifier: 'card', transactionDate: new Date('2026-11-18'),
    };
    await service.process('owner', [
      { ...tx, externalTransactionId: 'tx' },
      { ...tx, externalTransactionId: 'changed-provider-id' },
    ]);
    expect(builder.values).toHaveBeenCalledWith([
      expect.objectContaining({ ...expected, externalTransactionId: 'tx' }),
      expect.objectContaining({ ...expected, externalTransactionId: 'changed-provider-id' }),
    ]);
    expect(expenseService.catalogService.resolveByName).toHaveBeenCalledTimes(1);
  });

  function businessImport() {
    const service: any = Object.create(TransactionProcessingService.prototype);
    const bill = { id: 2, businessNumber: 'biz', usageType: 'business', userId: 'owner' };
    const builder: any = {};
    for (const method of ['insert','into','values','orIgnore','updateEntity','orUpdate','select','where','andWhere'])
      builder[method] = jest.fn().mockReturnValue(builder);
    builder.execute = jest.fn();
    builder.getCount = jest.fn().mockResolvedValue(0);
    const rule = { id: 5, billId: 2, transactionName: 'store', category: 'home',
      subCategory: 'shopping', updatedBySource: 'SYSTEM' };
    const resolve = jest.fn().mockResolvedValue({ isPrivate: true });
    Object.assign(service, {
      sourceRepo: { find: async () => [{ id: 3, sourceName: 'bank', bill }, { id: 4, sourceName: 'card', bill }] },
      expensesService: { refreshPendingTransactionClassifications: jest.fn(),
        effectiveTransactionClassification: async () => ({ subCategoryId: 10, reportScope: 'pnl' }),
        resolveTransactionSubCategory: resolve },
      loadSlimMap: async () => new Map(), loadSlimByCompositeKey: async () => new Map(),
      dataSource: { query: async () => [{}], transaction: work => work({
        query: async () => [{}], getRepository: () => service.cacheRepo,
      }) }, rulesRepo: { find: async () => [rule] },
      cacheRepo: { createQueryBuilder: () => builder, metadata: { findColumnWithPropertyName: () => undefined } },
      updateCacheState: jest.fn(),
    });
    const rows = [3, 4].map(sourceRecordId => ({ sourceRecordId, merchantName: 'store', amount: -50,
      externalTransactionId: String(sourceRecordId), transactionDate: new Date('2026-11-18'), currency: 'ILS' }));
    return { service, rule, rows, resolve, builder };
  }

  it('leaves new bank and card purchases pending for a SYSTEM private category on their business Bill', async () => {
    const { service, rows, resolve } = businessImport();
    expect(await service.process('owner', rows)).toMatchObject({ savedToCacheOnly: 2, savedToSlim: 0 });
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve).toHaveBeenCalledWith('owner', 'biz', 'home', 'shopping', 10);
  });

  it('keeps a foreign SYSTEM private rule pending on the source business for clarification', async () => {
    const { service, rows, rule, resolve, builder } = businessImport();
    service.rulesRepo.find = async () => [{ ...rule, businessNumber: 'other', privateOverride: true }];
    expect(await service.process('owner', rows)).toMatchObject({ savedToCacheOnly: 2, savedToSlim: 0 });
    expect(resolve).not.toHaveBeenCalled();
    expect(builder.values.mock.calls[0][0].map(row => row.businessNumber)).toEqual(['biz', 'biz']);
  });

  it.each([
    ['other', true, 'biz', 5], ['other', false, 'other', 6],
    ['biz', true, 'biz', 6], [null, true, 'biz', 6],
  ])('scopes USER priority for destination %s with specific local match %s', async (destination, specific, business, id) => {
    const { service, rows, rule, resolve, builder } = businessImport();
    resolve.mockResolvedValue({ isPrivate: false });
    const manual = { ...rule, id: 6, updatedBySource: 'USER', businessNumber: destination };
    service.rulesRepo.find = async () => specific
      ? [manual, { ...rule, businessNumber: 'biz', commentPattern: 'exact', commentMatchType: 'equals' }]
      : [manual];
    await service.process('owner', [{ ...rows[0], note: 'exact' }]);
    expect(builder.values.mock.calls[0][0][0]).toMatchObject({ classificationRuleId: id, businessNumber: business });
    expect(builder.values.mock.calls[1][0][0].businessNumber).toBe(business);
  });

  it('resolves future rule matches per business, with one lookup per label and business', async () => {
    const service: any = Object.create(TransactionProcessingService.prototype);
    const builder: any = {};
    for (const method of ['insert','into','values','orIgnore','updateEntity','orUpdate','select','where','andWhere'])
      builder[method] = jest.fn().mockReturnValue(builder);
    builder.execute = jest.fn().mockResolvedValue({ affected: 1 });
    builder.getCount = jest.fn().mockResolvedValue(0);
    const old = { id: 5, billId: 2, category: 'vehicle', subCategory: 'fuel', vatPercent: 66, businessNumber: null };
    Object.assign(service, {
      expensesService: { refreshPendingTransactionClassifications: jest.fn(),
        effectiveTransactionClassification: jest.fn(async (_user, bn, input) => ({ category: 'vehicle', subCategory: 'fuel',
          subCategoryId: bn === 'personal' ? 91 : 1, vatPercent: input.privateOverride ? 0 : bn === 'personal' ? 100 : 66 })) },
      buildBillMap: jest.fn().mockResolvedValue(new Map()), loadSlimMap: jest.fn().mockResolvedValue(new Map()),
      loadSlimByCompositeKey: jest.fn().mockResolvedValue(new Map()),
      dataSource: { query: jest.fn().mockResolvedValue([{1: 1}]),
        transaction: async work => work({query: service.lockStart, getRepository: () => service.cacheRepo}) },
      lockStart: jest.fn().mockResolvedValue([{1: 1}]),
      rulesRepo: { find: jest.fn().mockResolvedValue([old]) }, matchRule: jest.fn(tx => tx.externalTransactionId === 'private' ? { ...old, privateOverride: true } : old),
      slimRepo: { createQueryBuilder: () => builder },
      cacheRepo: { createQueryBuilder: () => builder, metadata: { findColumnWithPropertyName: k => ({ databaseName: k }) } },
      updateCacheState: jest.fn(),
    });
    const tx: any = { billId: 2, merchantName: 'station', amount: -100, currency: 'ILS', transactionDate: new Date('2026-11-18') };
    await service.process('owner', [
      { ...tx, externalTransactionId: 'a', businessNumber: 'personal' },
      { ...tx, externalTransactionId: 'b', businessNumber: 'personal' },
      { ...tx, externalTransactionId: 'c', businessNumber: 'other' },
      { ...tx, externalTransactionId: 'private', businessNumber: 'personal' },
    ]);
    const inserted = builder.values.mock.calls[0][0];
    expect(inserted.map(r => [r.subCategoryId, r.vatPercent])).toEqual([[91,100],[91,100],[1,66],[91,0]]);
    for (const [rows] of builder.values.mock.calls) {
      expect(rows[3]).toMatchObject({ privateOverride: true, subCategory: 'fuel', vatPercent: 0 });
      expect(rows[0].privateOverride).toBe(false);
    }
    expect(service.expensesService.effectiveTransactionClassification).toHaveBeenCalledTimes(3);
    expect(old.vatPercent).toBe(66);
    expect(service.dataSource.query).toHaveBeenCalledTimes(1);
    expect(service.dataSource.query).toHaveBeenCalledWith(expect.stringContaining("classification_started=true"), ['owner','owner']);
    service.lockStart.mockResolvedValue([]);
    expect(await service.process('owner', [{ ...tx, externalTransactionId: 'reset-during-match' }]))
      .toMatchObject({ savedToCacheOnly: 1, savedToSlim: 0, ruleMatched: 0 });
    service.dataSource.query.mockResolvedValue([]);
    service.matchRule.mockClear();
    const imported = await service.process('owner', [{ ...tx, externalTransactionId: 'before-click' }]);
    expect(imported).toMatchObject({ savedToCacheOnly: 1, savedToSlim: 0, ruleMatched: 0 });
    expect(service.matchRule).not.toHaveBeenCalled();
    service.logger = { warn: jest.fn() };
    service.dataSource.query.mockRejectedValue(new Error('unavailable'));
    expect(await service.process('owner', [{ ...tx, externalTransactionId: 'offline' }]))
      .toMatchObject({ savedToCacheOnly: 1, savedToSlim: 0, ruleMatched: 0 });
  });

});
