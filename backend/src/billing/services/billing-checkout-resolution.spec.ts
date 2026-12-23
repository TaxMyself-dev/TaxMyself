import { BillingService } from './billing.service';
import { BillingAttemptStatus as Status, BillingAttemptTrigger } from '../enums/billing.enums';

describe('hosted checkout return verification', () => {
  const actor = { actorFirebaseId: 'owner', subjectFirebaseId: 'owner' };
  function fixture() {
    const row: any = { id: 41, status: Status.AWAITING_CUSTOMER,
      trigger: BillingAttemptTrigger.CHECKOUT, cardcomLowProfileId: 'lp-41',
      amountAgorot: 2499, planId: 2, capturedAt: null, cardcomTransactionId: null };
    const service = Object.create(BillingService.prototype) as BillingService;
    const provider = { getLowProfileResult: jest.fn().mockResolvedValue({ ResponseCode: 5119 }),
      getApiCredentials: () => ({ terminalNumber: 1000 }) };
    const lifecycle = { applyHostedWebhookOutcome: jest.fn(async () => {
      Object.assign(row, { status: Status.CAPTURED, capturedAt: new Date(), cardcomTransactionId: '123' });
      return row;
    }) };
    const completion = { completeCapturedHostedAttempt: jest.fn(async () => { row.status = Status.COMPLETED; }) };
    Object.assign(service, { cardcomService: provider, billingLifecycleService: lifecycle, hostedCompletion: completion,
      logger: { warn: jest.fn() }, subscriptionRepo: {
        findOne: jest.fn().mockResolvedValue({ id: 7, firebaseId: 'owner' }),
        manager: { findOne: jest.fn(async () => row), query:jest.fn().mockResolvedValue([{}]) },
      } });
    const lookup = jest.spyOn(service as any, 'findHostedCheckoutAttempts').mockResolvedValue([row]);
    const success = { ResponseCode: 0, LowProfileId: 'lp-41', TerminalNumber: 1000, TranzactionId: 123,
      TranzactionInfo: { ResponseCode: 0, Amount: 24.99 },
      ReturnValue: JSON.stringify({ intent: 'CHECKOUT', firebaseId: 'owner', subscriptionId: 7, planId: 2, billingAttemptId: 41 }) };
    return { service, row, provider, lifecycle, completion, lookup, success };
  }
  it('reports an active subscription with a receipt still being prepared',async()=>{
    const f=fixture();const capturedAt=new Date('2026-12-23T19:30:32Z');
    Object.assign(f.row,{status:Status.CAPTURED,capturedAt,cardcomTransactionId:'123',failureCategory:'POST_CAPTURE:RECEIPT_STEP_FAILED:26'});
    (f.service as any).subscriptionRepo.findOne.mockResolvedValue({id:7,firebaseId:'owner',status:'ACTIVE',planId:2,currentPeriodStart:capturedAt});
    f.completion.completeCapturedHostedAttempt.mockImplementation(async()=>{});
    const result=await f.service.getCheckoutResolution(actor,'lp-41');
    expect(result).toMatchObject({status:'PENDING',progress:{paymentConfirmed:true,subscriptionActive:true,stage:'RECEIPT_PREPARING'}});
    expect(f.provider.getLowProfileResult).not.toHaveBeenCalled();
    expect(await (f.service as any).pendingHostedCheckout(7,'owner',{status:'ACTIVE',planId:2,currentPeriodStart:capturedAt})).toBeNull();
  });
  it('continues blocking navigation when the purchased subscription is not yet activated',async()=>{
    const f=fixture();Object.assign(f.row,{status:Status.CAPTURED,capturedAt:new Date(),cardcomTransactionId:'123'});
    expect(await (f.service as any).pendingHostedCheckout(7,'owner',{status:'TRIAL',planId:2})).toMatchObject({status:'PENDING'});
  });
  it.each([401,403,429,500])('does not label an HTTP %s lookup failure as unpaid',async httpStatus=>{
    const f=fixture();f.provider.getLowProfileResult.mockResolvedValue({ResponseCode:5118,LookupHttpStatus:httpStatus});
    await expect(f.service.getCheckoutResolution(actor,'lp-41')).resolves.toMatchObject({status:'UNAVAILABLE'});
    expect(f.lifecycle.applyHostedWebhookOutcome).not.toHaveBeenCalled();
  });
  it.each([5118, 5119])('returns an unpaid page for %s without changing the attempt', async code => {
    const f = fixture(); f.provider.getLowProfileResult.mockResolvedValue({ ResponseCode: code });
    await expect(f.service.getCheckoutResolution(actor, 'lp-41')).resolves.toMatchObject({ status: 'UNPAID' });
    expect(f.row.status).toBe(Status.AWAITING_CUSTOMER);
    expect(f.lifecycle.applyHostedWebhookOutcome).not.toHaveBeenCalled();
  });
  it('verifies the exact payment and completes it before reporting success', async () => {
    const f = fixture(); f.provider.getLowProfileResult.mockResolvedValue(f.success);
    await expect(f.service.getCheckoutResolution(actor, 'lp-41')).resolves.toMatchObject({ status: 'COMPLETED' });
    expect(f.lifecycle.applyHostedWebhookOutcome).toHaveBeenCalledWith(actor, 41,
      { kind: 'CAPTURED', cardcomTransactionId: '123' }, 'checkout-return');
    expect(f.completion.completeCapturedHostedAttempt).toHaveBeenCalledTimes(1);
  });
  it.each(['amount', 'owner', 'profile', 'terminal'])('rejects mismatched %s without applying capture', async field => {
    const f = fixture(); const result: any = { ...f.success };
    if (field === 'amount') result.TranzactionInfo = { ResponseCode: 0, Amount: 25 };
    if (field === 'owner') result.ReturnValue = f.success.ReturnValue.replace('owner', 'other');
    if (field === 'profile') result.LowProfileId = 'foreign';
    if (field === 'terminal') result.TerminalNumber = 999;
    f.provider.getLowProfileResult.mockResolvedValue(result);
    await expect(f.service.getCheckoutResolution(actor, 'lp-41')).resolves.toMatchObject({ status: 'UNAVAILABLE' });
    expect(f.lifecycle.applyHostedWebhookOutcome).not.toHaveBeenCalled();
  });
  it('leaves transport errors retryable without creating a manual-review block', async () => {
    const f = fixture(); f.provider.getLowProfileResult.mockRejectedValue(new Error('timeout'));
    await expect(f.service.getCheckoutResolution(actor, 'lp-41')).resolves.toMatchObject({ status: 'UNAVAILABLE' });
    expect(f.row.status).toBe(Status.AWAITING_CUSTOMER);
  });
  it('does not look up an unrelated provider page', async () => {
    const f = fixture(); f.lookup.mockResolvedValue([]);
    await expect(f.service.getCheckoutResolution(actor, 'foreign')).resolves.toMatchObject({ status: 'NONE' });
    expect(f.provider.getLowProfileResult).not.toHaveBeenCalled();
  });
  it('selects only captured attempts for the global navigation gate', async () => {
    const f = fixture(); f.lookup.mockRestore();
    const query: any = { getMany: jest.fn().mockResolvedValue([]) };
    for (const method of ['innerJoinAndSelect', 'where', 'andWhere', 'orderBy']) query[method] = jest.fn(() => query);
    (f.service as any).subscriptionRepo.manager.getRepository = () => ({ createQueryBuilder: () => query });
    await f.service.getCheckoutResolution(actor);
    expect(query.andWhere).toHaveBeenCalledWith('attempt.status IN (:...statuses)', { statuses: [Status.CAPTURED] });
    expect(f.provider.getLowProfileResult).not.toHaveBeenCalled();
  });
});
