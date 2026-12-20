import { TransactionsController } from './transactions.controller';
import { TransactionProcessingService } from './transaction-processing.service';
import { FullTransactionCache } from './full-transaction-cache.entity';
import { SlimTransaction } from './slim-transaction.entity';
import { Expense } from '../expenses/expenses.entity';
import { CategoryType } from '../enum';

describe('quick classification and manual reclassification', () => {
  function setup(businessNumber = 'A') {
    const key = { userId: 'owner', externalTransactionId: 'tx' };
    const state: any = { cache: { ...key, id: 5, billId: 1, businessNumber, category: null, amount: -30 },
      slim: null, expense: null };
    const locks: string[] = [];
    const repo = (name: string) => ({
      findOne: async ({ where, lock = undefined }) => {
        if (lock) locks.push(name);
        return where.userId === 'owner' && where.externalTransactionId === 'tx' ? structuredClone(state[name]) : null;
      },
      update: async (_, change) => Object.assign(state[name], change),
      delete: async () => state[name] = null,
      save: async row => state[name] = structuredClone(row),
    });
    const manager = { getRepository: type => type === FullTransactionCache ? repo('cache')
      : type === SlimTransaction ? repo('slim') : type === Expense ? repo('expense') : { findOne: async ({ where, lock }) => {
        if (lock) locks.push(type.name);
        return where.id === 17 && where.userId === 'owner' ? { id: 17 } : null;
      } } };
    const service: any = Object.create(TransactionProcessingService.prototype);
    Object.assign(service, {
      logger: { error: jest.fn() }, dataSource: { transaction: fn => fn(manager) },
      withManager: () => service, cacheRepo: repo('cache'), slimRepo: repo('slim'),
      expenseRepo: { ...repo('expense'), manager: { ...manager, queryRunner: { isTransactionActive: true } } },
      upsertSlimTransactions: async ([values]) => state.slim = { id: 7, ...state.slim, ...values },
      resolveStampPeriod: async () => '12/2026',
      expensesService: {
        effectiveTransactionClassification: async (_, bn, dto) => ({ category: dto.category, subCategory: dto.subCategory,
          subCategoryId: bn === 'A' ? 42 : 84, taxPercent: 0 }),
        reclassifyExpenseFromNames: jest.fn(async (expense, values, m) => m.getRepository(Expense).save({ ...expense, ...values })),
      },
    });
    const controller = Object.assign(Object.create(TransactionsController.prototype), {
      processingService: service, canManageExpenses: async () => true,
    });
    const request = { user: { firebaseId: 'owner', actorFirebaseId: 'actor' } };
    const submit = (extra = {}) => controller.quickClassifyTransaction(request,
      { externalTransactionId: 'tx', confirmed: true, businessNumber, ...extra });
    const previous = () => {
      state.slim = { ...key, businessNumber, id: 7, category: 'wood', subCategory: 'oak', subCategoryId: 8,
        taxPercent: 75, isRejected: true, matchedDocumentId: 12, reviewDisposition: 'annual' };
      Object.assign(state.cache, { category: 'wood', subCategory: 'oak', subCategoryId: 8 });
    };
    return { state, service, submit, controller, request, previous, manager, locks };
  }
  const replace = { confirmOverride: true, expectedCategory: 'wood', expectedSubCategory: 'oak' };
  it.each(['A', 'B'])('reclassifies a quick pick through the normal endpoint for %s', async bn => {
    const { submit, state, controller, request, locks } = setup(bn);
    await expect(submit()).resolves.toEqual({ classified: true });
    expect(locks).toEqual(['cache', 'slim', 'expense']);
    expect(state.slim).toMatchObject({ businessNumber: bn, subCategoryId: bn === 'A' ? 42 : 84,
      category: 'שונות', subCategory: 'שונות', classificationRuleId: null });
    const input = { externalTransactionId: 'tx', businessNumber: bn, isSingleUpdate: true,
      category: 'office', subCategory: 'paper' };
    await expect(controller.classifyTransaction(request, input)).rejects.toMatchObject({
      status: 409, response: { type: 'confirm_override' },
    });
    expect(state.slim.category).toBe('שונות');
    await controller.classifyTransaction(request, { ...input, confirmOverride: true });
    for (const row of [state.cache, state.slim]) {
      expect(row).toMatchObject({ businessNumber: bn, category: 'office', subCategory: 'paper' });
    }
  });
  const deadlock = { driverError: { code: 'ER_LOCK_DEADLOCK', errno: 1213 } };
  it.each(['A', 'B'])('restarts quick classify after a deadlock for %s', async bn => {
    const { service, state, manager, submit, previous } = setup(bn);
    if (bn === 'B') previous();
    const original = structuredClone(state);
    service.dataSource.transaction = jest.fn(fn => fn(manager)).mockImplementationOnce(async fn => {
      await fn(manager);
      Object.assign(state, structuredClone(original));
      throw deadlock;
    });
    await submit(bn === 'B' ? replace : {});
    expect(service.dataSource.transaction).toHaveBeenCalledTimes(2);
    expect(state.slim.category).toBe('שונות');
  });
  it.each(['business', 'classification', 'lock'])('rechecks %s when a quick classification retries', async change => {
    const { service, state, manager, submit } = setup();
    service.dataSource.transaction = jest.fn(fn => fn(manager)).mockImplementationOnce(async () => {
      if (change === 'business') state.cache.businessNumber = 'B';
      if (change === 'classification') state.cache.category = 'changed';
      if (change === 'lock') state.cache.isLocked = true;
      throw { errno: 1213 };
    });
    await expect(submit()).rejects.toMatchObject({ status: change === 'lock' ? 423 : 409 });
    expect(service.dataSource.transaction).toHaveBeenCalledTimes(2);
    expect(state.slim).toBeNull();
  });
  it('stops after three quick classification retries', async () => {
    const { service, submit } = setup();
    service.dataSource.transaction = jest.fn().mockRejectedValue(deadlock);
    await expect(submit()).rejects.toMatchObject({ status: 503,
      response: { type: 'classify_busy', message: expect.stringContaining('לסווג') } });
    expect(service.dataSource.transaction).toHaveBeenCalledTimes(4);
  });
  it('never retries an unrelated database failure or returns its text', async () => {
    const { service, submit } = setup();
    service.dataSource.transaction = jest.fn().mockRejectedValue(new Error('SQL details'));
    await expect(submit()).rejects.toMatchObject({ status: 500, message: expect.stringContaining('לא ניתן לסווג') });
    expect(service.dataSource.transaction).toHaveBeenCalledTimes(1);
  });
  it('requires explicit consent, the right business and matching prior labels', async () => {
    const { submit, previous, state } = setup();
    previous();
    const old = structuredClone(state);
    await expect(submit({ confirmed: false })).rejects.toMatchObject({ status: 400 });
    await expect(submit({ businessNumber: 'B' })).rejects.toMatchObject({ status: 409 });
    await expect(submit()).rejects.toMatchObject({ response: { type: 'confirm_override' } });
    await expect(submit({ ...replace, expectedCategory: 'stale' })).rejects.toMatchObject({ status: 409 });
    expect(state).toEqual(old);
    await submit(replace);
    await expect(submit(replace)).rejects.toMatchObject({ status: 409 });
    expect(state.slim.category).toBe('שונות');
  });
  it.each(['cache', 'slim'])('honors %s locks before writing', async field => {
    const { submit, previous, state } = setup();
    previous();
    state[field].isLocked = true;
    await expect(submit(replace)).rejects.toMatchObject({ status: 423 });
    expect(state.slim.category).toBe('wood');
  });
  it('asks before replacing an existing manual pick and keeps the lock absolute', async () => {
    const { service, state, previous } = setup();
    previous();
    const dto = { externalTransactionId: 'tx', selectionType: CategoryType.EXPENSE, category: 'other', subCategory: 'new' };
    await expect(service.classifyManually('owner', dto)).rejects.toMatchObject({ response: { type: 'confirm_override' } });
    await service.classifyManually('owner', { ...dto, confirmOverride: true });
    expect(state.slim.category).toBe('other');
    state.slim.isLocked = true;
    await expect(service.classifyManually('owner', { ...dto, confirmOverride: true })).rejects.toMatchObject({ status: 423 });
  });
  it('asks before applying a different rule to an already classified row', async () => {
    const { service, state, previous } = setup();
    previous();
    state.slim.classificationType = 'RULE';
    service.rulesRepo = { findOne: async () => null };
    await expect(service.classifyWithRule('owner', { externalTransactionId: 'tx', selectionType: CategoryType.EXPENSE }))
      .resolves.toMatchObject({ status: 'confirm_override' });
    expect(state.slim.category).toBe('wood');
  });
  it('protects reported expenses and keeps approved expenses in sync for an authorized user', async () => {
    const { service, previous, state, submit } = setup();
    previous();
    state.slim.confirmed = true;
    state.expense = { id: 123, category: 'wood', isReported: true };
    await expect(submit(replace)).rejects.toMatchObject({ status: 423 });
    state.expense.isReported = false;
    await expect(service.quickClassify('owner', { externalTransactionId: 'tx', ...replace }, true))
      .rejects.toMatchObject({ status: 409 });
    expect(state.expense.category).toBe('wood');
    await submit(replace);
    expect(state.expense.category).toBe('שונות');
  });
});
