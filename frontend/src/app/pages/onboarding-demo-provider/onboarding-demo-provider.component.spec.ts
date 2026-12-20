import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { OnboardingDemoProviderComponent } from './onboarding-demo-provider.component';

describe('OnboardingDemoProviderComponent',()=>{
  let component:OnboardingDemoProviderComponent,http:HttpTestingController;
  beforeEach(async()=>{
    await TestBed.configureTestingModule({imports:[OnboardingDemoProviderComponent,HttpClientTestingModule],providers:[provideRouter([])]}).compileComponents();
    component=TestBed.createComponent(OnboardingDemoProviderComponent).componentInstance;
    component.apiRoot='http://localhost:3024/';http=TestBed.inject(HttpTestingController);
  });
  afterEach(()=>http.verify());
  const status=(id:string)=>`http://localhost:3024/demo-data/onboarding/connections/${id}`;
  it('loads status and choices from the server on refresh',async()=>{
    component.attemptId='owned-attempt';const done=component.refresh();
    http.expectOne(status('owned-attempt')).flush({authorization:'started',provider:'bank',selection:[]});
    http.expectOne(status('owned-attempt')+'/choices').flush({sources:[{sourceName:'9421'}]});
    await done;expect(component.state.authorization).toBe('started');expect(component.choices.sources.length).toBe(1);
  });
  it('ignores old responses after switching owner context',async()=>{
    component.attemptId='old';const old=component.refresh();
    const oldStatus=http.expectOne(status('old')),oldChoices=http.expectOne(status('old')+'/choices');
    component.attemptId='new';component.ngOnChanges();
    http.expectOne(status('new')).flush({authorization:'started',selection:[]});
    http.expectOne(status('new')+'/choices').flush({sources:[]});
    oldStatus.flush({authorization:'verified',selection:['old-owner-source']});oldChoices.flush({sources:[{sourceName:'old-owner-source'}]});
    await old;await Promise.resolve();expect(component.selection).toEqual([]);expect(component.state.authorization).toBe('started');
  });
  it('returns only the server-defined origin enum',()=>{
    spyOn(component.returned,'emit');component.state={returnTarget:'https://example.invalid'};component.returnToHost();expect(component.returned.emit).not.toHaveBeenCalled();
    component.state={returnTarget:'settings-connections'};component.returnToHost();expect(component.returned.emit).toHaveBeenCalledWith('settings-connections');
  });
  it('clears prior-owner responses when only the authenticated owner changes',async()=>{
    component.ownerUid='first';component.attemptId='first-attempt';const old=component.refresh();
    const oldStatus=http.expectOne(status('first-attempt')),oldChoices=http.expectOne(status('first-attempt')+'/choices');
    component.ownerUid='second';component.ngOnChanges();
    http.expectOne(status('first-attempt')).flush({}, {status:403,statusText:'Forbidden'});
    http.expectOne(status('first-attempt')+'/choices').flush({}, {status:403,statusText:'Forbidden'});
    oldStatus.flush({authorization:'verified',selection:['private-first-owner']});oldChoices.flush({sources:[{sourceName:'private-first-owner'}]});
    await old;await Promise.resolve();expect(component.state).toBeNull();expect(component.selection).toEqual([]);
    });
  it('connects both synthetic providers in one attempt and returns to onboarding', async () => {
    const fixture = TestBed.createComponent(OnboardingDemoProviderComponent);
    const demo = fixture.componentInstance;
    fixture.componentRef.setInput('ownerUid', 'demo-owner');
    demo.apiRoot = component.apiRoot;
    const returnSpy = jasmine.createSpy('return');
    demo.returned.subscribe(returnSpy);
    const click = (label: string) => {
      fixture.detectChanges();
      const root: HTMLElement = fixture.nativeElement;
      const button = Array.from(root.querySelectorAll('button')).find(el => el.textContent?.trim() === label);
      expect(button).withContext(label).toBeDefined();
      button!.click();
    };
    // Set up the required input before loading the local attempt state.
    demo.attemptId = '';
    fixture.detectChanges();
    demo.attemptId = 'bank';
    demo.state = { provider: 'bank', authorization: 'started' };
    demo.choices = { sources: [
      { sourceName: '99000001', sourceType: 'BANK_ACCOUNT' },
      { sourceName: '99000002', sourceType: 'BANK_ACCOUNT' },
      { sourceName: '3401', sourceType: 'CREDIT_CARD' },
    ] };
    click('בחירת מקור מידע');
    click('בנק הפועלים');
    click('אישור ומעבר אל בנק הפועלים');
    click('חשבון לדוגמה · •••• 0001');
    click('סקירת ההרשאה');
    click('חזרה');
    expect(demo.providerSelection).toEqual(['99000001']);
    click('סקירת ההרשאה');
    click('אישור וחזרה לפיזבק');
    click('שיתוף מידע ממקור נוסף');
    click('מקס');
    click('אישור ומעבר אל מקס');
    click('אימות מדומה והמשך');
    click('כרטיס לדוגמה · •••• 3401');
    click('סקירת ההרשאה');
    click('אישור וחזרה לפיזבק');
    click('סיום ושמירת החיבורים');
    const request = http.expectOne(status('bank') + '/outcome');
    expect(request.request.body.selection).toEqual(['99000001', '3401']);
    expect(returnSpy).not.toHaveBeenCalled();
    request.flush({ authorization: 'verified', returnTarget: 'onboarding-connections' });
    await fixture.whenStable();
    expect(returnSpy).toHaveBeenCalledOnceWith('onboarding-connections');
  });

  it('connects a Gmail fixture after both confirmation steps and returns to onboarding', async () => {
    const fixture = TestBed.createComponent(OnboardingDemoProviderComponent);
    fixture.componentRef.setInput('ownerUid', 'demo-owner');
    fixture.detectChanges();
    fixture.componentInstance.state = { provider: 'gmail', authorization: 'started' };
    fixture.componentInstance.choices = { mailboxes: [{ key: 'primary', email: 'demo@example.invalid' }] };
    fixture.detectChanges();
    const demo = fixture.componentInstance;
    demo.attemptId = 'gmail';
    demo.apiRoot = component.apiRoot;
    const returned = jasmine.createSpy('return');
    demo.returned.subscribe(returned);

    const click = (label: string) => {
      fixture.detectChanges();
      const root: HTMLElement = fixture.nativeElement;
      const button = Array.from(root.querySelectorAll('button')).find(el => el.textContent?.trim() === label);
      expect(button).withContext(label).toBeDefined();
      button!.click();
    };
    click('המשך לבחירת תיבה');
    click('demo@example.invalid');
    http.expectNone(status('gmail') + '/outcome');
    click('המשך להרשאות');
    http.expectNone(status('gmail') + '/outcome');
    click('אישור וחיבור Gmail');
    const request = http.expectOne(status('gmail') + '/outcome');
    expect(request.request.body).toEqual({ outcome: 'success', selection: [], mailboxKey: 'primary' });
    request.flush({ provider: 'gmail', authorization: 'verified', origin: 'onboarding', returnTarget: 'onboarding-connections' });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Gmail התחבר בהצלחה');
    expect(returned).not.toHaveBeenCalled();
    click('חזרה ל־Keepintax');
    expect(returned).toHaveBeenCalledOnceWith('onboarding-connections');
  });
  it('keeps explicit document collection available after Gmail connects from settings', () => {
    const fixture = TestBed.createComponent(OnboardingDemoProviderComponent);
    fixture.componentRef.setInput('ownerUid', 'demo-owner');
    fixture.detectChanges();
    const demo = fixture.componentInstance;
    demo.state = { provider: 'gmail', authorization: 'verified', origin: 'settings' };
    demo.gmailStep = 'success';
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Gmail התחבר בהצלחה');
    expect(fixture.nativeElement.textContent).toContain('התחל איסוף ממתין');
  });
});
