import { paidMonthlyNet } from './paid-monthly-terms';
import { BillingEvent } from '../entities/billing-event.entity';
import { BillingObligation } from '../entities/billing-obligation.entity';
import { DEFERRED_PRORATION_POLICY as policy } from './deferred-plan-proration';

describe('continuing service terms after admin changes', () => {
  const start = new Date('2026-09-01T00:00:00Z');
  const sub: any = { id: 7, planId: 2, currentPeriodStart: start, currentPeriodEnd: new Date('2026-10-01T00:00:00Z') };
  const change: any = { id: 10, metadata: { policy, command: 'CHANGE', change: {
    periodStart: start.toISOString(), targetPlanId: 2, targetMonthlyNetAgorot: 8000, changedAt: '2026-09-15T00:00:00Z',
  } } };
  it('uses immediately applied admin terms instead of an older payment for the same plan', async () => {
    const manager: any = { find: async () => [change], findOne: async entity => entity === BillingObligation ?
      { id: 1, amountBeforeVatAgorot: 5000, createdAt: start } : null };
    expect(await paidMonthlyNet(manager, sub)).toBe(8000);
  });
  it('lets a later owner upgrade override earlier administrator terms', async () => {
    const applied = { id: 11, createdAt: new Date('2026-09-20T00:00:00Z'),
      metadata: { policy: 'PRORATED_V1', snapshot: { targetMonthlyNetAgorot: 9000 } } };
    const manager: any = { find: async () => [change], findOne: async entity => entity === BillingEvent ? applied : null };
    expect(await paidMonthlyNet(manager, sub)).toBe(9000);
  });
  it('does not treat a previous deferred settlement as the price of the following month', async () => {
    const manager: any = { find: async () => [], findOne: async (entity, options) => entity === BillingObligation ?
      { id: 1, amountBeforeVatAgorot: 12500, createdAt: start } : options.where.billingObligationId ?
        { metadata: { policy, quote: { base: { amountBeforeVatAgorot: 10000 } } } } : null };
    expect(await paidMonthlyNet(manager, sub)).toBe(10000);
  });
});
