import { ConflictException } from '@nestjs/common';
import { BillingEvent } from '../entities/billing-event.entity';
import { Subscription } from '../entities/subscription.entity';
import { SubscriptionStatus } from '../enums/billing.enums';

/** Called under the subscription lock. Never cancel a future agreement to open checkout. */
export function checkTrialPurchase(sub: Subscription, event: BillingEvent | undefined | null,
  planId: number, confirmedEvent?: number) {
  const data = event?.metadata;
  if (confirmedEvent == null) {
    if (data?.command === 'READY' || (data?.command === 'PREPARE' && sub.paymentMethodId)) {
      throw new ConflictException('יש לאשר התחלה מיידית של התוכנית הקיימת או לבטל את ההצטרפות לפני בחירת תוכנית אחרת.');
    }
    return;
  }
  if (!event || event.id !== confirmedEvent || data?.command !== 'READY' ||
      ![SubscriptionStatus.TRIAL, SubscriptionStatus.TRIAL_EXPIRED].includes(sub.status) || !sub.trialEnd ||
      sub.trialEnd.toISOString() !== data.trialEnd || !sub.paymentMethodId || sub.planId !== planId ||
      data.planId !== planId || sub.canceledAt || sub.endedAt) {
    throw new ConflictException('פרטי ההצטרפות השתנו. יש לרענן את העמוד ולאשר מחדש.');
  }
}
