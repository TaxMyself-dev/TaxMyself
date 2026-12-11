import { AdminBillingService } from './admin-billing.service';
import { PricingService } from './pricing.service';
import { Subscription } from '../entities/subscription.entity';
import { SubscriptionPlan } from '../entities/subscription-plan.entity';
import { BillingObligation } from '../entities/billing-obligation.entity';
import { BillingEvent } from '../entities/billing-event.entity';
import { DEFERRED_PRORATION_POLICY as policy } from '../domain/deferred-plan-proration';

describe('personal price changes during an administrator-upgraded period', () => {
  const start = new Date('2026-12-08T20:54:33Z'), end = new Date('2027-01-08T20:54:33Z');
  const now = new Date('2026-12-08T22:01:59.551Z');
  const personal = { planId: 5, amountAgorot: 5000, vatBasis: 'INCLUSIVE' as const, startDate: null, endDate: null };
  const payload = () => ({ pricePolicy: 'LIVE' as const, customPlanPrices: [{ ...personal }] });
  let sub: any, events: any[], manager: any, service: AdminBillingService;
  let failAudit: boolean, openDebt: boolean;
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(now);
    sub = { id: 60, firebaseId: 'demo-owner', status: 'ACTIVE', billingAccessMode: 'STANDARD',
      planId: 5, pricePolicy: 'LIVE', customPlanPrices: [], currentPeriodStart: start,
      currentPeriodEnd: end, nextBillingDate: end, renewalAttempts: 0 };
    events = [{ id: 156, subscriptionId: 60, eventType: 'PLAN_CHANGE_REQUESTED', metadata: { policy, command: 'CHANGE',
      change: { sourcePlanId: 6, targetPlanId: 5, sourcePlanName: 'Business', targetPlanName: 'Independent',
        periodStart: start.toISOString(), periodEnd: end.toISOString(), changedAt: '2026-12-08T21:56:15.510Z',
        sourceMonthlyNetAgorot: 3500, targetMonthlyNetAgorot: 15900, unusedSourceNetAgorot: 3495,
        remainingTargetNetAgorot: 15878, deltaNetAgorot: 12383 } } }];
    failAudit = false; openDebt = false;
    manager = {
      findOne: jest.fn(async (entity, options) => entity === Subscription ? sub : entity === SubscriptionPlan ?
        { id: options.where.id, name: 'Independent', priceMonthlyAgorot: 15900, currency: 'ILS', isActive: true } :
        entity === BillingObligation && options.where.status === 'OPEN' && openDebt ? { id: 1 } : null),
      find: jest.fn(async entity => entity === BillingEvent ? [...events] : []),
      create: (_entity, row) => row,
      update: jest.fn(async (_entity, _id, patch) => { Object.assign(sub, patch); return { affected: 1 }; }),
      save: jest.fn(async (_entity, row) => {
        if (failAudit && row.metadata?.policy === 'ADMIN_PRICING_V1') throw Error('audit unavailable');
        row.id = events.length + 160; events.push(row); return row;
      }),
    };
    const db: any = { manager, transaction: async callback => {
      const beforeSub = structuredClone(sub), beforeEvents = structuredClone(events);
      try { return await callback(manager); } catch (error) { sub = beforeSub; events = beforeEvents; throw error; }
    } };
    service = new AdminBillingService({} as any, {} as any, db, {} as any, {} as any, {} as any, {} as any,
      new PricingService(null, null, null));
  });
  afterEach(() => jest.useRealTimers());
  const adjustments = () => events.filter(e => e.metadata?.reason === 'PERSONAL_PRICE_UPDATE');

  it('offsets the old 159 NIS terms when setting a 50 NIS VAT-inclusive personal price', async () => {
    const result = await service.updateSubscriptionPricing(60, payload(), 'admin');
    expect(adjustments()).toHaveLength(1);
    expect(adjustments()[0].metadata.change).toMatchObject({ sourcePlanId: 5, targetPlanId: 5,
      sourceMonthlyNetAgorot: 15900, targetMonthlyNetAgorot: 4237, changedAt: now.toISOString(), deltaNetAgorot: -11645 });
    expect(result.nextBillingBreakdown).toMatchObject({ appliedNetAgorot: 738, base: { amountIncludingVatAgorot: 5000 } });
    expect(result.next).toMatchObject({ amountBeforeVatAgorot: 4975, amountIncludingVatAgorot: 5871 });
    expect(sub.currentPeriodStart).toEqual(start); expect(sub.currentPeriodEnd).toEqual(end);
  });
  it('does not add another adjustment when the identical settings are saved twice', async () => {
    await service.updateSubscriptionPricing(60, payload(), 'admin');
    await service.updateSubscriptionPricing(60, payload(), 'admin');
    expect(adjustments()).toHaveLength(1);
  });
  it('can reconcile a personal price already saved by the earlier buggy version', async () => {
    sub.customPlanPrices = [{ ...personal }];
    const result = await service.updateSubscriptionPricing(60, payload(), 'admin');
    expect(result.next?.amountIncludingVatAgorot).toBe(5871);
    expect(adjustments()).toHaveLength(1);
  });
  it.each(['future price', 'other plan'])('does not change current service terms for %s', async kind => {
    const price = { ...personal, ...(kind === 'future price' ? { startDate: '2027-01-08' } : { planId: 9 }) };
    await service.updateSubscriptionPricing(60, { ...payload(), customPlanPrices: [price] }, 'admin');
    expect(adjustments()).toHaveLength(0);
  });
  it('supports a zero personal price and preserves the remaining credit for renewal', async () => {
    const result = await service.updateSubscriptionPricing(60, { ...payload(), customPlanPrices: [{ ...personal, amountAgorot: 0 }] }, 'admin');
    expect(result.next?.amountIncludingVatAgorot).toBe(0);
    expect(result.nextBillingBreakdown?.carryNetAgorot).toBeLessThan(0);
    expect(adjustments()).toHaveLength(1);
  });
  it('rolls back both price and proration if the pricing audit cannot be saved', async () => {
    failAudit = true;
    await expect(service.updateSubscriptionPricing(60, payload(), 'admin')).rejects.toThrow('audit unavailable');
    expect(sub.customPlanPrices).toEqual([]); expect(adjustments()).toHaveLength(0);
  });
  it('does not rewrite or bypass an already open obligation', async () => {
    openDebt = true;
    await expect(service.updateSubscriptionPricing(60, payload(), 'admin')).rejects.toThrow('מצב החיוב');
    expect(manager.update).not.toHaveBeenCalled(); expect(adjustments()).toHaveLength(0);
  });
});
