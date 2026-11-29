import { NormalizedTransaction } from '../interfaces/normalized-transaction.interface';
import { dedupeProviderTransactions } from './provider-transaction-dedup.util';

const tx = (overrides: Partial<NormalizedTransaction>): NormalizedTransaction => ({
  externalTransactionId: 'tx-default',
  merchantName: 'Merchant',
  amount: -151.02,
  currency: 'ILS',
  transactionDate: new Date('2026-10-02T00:00:00.000Z'),
  paymentDate: new Date('2026-10-02T00:00:00.000Z'),
  paymentIdentifier: '0533089',
  billId: null,
  billName: null,
  businessNumber: null,
  note: 'Merchant',
  ...overrides,
});

describe('dedupeProviderTransactions', () => {
  it.each([
    { providerDedupDate: new Date('2026-11-02Z') },
    { amount: -151.03 },
    { amount: 151.02 },
    { currency: 'USD' },
    { merchantName: 'Another merchant' },
    { providerOriginalId: 'another-original' },
    { providerDedupDate: null },
    { providerDedupDate: new Date('invalid') },
    { merchantName: '' },
    { currency: null },
  ])('keeps rows whose required comparison differs or is missing: %o', (change) => {
    const first = tx({ providerOriginalId: 'same', providerDedupDate: new Date('2026-10-02Z') });
    const second = { ...first, externalTransactionId: 'second', ...change };
    const result = dedupeProviderTransactions([first, second]);
    expect(result.transactions).toHaveLength(2);
    expect(result.duplicateCount).toBe(0);
    expect(result.duplicateGroups).toEqual([]);
  });

  it('retains installments with the same purchase date and matches only the same charge day', () => {
    const base = tx({ providerOriginalId: 'installment-purchase' });
    const result = dedupeProviderTransactions([
      { ...base, externalTransactionId: 'october', providerDedupDate: new Date('2026-10-15Z') },
      { ...base, externalTransactionId: 'november', providerDedupDate: new Date('2026-11-15Z') },
      { ...base, externalTransactionId: 'october-copy', providerEntryReference: 'enriched',
        providerDedupDate: new Date('2026-10-15T12:00:00Z') },
    ]);
    expect(result.transactions.map(row => row.externalTransactionId)).toEqual(['october', 'november']);
    expect(result.duplicateCount).toBe(1);
    expect(result.duplicateGroups).toHaveLength(1);
  });

  it('collapses Feezback V2 variants by source + ASPSP id and keeps the V1-compatible id', () => {
    const result = dedupeProviderTransactions([
      tx({
        externalTransactionId: 'v2-enriched-id',
        providerOriginalId: 'BIO_369_533089_105_820',
        providerEntryReference: '13795',
      }),
      tx({
        externalTransactionId: 'v1-compatible-id',
        providerOriginalId: 'BIO_369_533089_105_820',
        providerEntryReference: '',
      }),
    ]);

    expect(result.duplicateCount).toBe(1);
    expect(result.transactions).toHaveLength(1);
    expect(result.transactions[0].externalTransactionId).toBe('v1-compatible-id');
    expect(result.duplicateGroups).toEqual([
      expect.objectContaining({
        paymentIdentifier: '0533089',
        providerOriginalId: 'BIO_369_533089_105_820',
        keptExternalTransactionId: 'v1-compatible-id',
      }),
    ]);
  });

  it('does not merge the same ASPSP id across different payment sources', () => {
    const result = dedupeProviderTransactions([
      tx({ externalTransactionId: 'a', providerOriginalId: 'same', paymentIdentifier: '1111' }),
      tx({ externalTransactionId: 'b', providerOriginalId: 'same', paymentIdentifier: '2222' }),
    ]);

    expect(result.duplicateCount).toBe(0);
    expect(result.transactions).toHaveLength(2);
  });

  it('keeps separate sources with identical displayed numbers and ASPSP ids', () => {
    const result = dedupeProviderTransactions([
      tx({ externalTransactionId: 'p', providerOriginalId: 'same', paymentIdentifier: '1234', sourceRecordId: 11 }),
      tx({ externalTransactionId: 's', providerOriginalId: 'same', paymentIdentifier: '1234', sourceRecordId: 22 }),
    ]);
    expect(result.transactions).toHaveLength(2);
    expect(result.duplicateCount).toBe(0);
  });
  it('keeps rows without a provider original id instead of guessing from business fields', () => {
    const result = dedupeProviderTransactions([
      tx({ externalTransactionId: 'a', providerOriginalId: null }),
      tx({ externalTransactionId: 'b', providerOriginalId: null }),
    ]);

    expect(result.duplicateCount).toBe(0);
    expect(result.transactions).toHaveLength(2);
  });
});
