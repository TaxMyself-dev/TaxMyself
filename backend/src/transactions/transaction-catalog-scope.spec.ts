import { TransactionsController } from './transactions.controller';
import { TransactionProcessingService } from './transaction-processing.service';
import { ExpensesService } from '../expenses/expenses.service';
import { CatalogService } from '../bookkeeping/catalog.service';
import { CatalogContextService } from '../bookkeeping/catalog-context.service';
import { CategoryType } from '../enum';

describe('interactive transaction catalog', () => {
  function setup(businesses: string[], amount = -50, confirmed = false) {
    const row = { externalTransactionId: 'tx', billId: 1, businessNumber: 'A', amount };
    const context = new CatalogContextService({ find: async () => [] } as any, null,
      { findOne: async ({ where }) => where.firebaseId === 'owner' && businesses.includes(where.businessNumber)
        ? { businessNumber: where.businessNumber } : null } as any);
    const catalog = Object.create(CatalogService.prototype);
    catalog.chartOwnerKeysFor = ctx => [ctx.businessNumber];
    catalog.categoryRepo = { find: jest.fn(async ({ where }) =>
      where.type === CategoryType.EXPENSE && where.name === 'tools' && where.isActive
        ? ['A', 'B'].map((chartOwnerKey, id) => ({ chartOwnerKey, id: id + 1, name: 'tools' })) : []) };
    catalog.getMergedSubCategories = async (ctx, id) => [
      { id: id * 10, category: { name: 'tools' }, name: 'saw' },
    ];
    catalog.toResolved = subCategory => ({ subCategory, vatPercent: 80 });
    const expenses = Object.assign(Object.create(ExpensesService.prototype),
      { catalogService: catalog, catalogContextService: context });
    const write = jest.fn();
    const service = Object.assign(Object.create(TransactionProcessingService.prototype), {
      findCacheRowByExternalId: async () => row,
      cacheRepo: { findOne: async () => row, update: write },
      slimRepo: { findOne: async () => ({ confirmed, businessNumber: 'A' }), update: write },
      rulesRepo: { findOne: async () => null, save: write, create: x => x },
      expensesService: expenses, upsertSlimTransactions: write, resolveStampPeriod: async () => '11/2026',
      syncExpenseFromSlim: jest.fn(), slimSourceReference: () => ({}),
    });
    const controller = Object.assign(Object.create(TransactionsController.prototype),
      { processingService: service, canManageExpenses: async () => true });
    const submit = (values: object) => controller.classifyTransaction({ user: { firebaseId: 'owner' } },
      { externalTransactionId: 'tx', category: 'tools', subCategory: 'saw', isSingleUpdate: true, ...values });
    return { submit, write };
  }

  it('checks ownership before creating a parent and rejects hidden or missing parents', async () => {
    const service = Object.create(ExpensesService.prototype);
    service.userRepo = { findOne: async () => ({ firebaseId: 'owner' }) };
    service.catalogContextService = new CatalogContextService({ find: async () => [] } as any, null,
      { findOne: async ({ where }) => where.businessNumber === 'A' ? { businessField: 'trade' } : null } as any);
    service.catalogService = { buildScope: jest.fn(), findOrCreateCategory: jest.fn(),
      getMergedCategories: async () => [], createSubCategory: jest.fn() };
    await expect(service.addUserCategory('owner', { categoryName: 'foreign' }, 'B')).rejects.toMatchObject({ status: 403 });
    await expect(service.addUserSubCategories('owner', 'A', 'foreign', [{ subCategoryName: 'item' }]))
      .rejects.toMatchObject({ status: 400 });
    expect(service.catalogService.findOrCreateCategory).not.toHaveBeenCalled();
    expect(service.catalogService.createSubCategory).not.toHaveBeenCalled();
  });

  it.each([[['A'], 'A', 10], [['A', 'B'], 'B', 20]] as const)(
    'persists the visible entry in %j', async (businesses, businessNumber, subCategoryId) => {
      const { submit, write } = setup([...businesses]);
      await submit({ businessNumber, subCategoryId });
      expect(write).toHaveBeenCalledWith([expect.objectContaining({ businessNumber, subCategoryId, vatPercent: 80 })]);
    });
  it.each([true, false])('rejects mixed selections before any write, single=%s', async isSingleUpdate => {
    const { submit, write } = setup(['A', 'B']);
    for (const invalid of [{ category: 'foreign' }, { subCategory: 'foreign' }, { subCategoryId: 10 }]) {
      await expect(submit({ businessNumber: 'B', isSingleUpdate, ...invalid })).rejects.toMatchObject({ status: 400 });
    }
    await expect(submit({ businessNumber: 'C', isSingleUpdate })).rejects.toMatchObject({ status: 403 });
    expect(write).not.toHaveBeenCalled();
  });
  it('cannot force an expense label onto income', async () => {
    const { submit, write } = setup(['A'], 50);
    await expect(submit({ isExpense: true })).rejects.toMatchObject({ status: 400 });
    expect(write).not.toHaveBeenCalled();
  });
  it('also validates authorized edits of approved transactions without an id', async () => {
    const { submit, write } = setup(['A'], -50, true);
    await expect(submit({ subCategory: 'foreign' })).rejects.toMatchObject({ status: 400 });
    expect(write).not.toHaveBeenCalled();
  });
});
