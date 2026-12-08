import { allocateDeferredProration, DEFERRED_PRORATION_POLICY as policy, deferredProrationQuote, prorationChange } from './deferred-plan-proration';
import { BillingEvent } from '../entities/billing-event.entity';

describe('deferred administrator proration', () => {
  const base = (net: number) => ({ amountBeforeVatAgorot: net, vatRate: 18,
    vatAmountAgorot: Math.round(net * .18), amountIncludingVatAgorot: net + Math.round(net * .18) });
  const change = (source = 5000, target = 10000, at = '2026-09-16T00:00:00Z') => prorationChange({
    sourcePlanId: 1, sourcePlanName: 'Old', targetPlanId: 2, targetPlanName: 'New',
    sourceMonthlyNetAgorot: source, targetMonthlyNetAgorot: target,
    periodStart: '2026-09-01T00:00:00Z', periodEnd: '2026-10-01T00:00:00Z', changedAt: at,
  });
  const event = (id: number, data: any) => ({ id, metadata: { policy, ...data } } as BillingEvent);
  const changed = (value = change()) => event(1, { command: 'CHANGE', change: value });

  it('adds only the unpaid difference to the next full period', () => {
    const quote = deferredProrationQuote([changed()], base(10000))!;
    expect(quote.changes[0]).toMatchObject({ unusedSourceNetAgorot: 2500, remainingTargetNetAgorot: 5000 });
    expect(quote.appliedNetAgorot).toBe(2500);
    expect(quote.total).toEqual(base(12500));
  });
  it('calculates against actual period length and rounds to integer agorot', () => {
    expect(change(5001, 10001, '2026-09-11T00:00:00Z').deltaNetAgorot).toBe(3333);
    expect(() => change(5000, 10000, '2026-10-01T00:00:00Z')).toThrow();
  });
  it('accumulates several transitions without charging earlier changes twice', () => {
    const events = [changed(), event(2, { command: 'CHANGE', change: change(10000, 15000, '2026-09-25T00:00:00Z') })];
    const quote = deferredProrationQuote(events, base(15000))!;
    expect(quote.appliedNetAgorot).toBe(3500);
    expect(quote.total).toEqual(base(18500));
    events.push(event(3, { command: 'ALLOCATE', quote }));
    expect(deferredProrationQuote(events, base(15000))).toBeUndefined();
  });
  it('cancels inverse transitions at the same instant including rounding', () => {
    const at = '2026-09-12T12:34:56Z';
    const quote = deferredProrationQuote([changed(change(5001, 9007, at)),
      event(2, { command: 'CHANGE', change: change(9007, 5001, at) })], base(5001))!;
    expect(quote.appliedNetAgorot).toBe(0);
    expect(quote.total).toEqual(base(5001));
  });
  it('carries a large credit forward without a negative provider charge or loss of credit', () => {
    const events = [changed(change(20000, 1000))];
    const first = deferredProrationQuote(events, base(1000))!;
    expect(first.total.amountIncludingVatAgorot).toBe(0);
    expect(first.carryNetAgorot).toBe(-8500);
    events.push(event(2, { command: 'ALLOCATE', quote: first }));
    const second = deferredProrationQuote(events, base(10000))!;
    expect(second.appliedNetAgorot).toBe(-8500);
    expect(second.total).toEqual(base(1500));
    expect(second.carryNetAgorot).toBe(0);
  });
  it('allocates to the canonical debt once and rejects stale quotes', async () => {
    const events = [changed()];
    const quote = deferredProrationQuote(events, base(10000))!;
    const manager: any = { find: jest.fn(async () => events), create: (_entity, row) => row,
      save: jest.fn(async (_entity, row) => { row.id = events.length + 1; events.push(row); return row; }) };
    const sub: any = { id: 7, firebaseId: 'owner', planId: 2 };
    await allocateDeferredProration(manager, sub, quote, 2, '2026-10-01', 99);
    expect(manager.save).toHaveBeenCalledWith(BillingEvent, expect.objectContaining({ billingObligationId: 99 }));
    await expect(allocateDeferredProration(manager, sub, quote, 2, '2026-10-01', 100)).rejects.toThrow();
    expect(manager.save).toHaveBeenCalledTimes(1);
  });
  it('rejects a request omitting an adjustment added after its pricing read', async () => {
    const manager: any = { find: async () => [changed()], save: jest.fn() };
    await expect(allocateDeferredProration(manager, { id: 7 } as any, undefined, 2, '2026-10-01', 1)).rejects.toThrow();
    expect(manager.save).not.toHaveBeenCalled();
  });
});
