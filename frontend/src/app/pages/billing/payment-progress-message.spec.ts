import { AuthService } from '../../services/auth.service';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BillingPaymentStatusPage } from './billing-payment-status.page';
import { BillingStateService } from '../../services/billing-state.service';
import { paymentProgressMessage } from './payment-progress-message';

describe('payment progress customer messages',()=>{
  it('distinguishes preparing the receipt from delaying email delivery',()=>{
    const base={paymentConfirmed:true,subscriptionActive:true};
    expect(paymentProgressMessage({...base,stage:'RECEIPT_PREPARING'}).detail).toContain('הכנת הקבלה');
    expect(paymentProgressMessage({...base,stage:'RECEIPT_DELIVERY_PENDING'}).detail).toContain('הקבלה כבר הופקה');
    expect(paymentProgressMessage({...base,stage:'RECEIPT_CONTACT_REQUIRED'}).detail).toContain('כתובת מייל');
    expect(paymentProgressMessage({...base,stage:'FINALIZING'}).detail).not.toContain('הפעלת המנוי');
  });
  for (const [stage,copy] of [
    ['RECEIPT_PREPARING','הכנת הקבלה ושליחתה מתעכבות'],
    ['RECEIPT_DELIVERY_PENDING','הקבלה כבר הופקה'],
    ['RECEIPT_CONTACT_REQUIRED','לא נמצאה כתובת מייל'],
    ['FINALIZING','השלמת הרישום של פרטי התשלום'],
    ['DETAILS_UNAVAILABLE','לא הצלחנו לטעון כרגע את מצב הקבלה'],
  ] as const) {
    it('renders a calm active-subscription page for ' + stage,async()=>{
      TestBed.configureTestingModule({imports:[BillingPaymentStatusPage],providers:[
        provideRouter([]),
        {provide:AuthService,useValue:{getCurrentAuthUser:()=>({uid:'owner'})}},
        {provide:ActivatedRoute,useValue:{snapshot:{queryParamMap:convertToParamMap({})}}},
        {provide:BillingStateService,useValue:{
          billingState:()=>null,
          getCheckoutResolution:async()=>({status:'PENDING',flow:'PLANS',lowProfileId:'lp',progress:{
            paymentConfirmed:true,subscriptionActive:true,stage}}),
          refreshBillingState:async()=>{},setCheckoutReturnContext:()=>{},isPaymentRequired:()=>false,
        }},
      ]});
      const fixture=TestBed.createComponent(BillingPaymentStatusPage);
      fixture.detectChanges();await fixture.whenStable();fixture.detectChanges();
      const text=fixture.nativeElement.textContent;
      expect(fixture.nativeElement.querySelector('h1').textContent).toContain('פעיל');
      expect(text).toContain(copy);expect(text).toContain('כניסה למערכת');
      expect(text).not.toContain('מאמתים את התשלום');
      expect(fixture.nativeElement.querySelector('.spinner')).toBeNull();
      fixture.destroy();
    });
  }
});
