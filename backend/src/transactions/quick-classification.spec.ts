import { TransactionsController } from './transactions.controller';
import { TransactionProcessingService } from './transaction-processing.service';
import { FullTransactionCache } from './full-transaction-cache.entity';
import { SlimTransaction } from './slim-transaction.entity';
import { Expense } from '../expenses/expenses.entity';
import { ExpensesService } from '../expenses/expenses.service';
import { CategoryType, ExpenseApprovalStatus } from '../enum';

describe('quick classification and undo', () => {
  function setup(businessNumber = 'A') {
    const key = { userId: 'owner', externalTransactionId: 'tx' };
    const state: any = { cache: { ...key, id: 5, billId: 1, businessNumber, category: null, amount: -30 },
      slim: null, expense: null };
    const repo = (name: string) => ({
      findOne: async ({ where }) => where.userId === 'owner' && where.externalTransactionId === 'tx'
        ? structuredClone(state[name]) : null,
      update: async (_, change) => Object.assign(state[name], change),
      delete: async () => state[name] = null,
      save: async row => state[name] = structuredClone(row),
    });
    const manager = { getRepository: type => type === FullTransactionCache ? repo('cache')
      : type === SlimTransaction ? repo('slim') : type === Expense ? repo('expense') : { findOne: async () => null } };
    const service: any = Object.create(TransactionProcessingService.prototype);
    Object.assign(service, {
      quickUndo: new Map(), dataSource: { transaction: fn => fn(manager) },
      withManager: () => service, cacheRepo: repo('cache'), slimRepo: repo('slim'),
      expenseRepo: { ...repo('expense'), manager: { ...manager, queryRunner: { isTransactionActive: true } } },
      upsertSlimTransactions: async ([values]) => state.slim = { id: 7, ...state.slim, ...values },
      resolveStampPeriod: async () => '12/2026',
      expensesService: {
        effectiveTransactionClassification: async (_, bn, dto) => ({ category: dto.category, subCategory: dto.subCategory,
          subCategoryId: bn === 'A' ? 42 : 84, taxPercent: 0 }),
        reclassifyExpenseFromNames: jest.fn(async (expense, values, m) => m.getRepository(Expense).save({ ...expense, ...values })),
        restoreQuickClassificationExpense: jest.fn(async (previous, _, m) => m.getRepository(Expense).save(previous)),
      },
    });
    const controller = Object.assign(Object.create(TransactionsController.prototype), {
      processingService: service, canManageExpenses: async () => true,
    });
    const request = { user: { firebaseId: 'owner', actorFirebaseId: 'actor' } };
    const submit = (extra = {}) => controller.quickClassifyTransaction(request,
      { externalTransactionId: 'tx', confirmed: true, businessNumber, ...extra });
    const undo = token => controller.undoQuickClassification(request, token);
    const previous = () => {
      state.slim = { ...key, businessNumber, id: 7, category: 'wood', subCategory: 'oak', subCategoryId: 8,
        taxPercent: 75, isRejected: true, matchedDocumentId: 12, reviewDisposition: 'annual' };
      Object.assign(state.cache, { category: 'wood', subCategory: 'oak', subCategoryId: 8 });
    };
    return { state, service, submit, undo, previous, manager };
  }
  const replace = { confirmOverride: true, expectedCategory: 'wood', expectedSubCategory: 'oak' };
  it.each(['A', 'B'])('restores an unclassified transaction for business %s', async bn => {
    const { state, submit, undo } = setup(bn);
    const original = structuredClone(state);
    const { undoToken } = await submit();
    expect(state.slim).toMatchObject({ businessNumber: bn, subCategoryId: bn === 'A' ? 42 : 84, category: 'שונות' });
    await undo(undoToken);
    expect(state).toEqual(original);
    await expect(undo(undoToken)).rejects.toMatchObject({ status: 409 });
  });
  it('requires explicit consent, the right business and matching prior labels', async () => {
    const { submit, previous, state, undo } = setup();
    previous();
    const old = structuredClone(state);
    await expect(submit({ confirmed: false })).rejects.toMatchObject({ status: 400 });
    await expect(submit({ businessNumber: 'B' })).rejects.toMatchObject({ status: 409 });
    await expect(submit()).rejects.toMatchObject({ response: { type: 'confirm_override' } });
    await expect(submit({ ...replace, expectedCategory: 'stale' })).rejects.toMatchObject({ status: 409 });
    expect(state).toEqual(old);
    const result = await submit(replace);
    await expect(submit(replace)).rejects.toMatchObject({ status: 409 });
    await undo(result.undoToken);
    expect(state).toEqual(old);
  });
  it('checks actor, effective user and current state', async () => {
    const { submit, service, state, undo } = setup();
    const { undoToken } = await submit();
    for (const [owner, actor] of [['foreign', 'actor'], ['owner', 'other']]) {
      await expect(service.undoQuickClassification(owner, actor, undoToken, false)).rejects.toMatchObject({ status: 409 });
    }
    state.slim.category = 'new edit';
    await expect(undo(undoToken)).rejects.toMatchObject({ status: 409 });
    expect(state.slim.category).toBe('new edit');
  });
  it('rejects an expired token', async () => {
    const { submit, undo } = setup();
    const { undoToken } = await submit();
    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 16_000);
    try { await expect(undo(undoToken)).rejects.toMatchObject({ status: 409 }); }
    finally { now.mockRestore(); }
  });
  it.each(['cache', 'slim'])('honors %s locks before writing and when undoing', async field => {
    const { submit, previous, state, undo } = setup();
    previous();
    state[field].isLocked = true;
    await expect(submit(replace)).rejects.toMatchObject({ status: 423 });
    state[field].isLocked = false;
    const { undoToken } = await submit(replace);
    state[field].isLocked = true;
    await expect(undo(undoToken)).rejects.toMatchObject({ status: 423 });
    expect(state.slim.category).toBe('שונות');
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
  it('restores the linked expense in the same transaction and rechecks permissions', async () => {
    const { service, previous, state, submit, undo, manager } = setup();
    previous();
    state.slim.confirmed = true;
    state.expense = { id: 123, category: 'wood' };
    const old = structuredClone(state);
    const { undoToken } = await submit(replace);
    expect(state.expense.category).toBe('שונות');
    await expect(service.undoQuickClassification('owner', 'actor', undoToken, true)).rejects.toMatchObject({ status: 409 });
    await undo(undoToken);
    expect(service.expensesService.restoreQuickClassificationExpense).toHaveBeenCalledWith(old.expense, expect.anything(), manager);
    expect(state).toEqual(old);
  });
  it('rebuilds journal and depreciation with the restored approved snapshot', async () => {
    const expense = { id: 4, journalEntryNumber: 8, approvalStatus: ExpenseApprovalStatus.APPROVED };
    const manager = { getRepository: () => ({ save: async value => value }) };
    const service = Object.assign(Object.create(ExpensesService.prototype), { assertExpensePeriodUnlocked: jest.fn(),
      rewriteExpenseJournal: jest.fn(), depreciationService: { syncExistingYears: jest.fn() } });
    await service.restoreQuickClassificationExpense(expense, { ...expense }, manager);
    expect(service.assertExpensePeriodUnlocked).toHaveBeenCalledTimes(2);
    expect(service.rewriteExpenseJournal).toHaveBeenCalledWith(expense, manager);
    expect(service.depreciationService.syncExistingYears).toHaveBeenCalledWith(expense, manager);
  });
});
