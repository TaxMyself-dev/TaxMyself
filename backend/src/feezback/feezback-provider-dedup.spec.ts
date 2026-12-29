import { FeezbackService } from './feezback.service';
import { dedupeProviderTransactions } from '../transactions/utils/provider-transaction-dedup.util';
import { AsyncLocalStorage } from 'node:async_hooks';
import { TransactionProcessingService } from '../transactions/transaction-processing.service';
import { TransactionsService } from '../transactions/transactions.service';
import { Expense } from '../expenses/expenses.entity';
import { SlimTransaction } from '../transactions/slim-transaction.entity';

describe('Feezback charge-date deduplication', () => {
  const service = Object.create(FeezbackService.prototype) as any;
  service.identityScope = new AsyncLocalStorage<string>();
  const card = (id: string, valueDate?: string) => ({
    cardTransactionId: id,
    aspspOriginalId: 'purchase-with-installments',
    transactionDate: '2026-01-01',
    valueDate,
    transactionAmount: { amount: '161.5', currency: 'ILS' },
    transactionDetails: 'Merchant',
    __cardMeta: { cardResourceId: 'card', maskedPan: '1234' },
  });

  it('preserves distinct equal payments on the same day and deduplicates only the same payment', () => {
    const payment = (id: string, number: number) => Object.freeze({
      ...card(id, '2026-02-02'),
      cardAcceptorName: 'Test insurance',
      entryReference: id === 'copy' ? 'enriched-variant' : null,
      transactionAmount: { amount: number === 3 ? '51.26' : '51.25', currency: 'ILS' },
      originalAmount: { amount: '205.01', currency: 'ILS' },
      transactionDetails: JSON.stringify({ dealDescription: `עסקה בתשלומים. תשלום ${number} מ- 4` }),
    });
    const input = Object.freeze([payment('first', 1), payment('second', 2),
      payment('copy', 2), payment('third', 3)]);
    const rows = service.normalizeCardTransactions(input, {}, new Set(['card']));
    const { transactions: kept, duplicateCount } = dedupeProviderTransactions(rows);
    expect(duplicateCount).toBe(1);
    expect(kept.map(row => row.installmentNumber)).toEqual([1, 2, 3]);
    expect(kept.map(row => row.externalTransactionId)).toEqual(['first', 'second', 'third']);
    expect(kept.map(row => row.amount)).toEqual([-51.25, -51.25, -51.26]);
    expect(kept[0].installmentSeriesKey).toMatch(/^[a-f0-9]{64}$/);
    expect(new Set(kept.map(row => row.installmentSeriesKey)).size).toBe(1);
    const processor = Object.create(TransactionProcessingService.prototype);
    const cached = processor.buildCacheRow('owner', kept[1]);
    expect(cached).toMatchObject({
      purchaseDate: new Date('2026-01-01'), chargeDate: new Date('2026-02-02'),
      transactionDate: new Date('2026-02-02'), paymentDate: null, originalAmount: 205.01,
      amount: -51.25, installmentNumber: 2, installmentCount: 4, note: input[1].transactionDetails,
      installmentSeriesKey: kept[1].installmentSeriesKey,
    });
    expect(processor.mapCacheToLegacyShape(cached)).toMatchObject({
      installmentNumber: 2, installmentCount: 4, billDate: new Date('2026-02-02'),
    });
  });

  it('keeps absent or impossible charge dates unknown and isolates source keys by card', () => {
    const rows = service.normalizeCardTransactions(['one','two'].map(id => ({
      ...card(id, '2026-02-30'), __cardMeta: { cardResourceId: id, maskedPan: '1234' },
      transactionDetails: { dealDescription: 'תשלום 02/04' },
    })), {}, new Set(['one', 'two']));
    expect(rows[0]).toMatchObject({ chargeDate: null, providerDedupDate: null,
      transactionDate: new Date('2026-01-01'), installmentNumber: 2, installmentCount: 4 });
    expect(rows[0].installmentSeriesKey).not.toEqual(rows[1].installmentSeriesKey);
    expect(JSON.parse(rows[0].note)).toEqual({ dealDescription: 'תשלום 02/04' });
  });

  it('does not use an installment as a composite classification for another transaction', async () => {
    const processor = Object.create(TransactionProcessingService.prototype);
    const row = { externalTransactionId: 'first', paymentIdentifier: '1234', merchantName: 'Synthetic',
      transactionDate: new Date('2026-01-01'), amount: -10, installmentNumber: 1 };
    processor.cacheRepo = { find: jest.fn().mockResolvedValue([row]) };
    processor.slimRepo = { find: jest.fn().mockResolvedValue([{ externalTransactionId: 'first', classificationType: 'ONE_TIME' }]) };
    const matches = await processor.loadSlimByCompositeKey('owner', [row]);
    expect(matches.size).toBe(0);
    expect(processor.cacheRepo.find).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: 'owner' }),
      select: expect.arrayContaining(['installmentNumber']),
    }));
  });

  it('reports unsupported wording as a count without exposing provider details', () => {
    const local = Object.create(service);
    local.logger = { warn: jest.fn() };
    const [row] = local.normalizeCardTransactions([{ ...card('secret', '2026-03-02'),
      transactionDetails: 'עסקה בתשלומים. לא ידוע' }], {}, new Set(['card']));
    expect(row.transactionDate).toEqual(new Date('2026-01-01'));
    expect(local.logger.warn).toHaveBeenCalledWith('[CardNormalize] Unrecognized installment descriptions: 1');
  });

  it('keeps the billed shekel amount and the original foreign amount separately', () => {
    const [billed, fallback, missing] = service.normalizeCardTransactions([
      { ...card('billed'), originalAmount: { amount: '50.01', currency: 'usd' } },
      { ...card('fallback'), transactionAmount: { amount: '0', currency: 'ILS' },
        originalAmount: { amount: '40.25', currency: 'EUR' } },
      card('missing'),
    ], {}, new Set(['card']));
    expect(billed).toMatchObject({ amount: -161.5, currency: 'ILS', originalAmount: 50.01, originalCurrency: 'USD' });
    expect(fallback).toMatchObject({ amount: -40.25, currency: 'EUR', originalAmount: 40.25, originalCurrency: 'EUR' });
    expect(missing).not.toHaveProperty('originalAmount');
  });

  it('uses the billed shekels for a separate Feezback conversion fee', () => {
    const originalAmount = { amount: '13.80', currency: 'EUR' };
    const [fee, purchase] = service.normalizeCardTransactions([
      { ...card('fee'), cardAcceptorName: 'עמלת עסקאות מט"ח בחו"ל',
        transactionAmount: { amount: '1.47', currency: 'ILS' }, originalAmount },
      { ...card('purchase'), cardAcceptorName: 'GOOGLE*WORKSPACE',
        transactionAmount: { amount: '48.86', currency: 'ILS' }, originalAmount },
    ], {}, new Set(['card']));
    expect(fee).toMatchObject({ amount: -1.47, currency: 'ILS' });
    expect(fee).not.toHaveProperty('originalAmount');
    expect(purchase).toMatchObject({ amount: -48.86, originalAmount: 13.8, originalCurrency: 'EUR' });
  });

  it('displays each explicit installment on its charge date, keeping ordinary purchases on purchase date', () => {
    const rows = Array.from({ length: 10 }, (_, index) => ({
      ...card(`installment-${index}`, `2026-${String(index + 2).padStart(2, '0')}-02`),
      transactionDetails: `תשלום ${index + 1} מתוך 10`,
    }));
    const normalized = service.normalizeCardTransactions([
      ...rows,
      { ...card('ordinary', '2026-02-02'), transactionDetails: null },
      { ...card('recurring', '2026-02-02'), transactionDetails: 'הוראת קבע' },
    ], {}, new Set(['card']));
    expect(normalized.slice(0, 10).map(row => row.transactionDate)).toEqual(rows.map(row => new Date(row.valueDate)));
    expect(normalized.slice(0, 10).map(row => row.note)).toEqual(rows.map(row => row.transactionDetails));
    expect(normalized.slice(10).map(row => row.transactionDate)).toEqual([new Date('2026-01-01'), new Date('2026-01-01')]);
    expect(dedupeProviderTransactions(normalized.slice(0, 10)).duplicateCount).toBe(0);
  });

  it.each(['תשלום 0 מתוך 10', 'תשלום 11 מתוך 10', 'תשלום 1 מתוך 1',
    'תשלום 1 מתוך 0', 'תשלום עבור שירות', 'תשלום 2 מתוך 10 בוטל'])('keeps the purchase date for unproven installments: %s', (details) => {
    expect(service.parseTxDate({ ...card('a', '2026-02-02'), transactionDetails: details }, 'CARD'))
      .toEqual(new Date('2026-01-01'));
  });

  it.each([undefined, 'invalid'])('falls back to purchase date when an installment has no usable valueDate: %s', (valueDate) => {
    expect(service.parseTxDate({ ...card('a', valueDate), transactionDetails: 'תשלום 2 מתוך 10' }, 'CARD'))
      .toEqual(new Date('2026-01-01'));
  });

  it('does not apply the installment date selection to bank transactions', () => {
    expect(service.parseTxDate({ bookingDate: '2026-01-01', valueDate: '2026-02-02', transactionDetails: 'תשלום 2 מתוך 10' }, 'BANK'))
      .toEqual(new Date('2026-01-01'));
  });

  it.each([
    { details: 'תשלום 2 מתוך 10', expected: '2026-02-02' },
    { details: null, expected: '2025-12-25' },
  ])('carries the selected date through cashflow display and expense approval: $details', async ({ details, expected }) => {
    const [normalized] = service.normalizeCardTransactions([{
      ...card('approval-date', '2026-02-02'), transactionDate: '2025-12-25', transactionDetails: details,
    }], {}, new Set(['card']));
    const processing: any = Object.create(TransactionProcessingService.prototype);
    const cacheRow = { ...processing.buildCacheRow('owner', normalized), id: 7 };
    expect(processing.mapCacheToLegacyShape(cacheRow).billDate).toEqual(new Date(expected));
    const query: any = {
      where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(),
      leftJoinAndMapOne: jest.fn().mockReturnThis(), orderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([cacheRow]),
      getCount: jest.fn().mockResolvedValue(0),
    };
    processing.cacheRepo = { createQueryBuilder: () => query };
    processing.expensesService = { refreshPendingTransactionClassifications: jest.fn().mockResolvedValue(undefined) };
    const monthStart = new Date(`${expected.slice(0, 7)}-01`);
    const monthEnd = new Date(`${expected.slice(0, 7)}-28`);
    const cashflow = await processing.getExpensesFromCache('owner', monthStart, monthEnd, null, null, null);
    expect(query.andWhere).toHaveBeenCalledWith('DATE(c.transactionDate) BETWEEN :startDate AND :endDate', {
      startDate: monthStart, endDate: monthEnd,
    });
    expect(cashflow[0].billDate).toEqual(new Date(expected));
    const saveExpenses = jest.fn(async rows => rows);
    const updateCache = jest.fn().mockResolvedValue(undefined);
    const manager = { getRepository: (entity: unknown) => entity === Expense ? { save: saveExpenses }
      : entity === SlimTransaction ? { find: jest.fn().mockResolvedValue([]) } : { update: updateCache } };
    const approval: any = Object.create(TransactionsService.prototype);
    Object.assign(approval, {
      cacheRepo: { findBy: jest.fn().mockResolvedValue([cacheRow]), createQueryBuilder: () => query },
      slimRepo: { find: jest.fn().mockResolvedValue([]), manager: { transaction: callback => callback(manager) } },
      expenseRepo: { findOne: jest.fn().mockResolvedValue(null) },
      catalogService: { refreshPendingClassifications: jest.fn().mockResolvedValue(undefined) },
      sharedService: { getVatRateByYear: jest.fn().mockReturnValue(0.18) },
      expenseService: { createExpenseJournalEntry: jest.fn().mockResolvedValue(undefined) },
    });
    await approval.saveTransactionsToExpenses([{ id: 7 }], 'owner');
    expect(saveExpenses).toHaveBeenCalledWith([expect.objectContaining({
      date: new Date(expected), annualReportingYear: Number(expected.slice(0, 4)), externalTransactionId: normalized.externalTransactionId,
    })]);
    expect(query.where).toHaveBeenCalledWith('c.userId = :userId', { userId: 'owner' });
    expect(approval.expenseService.createExpenseJournalEntry).toHaveBeenCalledWith(expect.objectContaining({ date: new Date(expected) }));
  });

  it('uses bank valueDate when available and otherwise the booking date', () => {
    const base = { aspspOriginalId: 'bank-original', bookingDate: '2026-01-01',
      __accountIban: '1234567', creditorName: 'Merchant',
      transactionAmount: { amount: '-100', currency: 'ILS' } };
    const normalized = service.normalizeBankTransactions([
      { ...base, transactionId: 'a', valueDate: '2026-02-01' },
      { ...base, transactionId: 'b', valueDate: '2026-03-01' },
      { ...base, transactionId: 'c' },
    ], {}, {}, new Set(['1234567']));
    expect(normalized.map(row => row.providerDedupDate)).toEqual([
      new Date('2026-02-01'), new Date('2026-03-01'), new Date('2026-01-01'),
    ]);
    expect(normalized.every(row => row.transactionDate.getTime() === new Date('2026-01-01').getTime())).toBe(true);
    expect(dedupeProviderTransactions(normalized).duplicateCount).toBe(0);
  });

  it('uses valueDate for dedup while preserving the existing purchase and payment dates', async () => {
    const normalized = service.normalizeCardTransactions([
      card('first', '2026-02-01'), card('second', '2026-03-01'), card('first-copy', '2026-02-01'),
    ], {}, new Set(['card']));
    expect(normalized).toHaveLength(3);
    expect(normalized[0].transactionDate).toEqual(new Date('2026-01-01'));
    expect(normalized[0].paymentDate).toBeNull();
    expect(normalized.map(row => row.providerDedupDate)).toEqual([
      new Date('2026-02-01'), new Date('2026-03-01'), new Date('2026-02-01'),
    ]);
    const result = dedupeProviderTransactions(normalized);
    expect(result.transactions).toHaveLength(2);
    expect(result.duplicateCount).toBe(1);
    const mailService = { sendMail: jest.fn().mockResolvedValue(undefined) };
    service.mailService = mailService;
    service.resolveUserLabel = jest.fn().mockResolvedValue('Test user');
    service.processingService = { process: jest.fn().mockResolvedValue({}) };
    await service.processEligibleTransactions('owner', normalized, 'test');
    expect(mailService.sendMail).toHaveBeenCalledTimes(1);
    expect(mailService.sendMail.mock.calls[0][2]).toContain('Comparison date: 2026-02-01');
    expect(mailService.sendMail.mock.calls[0][2]).not.toContain('second');
  });

  it.each([undefined, 'not-a-date'])('does not suppress card installments without a valid valueDate (%s)', (date) => {
    const normalized = service.normalizeCardTransactions([card('a', date), card('b', date)], {}, new Set(['card']));
    expect(normalized.map(row => row.providerDedupDate)).toEqual([null, null]);
    expect(dedupeProviderTransactions(normalized).duplicateCount).toBe(0);
  });
});
