import { BillingAttemptOrchestrationService } from './billing-attempt-orchestration.service';
import { BillingAttempt } from '../entities/billing-attempt.entity';
import { BillingObligation } from '../entities/billing-obligation.entity';
import { Subscription } from '../entities/subscription.entity';
import { BillingAttemptStatus as Status, BillingChargeMode, BillingAttemptTrigger, BillingObligationStatus, SubscriptionStatus } from '../enums/billing.enums';
import { HOSTED_PAGE_REPLACED } from '../domain/hosted-checkout-policy';
import { billingDebtQuote } from '../domain/billing-debt-quote';
import { BillingObligationKind } from '../enums/billing.enums';

describe('fresh hosted page reservations and late payments', () => {
  function fixture(status = Status.UNKNOWN) {
    const sub: any = { id: 7, firebaseId: 'owner', status: SubscriptionStatus.TRIAL_EXPIRED };
    const debt: any = { id: 11, subscriptionId: 7, firebaseIdSnapshot: 'owner',
      obligationKey: 'subscription:7:checkout:2026-12-08', status: BillingObligationStatus.OPEN,
      activeAttemptId: 21, satisfiedAttemptId: null, version: 0 };
    const row: any = { id: 21, obligationId: 11, status, operation: 'CHARGE',
      trigger: BillingAttemptTrigger.CHECKOUT, chargeMode: BillingChargeMode.LOW_PROFILE_HOSTED,
      createdAt: new Date('2026-12-01'), capturedAt: null, cardcomTransactionId: null,
      leaseExpiresAt: null, stateVersion: 0 };
    const rows = [row];
    const manager: any = { find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(async (entity, opts) => entity === Subscription ? sub : entity === BillingObligation ? debt : rows.find(a => a.id === opts.where.id)),
      save: jest.fn(async (_entity, value) => value) };
    const runner: any = { manager, connect: jest.fn(), startTransaction: jest.fn(), commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(), release: jest.fn() };
    const tasks = { enqueue: jest.fn().mockResolvedValue(undefined) };
    const service = new BillingAttemptOrchestrationService({ createQueryRunner: () => runner } as any, undefined, tasks as any);
    return { service, sub, debt, row, rows, manager, tasks };
  }
  it.each([Status.AWAITING_CUSTOMER, Status.UNKNOWN, Status.MANUAL_REVIEW])('releases an abandoned %s reservation locally', async status => {
    const f = fixture(status);
    await (f.service as any).releaseUnpaidHostedPages(f.manager, f.sub, [f.debt]);
    expect(f.debt.activeAttemptId).toBeNull();
    expect(f.row).toMatchObject({ status: Status.CANCELED, failureCategory: HOSTED_PAGE_REPLACED });
  });
  it.each(['capture', 'transaction', 'token'])('preserves a %s reservation', async evidence => {
    const f = fixture();
    if (evidence === 'capture') f.row.capturedAt = new Date();
    if (evidence === 'transaction') f.row.cardcomTransactionId = '123';
    if (evidence === 'token') f.row.chargeMode = BillingChargeMode.TOKEN_TRANSACTION;
    await (f.service as any).releaseUnpaidHostedPages(f.manager, f.sub, [f.debt]);
    expect(f.debt.activeAttemptId).toBe(21);
    expect(f.manager.save).not.toHaveBeenCalled();
  });
  it('serializes simultaneous creation but allows the next deliberate request', async () => {
    const f = fixture(Status.CREATED); f.row.createdAt = new Date();
    await expect((f.service as any).releaseUnpaidHostedPages(f.manager, f.sub, [f.debt])).rejects.toThrow();
    f.row.status = Status.AWAITING_CUSTOMER;
    await (f.service as any).releaseUnpaidHostedPages(f.manager, f.sub, [f.debt]);
    expect(f.debt.activeAttemptId).toBeNull();
  });
  it('accepts a verified late payment from a replaced page and handles replay idempotently', async () => {
    const f = fixture(Status.CANCELED);
    const log = jest.spyOn((f.service as any).logger, 'log').mockImplementation(() => undefined);
    f.rows.push({ ...f.row, id: 22, status: Status.AWAITING_CUSTOMER }); f.debt.activeAttemptId = 22;
    const result = await f.service.recordVerifiedHostedCapture(21, 'owner', '123');
    expect(result).toMatchObject({ status: Status.CAPTURED, cardcomTransactionId: '123' });
    expect(f.debt.activeAttemptId).toBe(21);
    expect(f.rows[1].status).toBe(Status.CANCELED);
    expect(f.tasks.enqueue).toHaveBeenCalledWith('CAPTURE', 21, expect.any(Date), String(result.stateVersion));
    const version = result.stateVersion;
    await f.service.recordVerifiedHostedCapture(21, 'owner', '123');
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.parse(log.mock.calls[0][0] as string)).toMatchObject({ event: 'BILLING_PAYMENT_SUCCEEDED',
      firebaseId: 'owner', subscriptionId: 7, attemptId: 21, cardcomTransactionId: '123' });
    expect(result.stateVersion).toBe(version);
  });
  it('retains a genuine second payment for review without satisfying the debt again', async () => {
    const f = fixture(Status.CANCELED);
    f.debt.status = BillingObligationStatus.SATISFIED; f.debt.satisfiedAttemptId = 22;
    f.sub.status = SubscriptionStatus.ACTIVE;
    const result = await f.service.recordVerifiedHostedCapture(21, 'owner', '456');
    expect(result).toMatchObject({ status: Status.MANUAL_REVIEW, cardcomTransactionId: '456', failureCategory: 'ADDITIONAL_HOSTED_PAYMENT' });
    expect(f.debt.satisfiedAttemptId).toBe(22);
    expect(f.tasks.enqueue).not.toHaveBeenCalled();
  });
  it('rejects another owner and conflicting transaction identity', async () => {
    const f = fixture();
    await expect(f.service.recordVerifiedHostedCapture(21, 'other', '123')).rejects.toThrow();
    f.row.cardcomTransactionId = '123';
    await expect(f.service.recordVerifiedHostedCapture(21, 'owner', '456')).rejects.toThrow();
  });

  it('creates a fresh debt collection after a hosted page was abandoned', async () => {
    const f = fixture(Status.MANUAL_REVIEW);
    f.sub.status = SubscriptionStatus.PAST_DUE;
    f.row.trigger = BillingAttemptTrigger.RECOVERY;
    Object.assign(f.debt, { kind: BillingObligationKind.RECURRING_PERIOD, planId: 2,
      periodStart: '2026-11-01', periodEnd: '2026-12-01', currency: 'ILS',
      amountAgorot: 2499, amountBeforeVatAgorot: 2118, vatAmountAgorot: 381 });
    f.manager.find.mockImplementation(async entity => entity === BillingObligation ? [f.debt] : []);
    f.manager.create = jest.fn((_entity, value) => value);
    f.manager.save.mockImplementation(async (entity, value) => {
      if (entity === BillingAttempt && !value.id) value.id = 22;
      return value;
    });
    const result = await f.service.createRecoveryCollection({ actorFirebaseId: 'owner', subjectFirebaseId: 'owner' },
      7, [11], billingDebtQuote([f.debt]));
    expect(result.created).toBe(true);
    expect(result.attempt.id).toBe(22);
    expect(f.row.status).toBe(Status.CANCELED);
    expect(f.debt.activeAttemptId).toBe(22);
  });

  it('does not alter another owner when a reservation pointer is inconsistent', async () => {
    const f = fixture(Status.CANCELED);
    const foreign = { ...f.debt, id: 12, subscriptionId: 8, firebaseIdSnapshot: 'other', activeAttemptId: 22 };
    f.rows.push({ ...f.row, id: 22, obligationId: 12, status: Status.AWAITING_CUSTOMER });
    f.debt.activeAttemptId = 22;
    const original = f.manager.findOne.getMockImplementation();
    f.manager.findOne.mockImplementation(async (entity, options) => entity === BillingObligation && options.where.id === 12
      ? foreign : original(entity, options));
    const result = await f.service.recordVerifiedHostedCapture(21, 'owner', '123');
    expect(result.status).toBe(Status.MANUAL_REVIEW);
    expect(f.rows[1].status).toBe(Status.AWAITING_CUSTOMER);
    expect(foreign.activeAttemptId).toBe(22);
    expect(f.manager.save).not.toHaveBeenCalledWith(BillingObligation, foreign);
  });
});
