import { of, throwError } from 'rxjs';
import { CardcomService } from './cardcom.service';
import { BillingCardcomExecutorService } from './billing-cardcom-executor.service';
import { normalizeCardComReconciliation } from './billing-provider-runtime.service';
import { BillingChargeMode } from '../enums/billing.enums';

const NOT_FOUND = 'ExternalUniqTranId not found - there is not successful transaction for this ExternalUniqTranId';
function adapter() {
  const post=jest.fn();
  const service=new CardcomService({post} as any);
  Object.assign(service,{terminalNumber:'1000',apiName:'mock-api',apiPassword:'mock-password',
    logger:{log:jest.fn(),error:jest.fn()}});
  return {service,post};
}
const request:any={attemptId:5,externalUniqTranId:'ext-5',amountAgorot:5782,
  currency:'ILS',chargeMode:BillingChargeMode.TOKEN_TRANSACTION};
describe('CardCom lookup HTTP and business status handling',()=>{
  it.each([400,401,403,404,408,429,500])('preserves structured status on HTTP %s without sending a charge',async status=>{
    const {service,post}=adapter();
    post.mockReturnValue(throwError(()=>({response:{status,data:{ResponseCode:9998,Description:NOT_FOUND}}})));
    const result=await service.getTransactionByExternalUniqTran('ext-5');
    expect(result).toMatchObject({ResponseCode:9998,Description:NOT_FOUND,LookupHttpStatus:status});
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toContain('/GetTransactionByExternalUniqTran');
    const executor=new BillingCardcomExecutorService(service,{} as any);
    const normalized=normalizeCardComReconciliation(await executor.reconcileCharge(request));
    expect(normalized.kind).toBe('UNKNOWN');
    expect(normalized).toMatchObject({providerResponseCode:9998,providerDescription:NOT_FOUND,
      failureCategory:status===400?'LOOKUP_NOT_FOUND':'LOOKUP_PROVIDER_ERROR'});
  });
  it('preserves structured payment-page lookup responses as well',async()=>{
    const {service,post}=adapter();
    post.mockReturnValue(throwError(()=>({response:{status:400,data:{ResponseCode:5118,Description:'Not paid'}}})));
    expect(await service.getLowProfileResult('page-id')).toMatchObject({ResponseCode:5118,Description:'Not paid',LookupHttpStatus:400});
    expect(post.mock.calls[0][0]).toContain('/LowProfile/GetLpResult');
  });
  it('shows an unknown response code and redacts credentials instead of inventing a payment result',async()=>{
    const {service,post}=adapter();
    post.mockReturnValue(throwError(()=>({response:{status:400,data:{ResponseCode:123456,Description:'unknown mock-api mock-password'}}})));
    const executor=new BillingCardcomExecutorService(service,{} as any);
    const result=normalizeCardComReconciliation(await executor.reconcileCharge(request));
    expect(result).toMatchObject({kind:'UNKNOWN',providerResponseCode:123456,failureCategory:'LOOKUP_NOT_CONFIRMED'});
    expect(result.providerDescription).not.toContain('mock-api');
    expect(result.providerDescription).not.toContain('mock-password');
  });
  it.each([{}, {ResponseCode:0,Description:'success'}, {ResponseCode:'9998',Description:NOT_FOUND}])('rejects malformed or false success HTTP error bodies %j',async data=>{
    const {service,post}=adapter();
    post.mockReturnValue(throwError(()=>({response:{status:400,data}})));
    await expect(service.getTransactionByExternalUniqTran('ext-5')).rejects.toThrow();
  });
  it('does not recognize unrelated code 9998 as a missing transaction',async()=>{
    const {service,post}=adapter();
    post.mockReturnValue(of({status:200,data:{ResponseCode:9998,Description:'No authorized acquirer terminal'}}));
    const executor=new BillingCardcomExecutorService(service,{} as any);
    expect(normalizeCardComReconciliation(await executor.reconcileCharge(request))).toMatchObject({
      kind:'UNKNOWN',failureCategory:'LOOKUP_NOT_CONFIRMED',providerResponseCode:9998,
    });
  });
  it('still verifies transaction amount and terminal before declaring success',async()=>{
    const {service,post}=adapter();const executor=new BillingCardcomExecutorService(service,{} as any);
    post.mockReturnValue(of({status:200,data:{ResponseCode:0,TranzactionId:123,Amount:57.82,TerminalNumber:1000,Description:'Approved'}}));
    expect(normalizeCardComReconciliation(await executor.reconcileCharge(request))).toMatchObject({kind:'CAPTURED',cardcomTransactionId:'123',providerDescription:'Approved'});
    post.mockReturnValue(of({status:200,data:{ResponseCode:0,TranzactionId:123,Amount:1,TerminalNumber:1000}}));
    expect(normalizeCardComReconciliation(await executor.reconcileCharge(request))).toMatchObject({kind:'UNKNOWN',providerResponseCode:0,failureCategory:'LOOKUP_AMOUNT_MISMATCH'});
  });
});
