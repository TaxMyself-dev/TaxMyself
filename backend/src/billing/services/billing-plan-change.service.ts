import { TrialActivation } from './trial-activation';
import { paidMonthlyNet } from '../domain/paid-monthly-terms';
import { isPlanInCatalog } from '../domain/plan-catalog';
import { ConflictException, Optional, ForbiddenException, Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { BillingEvent } from '../entities/billing-event.entity';
import { BillingObligation } from '../entities/billing-obligation.entity';
import { Subscription } from '../entities/subscription.entity';
import { SubscriptionPlan } from '../entities/subscription-plan.entity';
import { BillingAccessMode, BillingEventType, BillingObligationStatus, SubscriptionStatus } from '../enums/billing.enums';
import { latestPlanChangeCommand, matchesPlanChangeSource, PLAN_CHANGE_POLICY, PLAN_CHANGE_QUOTE_TTL_MS,
  PlanChangeSnapshot, planChangeQuote, proratedDifference } from '../domain/billing-plan-change';
import { assertBillingOwnerMutation, BillingMutationActorContext } from './billing-attempt-orchestration.service';
import { assertPricingFingerprint, frozenPricePlanPatch } from '../domain/subscription-pricing';
import { PricingService } from './pricing.service';

@Injectable()
export class BillingPlanChangeService {
  constructor(private readonly dataSource: DataSource, private readonly pricing: PricingService, @Optional() private readonly activation?: TrialActivation) {}

  private assertEligible(sub: Subscription, now = new Date()): void {
    if (sub.canceledAt) throw new ConflictException('יש לבטל את בקשת ביטול המנוי לפני שינוי תוכנית.');
    if (sub.billingAccessMode === BillingAccessMode.COMPLIMENTARY_FULL || sub.status !== SubscriptionStatus.ACTIVE ||
      sub.canceledAt || !sub.planId || !sub.currentPeriodStart || !sub.currentPeriodEnd || !sub.nextBillingDate ||
      sub.currentPeriodEnd <= now || sub.nextBillingDate <= now ||
      sub.nextBillingDate.getTime() !== sub.currentPeriodEnd.getTime() || sub.renewalAttempts > 0) {
      throw new ConflictException('יש להשלים את החידוש או הסדרת החוב לפני שינוי תוכנית.');
    }
  }

  private async assertNoPendingPayment(manager: EntityManager, subscriptionId: number): Promise<void> {
    const open = await manager.find(BillingObligation, {
      where: { subscriptionId, status: BillingObligationStatus.OPEN }, order: { id: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    });
    if (open.some(debt => debt.activeAttemptId != null)) {
      throw new ConflictException('קיים תהליך תשלום שטרם הסתיים. יש להשלים אותו לפני שינוי תוכנית.');
    }
  }


  async preview(actor: BillingMutationActorContext, planId: number, quotedAt?: string) {
    assertBillingOwnerMutation(actor);
    const sub = await this.dataSource.manager.findOne(Subscription, { where: { firebaseId: actor.subjectFirebaseId } });
    if (!sub) throw new ConflictException('Subscription not found');
    this.assertEligible(sub);
    if (sub.planId === planId) throw new ConflictException('זו התוכנית הנוכחית שלך.');
    const at = quotedAt ? new Date(quotedAt) : new Date();
    if (!Number.isFinite(at.getTime()) || at.getTime() > Date.now() || Date.now() - at.getTime() > PLAN_CHANGE_QUOTE_TTL_MS) {
      throw new ConflictException('הצעת שינוי התוכנית פגה. יש לרענן את הפירוט.');
    }
    const [target, current, targetPlan, command] = await Promise.all([
      this.pricing.calculateCheckoutPrice(sub.firebaseId, planId),
      this.dataSource.manager.findOne(SubscriptionPlan, { where: { id: sub.planId } }),
      this.dataSource.manager.findOne(SubscriptionPlan, { where: { id: planId, isActive: true } }),
      latestPlanChangeCommand(this.dataSource.manager, sub.id),
    ]);
    if (command?.metadata?.command === 'SCHEDULE' && command.metadata.snapshot?.adminChange) {
      throw new ConflictException('An administrator has scheduled a change for the next renewal');
    }
    if (!targetPlan || !isPlanInCatalog(sub.billingCatalog, targetPlan)) {
      throw new ConflictException('התוכנית אינה זמינה במסלול שלך.');
    }
    if (!current || target.currency !== current.currency || target.currency !== 'ILS') throw new ConflictException('Unsupported plan currency');
    const currentBase = this.pricing.resolveEffectivePlanPrice(current, target.billingBusinessType);
    const action = target.originalAmountAgorot >= currentBase
      ? 'UPGRADE' as const : 'DOWNGRADE' as const;
    // A scheduled downgrade grants no credit and therefore needs no old-price reconstruction.
    const sourceNet = action === 'UPGRADE' ? await paidMonthlyNet(this.dataSource.manager, sub) : 0;
    const net = action === 'UPGRADE' ? proratedDifference(sourceNet, target.amountBeforeVatAgorot,
      sub.currentPeriodStart!, sub.currentPeriodEnd!, at) : 0;
    const amounts = this.pricing.calculateBillingAmounts(net);
    const renewal = await this.pricing.calculateCheckoutPrice(sub.firebaseId, planId, sub.currentPeriodEnd!);
    const snapshot: PlanChangeSnapshot = {
      pricingFingerprint: target.pricingFingerprint,
      policy: PLAN_CHANGE_POLICY, action, sourcePlanId: sub.planId, targetPlanId: planId,
      sourcePeriodStart: sub.currentPeriodStart!.toISOString(), sourcePeriodEnd: sub.currentPeriodEnd!.toISOString(),
      quotedAt: at.toISOString(), scheduleEventId: command?.id ?? null,
      sourceMonthlyNetAgorot: sourceNet, targetMonthlyNetAgorot: target.amountBeforeVatAgorot,
      renewalAmountAgorot: renewal.finalAmountAgorot, amountBeforeVatAgorot: net,
      vatAmountAgorot: amounts.vatAmountAgorot, finalAmountAgorot: amounts.amountIncludingVatAgorot, currency: 'ILS',
    };
    return { ...snapshot, planChangeQuote: planChangeQuote(snapshot),
      effectiveAt: action === 'UPGRADE' ? at.toISOString() : snapshot.sourcePeriodEnd,
      nextBillingDate: snapshot.sourcePeriodEnd, vatRate: amounts.vatRate,
      expiresAt: new Date(at.getTime() + PLAN_CHANGE_QUOTE_TTL_MS).toISOString() };
  }

  async pending(subscriptionId: number, manager = this.dataSource.manager) {
    const command = await latestPlanChangeCommand(manager, subscriptionId);
    if (command?.metadata?.command !== 'SCHEDULE') return null;
    const snapshot = command.metadata.snapshot as PlanChangeSnapshot;
    const sub = await manager.findOne(Subscription, { where: { id: subscriptionId } });
    if (!sub || sub.billingAccessMode === BillingAccessMode.COMPLIMENTARY_FULL ||
      sub.status !== SubscriptionStatus.ACTIVE || !matchesPlanChangeSource(sub, snapshot)) return null;
    const plan = await manager.findOne(SubscriptionPlan, { where: { id: snapshot.targetPlanId } });
    return { eventId: command.id, planId: snapshot.targetPlanId, planName: plan?.name ?? 'תוכנית',
      effectiveAt: snapshot.sourcePeriodEnd, estimatedRenewalAmountAgorot: snapshot.renewalAmountAgorot,
      managedByAdmin: !!snapshot.adminChange };
  }

  async applyLocal(actor: BillingMutationActorContext, snapshot: PlanChangeSnapshot) {
    assertBillingOwnerMutation(actor);
    if (snapshot.action === 'RENEWAL') throw new ForbiddenException('This change is managed by an administrator');
    const result = await this.dataSource.transaction(async manager => {
      const sub = await manager.findOne(Subscription, { where: { firebaseId: actor.subjectFirebaseId }, lock: { mode: 'pessimistic_write' } });
      if (!sub) throw new ForbiddenException('Subscription owner mismatch');
      this.assertEligible(sub);
      if (Date.now() - new Date(snapshot.quotedAt).getTime() > PLAN_CHANGE_QUOTE_TTL_MS) throw new ConflictException('הפירוט פג. יש לרענן.');
      if (!matchesPlanChangeSource(sub, snapshot)) throw new ConflictException('מצב המנוי השתנה. יש לרענן את הפירוט.');
      const command = await latestPlanChangeCommand(manager, sub.id);
      if ((command?.id ?? null) !== snapshot.scheduleEventId) throw new ConflictException('בקשת שינוי התוכנית השתנתה. יש לרענן.');
      await this.assertNoPendingPayment(manager, sub.id);
      await assertPricingFingerprint(manager, sub, snapshot.targetPlanId, snapshot.pricingFingerprint);
      const target = await manager.findOne(SubscriptionPlan, { where: { id: snapshot.targetPlanId, isActive: true }, lock: { mode: 'pessimistic_read' } });
      if (target && !isPlanInCatalog(sub.billingCatalog, target)) throw new ConflictException('Plan is outside the subscription catalog');
      if (!target) throw new ConflictException('התוכנית אינה זמינה להצטרפות');
      if (snapshot.action === 'UPGRADE' && snapshot.finalAmountAgorot !== 0) throw new ConflictException('Payment required');
      await this.writeCommand(manager, sub, snapshot.action === 'DOWNGRADE' ? 'SCHEDULE' : 'APPLY', snapshot);
      if (snapshot.action === 'UPGRADE') {
        await manager.update(Subscription, sub.id, { planId: snapshot.targetPlanId, ...await frozenPricePlanPatch(manager, sub, snapshot.targetPlanId) });
        await manager.save(BillingEvent, manager.create(BillingEvent, { firebaseId: sub.firebaseId, subscriptionId: sub.id,
          eventType: BillingEventType.PLAN_CHANGED, metadata: { policy: PLAN_CHANGE_POLICY, snapshot, withoutCharge: true } }));
      }
      return { status: snapshot.action === 'DOWNGRADE' ? 'SCHEDULED' : 'APPLIED', effectiveAt: snapshot.action === 'DOWNGRADE'
        ? snapshot.sourcePeriodEnd : snapshot.quotedAt };
    });
    if (snapshot.action === 'UPGRADE') this.activation?.next(actor.subjectFirebaseId);
    return result;
  }

  async cancel(actor: BillingMutationActorContext, expectedEventId: number) {
    assertBillingOwnerMutation(actor);
    return this.dataSource.transaction(async manager => {
      const sub = await manager.findOne(Subscription, { where: { firebaseId: actor.subjectFirebaseId }, lock: { mode: 'pessimistic_write' } });
      if (!sub) throw new ForbiddenException('Subscription owner mismatch');
      this.assertEligible(sub);
      const command = await latestPlanChangeCommand(manager, sub.id);
      if (command?.metadata?.snapshot?.adminChange) throw new ConflictException('This change is managed by an administrator');
      if (command?.id !== expectedEventId || command.metadata?.command !== 'SCHEDULE') throw new ConflictException('בקשת השנמוך השתנתה. יש לרענן.');
      await this.assertNoPendingPayment(manager, sub.id);
      await this.writeCommand(manager, sub, 'CANCEL', command.metadata.snapshot);
      return { status: 'CANCELED' };
    });
  }

  async applyDue(subscriptionId: number): Promise<void> {
    await this.dataSource.transaction(async manager => {
      const sub = await manager.findOne(Subscription, { where: { id: subscriptionId }, lock: { mode: 'pessimistic_write' } });
      if (!sub || sub.canceledAt || sub.status !== SubscriptionStatus.ACTIVE || sub.billingAccessMode === BillingAccessMode.COMPLIMENTARY_FULL) return;
      const command = await latestPlanChangeCommand(manager, sub.id);
      if (command?.metadata?.command !== 'SCHEDULE') return;
      const snapshot = command.metadata.snapshot as PlanChangeSnapshot;
      if (new Date(snapshot.sourcePeriodEnd) > new Date()) return;
      if (!matchesPlanChangeSource(sub, snapshot)) {
        await this.writeCommand(manager, sub, 'CANCEL', snapshot);
        return;
      }
      await this.assertNoPendingPayment(manager, sub.id);
      const target = await manager.findOne(SubscriptionPlan, { where: { id: snapshot.targetPlanId }, lock: { mode: 'pessimistic_read' } });
      if (!target) throw new ConflictException('Scheduled plan is unavailable; manual review required');
      const fixedPrice = snapshot.adminChange?.fixedPrice;
      await manager.update(Subscription, sub.id, {
        planId: target.id,
        ...await frozenPricePlanPatch(manager, sub, target.id),
        ...(fixedPrice ? { customPlanPrices: [
          ...(sub.customPlanPrices ?? []).filter(price => price.planId !== fixedPrice.planId), fixedPrice,
        ] } : {}),
      });
      await this.writeCommand(manager, sub, 'APPLY', snapshot);
      await manager.save(BillingEvent, manager.create(BillingEvent, { firebaseId: sub.firebaseId, subscriptionId: sub.id,
        eventType: BillingEventType.PLAN_CHANGED, metadata: { policy: PLAN_CHANGE_POLICY, snapshot, scheduled: true } }));
    });
  }

  private async writeCommand(manager: EntityManager, sub: Subscription, command: string, snapshot: PlanChangeSnapshot) {
    await manager.save(BillingEvent, manager.create(BillingEvent, { firebaseId: sub.firebaseId, subscriptionId: sub.id,
      eventType: BillingEventType.PLAN_CHANGE_REQUESTED, metadata: { policy: PLAN_CHANGE_POLICY, command, snapshot } }));
  }
}
