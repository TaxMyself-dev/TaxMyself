import { paymentProgress, readPaymentProgress } from './payment-progress';
const capturedAt=new Date('2026-12-23T19:30:32Z');
const attempt:any={id:37,status:'CAPTURED',capturedAt,cardcomTransactionId:'123',planId:5};
const sub:any={status:'ACTIVE',planId:5,currentPeriodStart:capturedAt};
describe('customer payment progress mapping',()=>{
  it.each([
    [{},'RECEIPT_PREPARING'],
    [{pdfReady:'0',emailSent:'0'},'RECEIPT_PREPARING'],
    [{pdfReady:'1',emailSent:'0'},'RECEIPT_DELIVERY_PENDING'],
    [{pdfReady:'1',emailSent:'1'},'FINALIZING'],
    [{pdfReady:1},'RECEIPT_DELIVERY_PENDING'],
    [{pdfReady:1,emailSkipped:'NO_RECIPIENT'},'RECEIPT_CONTACT_REQUIRED'],
    [{pdfReady:1,emailSent:1},'FINALIZING'],
  ])('maps receipt evidence %j to %s', (evidence,stage)=>{
    expect(paymentProgress(attempt,sub,evidence)).toMatchObject({paymentConfirmed:true,subscriptionActive:true,stage});
  });
  it('distinguishes activation failure from receipt failure',()=>{
    expect(paymentProgress(attempt,{...sub,status:'TRIAL'},{})).toMatchObject({stage:'ACTIVATION_PENDING',subscriptionActive:false});
    expect(paymentProgress({...attempt,planId:6},sub,{}).subscriptionActive).toBe(false);
  });
  it('uses an activation marker for an upgraded plan within an existing billing period',()=>{
    expect(paymentProgress(attempt,{...sub,currentPeriodStart:new Date('2026-12-01')},{activated:1}).subscriptionActive).toBe(true);
  });
  it('does not treat a zero MySQL activation expression as a confirmed purchased period',()=>{
    expect(paymentProgress(attempt,{...sub,currentPeriodStart:new Date('2026-12-01')},{activated:'0'}).subscriptionActive).toBe(false);
  });
  it('does not call a later canceled subscription an activation in progress',()=>{
    expect(paymentProgress({...attempt,status:'COMPLETED'},{...sub,status:'CANCELED'},{emailSent:1}).stage).toBe('COMPLETED');
  });
  it('preserves completion even if receipt evidence cannot be loaded',async()=>{
    const progress=await readPaymentProgress({query:async()=>{throw Error('db')}} as any,sub,{...attempt,status:'COMPLETED'});
    expect(progress).toMatchObject({paymentConfirmed:true,stage:'COMPLETED'});
  });
  it('retains a missing-recipient message after otherwise successful completion',()=>{
    expect(paymentProgress({...attempt,status:'COMPLETED'},sub,{emailSkipped:'NO_RECIPIENT'}).stage).toBe('RECEIPT_CONTACT_REQUIRED');
  });
  it('keeps captured review separate from unverified payment',()=>{
    expect(paymentProgress({...attempt,status:'MANUAL_REVIEW'},sub,{})).toMatchObject({paymentConfirmed:true,stage:'REVIEW'});
  });
  it('does not erase payment confirmation if progress details cannot be read',async()=>{
    const progress=await readPaymentProgress({query:async()=>{throw Error('db')}} as any,sub,attempt);
    expect(progress).toMatchObject({paymentConfirmed:true,subscriptionActive:true,stage:'DETAILS_UNAVAILABLE'});
  });
});
