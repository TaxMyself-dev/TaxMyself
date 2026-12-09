import { paidMonthlyNet } from '../domain/paid-monthly-terms';
import { DEFERRED_PRORATION_POLICY, DeferredProrationQuote, deferredProrationQuote, prorationChange, prorationEvents } from '../domain/deferred-plan-proration';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Raw, Repository } from 'typeorm';
import { UpdateSubscriptionPricingDto } from '../dtos/admin/update-subscription-pricing.dto';
import { UpdateSubscriptionCatalogDto } from '../dtos/admin/update-subscription-catalog.dto';
import { isPlanInCatalog } from '../domain/plan-catalog';
import { latestPlanChangeCommand, matchesPlanChangeSource, PLAN_CHANGE_POLICY, PlanChangeSnapshot } from '../domain/billing-plan-change';
import { dateOnly, frozenPricePlanPatch, jerusalemDate } from '../domain/subscription-pricing';
import { SubscriptionPlan } from '../entities/subscription-plan.entity';
import { BillingCatalog, Subscription } from '../entities/subscription.entity';
import { PaymentMethod } from '../entities/payment-method.entity';
import { BillingAttempt } from '../entities/billing-attempt.entity';
import { BillingObligation } from '../entities/billing-obligation.entity';
import { BillingEvent } from '../entities/billing-event.entity';
import { Documents } from 'src/documents/documents.entity';
import { BusinessType, DocumentType } from 'src/enum';
import { User } from 'src/users/user.entity';
import { Business } from 'src/business/business.entity';
import { isDemoEmail } from 'src/demo-data/profiles';
import { BILLING_QA_PROFILE } from 'src/demo-data/profiles/billing-qa.profile';
import { CreatePlanDto } from '../dtos/admin/create-plan.dto';
import { UpdatePlanDto } from '../dtos/admin/update-plan.dto';
import { UpdateSubscriptionDiscountDto } from '../dtos/admin/update-subscription-discount.dto';
import { UpdateSubscriptionTrialEndDto } from '../dtos/admin/update-subscription-trial-end.dto';
import { UpdateSubscriptionPlanDto } from '../dtos/admin/update-subscription-plan.dto';
import { UpdateSubscriptionBillingAccessModeDto } from '../dtos/admin/update-subscription-billing-access-mode.dto';
import { RenewalBatchResult, RenewalResult, SubscriptionRenewalService } from './subscription-renewal.service';
import { BillingEventService } from './billing-event.service';
import { BillingReceiptService } from './billing-receipt.service';
import { BillingIssuerConfigService } from './billing-issuer-config.service';
import { PricingService } from './pricing.service';
import { BillingAccessMode, BillingAttemptStatus, BillingAttemptTrigger, BillingChargeMode, BillingEventType, BillingObligationKind, BillingObligationStatus, SubscriptionStatus } from '../enums/billing.enums';
import {
  AdminBillingExceptionAction,
  AdminBillingExceptionFailureCategory,
  AdminUnresolvedAttemptIndicator,
  AdminUnresolvedAttemptStatus,
  AdminUnresolvedBillingAttemptResponse,
} from '../dtos/admin/admin-billing-exception.dto';
import {
  BillingPreSubmissionFailureReason,
  preSubmissionFailureCategory,
} from './billing-attempt-orchestration.service';
import { BillingAttemptOrchestrationService } from './billing-attempt-orchestration.service';
import { BillingProviderRuntimeService } from './billing-provider-runtime.service';
import { BillingDebtService } from './billing-debt.service';
import { BillingLifecycleService } from './billing-lifecycle.service';
import { VAT_RATES } from 'src/enum';

/** Attempts that block a subscription's obligation and need admin visibility. */
const UNRESOLVED_ATTEMPT_STATUSES: AdminUnresolvedAttemptStatus[] = [
  BillingAttemptStatus.CREATED,
  BillingAttemptStatus.AWAITING_CUSTOMER,
  BillingAttemptStatus.PROCESSING,
  BillingAttemptStatus.CAPTURED,
  BillingAttemptStatus.UNKNOWN,
  BillingAttemptStatus.MANUAL_REVIEW,
];

/** Local pre-submission failures where the customer must fix the payment method. */
const CUSTOMER_PAYMENT_METHOD_FAILURES: ReadonlySet<string> = new Set(
  [
    BillingPreSubmissionFailureReason.NO_PAYMENT_METHOD,
    BillingPreSubmissionFailureReason.NO_STORED_TOKEN,
    BillingPreSubmissionFailureReason.CARD_EXPIRY_MISSING,
    BillingPreSubmissionFailureReason.CARD_EXPIRED,
  ].map(preSubmissionFailureCategory),
);

const TOKEN_DECRYPTION_FAILURE = preSubmissionFailureCategory(
  BillingPreSubmissionFailureReason.TOKEN_DECRYPTION_FAILED,
);

/**
 * Maps the persisted `failure_category` (never returned) and status to the
 * whitelisted classification and the party that has to act. Any provider-side
 * category, however it was recorded, collapses to "still being checked"
 * (UNKNOWN) or "checks exhausted" (MANUAL_REVIEW).
 */
export function classifyUnresolvedAttempt(
  status: AdminUnresolvedAttemptStatus,
  persistedCategory: string | null,
): {
  failureCategory: AdminBillingExceptionFailureCategory;
  requiredAction: AdminBillingExceptionAction;
} {
  if (status === BillingAttemptStatus.DECLINED) {
    return { failureCategory: 'PROVIDER_DECLINED', requiredAction: 'CUSTOMER_PAYMENT_METHOD' };
  }
  if (persistedCategory === 'HOSTED_CREATE_UNCERTAIN' || persistedCategory === 'HOSTED_CREATE_REJECTED') {
    return { failureCategory: 'HOSTED_CREATION_FAILED', requiredAction: 'INTERNAL_REVIEW' };
  }
  if (status === BillingAttemptStatus.CAPTURED) {
    return { failureCategory: 'POST_CAPTURE_PENDING', requiredAction: 'INTERNAL_REVIEW' };
  }
  if ([BillingAttemptStatus.CREATED, BillingAttemptStatus.AWAITING_CUSTOMER].includes(status)) {
    return { failureCategory: 'CHECKOUT_NOT_FINISHED', requiredAction: 'INTERNAL_REVIEW' };
  }
  if (persistedCategory && CUSTOMER_PAYMENT_METHOD_FAILURES.has(persistedCategory)) {
    return {
      failureCategory: 'MISSING_OR_EXPIRED_PAYMENT_METHOD',
      requiredAction: 'CUSTOMER_PAYMENT_METHOD',
    };
  }
  if (persistedCategory === TOKEN_DECRYPTION_FAILURE) {
    return { failureCategory: 'TOKEN_DECRYPTION_FAILED', requiredAction: 'INTERNAL_REVIEW' };
  }
  return [BillingAttemptStatus.MANUAL_REVIEW, BillingAttemptStatus.CAPTURED, BillingAttemptStatus.CREATED].includes(status)
    ? { failureCategory: 'RECONCILIATION_EXHAUSTED', requiredAction: 'INTERNAL_REVIEW' }
    : { failureCategory: 'PROVIDER_OUTCOME_UNKNOWN', requiredAction: 'AUTOMATIC_CHECK' };
}

export interface PendingReceiptFailure {
  receiptDocId: number | null;
  receiptEmailSent: boolean;
  billingEventId: number;
  eventType: string;
  subscriptionId: number | null;
  firebaseId: string;
  userName: string | null;
  userEmail: string | null;
  planId: number | null;
  planName: string | null;
  amountAgorot: number | null;
  cardcomDealNumber: string | null;
  createdAt: Date;
}

export interface AdminSubscriptionResponse extends AdminUnresolvedAttemptIndicator {
  subscriptionId: number;
  firebaseId: string;
  status: string;
  billingAccessMode: BillingAccessMode;
  billingCatalog: BillingCatalog;
  planMatchesCatalog?: boolean;
  scheduledPlanId?: number | null;
  scheduledPlanName?: string | null;
  scheduledPlanSlug?: string | null;
  scheduledPlanEffectiveAt?: Date | null;
  userId: number | null;
  userName: string | null;
  userEmail: string | null;
  isDemo: boolean;
  manualBillingActionsAllowed: boolean;
  hasOpenBanking: boolean;
  lastLoginAt: Date | null;
  businessId: number | null;
  businessName: string | null;
  planId: number | null;
  planName: string | null;
  planSlug: string | null;
  planPriceAgorot: number | null;
  pricePolicy?: 'LIVE' | 'FROZEN';
  frozenMonthlyPriceAgorot?: number | null;
  priceSource?: string;
  effectiveMonthlyPriceBeforeVatAgorot?: number | null;
  /** Renewal quote including scheduled terms, or the saved outstanding debt. */
  nextBillingBreakdown?: DeferredProrationQuote;
  nextBillingAmountAgorot: number | null;
  nextBillingAmountIncludingVatAgorot: number | null;
  lastBillingDate: Date | null;
  lastBillingAmountAgorot: number | null;
  lastBillingAmountIncludingVatAgorot: number | null;
  trialEnd: Date | null;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  nextBillingDate: Date | null;
  gracePeriodEndsAt: Date | null;
  canceledAt: Date | null;
  endedAt: Date | null;
  createdAt: Date;
  cardTokenExists: boolean;
  cardLast4: string | null;
  cardBrand: string | null;
  cardExpiryMonth: number | null;
  cardExpiryYear: number | null;
  discountPercent: number | null;
  discountAmountAgorot: number | null;
  discountStartDate: Date | null;
  discountEndDate: Date | null;
}

export interface AdminSubscriptionDiscountResponse {
  subscriptionId: number;
  discountPercent: number | null;
  discountAmountAgorot: number | null;
  discountStartDate: Date | null;
  discountEndDate: Date | null;
}

export interface AdminSubscriptionTrialEndResponse {
  subscriptionId: number;
  trialEnd: Date | null;
  status: SubscriptionStatus;
}

export interface AdminSubscriptionPlanResponse {
  subscriptionId: number;
  planId: number | null;
  planName: string | null;
  planSlug: string | null;
  planPriceAgorot: number | null;
}

export interface AdminSubscriptionBillingAccessModeResponse {
  subscriptionId: number;
  billingAccessMode: BillingAccessMode;
  status: SubscriptionStatus;
  planId: number | null;
}

@Injectable()
export class AdminBillingService {
  private readonly logger = new Logger(AdminBillingService.name);

  constructor(
    @InjectRepository(SubscriptionPlan)
    private readonly planRepo: Repository<SubscriptionPlan>,
    @InjectRepository(Subscription)
    private readonly subscriptionRepo: Repository<Subscription>,
    private readonly dataSource: DataSource,
    private readonly subscriptionRenewalService: SubscriptionRenewalService,
    private readonly billingEventService: BillingEventService,
    private readonly billingReceiptService: BillingReceiptService,
    private readonly billingIssuerConfigService: BillingIssuerConfigService,
    private readonly pricingService: PricingService,
    @Optional() private readonly debtService?: BillingDebtService,
    @Optional() private readonly orchestration?: BillingAttemptOrchestrationService,
    @Optional() private readonly providerRuntime?: BillingProviderRuntimeService,
    @Optional() private readonly billingLifecycle?: BillingLifecycleService,
  ) {}

  async previewDebtSettlement(subscriptionId: number) {
    const subscription = await this.subscriptionRepo.findOneBy({ id: subscriptionId });
    if (!subscription) throw new NotFoundException(`מנוי ${subscriptionId} לא נמצא`);
    if (subscription.status !== SubscriptionStatus.PAST_DUE) {
      throw new ConflictException('גביית חוב ידנית מותרת רק למנוי בסטטוס PAST_DUE');
    }
    return this.debtService!.preview({
      actorFirebaseId: subscription.firebaseId,
      subjectFirebaseId: subscription.firebaseId,
    }, subscriptionId);
  }

  async settleDebtWithSavedCard(
    subscriptionId: number,
    adminFirebaseId: string,
    expectedIds: number[],
    expectedQuote: string,
  ) {
    const subscription = await this.subscriptionRepo.findOneBy({ id: subscriptionId });
    if (!subscription) throw new NotFoundException(`מנוי ${subscriptionId} לא נמצא`);
    if (subscription.status !== SubscriptionStatus.PAST_DUE) {
      throw new ConflictException('גביית חוב ידנית מותרת רק למנוי בסטטוס PAST_DUE');
    }
    const actor = {
      actorFirebaseId: subscription.firebaseId,
      subjectFirebaseId: subscription.firebaseId,
    };
    const opened = await this.orchestration!.createRecoveryCollection(
      actor,
      subscriptionId,
      expectedIds,
      expectedQuote,
      BillingChargeMode.TOKEN_TRANSACTION,
      adminFirebaseId,
    );
    const submission = await this.providerRuntime!.submitCharge({
      actor,
      attemptId: opened.attempt.id,
      expectedStateVersion: opened.attempt.stateVersion,
      leaseOwner: `admin-debt-${opened.attempt.id}`,
      subscriptionId,
    });
    if (submission.kind === 'NOT_CLAIMED') {
      return { status: 'PENDING', attemptId: opened.attempt.id };
    }
    if (submission.kind === 'LOCAL_FAILURE') {
      return {
        status: 'PAYMENT_METHOD_REQUIRED',
        attemptId: opened.attempt.id,
        reason: submission.reason,
      };
    }
    const outcome = submission.outcome;
    if (outcome.kind === 'DECLINED') {
      return {
        status: 'DECLINED', attemptId: opened.attempt.id,
        providerResponseCode: outcome.providerResponseCode ?? null,
        providerDescription: outcome.providerDescription ?? null,
      };
    }
    if (outcome.kind === 'UNKNOWN') {
      return { status: 'UNKNOWN', attemptId: opened.attempt.id };
    }
    const completion = await this.subscriptionRenewalService.completeCapturedAttempt(opened.attempt.id);
    return { status: completion === 'COMPLETED' || completion === 'ALREADY_COMPLETED'
      ? 'SETTLED' : 'CAPTURED_PENDING_COMPLETION', attemptId: opened.attempt.id, completion };
  }

  async createOneOffCharge(
    subscriptionId: number,
    adminFirebaseId: string,
    input: { requestId: string; amountAgorot: number; description: string; consentEvidence: string },
  ) {
    const existing = await this.dataSource.manager.findOne(BillingAttempt, {
      where: { requestId: input.requestId },
    });
    if (existing) return this.oneOffExistingResult(existing);

    const subscription = await this.subscriptionRepo.findOneBy({ id: subscriptionId });
    if (!subscription) throw new NotFoundException(`מנוי ${subscriptionId} לא נמצא`);
    if (subscription.billingAccessMode === BillingAccessMode.COMPLIMENTARY_FULL ||
      ![SubscriptionStatus.ACTIVE, SubscriptionStatus.PAST_DUE].includes(subscription.status) ||
      !subscription.planId) {
      throw new ConflictException('חיוב נוסף מותר רק למנוי משלם פעיל או בפיגור עם תוכנית');
    }
    const plan = await this.planRepo.findOneBy({ id: subscription.planId });
    if (!plan) throw new ConflictException('תוכנית המנוי אינה זמינה');

    const vatRate = VAT_RATES[new Date().getFullYear()] ?? 0.18;
    const amountBeforeVatAgorot = Math.round(input.amountAgorot / (1 + vatRate));
    const vatAmountAgorot = input.amountAgorot - amountBeforeVatAgorot;
    const today = new Date().toISOString().slice(0, 10);
    const tomorrowDate = new Date(`${today}T00:00:00.000Z`);
    tomorrowDate.setUTCDate(tomorrowDate.getUTCDate() + 1);
    const tomorrow = tomorrowDate.toISOString().slice(0, 10);
    const actor = { actorFirebaseId: subscription.firebaseId, subjectFirebaseId: subscription.firebaseId };
    const opened = await this.orchestration!.createOrGetAttempt({
      actor,
      subscriptionId,
      kind: BillingObligationKind.MANUAL_ONE_OFF,
      trigger: BillingAttemptTrigger.MANUAL_ONE_OFF,
      chargeMode: BillingChargeMode.TOKEN_TRANSACTION,
      planId: plan.id,
      periodStart: today,
      periodEnd: tomorrow,
      amountAgorot: input.amountAgorot,
      amountBeforeVatAgorot,
      vatAmountAgorot,
      currency: 'ILS',
      obligationKeyOverride: `subscription:${subscriptionId}:manual:${input.requestId}`,
      requestId: input.requestId,
      requestedByFirebaseId: adminFirebaseId,
      auditMetadata: {
        kind: 'MANUAL_ONE_OFF',
        requestId: input.requestId,
        actorFirebaseId: adminFirebaseId,
        description: input.description.trim(),
        consentEvidence: input.consentEvidence.trim(),
        amountIncludesVat: true,
        vatRate,
      },
    });
    if (!opened.created) return this.oneOffExistingResult(opened.attempt);
    const submission = await this.providerRuntime!.submitCharge({
      actor,
      attemptId: opened.attempt.id,
      expectedStateVersion: opened.attempt.stateVersion,
      leaseOwner: `admin-one-off-${opened.attempt.id}`,
      subscriptionId,
    });
    if (submission.kind === 'NOT_CLAIMED') return { status: 'PENDING', attemptId: opened.attempt.id };
    if (submission.kind === 'LOCAL_FAILURE') return {
      status: 'PAYMENT_METHOD_REQUIRED', attemptId: opened.attempt.id, reason: submission.reason,
    };
    if (submission.outcome.kind === 'DECLINED') return {
      status: 'DECLINED', attemptId: opened.attempt.id,
      providerResponseCode: submission.outcome.providerResponseCode ?? null,
      providerDescription: submission.outcome.providerDescription ?? null,
    };
    if (submission.outcome.kind === 'UNKNOWN') return { status: 'UNKNOWN', attemptId: opened.attempt.id };

    const issuer = await this.billingIssuerConfigService.getKeepintaxIssuer();
    const completion = await this.billingLifecycle!.resumeCapturedAttempt({
      actor,
      attemptId: opened.attempt.id,
      leaseOwner: `admin-one-off-complete-${opened.attempt.id}`,
      receipt: { createReceipt: (attempt, outcome) => this.billingReceiptService.ensureReceiptForCapturedAttempt({
        issuer,
        eventType: BillingEventType.PAYMENT_SUCCESS,
        attempt: attempt as BillingAttempt,
        firebaseId: subscription.firebaseId,
        subscriptionId,
        planName: input.description.trim(),
        periodStart: new Date(`${today}T00:00:00.000Z`),
        periodEnd: tomorrowDate,
        eventMetadata: { kind: 'MANUAL_ONE_OFF', requestId: input.requestId,
          actorFirebaseId: adminFirebaseId, description: input.description.trim() },
      }) },
    });
    return { status: ['COMPLETED', 'ALREADY_COMPLETED'].includes(completion.status)
      ? 'CHARGED' : 'CAPTURED_PENDING_COMPLETION', attemptId: opened.attempt.id,
      completion: completion.status };
  }

  private oneOffExistingResult(attempt: BillingAttempt) {
    const status = attempt.status === BillingAttemptStatus.COMPLETED ? 'CHARGED'
      : attempt.status === BillingAttemptStatus.DECLINED ? 'DECLINED'
      : [BillingAttemptStatus.UNKNOWN, BillingAttemptStatus.MANUAL_REVIEW].includes(attempt.status)
        ? 'UNKNOWN' : 'PENDING';
    return { status, attemptId: attempt.id, providerResponseCode: attempt.providerResponseCode,
      providerDescription: attempt.providerDescription };
  }

  private async audit(manager: EntityManager, actor: string, action: string, before: unknown, after: unknown, sub?: Subscription) {
    await manager.save(BillingEvent, manager.create(BillingEvent, {
      firebaseId: sub?.firebaseId ?? actor, subscriptionId: sub?.id ?? null,
      eventType: BillingEventType.PLAN_CHANGED,
      metadata: { policy: 'ADMIN_PRICING_V1', action, actorFirebaseId: actor, before, after },
    }));
  }

  private async assertPricingMutable(manager: EntityManager, sub: Subscription) {
    const pending = await manager.findOne(BillingAttempt, { where: { obligation: { subscriptionId: sub.id },
      status: In(UNRESOLVED_ATTEMPT_STATUSES) } });
    if (pending) throw new ConflictException('קיים תהליך חיוב שטרם הסתיים. יש להשלים אותו לפני שינוי תנאי המחיר.');
    const events = await manager.find(BillingEvent, { where: { subscriptionId: sub.id,
      eventType: BillingEventType.PLAN_CHANGE_REQUESTED }, order: { id: 'DESC' } });
    const enrollment = events.find(e => e.metadata?.policy === 'OPEN_BANKING_TRIAL_V1');
    if (['PREPARE', 'READY'].includes(enrollment?.metadata?.command)) {
      throw new ConflictException('יש לבטל את ההצטרפות העתידית לבנקאות פתוחה לפני שינוי תנאי המחיר.');
    }
  }

  private pricingSettings(sub: Subscription) {
    return { customPlanPrices: sub.customPlanPrices ?? [], pricePolicy: sub.pricePolicy ?? 'LIVE',
      frozenPlanId: sub.frozenPlanId ?? null, frozenMonthlyPriceAgorot: sub.frozenMonthlyPriceAgorot ?? null };
  }

  private async pricingContext(manager: EntityManager, sub: Subscription, loaded?: {
    plans: Map<number, SubscriptionPlan>; licensed: boolean; debts: BillingObligation[]; events: BillingEvent[];
  }) {
    const plan = loaded ? loaded.plans.get(sub.planId) ?? null
      : sub.planId ? await manager.findOne(SubscriptionPlan, { where: { id: sub.planId } }) : null;
    const licensed = loaded ? loaded.licensed
      : plan ? await manager.findOne(Business, { where: { firebaseId: sub.firebaseId, businessType: BusinessType.LICENSED } }) : null;
    const quote = (at: Date) => plan ? this.pricingService.resolveMonthlyPrice(plan, sub, licensed ? 'LICENSED' : 'EXEMPT', at) : null;
    let next: any = sub.nextBillingDate ? quote(new Date(sub.nextBillingDate)) : null;
    let scheduledPlanName: string | null = null;
    let scheduledPlanId: number | null = null;
    let scheduledPlanSlug: string | null = null;
    if (sub.nextBillingDate) {
      const debts = loaded?.debts ?? await manager.find(BillingObligation, { where: { subscriptionId: sub.id, status: 'OPEN' as any }, order: { periodStart: 'ASC' } });
      const debt = debts.find(d => d.kind === BillingObligationKind.RECURRING_PERIOD);
      if (debt) next = { source: 'DEBT', baseAmountAgorot: debt.amountBeforeVatAgorot,
        amountBeforeVatAgorot: debt.amountBeforeVatAgorot, amountIncludingVatAgorot: debt.amountAgorot,
        vatAmountAgorot: debt.vatAmountAgorot,
        vatRate: debt.amountBeforeVatAgorot ? Math.round(debt.vatAmountAgorot * 100 / debt.amountBeforeVatAgorot) : 0 };
      else if (sub.status === SubscriptionStatus.ACTIVE && sub.currentPeriodStart) {
        const command = loaded ? loaded.events.find(e => e.metadata?.policy === PLAN_CHANGE_POLICY &&
          ['SCHEDULE', 'CANCEL', 'APPLY'].includes(e.metadata?.command)) : await latestPlanChangeCommand(manager, sub.id);
        const snapshot = command?.metadata?.snapshot as PlanChangeSnapshot | undefined;
        if (!sub.canceledAt && command?.metadata?.command === 'SCHEDULE' && snapshot && matchesPlanChangeSource(sub, snapshot)) {
          const target = loaded ? loaded.plans.get(snapshot.targetPlanId)
            : await manager.findOne(SubscriptionPlan, { where: { id: snapshot.targetPlanId } });
          if (target) {
            const fixed = snapshot.adminChange?.fixedPrice;
            const frozen = loaded
              ? sub.pricePolicy === 'FROZEN' && sub.planId !== target.id
                ? { frozenPlanId: target.id, frozenMonthlyPriceAgorot: licensed && target.licensedDealerPriceMonthlyAgorot != null
                    ? target.licensedDealerPriceMonthlyAgorot : target.priceMonthlyAgorot } : {}
              : await frozenPricePlanPatch(manager, sub, target.id);
            const projected = { ...sub, ...frozen, planId: target.id,
              customPlanPrices: fixed ? [...(sub.customPlanPrices ?? []).filter(price => price.planId !== target.id), fixed] : sub.customPlanPrices };
            next = this.pricingService.resolveMonthlyPrice(target, projected, licensed ? 'LICENSED' : 'EXEMPT', sub.nextBillingDate);
            scheduledPlanName = target.name;
            scheduledPlanId = target.id;
            scheduledPlanSlug = target.slug;
          } else next = null;
        }
      } else if (!sub.currentPeriodStart) {
        const events = loaded?.events ?? await manager.find(BillingEvent, { where: { subscriptionId: sub.id, eventType: BillingEventType.PLAN_CHANGE_REQUESTED }, order: { id: 'DESC' } });
        const agreed = events.find(e => e.metadata?.policy === 'OPEN_BANKING_TRIAL_V1');
        if (['READY', 'ACTIVATE'].includes(agreed?.metadata?.command) && agreed?.metadata?.planId === sub.planId) {
          const data = agreed!.metadata!;
          next = { source: 'AGREED', baseAmountAgorot: data.amountBeforeVatAgorot,
            amountBeforeVatAgorot: data.amountBeforeVatAgorot, amountIncludingVatAgorot: data.amountAgorot,
            vatAmountAgorot: data.vatAmountAgorot,
            vatRate: data.amountBeforeVatAgorot ? Math.round(data.vatAmountAgorot * 100 / data.amountBeforeVatAgorot) : 0 };
        }
      }
    }
    const events = loaded?.events ?? (sub.nextBillingDate ? await prorationEvents(manager, sub.id) : []);
    let nextBillingBreakdown: DeferredProrationQuote | undefined;
    if (next?.source === 'DEBT') {
      const debt = (loaded?.debts ?? await manager.find(BillingObligation, { where: { subscriptionId: sub.id, status: BillingObligationStatus.OPEN }, order: { periodStart: 'ASC' } }))
        .find(d => d.kind === BillingObligationKind.RECURRING_PERIOD);
      nextBillingBreakdown = events.find(e => e.metadata?.policy === DEFERRED_PRORATION_POLICY &&
        e.metadata.command === 'ALLOCATE' && e.billingObligationId === debt?.id)?.metadata?.quote;
    } else if (next && sub.status === SubscriptionStatus.ACTIVE && !sub.canceledAt) {
      nextBillingBreakdown = deferredProrationQuote(events, {
        amountBeforeVatAgorot: next.amountBeforeVatAgorot, vatAmountAgorot: next.vatAmountAgorot,
        amountIncludingVatAgorot: next.amountIncludingVatAgorot, vatRate: next.vatRate,
      });
      if (nextBillingBreakdown) next = { ...next, ...nextBillingBreakdown.total };
    }
    return { subscriptionId: sub.id, planId: sub.planId, ...this.pricingSettings(sub), nextBillingBreakdown,
      current: quote(new Date()), next, nextBillingDate: sub.nextBillingDate,
      scheduledPlanName, scheduledPlanId, scheduledPlanSlug,
      scheduledPlanEffectiveAt: scheduledPlanId == null ? null : sub.nextBillingDate };
  }

  async getSubscriptionPricing(id: number) {
    const sub = await this.subscriptionRepo.findOneBy({ id });
    if (!sub) throw new NotFoundException('המנוי לא נמצא');
    return this.pricingContext(this.dataSource.manager, sub);
  }

  async updateSubscriptionCatalog(id: number, dto: UpdateSubscriptionCatalogDto, actor: string) {
    return this.dataSource.transaction(async manager => {
      const sub = await manager.findOne(Subscription, { where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!sub) throw new NotFoundException('Subscription not found');
      const planChange = dto.planId != null && dto.planId !== sub.planId;
      const termsChange = planChange || dto.fixedPrice != null;
      if (!termsChange && sub.billingCatalog === dto.catalog) return { effectiveAt: null };
      if (!termsChange && sub.billingAccessMode !== BillingAccessMode.COMPLIMENTARY_FULL && sub.planId) {
        const currentPlan = await manager.findOne(SubscriptionPlan, { where: { id: sub.planId } });
        if (!currentPlan || !isPlanInCatalog(dto.catalog, currentPlan)) {
          throw new BadRequestException('יש לבחור תוכנית מתוך הקטלוג החדש לפני שמירת השיוך');
        }
      }
      await this.assertPricingMutable(manager, sub);
      const previous = await latestPlanChangeCommand(manager, id);
      if (previous?.metadata?.command === 'SCHEDULE' && (!termsChange || !previous.metadata.snapshot?.adminChange)) {
        throw new ConflictException('Resolve the existing scheduled subscription change first');
      }
      const patch: Partial<Subscription> = { billingCatalog: dto.catalog };
      let effectiveAt: string | null = null;
      if (termsChange) {
        if (sub.billingAccessMode === BillingAccessMode.COMPLIMENTARY_FULL ||
          ![SubscriptionStatus.ACTIVE, SubscriptionStatus.TRIAL, SubscriptionStatus.TRIAL_EXPIRED].includes(sub.status)) {
          throw new ConflictException('Subscription status does not allow a plan or price change');
        }
        const planId = dto.planId ?? sub.planId;
        const target = planId ? await manager.findOne(SubscriptionPlan, {
          where: { id: planId, isActive: true }, lock: { mode: 'pessimistic_read' },
        }) : null;
        if (!target || !isPlanInCatalog(dto.catalog, target) || target.currency !== 'ILS') {
          throw new BadRequestException('Select an active ILS plan from the new subscription catalog');
        }
        const fixedPrice = dto.fixedPrice ? { planId: target.id, ...dto.fixedPrice, startDate: null, endDate: null } : undefined;
        const customPlanPrices = fixedPrice
          ? [...(sub.customPlanPrices ?? []).filter(price => price.planId !== target.id), fixedPrice]
          : sub.customPlanPrices;
        if ((customPlanPrices?.length ?? 0) > 100) throw new BadRequestException('Too many personal prices');

        if (sub.status === SubscriptionStatus.ACTIVE) {
          const next = sub.nextBillingDate;
          if (!sub.planId || !sub.currentPeriodStart || !sub.currentPeriodEnd || !next ||
            next <= new Date() || next.getTime() !== sub.currentPeriodEnd.getTime() ||
            sub.canceledAt || sub.endedAt || sub.renewalAttempts > 0 ||
            await manager.findOne(BillingObligation, { where: { subscriptionId: id, status: BillingObligationStatus.OPEN } })) {
            throw new ConflictException('Resolve the existing billing state before changing the current plan');
          }
          const licensed = await manager.findOne(Business, { where: { firebaseId: sub.firebaseId, businessType: BusinessType.LICENSED } });
          const projected = { ...sub, ...await frozenPricePlanPatch(manager, sub, target.id), planId: target.id, customPlanPrices };
          const now = new Date();
          const price = this.pricingService.resolveMonthlyPrice(target, projected, licensed ? 'LICENSED' : 'EXEMPT', now);
          const source = await manager.findOne(SubscriptionPlan, { where: { id: sub.planId }, withDeleted: true });
          const change = prorationChange({ sourcePlanId: sub.planId, sourcePlanName: source?.name ?? 'תוכנית קודמת',
            targetPlanId: target.id, targetPlanName: target.name,
            periodStart: sub.currentPeriodStart.toISOString(), periodEnd: sub.currentPeriodEnd.toISOString(),
            changedAt: now.toISOString(), sourceMonthlyNetAgorot: await paidMonthlyNet(manager, sub),
            targetMonthlyNetAgorot: price.amountBeforeVatAgorot });
          await manager.save(BillingEvent, manager.create(BillingEvent, {
            firebaseId: sub.firebaseId, subscriptionId: id, eventType: BillingEventType.PLAN_CHANGE_REQUESTED,
            metadata: { policy: DEFERRED_PRORATION_POLICY, command: 'CHANGE', actorFirebaseId: actor, change },
          }));
          if (previous?.metadata?.command === 'SCHEDULE') {
            await manager.save(BillingEvent, manager.create(BillingEvent, {
              firebaseId: sub.firebaseId, subscriptionId: id, eventType: BillingEventType.PLAN_CHANGE_REQUESTED,
              metadata: { policy: PLAN_CHANGE_POLICY, command: 'CANCEL', scheduleEventId: previous.id, actorFirebaseId: actor },
            }));
          }
          Object.assign(patch, { planId: target.id, ...await frozenPricePlanPatch(manager, sub, target.id) });
          if (fixedPrice) patch.customPlanPrices = customPlanPrices;
          effectiveAt = now.toISOString();
        } else {
          Object.assign(patch, { planId: target.id, ...await frozenPricePlanPatch(manager, sub, target.id) });
          if (fixedPrice) patch.customPlanPrices = customPlanPrices;
        }
      }
      await manager.update(Subscription, id, patch);
      await this.audit(manager, actor, 'UPDATE_SUBSCRIPTION_CATALOG',
        { catalog: sub.billingCatalog, planId: sub.planId },
        { ...patch, requestedPlanId: dto.planId, fixedPrice: dto.fixedPrice, effectiveAt }, sub);
      return { effectiveAt };
    });
  }

  /** Called under the subscription lock. Personal prices change current paid service
   * terms just like the explicit fixed-price field on an administrator plan change. */
  private async recordCurrentPriceAdjustment(manager: EntityManager, sub: Subscription,
    patch: Partial<Subscription>, actor: string, now = new Date()): Promise<void> {
    if (sub.status !== SubscriptionStatus.ACTIVE || sub.billingAccessMode === BillingAccessMode.COMPLIMENTARY_FULL ||
      !sub.planId || !sub.currentPeriodStart || !sub.currentPeriodEnd || sub.currentPeriodEnd <= now) return;
    const plan = await manager.findOne(SubscriptionPlan, { where: { id: sub.planId }, lock: { mode: 'pessimistic_read' } });
    if (!plan) throw new NotFoundException('התוכנית לא נמצאה');
    const licensed = await manager.findOne(Business, { where: { firebaseId: sub.firebaseId, businessType: BusinessType.LICENSED } });
    const businessType = licensed ? 'LICENSED' : 'EXEMPT';
    const before = this.pricingService.resolveMonthlyPrice(plan, sub, businessType, now);
    const after = this.pricingService.resolveMonthlyPrice(plan, { ...sub, ...patch }, businessType, now);
    // Other-plan / future-dated edits must not reprice today's catalog service.
    // Re-saving an active personal price can also reconcile a previously saved
    // override whose application to the paid period was missed by older code.
    if (before.amountBeforeVatAgorot === after.amountBeforeVatAgorot && after.source !== 'CUSTOM') return;
    const sourceNet = await paidMonthlyNet(manager, sub);
    if (sourceNet === after.amountBeforeVatAgorot) return;
    if (plan.currency !== 'ILS' || !sub.nextBillingDate || sub.nextBillingDate <= now ||
      sub.nextBillingDate.getTime() !== sub.currentPeriodEnd.getTime() || sub.canceledAt || sub.endedAt || sub.renewalAttempts > 0 ||
      await manager.findOne(BillingObligation, { where: { subscriptionId: sub.id, status: BillingObligationStatus.OPEN } })) {
      throw new ConflictException('יש להסדיר את מצב החיוב לפני שינוי המחיר לתקופה הנוכחית');
    }
    const change = prorationChange({ sourcePlanId: sub.planId, sourcePlanName: plan.name,
      targetPlanId: sub.planId, targetPlanName: plan.name,
      periodStart: sub.currentPeriodStart.toISOString(), periodEnd: sub.currentPeriodEnd.toISOString(),
      changedAt: now.toISOString(), sourceMonthlyNetAgorot: sourceNet,
      targetMonthlyNetAgorot: after.amountBeforeVatAgorot });
    await manager.save(BillingEvent, manager.create(BillingEvent, {
      firebaseId: sub.firebaseId, subscriptionId: sub.id, eventType: BillingEventType.PLAN_CHANGE_REQUESTED,
      metadata: { policy: DEFERRED_PRORATION_POLICY, command: 'CHANGE', reason: 'PERSONAL_PRICE_UPDATE', actorFirebaseId: actor, change },
    }));
  }

  async updateSubscriptionPricing(id: number, dto: UpdateSubscriptionPricingDto, actor: string) {
    return this.dataSource.transaction(async manager => {
      const sub = await manager.findOne(Subscription, { where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!sub) throw new NotFoundException('המנוי לא נמצא');
      await this.assertPricingMutable(manager, sub);
      const validDate = (value: string | null | undefined) => !value || (/^\d{4}-\d{2}-\d{2}$/.test(value) &&
        Number.isFinite(new Date(value).getTime()) && new Date(value).toISOString().slice(0, 10) === value);
      if (!['LIVE', 'FROZEN'].includes(dto.pricePolicy) || !Array.isArray(dto.customPlanPrices) ||
        dto.customPlanPrices.length > 100 || new Set(dto.customPlanPrices.map(p => p?.planId)).size !== dto.customPlanPrices.length) {
        throw new BadRequestException('יש להגדיר מחיר אחד לכל תוכנית ומדיניות מחיר תקינה');
      }
      const planPrices = dto.customPlanPrices;
      for (const price of planPrices) {
        if (!price || !Number.isSafeInteger(price.planId) || price.planId < 1 ||
          !Number.isSafeInteger(price.amountAgorot) || price.amountAgorot < 0 || price.amountAgorot > 100000000 ||
          !['INCLUSIVE', 'EXCLUSIVE'].includes(price.vatBasis) ||
          !validDate(price.startDate) || !validDate(price.endDate) ||
          (price.startDate && price.endDate && price.startDate > price.endDate)) {
          throw new BadRequestException('מחיר התוכנית או טווח התאריכים אינו תקין');
        }
        if (!await manager.findOne(SubscriptionPlan, { where: { id: price.planId }, lock: { mode: 'pessimistic_read' } })) {
          throw new BadRequestException('התוכנית למחיר האישי לא נמצאה');
        }
      }
      const before = this.pricingSettings(sub);
      let frozen = { frozenPlanId: null as number | null, frozenMonthlyPriceAgorot: null as number | null };
      if (dto.pricePolicy === 'FROZEN') {
        if (!sub.planId) throw new BadRequestException('יש לבחור תוכנית לפני שמירת המחיר');
        if (sub.pricePolicy === 'FROZEN' && sub.frozenPlanId === sub.planId && sub.frozenMonthlyPriceAgorot != null) {
          frozen = { frozenPlanId: sub.frozenPlanId, frozenMonthlyPriceAgorot: sub.frozenMonthlyPriceAgorot };
        } else {
          const plan = await manager.findOne(SubscriptionPlan, { where: { id: sub.planId }, lock: { mode: 'pessimistic_read' } });
          if (!plan) throw new NotFoundException('התוכנית לא נמצאה');
          const licensed = await manager.findOne(Business, { where: { firebaseId: sub.firebaseId, businessType: BusinessType.LICENSED } });
          frozen = { frozenPlanId: plan.id, frozenMonthlyPriceAgorot: this.pricingService.resolveEffectivePlanPrice(plan, licensed ? 'LICENSED' : 'EXEMPT') };
        }
      }
      const patch = { customPlanPrices: planPrices.map(p => ({ planId: p.planId, amountAgorot: p.amountAgorot,
        vatBasis: p.vatBasis, startDate: p.startDate ?? null, endDate: p.endDate ?? null })), pricePolicy: dto.pricePolicy, ...frozen };
      await this.recordCurrentPriceAdjustment(manager, sub, patch, actor);
      await manager.update(Subscription, id, patch);
      Object.assign(sub, patch);
      await this.audit(manager, actor, 'UPDATE_SUBSCRIPTION_PRICING', before, this.pricingSettings(sub), sub);
      return this.pricingContext(manager, sub);
    });
  }

  async planImpact(id: number) {
    const plan = await this.planRepo.findOneBy({ id });
    if (!plan) throw new NotFoundException('התוכנית לא נמצאה');
    const subscriptions = await this.subscriptionRepo.find({ where: { planId: id } });
    const today = jerusalemDate(new Date());
    const custom = (s: Subscription) => s.customPlanPrices?.some(p => p.planId === id &&
      (!p.startDate || today >= p.startDate) && (!p.endDate || today <= p.endDate)) ?? false;
    return { totalSubscribers: subscriptions.length, customPrice: subscriptions.filter(custom).length,
      frozenPrice: subscriptions.filter(s => !custom(s) && s.pricePolicy === 'FROZEN' && s.frozenPlanId === id).length,
      followsPlan: subscriptions.filter(s => !custom(s) && !(s.pricePolicy === 'FROZEN' && s.frozenPlanId === id)).length };
  }

  async deletePlan(id: number, actor: string) {
    return this.dataSource.transaction(async manager => {
      const plan = await manager.findOne(SubscriptionPlan, { where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!plan) throw new NotFoundException('התוכנית לא נמצאה');
      if (await manager.count(Subscription, { where: { planId: id } }) ||
        await manager.count(BillingObligation, { where: { planId: id, status: 'OPEN' as any } }) ||
        await manager.count(BillingAttempt, { where: { planId: id, status: In(UNRESOLVED_ATTEMPT_STATUSES) } })) {
        throw new ConflictException('לא ניתן למחוק תוכנית עם מנויים או חיובים פתוחים. אפשר להפסיק הצטרפות אליה.');
      }
      if (await manager.count(Subscription, { where: { customPlanPrices: Raw(alias =>
        `JSON_CONTAINS(${alias}, :personalPricePlan)`, { personalPricePlan: JSON.stringify({ planId: id }) }) } })) {
        throw new ConflictException('לא ניתן למחוק תוכנית שיש עבורה מחירים אישיים. יש להסיר אותם תחילה או להפסיק הצטרפות לתוכנית.');
      }
      const events = await manager.find(BillingEvent, { where: { eventType: BillingEventType.PLAN_CHANGE_REQUESTED }, order: { id: 'DESC' } });
      const seen = new Set<string>();
      for (const event of events) {
        const policy = event.metadata?.policy;
        if (!['PRORATED_V1', 'OPEN_BANKING_TRIAL_V1'].includes(policy)) continue;
        const key = `${event.subscriptionId}:${policy}`;
        if (seen.has(key)) continue;
        if (policy === 'PRORATED_V1' && !['SCHEDULE', 'CANCEL', 'APPLY'].includes(event.metadata?.command)) continue;
        seen.add(key);
        if (['SCHEDULE', 'PREPARE', 'READY'].includes(event.metadata?.command) &&
          (event.metadata?.snapshot?.targetPlanId === id || event.metadata?.planId === id)) {
          throw new ConflictException('קיימת הצטרפות או החלפת תוכנית עתידית שתלויה בתוכנית זו');
        }
      }
      await manager.softDelete(SubscriptionPlan, id);
      await this.audit(manager, actor, 'DELETE_PLAN', plan, null);
      return { deleted: true };
    });
  }

  // ─── Plans ──────────────────────────────────────────────────────────────────

  /** Returns all plans regardless of isActive/isPublic, ordered by displayOrder. */
  findAllPlans(): Promise<SubscriptionPlan[]> {
    return this.planRepo.find({ order: { displayOrder: 'ASC', id: 'ASC' } });
  }

  async createPlan(dto: CreatePlanDto, actor = 'system'): Promise<SubscriptionPlan> {
    if (dto.currency && dto.currency !== 'ILS') throw new BadRequestException('מטבע החיוב הנתמך הוא ILS');
    const plan = this.planRepo.create({
      ...dto,
      currency: dto.currency ?? 'ILS',
      trialDays: dto.trialDays ?? 14,
      isActive: dto.isActive ?? true,
      isPublic: dto.isPublic ?? true,
      displayOrder: dto.displayOrder ?? 0,
    });
    return this.dataSource.transaction(async manager => {
      if (plan.currency !== 'ILS') throw new BadRequestException('מטבע החיוב הנתמך הוא ILS');
      if (plan.recommended) await manager.update(SubscriptionPlan, { recommended: true }, { recommended: false });
      const saved = await manager.save(SubscriptionPlan, plan);
      await this.audit(manager, actor, 'CREATE_PLAN', null, saved);
      return saved;
    });
  }

  async updatePlan(id: number, dto: UpdatePlanDto, actor = 'system'): Promise<SubscriptionPlan> {
    return this.dataSource.transaction(async manager => {
      const plan = await manager.findOne(SubscriptionPlan, { where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!plan) throw new NotFoundException(`תוכנית ${id} לא נמצאה`);
      const before = { ...plan };
      if (dto.currency && dto.currency !== plan.currency && await manager.count(Subscription, { where: { planId: id } })) {
        throw new ConflictException('לא ניתן לשנות מטבע של תוכנית עם מנויים');
      }
      Object.assign(plan, dto);
      if (plan.currency !== 'ILS') throw new BadRequestException('מטבע החיוב הנתמך הוא ILS');
      if (plan.recommended) await manager.update(SubscriptionPlan, { recommended: true }, { recommended: false });
      const saved = await manager.save(SubscriptionPlan, plan);
      await this.audit(manager, actor, 'UPDATE_PLAN', before, saved);
      return saved;
    });
  }

  /** Deactivates the plan by setting isActive=false. Record is kept intact. */
  async deactivatePlan(id: number, actor = 'system'): Promise<SubscriptionPlan> {
    return this.updatePlan(id, { isActive: false }, actor);
  }

  /** Re-activates a previously deactivated plan. */
  async activatePlan(id: number, actor = 'system'): Promise<SubscriptionPlan> {
    return this.updatePlan(id, { isActive: true }, actor);
  }

  // ─── Subscriptions ───────────────────────────────────────────────────────────

  async findAllSubscriptions(includeDemo = false): Promise<AdminSubscriptionResponse[]> {
    // Q1: subscriptions + plan + payment method
    const raw: any[] = await this.dataSource
      .createQueryBuilder()
      .select('s.id',                    'subscriptionId')
      .addSelect('s.firebaseId',          'firebaseId')
      .addSelect('s.planId',              'planId')
      .addSelect('s.status',              'status')
      .addSelect('s.billingAccessMode',   'billingAccessMode')
      .addSelect('s.billingCatalog',      'billingCatalog')
      .addSelect('s.trialEnd',            'trialEnd')
      .addSelect('s.currentPeriodStart',  'currentPeriodStart')
      .addSelect('s.currentPeriodEnd',    'currentPeriodEnd')
      .addSelect('s.nextBillingDate',     'nextBillingDate')
      .addSelect('s.gracePeriodEndsAt',   'gracePeriodEndsAt')
      .addSelect('s.canceledAt',          'canceledAt')
      .addSelect('s.endedAt',             'endedAt')
      .addSelect('s.createdAt',           'createdAt')
      .addSelect('s.pricePolicy', 'pricePolicy')
      .addSelect('s.frozenPlanId', 'frozenPlanId')
      .addSelect('s.frozenMonthlyPriceAgorot', 'frozenMonthlyPriceAgorot')
      .addSelect('s.customPlanPrices', 'customPlanPrices')
      .addSelect('p.licensedDealerPriceMonthlyAgorot', 'licensedDealerPriceMonthlyAgorot')
      .addSelect('s.discountPercent',     'discountPercent')
      .addSelect('s.discountAmountAgorot', 'discountAmountAgorot')
      .addSelect('s.discountStartDate',   'discountStartDate')
      .addSelect('s.discountEndDate',     'discountEndDate')
      .addSelect('p.name',                'planName')
      .addSelect('p.slug',                'planSlug')
      .addSelect('p.isPublic',            'planIsPublic')
      .addSelect('p.priceMonthlyAgorot',  'planPriceAgorot')
      .addSelect('pm.last4',              'cardLast4')
      .addSelect('pm.cardBrand',          'cardBrand')
      .addSelect('pm.cardExpiryMonth',    'cardExpiryMonth')
      .addSelect('pm.cardExpiryYear',     'cardExpiryYear')
      .from(Subscription, 's')
      .leftJoin(SubscriptionPlan, 'p', 'p.id = s.planId')
      .leftJoin(PaymentMethod, 'pm', 'pm.id = s.paymentMethodId')
      .orderBy('s.createdAt', 'DESC')
      .getRawMany();

    if (raw.length === 0) return [];

    const firebaseIds = [...new Set(raw.map(r => r.firebaseId as string))].filter(Boolean);

    // Q2: users keyed by firebaseId
    const userMap = new Map<string, {
      userId: number;
      fName: string;
      lName: string;
      email: string;
      hasOpenBanking: boolean;
      lastLoginAt: Date | null;
    }>();
    if (firebaseIds.length > 0) {
      const users: any[] = await this.dataSource
        .createQueryBuilder()
        .select('u.index',      'userId')
        .addSelect('u.firebaseId', 'firebaseId')
        .addSelect('u.fName',   'fName')
        .addSelect('u.lName',   'lName')
        .addSelect('u.email',   'email')
        .addSelect('u.hasOpenBanking', 'hasOpenBanking')
        .addSelect('u.lastLoginAt', 'lastLoginAt')
        .from(User, 'u')
        .where('u.firebaseId IN (:...ids)', { ids: firebaseIds })
        .getRawMany();
      for (const u of users) userMap.set(u.firebaseId, u);
    }

    // Q3: businesses keyed by firebaseId (latest per user)
    const licensedOwners = new Set<string>();
    const businessMap = new Map<string, { id: number; businessName: string | null }>();
    if (firebaseIds.length > 0) {
      const businesses: any[] = await this.dataSource
        .createQueryBuilder()
        .select('b.id',            'id')
        .addSelect('b.firebaseId', 'firebaseId')
        .addSelect('b.businessName', 'businessName')
        .addSelect('b.businessType', 'businessType')
        .from(Business, 'b')
        .where('b.firebaseId IN (:...ids)', { ids: firebaseIds })
        .orderBy('b.id', 'ASC')
        .getRawMany();
      for (const b of businesses) {
        businessMap.set(b.firebaseId, { id: Number(b.id), businessName: b.businessName });
        if (b.businessType === BusinessType.LICENSED) licensedOwners.add(b.firebaseId);
      }
    }

    // Q4: one grouped query for every subscription's unresolved-attempt indicator
    const indicatorMap = await this.loadUnresolvedAttemptIndicators();

    // Demo profiles are hidden by default. Admins may explicitly reveal them;
    // only the dedicated billing-QA profile may expose manual charge actions.
    // Orphaned subscription history has no account to administer and therefore
    // stays out of this user-facing table in both modes.
    const visibleSubscriptions = raw.filter(r => {
      const user = userMap.get(r.firebaseId);
      return !!user && (includeDemo || !isDemoEmail(user.email));
    });

    if (!visibleSubscriptions.length) return [];
    const ids = visibleSubscriptions.map(r => Number(r.subscriptionId));
    // Use the saved success amounts; historical VAT must never be recalculated.
    const payments = await this.dataSource.createQueryBuilder()
      .select('e.subscriptionId', 'subscriptionId')
      .addSelect('COALESCE(a.capturedAt, e.createdAt)', 'paidAt')
      .addSelect('e.amountBeforeVatAgorot', 'net')
      .addSelect('e.amountAgorot', 'gross')
      .from(BillingEvent, 'e')
      .leftJoin(BillingAttempt, 'a', 'a.id = e.billingAttemptId')
      .where(`e.subscription_id IN (:...ids) AND e.id = (
        SELECT MAX(previous.id) FROM billing_event previous
        WHERE previous.subscription_id = e.subscription_id
          AND previous.event_type IN (:...successTypes))`, {
        ids, successTypes: [BillingEventType.PAYMENT_SUCCESS, BillingEventType.RENEWAL_SUCCESS],
      }).getRawMany();
    const paymentMap = new Map(payments.map(p => [Number(p.subscriptionId), p]));
    const nextIds = visibleSubscriptions.filter(r => r.nextBillingDate && !r.canceledAt && !r.endedAt &&
      r.status !== SubscriptionStatus.CANCELED && r.billingAccessMode !== BillingAccessMode.COMPLIMENTARY_FULL)
      .map(r => Number(r.subscriptionId));
    // Batch the pricing context, including pending administrator changes. No per-row queries.
    const [events, debts] = nextIds.length ? await Promise.all([
      this.dataSource.manager.find(BillingEvent, { where: {
        subscriptionId: In(nextIds), eventType: BillingEventType.PLAN_CHANGE_REQUESTED,
      }, order: { id: 'DESC' } }),
      this.dataSource.manager.find(BillingObligation, { where: {
        subscriptionId: In(nextIds), status: BillingObligationStatus.OPEN,
      }, order: { periodStart: 'ASC' } }),
    ]) : [[], []];
    const planIds = [...new Set([
      ...visibleSubscriptions.filter(r => nextIds.includes(Number(r.subscriptionId))).map(r => Number(r.planId)),
      ...events.map(e => Number(e.metadata?.snapshot?.targetPlanId)),
    ].filter(id => Number.isSafeInteger(id) && id > 0))];
    const plans = planIds.length ? await this.dataSource.manager.find(SubscriptionPlan, { where: { id: In(planIds) } }) : [];
    const planMap = new Map(plans.map(p => [p.id, p]));

    return Promise.all(visibleSubscriptions.map(async (r): Promise<AdminSubscriptionResponse> => {
      const user = userMap.get(r.firebaseId);
      const biz  = businessMap.get(r.firebaseId);
      const sid  = Number(r.subscriptionId);
      const demo = isDemoEmail(user?.email);
      const planPriceAgorot = r.planPriceAgorot != null ? Number(r.planPriceAgorot) : null;

      const priceSub = { ...r, customPlanPrices: typeof r.customPlanPrices === 'string' ? JSON.parse(r.customPlanPrices) : r.customPlanPrices, planId: r.planId == null ? null : Number(r.planId),
        frozenPlanId: r.frozenPlanId == null ? null : Number(r.frozenPlanId),
        frozenMonthlyPriceAgorot: r.frozenMonthlyPriceAgorot == null ? null : Number(r.frozenMonthlyPriceAgorot),
        discountPercent: r.discountPercent == null ? null : Number(r.discountPercent),
        discountAmountAgorot: r.discountAmountAgorot == null ? null : Number(r.discountAmountAgorot) };
      const pricePlan = { id: priceSub.planId, priceMonthlyAgorot: planPriceAgorot,
        licensedDealerPriceMonthlyAgorot: r.licensedDealerPriceMonthlyAgorot == null ? null : Number(r.licensedDealerPriceMonthlyAgorot) } as SubscriptionPlan;
      const currentPrice = planPriceAgorot == null ? null : this.pricingService.resolveMonthlyPrice(pricePlan, priceSub, licensedOwners.has(r.firebaseId) ? 'LICENSED' : 'EXEMPT');
      const nextContext = nextIds.includes(sid) ? await this.pricingContext(this.dataSource.manager, {
        ...priceSub, id: sid,
        currentPeriodStart: r.currentPeriodStart ? new Date(r.currentPeriodStart) : null,
        currentPeriodEnd: r.currentPeriodEnd ? new Date(r.currentPeriodEnd) : null,
        nextBillingDate: new Date(r.nextBillingDate),
      } as Subscription, {
        plans: planMap, licensed: licensedOwners.has(r.firebaseId),
        debts: debts.filter(d => d.subscriptionId === sid), events: events.filter(e => e.subscriptionId === sid),
      }) : null;
      const payment = paymentMap.get(sid);

      return {
        subscriptionId:     sid,
        firebaseId:         r.firebaseId,
        status:             r.status,
        billingAccessMode:  r.billingAccessMode,
        billingCatalog:     r.billingCatalog,
        planMatchesCatalog: r.planId == null || isPlanInCatalog(r.billingCatalog, {
          isPublic: Number(r.planIsPublic) === 1, slug: r.planSlug ?? '',
        }),
        scheduledPlanId: nextContext?.scheduledPlanId ?? null,
        scheduledPlanName: nextContext?.scheduledPlanName ?? null,
        scheduledPlanSlug: nextContext?.scheduledPlanSlug ?? null,
        scheduledPlanEffectiveAt: nextContext?.scheduledPlanEffectiveAt ?? null,
        userId:             user ? Number(user.userId) : null,
        userName:           user ? `${user.fName ?? ''} ${user.lName ?? ''}`.trim() || null : null,
        userEmail:          user?.email ?? null,
        isDemo:             demo,
        manualBillingActionsAllowed: !demo ||
          user?.email?.toLowerCase() === BILLING_QA_PROFILE.email.toLowerCase(),
        hasOpenBanking:     Number(user?.hasOpenBanking ?? 0) === 1,
        lastLoginAt:        user?.lastLoginAt ?? null,
        businessId:         biz ? Number(biz.id) : null,
        businessName:       biz?.businessName ?? null,
        planId:             r.planId != null ? Number(r.planId) : null,
        planName:           r.planName ?? null,
        planSlug:           r.planSlug ?? null,
        planPriceAgorot,
        pricePolicy: r.pricePolicy ?? 'LIVE', frozenMonthlyPriceAgorot: priceSub.frozenMonthlyPriceAgorot,
        priceSource: currentPrice?.source ?? 'PLAN',
        effectiveMonthlyPriceBeforeVatAgorot: currentPrice?.amountBeforeVatAgorot ?? null,
        nextBillingBreakdown: nextContext?.nextBillingBreakdown,
        nextBillingAmountAgorot: nextContext?.next?.amountBeforeVatAgorot ?? null,
        nextBillingAmountIncludingVatAgorot: nextContext?.next?.amountIncludingVatAgorot ?? null,
        lastBillingDate: payment?.paidAt ?? null,
        lastBillingAmountAgorot: payment?.net == null ? null : Number(payment.net),
        lastBillingAmountIncludingVatAgorot: payment?.gross == null ? null : Number(payment.gross),
        trialEnd:           r.trialEnd ?? null,
        currentPeriodStart: r.currentPeriodStart ?? null,
        currentPeriodEnd:   r.currentPeriodEnd ?? null,
        nextBillingDate:    r.nextBillingDate ?? null,
        gracePeriodEndsAt:  r.gracePeriodEndsAt ?? null,
        canceledAt:         r.canceledAt ?? null,
        endedAt:            r.endedAt ?? null,
        createdAt:          r.createdAt,
        cardTokenExists:    r.cardLast4 != null,
        cardLast4:          r.cardLast4 ?? null,
        cardBrand:          r.cardBrand ?? null,
        cardExpiryMonth:    r.cardExpiryMonth != null ? Number(r.cardExpiryMonth) : null,
        cardExpiryYear:     r.cardExpiryYear != null ? Number(r.cardExpiryYear) : null,
        discountPercent:      r.discountPercent != null ? Number(r.discountPercent) : null,
        discountAmountAgorot: r.discountAmountAgorot != null ? Number(r.discountAmountAgorot) : null,
        discountStartDate:    r.discountStartDate ?? null,
        discountEndDate:      r.discountEndDate ?? null,
        unresolvedBillingAttemptCount: indicatorMap.get(sid)?.count ?? 0,
        mostSevereUnresolvedAttemptStatus: indicatorMap.get(sid)?.mostSevere ?? null,
      };
    }));
  }

  /**
   * Compact, read-only table indicator: unresolved (UNKNOWN / MANUAL_REVIEW)
   * attempt count per subscription in a single grouped query, so the list never
   * costs one query per row. It is an advisory badge, so a failure here (for
   * example billing tables not yet migrated) must not take down the whole admin
   * list; it is logged and the badge is simply omitted.
   */
  private async loadUnresolvedAttemptIndicators(): Promise<
    Map<number, { count: number; mostSevere: AdminUnresolvedAttemptStatus }>
  > {
    const indicators = new Map<number, { count: number; mostSevere: AdminUnresolvedAttemptStatus }>();
    try {
      const rows: any[] = await this.dataSource
        .createQueryBuilder()
        .select('o.subscriptionId', 'subscriptionId')
        .addSelect('COUNT(a.id)', 'unresolvedCount')
        .addSelect('SUM(CASE WHEN a.status = :manualReview THEN 1 ELSE 0 END)', 'manualReviewCount')
        .addSelect("MAX(FIELD(a.status, 'AWAITING_CUSTOMER', 'CREATED', 'PROCESSING', 'CAPTURED', 'UNKNOWN', 'MANUAL_REVIEW'))", 'statusRank')
        .from(BillingAttempt, 'a')
        .innerJoin(BillingObligation, 'o', 'o.id = a.obligationId')
        .where("a.operation = 'CHARGE' AND a.status IN (:...unresolved)", { unresolved: UNRESOLVED_ATTEMPT_STATUSES })
        .setParameter('manualReview', BillingAttemptStatus.MANUAL_REVIEW)
        .groupBy('o.subscriptionId')
        .getRawMany();
      for (const row of rows) {
        indicators.set(Number(row.subscriptionId), {
          count: Number(row.unresolvedCount),
          mostSevere:
            Number(row.manualReviewCount) > 0
              ? BillingAttemptStatus.MANUAL_REVIEW
              : ([BillingAttemptStatus.AWAITING_CUSTOMER, BillingAttemptStatus.CREATED,
                  BillingAttemptStatus.PROCESSING, BillingAttemptStatus.CAPTURED, BillingAttemptStatus.UNKNOWN,
                  BillingAttemptStatus.MANUAL_REVIEW][Number(row.statusRank) - 1] ?? BillingAttemptStatus.UNKNOWN),
        });
      }
    } catch (error) {
      this.logger.warn(
        `Unresolved billing attempt indicators unavailable: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
    return indicators;
  }

  /**
   * Read-only detail for the subscription drawer: this subscription's
   * unresolved (UNKNOWN / MANUAL_REVIEW) attempts, newest first, as sanitized
   * DTOs. Columns are selected explicitly, so no token, credential, provider
   * response or exception text can reach the response, and nothing is mutated.
   */
  async findUnresolvedBillingAttempts(
    subscriptionId: number,
  ): Promise<AdminUnresolvedBillingAttemptResponse[]> {
    const subscription = await this.subscriptionRepo.findOne({
      where: { id: subscriptionId },
      select: { id: true },
    });
    if (!subscription) throw new NotFoundException(`מנוי ${subscriptionId} לא נמצא`);

    const rows: any[] = await this.dataSource
      .createQueryBuilder()
      .select('a.id', 'attemptId')
      .addSelect('a.stateVersion', 'stateVersion')
      .addSelect('a.status', 'status')
      .addSelect('a.chargeMode', 'chargeMode')
      .addSelect('a.amountAgorot', 'amountAgorot')
      .addSelect('a.currency', 'currency')
      .addSelect('a.createdAt', 'createdAt')
      .addSelect('a.capturedAt', 'capturedAt')
      .addSelect('a.unknownSince', 'unknownSince')
      .addSelect('a.reconciliationAttempts', 'reconciliationAttempts')
      .addSelect('a.lastReconciledAt', 'lastReconciledAt')
      .addSelect('a.nextActionAt', 'nextActionAt')
      .addSelect('a.providerResponseCode', 'providerResponseCode')
      .addSelect('a.providerDescription', 'providerDescription')
      .addSelect('a.failureCategory', 'failureCategory')
      .addSelect('a.cardcomTransactionId', 'cardcomTransactionId')
      .addSelect('a.cardcomLowProfileId', 'cardcomLowProfileId')
      .from(BillingAttempt, 'a')
      .innerJoin(BillingObligation, 'o', 'o.id = a.obligationId')
      .where("a.operation = 'CHARGE' AND o.subscriptionId = :subscriptionId", { subscriptionId })
      .orderBy('a.createdAt', 'DESC')
      .addOrderBy('a.id', 'DESC')
      .getRawMany();

    if (rows.length === 0) return [];

    // One lookup for all attempts; only a boolean is derived from event metadata.
    const attemptIds = rows.map(r => Number(r.attemptId));
    const events: any[] = await this.dataSource
      .createQueryBuilder()
      .select('e.billingAttemptId', 'billingAttemptId')
      .addSelect('e.metadata', 'metadata')
      .addSelect('e.createdAt', 'createdAt')
      .from(BillingEvent, 'e')
      .where('e.billingAttemptId IN (:...attemptIds)', { attemptIds })
      .orderBy('e.id', 'ASC')
      .getRawMany();
    const tokenRecovered = new Set<number>();
    const resolutions = new Map<number, AdminUnresolvedBillingAttemptResponse['lastResolution']>();
    for (const event of events) {
      const metadata = typeof event.metadata === 'string' ? safeParseObject(event.metadata) : event.metadata;
      if (metadata?.cardTokenStored === true) tokenRecovered.add(Number(event.billingAttemptId));
      if (metadata?.kind === 'ADMIN_BILLING_RESOLUTION' &&
        ['CHECK_PROVIDER', 'CONFIRM_NO_CHARGE', 'COMPLETE_CAPTURED'].includes(metadata.action)) {
        resolutions.set(Number(event.billingAttemptId), { action: metadata.action,
          evidence: String(metadata.evidence ?? ''), actorFirebaseId: String(metadata.actorFirebaseId ?? ''),
          createdAt: event.createdAt });
      }
    }

    return rows.map((r): AdminUnresolvedBillingAttemptResponse => {
      const status = r.status as AdminUnresolvedAttemptStatus;
      const { failureCategory, requiredAction } = classifyUnresolvedAttempt(
        status,
        r.failureCategory ?? null,
      );
      return {
        attemptId: Number(r.attemptId),
        stateVersion: Number(r.stateVersion ?? 0),
        ...(resolutions.has(Number(r.attemptId)) ? { lastResolution: resolutions.get(Number(r.attemptId)) } : {}),
        status,
        chargeMode: r.chargeMode,
        amountAgorot: Number(r.amountAgorot),
        currency: r.currency,
        createdAt: r.createdAt,
        capturedAt: r.capturedAt ?? null,
        unknownSince: r.unknownSince ?? null,
        reconciliationAttempts: Number(r.reconciliationAttempts),
        lastReconciledAt: r.lastReconciledAt ?? null,
        nextActionAt: r.nextActionAt ?? null,
        providerResponseCode:
          r.providerResponseCode == null ? null : Number(r.providerResponseCode),
        providerDescription: r.providerDescription ?? null,
        failureCategory,
        requiredAction,
        cardcomTransactionId: r.cardcomTransactionId ?? null,
        cardcomLowProfileId: r.cardcomLowProfileId ?? null,
        cardTokenRecovered: tokenRecovered.has(Number(r.attemptId)),
      };
    });
  }

  /**
   * Updates the per-subscription discount fields. Enforces:
   *  - discountPercent and discountAmountAgorot are mutually exclusive
   *  - discountPercent in [0, 100]  (also enforced by DTO)
   *  - discountAmountAgorot >= 0    (also enforced by DTO)
   *  - discountStartDate <= discountEndDate when both are set
   */
  async updateSubscriptionDiscount(
    subscriptionId: number,
    dto: UpdateSubscriptionDiscountDto,
    actor?: string,
  ): Promise<AdminSubscriptionDiscountResponse> {
    return this.dataSource.transaction(async manager => {
      const subscription = await manager.findOne(Subscription, { where: { id: subscriptionId }, lock: { mode: 'pessimistic_write' } });
      if (!subscription) throw new NotFoundException(`מנוי ${subscriptionId} לא נמצא`);

      const before = { discountPercent: subscription.discountPercent, discountAmountAgorot: subscription.discountAmountAgorot, discountStartDate: subscription.discountStartDate, discountEndDate: subscription.discountEndDate };
      const nextPercent = dto.discountPercent !== undefined ? dto.discountPercent : subscription.discountPercent;
      const nextAmount = dto.discountAmountAgorot !== undefined ? dto.discountAmountAgorot : subscription.discountAmountAgorot;
      const nextStart = dto.discountStartDate !== undefined
        ? (dto.discountStartDate ? new Date(dto.discountStartDate) : null)
        : subscription.discountStartDate;
      const nextEnd = dto.discountEndDate !== undefined
        ? (dto.discountEndDate ? new Date(dto.discountEndDate) : null)
        : subscription.discountEndDate;

      if (nextPercent != null && nextAmount != null) {
        throw new BadRequestException('ניתן להגדיר אחוז הנחה או סכום הנחה, לא את שניהם');
      }
      if (nextStart != null && nextEnd != null && nextStart > nextEnd) {
        throw new BadRequestException('תאריך התחלת ההנחה חייב להיות לפני או שווה לתאריך הסיום');
      }

      const discountPercent = nextPercent ?? null;
      const discountAmountAgorot = nextAmount ?? null;
      const discountStartDate = nextStart ?? null;
      const discountEndDate = nextEnd ?? null;

      if ((subscription.discountPercent ?? null) === discountPercent && (subscription.discountAmountAgorot ?? null) === discountAmountAgorot &&
        dateOnly(subscription.discountStartDate) === dateOnly(discountStartDate) && dateOnly(subscription.discountEndDate) === dateOnly(discountEndDate)) {
        return { subscriptionId, discountPercent, discountAmountAgorot, discountStartDate, discountEndDate };
      }
      await this.assertPricingMutable(manager, subscription);

      // A narrow UPDATE prevents a stale entity loaded before an access-mode
      // change from writing STANDARD back over COMPLIMENTARY_FULL.
      await manager.update(Subscription, subscription.id, {
        discountPercent,
        discountAmountAgorot,
        discountStartDate,
        discountEndDate,
      });

      if (actor) await this.audit(manager, actor, 'UPDATE_SUBSCRIPTION_DISCOUNT', before, { discountPercent, discountAmountAgorot, discountStartDate, discountEndDate }, subscription);
      return {
        subscriptionId: subscription.id,
        discountPercent,
        discountAmountAgorot,
        discountStartDate,
        discountEndDate,
      };
    });
  }

  /**
   * Admin override of trialEnd, editable from the admin subscriptions drawer.
   * A future date restores only an expired trial. The row lock keeps the date
   * and status decision atomic without touching paid-billing fields.
   */
  async updateSubscriptionTrialEnd(
    subscriptionId: number,
    dto: UpdateSubscriptionTrialEndDto,
    actor?: string,
  ): Promise<AdminSubscriptionTrialEndResponse> {
    return this.dataSource.transaction(async manager => {
      const subscription = await manager.findOne(Subscription, {
        where: { id: subscriptionId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!subscription) throw new NotFoundException(`מנוי ${subscriptionId} לא נמצא`);

      const trialEnd = dto.trialEnd ? new Date(dto.trialEnd) : null;
      const restoresExpiredTrial =
        subscription.status === SubscriptionStatus.TRIAL_EXPIRED &&
        trialEnd !== null &&
        trialEnd > new Date();

      await manager.update(
        Subscription,
        subscription.id,
        restoresExpiredTrial
          ? { trialEnd, status: SubscriptionStatus.TRIAL }
          : { trialEnd },
      );

      if (actor) await this.audit(manager, actor, 'UPDATE_TRIAL_END', { trialEnd: subscription.trialEnd, status: subscription.status },
        { trialEnd, status: restoresExpiredTrial ? SubscriptionStatus.TRIAL : subscription.status }, subscription);
      return {
        subscriptionId: subscription.id,
        trialEnd,
        status: restoresExpiredTrial ? SubscriptionStatus.TRIAL : subscription.status,
      };
    });
  }

  /**
   * Admin override of a subscription's plan, editable inline from the admin
   * subscriptions table. Only updates the FK — see UpdateSubscriptionPlanDto.
   */
  async updateSubscriptionPlan(
    subscriptionId: number,
    dto: UpdateSubscriptionPlanDto,
    actor = 'system',
  ): Promise<AdminSubscriptionPlanResponse> {
    let plan: SubscriptionPlan | null = null;
    if (dto.planId != null) {
      plan = await this.planRepo.findOneBy({ id: dto.planId });
      if (!plan) throw new NotFoundException(`תוכנית ${dto.planId} לא נמצאה`);
    }

    await this.dataSource.transaction(async manager => {
      const subscription = await manager.findOne(Subscription, {
        where: { id: subscriptionId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!subscription) throw new NotFoundException(`מנוי ${subscriptionId} לא נמצא`);
      if (subscription.billingAccessMode === BillingAccessMode.COMPLIMENTARY_FULL) {
        throw new BadRequestException('לא ניתן לשייך תוכנית למשתמש עם גישה מלאה ללא חיוב');
      }

      if (subscription.planId === (dto.planId ?? null)) return;
      if (subscription.status === SubscriptionStatus.ACTIVE) {
        throw new ConflictException('Use the catalog endpoint to schedule paid plan changes at renewal');
      }
      await this.assertPricingMutable(manager, subscription);
      if (dto.planId != null) {
        const target = await manager.findOne(SubscriptionPlan, { where: { id: dto.planId }, lock: { mode: 'pessimistic_read' } });
        if (target && !isPlanInCatalog(subscription.billingCatalog, target)) {
          throw new BadRequestException('Select an active plan from the subscription catalog');
        }
        if (!target || !target.isActive) throw new BadRequestException('התוכנית אינה פתוחה להצטרפות');
      }
      const patch = { planId: dto.planId ?? null, ...await frozenPricePlanPatch(manager, subscription, dto.planId ?? null) };
      await manager.update(Subscription, subscription.id, patch);
      await this.audit(manager, actor, 'UPDATE_SUBSCRIPTION_PLAN', { planId: subscription.planId }, patch, subscription);
    });

    return {
      subscriptionId,
      planId: dto.planId ?? null,
      planName: plan?.name ?? null,
      planSlug: plan?.slug ?? null,
      planPriceAgorot: plan?.priceMonthlyAgorot ?? null,
    };
  }

  /**
   * Grants or revokes the explicit no-charge entitlement. Granting removes the
   * plan and all future charge scheduling. Revocation never charges: it leaves
   * the user in TRIAL_EXPIRED until an ordinary plan/payment flow is chosen.
   */
  async updateSubscriptionBillingAccessMode(
    subscriptionId: number,
    dto: UpdateSubscriptionBillingAccessModeDto,
    actorFirebaseId: string,
  ): Promise<AdminSubscriptionBillingAccessModeResponse> {
    const result = await this.dataSource.transaction(async manager => {
      const subscription = await manager.findOne(Subscription, {
        where: { id: subscriptionId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!subscription) throw new NotFoundException(`מנוי ${subscriptionId} לא נמצא`);

      const previousMode = subscription.billingAccessMode;
      if (previousMode === dto.billingAccessMode) {
        return { subscription, previousMode, changed: false };
      }

      subscription.billingAccessMode = dto.billingAccessMode;
      subscription.planId = null;
      subscription.nextBillingDate = null;
      subscription.gracePeriodEndsAt = null;
      subscription.renewalAttempts = 0;

      if (dto.billingAccessMode === BillingAccessMode.STANDARD) {
        subscription.status = SubscriptionStatus.TRIAL_EXPIRED;
      }

      // Deliberately write an explicit partial update. This is the sole path
      // allowed to change billingAccessMode; every unrelated mutation updates
      // only its own columns so a stale entity cannot revoke the exemption.
      await manager.update(Subscription, subscription.id, {
        billingAccessMode: subscription.billingAccessMode,
        planId: subscription.planId,
        nextBillingDate: subscription.nextBillingDate,
        gracePeriodEndsAt: subscription.gracePeriodEndsAt,
        renewalAttempts: subscription.renewalAttempts,
        status: subscription.status,
      });
      return { subscription, previousMode, changed: true };
    });

    if (result.changed) {
      await this.billingEventService.logEvent({
        firebaseId: result.subscription.firebaseId,
        subscriptionId: result.subscription.id,
        eventType:
          dto.billingAccessMode === BillingAccessMode.COMPLIMENTARY_FULL
            ? BillingEventType.BILLING_EXEMPTION_GRANTED
            : BillingEventType.BILLING_EXEMPTION_REVOKED,
        metadata: {
          actorFirebaseId,
          previousMode: result.previousMode,
          newMode: dto.billingAccessMode,
          reason: dto.reason?.trim() || null,
        },
      });
    }

    return {
      subscriptionId: result.subscription.id,
      billingAccessMode: result.subscription.billingAccessMode,
      status: result.subscription.status,
      planId: result.subscription.planId,
    };
  }

  // ─── Renewal (manual trigger, for testing) ───────────────────────────────────

  /**
   * Manually runs the renewal flow for a single subscription, bypassing the
   * daily cron schedule. Same row-lock + idempotency guarantees as the cron —
   * safe to call on a subscription that isn't actually due (it will just be
   * skipped) or one already being processed by the cron concurrently.
   */
  async triggerSubscriptionRenewal(subscriptionId: number): Promise<RenewalResult> {
    const subscription = await this.subscriptionRepo.findOneBy({ id: subscriptionId });
    if (!subscription) throw new NotFoundException(`מנוי ${subscriptionId} לא נמצא`);

    return this.subscriptionRenewalService.processSubscriptionById(subscriptionId, true);
  }

  /**
   * Manually runs the exact same daily-cron batch logic on demand — finds every
   * subscription with status=ACTIVE AND nextBillingDate<=NOW() and processes it
   * through processDueRenewals(). Same row-lock, idempotency, retry policy and
   * CardCom charge behavior as the scheduled cron — this calls the identical
   * method, not a parallel implementation.
   */
  async triggerDueRenewalsRun(): Promise<RenewalBatchResult> {
    return this.subscriptionRenewalService.processDueRenewals();
  }

  // ─── Receipt failures (manual resolution) ────────────────────────────────────

  /**
   * Lists every successful charge (PAYMENT_SUCCESS / RENEWAL_SUCCESS) that
   * has no receiptDocId or has an invoice email not marked sent. Only a missing
   * receipt link participates in getUnresolvedReceiptFailure; email failures do
   * not change subscription state or authorize another charge.
   */
  async findPendingReceiptFailures(): Promise<PendingReceiptFailure[]> {
    const raw: any[] = await this.dataSource
      .createQueryBuilder()
      .select('e.id', 'billingEventId')
      .addSelect('e.receiptDocId', 'receiptDocId')
      .addSelect('e.receiptEmailSent', 'receiptEmailSent')
      .addSelect('e.eventType', 'eventType')
      .addSelect('e.subscriptionId', 'subscriptionId')
      .addSelect('e.firebaseId', 'firebaseId')
      .addSelect('e.amountAgorot', 'amountAgorot')
      .addSelect('e.cardcomDealNumber', 'cardcomDealNumber')
      .addSelect('e.createdAt', 'createdAt')
      .addSelect('s.planId', 'planId')
      .addSelect('p.name', 'planName')
      .from('billing_event', 'e')
      .leftJoin(Subscription, 's', 's.id = e.subscriptionId')
      .leftJoin(SubscriptionPlan, 'p', 'p.id = s.planId')
      .where('e.eventType IN (:...types)', {
        types: [BillingEventType.PAYMENT_SUCCESS, BillingEventType.RENEWAL_SUCCESS],
      })
      .andWhere('(e.receiptDocId IS NULL OR e.receiptEmailSent = false)')
      .orderBy('e.createdAt', 'DESC')
      .getRawMany();

    if (raw.length === 0) return [];

    const firebaseIds = [...new Set(raw.map((r) => r.firebaseId as string))].filter(Boolean);
    const userMap = new Map<string, { fName: string; lName: string; email: string }>();
    if (firebaseIds.length > 0) {
      const users: any[] = await this.dataSource
        .createQueryBuilder()
        .select('u.firebaseId', 'firebaseId')
        .addSelect('u.fName', 'fName')
        .addSelect('u.lName', 'lName')
        .addSelect('u.email', 'email')
        .from(User, 'u')
        .where('u.firebaseId IN (:...ids)', { ids: firebaseIds })
        .getRawMany();
      for (const u of users) userMap.set(u.firebaseId, u);
    }

    return raw.map((r): PendingReceiptFailure => {
      const user = userMap.get(r.firebaseId);
      return {
        billingEventId: Number(r.billingEventId),
        receiptDocId: r.receiptDocId == null ? null : Number(r.receiptDocId),
        receiptEmailSent: !!Number(r.receiptEmailSent),
        eventType: r.eventType,
        subscriptionId: r.subscriptionId != null ? Number(r.subscriptionId) : null,
        firebaseId: r.firebaseId,
        userName: user ? `${user.fName ?? ''} ${user.lName ?? ''}`.trim() || null : null,
        userEmail: user?.email ?? null,
        planId: r.planId != null ? Number(r.planId) : null,
        planName: r.planName ?? null,
        amountAgorot: r.amountAgorot != null ? Number(r.amountAgorot) : null,
        cardcomDealNumber: r.cardcomDealNumber ?? null,
        createdAt: r.createdAt,
      };
    });
  }

  /** Email only: never enters receipt generation, activation or provider submission. */
  async resendReceiptEmail(billingEventId: number, actor: string): Promise<{ sent: boolean; error?: string }> {
    const event = await this.billingEventService.findPaymentEventById(billingEventId);
    if (!event) throw new NotFoundException('אירוע חיוב לא נמצא');
    if (![BillingEventType.PAYMENT_SUCCESS, BillingEventType.RENEWAL_SUCCESS].includes(event.eventType)) {
      throw new BadRequestException('ניתן לשלוח חשבונית רק עבור תשלום או חידוש מוצלח');
    }
    if (!event.receiptDocId) throw new BadRequestException('אין חשבונית קיימת לשליחה');
    const issuer = await this.billingIssuerConfigService.getKeepintaxIssuer();
    const doc = await this.dataSource.manager.findOne(Documents, { where: { id: event.receiptDocId } });
    if (!doc || !doc.file?.trim() || doc.issuerBusinessNumber !== issuer.issuerBusinessNumber ||
      doc.docType !== DocumentType.TAX_INVOICE_RECEIPT ||
      (event.billingAttemptId != null && doc.billingAttemptId != null && doc.billingAttemptId !== event.billingAttemptId)) {
      throw new BadRequestException('החשבונית המקושרת אינה זמינה או אינה מתאימה לאירוע');
    }
    return this.billingReceiptService.sendReceiptEmailForPaymentEvent(event.id, issuer.issuerName, { manual: true, actor });
  }

  /**
   * Manually creates the receipt for a successful charge whose automatic
   * receipt generation failed — the exact same three-step pipeline
   * (createReceiptForPayment → finalizeBillingReceiptPdfs →
   * sendReceiptEmailForPaymentEvent) that both CardcomWebhookService and
   * SubscriptionRenewalService use automatically, just triggered by hand.
   * On success, receiptDocId is set on the event, which is what
   * BillingEventService.getUnresolvedReceiptFailure checks — so the
   * subscription is immediately un-blocked from further payments too.
   */
  async generateReceiptForEvent(billingEventId: number): Promise<{ receiptDocId: number; docNumber: string }> {
    const event = await this.billingEventService.findPaymentEventById(billingEventId);
    if (!event) throw new NotFoundException(`אירוע חיוב ${billingEventId} לא נמצא`);

    if (
      event.eventType !== BillingEventType.PAYMENT_SUCCESS &&
      event.eventType !== BillingEventType.RENEWAL_SUCCESS
    ) {
      throw new BadRequestException('ניתן להפיק קבלה רק עבור אירוע PAYMENT_SUCCESS או RENEWAL_SUCCESS');
    }
    if (event.receiptDocId != null) {
      throw new BadRequestException(`כבר קיימת קבלה (docId=${event.receiptDocId}) עבור אירוע זה`);
    }
    if (event.subscriptionId == null) {
      throw new BadRequestException('לאירוע זה אין מנוי משויך');
    }
    if (event.amountBeforeVatAgorot == null || event.vatAmountAgorot == null || event.amountAgorot == null) {
      throw new BadRequestException('לאירוע זה חסר פירוט מע"מ — לא ניתן להפיק קבלה');
    }

    const subscription = await this.subscriptionRepo.findOneBy({ id: event.subscriptionId });
    if (!subscription) throw new NotFoundException(`מנוי ${event.subscriptionId} לא נמצא`);

    const originalPlanId = Number.isSafeInteger(event.metadata?.planId) && event.metadata!.planId > 0
      ? event.metadata!.planId as number : subscription.planId;
    const plan = originalPlanId ? await this.planRepo.findOne({ where: { id: originalPlanId }, withDeleted: true }) : null;
    if (!plan) throw new BadRequestException('לא נמצאה תוכנית עבור המנוי — לא ניתן להפיק קבלה');

    const issuer = await this.billingIssuerConfigService.getKeepintaxIssuer();

    const receipt = await this.billingReceiptService.createReceiptForPayment(issuer, {
      firebaseId: event.firebaseId,
      subscriptionId: event.subscriptionId,
      amountBeforeVatAgorot: event.amountBeforeVatAgorot,
      vatAmountAgorot: event.vatAmountAgorot,
      amountIncludingVatAgorot: event.amountAgorot,
      planName: plan.name,
      periodStart: subscription.currentPeriodStart ?? new Date(),
      periodEnd: subscription.currentPeriodEnd ?? new Date(),
      cardcomDealNumber: event.cardcomDealNumber,
      // Attempt-keyed when the event belongs to a canonical attempt, so a manual
      // receipt and the automatic post-capture retry can never both issue one.
      billingAttemptId: event.billingAttemptId ?? null,
    });

    await this.billingEventService.updatePaymentEventWithReceipt(event.id, receipt.receiptDocId);
    await this.billingReceiptService.finalizeBillingReceiptPdfs(receipt.receiptDocId, issuer, event.firebaseId);
    await this.billingReceiptService.sendReceiptEmailForPaymentEvent(event.id, issuer.issuerName);

    return { receiptDocId: receipt.receiptDocId, docNumber: receipt.docNumber };
  }
}

function safeParseObject(value: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}
