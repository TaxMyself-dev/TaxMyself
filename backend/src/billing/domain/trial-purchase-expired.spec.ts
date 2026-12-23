import { checkTrialPurchase } from './trial-purchase';
import { BillingService } from '../services/billing.service';
describe('paid activation after a trial expires',()=>{
  const owner='owner'; const end=new Date('2026-12-01T10:00:00Z');
  const sub:any={status:'TRIAL_EXPIRED',planId:5,paymentMethodId:9,trialEnd:end};
  const event:any={id:17,metadata:{command:'READY',planId:5,trialEnd:end.toISOString()}};
  it('allows explicit approval of the matching expired enrollment',()=>{
    expect(()=>checkTrialPurchase(sub,event,5,17)).not.toThrow();
    expect(()=>checkTrialPurchase({...sub,status:'TRIAL'},event,5,17)).not.toThrow();
  });
  it('still rejects missing approval, wrong enrollment, plan or active status',()=>{
    expect(()=>checkTrialPurchase(sub,event,5)).toThrow();
    expect(()=>checkTrialPurchase(sub,event,5,18)).toThrow();
    expect(()=>checkTrialPurchase(sub,event,6,17)).toThrow();
    expect(()=>checkTrialPurchase({...sub,status:'ACTIVE'},event,5,17)).toThrow();
  });
  it('includes a current renewal date in the expired-trial preview',async()=>{
    jest.useFakeTimers().setSystemTime(new Date('2026-12-23T10:00:00Z'));
    try {
      const service:any=Object.assign(Object.create(BillingService.prototype),{
        subscriptionRepo:{findOne:async()=>sub},
        pricingService:{calculateCheckoutPrice:async()=>({originalAmountAgorot:11800,finalAmountAgorot:11800,amountBeforeVatAgorot:10000,vatAmountAgorot:1800,currency:'ILS'})},
      });
      expect(await service.previewCheckout(owner,{planId:5})).toMatchObject({nextBillingDate:'2027-01-23'});
    }finally{jest.useRealTimers();}
  });
});
