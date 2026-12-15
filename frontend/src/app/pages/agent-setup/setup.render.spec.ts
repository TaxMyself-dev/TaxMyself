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
    expect(modal.textContent).toContain("עסק בדיקה");
    expect(modal.textContent).toContain("עוסק פטור");
    expect(modal.querySelectorAll(".question").length).toBe(11);
    expect(modal.querySelector('#setup-business-story')).not.toBeNull();
    expect(modal.textContent).not.toContain('מהי תקופת דיווח המע״מ');
    expect(modal.querySelectorAll("nav .step").length).toBe(4);
    expect(modal.querySelector("app-dev-agent")).toBeNull();
    expect(modal.querySelector(".identity input")).toBeNull();
    const bounds = modal.getBoundingClientRect();
    expect(bounds.width).toBeGreaterThan(300);
    expect(bounds.left).toBeGreaterThanOrEqual(0);
    expect(bounds.right).toBeLessThanOrEqual(window.innerWidth + 1);
    const component=fixture.componentInstance;
    for(const key of ['workplace','vehicle','vehicleUse','materials','employees']) {
      if(key==='vehicleUse') component.choose('vehicle','yes');
      component.choose(key,'other');
      fixture.detectChanges();
      const input=modal.querySelector(`app-input-text[controlName="${key}Other"] input`) as HTMLInputElement;
      expect(input).withContext(key+' must open a free answer').toBeTruthy();
      input.value='תשובה מותאמת '+key;
      input.dispatchEvent(new Event('input',{bubbles:true}));
      expect(component.value(key+'Other')).toBe(input.value);
    }
    component.choose('workplace','home');fixture.detectChanges();
    expect(modal.querySelector('app-input-text[controlName="workplaceOther"]')).toBeNull();
    component.step.set(1);fixture.detectChanges();expect(modal.textContent).toContain('אמצעי תשלום מחוברים');expect(modal.textContent).not.toContain('תיבות מייל');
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
    expect(table.rows[2].getAttribute('data-source-id')).toBe('8');
    expect(modal.textContent).not.toContain('טוען את שמות הבנקים');
    for (const row of [table.rows[2], table.rows[3]]) {
      expect(row.querySelector('app-payment-identity strong')?.textContent).toBe('בנק הפועלים');
      expect(row.querySelector('img')?.getAttribute('src')).toBe('assets/banks/12.png');
    }
    expect(table.textContent).toContain('מסטרקארד פלטינה');
    expect(table.rows[3].textContent).toContain('5678');
    expect(table.querySelectorAll('app-payment-identity img').length).toBe(2);
    expect(table.querySelectorAll('tbody tr').length).toBe(2);expect(table.querySelectorAll('p-checkbox').length).toBe(4);
    expect(table.querySelectorAll('th[colspan="2"]').length).toBe(1);expect(table.textContent).toContain('למה אמצעי התשלום משמש');
    expect(modal.querySelector('.accounts')).toBeNull();expect(modal.querySelector('app-input-select[placeholder="בחר חשבון"]')).toBeNull();
    const business=table.querySelector('#source-business-7') as HTMLInputElement,home=table.querySelector('#source-home-7') as HTMLInputElement;
    expect(business.checked).toBeTrue();expect(home.checked).toBeFalse();
    expect((table.querySelector('#source-home-8') as HTMLInputElement).disabled).toBeTrue();
    expect(table.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth+1);expect(table.getBoundingClientRect().left).toBeGreaterThanOrEqual(0);
    const selecting=spyOn(component,'setSourcePurpose');home.click();fixture.detectChanges();expect(selecting).toHaveBeenCalledWith(7,'home');
    component.classificationRequested.set(true);component.results.set({pending:4,rows:[]});fixture.detectChanges();
    expect(modal.querySelector('.classification-status')?.textContent).toContain('האיסוף והסיווג בתהליך');
    expect(modal.querySelector('p-progressSpinner')).not.toBeNull();
    expect(modal.textContent).not.toContain('אפשר להתחיל עם:');
    expect(fixture.nativeElement.querySelector('.collection-progress')).toBeNull();
    component.results.set({pending:0,rows:[{merchantName:'ספק'}]});fixture.detectChanges();
    expect(modal.querySelector('.classification-status')?.textContent).toContain('נמצאו 1 הוצאות עסקיות');
    expect(modal.querySelector('.classification-status')?.textContent).toContain('הצגת ההוצאות שנמצאו');
    component.state.update(s => ({...s!, sources: s!.sources.filter(source => source.id === 7)}));
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/feezback/source-identities')).flush([]);
    fixture.detectChanges();
    expect(modal.textContent).toContain('חלק מפרטי הזיהוי לא התקבלו');
    expect(table.textContent).toContain('1234');
    expect(table.textContent).not.toContain('בנק הפועלים');
    component.step.set(2);fixture.detectChanges();expect(modal.textContent).toContain('תיבות מייל');expect(modal.textContent).not.toContain('למה אמצעי התשלום משמש');
    component.results.set({pending:0,rows:[],experiment:{enabled:true,window:{from:'2026-11-01',to:'2026-12-09'},run:{pullMs:1500,classificationMs:2500,totalMs:4100,firstClassifiedMs:2000,firstRecognizedMs:3000,counts:{imported:20,classified:13,pending:0,waiting:4,unresolved:1},samples:{},pullStatus:'success'}}});
    fixture.detectChanges();
    expect(modal.textContent).toContain('ניסוי DEV');
    expect(modal.textContent).toContain('2026-11-01');
    expect(modal.textContent).toContain('1.5 שניות');
    expect(modal.textContent).toContain('ללא משיכה שנתית');
    expect(component.duration(null)).toBe('טרם הסתיים');
    component.results.set({pending:18,rows:[],experiment:{run:{pullStatus:'failed'}}});
    expect(component.classificationActive()).toBeFalse();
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
