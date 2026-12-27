import { fakeAsync, flushMicrotasks, TestBed, tick } from '@angular/core/testing';
import { OnboardingDemoPageComponent } from './onboarding-demo-page.component';
import { MyAgentService } from '../../components/my-agent/my-agent.service';
import { provideRouter } from '@angular/router';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { OnboardingDemoProviderComponent } from './onboarding-demo-provider.component';

describe('OnboardingDemoProviderComponent',()=>{
  let component:OnboardingDemoProviderComponent,http:HttpTestingController;
  beforeEach(async()=>{
    await TestBed.configureTestingModule({imports:[OnboardingDemoPageComponent,OnboardingDemoProviderComponent,HttpClientTestingModule],providers:[provideRouter([]), {provide: MyAgentService, useValue: {context: () => "owner"}}]}).compileComponents();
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
  const tamarSources = [
    { sourceName: '99420001', sourceType: 'BANK_ACCOUNT' },
    { sourceName: '9421', sourceType: 'CREDIT_CARD', includedWithAccount: '99420001' },
    { sourceName: '99420002', sourceType: 'BANK_ACCOUNT' },
    { sourceName: '9423', sourceType: 'CREDIT_CARD' },
  ];
  it('shares only the independent card in a separate Max attempt and removes a deselected bank card', fakeAsync(() => {
    component.choices = {sources: tamarSources};
    component.startBankProvider('card');
    expect(component.providerSources.map(s => s.sourceName)).toEqual(['9423']);
    component.toggleProviderSource('9423');
    component.approveBankProvider();
    expect(component.selection).toEqual(['9423']);
    component.startBankProvider('bank');
    component.toggleProviderSource('99420001');
    component.approveBankProvider();
    expect(component.selection).toEqual(['99420001', '9421', '9423']);
    component.startBankProvider('bank');
    component.toggleProviderSource('99420001');
    component.toggleProviderSource('99420002');
    component.approveBankProvider();
    expect(component.selection).toEqual(['99420002', '9423']);
    tick(850);
  }));

  it('connects both synthetic providers in one attempt and returns to onboarding', fakeAsync(() => {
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
    fixture.detectChanges();
    demo.attemptId = 'bank';
    void demo.refresh();
    http.expectOne(status('bank')).flush({ provider: 'bank', authorization: 'started' });
    http.expectOne(status('bank') + '/choices').flush({ sources: tamarSources });
    flushMicrotasks();
    const root: HTMLElement = fixture.nativeElement;
    fixture.detectChanges();
    expect(root.querySelector('[role=status]')?.textContent).toContain('מעבירים אותך לפיזבק');
    expect(root.textContent).not.toContain('הדגם תקלה');
    expect(root.textContent).not.toContain('בדוק מצב מהשרת');
    tick(850);
    fixture.detectChanges();
    // Ionic hides the document until hydration, which this component fixture skips.
    click('מקור מידע');
    fixture.detectChanges();
    const html = document.documentElement;
    const wasHydrated = html.classList.contains('hydrated');
    html.classList.add('hydrated');
    try {
      root.style.display = 'block';
      const panel = root.querySelector<HTMLElement>('.finance-demo')!;
      expect(panel.offsetHeight)
        .withContext('fixture must be connected and visible in the browser')
        .toBeGreaterThan(250);
      for (const width of [940, 360]) {
        root.style.width = width + 'px';
        const choices = Array.from(root.querySelectorAll<HTMLElement>('.finance-providers article'));
        expect(choices.length).toBe(2);
        for (const choice of choices) {
          expect(choice.offsetHeight).withContext('container width ' + width).toBeGreaterThan(0);
          expect(choice.scrollWidth).withContext('container width ' + width).toBeLessThanOrEqual(choice.clientWidth + 1);
        }
      }
    } finally {
      root.style.width = '';
      if (!wasHydrated) html.classList.remove('hydrated');
    }

    const verifyProvider = (provider: string, destination: string) => {
      click('בחירת ' + provider);
      fixture.detectChanges();
      flushMicrotasks();
      fixture.detectChanges();
      const kinds = root.querySelectorAll<HTMLInputElement>('.finance-account-kind input[type="radio"]');
      expect(kinds.length).toBe(destination === 'bank' ? 3 : 2);
      expect(kinds[0].checked).toBeTrue();
      kinds[1].click();
      fixture.detectChanges();
      expect(kinds[1].checked).toBeTrue();
      click('המשך להרשאות');
      fixture.detectChanges();
      const durationGrid = root.querySelector<HTMLElement>('.finance-durations')!;
      const htmlWasHydrated = html.classList.contains('hydrated');
      html.classList.add('hydrated');
      try {
        for (const width of [940, 360]) {
          root.style.width = width + 'px';
          expect(durationGrid.clientWidth).toBeGreaterThan(0);
          expect(durationGrid.scrollWidth).toBeLessThanOrEqual(durationGrid.clientWidth + 1);
        }
      } finally {
        root.style.width = '';
        if (!htmlWasHydrated) html.classList.remove('hydrated');
      }
      const consent = root.querySelector<HTMLInputElement>('#finance-sharing-consent')!;
      expect(consent.checked).toBeFalse();
      consent.click();
      click('אישור ומעבר אל ' + provider);
      fixture.detectChanges();
      expect(root.querySelector('[role=status]')?.textContent).toContain('מעבירים אותך אל ' + provider);
      tick(850);
      fixture.detectChanges();
      expect(root.querySelector('.finance-demo')?.getAttribute('data-destination')).toBe(destination);
      const input = root.querySelector<HTMLInputElement>('[aria-label="קוד אימות"]')!;
      const confirm = Array.from(root.querySelectorAll('button')).find(button => button.textContent?.trim() === 'אישור זהות והמשך')!;
      expect(confirm.disabled).toBeTrue();
      input.value = '123456789';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      expect(confirm.disabled).toBeTrue();
      input.value = demo.demoIdentity;
      input.dispatchEvent(new Event('input'));
      click('אישור זהות והמשך');
    };

    verifyProvider('בנק הפועלים', 'bank');
    click('חשבון · •••• 0001 + כרטיס בנקאי •••• 9421');
    click('חשבון · •••• 0002');
    click('סקירת ההרשאה');
    click('חזרה');
    expect(demo.providerSelection).toEqual(['99420001', '99420002']);
    click('סקירת ההרשאה');
    click('אישור וחזרה לפיזבק');
    fixture.detectChanges();
    expect(root.querySelector('[role=status]')?.textContent).toContain('מעבירים את האישור לפיזבק');
    tick(850);
    expect(demo.selection).toEqual(['99420001', '9421', '99420002']);
    click('שיתוף מידע ממקור נוסף');
    verifyProvider('מקס', 'card');
    click('כרטיס · •••• 9423');
    click('סקירת ההרשאה');
    click('אישור וחזרה לפיזבק');
    tick(850);
    click('סיום וחזרה ל־Keepintax');
    const request = http.expectOne(status('bank') + '/outcome');
    expect(request.request.body).toEqual({ outcome: 'success', selection: ['99420001', '9421', '99420002', '9423'], mailboxKey: '' });
    expect(returnSpy).not.toHaveBeenCalled();
    request.flush({ authorization: 'verified', returnTarget: 'onboarding-connections' });
    flushMicrotasks();
    expect(returnSpy).toHaveBeenCalledOnceWith('onboarding-connections');
  }));

  it('centers the Gmail flow inside the routed page below navigation', () => {
    const fixture = TestBed.createComponent(OnboardingDemoPageComponent);
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    const provider = fixture.debugElement.children[0].componentInstance as OnboardingDemoProviderComponent;
    provider.state = { provider: 'gmail', authorization: 'started' };
    provider.choices = {mailboxes: [{key: 'primary', email: 'licensed-primary@gmail.example.invalid'}]};
    const html = document.documentElement;
    const hydrated = html.classList.contains('hydrated');
    html.classList.add('hydrated');
    try {
      page.style.height = '900px';
      for (const step of ['handoff', 'account', 'permissions', 'connecting', 'success'] as const) {
        provider.mailStep = step;
        fixture.detectChanges();
        for (const width of [980, 360]) {
          page.style.width = width + 'px';
          const host = page.getBoundingClientRect();
          const panel = page.querySelector<HTMLElement>('.mail-demo')!;
          const rect = panel.getBoundingClientRect();
          expect(Math.abs(rect.top + rect.bottom - host.top - host.bottom)).withContext(step).toBeLessThan(2);
          expect(Math.abs(rect.left + rect.right - host.left - host.right)).withContext(step).toBeLessThan(2);
          expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth + 1);
        }
      }
    } finally {
      if (!hydrated) html.classList.remove('hydrated');
    }
  });

  for (const [profile, label] of [['licensed', 'tamar.c'], ['exempt', 'amit.b']]) {
    const provider = 'gmail', providerName = 'Gmail';
    it('connects the sole Gmail account for ' + profile + ' after consent and returns to onboarding', fakeAsync(() => {
      const fixture = TestBed.createComponent(OnboardingDemoProviderComponent);
      fixture.componentRef.setInput('ownerUid', 'demo-owner');
      fixture.detectChanges();
      fixture.componentInstance.state = { provider, authorization: 'started' };
      fixture.componentInstance.choices = { mailboxes: [{ key: 'primary', email: profile + '-primary@gmail.example.invalid' }, { key: 'additional', email: 'legacy@example.invalid' }] };
      fixture.detectChanges();
      const demo = fixture.componentInstance;
      demo.attemptId = provider;
      demo.apiRoot = component.apiRoot;
      const returned = jasmine.createSpy('return');
      demo.returned.subscribe(returned);

      const click = (label: string) => {
        fixture.detectChanges();
        const root: HTMLElement = fixture.nativeElement;
        expect(root.textContent).not.toMatch(/הדגמ|לדוגמה|הדמו|example\.invalid/);
        expect(root.textContent).not.toContain('אפשרויות בדיקה');
        expect(root.textContent).not.toContain('הדגם תקלה');
        for (const action of Array.from(root.querySelectorAll('.mail-demo button'))) {
          expect(action.classList.contains('black')).withContext(label).toBeTrue();
        }
        const button = Array.from(root.querySelectorAll('button')).find(el => el.textContent?.trim() === label);
        expect(button).withContext(label).toBeDefined();
        button!.click();
      };
      click('המשך לבחירת תיבה');
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Composio wants access to your Google Account');
      expect(fixture.nativeElement.textContent).toContain(label + '•••@gmail.com');
      http.expectNone(status(provider) + '/outcome');
      click('המשך להרשאות');
      fixture.detectChanges();
      const root: HTMLElement = fixture.nativeElement;
      const html = document.documentElement;
      const wasHydrated = html.classList.contains('hydrated');
      html.classList.add('hydrated');
      try {
        const panel = root.querySelector<HTMLElement>('.mail-demo')!;
        root.style.height = '880px';
        for (const width of [940, 360]) {
          root.style.width = width + 'px';
          const host = root.getBoundingClientRect();
          const card = panel.getBoundingClientRect();
          expect(Math.abs(card.top - host.top - (host.height - card.height) / 2)).toBeLessThan(1);
          expect(Math.abs(card.left - host.left - (host.width - card.width) / 2)).toBeLessThan(1);
          expect(panel.clientWidth).toBeGreaterThan(0);
          expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth + 1);
        }
      } finally {
        root.style.width = '';
        root.style.height = '';
        if (!wasHydrated) html.classList.remove('hydrated');
      }
      click('חזרה');
      click('המשך להרשאות');
      http.expectNone(status(provider) + '/outcome');
      click('אישור וחיבור ' + providerName);
      const request = http.expectOne(status(provider) + '/outcome');
      expect(request.request.body).toEqual({ outcome: 'success', selection: [], mailboxKey: 'primary' });
      fixture.detectChanges();
      expect(root.querySelector('.mail-demo .pi-spinner')).not.toBeNull();
      expect(root.querySelector('.mail-demo button')).toBeNull();
      void demo.approveMail();
      http.expectNone(status(provider) + '/outcome');
      const verified = { provider, authorization: 'verified', origin: 'onboarding', returnTarget: 'onboarding-connections' };
      if (profile === 'licensed') request.flush(verified);
      tick(3999);
      fixture.detectChanges();
      expect(root.textContent).toContain('מחברים את תיבת Gmail');
      expect(root.textContent).not.toContain('התחבר בהצלחה');
      tick(1);
      if (profile === 'exempt') {
        tick(500);
        expect(demo.mailStep).toBe('connecting');
        request.flush(verified);
        flushMicrotasks();
      }
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain(providerName + ' התחבר בהצלחה');
      expect(returned).not.toHaveBeenCalled();
      click('חזרה ל־Keepintax');
      expect(returned).toHaveBeenCalledOnceWith('onboarding-connections');
    }));
  }
  it('returns verified settings mail to the host without manual outcome or date controls', () => {
    const fixture = TestBed.createComponent(OnboardingDemoProviderComponent);
    fixture.componentRef.setInput('ownerUid', 'demo-owner');
    fixture.detectChanges();
    const demo = fixture.componentInstance;
    demo.state = { provider: 'gmail', authorization: 'verified', origin: 'settings' };
    demo.mailStep = 'success';
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Gmail התחבר בהצלחה');
    expect(fixture.nativeElement.textContent).not.toContain('התחל איסוף ממתין');
    expect(fixture.nativeElement.textContent).toContain('חזרה ל־Keepintax');
  });
});
