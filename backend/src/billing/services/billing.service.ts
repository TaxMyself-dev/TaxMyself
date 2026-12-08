import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, LessThan, Repository } from 'typeorm';
import { SubscriptionPlan } from '../entities/subscription-plan.entity';
import { Subscription } from '../entities/subscription.entity';
import { PaymentMethod } from '../entities/payment-method.entity';
import { CardcomWebhookLog } from '../entities/cardcom-webhook-log.entity';
import { BillingAttempt } from '../entities/billing-attempt.entity';
import { User } from 'src/users/user.entity';
import { ModuleName } from 'src/enum';
import { DocumentsService } from 'src/documents/documents.service';
import { BillingEventService } from './billing-event.service';
import { BillingReceiptService } from './billing-receipt.service';
import { BillingIssuerConfigService } from './billing-issuer-config.service';
import { PricingService } from './pricing.service';
import { SubscriptionAccessService } from './subscription-access.service';
import { CardcomService, CardcomApiError } from './cardcom.service';
import { CardcomWebhookService } from './cardcom-webhook.service';
import { BillingAccessMode, BillingAttemptTrigger, BillingEventType, SubscriptionStatus, WebhookLogStatus } from '../enums/billing.enums';
import { CheckoutPreviewDto } from '../dtos/checkout-preview.dto';
import { CreateCheckoutDto } from '../dtos/create-checkout.dto';
import { BillingLifecycleService } from './billing-lifecycle.service';
import { BillingDebtService } from './billing-debt.service';
import { BillingPlanChangeService } from './billing-plan-change.service';
import { BillingCancellationService, cancellationIsDue } from './billing-cancellation.service';
import { OpenBankingEnrollmentService } from './open-banking-enrollment.service';
import { CancelSubscriptionDto } from '../dtos/cancel-subscription.dto';
import { PlanChangeSnapshot } from '../domain/billing-plan-change';
import { isPlanInCatalog } from '../domain/plan-catalog';
import { assertCardcomQaCustomer, isBillingQaDevelopment } from '../domain/cardcom-qa-sandbox';
import {
  BillingAttemptStatus,
  BillingChargeMode,
} from '../enums/billing.enums';
import {
  assertBillingOwnerMutation,
  BillingMutationActorContext,
} from './billing-attempt-orchestration.service';
import { renewalPeriodStart } from '../domain/billing-renewal-policy';
import { BillingPayerProfileService } from './billing-payer-profile.service';
import { applyZeroPricePeriod } from '../domain/zero-price-period';
import { billingDate, nextBillingInstant, nextBillingPeriod } from '../domain/billing-debt-periods';
import { BillingHostedCompletionService } from './billing-hosted-completion.service';

/** One row of the user-facing payment history (GET /billing/payments). */
export interface PaymentHistoryRow {
  eventId: number;
  date: Date;
  planName: string | null;
  amountAgorot: number | null;
  currency: string;
  status: 'SUCCESS' | 'FAILED';
  receiptDocId: number | null;
  /**
   * True only when the receipt is genuinely downloadable: receiptDocId is set,
   * the Documents row exists, AND it has a file path. Not merely receiptDocId != null.
   */
  receiptAvailable: boolean;
  /**
   * Whether this event supports a (future) retry-payment action. Determined
   * explicitly from the event type, not inferred from SUCCESS/FAILED status.
   */
  canRetry: boolean;
}

/** Event types that support a retry-payment action (Phase 2 wires the real flow). */
const RETRYABLE_EVENT_TYPES: readonly BillingEventType[] = [
  BillingEventType.PAYMENT_FAILED,
  BillingEventType.RENEWAL_FAILED,
];

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  /**
   * Nominal amount (agorot = 1 NIS) sent with CreateTokenOnly + JValidateType=2.
   *
   * Verified against the official CardCom v11 OpenAPI spec + LowProfile docs:
   *   - Amount is REQUIRED by the CreateLowProfile schema (no documented 0 value;
   *     CardCom's own token-creation example sends a positive amount).
   *   - With J2 ("testing the card number validation") the amount is technical
   *     only — NO charge and NO authorization/hold ever occurs.
   *   - Only J5 ("test and booking of the transferred amount") would place a
   *     hold for Amount — and J5 is the DEFAULT, so JValidateType=2 must always
   *     be sent explicitly alongside this amount.
   */
  private static readonly CHANGE_PM_NOMINAL_AGOROT = 100;

  constructor(
    @InjectRepository(SubscriptionPlan)
    private readonly planRepo: Repository<SubscriptionPlan>,
    @InjectRepository(Subscription)
    private readonly subscriptionRepo: Repository<Subscription>,
    @InjectRepository(PaymentMethod)
    private readonly paymentMethodRepo: Repository<PaymentMethod>,
    @InjectRepository(CardcomWebhookLog)
    private readonly webhookLogRepo: Repository<CardcomWebhookLog>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly pricingService: PricingService,
    private readonly billingEventService: BillingEventService,
    private readonly billingReceiptService: BillingReceiptService,
    private readonly billingIssuerConfigService: BillingIssuerConfigService,
    private readonly subscriptionAccessService: SubscriptionAccessService,
    private readonly cardcomService: CardcomService,
    private readonly documentsService: DocumentsService,
    private readonly cardcomWebhookService: CardcomWebhookService,
    @Optional()
    private readonly billingLifecycleService?: BillingLifecycleService,
    @Optional() private readonly debtService?: BillingDebtService,
    @Optional() private readonly planChangeService?: BillingPlanChangeService,
    @Optional() private readonly cancellationService?: BillingCancellationService,
    @Optional() private readonly openBankingEnrollment?: OpenBankingEnrollmentService,
    @Optional() private readonly payerProfiles?: BillingPayerProfileService,
    @Optional() private readonly hostedCompletion?: BillingHostedCompletionService,
  ) {}

  // ─── Plans ──────────────────────────────────────────────────────────────────

  /** Returns every active plan in the owner's catalog, independent of connection state. */
  async getPlans(firebaseId: string) {
    const [billingBusinessType, subscription] = await Promise.all([
      this.pricingService.resolveUserBillingBusinessType(firebaseId),
      this.subscriptionRepo.findOne({ where: { firebaseId } }),
    ]);

    const catalog = await this.planRepo.find({
      where: { isActive: true, isPublic: subscription?.billingCatalog !== 'REFERRAL' },
      order: { displayOrder: 'ASC' },
    });
    const plans = catalog.filter(plan => isPlanInCatalog(subscription?.billingCatalog, plan));

    return plans.map((p) => ({
      id: p.id,
      name: p.name,
      slug: p.slug,
      priceMonthlyAgorot: p.priceMonthlyAgorot,
      licensedDealerPriceMonthlyAgorot: p.licensedDealerPriceMonthlyAgorot,
      effectivePriceMonthlyAgorot:
        this.pricingService.resolveMonthlyPrice(p, subscription, billingBusinessType).baseAmountAgorot,
      effectiveBillingBusinessType: billingBusinessType,
      notes: p.notes,
      badge: p.badge,
      recommended: p.recommended,
      features: p.features,
      modules: p.modules ?? [],
      trialDays: p.trialDays,
      displayOrder: p.displayOrder,
      active: p.isActive,
      isPublic: p.isPublic,
    }));
  }

  // ─── Billing state ───────────────────────────────────────────────────────────

  async getMyBillingState(
    firebaseId: string,
    isDelegatedAccess = false,
    isAdminImpersonation = false,
    checkoutLowProfileId?: string,
  ) {
    const hasBillingOverride = isDelegatedAccess || isAdminImpersonation;
    const subscription = await this.subscriptionRepo.findOne({
      where: { firebaseId },
    });

    if (!subscription) {
      // No auto-provisioning anymore. A legitimate new signup already gets
      // its Subscription row atomically inside UsersService.signup() /
      // DelegationService.createClientByAccountant(). Reaching this branch
      // now means something is genuinely wrong (orphaned account, manual
      // row deletion, data issue) — it must not be silently healed into a
      // fresh trial. See POST /billing/resolve-missing-subscription for the
      // explicit remediation path.
      //
      // Professional impersonation callers are logged at `warn`, not `error`:
      // per the unconditional request-scoped override policy (see
      // SubscriptionAccessService.resolveModulesAccess), a client with no
      // subscription row is a working support state for their accountant or
      // an admin — not an incident. It's still worth surfacing (the row is still
      // missing and should eventually be remediated), just not as loudly.
      // A client's own direct access hitting this branch is unaffected and
      // stays at `error`, since that's still a real anomaly for that user.
      const logMsg = `getMyBillingState: no subscription row for firebaseId=${firebaseId.substring(
        0,
        8,
      )}... — returning subscription_missing`;
      if (hasBillingOverride) {
        this.logger.warn(logMsg);
      } else {
        this.logger.error(logMsg);
      }
      return {
        hasSubscription: false,
        status: 'SUBSCRIPTION_MISSING',
        billingBusinessType: null,
        effectiveMonthlyPriceBeforeVatAgorot: null,
        discount: null,
        paymentMethod: null,
        subscription: null,
        plan: null,
        isDelegatedAccess,
        isAdminImpersonation,
        access: {
          // No subscription row exists to resolve against — SubscriptionAccessService
          // is never reached here, so the delegated-access override is applied
          // directly rather than "naturally" flowing through resolveModulesAccess().
          modulesAccess: hasBillingOverride ? Object.values(ModuleName) : [],
          isTrialActive: false,
          isPaymentRequired: false,
          isPastDue: false,
          gracePeriodActive: false,
        },
        billingPaymentResult: null,
        paymentMethodUpdateResult: null,
        pendingCheckout: null,
      };
    }

    const current = await this.enforceSubscriptionLifecycle(
      firebaseId,
      subscription,
    );

    let plan: SubscriptionPlan | null = null;
    if (current.planId) {
      plan = await this.planRepo.findOne({ where: { id: current.planId } });
    }

    return this.buildBillingStateResponse(
      current,
      plan,
      firebaseId,
      isDelegatedAccess,
      isAdminImpersonation,
      checkoutLowProfileId,
    );
  }

  // ─── Trial ───────────────────────────────────────────────────────────────────

  async ensureTrialSubscription(firebaseId: string) {
    const subscription = await this.ensureTrialSubscriptionRecord(firebaseId);
    const plan = subscription.planId
      ? await this.planRepo.findOne({ where: { id: subscription.planId } }) : null;
    return this.buildBillingStateResponse(subscription, plan, firebaseId);
  }

  // Persistence only: safe inside signup's uncommitted transaction.
  async ensureTrialSubscriptionRecord(firebaseId: string, manager?: EntityManager) {
    const subscriptionRepo = manager
      ? manager.getRepository(Subscription)
      : this.subscriptionRepo;

    const existing = await subscriptionRepo.findOne({
      where: { firebaseId },
    });

    if (existing) {
      return existing;
    }

    const now = new Date();
    const trialEnd = new Date(now);
    trialEnd.setDate(trialEnd.getDate() + Number(process.env.TRIAL_DAYS));

    const subscription = subscriptionRepo.create({
      firebaseId,
      status: SubscriptionStatus.TRIAL,
      planId: null,
      paymentMethodId: null,
      trialStart: now,
      trialEnd,
    });

    try {
      const saved = await subscriptionRepo.save(subscription);
      this.logger.log(
        `Trial subscription created for firebaseId=${firebaseId.substring(
          0,
          8,
        )}... trialEnd=${trialEnd.toISOString()}`,
      );
      return saved;
    } catch (err: any) {
      // Lost the race against a concurrent call — ux_subscription_firebase
      // (unique on firebase_id) rejected the duplicate insert. Return the
      // row the other call created instead of erroring.
      const isDup =
        err?.code === 'ER_DUP_ENTRY' ||
        err?.driverError?.code === 'ER_DUP_ENTRY';
      if (!isDup) throw err;

      const winner = await subscriptionRepo.findOne({ where: { firebaseId } });
      if (!winner) throw err;
      return winner;
    }
  }

  /**
   * Remediation path for a Subscription row that should exist but doesn't
   * (orphaned signup, manual deletion, etc — see getMyBillingState). Creates
   * a TRIAL_EXPIRED row rather than a working trial, since reaching this
   * path always indicates an anomaly, never a legitimate new signup —
   * legitimate signups get their row atomically in UsersService.signup() /
   * DelegationService.createClientByAccountant().
   *
   * Idempotent: if a row already exists (either a pre-existing one, or one
   * created by a concurrent call that raced us to the unique constraint),
   * returns the existing state unchanged rather than erroring or duplicating.
   */
  async provisionExpiredSubscription(firebaseId: string) {
    const existing = await this.subscriptionRepo.findOne({
      where: { firebaseId },
    });
    if (existing) {
      let plan: SubscriptionPlan | null = null;
      if (existing.planId) {
        plan = await this.planRepo.findOne({ where: { id: existing.planId } });
      }
      return this.buildBillingStateResponse(existing, plan, firebaseId);
    }

    this.logger.error(
      `provisionExpiredSubscription: creating remediation TRIAL_EXPIRED row for firebaseId=${firebaseId.substring(
        0,
        8,
      )}... (no row existed — anomaly, see getMyBillingState SUBSCRIPTION_MISSING)`,
    );

    const subscription = this.subscriptionRepo.create({
      firebaseId,
      status: SubscriptionStatus.TRIAL_EXPIRED,
      planId: null,
      paymentMethodId: null,
      trialStart: null,
      trialEnd: null,
    });

    try {
      const saved = await this.subscriptionRepo.save(subscription);
      return this.buildBillingStateResponse(saved, null, firebaseId);
    } catch (err: any) {
      // Lost the race against a concurrent call — ux_subscription_firebase
      // (unique on firebase_id) rejected the duplicate insert. Return the
      // row the other call created instead of erroring.
      const isDup =
        err?.code === 'ER_DUP_ENTRY' ||
        err?.driverError?.code === 'ER_DUP_ENTRY';
      if (!isDup) throw err;

      const winner = await this.subscriptionRepo.findOne({
        where: { firebaseId },
      });
      if (!winner) throw err;
      let plan: SubscriptionPlan | null = null;
      if (winner.planId) {
        plan = await this.planRepo.findOne({ where: { id: winner.planId } });
      }
      return this.buildBillingStateResponse(winner, plan, firebaseId);
    }
  }

  // ─── Access ──────────────────────────────────────────────────────────────────

  /**
   * Single source of truth for module access checks. Resolves the user's
   * Subscription + SubscriptionPlan and delegates to SubscriptionAccessService.
   */
  async hasModuleAccess(
    firebaseId: string,
    module: ModuleName,
    isDelegatedAccess = false,
    isAdminImpersonation = false,
  ): Promise<boolean> {
    const hasBillingOverride = isDelegatedAccess || isAdminImpersonation;
    const subscription = await this.subscriptionRepo.findOne({
      where: { firebaseId },
    });
    if (!subscription) {
      // Mirrors getMyBillingState's no-subscription branch: a missing row is a
      // data issue on the client's own account, but professional impersonation
      // is a request-scoped authorization rule that ignores the client's
      // subscription status entirely — it must not be blocked by it.
      return hasBillingOverride;
    }

    let plan: SubscriptionPlan | null = null;
    if (subscription.planId) {
      plan = await this.planRepo.findOne({
        where: { id: subscription.planId },
      });
    }

    const modulesAccess = this.subscriptionAccessService.resolveModulesAccess(
      subscription,
      plan,
      isDelegatedAccess,
      isAdminImpersonation,
    );
    return modulesAccess.includes(module);
  }

  // ─── Checkout preview ────────────────────────────────────────────────────────

  async previewCheckout(firebaseId: string, dto: CheckoutPreviewDto, actor?: BillingMutationActorContext) {
    const subscription = await this.subscriptionRepo.findOne({ where: { firebaseId } });
    if (subscription?.status === SubscriptionStatus.ACTIVE) {
      if (!actor || !this.planChangeService) throw new ConflictException('Plan change is unavailable');
      return this.planChangeService.preview(actor, dto.planId);
    }
    if (subscription && this.debtService && [SubscriptionStatus.PAST_DUE, SubscriptionStatus.CANCELED].includes(subscription.status)) {
      if (dto.planId !== subscription.planId) throw new ConflictException('יש להסדיר את החוב בתוכנית הקיימת.');
      if (!actor) throw new ForbiddenException('Verified billing actor required');
      assertBillingOwnerMutation(actor);
      const preview = await this.debtService.preview(actor, subscription.id);
      const { obligationIds, ...response } = preview;
      return response;
    }
    if (subscription?.status === SubscriptionStatus.PAST_DUE) {
      const start = renewalPeriodStart(subscription);
      if (!start || !this.billingLifecycleService) {
        throw new ConflictException('לא ניתן לזהות את החוב. יש לפנות לתמיכה.');
      }
      const snapshot = await this.billingLifecycleService.inspectPeriod(
        { actorFirebaseId: firebaseId, subjectFirebaseId: firebaseId },
        subscription.id, start.toISOString().slice(0, 10),
      );
      if (snapshot) {
        if (dto.planId !== snapshot.obligation.planId) {
          throw new ConflictException('יש להסדיר את החוב בתוכנית הקיימת.');
        }
        return {
          finalAmountAgorot: snapshot.obligation.amountAgorot,
          amountBeforeVatAgorot: snapshot.obligation.amountBeforeVatAgorot,
          vatAmountAgorot: snapshot.obligation.vatAmountAgorot,
          currency: snapshot.obligation.currency,
          explanation: ['החוב המקורי לתקופת המנוי'],
        };
      }
    }
    const pricing = await this.pricingService.calculateCheckoutPrice(
      firebaseId,
      dto.planId,
    );

    return {
      originalAmountAgorot: pricing.originalAmountAgorot,
      discountAmountAgorot: pricing.discountAmountAgorot,
      finalAmountAgorot: pricing.finalAmountAgorot,
      amountBeforeVatAgorot: pricing.amountBeforeVatAgorot,
      vatRate: pricing.vatRate,
      vatAmountAgorot: pricing.vatAmountAgorot,
      currency: pricing.currency,
      explanation: pricing.explanation,
    };
  }

  // ─── Checkout ────────────────────────────────────────────────────────────────

  /**
   * Calls CardCom LowProfile/Create to obtain a hosted payment page URL.
   * Passes firebaseId, planId, subscriptionId as JSON in ReturnValue so the
   * webhook handler can activate the subscription without a session table.
   *
   * Subscription activation happens later, exclusively via the CardCom webhook
   * handler (POST /billing/cardcom/webhook).
   */
  async createCheckout(
    actor: BillingMutationActorContext,
    dto: CreateCheckoutDto,
  ): Promise<{ paymentUrl?: string; lowProfileId?: string; finalAmountAgorot?: number; currency?: string; status?: string; effectiveAt?: string }> {
    assertBillingOwnerMutation(actor);
    const firebaseId = actor.subjectFirebaseId;
    if (isBillingQaDevelopment()) {
      const owner = await this.userRepo.findOne({ where: { firebaseId }, select: ['email'] });
      assertCardcomQaCustomer(owner?.email);
    }
    const subscription = await this.subscriptionRepo.findOne({
      where: { firebaseId },
    });

    if (!subscription) {
      throw new BadRequestException(
        'No subscription found. Call POST /billing/trial to start your trial before checkout.',
      );
    }

    if (subscription.billingAccessMode === BillingAccessMode.COMPLIMENTARY_FULL) {
      throw new BadRequestException(
        'This account has full access without payment and cannot start checkout.',
      );
    }

    if (subscription.status === SubscriptionStatus.ACTIVE && subscription.canceledAt) {
      throw new ConflictException('המנוי מיועד לביטול. יש לבטל את בקשת הביטול לפני שינוי תוכנית.');
    }
    // Debt settlement is not a plan change. Never re-price an existing debt.
    const isDebtRecovery = subscription.status === SubscriptionStatus.PAST_DUE ||
      (dto.recoveryOnly && subscription.status === SubscriptionStatus.CANCELED);
    if (!isDebtRecovery && subscription.status === SubscriptionStatus.CANCELED && this.debtService) {
      const debts = await this.debtService.accrue(subscription.id);
      if (debts.length) throw new ConflictException('נותר חוב מהמנוי שבוטל. יש להסדיר אותו לפני התחלת מנוי חדש.');
    }
    if (dto.recoveryOnly && !isDebtRecovery) {
      throw new ConflictException('החוב כבר אינו זמין לתשלום. יש לרענן את מצב המנוי.');
    }
    const recoveryPeriodStart = subscription.status === SubscriptionStatus.PAST_DUE
      ? renewalPeriodStart(subscription)
      : null;
    if (subscription.status === SubscriptionStatus.PAST_DUE && !recoveryPeriodStart) {
      throw new ConflictException('לא ניתן לזהות את תקופת החוב. יש לפנות לתמיכה.');
    }
    const recoverySnapshot = !this.debtService && recoveryPeriodStart && this.billingLifecycleService
      ? await this.billingLifecycleService.inspectPeriod(
          actor, subscription.id, recoveryPeriodStart.toISOString().slice(0, 10),
        )
      : null;
    if (subscription.status === SubscriptionStatus.PAST_DUE &&
        dto.planId !== (recoverySnapshot?.obligation.planId ?? subscription.planId)) {
      throw new ConflictException('יש להסדיר את החוב בתוכנית הקיימת לפני שינוי תוכנית.');
    }

    const unresolvedFailure =
      await this.billingEventService.getUnresolvedReceiptFailure(
        subscription.id,
      );
    if (unresolvedFailure) {
      throw new ConflictException(
        'קיים תשלום קודם שעבורו לא הופקה קבלה. לא ניתן לבצע תשלום נוסף עד שהקבלה תופק — אנא פנה לתמיכה.',
      );
    }

    const requestedPlan = await this.planRepo.findOne({
      where: { id: dto.planId, ...(!isDebtRecovery ? { isActive: true } : {}) },
    });

    if (!requestedPlan) {
      throw new BadRequestException(
        'Subscription plan not found or not available',
      );
    }

    const plan = requestedPlan;
    if (!isDebtRecovery) {
      if (!isPlanInCatalog(subscription.billingCatalog, plan)) {
        throw new ForbiddenException('התוכנית אינה זמינה במסלול שלך.');
      }
    }

    const collection = isDebtRecovery && this.debtService
      ? await this.debtService.preview(actor, subscription.id) : null;
    if (collection && (!dto.recoveryQuote || dto.recoveryQuote !== collection.recoveryQuote)) {
      throw new ConflictException('פרטי החוב השתנו. יש לרענן את פירוט התקופות לפני תשלום.');
    }
    if (collection && dto.planId !== subscription.planId) throw new ConflictException('Debt plan mismatch');
    let changeSnapshot: PlanChangeSnapshot | undefined;
    if (subscription.status === SubscriptionStatus.ACTIVE) {
      if (!this.planChangeService || !dto.planChangeQuote || !dto.planChangeQuotedAt) {
        throw new ConflictException('יש לאשר את פירוט שינוי התוכנית לפני התשלום.');
      }
      const change = await this.planChangeService.preview(actor, plan.id, dto.planChangeQuotedAt);
      if (change.planChangeQuote !== dto.planChangeQuote) throw new ConflictException('המחיר או מצב המנוי השתנו. יש לרענן את הפירוט.');
      const { planChangeQuote, effectiveAt, nextBillingDate, vatRate, expiresAt, ...snapshot } = change;
      changeSnapshot = snapshot;
      if (change.action === 'DOWNGRADE' || change.finalAmountAgorot === 0) {
        return this.planChangeService.applyLocal(actor, changeSnapshot);
      }
    }
    const pricing = changeSnapshot ? { ...changeSnapshot, explanation: ['הפרש יחסי עד מועד החיוב הבא'] }
      : collection ? { ...collection, explanation: ['כל תקופות המנוי שלא שולמו'] } : recoverySnapshot ? {
      finalAmountAgorot: recoverySnapshot.obligation.amountAgorot,
      amountBeforeVatAgorot: recoverySnapshot.obligation.amountBeforeVatAgorot,
      vatAmountAgorot: recoverySnapshot.obligation.vatAmountAgorot,
      currency: recoverySnapshot.obligation.currency,
      explanation: ['החוב המקורי לתקופת המנוי'],
    } : await this.pricingService.calculateCheckoutPrice(
      firebaseId,
      plan.id,
    );

    if (!changeSnapshot && !collection && !recoverySnapshot && pricing.finalAmountAgorot === 0) {
      const start = new Date();
      const anchor = Number(billingDate(start).slice(8));
      const end = nextBillingInstant(start, anchor);
      await this.subscriptionRepo.manager.transaction(manager => applyZeroPricePeriod(manager, {
        subscriptionId: subscription.id, planId: plan.id, start, end, anchor, initial: true,
        fingerprint: 'pricingFingerprint' in pricing ? pricing.pricingFingerprint as string : undefined,
        actorFirebaseId: firebaseId,
      }));
      return { status: 'APPLIED', effectiveAt: start.toISOString() };
    }

    // PAST_DUE recovery remains hosted checkout (never token charging), but
    // gets a canonical recurring-period obligation before CardCom I/O. The
    // webhook carries the attempt id so later migration can apply its result
    // idempotently without allocating a second debt.
    const fallbackUser = await this.userRepo.findOne({ where: { firebaseId } });
    const payerProfile = this.payerProfiles
      ? await this.payerProfiles.ensureDraft(subscription.id, firebaseId)
      : {
          email: fallbackUser?.email ?? null,
          fullName: fallbackUser?.fName
            ? `${fallbackUser.fName} ${fallbackUser.lName ?? ''}`.trim()
            : null,
          phone: fallbackUser?.phone ?? null,
          identityNumber: fallbackUser?.id ?? null,
          businessNumber: null,
        };
    if (this.payerProfiles) {
      const missingPayerFields = (['fullName', 'identityNumber', 'email', 'phone', 'businessNumber'] as const)
        .filter(field => !payerProfile[field]?.trim());
      if (missingPayerFields.length) {
        throw new BadRequestException({
          message: 'יש להשלים את פרטי המשלם לפני פתיחת עמוד התשלום',
          code: 'BILLING_PAYER_PROFILE_INCOMPLETE',
          missingFields: missingPayerFields,
        });
      }
    }
    let recoveryAttemptId: number | null = null;
    const isInitialPurchase = [SubscriptionStatus.TRIAL, SubscriptionStatus.TRIAL_EXPIRED].includes(subscription.status);
    const isUpgrade = subscription.status === SubscriptionStatus.ACTIVE;
    if (isInitialPurchase || isUpgrade) {
      if (!this.billingLifecycleService) throw new ConflictException('Canonical billing purchase is not configured');
      const start = billingDate(new Date());
      const purchaseInput = {
        actor, subscriptionId: subscription.id, planId: plan.id,
        ...('pricingFingerprint' in pricing ? { pricingFingerprint: pricing.pricingFingerprint as string } : {}),
        periodStart: start, periodEnd: nextBillingPeriod(start, Number(start.slice(8))),
        amountAgorot: pricing.finalAmountAgorot,
        amountBeforeVatAgorot: pricing.amountBeforeVatAgorot,
        vatAmountAgorot: pricing.vatAmountAgorot, currency: pricing.currency,
      };
      let purchase = isUpgrade
        ? await this.billingLifecycleService.openUpgrade({ ...purchaseInput, planChangeSnapshot: changeSnapshot })
        : await this.billingLifecycleService.openInitialPurchase(purchaseInput);
      if (!purchase.created && isInitialPurchase) {
        const existing = await this.resumeInitialHostedCheckout(
          actor,
          subscription.id,
          purchase.attempt,
        );
        if (existing) return existing;

        // A read-only CardCom lookup proved a final decline and atomically
        // released the old attempt. Reserve exactly one replacement before
        // any new provider page is created.
        purchase = await this.billingLifecycleService.openInitialPurchase(purchaseInput);
      }
      if (!purchase.created) throw new ConflictException('קיים תהליך תשלום קודם שטרם הסתיים. אין לבצע תשלום נוסף.');
      recoveryAttemptId = purchase.attempt.id;
    }
    if (isDebtRecovery) {
      if (!this.billingLifecycleService) {
        throw new ConflictException(
          'Canonical billing recovery is not configured',
        );
      }
      const periodStart = recoveryPeriodStart ?? subscription.currentPeriodEnd ?? new Date();
      const periodEnd = new Date(periodStart);
      periodEnd.setMonth(periodEnd.getMonth() + 1);
      const recovery = collection
        ? await this.billingLifecycleService.openRecoveryCollection(actor, subscription.id, collection.obligationIds, collection.recoveryQuote)
        : await this.billingLifecycleService.openPastDueRecovery(
        {
          actor,
          subscriptionId: subscription.id,
          planId: plan.id,
          periodStart: periodStart.toISOString().slice(0, 10),
          periodEnd: recoverySnapshot?.obligation.periodEnd ?? periodEnd.toISOString().slice(0, 10),
          amountAgorot: pricing.finalAmountAgorot,
          amountBeforeVatAgorot: pricing.amountBeforeVatAgorot,
          vatAmountAgorot: pricing.vatAmountAgorot,
          currency: pricing.currency,
        },
        BillingChargeMode.LOW_PROFILE_HOSTED,
      );
      // The existing blocking attempt may already be CAPTURED (money taken,
      // post-capture work pending). Never open another hosted payment for it:
      // the customer would be charged twice for one period. Its completion is
      // resumed from persisted state (duplicate webhook / renewal), not here.
      if (recovery.attempt.status === BillingAttemptStatus.CAPTURED) {
        throw new ConflictException(
          'A payment for this billing period was already received and is being finalized. Please try again shortly.',
        );
      }
      if (!recovery.created) {
        throw new ConflictException(
          'קיים תהליך תשלום קודם שטרם הסתיים. אין לבצע תשלום נוסף; יש לפנות לתמיכה אם ההמתנה נמשכת.',
        );
      }
      recoveryAttemptId = recovery.attempt.id;
    }

    // Fetch user profile for customer info (best-effort — optional fields).
    let cardcomResult: {
      lowProfileId: string;
      paymentUrl: string;
      rawResponse: Record<string, any>;
    };

    try {
      cardcomResult = await this.cardcomService.createLowProfileCheckout({
        subscriptionId: subscription.id,
        amountAgorot: pricing.finalAmountAgorot,
        planName: plan.name,
        operation: 'ChargeAndCreateToken',
        // Explicit intent so the webhook routes to the checkout/activation flow.
        returnValue: JSON.stringify({
          intent: 'CHECKOUT',
          firebaseId,
          planId: collection?.planId ?? plan.id,
          subscriptionId: subscription.id,
          billingAttemptId: recoveryAttemptId,
        }),
        customerEmail: payerProfile.email,
        customerName: payerProfile.fullName,
        customerPhone: payerProfile.phone,
        customerIdentityNumber: payerProfile.identityNumber,
        businessNumber: payerProfile.businessNumber,
      });
    } catch (err) {
      if (recoveryAttemptId != null && this.billingLifecycleService) {
        // Only explicit authentication rejection proves that no payable page was created.
        const definiteRejection = err instanceof CardcomApiError && [603, 605].includes(err.responseCode ?? -1);
        await this.billingLifecycleService.recordHostedCreationFailure(recoveryAttemptId, definiteRejection);
      }
      await this.billingEventService.logEvent({
        firebaseId,
        billingAttemptId: recoveryAttemptId,
        eventType: BillingEventType.PAYMENT_FAILED,
        subscriptionId: subscription.id,
        amountAgorot: pricing.finalAmountAgorot,
        currency: pricing.currency,
        metadata: {
          planId: plan.id,
          planSlug: plan.slug,
          cardcomError:
            err instanceof CardcomApiError
              ? {
                  message: err.message,
                  responseCode: err.responseCode,
                  cardcomDescription: err.cardcomDescription,
                }
              : { message: (err as Error)?.message ?? 'Unknown error' },
        },
      });

      this.logger.error(
        `CardCom LowProfile/Create failed for plan=${plan.slug} subscription=${
          subscription.id
        }: ${(err as Error)?.message}`,
      );
      throw new BadGatewayException(
        'Payment gateway unavailable. Please try again in a few minutes.',
      );
    }

    // Persist the exact hosted identity before exposing its URL to the browser.
    // If this write cannot be proven, the reserved attempt stays blocking: a
    // second LowProfile page must never be opened for the same debt.
    if (recoveryAttemptId != null && this.billingLifecycleService) {
      const stored = await this.billingLifecycleService.recordHostedCheckout(
        actor,
        recoveryAttemptId,
        cardcomResult.lowProfileId,
        cardcomResult.paymentUrl,
      );
      if (!stored.recorded && stored.reason !== 'ALREADY_SET') {
        this.logger.error(`Hosted checkout persistence failed for attempt #${recoveryAttemptId}: ${stored.reason}`);
        throw new BadGatewayException('Payment page could not be saved safely. Please try again later.');
      }
    }

    await this.billingEventService.logEvent({
      firebaseId,
      eventType: BillingEventType.CHECKOUT_CREATED,
      billingAttemptId: recoveryAttemptId,
      subscriptionId: subscription.id,
      amountAgorot: pricing.finalAmountAgorot,
      amountBeforeVatAgorot: pricing.amountBeforeVatAgorot,
      vatAmountAgorot: pricing.vatAmountAgorot,
      currency: pricing.currency,
      metadata: {
        planId: plan.id,
        planSlug: plan.slug,
        pricingExplanation: pricing.explanation,
        cardcomLowProfileId: cardcomResult.lowProfileId,
      },
    });

    this.logger.log(
      `Checkout ready: plan=${plan.slug} subscription=${subscription.id} ` +
        `billingBusinessType=${'billingBusinessType' in pricing ? pricing.billingBusinessType : 'FROZEN_DEBT'} ` +
        `amount=${pricing.finalAmountAgorot} agorot lowProfileId=${cardcomResult.lowProfileId}`,
    );

    return {
      paymentUrl: cardcomResult.paymentUrl,
      ...(recoveryAttemptId != null ? { lowProfileId: cardcomResult.lowProfileId } : {}),
      finalAmountAgorot: pricing.finalAmountAgorot,
      currency: pricing.currency,
    };
  }

  /**
   * Reuses the canonical initial-purchase checkout after a customer leaves
   * CardCom. The provider lookup is read-only: uncertain/pending state returns
   * the same durable URL, capture never opens another page, and only a
   * provider-proven final decline permits the caller to reserve a replacement.
   */
  private async resumeInitialHostedCheckout(
    actor: BillingMutationActorContext,
    subscriptionId: number,
    active: BillingAttempt,
  ): Promise<{
    paymentUrl?: string;
    lowProfileId?: string;
    finalAmountAgorot: number;
    currency: string;
    status: 'REDIRECT' | 'PROCESSING' | 'COMPLETED';
  } | null> {
    const finalAmountAgorot = active.amountAgorot;
    const currency = active.currency;
    if (!this.billingLifecycleService) {
      throw new ConflictException('Canonical billing purchase is not configured');
    }
    if (active.status === BillingAttemptStatus.COMPLETED) {
      return { status: 'COMPLETED', finalAmountAgorot, currency };
    }
    if (active.status === BillingAttemptStatus.CAPTURED) {
      return { status: 'PROCESSING', finalAmountAgorot, currency };
    }
    if (!active.cardcomLowProfileId || !this.isSafeHostedPaymentUrl(active.hostedPaymentUrl)) {
      throw new ConflictException({
        code: 'BILLING_CHECKOUT_REQUIRES_REVIEW',
        message: 'לא ניתן להמשיך כרגע את עמוד התשלום הקיים. יש לפנות לתמיכה.',
      });
    }

    const inspected = await this.billingLifecycleService.inspectHostedCheckout(
      actor,
      active.id,
      subscriptionId,
    );
    const current = inspected.attempt as BillingAttempt;
    if (current.status === BillingAttemptStatus.COMPLETED) {
      return { status: 'COMPLETED', finalAmountAgorot, currency };
    }
    if (current.status === BillingAttemptStatus.CAPTURED ||
      (inspected.kind === 'APPLIED' && inspected.outcome.kind === 'CAPTURED')) {
      return { status: 'PROCESSING', finalAmountAgorot, currency };
    }
    if ([BillingAttemptStatus.DECLINED, BillingAttemptStatus.CANCELED].includes(current.status) ||
      (inspected.kind === 'APPLIED' && inspected.outcome.kind === 'DECLINED')) {
      return null;
    }
    if (!current.cardcomLowProfileId || !this.isSafeHostedPaymentUrl(current.hostedPaymentUrl)) {
      throw new ConflictException({
        code: 'BILLING_CHECKOUT_REQUIRES_REVIEW',
        message: 'לא ניתן להמשיך כרגע את עמוד התשלום הקיים. יש לפנות לתמיכה.',
      });
    }
    return {
      status: 'REDIRECT',
      paymentUrl: current.hostedPaymentUrl!,
      lowProfileId: current.cardcomLowProfileId,
      finalAmountAgorot,
      currency,
    };
  }

  /**
   * Resolves one server-owned hosted checkout after the browser returns from
   * CardCom. Provider inspection is read-only and completion is the existing
   * idempotent hosted path; this method never creates a checkout or submits a
   * charge. When no LowProfile id is supplied (refresh/new login), the active
   * canonical attempt is recovered from the obligation pointer.
   */
  async getCheckoutResolution(
    actor: BillingMutationActorContext,
    lowProfileId?: string,
  ): Promise<{
    status: 'NONE' | 'PENDING' | 'COMPLETED' | 'DECLINED' | 'REVIEW';
    flow: 'PLANS' | 'RECOVERY';
    lowProfileId: string | null;
  }> {
    assertBillingOwnerMutation(actor);
    if (!this.billingLifecycleService || !this.hostedCompletion) {
      throw new ConflictException('Checkout resolution is not configured');
    }
    const subscription = await this.subscriptionRepo.findOne({
      where: { firebaseId: actor.subjectFirebaseId },
    });
    if (!subscription) throw new NotFoundException('Subscription not found');

    const matches = await this.findHostedCheckoutAttempts(
      subscription.id,
      actor.subjectFirebaseId,
      lowProfileId,
    );
    if (matches.length === 0) {
      return { status: 'NONE', flow: 'PLANS', lowProfileId: null };
    }
    if (matches.length !== 1) {
      return { status: 'REVIEW', flow: 'PLANS', lowProfileId: null };
    }

    let current = matches[0];
    const flow = current.trigger === BillingAttemptTrigger.RECOVERY ? 'RECOVERY' : 'PLANS';
    const inspectable = [
      BillingAttemptStatus.CREATED,
      BillingAttemptStatus.AWAITING_CUSTOMER,
      BillingAttemptStatus.PROCESSING,
      BillingAttemptStatus.UNKNOWN,
      BillingAttemptStatus.MANUAL_REVIEW,
    ].includes(current.status);

    if (inspectable && current.cardcomLowProfileId) {
      const inspected = await this.billingLifecycleService.inspectHostedCheckout(
        actor,
        current.id,
        subscription.id,
      );
      current = inspected.attempt as BillingAttempt;
    }

    if (current.status === BillingAttemptStatus.CAPTURED) {
      try {
        await this.hostedCompletion.completeCapturedHostedAttempt({
          firebaseId: actor.subjectFirebaseId,
          subscriptionId: subscription.id,
          billingAttemptId: current.id,
        });
      } catch (error) {
        this.logger.warn(
          `Checkout resolution completion remains pending for attempt #${current.id}: ${(error as Error)?.message ?? error}`,
        );
      }
      current = (await this.subscriptionRepo.manager.findOne(BillingAttempt, {
        where: { id: current.id },
      })) ?? current;
    }

    if (current.status === BillingAttemptStatus.COMPLETED) {
      return { status: 'COMPLETED', flow, lowProfileId: current.cardcomLowProfileId };
    }
    if ([BillingAttemptStatus.DECLINED, BillingAttemptStatus.CANCELED, BillingAttemptStatus.EXPIRED].includes(current.status)) {
      return { status: 'DECLINED', flow, lowProfileId: current.cardcomLowProfileId };
    }
    if (current.status === BillingAttemptStatus.MANUAL_REVIEW || !current.cardcomLowProfileId) {
      return { status: 'REVIEW', flow, lowProfileId: current.cardcomLowProfileId };
    }
    return { status: 'PENDING', flow, lowProfileId: current.cardcomLowProfileId };
  }

  private async findHostedCheckoutAttempts(
    subscriptionId: number,
    firebaseId: string,
    lowProfileId?: string,
  ): Promise<BillingAttempt[]> {
    const query = this.subscriptionRepo.manager
      .getRepository(BillingAttempt)
      .createQueryBuilder('attempt')
      .innerJoinAndSelect('attempt.obligation', 'obligation')
      .where('obligation.subscription_id = :subscriptionId', { subscriptionId })
      .andWhere('obligation.firebase_id_snapshot = :firebaseId', { firebaseId })
      .andWhere('attempt.operation = :operation', { operation: 'CHARGE' })
      .andWhere('attempt.charge_mode = :chargeMode', { chargeMode: BillingChargeMode.LOW_PROFILE_HOSTED })
      .andWhere('attempt.trigger IN (:...triggers)', {
        triggers: [BillingAttemptTrigger.CHECKOUT, BillingAttemptTrigger.RECOVERY],
      })
      .orderBy('attempt.created_at', 'DESC');

    if (lowProfileId) {
      query.andWhere('attempt.cardcom_low_profile_id = :lowProfileId', { lowProfileId });
    } else {
      query
        .andWhere('obligation.active_attempt_id = attempt.id')
        .andWhere('attempt.status IN (:...statuses)', {
          statuses: [
            BillingAttemptStatus.CREATED,
            BillingAttemptStatus.AWAITING_CUSTOMER,
            BillingAttemptStatus.PROCESSING,
            BillingAttemptStatus.UNKNOWN,
            BillingAttemptStatus.CAPTURED,
            BillingAttemptStatus.MANUAL_REVIEW,
          ],
        });
    }
    return query.getMany();
  }

  private async pendingHostedCheckout(subscriptionId: number, firebaseId: string) {
    const attempts = await this.findHostedCheckoutAttempts(subscriptionId, firebaseId);
    if (attempts.length === 0) return null;
    if (attempts.length !== 1) return { status: 'REVIEW' as const, flow: 'PLANS' as const };
    const attempt = attempts[0];
    return {
      status: attempt.status === BillingAttemptStatus.MANUAL_REVIEW ? 'REVIEW' as const : 'PENDING' as const,
      flow: attempt.trigger === BillingAttemptTrigger.RECOVERY ? 'RECOVERY' as const : 'PLANS' as const,
    };
  }

  async continueRecoveryCheckout(actor: BillingMutationActorContext): Promise<{
    status: 'REDIRECT' | 'PROCESSING' | 'COMPLETED';
    paymentUrl?: string;
  }> {
    assertBillingOwnerMutation(actor);
    if (!this.debtService || !this.billingLifecycleService) {
      throw new ConflictException('Billing recovery is not configured');
    }
    const subscription = await this.subscriptionRepo.findOne({
      where: { firebaseId: actor.subjectFirebaseId },
    });
    if (!subscription || ![SubscriptionStatus.PAST_DUE, SubscriptionStatus.CANCELED].includes(subscription.status)) {
      throw new ConflictException('No outstanding recovery payment');
    }
    const active = await this.debtService.findPendingRecoveryAttempt(actor, subscription.id);
    if (!active) return this.openFreshRecoveryCheckout(actor);
    if (active.status === BillingAttemptStatus.COMPLETED) return { status: 'COMPLETED' };
    if (active.status === BillingAttemptStatus.CAPTURED) return { status: 'PROCESSING' };
    if (!active.cardcomLowProfileId || !this.isSafeHostedPaymentUrl(active.hostedPaymentUrl)) {
      throw new ConflictException('The existing payment page requires support review');
    }

    const inspected = await this.billingLifecycleService.inspectHostedCheckout(
      actor,
      active.id,
      subscription.id,
    );
    const current = inspected.attempt as BillingAttempt;
    if (current.status === BillingAttemptStatus.COMPLETED) return { status: 'COMPLETED' };
    if (current.status === BillingAttemptStatus.CAPTURED ||
      (inspected.kind === 'APPLIED' && inspected.outcome.kind === 'CAPTURED')) {
      return { status: 'PROCESSING' };
    }
    if ([BillingAttemptStatus.DECLINED, BillingAttemptStatus.CANCELED].includes(current.status) ||
      (inspected.kind === 'APPLIED' && inspected.outcome.kind === 'DECLINED')) {
      return this.openFreshRecoveryCheckout(actor);
    }
    if (!this.isSafeHostedPaymentUrl(current.hostedPaymentUrl)) {
      throw new ConflictException('The existing payment page requires support review');
    }
    return { status: 'REDIRECT', paymentUrl: current.hostedPaymentUrl! };
  }

  private async openFreshRecoveryCheckout(actor: BillingMutationActorContext): Promise<{
    status: 'REDIRECT'; paymentUrl: string;
  }> {
    const subscription = await this.subscriptionRepo.findOne({ where: { firebaseId: actor.subjectFirebaseId } });
    if (!subscription || !this.debtService) throw new ConflictException('No outstanding recovery payment');
    const preview = await this.debtService.preview(actor, subscription.id);
    const checkout = await this.createCheckout(actor, {
      planId: preview.planId,
      recoveryOnly: true,
      recoveryQuote: preview.recoveryQuote,
    });
    if (!checkout.paymentUrl || !this.isSafeHostedPaymentUrl(checkout.paymentUrl)) {
      throw new BadGatewayException('Payment gateway returned an invalid payment page');
    }
    return { status: 'REDIRECT', paymentUrl: checkout.paymentUrl };
  }

  private isSafeHostedPaymentUrl(value: string | null | undefined): boolean {
    if (!value) return false;
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && url.hostname === 'secure.cardcom.solutions';
    } catch { return false; }
  }

  // ─── Referral-plan upgrade (customer-facing, scoped) ─────────────────────────

  async cancelScheduledPlanChange(actor: BillingMutationActorContext, expectedEventId: number) {
    if (!this.planChangeService) throw new ConflictException('Plan change is unavailable');
    return this.planChangeService.cancel(actor, expectedEventId);
  }

  async cancelSubscription(actor: BillingMutationActorContext, dto: CancelSubscriptionDto) {
    if (!this.cancellationService) throw new ConflictException('Cancellation is unavailable');
    return this.cancellationService.request(actor, dto);
  }

  async withdrawSubscriptionCancellation(actor: BillingMutationActorContext, expectedEventId: number) {
    if (!this.cancellationService) throw new ConflictException('Cancellation is unavailable');
    return this.cancellationService.withdraw(actor, expectedEventId);
  }

  // ─── Change payment method ─────────────────────────────────────────────────

  /**
   * Starts the "replace saved card" flow: creates a CardCom LowProfile with
   * Operation=CreateTokenOnly (J2 validation) so a NEW token is created WITHOUT
   * charging the customer. Returns the hosted-page URL to redirect to.
   *
   * This flow ONLY replaces the stored payment token. It never charges, retries
   * a failed payment, activates/renews the subscription, generates a receipt, or
   * modifies billing periods — those are separate, explicit actions.
   *
   * Allowed for ACTIVE, PAST_DUE, TRIAL, and TRIAL_EXPIRED subscriptions —
   * TRIAL/TRIAL_EXPIRED are included so a card can be attached (or replaced)
   * ahead of/at trial expiry without an immediate charge, e.g. the referral
   * signup's "free trial without a card, forced entry after 30 days" flow.
   * Blocked only for CANCELED (no active or about-to-need billing relationship).
   *
   * The payment_method row is updated later, exclusively via the CardCom webhook
   * (CHANGE_PM branch), mirroring how checkout activation works.
   *
   * Returns BOTH presentation channels of the SAME LowProfile deal:
   *   paymentUrl   — hosted-page redirect (legacy flow + Open Fields fallback).
   *   lowProfileId — used by the frontend to init CardCom Open Fields iframes.
   */
  async changePaymentMethod(
    actor: BillingMutationActorContext,
  ): Promise<{ paymentUrl: string; lowProfileId: string }> {
    assertBillingOwnerMutation(actor);
    const firebaseId = actor.subjectFirebaseId;
    const subscription = await this.subscriptionRepo.findOne({
      where: { firebaseId },
    });

    if (!subscription) {
      throw new BadRequestException('לא נמצא מנוי עבור המשתמש.');
    }

    if (subscription.billingAccessMode === BillingAccessMode.COMPLIMENTARY_FULL) {
      throw new BadRequestException(
        'This account has full access without payment and does not require a payment method.',
      );
    }

    const allowedStatuses: SubscriptionStatus[] = [
      SubscriptionStatus.ACTIVE,
      SubscriptionStatus.PAST_DUE,
      SubscriptionStatus.TRIAL,
      SubscriptionStatus.TRIAL_EXPIRED,
    ];
    if (!allowedStatuses.includes(subscription.status)) {
      throw new BadRequestException(
        'ניתן להחליף אמצעי תשלום רק כאשר המנוי פעיל, בתקופת ניסיון, או בפיגור תשלום.',
      );
    }

    // Fetch user profile for customer info (best-effort — optional fields).
    const user = await this.userRepo
      .findOne({ where: { firebaseId } })
      .catch(() => null);

    assertCardcomQaCustomer(user?.email);

    let cardcomResult: {
      lowProfileId: string;
      paymentUrl: string;
      rawResponse: Record<string, any>;
    };

    try {
      cardcomResult = await this.cardcomService.createLowProfileCheckout({
        subscriptionId: subscription.id,
        // Nominal amount required by the schema. With Operation=CreateTokenOnly
        // and J2 validation this is NEVER charged — it only satisfies the field.
        amountAgorot: BillingService.CHANGE_PM_NOMINAL_AGOROT,
        planName: 'עדכון אמצעי תשלום',
        operation: 'CreateTokenOnly',
        jValidateType: 2,
        // CHANGE_PM intent has no planId — the webhook must not touch the plan.
        returnValue: JSON.stringify({
          intent: 'CHANGE_PM',
          firebaseId,
          subscriptionId: subscription.id,
        }),
        customerEmail: user?.email ?? null,
        customerName: user?.fName
          ? `${user.fName} ${user.lName ?? ''}`.trim()
          : null,
        customerPhone: user?.phone ?? null,
      });
    } catch (err) {
      await this.billingEventService.logEvent({
        firebaseId,
        eventType: BillingEventType.PAYMENT_METHOD_UPDATE_FAILED,
        subscriptionId: subscription.id,
        metadata: {
          stage: 'lowprofile_create',
          cardcomError:
            err instanceof CardcomApiError
              ? {
                  message: err.message,
                  responseCode: err.responseCode,
                  cardcomDescription: err.cardcomDescription,
                }
              : { message: (err as Error)?.message ?? 'Unknown error' },
        },
      });

      this.logger.error(
        `CardCom CreateTokenOnly failed for subscription=${subscription.id}: ${
          (err as Error)?.message
        }`,
      );
      throw new BadGatewayException(
        'Payment gateway unavailable. Please try again in a few minutes.',
      );
    }

    await this.billingEventService.logEvent({
      firebaseId,
      eventType: BillingEventType.PAYMENT_METHOD_UPDATE_REQUESTED,
      subscriptionId: subscription.id,
      metadata: {
        cardcomLowProfileId: cardcomResult.lowProfileId,
      },
    });

    this.logger.log(
      `Change-payment-method ready: subscription=${subscription.id} ` +
        `lowProfileId=${cardcomResult.lowProfileId}`,
    );

    return {
      paymentUrl: cardcomResult.paymentUrl,
      lowProfileId: cardcomResult.lowProfileId,
    };
  }

  // ─── Change-payment-method status (per-attempt) ──────────────────────────────

  /**
   * How long an attempt may sit with no terminal outcome before the status
   * endpoint stops waiting for CardCom's webhook and pulls the result itself.
   * Long enough that the webhook wins the race in every healthy environment.
   */
  private static readonly CHANGE_PM_RECONCILE_AFTER_MS = 20_000;

  /**
   * Terminal state of ONE change-payment-method attempt, addressed by its
   * LowProfileId. Replaces "latest payment-method event for this user", which
   * could not tell two attempts apart and could report a stale outcome as if it
   * belonged to the attempt currently on screen.
   *
   * Completion is decided from TWO independent signals, because neither alone
   * is trustworthy:
   *
   *   1. A PAYMENT_METHOD_UPDATED/_FAILED event carrying this LowProfileId.
   *      Precise, but written through the best-effort BillingEventService — a
   *      swallowed insert error would strand a genuinely-updated card as
   *      "pending" forever.
   *   2. `payment_method.updatedAt` being at/after the attempt started. This is
   *      the authoritative state change: the row the renewal charge will
   *      actually use. It cannot report success unless the card really was
   *      written.
   *
   * Either one is sufficient for SUCCESS. Signal 2 is what makes the dialog
   * immune to a lost audit-log write.
   *
   * When neither has landed and the attempt is older than
   * CHANGE_PM_RECONCILE_AFTER_MS, this triggers the idempotent reconciliation
   * fallback and re-reads. That makes the frontend's polling the driver of
   * recovery — no cron required, and nothing runs for users who are not waiting.
   */
  async getChangePaymentMethodStatus(
    firebaseId: string,
    lowProfileId: string,
  ): Promise<{
    lowProfileId: string;
    status: 'PENDING' | 'SUCCESS' | 'FAILED';
    last4: string | null;
    brand: string | null;
    failureReason: string | null;
    reconciled: boolean;
  }> {
    const request =
      await this.billingEventService.findPaymentMethodUpdateRequest(
        firebaseId,
        lowProfileId,
      );

    // Unknown to us, or not this user's attempt — never leak which it was.
    if (!request) {
      throw new NotFoundException('Change-payment-method attempt not found');
    }

    const firstPass = await this.resolveChangePaymentMethodOutcome(
      firebaseId,
      lowProfileId,
      request.subscriptionId,
      request.createdAt,
    );
    if (firstPass.status !== 'PENDING') {
      return { lowProfileId, ...firstPass, reconciled: false };
    }

    const waitedMs = Date.now() - new Date(request.createdAt).getTime();
    if (waitedMs < BillingService.CHANGE_PM_RECONCILE_AFTER_MS) {
      return { lowProfileId, ...firstPass, reconciled: false };
    }

    this.logger.warn(
      `No webhook for lowProfileId=${lowProfileId} after ${Math.round(
        waitedMs / 1000,
      )}s — ` +
        `reconciling from GetLpResult. If this recurs in development, check that ` +
        `CARDCOM_WEBHOOK_BASE_URL points at the live ngrok URL.`,
    );

    const outcome =
      await this.cardcomWebhookService.reconcileChangePaymentMethod(
        lowProfileId,
        firebaseId,
      );

    // UNVERIFIABLE = CardCom unreachable or result not yet conclusive. Stay
    // PENDING so the next poll retries rather than failing a live attempt.
    if (outcome === 'UNVERIFIABLE') {
      return { lowProfileId, ...firstPass, reconciled: false };
    }

    const secondPass = await this.resolveChangePaymentMethodOutcome(
      firebaseId,
      lowProfileId,
      request.subscriptionId,
      request.createdAt,
    );
    return { lowProfileId, ...secondPass, reconciled: true };
  }

  /** Reads both completion signals for one attempt. No side effects. */
  private async resolveChangePaymentMethodOutcome(
    firebaseId: string,
    lowProfileId: string,
    subscriptionId: number | null,
    requestedAt: Date,
  ): Promise<{
    status: 'PENDING' | 'SUCCESS' | 'FAILED';
    last4: string | null;
    brand: string | null;
    failureReason: string | null;
  }> {
    const event = await this.billingEventService.findPaymentMethodUpdateOutcome(
      firebaseId,
      lowProfileId,
    );

    if (event?.eventType === BillingEventType.PAYMENT_METHOD_UPDATED) {
      return {
        status: 'SUCCESS',
        last4: (event.metadata?.last4 as string) ?? null,
        brand: (event.metadata?.brand as string) ?? null,
        failureReason: null,
      };
    }

    if (event?.eventType === BillingEventType.PAYMENT_METHOD_UPDATE_FAILED) {
      return {
        status: 'FAILED',
        last4: null,
        brand: null,
        failureReason: (event.metadata?.reason as string) ?? null,
      };
    }

    // No event. Fall back to the authoritative row: if the linked card was
    // written at/after this attempt began, the update happened regardless of
    // whether the audit event survived.
    if (subscriptionId != null) {
      const subscription = await this.subscriptionRepo.findOne({
        where: { id: subscriptionId, firebaseId },
      });
      if (subscription?.paymentMethodId != null) {
        const paymentMethod = await this.paymentMethodRepo.findOne({
          where: { id: subscription.paymentMethodId },
        });
        // Second-granularity DATETIME columns can round a write down to just
        // under the request timestamp; a small tolerance avoids reporting a
        // completed update as pending.
        const toleranceMs = 1000;
        if (
          paymentMethod &&
          paymentMethod.updatedAt.getTime() + toleranceMs >=
            new Date(requestedAt).getTime()
        ) {
          this.logger.warn(
            `Change-payment-method for lowProfileId=${lowProfileId} resolved from ` +
              `payment_method.updatedAt — no PAYMENT_METHOD_UPDATED event was found. ` +
              `The card WAS replaced; the audit event is missing.`,
          );
          return {
            status: 'SUCCESS',
            last4: paymentMethod.last4,
            brand: paymentMethod.cardBrand,
            failureReason: null,
          };
        }
      }
    }

    return { status: 'PENDING', last4: null, brand: null, failureReason: null };
  }

  // ─── Receipt retry ───────────────────────────────────────────────────────────

  /**
   * Re-sends the receipt email for an existing PAYMENT_SUCCESS billing event.
   * Validates that the authenticated user owns the event and that a receipt
   * document has already been created, then delegates to BillingReceiptService.
   * Refuses to create a new document — for that use generateMissingReceipt().
   */
  async resendReceiptEmail(
    firebaseId: string,
    eventId: number,
  ): Promise<{ sent: boolean; error?: string }> {
    const event = await this.billingEventService.findPaymentEventById(eventId);

    if (!event || event.firebaseId !== firebaseId) {
      throw new NotFoundException('Payment event not found');
    }

    if (event.eventType !== BillingEventType.PAYMENT_SUCCESS) {
      throw new BadRequestException(
        'Only PAYMENT_SUCCESS events have receipt emails',
      );
    }

    if (!event.receiptDocId) {
      throw new BadRequestException(
        'Receipt document not yet created for this payment event. ' +
          'Wait for the webhook to complete or contact support.',
      );
    }

    const issuer = await this.billingIssuerConfigService.getKeepintaxIssuer();
    return this.billingReceiptService.sendReceiptEmailForPaymentEvent(
      eventId,
      issuer.issuerName,
      { manual: true, actor: firebaseId },
    );
  }

  /**
   * Generates a missing receipt for a PAYMENT_SUCCESS event (INVOICE_FAILED case).
   * Idempotent: if a receipt already exists, skips creation and resends the email.
   * Never creates a duplicate document.
   */
  async generateMissingReceipt(
    firebaseId: string,
    eventId: number,
  ): Promise<{ created: boolean; sent: boolean; error?: string }> {
    const event = await this.billingEventService.findPaymentEventById(eventId);

    if (!event || event.firebaseId !== firebaseId) {
      throw new NotFoundException('Payment event not found');
    }

    if (event.eventType !== BillingEventType.PAYMENT_SUCCESS) {
      throw new BadRequestException(
        'Only PAYMENT_SUCCESS events can have receipts generated',
      );
    }

    const issuer = await this.billingIssuerConfigService.getKeepintaxIssuer();

    // Idempotent: receipt already exists — skip creation, only resend email.
    if (event.receiptDocId != null) {
      this.logger.log(
        `generateMissingReceipt: receipt already exists (receiptDocId=${event.receiptDocId}), skipping creation`,
      );
      const emailResult =
        await this.billingReceiptService.sendReceiptEmailForPaymentEvent(
          eventId,
          issuer.issuerName,
        );
      return {
        created: false,
        sent: emailResult.sent,
        error: emailResult.error,
      };
    }

    if (!event.subscriptionId) {
      throw new BadRequestException(
        'Payment event has no associated subscription',
      );
    }

    // Canonical VAT breakdown from CHECKOUT_CREATED — never recalculate.
    const breakdown = await this.billingEventService.findCheckoutBreakdown(
      event.subscriptionId,
    );
    if (!breakdown) {
      throw new BadRequestException(
        'Cannot regenerate receipt: VAT breakdown not found. Please contact support.',
      );
    }

    const subscription = await this.subscriptionRepo.findOne({
      where: { id: event.subscriptionId },
    });
    if (!subscription) {
      throw new NotFoundException('Subscription not found');
    }

    if (!subscription.planId) {
      throw new BadRequestException(
        'Subscription has no plan — cannot generate receipt',
      );
    }

    const plan = await this.planRepo.findOne({
      where: { id: subscription.planId },
    });
    if (!plan) {
      throw new NotFoundException('Subscription plan not found');
    }

    const periodStart = subscription.currentPeriodStart ?? new Date();
    const periodEnd = subscription.currentPeriodEnd ?? new Date();

    const receipt = await this.billingReceiptService.createReceiptForPayment(
      issuer,
      {
        firebaseId,
        subscriptionId: event.subscriptionId,
        amountBeforeVatAgorot: breakdown.amountBeforeVatAgorot,
        vatAmountAgorot: breakdown.vatAmountAgorot,
        amountIncludingVatAgorot: breakdown.amountIncludingVatAgorot,
        planName: plan.name,
        periodStart,
        periodEnd,
        cardcomDealNumber: event.cardcomDealNumber,
      },
    );

    // Link receipt to the PAYMENT_SUCCESS event — idempotency anchor for subsequent retries.
    await this.billingEventService.updatePaymentEventWithReceipt(
      eventId,
      receipt.receiptDocId,
    );

    // Generate PDFs and upload to Firebase.
    await this.billingReceiptService.finalizeBillingReceiptPdfs(
      receipt.receiptDocId,
      issuer,
      firebaseId,
    );

    // Send receipt email.
    const emailResult =
      await this.billingReceiptService.sendReceiptEmailForPaymentEvent(
        eventId,
        issuer.issuerName,
      );

    this.logger.log(
      `generateMissingReceipt: receipt created and sent: receiptDocId=${receipt.receiptDocId} eventId=${eventId}`,
    );

    return { created: true, sent: emailResult.sent, error: emailResult.error };
  }

  // ─── Payment history ───────────────────────────────────────────────────────

  /**
   * Returns the authenticated user's payment history for the read-only
   * "My Subscription" tab. Reuses BillingEventService for the ledger rows and
   * resolves plan names from the planId stored on each event's metadata.
   */
  async getUserPaymentHistory(
    firebaseId: string,
  ): Promise<PaymentHistoryRow[]> {
    const events = await this.billingEventService.findUserPaymentHistory(
      firebaseId,
    );
    if (events.length === 0) return [];

    // Plan resolution strategy, most reliable first:
    //   1. event.metadata.planId — the plan charged at the time of the event.
    //      Set on every checkout-driven PAYMENT_SUCCESS, and stays historically
    //      correct even after the user later changes plans.
    //   2. Fallback: the plan of the event's subscription. RENEWAL_SUCCESS and
    //      PAYMENT_FAILED never carry planId in metadata, and some legacy
    //      PAYMENT_SUCCESS rows predate it. Only resolves while the subscription
    //      still exists — deleted subscriptions fall through to null ("—").
    const planIds = new Set<number>();
    const subscriptionIds = new Set<number>();
    for (const event of events) {
      const planId = event.metadata?.planId;
      if (typeof planId === 'number') planIds.add(planId);
      if (event.subscriptionId != null)
        subscriptionIds.add(event.subscriptionId);
    }

    // subscriptionId → planId, for events lacking metadata.planId.
    const subscriptionPlanId = new Map<number, number>();
    if (subscriptionIds.size > 0) {
      const subs = await this.subscriptionRepo.find({
        where: { id: In([...subscriptionIds]) },
        select: ['id', 'planId'],
      });
      for (const sub of subs) {
        if (sub.planId != null) {
          subscriptionPlanId.set(sub.id, sub.planId);
          planIds.add(sub.planId);
        }
      }
    }

    const planNameById = new Map<number, string>();
    if (planIds.size > 0) {
      const plans = await this.planRepo.find({
        where: { id: In([...planIds]) }, withDeleted: true,
      });
      for (const plan of plans) planNameById.set(plan.id, plan.name);
    }

    // Truthful receipt availability: a receipt is only downloadable when its
    // Documents row exists AND has a file path. receiptDocId alone is unreliable —
    // rows can reference deleted or never-finalized documents. Resolved via
    // DocumentsService so no new Firebase/document logic is introduced here.
    const receiptDocIds = events
      .map((e) => e.receiptDocId)
      .filter((id): id is number => id != null);
    const downloadableReceiptIds =
      await this.documentsService.findDownloadableBillingReceiptDocIds(
        receiptDocIds,
      );

    const successTypes: BillingEventType[] = [
      BillingEventType.REFUND_SUCCESS,
      BillingEventType.PAYMENT_SUCCESS,
      BillingEventType.RENEWAL_SUCCESS,
    ];

    return events.map((event): PaymentHistoryRow => {
      const planId =
        typeof event.metadata?.planId === 'number'
          ? event.metadata.planId
          : event.subscriptionId != null
          ? subscriptionPlanId.get(event.subscriptionId) ?? null
          : null;
      return {
        eventId: event.id,
        date: event.createdAt,
        planName: planId != null ? planNameById.get(planId) ?? null : null,
        amountAgorot: event.amountAgorot,
        currency: event.currency,
        status: successTypes.includes(event.eventType) ? 'SUCCESS' : 'FAILED',
        receiptDocId: event.receiptDocId,
        receiptAvailable:
          event.receiptDocId != null &&
          downloadableReceiptIds.has(event.receiptDocId),
        canRetry: RETRYABLE_EVENT_TYPES.includes(event.eventType),
      };
    });
  }

  /**
   * Returns the receipt PDF for a payment event the authenticated user owns.
   * Verifies ownership, then reuses DocumentsService.getBillingReceiptPdf —
   * no new Firebase download logic is introduced here.
   */
  async getPaymentReceiptPdf(
    firebaseId: string,
    eventId: number,
  ): Promise<{
    buffer: Buffer;
    docType: string;
    docNumber: string;
    generalDocIndex: string;
  }> {
    const event = await this.billingEventService.findPaymentEventById(eventId);

    if (!event || event.firebaseId !== firebaseId) {
      throw new NotFoundException('Payment event not found');
    }

    if (!event.receiptDocId) {
      throw new NotFoundException('לא קיים מסמך עבור תשלום זה');
    }

    // Verify the document exists AND has a downloadable file BEFORE downloading,
    // so a missing/incomplete receipt returns a clean 404 rather than letting an
    // EntityNotFoundError bubble up as a 500. No exceptions used for control flow.
    const downloadable =
      await this.documentsService.isBillingReceiptDownloadable(
        event.receiptDocId,
      );
    if (!downloadable) {
      throw new NotFoundException('לא קיים מסמך עבור תשלום זה');
    }

    const receipt = await this.documentsService.getBillingReceiptPdf(
      event.receiptDocId,
    );

    return {
      buffer: receipt.buffer,
      docType: receipt.docType,
      docNumber: receipt.docNumber,
      generalDocIndex: receipt.generalDocIndex,
    };
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────────

  private async buildBillingStateResponse(
    subscription: Subscription,
    plan: SubscriptionPlan | null,
    firebaseId: string,
    isDelegatedAccess = false,
    isAdminImpersonation = false,
    checkoutLowProfileId?: string,
  ) {
    // Ordinary callers (ensureTrialSubscription, provisionExpiredSubscription,
    // and direct client access) never pass either override. Only a verified
    // delegation or admin impersonation unlocks every returned module.
    const modulesAccess = this.subscriptionAccessService.resolveModulesAccess(
      subscription,
      plan,
      isDelegatedAccess,
      isAdminImpersonation,
    );

    const [
      billingPaymentResult,
      paymentMethodUpdateResult,
      billingBusinessType,
      paymentMethod,
      pendingCheckout,
    ] = await Promise.all([
      this.buildPaymentResultPayload(firebaseId, checkoutLowProfileId),
      this.buildPaymentMethodUpdateResultPayload(firebaseId),
      this.pricingService.resolveUserBillingBusinessType(firebaseId),
      subscription.paymentMethodId
        ? this.paymentMethodRepo.findOne({
            where: { id: subscription.paymentMethodId },
          })
        : Promise.resolve(null),
      isDelegatedAccess || isAdminImpersonation
        ? Promise.resolve(null)
        : this.pendingHostedCheckout(subscription.id, firebaseId),
    ]);

    // Monthly plan price effective for the user's billing business type, BEFORE
    // VAT — exactly the value stored in subscription_plan (price_monthly_agorot
    // for EXEMPT, licensed_dealer_price_monthly_agorot for LICENSED when set).
    // Resolved on the backend so the frontend never chooses between exempt/
    // licensed pricing, and never adds VAT for display. Any active discount is
    // reported separately in `discount` — it is NOT subtracted here.
    const monthly = plan ? this.pricingService.resolveMonthlyPrice(plan, subscription, billingBusinessType) : null;
    const effectiveMonthlyPriceBeforeVatAgorot = monthly?.baseAmountAgorot ?? null;
    // Custom is a final price; suppress the separate discount so the client cannot subtract it twice.
    const discount = monthly?.source === 'CUSTOM' ? null : this.pricingService.resolveSubscriptionDiscount(subscription);

    return {
      hasSubscription: true,
      billingBusinessType,
      effectiveMonthlyPriceBeforeVatAgorot,
      discount,
      isDelegatedAccess,
      isAdminImpersonation,
      // No cardholder-name column on payment_method — omitted by design (Phase 1).
      paymentMethod: paymentMethod
        ? {
            brand: paymentMethod.cardBrand,
            last4: paymentMethod.last4,
            expiryMonth: paymentMethod.cardExpiryMonth,
            expiryYear: paymentMethod.cardExpiryYear,
            createdAt: paymentMethod.createdAt,
            updatedAt: paymentMethod.updatedAt,
          }
        : null,
      subscription: {
        id: subscription.id,
        status: cancellationIsDue(subscription) ? SubscriptionStatus.CANCELED : subscription.status,
        billingAccessMode: subscription.billingAccessMode,
        trialStart: subscription.trialStart,
        trialEnd: subscription.trialEnd,
        currentPeriodStart: subscription.currentPeriodStart,
        currentPeriodEnd: subscription.currentPeriodEnd,
        nextBillingDate: subscription.nextBillingDate,
        gracePeriodEndsAt: subscription.gracePeriodEndsAt,
        canceledAt: subscription.canceledAt,
        createdAt: subscription.createdAt,
      },
      pendingPlanChange: this.planChangeService ? await this.planChangeService.pending(subscription.id) : null,
      pendingCancellation: this.cancellationService ? await this.cancellationService.pending(subscription) : null,
      openBankingEnrollment: this.openBankingEnrollment && [SubscriptionStatus.TRIAL, SubscriptionStatus.TRIAL_EXPIRED].includes(subscription.status)
        ? (await this.openBankingEnrollment.options(firebaseId)).enrollment : null,
      pendingCheckout,
      plan: plan
        ? {
            id: plan.id,
            slug: plan.slug,
            name: plan.name,
            priceMonthlyAgorot: plan.priceMonthlyAgorot,
            licensedDealerPriceMonthlyAgorot:
              plan.licensedDealerPriceMonthlyAgorot,
            currency: plan.currency,
            modules: plan.modules ?? [],
            features: plan.features,
            badge: plan.badge,
            notes: plan.notes,
            trialDays: plan.trialDays,
          }
        : null,
      access: {
        modulesAccess,
        isTrialActive:
          this.subscriptionAccessService.isTrialActive(subscription),
        isPaymentRequired:
          this.subscriptionAccessService.isPaymentRequired(subscription),
        paymentBlockReason:
          this.subscriptionAccessService.paymentBlockReason(subscription),
        isPastDue: subscription.status === SubscriptionStatus.PAST_DUE,
        gracePeriodActive:
          this.subscriptionAccessService.gracePeriodActive(subscription),
      },
      billingPaymentResult,
      // Latest outcome of a "replace saved card" flow (CreateTokenOnly). Lets the
      // frontend distinguish a change-payment-method return from a checkout return.
      paymentMethodUpdateResult,
    };
  }

  /**
   * Builds the latest CardCom payment/invoice outcome for the frontend's
   * post-return-from-CardCom UI (success / email-failed / invoice-failed /
   * failed / activation-failed / processing).
   *
   * Returns null when there is no PAYMENT_SUCCESS/PAYMENT_FAILED event AND no
   * failed webhook-processing attempt for this user — the frontend treats that
   * as "still processing" right after a redirect, bounded by its own timeout.
   *
   * ACTIVATION_FAILED covers the case where CardCom's charge was independently
   * verified (GetLpResult) but our own post-payment logic then failed — e.g.
   * subscription row not found, firebaseId mismatch, or a DB/transaction error
   * while activating. These are real charges that must never be reported to the
   * user as "payment failed" (see CardcomWebhookService.processVerifiedSuccess).
   * We surface the most recent of {payment event, failed webhook log} by time,
   * since a later successful retry should always take precedence over an older
   * failure.
   */
  private async buildPaymentResultPayload(firebaseId: string, checkoutLowProfileId?: string): Promise<{
    latestPaymentEventId: number | null;
    paymentStatus: 'SUCCESS' | 'FAILED' | 'ACTIVATION_FAILED';
    receiptDocId: number | null;
    receiptEmailSent: boolean | null;
    receiptEmail: string | null;
    receiptFailed: boolean;
    failureReason: string | null;
    createdAt: Date;
  } | null> {
    const attempt = checkoutLowProfileId ? await this.subscriptionRepo.manager.findOne(BillingAttempt, {
      where: { cardcomLowProfileId: checkoutLowProfileId,
        obligation: { subscription: { firebaseId } } },
    }) : null;
    // A return from an unknown checkout must never display an older success.
    if (checkoutLowProfileId && !attempt) return null;
    const event = attempt
      ? await this.billingEventService.findLatestPaymentResultEvent(firebaseId, attempt.id)
      : await this.billingEventService.findLatestPaymentResultEvent(firebaseId);
    const failedLog = await this.webhookLogRepo.findOne({
      where: { firebaseId, status: WebhookLogStatus.FAILED,
        ...(checkoutLowProfileId ? { cardcomLowProfileId: checkoutLowProfileId } : {}) },
      order: { createdAt: 'DESC' },
    });

    const eventTime = event?.createdAt?.getTime() ?? -Infinity;
    const failedLogTime = failedLog?.createdAt?.getTime() ?? -Infinity;

    if (failedLog && failedLogTime > eventTime) {
      return {
        latestPaymentEventId: null,
        paymentStatus: 'ACTIVATION_FAILED',
        receiptDocId: null,
        receiptEmailSent: null,
        receiptEmail: null,
        receiptFailed: false,
        failureReason: failedLog.errorMessage,
        createdAt: failedLog.createdAt,
      };
    }

    if (!event) return null;

    const isSuccess = event.eventType === BillingEventType.PAYMENT_SUCCESS;

    let receiptEmail: string | null = null;
    let receiptFailed = false;
    if (isSuccess) {
      const user = await this.userRepo.findOne({ where: { firebaseId } });
      receiptEmail = user?.email ?? null;
      if (event.receiptDocId == null && event.subscriptionId != null) {
        receiptFailed = await this.billingEventService.hasReceiptFailedAfter(
          event.subscriptionId,
          event.createdAt,
        );
      }
    }

    return {
      latestPaymentEventId: event.id,
      paymentStatus: isSuccess ? 'SUCCESS' : 'FAILED',
      receiptDocId: isSuccess ? event.receiptDocId : null,
      receiptEmailSent: isSuccess ? event.receiptEmailSent : null,
      receiptEmail,
      receiptFailed,
      failureReason: !isSuccess
        ? (event.metadata?.reason as string) ?? null
        : null,
      createdAt: event.createdAt,
    };
  }

  /**
   * Latest outcome of a change-payment-method flow, built from the most recent
   * PAYMENT_METHOD_UPDATED / PAYMENT_METHOD_UPDATE_FAILED event. Used by the
   * frontend to show a dedicated banner after the user returns from CardCom,
   * separate from the checkout payment banner. Returns null when the user has
   * never attempted to replace their card.
   */
  private async buildPaymentMethodUpdateResultPayload(
    firebaseId: string,
  ): Promise<{
    status: 'SUCCESS' | 'FAILED';
    last4: string | null;
    brand: string | null;
    failureReason: string | null;
    createdAt: Date;
  } | null> {
    const event =
      await this.billingEventService.findLatestPaymentMethodUpdateResultEvent(
        firebaseId,
      );
    if (!event) return null;

    const isSuccess =
      event.eventType === BillingEventType.PAYMENT_METHOD_UPDATED;

    return {
      status: isSuccess ? 'SUCCESS' : 'FAILED',
      last4: isSuccess ? (event.metadata?.last4 as string) ?? null : null,
      brand: isSuccess ? (event.metadata?.brand as string) ?? null : null,
      failureReason: !isSuccess
        ? (event.metadata?.reason as string) ?? null
        : null,
      createdAt: event.createdAt,
    };
  }

  /**
   * Evaluates and enforces subscription lifecycle transitions.
   * Persists any state changes and keeps legacy User fields in sync.
   * Evaluates and enforces subscription lifecycle transitions for a single
   * subscription, on access (e.g. when the user opens the billing page).
   * Returns the subscription with its current (possibly updated) status.
   *
   * Current rules:
   *   TRIAL + trialEnd < now → TRIAL_EXPIRED
   */
  private async enforceSubscriptionLifecycle(
    firebaseId: string,
    subscription: Subscription,
  ): Promise<Subscription> {
    if (
      subscription.status === SubscriptionStatus.TRIAL &&
      subscription.trialEnd !== null &&
      subscription.trialEnd < new Date()
    ) {
      await this.expireTrialSubscription(subscription);
    }

    return subscription;
  }

  /**
   * Daily lifecycle job: transitions every TRIAL subscription whose
   * trialEnd has passed to TRIAL_EXPIRED. Subscription.status/trialEnd is
   * the only input — no legacy User fields are read. Intended to be called
   * once a day (see AppService.handleDailyTask).
   */
  async expireOverdueTrials(): Promise<number> {
    const overdueTrials = await this.subscriptionRepo.find({
      where: {
        status: SubscriptionStatus.TRIAL,
        billingAccessMode: BillingAccessMode.STANDARD,
        trialEnd: LessThan(new Date()),
      },
    });

    let expiredCount = 0;
    for (const subscription of overdueTrials) {
      if (await this.expireTrialSubscription(subscription)) expiredCount++;
    }

    if (expiredCount > 0) {
      this.logger.log(`expireOverdueTrials: expired ${expiredCount} trial subscription(s)`);
    }

    return expiredCount;
  }

  /**
   * Temporary bridge: keeps legacy User fields in sync until they're
   * dropped. Best-effort — failures are logged but never break the main flow.
   */
  private async expireTrialSubscription(
    subscription: Subscription,
  ): Promise<boolean> {
    if (subscription.billingAccessMode !== BillingAccessMode.STANDARD) return false;
    if (this.openBankingEnrollment && await this.openBankingEnrollment.activateDue(subscription.id)) {
      Object.assign(subscription, await this.subscriptionRepo.findOne({ where: { id: subscription.id } }));
      return false;
    }
    const result = await this.subscriptionRepo.update(
      {
        id: subscription.id,
        status: SubscriptionStatus.TRIAL,
        billingAccessMode: BillingAccessMode.STANDARD,
      },
      { status: SubscriptionStatus.TRIAL_EXPIRED },
    );
    if (result.affected === 1) subscription.status = SubscriptionStatus.TRIAL_EXPIRED;
    return result.affected === 1;
  }
}
