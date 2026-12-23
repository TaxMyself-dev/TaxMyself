import { recurringCharge } from './onboarding-recurring';
import type { FullTransactionCache } from '../transactions/full-transaction-cache.entity';

describe('onboarding recurring bank charges', () => {
  const row = {
    billId: 2,
    merchantName: 'לאומי ויזה',
    amount: -84,
    transactionDate: '2026-12-16',
    note: 'חיוב כרטיס',
  } as unknown as FullTransactionCache;

  it('accepts a recurring charge with a matching description', () => {
    expect(recurringCharge(row)?.month).toBe('2026-12');
  });

  it.each(['לאומי דביט', 'כרטיס דיירקט', 'חיוב מיידי'])(
    'keeps %s out of the recurring group',
    (note) => expect(recurringCharge({ ...row, note })).toBeNull(),
  );
});
