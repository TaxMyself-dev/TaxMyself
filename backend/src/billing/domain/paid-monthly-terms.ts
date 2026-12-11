import { ConflictException } from '@nestjs/common';
import { EntityManager, In, Raw } from 'typeorm';
import { BillingEvent } from '../entities/billing-event.entity';
import { BillingObligation } from '../entities/billing-obligation.entity';
import { Subscription } from '../entities/subscription.entity';
import { BillingEventType, BillingObligationStatus } from '../enums/billing.enums';
import { billingDate } from './billing-debt-periods';
import { PLAN_CHANGE_POLICY, reservedUpgradeSnapshot } from './billing-plan-change';
import { obligationProration, prorationEvents } from './deferred-plan-proration';

/** Saved monthly service terms, excluding settlement of earlier periods. */
export async function paidMonthlyNet(manager: EntityManager, sub: Subscription): Promise<number> {
    const paid = await manager.findOne(BillingObligation, {
      where: { subscriptionId: sub.id, status: BillingObligationStatus.SATISFIED, planId: sub.planId,
        periodStart: billingDate(sub.currentPeriodStart!), periodEnd: billingDate(sub.currentPeriodEnd!) },
      order: { id: 'DESC' },
    });
    const changes = await prorationEvents(manager, sub.id);
    const latest = changes.filter(e => e.metadata?.command === 'CHANGE' &&
      e.metadata.change.periodStart === sub.currentPeriodStart!.toISOString()).sort((a,b) => b.id-a.id)[0];
    // Owner upgrades (including a zero-charge upgrade) can follow an admin change.
    // The latest applied terms win, even if the customer returns to an earlier plan.
    const applied = await manager.findOne(BillingEvent, {
      where: { subscriptionId: sub.id, eventType: BillingEventType.PLAN_CHANGED,
        metadata: Raw(alias => `JSON_UNQUOTE(JSON_EXTRACT(${alias}, '$.policy')) = :policy AND JSON_EXTRACT(${alias}, '$.snapshot.targetPlanId') = :planId AND JSON_UNQUOTE(JSON_EXTRACT(${alias}, '$.snapshot.sourcePeriodStart')) = :start`,
          { policy: PLAN_CHANGE_POLICY, planId: sub.planId, start: sub.currentPeriodStart!.toISOString() }) }, order: { id: 'DESC' },
    });
    if (applied?.metadata?.snapshot?.targetMonthlyNetAgorot != null &&
      (!latest || applied.id > latest.id) && (!paid || applied.createdAt >= paid.createdAt)) {
      return applied.metadata.snapshot.targetMonthlyNetAgorot;
    }
    if (latest?.metadata?.change.targetPlanId === sub.planId &&
      (!paid || paid.createdAt <= new Date(latest.metadata.change.changedAt))) {
      return latest.metadata.change.targetMonthlyNetAgorot;
    }
    if (paid) {
      const allocation = await obligationProration(manager, paid.id);
      if (allocation) return allocation.base.amountBeforeVatAgorot;
      const upgrade = paid.satisfiedAttemptId ? await reservedUpgradeSnapshot(manager, paid.satisfiedAttemptId) : null;
      if (paid.obligationKey?.includes(':prorated:') && !upgrade) throw new ConflictException('Missing paid upgrade terms; review required');
      return upgrade?.targetMonthlyNetAgorot ?? paid.amountBeforeVatAgorot;
    }
    const freePeriod = await manager.findOne(BillingEvent, { where: { subscriptionId: sub.id, eventType: BillingEventType.PLAN_CHANGED,
      metadata: Raw(alias => `JSON_UNQUOTE(JSON_EXTRACT(${alias}, '$.policy')) = 'ZERO_PRICE_PERIOD_V1' AND JSON_EXTRACT(${alias}, '$.planId') = :freePlan AND JSON_UNQUOTE(JSON_EXTRACT(${alias}, '$.periodStart')) = :freeStart`,
        { freePlan: sub.planId, freeStart: sub.currentPeriodStart!.toISOString() }) }, order: { id: 'DESC' } });
    if (freePeriod) return freePeriod.metadata?.monthlyNetAgorot ?? 0;
    // Legacy paid subscriptions can use their saved successful-payment VAT breakdown.
    const legacy = await manager.findOne(BillingEvent, {
      where: { subscriptionId: sub.id, eventType: In([BillingEventType.PAYMENT_SUCCESS, BillingEventType.RENEWAL_SUCCESS]),
        metadata: Raw(alias => `JSON_EXTRACT(${alias}, '$.planId') = :planId`, { planId: sub.planId }) },
      order: { id: 'DESC' },
    });
    if (legacy?.amountBeforeVatAgorot != null && legacy.createdAt >= sub.currentPeriodStart! && legacy.createdAt < sub.currentPeriodEnd!) {
      return legacy.amountBeforeVatAgorot;
    }
    throw new ConflictException('חסרים תנאי התשלום של התקופה הנוכחית. יש לפנות לתמיכה לפני שינוי תוכנית.');
}
