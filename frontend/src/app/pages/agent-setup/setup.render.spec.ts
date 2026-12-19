import { SetupConnectionUpdates } from './setup-connection-updates.service';
import { EMPTY as noConnectionUpdates } from 'rxjs';
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { provideRouter } from "@angular/router";
import { provideNoopAnimations } from "@angular/platform-browser/animations";
import { of } from "rxjs";
import { SetupComponent } from "./setup.component";
import { MyAgentService } from "../../components/my-agent/my-agent.service";
import { StartupService } from "../../services/startup.service";
import { IntegrationsService } from "../../services/integrations.service";
import { captureSetupBankReturn } from "../../services/owner-setup-return";

describe("owner setup actual modal composition", () => {
  let bodyDisplay: string;
  let bodyPriority: string;
  beforeEach(() => {
    bodyDisplay = document.body.style.getPropertyValue("display");
    bodyPriority = document.body.style.getPropertyPriority("display");
    // Component tests do not bootstrap Ionic's app shell. The shared test body's
    // computed display is none; expose this harness for real layout measurement.
    document.body.style.setProperty("display", "block", "important");
  });
  afterEach(() => {
    sessionStorage.removeItem("keepintax.setup.return");
    sessionStorage.removeItem("keepintax.setup.bank-return");
    if (bodyDisplay)
      document.body.style.setProperty("display", bodyDisplay, bodyPriority);
    else document.body.style.removeProperty("display");
  });
  it("renders five questions, read-only registration and four top steps within the viewport", async () => {
    sessionStorage.removeItem("keepintax.setup.return");
    TestBed.overrideProvider(SetupConnectionUpdates, {useValue:{watch:()=>noConnectionUpdates}});
    TestBed.configureTestingModule({
      imports: [SetupComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        {
          provide: IntegrationsService,
          useValue: {
            getGmailSyncStatus: () =>
              of({
                accounts: [],
                minFromDate: "2026-01-01",
                maxToDate: "2026-12-02",
              }),
          },
        },
        {
          provide: MyAgentService,
          useValue: {
            context: () => "owner",
            reply: jasmine.createSpy('reply').and.resolveTo(),
            status: async () => ({
              connected: true,
              enabled: false,
              businesses: [],
            }),
          },
        },
        { provide: StartupService, useValue: { ready: signal(true) } },
      ],
    });
    const fixture = TestBed.createComponent(SetupComponent),
      http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http
      .expectOne((r) => r.url.endsWith("/api/agent-setup"))
      .flush({
        businessNumber: "biz",
        businesses: [{ number: "biz", name: "עסק בדיקה", type: "EXEMPT" }],
        ownerName: "יואב",
        spouseName: "",
        version: { person: 0, business: 0 },
        answers: {
          activity: "",
          workplace: "",
          vehicle: "",
          vehicleUse: "",
          materials: "",
          materialDetails: "",
          employees: "",
        },
        missing: [{ key: "activity", label: "פעילות העסק" }],
        sources: [],
        bills: [],
        unassigned: [],
      });
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    const modal = document.querySelector(".owner-setup-dialog") as HTMLElement;
    expect(modal)
      .withContext("actual shared dialog must be visible")
      .toBeTruthy();
    expect(modal.querySelector(".business-picker")).toBeNull();
    expect(modal.textContent).not.toContain("דיווח ופרטים נוספים");
    expect(modal.querySelectorAll(".introduction-section").length).toBe(3);
    fixture.componentInstance.introductionSection.set(2); fixture.detectChanges();
    expect(modal.querySelector('#setup-business-story')).not.toBeNull();
    expect(modal.textContent).not.toContain('מהי תקופת דיווח המע״מ');
    const stepMap = modal.querySelector<HTMLElement>('nav.steps')!;
    expect(stepMap.querySelectorAll('.step').length).toBe(4);
    expect(stepMap.querySelector('[aria-current="step"]')?.textContent).toContain('העסק שלך');
    expect(getComputedStyle(stepMap).backgroundColor).toBe('rgb(32, 79, 86)');
    const heading = modal.querySelector<HTMLButtonElement>('.introduction-heading')!;
    expect(heading.getAttribute('aria-expanded')).toBe('false');
    heading.click();
    fixture.detectChanges();
    expect(heading.getAttribute('aria-expanded')).toBe('true');
    const workplaceIcons = Array.from(modal.querySelectorAll<HTMLImageElement>('.workplace-options img'));
    expect(workplaceIcons.length).toBe(3);
    await Promise.all(workplaceIcons.map(icon => icon.decode()));
    expect(workplaceIcons.every(icon => icon.naturalWidth > 0 && icon.getBoundingClientRect().width > 0)).toBeTrue();
    if (window.innerWidth > 760) {
      expect(stepMap.getBoundingClientRect().width).toBeCloseTo(278, 0);
      expect(stepMap.getBoundingClientRect().right).toBeLessThan(heading.getBoundingClientRect().left);
    }
    expect(modal.querySelector("app-dev-agent")).toBeNull();
    expect(modal.querySelector(".identity")).toBeNull();
    const bounds = modal.getBoundingClientRect();
    expect(bounds.width).toBeGreaterThan(300);
    expect(bounds.left).toBeGreaterThanOrEqual(0);
    expect(bounds.right).toBeLessThanOrEqual(window.innerWidth + 1);
    const component=fixture.componentInstance;
    for(const key of ['workplace','vehicle','vehicleUse','materials','employees']) {
      component.introductionSection.set(['materials','employees'].includes(key) ? 1 : 0);
      if(key==='vehicleUse') component.choose('vehicle','yes');
      component.choose(key,'other');
      fixture.detectChanges();
      const input=modal.querySelector(`app-input-text[controlName="${key}Other"] input`) as HTMLInputElement;
      expect(input).withContext(key+' must open a free answer').toBeTruthy();
      input.value='תשובה מותאמת '+key;
      input.dispatchEvent(new Event('input',{bubbles:true}));
      expect(component.value(key+'Other')).toBe(input.value);
    }
    component.introductionSection.set(0); component.choose('workplace','home');fixture.detectChanges();
    expect(modal.querySelector('app-input-text[controlName="workplaceOther"]')).toBeNull();
    component.step.set(1);fixture.detectChanges();expect(modal.textContent).toContain('נחבר את הבנקאות הפתוחה');expect(modal.textContent).not.toContain('תיבות אימייל');
    expect(modal.textContent).not.toContain('מה תרצה לנהל כאן');expect(modal.textContent).not.toContain('החשבונות במערכת');
    component.state.set({...component.state()!,bills:[{id:2,name:'עסק',businessNumber:'biz',usageType:'business'}],sources:[{id:7,name:'1234',type:'CREDIT_CARD',active:true,billId:2},{id:8,name:'1235678',type:'BANK_ACCOUNT',active:false,billId:null},{id:9,name:'9999',type:'CREDIT_CARD',active:true,billId:null}],unassigned:[]});
    fixture.detectChanges();
    expect(modal.textContent).toContain('טוען את שמות הבנקים');
    http.expectOne(r => r.url.endsWith('/feezback/source-identities')).flush([
      {id:7, code:'12', product:'מסטרקארד פלטינה', last4:'1234', accountId:8, accountLast4:'5678'},
      {id:8, code:'12', last4:'5678'},
      {id:9, deleted:true},
    ]);
    fixture.detectChanges();
    await fixture.whenStable(); fixture.detectChanges();
    const table=modal.querySelector('.payment-purpose-table') as HTMLTableElement;
    expect(table.textContent).not.toContain('1235678');
    expect(table.textContent).not.toContain('9999');
    expect(table.tBodies[0].rows[0].getAttribute('data-source-id')).toBe('8');
    expect(modal.textContent).not.toContain('טוען את שמות הבנקים');
    for (const row of [table.tBodies[0].rows[0], table.tBodies[0].rows[1]]) {
      expect(row.querySelector('app-payment-identity strong')?.textContent?.trim()).toBe('בנק הפועלים');
      expect(row.querySelector('img')?.getAttribute('src')).toBe('assets/banks/12.png');
    }
    expect(table.textContent).toContain('מסטרקארד פלטינה');
    expect(table.tBodies[0].rows[1].textContent).toContain('5678');
    expect(table.querySelectorAll('app-payment-identity img').length).toBe(2);
    expect(table.querySelectorAll('tbody tr').length).toBe(2);expect(table.querySelectorAll('.source-purpose-choice').length).toBe(3);
    expect(table.textContent).toContain('למה אמצעי התשלום משמש');
    expect(modal.querySelector('.accounts')).toBeNull();expect(modal.querySelector('app-input-select[placeholder="בחר חשבון"]')).toBeNull();
    const business=table.querySelector('#source-business-7') as HTMLButtonElement,home=table.querySelector('#source-home-7') as HTMLButtonElement;
    expect(business.getAttribute('aria-pressed')).toBe('true');expect(home.getAttribute('aria-pressed')).toBe('false');
    expect(table.querySelector('#source-home-8')).toBeNull();
    expect(table.querySelector('[data-source-id="8"] .pi-times-circle')).not.toBeNull();
    expect(table.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth+1);expect(table.getBoundingClientRect().left).toBeGreaterThanOrEqual(0);
    const selecting=spyOn(component,'setSourcePurpose');home.click();fixture.detectChanges();expect(selecting).toHaveBeenCalledWith(7,'home');
    const singleBusiness = component.state()!;
    component.state.set({
      ...singleBusiness,
      businesses: [...singleBusiness.businesses, { number:'next', name:'עסק נוסף', type:'EXEMPT', introductionReady:true }],
    });
    fixture.detectChanges();
    const changeBusiness = Array.from(table.querySelectorAll('button'))
      .find(button => button.hasAttribute('payment-business'))!;
    expect(changeBusiness).toBeDefined();
    changeBusiness.click();fixture.detectChanges();
    const picker = table.querySelector('.payment-business-picker') as HTMLElement;
    expect(picker.querySelector('app-input-select')).not.toBeNull();
    expect(picker.getBoundingClientRect().width).toBeGreaterThan(100);
    expect(picker.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth+1);
    const mixed = table.querySelector<HTMLButtonElement>('#source-mixed-7')!;
    mixed.click(); fixture.detectChanges();
    expect(mixed.getAttribute('aria-pressed')).toBe('true');
    expect(selecting).toHaveBeenCalledTimes(1);
    picker.querySelectorAll('button')[1].click(); fixture.detectChanges();
    expect(mixed.getAttribute('aria-pressed')).toBe('false');
    component.choosingSourceBusiness.set(null);
    component.state.set(singleBusiness);
    fixture.detectChanges();
    sessionStorage.setItem("keepintax.setup.return", JSON.stringify({
      owner: "owner", business: "biz", path: "/", step: 1,
      bankAttempt: "test", bankConnected: true, bankSources: [],
    }));
    expect(captureSetupBankReturn("owner", "success", "test")).toBeTrue();
    const flow = component.bankReturn()!;
    fixture.detectChanges();
    expect(modal.querySelector('.payment-purpose-table')).toBeNull();
    const bankSpinner=modal.querySelector('.bank-status p-progressSpinner');
    expect(bankSpinner).not.toBeNull();
    expect(modal.querySelector('.bank-status')?.textContent).toContain('ממתינים לאימות');
    const spinnerBounds=bankSpinner!.getBoundingClientRect();
    expect(spinnerBounds.width).toBeGreaterThan(0);
    expect(spinnerBounds.right).toBeLessThanOrEqual(window.innerWidth+1);
    expect(spinnerBounds.left).toBeGreaterThanOrEqual(0);
    component.bankReturn.set({...flow,phase:'processing'});fixture.detectChanges();
    expect(modal.querySelector('.bank-status')?.textContent).toContain('האימות התקבל');
    expect(modal.querySelector('.payment-purpose-table')).toBeNull();
    component.bankReturn.set({...flow,phase:'delayed'});fixture.detectChanges();
    expect(modal.querySelector('.bank-status p-progressSpinner')).toBeNull();
    expect(modal.querySelector('.bank-retry')?.textContent).toContain('בדיקת מצב החיבור');
    expect(modal.textContent).toContain('חלק מהחיבורים הצליחו');
    expect(modal.querySelector('.payment-purpose-table')).not.toBeNull();
    const connectedStatus = component.status()!;
    component.status.set({...connectedStatus, connected:false});
    component.bankReturn.set({...flow, phase:'failed'});
    fixture.detectChanges();
    expect(modal.textContent).toContain('לא הצלחנו לחבר אמצעי תשלום');
    expect(modal.querySelector('.payment-purpose-table')).toBeNull();
    expect(modal.querySelector('.bank-retry')?.textContent).toContain('ניסיון חוזר');
    component.status.set(connectedStatus);
    component.bankReturn.set(null);fixture.detectChanges();
    component.classificationRequested.set(true);component.results.set({pending:4,rows:[]});fixture.detectChanges();
    expect(modal.querySelector('.classification-status')?.textContent).toContain('האיסוף והסיווג בתהליך');
    expect(modal.querySelector('p-progressSpinner')).not.toBeNull();
    expect(modal.textContent).not.toContain('אפשר להתחיל עם:');
    expect(fixture.nativeElement.querySelector('.collection-progress')).toBeNull();
    component.results.set({pending:0,rows:[{merchantName:'ספק'}]});fixture.detectChanges();
    expect(modal.querySelector('.classification-status')?.textContent).toContain('נמצאו 1 הוצאות עסקיות');
    expect(modal.querySelector('.classification-status')?.textContent).toContain('הצגת תוצאות הסיווג');
    component.state.update(s => ({...s!, sources: s!.sources.filter(source => source.id === 7)}));
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/feezback/source-identities')).flush([]);
    fixture.detectChanges();
    expect(modal.textContent).toContain('חלק מפרטי הזיהוי לא התקבלו');
    const refreshedTable = modal.querySelector('.payment-purpose-table') as HTMLTableElement;
    expect(refreshedTable.textContent).toContain('1234');
    expect(refreshedTable.textContent).not.toContain('בנק הפועלים');
    expect(refreshedTable.querySelector('.source-purpose-choice')).toBeNull();
    const reconnect = Array.from(refreshedTable.querySelectorAll('button')).find(button => button.textContent?.includes('חיבור מחדש'))!;
    reconnect.click();
    http.expectOne(r => r.url.endsWith('/feezback/source-identities')).flush([]);
    await fixture.whenStable(); fixture.detectChanges();
    expect(component.reconnectingSources()).toEqual(['כרטיס 1234']);
    expect(component.bankConsentVisible()).toBeTrue();
    component.bankConsentVisible.set(false); fixture.detectChanges();
    reconnect.click();
    http.expectOne(r => r.url.endsWith('/feezback/source-identities')).flush([{id:7, code:'12', last4:'1234'}]);
    await fixture.whenStable(); fixture.detectChanges();
    expect(refreshedTable.textContent).toContain('בנק הפועלים');
    expect(component.bankConsentVisible()).toBeFalse();
    component.step.set(2);fixture.detectChanges();expect(modal.textContent).toContain('תיבות אימייל');expect(modal.textContent).not.toContain('למה אמצעי התשלום משמש');
    component.results.set({pending:0,rows:[],experiment:{enabled:true,window:{from:'2026-11-01',to:'2026-12-09'},run:{pullMs:1500,classificationMs:2500,totalMs:4100,firstClassifiedMs:2000,firstRecognizedMs:3000,counts:{imported:20,classified:13,pending:0,waiting:4,unresolved:1},samples:{},pullStatus:'success'}}});
    fixture.detectChanges();
    expect(modal.textContent).toContain('ניסוי DEV');
    expect(modal.textContent).toContain('2026-11-01');
    expect(modal.textContent).toContain('1.5 שניות');
    expect(modal.textContent).toContain('ללא משיכה שנתית');
    expect(component.duration(null)).toBe('טרם הסתיים');
    const timingLog = spyOn(console, 'info');
    const milestones = () => timingLog.calls.allArgs()
      .filter(([event]) => event === 'ONBOARDING_CLASSIFICATION_TIMING')
      .map(([, timing]) => timing);
    component.step.set(1);
    component.classificationRequested.set(false);
    const stateBeforeClassification = component.state()!;
    component.state.set({...stateBeforeClassification, businessUnderstood:true, missing:[]});
    component.status.set({...component.status()!, connected:true, businesses:[]});
    const previousRow = {id:40,merchantName:'ספק קודם',category:'עסק',subCategory:'ציוד',amount:-12,currency:'ILS'};
    component.results.set({pending:36,counts:[{state:'classified',count:1}],rows:[previousRow]});
    const authorize = spyOn(component,'authorizeAutomation').and.resolveTo();
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/feezback/source-identities')).flush([]);
    fixture.detectChanges();
    spyOn(component, 'move').and.callFake(async step => { component.step.set(step); });
    const start = Array.from(modal.querySelectorAll('button')).find(
      button => button.textContent?.includes('התחל סיווג והמשך'),
    )!;
    expect(start.disabled).toBeFalse();
    start.click();
    await Promise.resolve();
    expect(authorize).toHaveBeenCalled();
    expect(component.step()).toBe(3);
    const dispatch = http.expectOne(r => r.url.endsWith('/api/agent-automation/onboarding/start'));
    const runId = dispatch.request.body.classificationRunId;
    expect(runId).toMatch(/^[0-9a-f-]{36}$/);
    dispatch.flush({bankImportIncomplete:false, classificationRunId:runId});
    await Promise.resolve();
    await Promise.resolve();
    const expectTiming = (milestone: string) => {
      const request = http.expectOne(r => r.url.endsWith('/api/agent-automation/onboarding/timing') &&
        r.body.milestone === milestone);
      expect(request.request.body.runId).toBe(runId);
      expect(request.request.body.elapsedMs).toBeGreaterThanOrEqual(0);
      request.flush({recorded:true});
    };
    expectTiming('clicked');
    http.expectOne(r => r.url.endsWith('/api/agent-automation/onboarding/result'))
      .flush({pending:36,counts:[{state:'classified',count:1}],rows:[previousRow]});
    await fixture.whenStable();
    component.step.set(3);fixture.detectChanges();
    expect(milestones().map(event => event.milestone)).toEqual(['clicked']);
    component.results.set({pending:35,counts:[{state:'classified',count:2}],rows:[previousRow]});
    fixture.detectChanges();
    await fixture.whenStable(); fixture.detectChanges();
    expect(modal.querySelector('.classification-progress')?.textContent).toContain('נשמרו 2 סיווגים');
    expect(milestones().map(event => event.milestone)).toEqual(['clicked','saved_counter_rendered']);
    expectTiming('saved_counter_rendered');
    const expense = {id:43,merchantName:'ספק מהבקשה המהירה',category:'עסק',subCategory:'תוכנות',amount:-50,currency:'ILS'};
    const preview = {...expense,label:'business',saving:true};
    const question = {id:41,merchantName:'תנועה להבהרה',label:'clarification',amount:-18,currency:'ILS',saving:true};
    component.results.set({...component.results(),importedRows:[expense]});
    fixture.detectChanges();
    const incoming = modal.querySelector('.classification-card > .classification-row');
    expect(incoming?.textContent).toContain('בתהליך בדיקה');
    component.results.set({...component.results(),decisions:[preview,question]});
    fixture.detectChanges();
    expect(modal.querySelector('.classification-card > .classification-row')).toBe(incoming);
    expect(modal.querySelector('.classification-total')?.textContent).toContain('12');
    expect(modal.querySelector('.classification-total')?.textContent).toContain('1 הוצאות');
    expect(modal.querySelector('.classification-state')?.textContent).toContain('מנתחים את התנועות שלך');
    expect(milestones().map(event => event.milestone)).toEqual(['clicked','saved_counter_rendered']);

    const counts = [{state:'classified',count:18},{state:'waiting',count:2},{state:'failed',count:1}];
    const saved = {...preview,saving:false,itemId:'item-43',recognized:true,paymentSource:'ישראכרט 8742'};
    const second = {id:44,merchantName:'ספק שני',category:'עסק',subCategory:'ציוד',amount:-700,currency:'ILS',taxPercent:0,vatPercent:18};
    const savedQuestion = {...question,saving:false,itemId:'item-41',question:'למה שימשה התנועה?'};
    const imported = Array.from({length:5}, (_, index) => ({
      id:50 + index, merchantName:'תנועה שהתקבלה', amount:-20, currency:'ILS',
    }));
    component.results.set({pending:36,counts,rows:[{...expense,taxPercent:30,vatPercent:0,paymentSource:saved.paymentSource},second],
      decisions:[saved,savedQuestion],importedRows:imported,importedCount:73,importedOutgoingCount:65});
    fixture.detectChanges();await fixture.whenStable();fixture.detectChanges();
    const progress=modal.querySelector('.classification-progress') as HTMLElement;
    expect(progress.textContent).toContain('נשמרו 18 סיווגים');
    expect(modal.querySelector('.classification-total')?.textContent).toContain('750');
    expect(modal.querySelector('.classification-total')?.textContent).toContain('2 הוצאות');
    expect(modal.querySelectorAll('.classification-card > .classification-row').length).toBe(5);
    const details = modal.querySelector<HTMLDetailsElement>('.classification-details')!;
    const group = details.querySelector<HTMLDetailsElement>('.classification-group')!;
    expect(details.open).toBeFalse();
    details.open = true;
    expect(details.querySelector('.category-pie')).not.toBeNull();
    expect(details.querySelector('.category-percentage')?.textContent).toContain('100.0%');
    expect(group.open).toBeFalse();
    group.open = true;
    expect(group.querySelector('summary')?.textContent).toContain('750');
    expect(group.textContent).toContain('ישראכרט 8742');
    expect(group.textContent).toContain('ציוד');
    expect(group.textContent).toContain('ספק מהבקשה המהירה');
    const card = modal.querySelector<HTMLElement>('.classification-card')!;
    const cardBounds = card.getBoundingClientRect(), groupBounds = group.getBoundingClientRect();
    expect(cardBounds.width).toBeGreaterThan(240);
    expect(groupBounds.height).toBeGreaterThan(60);
    expect(groupBounds.left).toBeGreaterThanOrEqual(cardBounds.left);
    expect(groupBounds.right).toBeLessThanOrEqual(cardBounds.right);
    expect(details.textContent).toContain('נבדוק בהמשך');
    expect(details.textContent).not.toContain('הוצאות פרטיות');
    expect(modal.querySelector('.lead')?.textContent).toContain('65 תנועות יוצאות');
    expect(modal.querySelector('.lead')?.textContent).not.toContain('73');
    details.open = false;

    component.results.set({...component.results(), importedRows: []});
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(milestones().map(event => event.milestone)).toEqual([
      'clicked','saved_counter_rendered','first_expense_row_rendered',
    ]);
    expectTiming('first_expense_row_rendered');
    expect(new Set(milestones().map(event => event.runId)).size).toBe(1);
    expect(milestones().every(event => event.baselineKnown && event.elapsedMs >= 0)).toBeTrue();
    const progressBounds=progress.getBoundingClientRect(), dialogBounds=modal.getBoundingClientRect();
    expect(progressBounds.width).toBeGreaterThan(100);expect(progressBounds.height).toBeGreaterThan(0);
    expect(progressBounds.left).toBeGreaterThanOrEqual(dialogBounds.left-1);
    expect(progressBounds.right).toBeLessThanOrEqual(dialogBounds.right+1);
    console.log('PROGRESSIVE_RENDER_READY',window.innerWidth,JSON.stringify({dialogWidth:dialogBounds.width,progressWidth:progressBounds.width,progressHeight:progressBounds.height}));
    if((window as any).__karma__?.config?.args?.includes('progressive-capture'))
      await new Promise(resolve=>setTimeout(resolve,1500));
    const finalProgress=progress.getBoundingClientRect(), finalDialog=modal.getBoundingClientRect();
    expect(finalProgress.width).toBeGreaterThan(100);
    expect(finalProgress.left).toBeGreaterThanOrEqual(finalDialog.left-1);
    expect(finalProgress.right).toBeLessThanOrEqual(finalDialog.right+1);
    console.log('PROGRESSIVE_RENDER_VERIFIED',window.innerWidth,finalProgress.width,finalProgress.height);
    const settled = component.readResults();
    http.expectOne(r => r.url.endsWith('/api/agent-automation/onboarding/result'))
      .flush({...component.results(),pending:36,analysis:{runId,status:'complete',saving:true,lastRowId:45}});
    await settled;
    fixture.detectChanges();
    expect(modal.querySelector('[data-analysis-complete]')).toBeNull();
    expectTiming('first_model_label_rendered');
    const last = {id:45,merchantName:'תוצאת המודל האחרונה',amount:-19,currency:'ILS',label:'private'};
    const arriving = component.readResults();
    http.expectOne(r => r.url.endsWith('/api/agent-automation/onboarding/result'))
      .flush({...component.results(),decisions:[saved,savedQuestion,last]});
    await arriving;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(modal.querySelector('[data-analysis-label="45"]')?.textContent).toContain('פרטית');
    expect(modal.querySelector('[data-analysis-complete]')?.textContent).toContain('סיימנו');
    expectTiming('completed_rendered');
    component.results.set({ ...component.results(), analysis: null });
    fixture.detectChanges();
    const privateGroup = Array.from(modal.querySelectorAll('.classification-group')).find(
      group => group.querySelector('summary')?.textContent?.includes('הוצאות פרטיות'),
    );
    expect(privateGroup?.textContent).toContain('תוצאת המודל האחרונה');
    expect(privateGroup?.querySelector('.classification-label')?.textContent).toContain('פרטית');
    http.expectNone(r => r.url.endsWith('/api/agent-automation/onboarding/timing'));
    component.results.set({pending:18,rows:[],experiment:{run:{pullStatus:'failed'}}});
    expect(component.classificationActive()).toBeFalse();
    component.state.set(stateBeforeClassification);
    component.dismiss();fixture.detectChanges();await fixture.whenStable();fixture.detectChanges();
    const closeReminder=fixture.nativeElement.querySelector('.setup-reminder .reminder-close button') as HTMLButtonElement;
    expect(closeReminder).withContext('reminder must have an actual shared close button').toBeTruthy();
    closeReminder.click();fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.setup-reminder')).toBeNull();
    expect(component.state()!.missing.length).toBeGreaterThan(0);
    sessionStorage.removeItem('keepintax.setup.reminder.dismissed:owner');
    http.verify();
  });
});
