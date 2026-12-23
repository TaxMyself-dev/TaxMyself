import { OwnerPaymentAttemptsService } from './owner-payment-attempts.service';
import { BillingAttemptOrchestrationService as Orchestration } from './billing-attempt-orchestration.service';
import { BillingAttemptStatus as S, BillingChargeMode as M } from '../enums/billing.enums';
import { BillingAttempt } from '../entities/billing-attempt.entity';
import { BillingEvent } from '../entities/billing-event.entity';

const actor = {actorFirebaseId: 'owner', subjectFirebaseId: 'owner'};
function row(patch: any = {}) {
  return {id: 5, operation:'CHARGE', status: S.MANUAL_REVIEW, stateVersion: 2, chargeMode: M.TOKEN_TRANSACTION,
    amountAgorot: 5782, currency:'ILS', createdAt: new Date(Date.now() - 600_000),
    obligation:{activeAttemptId:5,status:'OPEN'}, ...patch};
}
function fixture(attempt = row()) {
  const query: any = {innerJoinAndSelect:jest.fn().mockReturnThis(),where:jest.fn().mockReturnThis(),
    orderBy:jest.fn().mockReturnThis(),take:jest.fn().mockReturnThis(),andWhere:jest.fn().mockReturnThis(),
    clone:jest.fn().mockReturnThis(), getMany:jest.fn().mockResolvedValue([attempt])};
  const db:any = {manager:{findOneBy:jest.fn().mockResolvedValue({id:7})},
    getRepository:()=>({createQueryBuilder:()=>query})};
  const resolution:any = {resolve:jest.fn().mockResolvedValue({})};
  const orchestration:any = {cancelOwnerCheckout:jest.fn().mockResolvedValue({})};
  const service = new OwnerPaymentAttemptsService(db,resolution,orchestration);
  return {service,db,query,resolution,orchestration,attempt};
}

describe('owner payment investigation',()=>{
  it('shows historical unresolved token payments without disclosing provider identifiers',async()=>{
    const {service}=fixture(row({cardcomExternalUniqTranId:'private',paymentMethodId:21}));
    const [view]=await service.list(actor);
    expect(view).toMatchObject({id:5,amountAgorot:5782,status:S.MANUAL_REVIEW,canCheck:true,canCancel:false,canComplete:false,needsSupport:true});
    expect(view).not.toHaveProperty('paymentMethodId');
    expect(view).not.toHaveProperty('cardcomExternalUniqTranId');
  });
  it('offers cancellation immediately when a database timestamp rounded up to the next second',async()=>{
    const now=new Date('2026-12-23T19:20:41.800Z');jest.useFakeTimers().setSystemTime(now);
    try {
      const {service}=fixture(row({failureCategory:'LOOKUP_NOT_FOUND',providerResponseCode:9998,
        lastReconciledAt:new Date('2026-12-23T19:20:42Z')}));
      expect((await service.list(actor))[0].canCancel).toBe(true);
    } finally {jest.useRealTimers();}
  });
  it('offers an explicit not-found outcome and local cancellation while retaining provider details',async()=>{
    const {service}=fixture(row({failureCategory:'LOOKUP_NOT_FOUND',providerResponseCode:9998,
      providerDescription:'ExternalUniqTranId not found',lastReconciledAt:new Date()}));
    expect((await service.list(actor))[0]).toMatchObject({canCancel:true,lastCheckOutcome:'NOT_FOUND',providerResponseCode:9998});
  });
  it.each(['RECONCILIATION_ERROR','TRANSPORT_ERROR'])('exposes a sanitized failed-check outcome for %s',async failureCategory=>{
    const {service}=fixture(row({failureCategory,lastReconciledAt:new Date()}));
    const [view]=await service.list(actor);
    expect(view.lastCheckOutcome).toBe('UNAVAILABLE');
    expect(view).not.toHaveProperty('failureCategory');
  });
  it('keeps an inconclusive provider reply separate from lookup failure',async()=>{
    const {service}=fixture(row({failureCategory:'UNVERIFIED_LOOKUP_RESULT',lastReconciledAt:new Date()}));
    expect((await service.list(actor))[0].lastCheckOutcome).toBe('UNCONFIRMED');
  });
  it.each([{subjectFirebaseId:'client'}, {isDelegatedAccess:true},{isAdminImpersonation:true}])('rejects represented access %j',async flags=>{
    const {service,db}=fixture();
    await expect(service.list({...actor,...flags})).rejects.toThrow();
    expect(db.manager.findOneBy).not.toHaveBeenCalled();
  });
  it('keeps reads free of provider calls and sends an explicit owner check through existing reconciliation',async()=>{
    const {service,resolution}=fixture();
    await service.list(actor);expect(resolution.resolve).not.toHaveBeenCalled();
    await service.act(actor,5,'CHECK',2);
    expect(resolution.resolve).toHaveBeenCalledWith(7,5,'owner',expect.objectContaining({action:'CHECK_PROVIDER',expectedStateVersion:2}),'owner');
  });
  it('only offers completion for a verified capture, without opening a new checkout',async()=>{
    const {service,resolution}=fixture(row({status:S.CAPTURED,cardcomTransactionId:'verified',capturedAt:new Date()}));
    expect((await service.list(actor))[0]).toMatchObject({canComplete:true,canCancel:false,canCheck:false});
    await service.act(actor,5,'COMPLETE',2);
    expect(resolution.resolve.mock.calls[0][3].action).toBe('COMPLETE_CAPTURED');
  });
  it.each(['CANCEL','COMPLETE'])('does not allow %s of an uncertain token charge',async action=>{
    const {service,resolution,orchestration}=fixture();
    await expect(service.act(actor,5,action as any,2)).rejects.toThrow();
    expect(resolution.resolve).not.toHaveBeenCalled();expect(orchestration.cancelOwnerCheckout).not.toHaveBeenCalled();
  });
  it('rejects stale versions and other owners attempt ids',async()=>{
    const {service,resolution}=fixture();
    await expect(service.act(actor,5,'CHECK',1)).rejects.toThrow();
    await expect(service.act(actor,6,'CHECK',2)).rejects.toThrow();
    expect(resolution.resolve).not.toHaveBeenCalled();
  });
  it('does not expose actions while leased or for inactive debts',async()=>{
    for(const patch of [{leaseOwner:'other',leaseExpiresAt:new Date(Date.now()+60000)},{obligation:{activeAttemptId:9,status:'OPEN'}}]){
      const {service}=fixture(row(patch));
      expect((await service.list(actor))[0]).toMatchObject({canCheck:false,canComplete:false,canCancel:false});
    }
  });
});

function cancelFixture(patch:any={}) {
  const attempt=row({status:S.AWAITING_CUSTOMER,chargeMode:M.LOW_PROFILE_HOSTED,cardcomLowProfileId:'page',...patch});
  const debts=[{activeAttemptId:5,status:'OPEN',version:0}];
  const manager:any={save:jest.fn(async(_entity,value)=>value),create:(_entity,value)=>value};
  const service:any=Object.assign(Object.create(Orchestration.prototype),{
    inTransaction:async fn=>fn(manager),lockSubscriptionOfAttempt:async()=>({id:7,firebaseId:'owner'}),
    lockAttempt:async()=>attempt,loadAttemptObligations:async()=>debts,
  });
  return {service,attempt,debts,manager};
}
describe('owner checkout cancellation',()=>{
  it('closes only the reservation and records an audit, keeping late payment correlation',async()=>{
    const {service,attempt,debts,manager}=cancelFixture();
    await service.cancelOwnerCheckout('owner',5,2);
    expect(attempt).toMatchObject({status:S.CANCELED,cardcomLowProfileId:'page',stateVersion:3});
    expect(debts[0].activeAttemptId).toBeNull();
    expect(manager.save).toHaveBeenCalledWith(BillingEvent,expect.objectContaining({metadata:expect.objectContaining({kind:'OWNER_CANCELED_CHECKOUT'})}));
  });
  it.each([
    {operation:'REFUND'},
    {chargeMode:M.TOKEN_TRANSACTION,status:S.MANUAL_REVIEW},
    {status:S.CAPTURED,capturedAt:new Date(),cardcomTransactionId:'transaction'},
    {leaseOwner:'other',leaseExpiresAt:new Date(Date.now()+60000)},
    {createdAt:new Date()},
    {stateVersion:3},
  ])('rejects uncertain, captured, new, leased or stale attempts %j',async patch=>{
    const {service,manager}=cancelFixture(patch);
    await expect(service.cancelOwnerCheckout('owner',5,2)).rejects.toThrow();
    expect(manager.save).not.toHaveBeenCalledWith(BillingAttempt,expect.anything());
  });
  it('accepts a rounded-up lookup time under the cancellation lock',async()=>{
    const now=new Date('2026-12-23T19:20:41.800Z');jest.useFakeTimers().setSystemTime(now);
    try {
      const {service,attempt}=cancelFixture({chargeMode:M.TOKEN_TRANSACTION,status:S.MANUAL_REVIEW,
        failureCategory:'LOOKUP_NOT_FOUND',providerResponseCode:9998,lastReconciledAt:new Date('2026-12-23T19:20:42Z')});
      await service.cancelOwnerCheckout('owner',5,2,true);
      expect(attempt.status).toBe(S.CANCELED);
    } finally {jest.useRealTimers();}
  });
  it('allows local cancellation after a fresh exact not-found reply and explicit confirmation',async()=>{
    const {service,attempt,debts}=cancelFixture({chargeMode:M.TOKEN_TRANSACTION,status:S.MANUAL_REVIEW,
      failureCategory:'LOOKUP_NOT_FOUND',providerResponseCode:9998,lastReconciledAt:new Date()});
    await service.cancelOwnerCheckout('owner',5,2,true);
    expect(attempt.status).toBe(S.CANCELED);expect(debts[0].activeAttemptId).toBeNull();
  });
  it.each([
    {lastReconciledAt:new Date(Date.now()-11*60000)},
    {lastReconciledAt:new Date(Date.now()+60000)},
    {failureCategory:'RECONCILIATION_ERROR'},
    {failureCategory:'LOOKUP_PROVIDER_ERROR'},
    {providerResponseCode:999},
  ])('rejects stale or superseded not-found evidence %j',async patch=>{
    const {service}=cancelFixture({chargeMode:M.TOKEN_TRANSACTION,status:S.MANUAL_REVIEW,
      failureCategory:'LOOKUP_NOT_FOUND',providerResponseCode:9998,lastReconciledAt:new Date(),...patch});
    await expect(service.cancelOwnerCheckout('owner',5,2,true)).rejects.toThrow();
  });
  it('requires owner confirmation even when not-found evidence is fresh',async()=>{
    const {service}=cancelFixture({chargeMode:M.TOKEN_TRANSACTION,status:S.MANUAL_REVIEW,
      failureCategory:'LOOKUP_NOT_FOUND',providerResponseCode:9998,lastReconciledAt:new Date()});
    await expect(service.cancelOwnerCheckout('owner',5,2)).rejects.toThrow();
  });
  it('checks ownership again inside the lock',async()=>{
    const {service,manager}=cancelFixture();
    await expect(service.cancelOwnerCheckout('client',5,2)).rejects.toThrow();
    expect(manager.save).not.toHaveBeenCalled();
  });
});
