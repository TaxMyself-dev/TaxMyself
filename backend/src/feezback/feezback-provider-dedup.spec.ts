import { FeezbackService } from './feezback.service';
import { dedupeProviderTransactions } from '../transactions/utils/provider-transaction-dedup.util';
import { AsyncLocalStorage } from 'node:async_hooks';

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
