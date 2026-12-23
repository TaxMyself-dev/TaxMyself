import { readPaymentProgress } from '../utils/payment-progress';
import { hasFreshNotFoundLookup } from '../utils/owner-payment-lookup';
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Subscription } from '../entities/subscription.entity';
import { BillingAttempt } from '../entities/billing-attempt.entity';
import { BillingAttemptStatus as Status, BillingChargeMode } from '../enums/billing.enums';
import { AdminBillingResolutionService } from './admin-billing-resolution.service';
import { BillingAttemptOrchestrationService, BillingMutationActorContext, assertBillingOwnerMutation } from './billing-attempt-orchestration.service';

@Injectable()
export class OwnerPaymentAttemptsService {
  constructor(private readonly db: DataSource, private readonly resolution: AdminBillingResolutionService,
    private readonly orchestration: BillingAttemptOrchestrationService) {}

  private async attempts(actor: BillingMutationActorContext) {
    assertBillingOwnerMutation(actor);
    const sub = await this.db.manager.findOneBy(Subscription, { firebaseId: actor.subjectFirebaseId });
    if (!sub) throw new NotFoundException('לא נמצא מנוי');
    const query = this.db.getRepository(BillingAttempt).createQueryBuilder('attempt')
      .innerJoinAndSelect('attempt.obligation', 'obligation')
      .where('obligation.subscriptionId = :id AND attempt.operation = :operation', { id: sub.id, operation: 'CHARGE' })
      .orderBy('attempt.createdAt', 'DESC');
    const [recent, open] = await Promise.all([
      query.clone().take(30).getMany(),
      query.clone().andWhere('obligation.activeAttemptId = attempt.id AND obligation.status = :open', {open: 'OPEN'}).getMany(),
    ]);
    const rows = [...new Map([...open, ...recent].map(row => [row.id, row])).values()]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return { sub, rows };
  }

  private view(a: BillingAttempt) {
    const active = a.obligation?.activeAttemptId === a.id && a.obligation?.status === 'OPEN';
    const busy = !!a.leaseExpiresAt && a.leaseExpiresAt > new Date();
    const old = Date.now() - a.createdAt.getTime() >= 5 * 60_000;
    const captured = !!a.capturedAt && !!a.cardcomTransactionId;
    const uncertain = [Status.CREATED, Status.AWAITING_CUSTOMER, Status.PROCESSING, Status.UNKNOWN, Status.MANUAL_REVIEW].includes(a.status);
    const canCheck = active && !busy && !captured && uncertain && (a.status !== Status.CREATED || old) &&
      (a.chargeMode !== BillingChargeMode.LOW_PROFILE_HOSTED || !!a.cardcomLowProfileId);
    const canComplete = active && !busy && captured && [Status.CAPTURED, Status.MANUAL_REVIEW].includes(a.status);
    const canCancel = active && !busy && old && !a.capturedAt && !a.cardcomTransactionId &&
      [Status.CREATED, Status.AWAITING_CUSTOMER, Status.UNKNOWN, Status.MANUAL_REVIEW].includes(a.status) &&
      (a.chargeMode === BillingChargeMode.LOW_PROFILE_HOSTED ||
        (a.status === Status.CREATED && !a.submittedAt && !a.cardcomLowProfileId) || hasFreshNotFoundLookup(a));
    return { id: a.id, amountAgorot: a.amountAgorot, currency: a.currency, createdAt: a.createdAt,
      status: a.status, lastCheckedAt: a.lastReconciledAt, stateVersion: a.stateVersion,
      active, canCheck, canComplete, canCancel,
      providerResponseCode: ['RECONCILIATION_ERROR', 'TRANSPORT_ERROR', 'LOOKUP_MALFORMED_RESPONSE'].includes(a.failureCategory) ? null : a.providerResponseCode,
      providerDescription: ['RECONCILIATION_ERROR', 'TRANSPORT_ERROR', 'LOOKUP_MALFORMED_RESPONSE'].includes(a.failureCategory) ? null : a.providerDescription,
      lastCheckOutcome: a.status === Status.COMPLETED || captured ? 'PAID'
        : a.status === Status.DECLINED ? 'DECLINED'
        : !a.lastReconciledAt ? null
        : a.failureCategory === 'LOOKUP_NOT_FOUND' && a.providerResponseCode === 9998 ? 'NOT_FOUND'
        : ['RECONCILIATION_ERROR', 'TRANSPORT_ERROR', 'LOOKUP_PROVIDER_ERROR'].includes(a.failureCategory) ? 'UNAVAILABLE' : 'UNCONFIRMED',
      needsSupport: active && [Status.UNKNOWN, Status.MANUAL_REVIEW].includes(a.status) && !canCancel,
      isHosted: a.chargeMode === BillingChargeMode.LOW_PROFILE_HOSTED };
  }

  async list(actor: BillingMutationActorContext) {
    const { sub, rows } = await this.attempts(actor);
    return Promise.all(rows.map(async row => ({...this.view(row),
      ...(['CAPTURED','MANUAL_REVIEW','COMPLETED'].includes(row.status) && row.capturedAt && row.cardcomTransactionId
        ? {progress:await readPaymentProgress(this.db.manager,sub,row)} : {})})));
  }

  async act(actor: BillingMutationActorContext, attemptId: number,
    action: 'CHECK' | 'COMPLETE' | 'CANCEL', expectedStateVersion: number, confirmNotFoundCancellation = false) {
    const { sub, rows } = await this.attempts(actor);
    const attempt = rows.find(row => row.id === attemptId);
    if (!attempt) throw new ForbiddenException('התשלום אינו זמין בחשבון');
    const view = this.view(attempt);
    if (view.stateVersion !== expectedStateVersion) throw new ConflictException('מצב התשלום השתנה. יש לרענן.');
    if (!(action === 'CHECK' ? view.canCheck : action === 'COMPLETE' ? view.canComplete : view.canCancel)) {
      throw new ConflictException('הפעולה אינה זמינה במצב התשלום הנוכחי. יש לרענן או לפנות לתמיכה.');
    }
    if (action === 'CANCEL') {
      await this.orchestration.cancelOwnerCheckout(actor.subjectFirebaseId, attemptId, expectedStateVersion, confirmNotFoundCancellation);
    } else {
      await this.resolution.resolve(sub.id, attemptId, actor.actorFirebaseId, {
        action: action === 'CHECK' ? 'CHECK_PROVIDER' : 'COMPLETE_CAPTURED', expectedStateVersion,
        evidence: 'Owner explicitly requested payment status verification or completion',
      }, actor.subjectFirebaseId);
    }
    return this.list(actor);
  }
}
