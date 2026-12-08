import { of } from 'rxjs';
import { CardcomService } from './cardcom.service';
import { BillingProviderRuntimeService } from './billing-provider-runtime.service';

describe('support payment logs', () => {
  function adapter() {
    const post = jest.fn().mockReturnValue(of({ data: { ResponseCode: 0, LowProfileId: 'lp-1',
      Url: 'https://example.invalid/pay', TranzactionId: 123 } }));
    const service = new CardcomService({ post } as any);
    Object.assign(service, { terminalNumber: '1000', apiName: 'secret-api' });
    const log = jest.spyOn((service as any).logger, 'log').mockImplementation(() => undefined);
    return { service, post, log };
  }
  it('logs the user and attempt when dispatching a hosted page, without claiming payment success', async () => {
    const { service, log, post } = adapter();
    await service.createLowProfileCheckout({ firebaseId: 'user-1', billingAttemptId: 21,
      subscriptionId: 7, amountAgorot: 1180, planName: 'Plan', returnValue: '{}', customerName: 'Private name' });
    expect(JSON.parse(log.mock.calls[0][0] as string)).toMatchObject({ event: 'BILLING_PROVIDER_HTTP_DISPATCH',
      operation: 'HOSTED_CHECKOUT_CREATE', firebaseId: 'user-1', attemptId: 21, subscriptionId: 7, amountAgorot: 1180 });
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/BILLING_PAYMENT_SUCCEEDED|secret-api|Private name/);
    expect(post.mock.calls[0][1]).not.toHaveProperty('firebaseId');
  });
  it('logs actual token dispatch with correlation fields, never the token or payer data', async () => {
    const { service, log } = adapter();
    await service.chargeByToken({ firebaseId: 'user-1', billingAttemptId: 21, subscriptionId: 7,
      amountAgorot: 1180, externalUniqTranId: 'request-21', token: 'secret-token', cardExpirationMMYY: '1299',
      payer: { fullName: 'Private name', identityNumber: 'Private id', phone: null, email: null, businessNumber: null } });
    expect(JSON.parse(log.mock.calls[0][0] as string)).toMatchObject({ message: 'נשלחה בקשת חיוב לקארדקום',
      firebaseId: 'user-1', attemptId: 21, operation: 'TOKEN_CHARGE' });
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/secret-token|secret-api|Private name|Private id|1299/);
  });
  it.each([
    ['success', { responseCode: 0, transactionId: '123' }, false, true],
    ['decline', { responseCode: 51 }, false, false],
    ['unverified response', { responseCode: 0 }, false, false],
    ['failed local persistence', { responseCode: 0, transactionId: '123' }, true, false],
  ])('emits success only after verified capture is persisted: %s', async (_label, response, failSave, expectedSuccess) => {
    const attempt: any = { id: 21, paymentMethodId: 1, amountAgorot: 1180, currency: 'ILS', stateVersion: 1 };
    const orchestration: any = { assertOwnerMutation: jest.fn(), claimForSubmission: async () => ({ claimed: true, attempt }),
      applyNormalizedOutcome: jest.fn(async (_id, _lease, _version, outcome) => {
        if (failSave) throw new Error('DB write failed');
        return { ...attempt, status: outcome.kind };
      }) };
    const executor: any = { executeCharge: jest.fn(async () => response) };
    const runtime = new BillingProviderRuntimeService(orchestration, executor);
    const log = jest.spyOn((runtime as any).logger, 'log').mockImplementation(() => undefined);
    const run = runtime.submitCharge({ actor: { actorFirebaseId: 'user-1', subjectFirebaseId: 'user-1' },
      attemptId: 21, expectedStateVersion: 1, subscriptionId: 7, leaseOwner: 'worker' });
    if (failSave) await expect(run).rejects.toThrow('DB write failed'); else await run;
    expect(executor.executeCharge).toHaveBeenCalledWith(expect.objectContaining({ firebaseId: 'user-1' }));
    const successes = log.mock.calls.map(call => JSON.parse(call[0] as string)).filter(e => e.event === 'BILLING_PAYMENT_SUCCEEDED');
    expect(successes).toHaveLength(expectedSuccess ? 1 : 0);
    if (expectedSuccess) expect(successes[0]).toMatchObject({ message: 'התשלום בקארדקום הסתיים בהצלחה',
      firebaseId: 'user-1', subscriptionId: 7, attemptId: 21, cardcomTransactionId: '123', amountAgorot: 1180 });
  });
});
