import { paymentHistoryEvidence } from './payment-history-breakdown';
import { BillingObligation } from '../entities/billing-obligation.entity';
import { BillingService } from '../services/billing.service';

describe('saved payment-history breakdown', () => {
  const names = new Map([[5, 'Independent'], [6, 'Business']]);
  let payment: any, debt: any, allocation: any, manager: any;
  beforeEach(() => {
    payment = { id: 200, firebaseId: 'owner', subscriptionId: 60, eventType: 'RENEWAL_SUCCESS', billingAttemptId: 9,
      amountBeforeVatAgorot: 4975, vatAmountAgorot: 896, amountAgorot: 5871, metadata: {} };
    debt = { id: 20, firebaseIdSnapshot: 'owner', subscriptionId: 60, satisfiedAttemptId: 9, planId: 5,
      periodStart: '2027-01-08', periodEnd: '2027-02-08', amountAgorot: 5871, amountBeforeVatAgorot: 4975 };
    allocation = { id: 180, firebaseId: 'owner', subscriptionId: 60, billingObligationId: 20,
      metadata: { policy: 'ADMIN_DEFERRED_PRORATION_V1', command: 'ALLOCATE', secret: 'never expose', quote: {
        base: { amountBeforeVatAgorot: 4237 }, total: { amountIncludingVatAgorot: 5871 }, appliedNetAgorot: 738, carryNetAgorot: 0,
        changes: [{ sourcePlanName: 'Business at payment', targetPlanName: 'Independent at payment', changedAt: '2026-12-08',
          periodEnd: '2027-01-08', unusedSourceNetAgorot: 3495, remainingTargetNetAgorot: 4233, private: 'not public' }],
      } } };
    manager = { find: jest.fn(async entity => entity === BillingObligation ? [debt] : [allocation]) };
  });
  it('returns the saved adjustment and original VAT without leaking operational metadata', async () => {
    const evidence = await paymentHistoryEvidence(manager, 'owner', [payment]);
    const result = evidence.forPayment(payment, names);
    expect(result.planId).toBe(5);
    expect(result.breakdown).toMatchObject({ amountIncludingVatAgorot: 5871, vatAmountAgorot: 896,
      periods: [{ baseNetAgorot: 4237, adjustmentNetAgorot: 738, changes: [{ sourcePlanName: 'Business at payment' }] }] });
    expect(JSON.stringify(result)).not.toMatch(/secret|private|never expose/);
    expect(manager.find.mock.calls[0][1].where[0].firebaseIdSnapshot).toBe('owner');
    expect(manager.find.mock.calls[1][1].where[0].firebaseId).toBe('owner');
  });
  it('reads an immediately paid upgrade from its reserved snapshot, not later plan changes', async () => {
    allocation.billingAttemptId = 9;
    allocation.metadata = { policy: 'PRORATED_V1', command: 'UPGRADE_RESERVED', snapshot: {
      sourcePlanId: 6, targetPlanId: 5, sourceMonthlyNetAgorot: 3500, targetMonthlyNetAgorot: 15900,
      quotedAt: '2026-12-08', sourcePeriodEnd: '2027-01-08', amountBeforeVatAgorot: 4975, finalAmountAgorot: 5871 } };
    const result = (await paymentHistoryEvidence(manager, 'owner', [payment])).forPayment(payment, names);
    expect(result.breakdown.periods[0]).toMatchObject({ adjustmentNetAgorot: 4975, changes: [{ sourceMonthlyNetAgorot: 3500,
      targetMonthlyNetAgorot: 15900, sourcePlanName: 'Business', targetPlanName: 'Independent' }] });
  });
  it.each(['foreign owner', 'other subscription', 'other obligation', 'amount mismatch'])('does not attach %s evidence', async kind => {
    if (kind === 'foreign owner') allocation.firebaseId = 'other';
    if (kind === 'other subscription') allocation.subscriptionId = 61;
    if (kind === 'other obligation') allocation.billingObligationId = 99;
    if (kind === 'amount mismatch') allocation.metadata.quote.total.amountIncludingVatAgorot = 999;
    expect((await paymentHistoryEvidence(manager, 'owner', [payment])).forPayment(payment, names).breakdown).toBeUndefined();
  });
  it('does not advertise ordinary payments, failed attempts or refunds as upgrade charges', async () => {
    manager.find.mockImplementation(async entity => entity === BillingObligation ? [debt] : []);
    const evidence = await paymentHistoryEvidence(manager, 'owner', [payment]);
    expect(evidence.forPayment(payment, names)).toEqual({ planId: 5 });
    expect(evidence.forPayment({ ...payment, eventType: 'REFUND_SUCCESS' }, names)).toEqual({});
    expect(evidence.forPayment({ ...payment, eventType: 'RENEWAL_FAILED' }, names)).toEqual({});
  });
  it('includes ordinary periods alongside an adjusted period in a recovery payment', async () => {
    manager.find.mockImplementation(async entity => entity === BillingObligation ? [debt, { ...debt, id: 21,
      periodStart: '2027-02-08', periodEnd: '2027-03-08', amountBeforeVatAgorot: 4237, amountAgorot: 5000 }] : [allocation]);
    payment.amountAgorot += 5000; payment.amountBeforeVatAgorot += 4237; payment.vatAmountAgorot += 763;
    const result = (await paymentHistoryEvidence(manager, 'owner', [payment])).forPayment(payment, names);
    expect(result.breakdown.periods).toHaveLength(2);
    expect(result.breakdown.periods[1]).toMatchObject({ baseNetAgorot: 4237, adjustmentNetAgorot: 0 });
    expect(result.breakdown.amountIncludingVatAgorot).toBe(10871);
  });
  it('history uses the paid plan and keeps receipt actions, never falling back to today’s subscription plan', async () => {
    const service: any = Object.create(BillingService.prototype);
    service.billingEventService = { findUserPaymentHistory: jest.fn(async () => [payment, { id: 201, metadata: {}, eventType: 'PAYMENT_SUCCESS' }]) };
    service.subscriptionRepo = { manager, find: jest.fn(async () => [{ id: 60, planId: 99 }]) };
    service.planRepo = { find: jest.fn(async () => [...names].map(([id,name]) => ({ id,name }))) };
    service.documentsService = { findDownloadableBillingReceiptDocIds: jest.fn(async () => new Set([50])) };
    payment.receiptDocId = 50;
    const rows = await service.getUserPaymentHistory('owner');
    expect(rows[0]).toMatchObject({ planName: 'Independent', receiptAvailable: true, breakdown: { amountIncludingVatAgorot: 5871 } });
    expect(rows[1].planName).toBeNull();
    expect(service.subscriptionRepo.find).not.toHaveBeenCalled();
  });
});
