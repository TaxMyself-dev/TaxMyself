import { BillingAttempt } from '../entities/billing-attempt.entity';
import { BillingAttemptStatus, BillingAttemptTrigger, BillingChargeMode } from '../enums/billing.enums';

/** Local page replacement, not a statement that CardCom cancelled the old URL. */
export const HOSTED_PAGE_REPLACED = 'HOSTED_PAGE_REPLACED';

export function isUnpaidHostedPage(attempt: BillingAttempt | null | undefined): boolean {
  return !!attempt && attempt.operation === 'CHARGE' &&
    attempt.chargeMode === BillingChargeMode.LOW_PROFILE_HOSTED &&
    [BillingAttemptTrigger.CHECKOUT, BillingAttemptTrigger.RECOVERY].includes(attempt.trigger) &&
    !attempt.capturedAt && !attempt.cardcomTransactionId &&
    [BillingAttemptStatus.CREATED, BillingAttemptStatus.AWAITING_CUSTOMER,
      BillingAttemptStatus.PROCESSING, BillingAttemptStatus.UNKNOWN,
      BillingAttemptStatus.MANUAL_REVIEW].includes(attempt.status);
}
