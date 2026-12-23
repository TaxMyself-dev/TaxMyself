import { EntityManager } from 'typeorm';
import { BillingAttempt } from '../entities/billing-attempt.entity';
import { Subscription } from '../entities/subscription.entity';
import { billingDate } from '../domain/billing-debt-periods';

export interface PaymentProgress {
  paymentConfirmed: boolean;
  subscriptionActive: boolean;
  stage: 'ACTIVATION_PENDING' | 'RECEIPT_PREPARING' | 'RECEIPT_DELIVERY_PENDING' |
    'RECEIPT_CONTACT_REQUIRED' | 'FINALIZING' | 'DETAILS_UNAVAILABLE' | 'COMPLETED' | 'REVIEW';
}
const evidenceFlag = (value: unknown) => value === true || value === 1 || value === '1';
export function paymentProgress(attempt: BillingAttempt, sub: Subscription, evidence: any = {}): PaymentProgress {
  const paymentConfirmed = !!attempt.capturedAt && !!attempt.cardcomTransactionId;
  const sameStart = sub.currentPeriodStart && attempt.capturedAt &&
    sub.currentPeriodStart.getTime() === attempt.capturedAt.getTime();
  const samePeriod = sub.currentPeriodStart && sub.currentPeriodEnd && attempt.obligation?.periodStart &&
    billingDate(sub.currentPeriodStart) === String(attempt.obligation.periodStart) &&
    billingDate(sub.currentPeriodEnd) === String(attempt.obligation.periodEnd);
  const subscriptionActive = paymentConfirmed && sub.status === 'ACTIVE' && sub.planId === attempt.planId &&
    !!(sameStart || samePeriod || evidenceFlag(evidence.activated));
  const stage: PaymentProgress['stage'] = attempt.status === 'MANUAL_REVIEW' ? 'REVIEW'
    : attempt.status === 'COMPLETED' ? (subscriptionActive && evidence.emailSkipped === 'NO_RECIPIENT' ? 'RECEIPT_CONTACT_REQUIRED' : 'COMPLETED')
    : !subscriptionActive ? 'ACTIVATION_PENDING'
    : evidence.emailSkipped === 'NO_RECIPIENT' ? 'RECEIPT_CONTACT_REQUIRED'
    : evidenceFlag(evidence.emailSent) ? 'FINALIZING'
    : evidenceFlag(evidence.pdfReady) ? 'RECEIPT_DELIVERY_PENDING' : 'RECEIPT_PREPARING';
  return { paymentConfirmed, subscriptionActive, stage };
}
export async function readPaymentProgress(manager: EntityManager, sub: Subscription, attempt: BillingAttempt): Promise<PaymentProgress | undefined> {
  if (!attempt.capturedAt || !attempt.cardcomTransactionId) return undefined;
  try {
    const [evidence] = await manager.query(`
      SELECT EXISTS(SELECT 1 FROM billing_event x WHERE x.billing_attempt_id = a.id
        AND x.event_type IN ('SUBSCRIPTION_ACTIVATED','PLAN_CHANGED')) activated,
        e.receipt_email_sent emailSent,
        JSON_UNQUOTE(JSON_EXTRACT(e.metadata, '$.receiptEmail.skipped')) emailSkipped,
        (NULLIF(d.file, '') IS NOT NULL AND NULLIF(d.copyFile, '') IS NOT NULL) pdfReady
      FROM billing_attempt a
      LEFT JOIN billing_event e ON e.billing_attempt_id = a.id AND e.event_type IN ('PAYMENT_SUCCESS','RENEWAL_SUCCESS')
      LEFT JOIN documents d ON d.id = COALESCE(e.receipt_doc_id, a.receipt_doc_id)
      WHERE a.id = ? LIMIT 1`, [attempt.id]);
    return paymentProgress(attempt, sub, evidence ?? {});
  } catch {
    // A failed progress read cannot erase an already verified payment.
    const known = paymentProgress(attempt, sub);
    return { ...known, stage: attempt.status === 'COMPLETED' ? 'COMPLETED' : known.subscriptionActive ? 'DETAILS_UNAVAILABLE' : 'ACTIVATION_PENDING' };
  }
}
