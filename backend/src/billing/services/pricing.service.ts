import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SubscriptionPlan } from '../entities/subscription-plan.entity';
import { Subscription } from '../entities/subscription.entity';
import { VAT_RATES, BusinessType } from 'src/enum';
import { dateOnly, jerusalemDate, resolveSubscriptionBase, PriceSource, pricingFingerprint } from '../domain/subscription-pricing';
import { BusinessService } from 'src/business/business.service';

export interface BillingAmounts {
  amountBeforeVatAgorot: number;
  /** VAT rate as a whole-number percentage, e.g. 18. */
  vatRate: number;
  vatAmountAgorot: number;
  amountIncludingVatAgorot: number;
}

/** The user's effective billing business type — drives which plan price applies. */
export type BillingBusinessType = 'LICENSED' | 'EXEMPT';

/**
 * Subscription discount as surfaced to the frontend (billing/me).
 * `kind` mirrors the precedence in applySubscriptionDiscount: a fixed amount
 * wins over a percentage when both happen to be set.
 */
export interface SubscriptionDiscountInfo {
  kind: 'PERCENT' | 'AMOUNT';
  percent: number | null;
  amountAgorot: number | null;
  startDate: string | null;
  endDate: string | null;
  /** True when today falls within [startDate, endDate] (inclusive, DATE semantics). */
  isActiveNow: boolean;
}

export interface CheckoutPricingResult {
  priceSource?: PriceSource;
  pricingFingerprint?: string;
  originalAmountAgorot: number;
  discountAmountAgorot: number;
  /** VAT-inclusive total — the amount CardCom will charge. */
  finalAmountAgorot: number;
  amountBeforeVatAgorot: number;
  vatRate: number;
  vatAmountAgorot: number;
  currency: string;
  /** Resolved from the user's businesses — see resolveUserBillingBusinessType. */
  billingBusinessType: BillingBusinessType;
  /** Human-readable breakdown for the UI / debugging. */
  explanation: string[];
}

@Injectable()
export class PricingService {
  private readonly logger = new Logger(PricingService.name);

  constructor(
    @InjectRepository(SubscriptionPlan)
    private readonly planRepo: Repository<SubscriptionPlan>,
    @InjectRepository(Subscription)
    private readonly subscriptionRepo: Repository<Subscription>,
    private readonly businessService: BusinessService,
  ) {}

  /**
   * Resolves the user's effective billing business type from all businesses they own:
   * LICENSED ("עוסק מורשה") if at least one owned business is a licensed dealer,
   * otherwise EXEMPT ("עוסק פטור") — including users with no businesses yet.
   */
  async resolveUserBillingBusinessType(firebaseId: string): Promise<BillingBusinessType> {
    const businesses = await this.businessService.getUserBusinesses(firebaseId);
    const hasLicensedDealer = businesses.some((b) => b.businessType === BusinessType.LICENSED);
    const billingBusinessType: BillingBusinessType = hasLicensedDealer ? 'LICENSED' : 'EXEMPT';

    this.logger.log(
      `resolveUserBillingBusinessType: firebaseId=${firebaseId.substring(0, 8)}... ` +
        `businesses=${businesses.length} → ${billingBusinessType}`,
    );

    return billingBusinessType;
  }

  /**
   * Resolves the plan price that applies to a given billing business type.
   * Licensed dealer pricing only applies when the plan defines one — plans
   * without licensedDealerPriceMonthlyAgorot always fall back to the base price.
   */
  resolveEffectivePlanPrice(
    plan: Pick<SubscriptionPlan, 'priceMonthlyAgorot' | 'licensedDealerPriceMonthlyAgorot'>,
    billingBusinessType: BillingBusinessType,
  ): number {
    if (billingBusinessType === 'LICENSED' && plan.licensedDealerPriceMonthlyAgorot != null) {
      return plan.licensedDealerPriceMonthlyAgorot;
    }
    return plan.priceMonthlyAgorot;
  }

  /**
   * Resolves the subscription's configured discount for display in billing/me.
   *
   * Returns null when no discount is set. `isActiveNow` uses the same
   * [discountStartDate, discountEndDate] DATE-window semantics as
   * applySubscriptionDiscount, so the UI and the actual checkout price agree.
   */
  resolveSubscriptionDiscount(
    subscription: Pick<
      Subscription,
      'discountPercent' | 'discountAmountAgorot' | 'discountStartDate' | 'discountEndDate'
    >,
  ): SubscriptionDiscountInfo | null {
    const { discountPercent, discountAmountAgorot, discountStartDate, discountEndDate } =
      subscription;

    if (discountPercent == null && discountAmountAgorot == null) {
      return null;
    }

    // TypeORM returns 'YYYY-MM-DD' strings for type:'date' columns — cast defensively.
    const start = discountStartDate ? dateOnly(discountStartDate) : null;
    const end = discountEndDate ? dateOnly(discountEndDate) : null;
    const today = this.getTodayDateString();
    const isActiveNow = (!start || today >= start) && (!end || today <= end);

    return {
      kind: discountAmountAgorot != null ? 'AMOUNT' : 'PERCENT',
      percent: discountPercent ?? null,
      amountAgorot: discountAmountAgorot ?? null,
      startDate: start,
      endDate: end,
      isActiveNow,
    };
  }

  /**
   * Calculates the final checkout price for a given user and plan.
   *
   * Base price is resolved from the user's effective billing business type
   * (see resolveUserBillingBusinessType/resolveEffectivePlanPrice) — never from
   * a price supplied by the caller — so the frontend cannot influence the amount.
   *
   * Single discount source: subscription.discountPercent or discountAmountAgorot,
   * active only when today falls within [discountStartDate, discountEndDate] (inclusive,
   * DATE semantics — not DATETIME).
   */
  async calculateCheckoutPrice(
    firebaseId: string,
    planId: number,
    at: Date = new Date(),
  ): Promise<CheckoutPricingResult> {
    const subscription = await this.subscriptionRepo.findOne({ where: { firebaseId } });
    const plan = await this.planRepo.findOne({ where: { id: planId } });

    if (!plan || (plan.isActive === false && subscription?.planId !== planId)) {
      throw new BadRequestException('Subscription plan not found or not available');
    }

    const billingBusinessType = await this.resolveUserBillingBusinessType(firebaseId);
    const baseAmount = this.resolveEffectivePlanPrice(plan, billingBusinessType);
    const explanation: string[] = [
      `Billing business type: ${billingBusinessType}`,
      `Base price: ${baseAmount} agorot (${plan.name})`,
    ];

    const resolved = this.resolveMonthlyPrice(plan, subscription, billingBusinessType, at);
    const { amountBeforeVatAgorot, vatRate, vatAmountAgorot, amountIncludingVatAgorot } = resolved;
    explanation.push(`Price source: ${resolved.source}`);

    const discountAmountAgorot = resolved.source === 'CUSTOM' ? 0 : Math.max(0, resolved.baseAmountAgorot - amountBeforeVatAgorot);
    explanation.push(
      `VAT ${vatRate}%: ${amountBeforeVatAgorot} + ${vatAmountAgorot} = ${amountIncludingVatAgorot} agorot`,
    );

    return {
      priceSource: resolved.source,
      pricingFingerprint: pricingFingerprint(subscription, plan, billingBusinessType, jerusalemDate(at)),
      originalAmountAgorot: baseAmount,
      discountAmountAgorot,
      finalAmountAgorot: amountIncludingVatAgorot,
      amountBeforeVatAgorot,
      vatRate,
      vatAmountAgorot,
      currency: plan.currency,
      billingBusinessType,
      explanation,
    };
  }

  resolveMonthlyPrice(plan: SubscriptionPlan, subscription: Partial<Subscription> | null, businessType: BillingBusinessType, at = new Date()) {
    const today = jerusalemDate(at);
    const resolved = resolveSubscriptionBase(
      plan.id, this.resolveEffectivePlanPrice(plan, businessType), subscription, today,
    );
    if ('customTotalAgorot' in resolved) {
      const amounts = this.splitBillingTotal(resolved.customTotalAgorot, at);
      return { source: resolved.source, baseAmountAgorot: amounts.amountBeforeVatAgorot, ...amounts };
    }
    const { source, baseAmountAgorot } = resolved;
    const net = source === 'CUSTOM' || !subscription ? baseAmountAgorot
      : this.applySubscriptionDiscount(baseAmountAgorot, subscription as Subscription, today).finalAmountAgorot;
    return { source, baseAmountAgorot, ...this.calculateBillingAmounts(Math.max(0, Math.round(net)), at) };
  }

  /**
   * VAT calculation for prices specified before VAT.
   *
   * VAT rate is resolved from the current calendar year via VAT_RATES.
   */
  calculateBillingAmounts(priceBeforeVatAgorot: number, at: Date = new Date()): BillingAmounts {
    const vatDecimal = this.billingVatDecimal(at);
    const vatRate = Math.round(vatDecimal * 100); // e.g. 18
    const vatAmountAgorot = Math.round(priceBeforeVatAgorot * vatDecimal);
    return {
      amountBeforeVatAgorot: priceBeforeVatAgorot,
      vatRate,
      vatAmountAgorot,
      amountIncludingVatAgorot: priceBeforeVatAgorot + vatAmountAgorot,
    };
  }

  splitBillingTotal(totalAgorot: number, at: Date = new Date()): BillingAmounts {
    const vatDecimal = this.billingVatDecimal(at);
    const net = Math.round(totalAgorot / (1 + vatDecimal));
    return {
      amountBeforeVatAgorot: net,
      vatRate: Math.round(vatDecimal * 100),
      vatAmountAgorot: totalAgorot - net,
      amountIncludingVatAgorot: totalAgorot,
    };
  }

  private billingVatDecimal(at: Date): number {
    return VAT_RATES[at.getFullYear()] ?? 0.18;
  }

  /**
   * Computes the discounted amount using the subscription's direct discount fields.
   *
   * Date window is checked using DATE semantics (string comparison on 'YYYY-MM-DD').
   * TypeORM hydrates 'date' columns as 'YYYY-MM-DD' strings at runtime despite the
   * Date | null TS type, so String() normalisation is intentional.
   *
   * discountAmountAgorot takes precedence over discountPercent; mutual exclusivity is
   * enforced at the admin write path (AdminBillingService).
   */
  applySubscriptionDiscount(
    baseAmount: number,
    subscription: Pick<
      Subscription,
      'discountPercent' | 'discountAmountAgorot' | 'discountStartDate' | 'discountEndDate'
    >,
    today: string,
  ): { finalAmountAgorot: number; discountAmountAgorot: number; explanation: string } {
    const { discountPercent, discountAmountAgorot, discountStartDate, discountEndDate } =
      subscription;

    if (discountPercent == null && discountAmountAgorot == null) {
      return { finalAmountAgorot: baseAmount, discountAmountAgorot: 0, explanation: '' };
    }

    // TypeORM returns 'YYYY-MM-DD' strings for type:'date' columns — cast defensively.
    const start = discountStartDate ? dateOnly(discountStartDate) : null;
    const end = discountEndDate ? dateOnly(discountEndDate) : null;

    const inWindow = (!start || today >= start) && (!end || today <= end);
    if (!inWindow) {
      return {
        finalAmountAgorot: baseAmount,
        discountAmountAgorot: 0,
        explanation: `Subscription discount not active on ${today} (window: ${start ?? '∞'} – ${end ?? '∞'})`,
      };
    }

    let finalAmountAgorot: number;
    let explanation: string;

    if (discountAmountAgorot != null) {
      finalAmountAgorot = baseAmount - discountAmountAgorot;
      explanation = `Subscription discount applied (AMOUNT): ${baseAmount} − ${discountAmountAgorot} = ${finalAmountAgorot} agorot`;
    } else {
      const pct = Math.min(100, Math.max(0, discountPercent!));
      finalAmountAgorot = Math.round(baseAmount * (1 - pct / 100));
      explanation = `Subscription discount applied (PERCENT ${pct}%): ${baseAmount} → ${finalAmountAgorot} agorot`;
    }

    return {
      finalAmountAgorot,
      discountAmountAgorot: baseAmount - finalAmountAgorot,
      explanation,
    };
  }

  /**
   * Returns today's date as 'YYYY-MM-DD' using local time getters, consistent
   * with Israel timezone (UTC+3) and the DATE columns in the subscription table.
   */
  private getTodayDateString(now: Date = new Date()): string {
    return jerusalemDate(now);
  }
}
