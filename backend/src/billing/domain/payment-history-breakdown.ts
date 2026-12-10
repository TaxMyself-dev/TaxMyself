import { EntityManager, In } from 'typeorm';
import { BillingEvent } from '../entities/billing-event.entity';
import { BillingObligation } from '../entities/billing-obligation.entity';
import { BillingEventType as E } from '../enums/billing.enums';
import { DEFERRED_PRORATION_POLICY } from './deferred-plan-proration';
import { PLAN_CHANGE_POLICY } from './billing-plan-change';

export interface PaymentHistoryChange {
  sourcePlanName: string; targetPlanName: string; changedAt: string; periodEnd: string;
  unusedSourceNetAgorot?: number; remainingTargetNetAgorot?: number;
  sourceMonthlyNetAgorot?: number; targetMonthlyNetAgorot?: number;
}
export interface PaymentHistoryPeriod {
  periodStart: string; periodEnd: string; planName: string;
  baseNetAgorot?: number; adjustmentNetAgorot: number; carryNetAgorot?: number;
  changes: PaymentHistoryChange[];
}
export interface PaymentHistoryBreakdown {
  amountBeforeVatAgorot: number; vatAmountAgorot: number; amountIncludingVatAgorot: number;
  periods: PaymentHistoryPeriod[];
}

/** Read saved allocations/reservations only. Never calculate historical charges
 * from live catalog prices or the subscription's current plan. Batch per owner. */
export async function paymentHistoryEvidence(manager: EntityManager, owner: string, payments: BillingEvent[]) {
  const charges = payments.filter(e => [E.PAYMENT_SUCCESS, E.RENEWAL_SUCCESS].includes(e.eventType));
  const attemptIds = charges.map(e => e.billingAttemptId).filter((id): id is number => id != null);
  const obligationIds = charges.map(e => e.billingObligationId).filter((id): id is number => id != null);
  const debts = attemptIds.length || obligationIds.length ? await manager.find(BillingObligation, {
    where: [
      ...(attemptIds.length ? [{ firebaseIdSnapshot: owner, satisfiedAttemptId: In(attemptIds) }] : []),
      ...(obligationIds.length ? [{ firebaseIdSnapshot: owner, id: In(obligationIds) }] : []),
    ],
  }) : [];
  const records = debts.length || attemptIds.length ? await manager.find(BillingEvent, {
    where: [
      ...(debts.length ? [{ firebaseId: owner, eventType: E.PLAN_CHANGE_REQUESTED, billingObligationId: In(debts.map(d => d.id)) }] : []),
      ...(attemptIds.length ? [{ firebaseId: owner, eventType: E.PLAN_CHANGE_REQUESTED, billingAttemptId: In(attemptIds) }] : []),
    ], order: { id: 'ASC' },
  }) : [];
  const planIds = new Set<number>();
  debts.forEach(d => planIds.add(d.planId));
  records.forEach(r => {
    if (r.metadata?.policy === PLAN_CHANGE_POLICY && r.metadata.command === 'UPGRADE_RESERVED') {
      planIds.add(r.metadata.snapshot.sourcePlanId); planIds.add(r.metadata.snapshot.targetPlanId);
    }
  });
  return { planIds, forPayment(event: BillingEvent, names: Map<number, string>): { planId?: number; breakdown?: PaymentHistoryBreakdown } {
    if (![E.PAYMENT_SUCCESS, E.RENEWAL_SUCCESS].includes(event.eventType)) return {};
    const owned = debts.filter(d => d.firebaseIdSnapshot === owner && d.subscriptionId === event.subscriptionId &&
      (d.id === event.billingObligationId || (event.billingAttemptId != null && d.satisfiedAttemptId === event.billingAttemptId)));
    const periods: PaymentHistoryPeriod[] = [];
    let hasProration = false;
    for (const debt of owned.sort((a,b) => a.periodStart.localeCompare(b.periodStart))) {
      const related = records.filter(r => r.firebaseId === owner && r.subscriptionId === event.subscriptionId);
      const allocation = related.find(r => r.billingObligationId === debt.id && r.metadata?.policy === DEFERRED_PRORATION_POLICY && r.metadata.command === 'ALLOCATE');
      const reservation = related.find(r => event.billingAttemptId != null && r.billingAttemptId === event.billingAttemptId &&
        r.billingObligationId === debt.id && r.metadata?.policy === PLAN_CHANGE_POLICY && r.metadata.command === 'UPGRADE_RESERVED');
      if (allocation) {
        const q = allocation.metadata!.quote;
        // Invalid/mismatched legacy evidence must not be presented as this charge.
        if (q?.total?.amountIncludingVatAgorot !== debt.amountAgorot || !Array.isArray(q.changes)) continue;
        hasProration = true;
        periods.push({ periodStart: debt.periodStart, periodEnd: debt.periodEnd, planName: names.get(debt.planId) ?? 'תוכנית לא ידועה',
          baseNetAgorot: q.base.amountBeforeVatAgorot, adjustmentNetAgorot: q.appliedNetAgorot, carryNetAgorot: q.carryNetAgorot,
          changes: q.changes.map(c => ({ sourcePlanName: c.sourcePlanName, targetPlanName: c.targetPlanName,
            changedAt: c.changedAt, periodEnd: c.periodEnd, unusedSourceNetAgorot: c.unusedSourceNetAgorot,
            remainingTargetNetAgorot: c.remainingTargetNetAgorot })) });
      } else if (reservation) {
        const s = reservation.metadata!.snapshot;
        if (s?.finalAmountAgorot !== debt.amountAgorot) continue;
        hasProration = true;
        periods.push({ periodStart: s.quotedAt, periodEnd: s.sourcePeriodEnd, planName: names.get(debt.planId) ?? 'תוכנית לא ידועה',
          adjustmentNetAgorot: s.amountBeforeVatAgorot,
          changes: [{ sourcePlanName: names.get(s.sourcePlanId) ?? 'תוכנית קודמת', targetPlanName: names.get(s.targetPlanId) ?? 'תוכנית חדשה',
            changedAt: s.quotedAt, periodEnd: s.sourcePeriodEnd, sourceMonthlyNetAgorot: s.sourceMonthlyNetAgorot,
            targetMonthlyNetAgorot: s.targetMonthlyNetAgorot }] });
      } else {
        periods.push({ periodStart: debt.periodStart, periodEnd: debt.periodEnd, planName: names.get(debt.planId) ?? 'תוכנית לא ידועה',
          baseNetAgorot: debt.amountBeforeVatAgorot, adjustmentNetAgorot: 0, changes: [] });
      }
    }
    const completeAmounts = event.amountBeforeVatAgorot != null && event.vatAmountAgorot != null && event.amountAgorot != null;
    return { planId: owned[0]?.planId,
      ...(hasProration && completeAmounts ? { breakdown: {
        amountBeforeVatAgorot: event.amountBeforeVatAgorot!, vatAmountAgorot: event.vatAmountAgorot!,
        amountIncludingVatAgorot: event.amountAgorot!, periods,
      } } : {}) };
  } };
}
