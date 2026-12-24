import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { OwnerPaymentAttemptsComponent } from './owner-payment-attempts.component';
import { OwnerPaymentAttemptsService } from '../../services/owner-payment-attempts.service';
import { BillingStateService } from '../../services/billing-state.service';

describe('owner payment status UI', () => {
  let fixture: any, page: OwnerPaymentAttemptsComponent, api: any;
  const payment = () => ({id:5,amountAgorot:5782,currency:'ILS',createdAt:'2026-10-21T00:04:10Z',
    status:'MANUAL_REVIEW',lastCheckedAt:null,stateVersion:2,active:true,canCheck:true,
    canCancel:false,canComplete:false,needsSupport:true,isHosted:false});
  beforeEach(async()=>{
    api = { list:jasmine.createSpy().and.resolveTo([payment()]),act:jasmine.createSpy() };
    await TestBed.configureTestingModule({imports:[OwnerPaymentAttemptsComponent],providers:[
      provideRouter([]),{provide:OwnerPaymentAttemptsService,useValue:api},
      {provide:BillingStateService,useValue:{refreshBillingState:jasmine.createSpy().and.resolveTo()}}
    ]}).compileComponents();
    fixture=TestBed.createComponent(OwnerPaymentAttemptsComponent);page=fixture.componentInstance;
    fixture.detectChanges();await fixture.whenStable();fixture.detectChanges();
  });
  it('shows amount, date, Hebrew status and an explicit check, with no unsafe cancellation',()=>{
    const text=fixture.nativeElement.textContent;
    expect(text).toContain('57.82');expect(text).toContain('21.10.2026');
    expect(text).toContain('נדרשת בדיקה');expect(text).toContain('בדיקת מצב תשלום');
    expect(text).not.toContain('ביטול תהליך התשלום');expect(text).toContain('לתמיכה');
    expect(api.act).not.toHaveBeenCalled();
  });
  it('shows the provider outcome without opening another payment and preserves errors',async()=>{
    api.act.and.resolveTo([{...payment(),status:'COMPLETED',active:false,canCheck:false}]);
    await page.act(page.rows()[0],'CHECK');fixture.detectChanges();
    expect(api.act).toHaveBeenCalledWith(jasmine.objectContaining({id:5,stateVersion:2}),'CHECK');
    expect(fixture.nativeElement.textContent).toContain('התשלום הושלם בהצלחה');
    expect(fixture.nativeElement.textContent).not.toContain('בדיקת מצב תשלום');
    api.act.and.rejectWith(new Error('private provider body'));
    await page.act(payment(),'CHECK');fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('אין לבצע תשלום נוסף');
    expect(fixture.nativeElement.textContent).not.toContain('private provider body');
  });
  it('distinguishes a failed provider lookup from an inconclusive payment result on the payment card',async()=>{
    api.act.and.resolveTo([{...payment(),lastCheckOutcome:'UNAVAILABLE'}]);
    await page.act(page.rows()[0],'CHECK');fixture.detectChanges();
    let result=fixture.nativeElement.querySelector('article .check-result');
    expect(result.textContent).toContain('בדיקת מצב התשלום נכשלה');
    expect(result.textContent).toContain('עדיין לא ידוע אם הכסף נגבה');
    api.act.and.resolveTo([{...payment(),lastCheckOutcome:'UNCONFIRMED'}]);
    await page.act(page.rows()[0],'CHECK');fixture.detectChanges();
    result=fixture.nativeElement.querySelector('article .check-result');
    expect(result.textContent).toContain('עדיין לא ניתן לקבוע');
    expect(result.textContent).not.toContain('נכשלה');
  });
  it('shows the persisted failed check after reloading the page',()=>{
    page.rows.set([{...payment(),lastCheckOutcome:'UNAVAILABLE'}]);fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('article .check-result').textContent).toContain('הבדיקה האחרונה נכשלה');
  });
  it('keeps a successful cancellation result visible in the compact panel',async()=>{
    fixture.componentRef.setInput('compact',true);
    api.act.and.resolveTo([{...payment(),status:'CANCELED',active:false,canCheck:false}]);
    await page.act({...payment(),canCancel:true},'CANCEL');fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('article .check-result').textContent).toContain('תהליך התשלום בוטל');
  });
  it('shows a customer explanation without provider details and requires confirmation before canceling not-found',async()=>{
    const notFound={...payment(),lastCheckOutcome:'NOT_FOUND',providerResponseCode:9998,
      providerDescription:'ExternalUniqTranId not found',canCancel:true};
    api.act.and.resolveTo([notFound]);
    await page.act(payment(),'CHECK');fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('לא נמצא תשלום עבור הניסיון הזה');
    expect(fixture.nativeElement.textContent).not.toContain('9998');
    expect(fixture.nativeElement.textContent).not.toContain('ExternalUniqTranId not found');
    page.openCancellation(5);fixture.detectChanges();
    let confirm=[...fixture.nativeElement.querySelectorAll('button')].find((b:any)=>b.textContent.includes('אישור ביטול הניסיון')) as any;
    expect(confirm.disabled).toBeTrue();
    api.act.calls.reset();await page.act(notFound as any,'CANCEL');
    expect(api.act).not.toHaveBeenCalled();
    const checkbox=fixture.nativeElement.querySelector('input[type=checkbox]');
    checkbox.click();fixture.detectChanges();
    expect(confirm.disabled).toBeFalse();
    api.act.and.resolveTo([{...notFound,status:'CANCELED',active:false,canCancel:false}]);
    confirm.click();await fixture.whenStable();fixture.detectChanges();
    expect(api.act).toHaveBeenCalledWith(jasmine.objectContaining({id:5}),'CANCEL');
    expect(fixture.nativeElement.textContent).toContain('תהליך התשלום בוטל באפליקציה');
  });
  it('keeps unfamiliar provider response details out of customer copy',()=>{
    page.rows.set([{...payment(),providerResponseCode:123456,providerDescription:'Provider explanation'}]);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('123456');
    expect(fixture.nativeElement.textContent).not.toContain('Provider explanation');
    expect(fixture.nativeElement.textContent).not.toContain('התשלום נדחה');
  });
  it('never promises a cancellation button when cancellation is unavailable',async()=>{
    api.act.and.resolveTo([{...payment(),lastCheckOutcome:'NOT_FOUND',canCancel:false}]);
    await page.act(payment(),'CHECK');fixture.detectChanges();
    const text=fixture.nativeElement.textContent;
    expect(text).toContain('לא ניתן לבטל כרגע');
    expect(text).not.toContain('באמצעות הכפתור');
    expect([...fixture.nativeElement.querySelectorAll('button')].some((b:any)=>b.textContent.includes('ביטול'))).toBeFalse();
  });
  it('asks for cancellation confirmation and explains late payments',()=>{
    page.rows.set([{...payment(),canCancel:true,isHosted:true}]);fixture.detectChanges();
    const button=[...fixture.nativeElement.querySelectorAll('button')].find((b:any)=>b.textContent.includes('ביטול תהליך')) as any;
    button.click();fixture.detectChanges();
    expect(api.act).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('אינו החזר כספי');
    expect(fixture.nativeElement.textContent).toContain('סגרתי את חלון התשלום');
  });
  it('describes an active subscription with a delayed receipt without claiming activation is pending',()=>{
    page.rows.set([{...payment(),status:'CAPTURED',canComplete:true,canCheck:false,
      progress:{paymentConfirmed:true,subscriptionActive:true,stage:'RECEIPT_PREPARING'}}] as any);
    fixture.detectChanges();
    const text=fixture.nativeElement.textContent;
    expect(text).toContain('המנוי שלך פעיל');expect(text).toContain('הכנת הקבלה');
    expect(text).toContain('ניסיון נוסף להשלמת הטיפול');
    expect(text).not.toContain('השלמת הפעלת המנוי');
  });
  it('exposes completion only for verified funds',()=>{
    page.rows.set([{...payment(),status:'CAPTURED',canComplete:true,canCheck:false}]);fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('השלמת הטיפול בתשלום');
    expect(fixture.nativeElement.textContent).toContain('ללא חיוב נוסף');
  });
  it('disables duplicate actions while a check is pending',async()=>{
    let finish:any;api.act.and.returnValue(new Promise(resolve=>finish=resolve));
    const p=page.act(payment(),'CHECK');
    await page.act(payment(),'CHECK');fixture.detectChanges();
    expect(api.act).toHaveBeenCalledTimes(1);
    expect(fixture.nativeElement.querySelector('button').disabled).toBeTrue();
    finish([payment()]);await p;
  });
  it('keeps closed history out of the compact plans panel',()=>{
    fixture.componentRef.setInput('compact',true);
    page.rows.set([{...payment(),active:false}]);fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('article')).toBeNull();
    expect(fixture.nativeElement.querySelector('a').getAttribute('href')).toBe('/billing/payment-attempts');
  });
  it('keeps shared controls and long cancellation labels inside narrow payment cards',()=>{
    const hydrated=document.documentElement.classList.contains('hydrated');document.documentElement.classList.add('hydrated');
    try {
      page.rows.set([{...payment(),canCancel:true,isHosted:true}]);page.openCancellation(5);fixture.detectChanges();
      const root=fixture.nativeElement as HTMLElement;
      expect(root.querySelectorAll('app-p-button').length).toBeGreaterThan(0);
      for(const width of [320,390,820]) {
        root.style.width=width+'px';
        expect(root.getBoundingClientRect().width).toBeGreaterThan(0);
        expect(root.scrollWidth).withContext('payment width '+width).toBeLessThanOrEqual(width+1);
      }
    } finally {if(!hydrated)document.documentElement.classList.remove('hydrated');}
  });

});
