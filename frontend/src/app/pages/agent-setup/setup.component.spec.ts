import { SetupReminderService } from './setup-reminder.service';
import { ConnectionUpdate, SetupConnectionUpdates } from './setup-connection-updates.service';
import { EMPTY as noConnectionUpdates } from 'rxjs';
import { signal } from "@angular/core";
import { ComponentFixture, TestBed, fakeAsync, flushMicrotasks, tick } from "@angular/core/testing";
import { provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { provideRouter, Router } from "@angular/router";
import { provideNoopAnimations } from "@angular/platform-browser/animations";
import { of, Subject } from "rxjs";
import { SetupComponent, connectionReturnMessage } from "./setup.component";
import { MyAgentService } from "../../components/my-agent/my-agent.service";
import { StartupService } from "../../services/startup.service";
import { IntegrationsService } from "../../services/integrations.service";
import { environment } from "src/environments/environment";
import { OnboardingDemoConnector } from "../onboarding-demo-provider/onboarding-demo-connector.service";
import { captureSetupBankReturn, readSetupBankReturn } from "../../services/owner-setup-return";

describe("owner setup state and tenant boundaries", () => {
  let fixture: ComponentFixture<SetupComponent>,
    component: SetupComponent,
    http: HttpTestingController;
  let owner: ReturnType<typeof signal<string | null>>, consent: jasmine.Spy;
  const base = environment.apiUrl.replace(/\/?$/, "/") + "api/agent-setup";
  const data = () => ({
    businessNumber: "biz",
    businesses: [{ number: "biz", name: "עסק בדיקה", type: "LICENSED" }],
    ownerName: "יואב",
    spouseName: "דנה",
    version: { person: 1, business: 1 },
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
    bills: [{ id: 2, name: "בית", businessNumber: "biz", usageType: "home" }],
    sources: [
      { id: 7, name: "כרטיס 1234", type: "card", active: true, billId: null },
    ],
    unassigned: [7],
  });
  const assigned = () => ({
    ...data(),
    businessUnderstood: true,
    missing: [],
    unassigned: [],
    sources: [{ ...data().sources[0], billId: 2 }],
  });
  beforeEach(() => {
    localStorage.removeItem("keepintax.setup.entry:owner");
    sessionStorage.removeItem("keepintax.setup.return");
    owner = signal<string | null>("owner");
    consent = jasmine.createSpy().and.resolveTo({});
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
            context: () => owner(),
            beginSetup: async (business: string) => ({business, state: 'setup'}),
            setupOwnerContext: () => owner(),
            loadSetupAccess: () => undefined,
            status: async () => ({
              connected: true,
              classificationStarted: false,
              businesses: [],
            }),
            consent,
          },
        },
        { provide: StartupService, useValue: { ready: signal(true) } },
      ],
    });
    fixture = TestBed.createComponent(SetupComponent);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  });
  afterEach(() => {
    localStorage.removeItem("keepintax.setup.entry:owner");
    http.verify();
    sessionStorage.removeItem("keepintax.setup.return");
    sessionStorage.removeItem("keepintax.setup.bank-return");
    localStorage.removeItem("keepintax.setup.pending-bank-return:owner");
  });
  async function flushBankReadiness(status: "ready" | "partial") {
    fixture.detectChanges();
    // The initial timer runs outside Angular, so whenStable alone cannot await it.
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    http.expectOne({
      method: "GET",
      url: environment.apiUrl + "api/agent-automation/onboarding/bank-readiness",
    }).flush({ status });
    fixture.detectChanges();
  }
  async function load() {
    http.expectOne(base).flush(data());
    await fixture.whenStable();
    fixture.detectChanges();
    if (component.welcome()) await component.beginSetup();
    fixture.detectChanges();
  }
  it("opens and saves the introduction for an owner without AI", async () => {
    await load();
    fixture.destroy();
    const agent = TestBed.inject(MyAgentService);
    spyOn(agent, "context").and.returnValue(null);
    const status = spyOn(agent, "status").and.rejectWith(new Error("AI required"));
    fixture = TestBed.createComponent(SetupComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await load();

    expect(component.visible()).toBeTrue();
    expect(component.step()).toBe(0);
    expect(status).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain("השלב הבא");

    component.form.controls.activity.setValue("עיצוב");
    const close = component.close();
    const profile = http.expectOne(base + "/profile");
    expect(profile.request.body.answers.activity).toBe("עיצוב");
    profile.flush(data());
    await Promise.resolve();
    await Promise.resolve();
    const entry = http.expectOne(base + "/entry");
    expect(entry.request.body).toEqual(jasmine.objectContaining({action:"later", step:0}));
    entry.flush({setupDeferred:true});
    await close;
    expect(component.visible()).toBeFalse();
  });
  it("renders the mailbox conflict on the email step", async () => {
    await load();
    sessionStorage.setItem("keepintax.setup.return", JSON.stringify({
      owner: "owner", business: "biz", path: "/", step: 2,
    }));
    component["captureReturnFeedback"]("/agent/setup?googleIntegration=error&reason=account_conflict");
    component.step.set(2);
    component.visible.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const previousDisplay = document.body.style.display;
    document.body.style.display = "block";
    try {
      const notice = document.querySelector<HTMLElement>(".mail-step-content [role=status]");
      expect(notice?.textContent).toContain("מחוברת למשתמש אחר");
      expect(notice?.getBoundingClientRect().height).toBeGreaterThan(0);
    } finally {
      document.body.style.display = previousDisplay;
    }
  });

  function captureBankCallback() {
    sessionStorage.setItem("keepintax.setup.return", JSON.stringify({
      owner: "owner", business: "biz", path: "/", step: 1,
      bankAttempt: "bank-callback", bankConnected: true, bankSources: [],
    }));
    expect(captureSetupBankReturn("owner", "success", "bank-callback")).toBeTrue();
  }
  function expectWaitingBankDialog() {
    expect(component.visible()).toBeTrue();
    expect(component.step()).toBe(1);
    expect(component.bankReturn()?.phase).toBe("waiting");
    const paymentArea: HTMLElement = document.querySelector(".bank-waiting")!;
    expect(paymentArea.querySelector("p-progressSpinner")).not.toBeNull();
    expect(paymentArea.textContent).toContain("ממתינים לאימות");
  }
  it("shows the waiting loader when the callback lands during the initial setup request", async () => {
    const initialRequest = http.expectOne(base);
    expect(component.busy()).toBeTrue();
    expect(component.bankReturn()).toBeNull();

    captureBankCallback();
    expect(component.bankReturn()?.phase).toBe("waiting");
    fixture.detectChanges();
    expect(document.querySelector(".owner-setup-page p-progressSpinner")).not.toBeNull();
    initialRequest.flush(data());
    await fixture.whenStable();
    fixture.detectChanges();

    expectWaitingBankDialog();
  });
  it("resumes the waiting bank callback ahead of a home invitation", async () => {
    await load();
    fixture.destroy();
    captureBankCallback();

    Object.defineProperty(TestBed.inject(Router), "url", {
      value: "/agent/setup?from=home-beta&businessNumber=second", configurable: true,
    });

    fixture = TestBed.createComponent(SetupComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    const initialRequest = http.expectOne(req => req.url === base && req.params.get("businessNumber") === "biz");
    expect(document.querySelector(".owner-setup-page p-progressSpinner")).not.toBeNull();
    initialRequest.flush(data());
    await fixture.whenStable();
    fixture.detectChanges();

    expectWaitingBankDialog();
  });
  function completeAnswers() {
    component.reportingForm.controls.period.setValue("MONTHLY_REPORT");
    component.form.patchValue({
      paidPremises:"no",businessTravelAbroad:"no",subcontractors:"no",imports:"no",deductedExpenses:"no",
      activity: "יועץ משכנתאות",
      workplace: "home",
      vehicle: "no",
      materials: "no",
      employees: "no",
    });
  }
  const profile = () => ({
    status: "ready" as const,
    summary: "ייעוץ משכנתאות",
    facts: [],
    issues: [],
    question: null,
  });
  it("keeps the selected home business and proceeds to banking after approval without a stored step", async () => {
    await load();
    spyOn(TestBed.inject(MyAgentService), "status").and.resolveTo({connected:false, classificationStarted:false, businesses:[]} as any);
    component.visible.set(false);
    Object.defineProperty(TestBed.inject(Router), "url", {
      value: "/agent/setup?from=home-beta&businessNumber=second", configurable: true,
    });
    const opening = component.maybeOpen();
    http.expectOne(r => r.url === base && r.params.get("businessNumber") === "second").flush({
      ...data(), businessNumber: "second", businessUnderstood: true, missing: [], unassigned: [], sources: [],
      businesses: [{ number: "second", name: "עסק נוסף", type: "LICENSED" }],
      answers: { ...data().answers, activity: "צילום" },
    });
    await opening;
    expect(component.step()).toBe(1);
    expect(component.returnScreen()?.action).toBe("בואו נמשיך מאיפה שעצרנו");
    expect(component.form.get("activity")?.value).toBe("צילום");
    expect(component.state()?.businessNumber).toBe("second");
    expect(consent).not.toHaveBeenCalled();
  });
  for (const path of ["/agent/setup?from=home-beta&businessNumber=biz", "/agent/setup"]) {
    it("keeps the bank step after deferring without connecting and continuing from " + path, async () => {
      owner.set(null); fixture.detectChanges();
      http.expectOne(base).flush(data());
      spyOn(TestBed.inject(MyAgentService), "status").and.resolveTo({connected:false, classificationStarted:false, businesses:[]} as any);
      owner.set("owner"); fixture.detectChanges();
      const approved = {...data(), businessUnderstood:true, missing:[], unassigned:[], sources:[],
        answers:{...data().answers,activity:"צילום"}};
      http.expectOne(base).flush(approved);
      await fixture.whenStable();
      await component.beginSetup();
      expect(component.step()).toBe(1);
      const closing = component.close();
      await Promise.resolve();
      const later = http.expectOne(base+"/entry");
      expect(later.request.body.step).toBe(1);
      later.flush({setupDeferred:true});
      await closing;
      expect(component.visible()).toBeFalse();
      Object.defineProperty(TestBed.inject(Router),"url",{value:path,configurable:true});
      const opening = component.maybeOpen();
      http.expectOne(req => req.url===base).flush({...approved,setupDeferred:true,
        setupResume:{businessNumber:"biz",step:later.request.body.step,section:0}});
      await opening; fixture.detectChanges();
      expect(component.returnScreen()?.action).toBe("בואו נמשיך מאיפה שעצרנו");
      expect(component.stepIndex()).toBe(1);
      fixture.nativeElement.querySelector(".welcome button").click();
      http.expectOne(base+"/entry").flush({setupDeferred:false});
      await fixture.whenStable(); fixture.detectChanges();
      const bankStep: HTMLElement = fixture.nativeElement.querySelector(".bank-step");
      expect(bankStep.querySelector(".bank-invitation")?.textContent).toContain("לייבא תנועות אוטומטית");
      expect(bankStep.querySelector(".bank-connection")?.textContent).toContain("Feezback");
      const notice = bankStep.querySelector(".bank-reassurance")!;
      expect(notice.textContent).toContain("חיבור מאובטח לצפייה בלבד · ללא מסירת סיסמה · ניתן לביטול בכל עת");
      const info = bankStep.querySelector<HTMLDetailsElement>('.bank-info')!;
      const previousStyle = document.body.style.cssText;
      document.body.style.setProperty('display', 'block', 'important');
      try {
        const card = bankStep.querySelector<HTMLElement>('.bank-connection')!;
        const before = card.getBoundingClientRect();
        info.dispatchEvent(new PointerEvent('pointerenter', {pointerType:'mouse'}));
        const panel = info.querySelector('section')!;
        const rect = panel.getBoundingClientRect();
        expect(before.width).toBeGreaterThan(0);
        expect(card.getBoundingClientRect().top).toBe(before.top);
        expect(rect.left).toBeGreaterThanOrEqual(0);
        expect(rect.right).toBeLessThanOrEqual(window.innerWidth);
        expect(rect.top).toBeCloseTo(info.getBoundingClientRect().bottom, 0);
        expect(panel.contains(document.elementFromPoint(rect.right - 35, before.top + 16))).toBeTrue();
      } finally {
        document.body.style.cssText = previousStyle;
      }
      expect(info.open).toBeTrue();
      expect(info.textContent).toContain('רשות ניירות ערך');
      const provider = info.querySelector<HTMLAnchorElement>('a')!;
      expect(provider.textContent).toBe('Feezback (פיזבק)');
      expect(provider.href).toBe('https://feezback.com/');
      expect(provider.target).toBe('_blank');
      expect(provider.relList.contains('noopener')).toBeTrue();
      expect(provider.relList.contains('noreferrer')).toBeTrue();
      info.dispatchEvent(new PointerEvent('pointerleave', {pointerType:'mouse'}));
      expect(info.open).toBeFalse();
      info.querySelector('summary')!.click();
      expect(info.open).toBeTrue();
      provider.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}));
      expect(info.open).toBeFalse();
      expect(fixture.nativeElement.querySelector("#setup-activity")).toBeNull();
      expect(consent).not.toHaveBeenCalled();
    });
  }
  it("does not auto-open over the classification experiment and routes only saved demo state to it", async () => {
    await load();
    const router = TestBed.inject(Router),
      navigate = spyOn(router, "navigate").and.resolveTo(true);
    component.openClassificationPreview();
    expect(navigate).not.toHaveBeenCalled();
    component.state.update((s) => ({ ...s!, syntheticConnections: true }));
    component.openClassificationPreview();
    expect(navigate).toHaveBeenCalledWith(["/agent/classification-preview"], {
      queryParams: { businessNumber: "biz" },
    });
    Object.defineProperty(router, "url", {
      value: "/agent/classification-preview",
      configurable: true,
    });
    (component as any).prompted = false;
    component.visible.set(false);
    await component.maybeOpen();
    http.expectNone(base);
    expect(component.visible()).toBeFalse();
  });
  it("opens the experiment for a saved non-demo business when the server enables preview", async () => {
    await load();
    component.state.update((state) => ({
      ...state!,
      syntheticConnections: false,
      classificationPreviewEnabled: true,
    }));
    const navigate = spyOn(TestBed.inject(Router), "navigate").and.resolveTo(
      true
    );
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain("פתיחת ניסוי הסיווג");
    component.openClassificationPreview();
    expect(navigate).toHaveBeenCalledWith(["/agent/classification-preview"], {
      queryParams: { businessNumber: "biz" },
    });
  });
  it("requires custom details before analysis, and ignores inactive vehicle-use drafts", async () => {
    await load(); completeAnswers();
    component.form.patchValue({
      activity: "ייעוץ בטיחות",
      workplace: "other",
      workplaceOther: "",
      vehicle: "no",
      materials: "no",
      employees: "no",
    });
    expect(component.canUnderstand()).toBeFalse();
    component.form.patchValue({
      workplaceOther: "בבית ובשטח",
      vehicleUse: "other",
      vehicleUseOther: "",
    });
    expect(component.canUnderstand()).toBeTrue();
    component.choose("vehicle", "yes");
    expect(component.canUnderstand()).toBeFalse();
    component.form.controls["vehicleUseOther"].setValue("בין אתרי לקוחות");
    expect(component.canUnderstand()).toBeTrue();
  });
  it("reflects a signed correction on Back without navigating away during the update", async () => {
    await load();
    completeAnswers();
    component.understandingDialog.set(true);
    component.understanding.set({output:profile(),continuation:"first"});
    const update = component.understand("יש לי רכב עסקי ופרטי");
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('אין בעיה, מעדכנים את הפרטים');
    http.expectOne(base+"/understanding").flush({
      output:{...profile(),summary:'יש רכב. הכול מדויק, או שיש משהו שתרצה לתקן?'},
      pendingNotes:['יש לי רכב עסקי ופרטי'],
      continuation:'second',correctedAnswers:{vehicle:'yes',vehicleUse:'mixed',subcontractors:'yes'},
    });
    await update; fixture.detectChanges();
    expect(component.understandingDialog()).toBeTrue();
    const summary = fixture.nativeElement.querySelector('.summary');
    expect(summary.querySelector('br')).toBeTruthy();
    expect(summary.nextElementSibling.textContent).toContain('יש לי רכב עסקי ופרטי');
    expect(summary.textContent.split('הכול מדויק').length).toBe(2);
    await component.backFromSetup();
    expect(component.form.getRawValue()).toEqual(jasmine.objectContaining({
      vehicle:'yes',vehicleUse:'mixed',subcontractors:'yes',workplace:'home',
    }));
    http.expectNone(base+'/profile');
  });
  it("saves a lower plan before upgrade and returns to the saved introduction after payment", async () => {
    await load();
    const access = spyOn(TestBed.inject(MyAgentService),'context').and.returnValue(null);
    const router = TestBed.inject(Router);
    const navigate = spyOn(router,'navigateByUrl').and.resolveTo(true);
    completeAnswers();
    const saved = {...data(),answers:component.form.getRawValue(),missing:[],businessUnderstood:false,
      businesses:[{...data().businesses[0],vatReportingType:'MONTHLY_REPORT'}]};
    const next = component.next();
    http.expectOne(base+'/profile').flush(saved);
    await next;
    expect(component.upgradeVisible()).toBeTrue();
    expect(component.step()).toBe(0);
    http.expectNone(base+'/understanding');
    const plans = component.showPlans();
    const entry = http.expectOne(base+'/entry');
    expect(entry.request.body.step).toBe(0);
    entry.flush({setupDeferred:true});
    await plans;
    expect(navigate).toHaveBeenCalledWith('/billing/plans');
    access.and.returnValue('owner');
    Object.defineProperty(router,'url',{value:'/agent/setup',configurable:true});
    const open = component.maybeOpen();
    http.expectOne(base).flush({...saved,setupDeferred:true,setupResume:{businessNumber:'biz',step:0,section:2}});
    await open;
    const resume = component.beginSetup();
    http.expectOne(base+'/entry').flush({setupDeferred:false});
    await resume;
    expect(component.form.getRawValue().activity).toBe(saved.answers.activity);
    const proceed = component.next();
    await new Promise(resolve => setTimeout(resolve,0));
    http.expectOne(base+'/understanding').flush({output:profile(),continuation:'signed'});
    await proceed;
    expect(component.understandingDialog()).toBeTrue();
  });
  for (const [label, changes, expected] of [
    ['saved',{},2], ['pending',{pending:1},1], ['saving',{analysis:{status:'complete',saving:true}},1],
    ['failed',{counts:[{state:'failed',count:1}]},1], ['running',{analysis:{status:'running'}},1],
    ['empty',{importedOutgoingCount:0},1], ['partial',{respondedOutgoingCount:1},1],
  ] as const) {
    it('checks stored classification on re-entry: '+label, async () => {
      await load(); component.visible.set(false);
      spyOn(TestBed.inject(MyAgentService),'status').and.resolveTo({classificationStarted:true,connected:true,businesses:[]} as any);
      Object.defineProperty(TestBed.inject(Router),'url',{value:'/agent/setup',configurable:true});
      const opening = component.maybeOpen();
      http.expectOne(base).flush({...data(),businessUnderstood:true,missing:[],unassigned:[],sources:[{...data().sources[0],billId:2}]});
      await new Promise(resolve => setTimeout(resolve,0));
      http.expectOne(r => r.url.endsWith('/onboarding/bank-readiness')).flush({status:'ready'});
      await new Promise(resolve => setTimeout(resolve,0));
      http.expectOne(r => r.url.endsWith('/onboarding/result')).flush({pending:0,importedOutgoingCount:2,
        classificationOutgoingCount:2,respondedOutgoingCount:2,...changes});
      await opening;
      expect(component.error()).toBe("");
      expect(component.results()?.pending).toBe((changes as {pending?:number}).pending ?? 0);
      expect(component.step()).toBe(expected);
      http.expectNone(r => r.method === 'POST');
    });
  }
  it("analyzes only on explicit action and never saves derived profile facts", async () => {
    await load();
    completeAnswers();
    http.expectNone(base + "/understanding");
    const task = component.understand();
    const req = http.expectOne(base + "/understanding");
    expect(req.request.body.businessNumber).toBe("biz");
    expect(req.request.body.answers.activity).toBe("יועץ משכנתאות");
    req.flush({ output: profile(), continuation: null });
    await task;
    expect(component.understanding()?.output.summary).toBe("ייעוץ משכנתאות");
    http.expectNone(base + "/profile");
    expect(consent).not.toHaveBeenCalled();
  });
  it("discards a late analysis when the answers are edited", async () => {
    await load();
    completeAnswers();
    const task = component.understand(),
      req = http.expectOne(base + "/understanding");
    component.form.controls["activity"].setValue("תשובה חדשה");
    req.flush({ output: profile(), continuation: null });
    await task;
    expect(component.understanding()).toBeNull();
    expect(component.understandingBusy()).toBeFalse();
  });
  it("clears preview and ignores pending results after an owner switch", async () => {
    await load();
    completeAnswers();
    const task = component.understand(),
      req = http.expectOne(base + "/understanding");
    owner.set(null);
    fixture.detectChanges();
    req.flush({ output: profile(), continuation: null });
    await task;
    expect(component.understanding()).toBeNull();
    expect(component.understandingError()).toBe("");
  });
  it("uses the signed continuation for an explicit reply", async () => {
    await load();
    completeAnswers();
    component.understanding.set({
      output: {
        ...profile(),
        status: "clarification_needed",
        question: { text: "איזה שירות?", issueIds: ["i"] },
      },
      continuation: "signed-token",
    });
    const task = component.understand("ייעוץ משכנתאות"),
      req = http.expectOne(base + "/understanding");
    expect(req.request.body.continuation).toBe("signed-token");
    expect(req.request.body.answers).toBeUndefined();
    req.flush({ output: profile(), continuation: null });
    await task;
  });
  it("opens for an incomplete owner and keeps registration identity outside the form", async () => {
    await load();
    expect(component.visible()).toBeTrue();
    expect(component.businessName()).toBe("עסק בדיקה");
    expect(component.form.get("businessName")).toBeNull();
    expect(component.canEnable()).toBeFalse();
  });
  it("saves answers with business binding, versions and an operation id", async () => {
    await load();
    component.choose("activity", "עיצוב");
    const moving = component.move(1);
    const req = http.expectOne(base + "/profile");
    expect(req.request.body.businessNumber).toBe("biz");
    expect(req.request.body.version).toEqual({ person: 1, business: 1 });
    expect(req.request.body.operationId).toMatch(/^[0-9a-f-]{36}$/i);
    req.flush(data());
    await Promise.resolve();
    await Promise.resolve();
    http.expectOne(base + "/accounts/defaults").flush(data());
    await moving;
    expect(component.step()).toBe(1);
  });
  it("shows reporting cadence only for non-exempt businesses", async () => {
    await load();
    expect(component.needsReporting()).toBeTrue();
    for (const type of ["LIMITED_COMPANY", "AUTHORIZED_PARTNERSHIP"]) {
      component.state.update(s => ({...s!, businesses: [{number:"biz",name:"עסק",type}]}));
      expect(component.needsReporting()).toBeTrue();
    }
    for (const type of ["EXEMPT", "EXEMPT_PARTNERSHIP"]) {
      component.state.update((s) => ({
        ...s!,
        businesses: [{ number: "biz", name: "עסק", type }],
      }));
      expect(component.needsReporting()).toBeFalse();
    }
  });
  it("appends voice transcription to the draft without auto-saving", async () => {
    await load();
    component.form.controls["businessStory"].setValue("טקסט כתוב");
    const start = spyOn(component.voice, "start").and.callFake(
      async (options) => {
        options.send("טקסט מוקלט");
      }
    );
    await component.startVoice();
    expect(start).toHaveBeenCalled();
    expect(component.value("businessStory")).toBe("טקסט כתוב\nטקסט מוקלט");
    http.expectNone((r) => r.method === "POST");
  });
  it("requires explicit banking consent before leaving setup", async () => {
    await load();
    component.state.update(state => ({ ...state!, businessUnderstood: true }));
    const bank = spyOn(component, "bank").and.resolveTo();
    component.requestBank();
    expect(component.bankConsentVisible()).toBeTrue();
    component.confirmBank();
    expect(bank).not.toHaveBeenCalled();
    component.bankConsentChecked.set(true);
    component.confirmBank();
    http.expectNone(request => request.url.includes('agent-automation/onboarding/authorize'));
    expect(bank).toHaveBeenCalledWith(jasmine.objectContaining({ ownerId: 'owner' }));
  });
  it("retries a failed direct entry and leaves for home on explicit deferral", async () => {
    await load();
    fixture.destroy();
    const router = TestBed.inject(Router);
    Object.defineProperty(router, "url", {value:"/agent/setup", configurable:true});
    const navigate = spyOn(router, "navigateByUrl").and.resolveTo(true);
    fixture = TestBed.createComponent(SetupComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    http.expectOne(base).flush({}, {status:503, statusText:"Unavailable"});
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain("ניסיון נוסף");
    component.retryEntry();
    await load();
    expect(component.error()).toBe("");
    const closing = component.close();
    await Promise.resolve();
    http.expectOne(base + "/entry").flush({setupDeferred:true});
    await closing;
    expect(navigate).toHaveBeenCalledWith("/my-account", {replaceUrl:true});
  });
  it("resumes at banking for one approved business without a connection", async () => {
    owner.set(null); fixture.detectChanges();
    http.expectOne(base).flush(data());
    spyOn(TestBed.inject(MyAgentService), "status").and.resolveTo({connected:false, classificationStarted:false, businesses:[]} as any);
    owner.set("owner"); fixture.detectChanges();
    http.expectOne(base).flush({...data(), businessUnderstood:true, missing:[], sources:[], unassigned:[]});
    await fixture.whenStable();
    expect(component.step()).toBe(1);
    expect(component.welcome()).toBeTrue();
    expect(component.returnScreen()).toBeTruthy();
  });
  it("keeps answers visible and does not defer on a failed save", async () => {
    await load();
    component.form.controls.activity.setValue("צילום");
    const closing = component.close();
    http.expectOne(base + "/profile").flush({}, {status:500, statusText:"Error"});
    await closing;
    expect(component.visible()).toBeTrue();
    expect(component.form.controls.activity.value).toBe("צילום");
    expect(localStorage.getItem("keepintax.setup.entry:owner")).toBeNull();
    expect(component.error()).toContain("לא הצלחנו לשמור");
  });
  it("defers only after a successful save and offers a reminder on re-entry", async () => {
    await load();
    component.form.controls.activity.setValue("צילום");
    const closing = component.close();
    const save = http.expectOne(base + "/profile");
    expect(localStorage.getItem("keepintax.setup.entry:owner")).toBeNull();
    save.flush({...data(), answers:{...data().answers,activity:"צילום"}});
    await Promise.resolve(); await Promise.resolve();
    const entry = http.expectOne(base + "/entry");
    expect(entry.request.body).toEqual({action:"later",businessNumber:"biz",step:0,section:component.introductionSection()});
    entry.flush({setupDeferred:true});
    await closing;
    expect(component.visible()).toBeFalse();
    expect(localStorage.getItem("keepintax.setup.entry:owner")).toBeNull();
    owner.set(null); fixture.detectChanges();
    owner.set("owner"); fixture.detectChanges();
    http.expectOne(base).flush({...data(),setupDeferred:true});
    await fixture.whenStable(); fixture.detectChanges();
    expect(component.visible()).toBeFalse();
    expect(TestBed.inject(SetupReminderService).owner()).toBe("owner");
  });
  it("keeps setup open on a failed preference write", async () => {
    await load();
    const closing = component.close();
    await Promise.resolve();
    http.expectOne(base+"/entry").flush({}, {status:503,statusText:"Unavailable"});
    await closing;
    expect(component.visible()).toBeTrue();
    expect(component.error()).toContain("לא הצלחנו לשמור");
  });
  it("offers to continue after starting and deferring without any answers", async () => {
    localStorage.setItem("keepintax.setup.entry:owner", "started");
    const blank = {...data(), sources:[], unassigned:[], setupDeferred:true,
      answers:{...data().answers,activity:"   "},setupResume:{businessNumber:"biz",step:0,section:2}};
    http.expectOne(base).flush(blank);
    await fixture.whenStable();
    Object.defineProperty(TestBed.inject(Router),"url",{value:"/agent/setup",configurable:true});
    const opening = component.maybeOpen();
    http.expectOne(base).flush(blank);
    await opening; fixture.detectChanges();
    expect(component.returnScreen()?.action).toBe('בואו נמשיך מאיפה שעצרנו');
    expect(fixture.nativeElement.querySelector('#welcome-title').textContent).toContain('איזה כיף שחזרת');
    expect(component.introductionSection()).toBe(2);
    const failed = component.beginSetup();
    http.expectOne(base+"/entry").flush({}, {status:503,statusText:"Unavailable"});
    await failed; fixture.detectChanges();
    expect(component.welcome()).toBeTrue();
    expect(fixture.nativeElement.querySelector('.welcome [role="alert"]')).toBeTruthy();
    const retry = component.beginSetup();
    http.expectOne(base+"/entry").flush({setupDeferred:false});
    await retry; fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#setup-intro-2')).toBeTruthy();
  });
  it("shows the four return screens in navigation order and continues without changing steps", async () => {
    http.expectOne(base).flush({...data(),answers:{...data().answers,activity:"צילום"}});
    await fixture.whenStable();
    const actions = ["בואו נמשיך מאיפה שעצרנו","בואו נמשיך מאיפה שעצרנו","בואו נמשיך מאיפה שעצרנו","בואו נמשיך מאיפה שעצרנו"];
    for (const [i,step] of [0,1,3,2].entries()) {
      component.step.set(step);
      component.welcome.set(true);
      fixture.detectChanges();
      const page: HTMLElement = fixture.nativeElement;
      const welcome = page.querySelector<HTMLElement>(".welcome")!;
      expect(welcome.querySelector("h1")!.textContent).toContain("איזה כיף שחזרת!");
      expect(welcome.querySelector(".hello")!.textContent).toContain("שלב "+(i+1)+" מתוך 4");
      expect(page.querySelectorAll(".step.completed").length).toBe(i);
      expect(welcome.querySelectorAll(".current-benefit").length).toBe(1);
      expect(welcome.querySelectorAll("article")[[0,1,1,2][i]].classList.contains("current-benefit")).toBeTrue();
      expect(welcome.querySelector(".privacy")!.textContent).toContain("כל מה שמילאת נשמר");
      const button = welcome.querySelector("button")!;
      expect(button.textContent).toContain(actions[i]);
      expect(parseFloat(getComputedStyle(button).borderTopLeftRadius)).toBeGreaterThanOrEqual(29);
      http.expectNone(r => r.url.endsWith('/feezback/source-identities'));
      button.click(); fixture.detectChanges();
      if (step === 1) http.expectOne(r => r.url.endsWith('/feezback/source-identities')).flush([]);
      expect(page.querySelector(".welcome")).toBeNull();
      expect(component.step()).toBe(step);
    }
    expect(component.value("activity")).toBe("צילום");
    expect(consent).not.toHaveBeenCalled();
  });
  it("resumes deferred setup explicitly and clears the account preference", async () => {
    http.expectOne(base).flush({...data(),setupDeferred:true});
    await fixture.whenStable();
    expect(component.visible()).toBeFalse();
    Object.defineProperty(TestBed.inject(Router),"url",{value:"/agent/setup",configurable:true});
    const opening = component.maybeOpen();
    http.expectOne(base).flush({...data(),setupDeferred:true});
    await new Promise(resolve=>setTimeout(resolve,0));
    await opening; fixture.detectChanges();
    expect(component.state()?.setupDeferred).toBeTrue();
    http.expectNone(base+"/entry");
    const continuing = component.beginSetup();
    const entry=http.expectOne(base+"/entry");
    expect(entry.request.body.action).toBe("resume");
    entry.flush({setupDeferred:false});
    await continuing;
    expect(component.visible()).toBeTrue();
    expect(component.state()?.setupDeferred).toBeFalse();
  });
  it("opens payment methods for an existing bank connection and waits for the start button", async () => {
    const dispatch = spyOn(component, "collectAndClassify").and.resolveTo(true);
    const move = spyOn(component, "move").and.resolveTo();
    http.expectOne(base).flush({
      ...data(), businessUnderstood: true, missing: [], unassigned: [],
      sources: [{ ...data().sources[0], billId: 2 }],
    });
    await fixture.whenStable();
    expect(component.step()).toBe(1);
    expect(dispatch).not.toHaveBeenCalled();
    http.expectNone(r => r.url.endsWith("/onboarding/result"));

    await component.beginSetup();
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/feezback/source-identities')).flush([]);
    const start: HTMLButtonElement = fixture.nativeElement.querySelector(".footer app-p-button:last-child button");
    expect(start.textContent).toContain("התחל סיווג");
    expect(start.disabled).toBeTrue();
    const loader = fixture.nativeElement.querySelector('.footer .bank-pull-status') as HTMLElement;
    expect(loader.textContent).toContain('מושכים את התנועות');
    expect(fixture.nativeElement.querySelector('.payment-purpose-table')).not.toBeNull();
    const bodyDisplay = document.body.style.getPropertyValue('display');
    const bodyDisplayPriority = document.body.style.getPropertyPriority('display');
    document.body.style.setProperty('display', 'block', 'important');
    try {
      const loaderBounds = loader.getBoundingClientRect();
      const buttonBounds = start.getBoundingClientRect();
      expect(loaderBounds.width).toBeGreaterThan(0);
      expect(loaderBounds.left >= buttonBounds.right - 1 || buttonBounds.left >= loaderBounds.right - 1).toBeTrue();
      expect(loaderBounds.top).toBeLessThan(buttonBounds.bottom);
      expect(buttonBounds.top).toBeLessThan(loaderBounds.bottom);
    } finally {
      document.body.style.setProperty('display', bodyDisplay, bodyDisplayPriority);
    }
    await flushBankReadiness("partial");
    expect(start.disabled).toBeFalse();
    expect(fixture.nativeElement.querySelector('.bank-pull-warning').textContent).toContain('חלק מהתנועות לא התקבלו. אפשר לסווג את התנועות הזמינות.');
    start.click();
    await Promise.resolve();
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(move).toHaveBeenCalledOnceWith(3);
  });
  for (const account of [null, {provider:"GOOGLE",connected:false}, {provider:"MICROSOFT",connected:true,remoteDisconnectPending:true},
      {provider:"GOOGLE",connected:true}, {provider:"MICROSOFT",connected:true}]) {
    it("decides home versus incomplete setup before revealing the workspace for "+JSON.stringify(account), async () => {
      await load(); fixture.destroy();
      spyOn(TestBed.inject(MyAgentService),"status").and.resolveTo({classificationStarted:true,connected:true,businesses:[]} as any);
      spyOn(TestBed.inject(IntegrationsService),"getGmailSyncStatus").and.returnValue(of({accounts:account?[account]:[]} as any));
      fixture=TestBed.createComponent(SetupComponent);component=fixture.componentInstance;
      fixture.detectChanges();fixture.detectChanges();
      expect(fixture.nativeElement.querySelector(".setup-resolving")).toBeTruthy();
      http.expectOne(base).flush(assigned());
      if (!account?.connected || account.remoteDisconnectPending) {
        await new Promise(resolve => setTimeout(resolve, 0));
        http.expectOne(r => r.url.endsWith('/onboarding/bank-readiness')).flush({status:'waiting'});
      }
      await fixture.whenStable();fixture.detectChanges();
      expect(fixture.nativeElement.querySelector(".setup-resolving")).toBeNull();
      const expected = !account?.connected || !!account.remoteDisconnectPending;
      expect(component.visible()).toBe(expected);
      if (expected) {
        expect(component.step()).toBe(1);
        expect(component.returnScreen()?.action).toBe("בואו נמשיך מאיפה שעצרנו");
        await component.beginSetup(); fixture.detectChanges();
        http.expectOne(r => r.url.endsWith('/feezback/source-identities')).flush([]);
        const start: HTMLButtonElement = fixture.nativeElement.querySelector(".footer app-p-button:last-child button");
        expect(start.textContent).toContain("התחל סיווג");
        expect(start.disabled).toBeTrue();
        await flushBankReadiness("ready");
        expect(start.disabled).toBeFalse();
      }
    });
  }
  it("waits for demo verification before deciding whether setup is complete", async () => {
    await load(); fixture.destroy();
    spyOn(TestBed.inject(MyAgentService),"status").and.resolveTo({classificationStarted:true,connected:true,businesses:[]} as any);
    spyOn(TestBed.inject(OnboardingDemoConnector),"current").and.resolveTo({mailboxes:[{provider:"gmail",authorization:"verified"}]});
    fixture=TestBed.createComponent(SetupComponent);component=fixture.componentInstance;fixture.detectChanges();
    http.expectOne(base).flush({...assigned(),syntheticConnections:true});
    await fixture.whenStable();
    expect(component.hasConnectedMail()).toBeTrue();
    expect(component.visible()).toBeFalse();
  });
  it("rechecks the mailbox before finishing even after an earlier success", async () => {
    await load();
    component.state.set(assigned());
    component.mailStatus.set({accounts:[{provider:"GOOGLE",connected:true}]} as any);
    const start=spyOn(component.collection,"start");
    await component.finish();
    expect(component.step()).toBe(2);
    expect(component.visible()).toBeTrue();
    expect(component.hasConnectedMail()).toBeFalse();
    expect(start).not.toHaveBeenCalled();
    expect(consent).not.toHaveBeenCalled();
  });
  it("opens the first unfinished section for a partially saved business", async () => {
    http.expectOne(base).flush({...data(), answers:{...data().answers,activity:"צילום",workplace:"home",vehicle:"no"}});
    await fixture.whenStable();
    expect(component.welcome()).toBeTrue();
    expect(component.returnScreen()).toBeTruthy();
    expect(component.introductionSection()).toBe(1);
  });
  it("keeps the AI reminder hidden when all requirements have been met since deferral", async () => {
    http.expectOne(base).flush({...data(),setupDeferred:true});
    await fixture.whenStable(); fixture.detectChanges();
    component.state.update(state=>({...state!,businessUnderstood:true,missing:[],sources:[],unassigned:[]}));
    component.status.update(status=>({...status!,connected:true,classificationStarted:true}));
    component.mailStatus.set({accounts:[{provider:"GOOGLE",connected:true}]} as any);
    fixture.detectChanges();
    expect(TestBed.inject(SetupReminderService).owner()).toBeNull();
  });
  it("only offers the AI reminder for an incomplete deferred owner and clears it on sign out", async () => {
    const reminder = TestBed.inject(SetupReminderService);
    http.expectOne(base).flush({...data(),setupDeferred:true});
    await fixture.whenStable(); fixture.detectChanges();
    expect(reminder.owner()).toBe("owner");
    owner.set(null); fixture.detectChanges();
    expect(reminder.owner()).toBeNull();
  });
  for (const path of ["/agent/setup", "/agent/setup?from=home-beta&businessNumber=biz"]) {
    for (const [step, section, selector] of [
      [0, -1, ".introduction-heading"], [0, 0, "#setup-intro-0"],
      [0, 1, "#setup-intro-1"], [0, 2, "#setup-intro-2"],
      [1, 0, ".bank-step"], [3, 0, ".results-step"], [2, 0, ".mail-step"],
      [2, 0, ".mail-step-content"],
    ] as const) {
      const verified = selector === ".mail-step-content";
      const entryStep = step === 3 ? 1 : step;
      const entrySelector = step === 3 ? ".bank-step" : selector;
      it(`opens ${entrySelector} after Later from ${selector} via ${path}`, async () => {
        await load();
        const profile = {
          ...data(), answers: {...data().answers, activity:"צילום"},
          businessUnderstood: step !== 0, missing: [], sources: [], unassigned: [],
        };
        component.state.set(profile);
        component.step.set(step);
        component.introductionSection.set(section);
        const status = {connected: step !== 1, classificationStarted: step === 2, businesses: []};
        const mail = {accounts: verified ? [{provider:"GOOGLE", connected:true}] : []};
        component.status.set(status as any);
        component.mailStatus.set(mail as any);
        fixture.detectChanges();
        fixture.nativeElement.querySelector(".setup-top button").click();
        await Promise.resolve();
        const later = http.expectOne(base + "/entry");
        expect(later.request.body).toEqual({businessNumber:"biz", action:"later", step, section});
        const {action, ...setupResume} = later.request.body;
        later.flush({setupDeferred:true});
        await fixture.whenStable(); fixture.detectChanges();
        expect(component.visible()).toBeFalse();
        expect(TestBed.inject(SetupReminderService).owner()).toBe("owner");
        fixture.destroy();

        spyOn(TestBed.inject(MyAgentService), "status").and.resolveTo(status as any);
        spyOn(TestBed.inject(IntegrationsService), "getGmailSyncStatus").and.returnValue(of(mail as any));
        Object.defineProperty(TestBed.inject(Router), "url", {value:path, configurable:true});
        fixture = TestBed.createComponent(SetupComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
        http.expectOne(req => req.url === base).flush({...profile, setupDeferred:true, setupResume});
        await fixture.whenStable(); fixture.detectChanges();
        expect(component.stepIndex()).toBe([0,1,3,2].indexOf(entryStep));
        http.expectNone(base + "/entry");
        fixture.nativeElement.querySelector(".welcome button").click();
        const resume = http.expectOne(base + "/entry");
        expect(resume.request.body).toEqual({businessNumber:"biz", action:"resume"});
        resume.flush({setupDeferred:false});
        await fixture.whenStable(); fixture.detectChanges();
        expect(component.step()).toBe(entryStep);
        expect(fixture.nativeElement.querySelector(entrySelector)).toBeTruthy();
        if (step === 3) {
          const start: HTMLButtonElement = fixture.nativeElement.querySelector(".footer app-p-button:last-child button");
          expect(start.textContent).toContain("התחל סיווג");
          expect(start.disabled).toBeTrue();
          await flushBankReadiness("ready");
          expect(start.disabled).toBeFalse();
          http.expectNone(r => r.url.endsWith("/onboarding/result"));
        }
        if (step === 0) expect(component.introductionSection()).toBe(section);
        expect(consent).not.toHaveBeenCalled();
      });
    }
  }
  it("resumes the saved section of the second business after a fresh load", async () => {
    const saved = {...data(),setupDeferred:true,setupResume:{businessNumber:"second",step:0,section:2},
      businesses:[{...data().businesses[0],introductionReady:true},{number:"second",name:"צילום",type:"LICENSED"}]};
    http.expectOne(base).flush(saved);
    await fixture.whenStable();
    Object.defineProperty(TestBed.inject(Router),"url",{value:"/agent/setup",configurable:true});
    const opening = component.maybeOpen();
    http.expectOne(base).flush(saved);
    await new Promise(resolve=>setTimeout(resolve,0));
    http.expectOne(r=>r.url===base && r.params.get("businessNumber")==="second").flush({...saved,businessNumber:"second"});
    await new Promise(resolve=>setTimeout(resolve,0));
    await opening; fixture.detectChanges();
    expect(component.returnScreen()?.action).toBe("בואו נמשיך מאיפה שעצרנו");
    const continuing = component.beginSetup();
    const resume=http.expectOne(base+"/entry");
    expect(resume.request.body).toEqual({action:"resume",businessNumber:"second"});
    resume.flush({setupDeferred:false});
    await continuing; fixture.detectChanges();
    expect(component.step()).toBe(0);
    expect(component.introductionSection()).toBe(2);
    expect(component.state()?.businessNumber).toBe("second");
    expect(TestBed.inject(SetupReminderService).owner()).toBeNull();
  });
  it("offers navigation for unfinished setup even before deferral and clears it on completion", async () => {
    await load();
    const reminder = TestBed.inject(SetupReminderService);
    component.visible.set(false);
    fixture.detectChanges();
    expect(reminder.owner()).toBeNull();
    expect(reminder.unfinishedOwner()).toBe("owner");

    component.state.set({
      ...data(), businessUnderstood: true, missing: [], unassigned: [], sources: [],
    });
    component.status.set({ connected: true, classificationStarted: true, businesses: [] } as any);
    component.mailStatus.set({ accounts: [{provider: "GOOGLE", connected: true}] } as any);
    fixture.detectChanges();
    expect(reminder.unfinishedOwner()).toBeNull();
  });
  for (const step of [0, 1, 2, 3]) {
    it(`returns straight to saved step ${step} from the navigation button`, async () => {
      const section = step === 0 ? 2 : 0;
      const saved = {
        ...data(), businessUnderstood: step !== 0, missing: [], unassigned: [], sources: [],
        setupDeferred: true, setupResume: { businessNumber: "biz", step, section },
      };
      http.expectOne(base).flush(saved);
      await fixture.whenStable();
      fixture.detectChanges();
      if (step === 0) spyOn(TestBed.inject(MyAgentService), "context").and.returnValue(null);
      expect(TestBed.inject(SetupReminderService).unfinishedOwner()).toBe("owner");

      Object.defineProperty(TestBed.inject(Router), "url", {
        value: "/agent/setup?from=resume-nav", configurable: true,
      });
      const readResults = spyOn(component, "readResults").and.resolveTo();
      const opening = component.maybeOpen();
      http.expectOne(base).flush(saved);
      await new Promise(resolve => setTimeout(resolve, 0));
      const resume = http.expectOne(base + "/entry");
      expect(resume.request.body).toEqual({ businessNumber: "biz", action: "resume" });
      resume.flush({ setupDeferred: false });
      await opening;
      fixture.detectChanges();

      expect(component.visible()).toBeTrue();
      expect(component.welcome()).toBeFalse();
      expect(component.step()).toBe(step);
      if (step === 0) expect(component.introductionSection()).toBe(section);
      if (step === 3) expect(readResults).toHaveBeenCalled();
      else expect(readResults).not.toHaveBeenCalled();
      expect(consent).not.toHaveBeenCalled();
      expect(TestBed.inject(SetupReminderService).unfinishedOwner()).toBeNull();
    });
  }
  for (const step of [1,2]) {
    it("restores saved step "+step+" when earlier requirements are met", async () => {
      const saved = {...data(),businessUnderstood:true,missing:[],unassigned:[],sources:[],
        setupDeferred:true,setupResume:{businessNumber:"biz",step,section:0}};
      http.expectOne(base).flush(saved);
      await fixture.whenStable(); fixture.detectChanges();
      if (step === 2) sessionStorage.setItem("keepintax.setup.bank-return", JSON.stringify({
        owner:"owner", business:"biz", attempt:"previous", phase:"ready", sources:[], returnedAt:Date.now()
      }));
      expect(TestBed.inject(SetupReminderService).owner()).toBe("owner");
      Object.defineProperty(TestBed.inject(Router),"url",{value:"/agent/setup",configurable:true});
      spyOn(component as any,"readResults").and.resolveTo();
      const opening = component.maybeOpen();
      http.expectOne(base).flush(saved);
      await new Promise(resolve=>setTimeout(resolve,0));
      await opening; fixture.detectChanges();
      expect(component.welcome()).toBeTrue();
      http.expectNone(base+"/entry");
      const button = fixture.nativeElement.querySelector('.welcome button');
      button.click();
      http.expectOne(base+"/entry").flush({setupDeferred:false});
      await fixture.whenStable(); fixture.detectChanges();
      expect(component.welcome()).toBeFalse();
      expect(component.step()).toBe(step);
      expect(component.visible()).toBeTrue();
      if (step === 1) {
        expect(component.bankPullStatus()).toBe("waiting");
        await flushBankReadiness("ready");
        expect(component.bankPullStatus()).toBe("ready");
      }
    });
  }
  it("opens payment methods for an old browser return marker pointing to results", async () => {
    await load();
    fixture.destroy();
    sessionStorage.setItem("keepintax.setup.return", JSON.stringify({
      owner:"owner", business:"biz", path:"/", step:3,
    }));
    fixture = TestBed.createComponent(SetupComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    http.expectOne(r => r.url === base && r.params.get("businessNumber") === "biz").flush({...data(), businessUnderstood:true, missing:[], unassigned:[], sources:[]});
    await fixture.whenStable();
    fixture.detectChanges();
    expect(component.visible()).toBeTrue();
    expect(component.welcome()).toBeFalse();
    expect(component.step()).toBe(1);
    http.expectNone(r => r.url.endsWith("/onboarding/result"));
  });
  it("routes an eligible bank demo through the guarded provider and retains its origin", async () => {
    await load();
    component.state.update((state) => ({
      ...state!,
      syntheticConnections: true,
    }));
    const begin = spyOn(
      TestBed.inject(OnboardingDemoConnector),
      "begin"
    ).and.resolveTo({
      id: "owned-attempt",
      returnTarget: "onboarding-connections",
    });
    const navigate = spyOn(
      TestBed.inject(Router),
      "navigateByUrl"
    ).and.resolveTo(true);
    await component.bank();
    expect(begin).toHaveBeenCalledWith("bank", "onboarding", "biz");
    expect(navigate).toHaveBeenCalledWith(
      "/agent/demo-connection/owned-attempt"
    );
    expect(
      JSON.parse(sessionStorage.getItem("keepintax.setup.return")!)
    ).toEqual(jasmine.objectContaining({ owner: "owner", business: "biz" }));
  });
  it("routes demo mail through simulation instead of requesting a live OAuth URL", async () => {
    await load();
    component.state.update((state) => ({
      ...state!,
      syntheticConnections: true,
    }));
    const begin = spyOn(
      TestBed.inject(OnboardingDemoConnector),
      "begin"
    ).and.resolveTo({
      id: "mail-attempt",
      returnTarget: "onboarding-connections",
    });
    const navigate = spyOn(
      TestBed.inject(Router),
      "navigateByUrl"
    ).and.resolveTo(true);
    component.step.set(2);
    component.visible.set(true);
    fixture.detectChanges();
    const mailStep = document.querySelector(".steps .step.active");
    expect(mailStep?.getAttribute("aria-current")).toBe("step");
    expect(mailStep?.previousElementSibling?.querySelector('img[src$="step-done.svg"]')).toBeTruthy();
    await component.connectMail("MICROSOFT");
    expect(begin).not.toHaveBeenCalled();
    const connecting = component.connectMail("GOOGLE");
    expect(component.mailConnecting()).toBe("GOOGLE");
    await component.connectMail("GOOGLE");
    await connecting;
    expect(component.mailConnecting()).toBeNull();
    expect(begin).toHaveBeenCalledTimes(1);
    expect(begin).toHaveBeenCalledWith("gmail", "onboarding", "biz");
    expect(navigate).toHaveBeenCalledWith(
      "/agent/demo-connection/mail-attempt"
    );
  });
  it("labels source type and number without connection owner", async () => {
    await load();
    const card = { id: 7, name: "1234", type: "CREDIT_CARD", billId: null };
    const primary = component.sourceLabel({
      ...card,
      connectionRole: "primary",
    });
    const spouse = component.sourceLabel({ ...card, connectionRole: "spouse" });
    const bank = component.sourceLabel({
      ...card,
      type: "BANK_ACCOUNT",
      connectionRole: "primary",
    });
    expect(primary).toContain("כרטיס 1234");
    expect(primary).toBe(spouse);
    expect(new Set([primary, bank]).size).toBe(2);
    expect(component.sourceLabel(card)).not.toContain("חיבור");
  });
  it("offers only active sources for assignment", async () => {
    await load();
    component.state.update((s) => ({
      ...s!,
      sources: [
        {
          id: 7,
          name: "1234",
          type: "CREDIT_CARD",
          active: true,
          billId: null,
        },
        {
          id: 8,
          name: "5678",
          type: "CREDIT_CARD",
          active: false,
          billId: null,
        },
      ],
    }));
    expect(component.activeSources().map((s) => s.id)).toEqual([7]);
  });
  it("preserves edited answers when saving fails", async () => {
    await load();
    component.choose("activity", "עיצוב");
    const moving = component.move(1);
    http
      .expectOne(base + "/profile")
      .flush({}, { status: 409, statusText: "Conflict" });
    await moving;
    expect(component.value("activity")).toBe("עיצוב");
    expect(component.step()).toBe(0);
    expect(component.error()).toContain("השמירה לא הושלמה");
    http.expectNone(base + "/accounts/defaults");
  });
  it("reports account group preparation failure without posting an unchanged profile", async () => {
    await load();
    const moving = component.move(1);
    await Promise.resolve();

    http.expectNone(base + "/profile");
    const defaults = http.expectOne(base + "/accounts/defaults");
    expect(defaults.request.method).toBe("POST");
    defaults.flush({}, { status: 500, statusText: "Internal Server Error" });
    await moving;

    expect(component.step()).toBe(1);
    expect(component.error()).toContain("לא הצלחנו להכין את קבוצות השיוך");
    expect(component.error()).not.toContain("השמירה לא הושלמה");
    expect(component.busy()).toBeFalse();
  });
  it("requires profile completion and source assignments before enabling", async () => {
    await load();
    component.state.set({ ...data(), missing: [] });
    expect(component.canEnable()).toBeFalse();
    component.state.set({ ...assigned(), sources: data().sources });
    expect(component.canEnable()).toBeFalse();
    component.state.set(assigned());
    expect(component.canEnable()).toBeTrue();
  });
  it("warns instead of enabling when an unassigned source remains", async () => {
    await load();
    await component.finish();
    expect(component.warning()).toBeTrue();
    expect(consent).not.toHaveBeenCalled();
  });
  it('keeps a connected mailbox staged for an hour until the owner asks to find documents', async () => {
    await load();
    const mail = {accounts:[{provider:'GOOGLE', connected:true}]} as any;
    component.state.set(assigned());
    component.step.set(2);
    expect(component.hasAiAccess()).toBeTrue();
    component.mailStatus.set(mail);
    spyOn(TestBed.inject(IntegrationsService), 'getGmailSyncStatus').and.returnValue(of(mail));
    spyOn<any>(component, 'saveProfile').and.resolveTo();
    const start = spyOn(component.collection, 'start').and.returnValue(new Promise(() => {}));
    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    fakeAsync(() => {
      (component as any).startPolling();
      tick(60 * 60 * 1000);
      (component as any).stopPolling();
    })();
    expect(start).not.toHaveBeenCalled();
    http.expectNone(r => r.method !== 'GET');
    const finish = component.next();
    await fixture.whenStable();
    const authorize = http.expectOne(r => r.url.endsWith('/onboarding/authorize'));
    expect(authorize.request.body).toEqual({businessNumber:'biz', findDocuments:true});
    expect(start).not.toHaveBeenCalled();
    authorize.flush({});
    await finish;
    expect(start).toHaveBeenCalledOnceWith('owner', false, false, true);
    fixture.destroy();
  });
  it("opens the new home for the onboarded business while mail collection runs", async () => {
    await load();
    component.state.set(assigned());
    spyOn<any>(component, "saveProfile").and.resolveTo();
    const authorize = spyOn(component, "scheduleClassification").and.resolveTo();
    spyOn(TestBed.inject(IntegrationsService),"getGmailSyncStatus").and.returnValue(of({accounts:[{provider:"GOOGLE",connected:true}]} as any));
    const collection = spyOn(component.collection, "start").and.returnValue(new Promise(() => {}));
    const navigate = spyOn(TestBed.inject(Router), "navigate").and.resolveTo(true);

    component.results.set({analysis:{runId:'run', status:'complete', saving:true}});
    await component.finish();
    expect(component.collection.savingForHome()).toEqual({owner:'owner',business:'biz'});

    expect(authorize).toHaveBeenCalledWith(true);
    expect(collection).toHaveBeenCalledWith("owner", false, false, true);
    expect(navigate).toHaveBeenCalledWith(["/my-account"], {
      queryParams: { onboarding: "documents", businessNumber: "biz" },
    });
  });
  it("retries a failed mailbox start but does not start a second active import", async () => {
    await load();
    component.state.set(assigned());
    spyOn<any>(component, "saveProfile").and.resolveTo();
    spyOn(component, "scheduleClassification").and.resolveTo();
    spyOn(TestBed.inject(Router), "navigate").and.resolveTo(true);
    spyOn(TestBed.inject(IntegrationsService),"getGmailSyncStatus").and.returnValue(of({accounts:[{provider:"MICROSOFT",connected:true}]} as any));
    const mailJob = { kind: "mail" as const, key: "mail:1", label: "Gmail", startedAt: "2026-12-21T22:00:00Z" };
    component.collection.jobs.set([{ ...mailJob, state: "failed" }]);
    const start = spyOn(component.collection, "start").and.resolveTo();

    await component.finish();
    await component.finish();
    expect(start).toHaveBeenCalledTimes(2);

    component.collection.jobs.set([{ ...mailJob, state: "running" }]);
    await component.finish();
    expect(start).toHaveBeenCalledTimes(2);
  });
  it("assigns by permanent source id and an owned account", async () => {
    await load();
    component.assignmentForm.controls["7"].setValue("999");
    const assigned = component.assign(7, "2");
    const req = http.expectOne(base + "/sources/7/assignment");
    expect(req.request.body).toEqual({ businessNumber: "biz", billId: 2 });
    req.flush({});
    await Promise.resolve();
    http.expectOne((r) => r.url === base).flush(data());
    await assigned;
  });
  it("ignores a previous owner response after an identity change", async () => {
    const req = http.expectOne(base);
    owner.set(null);
    fixture.detectChanges();
    req.flush(data());
    await fixture.whenStable();
    expect(component.state()).toBeNull();
    expect(component.visible()).toBeFalse();
    expect(component.value("activity")).toBe("");
  });
  it("binds callback context to the current owner and business and clears it on sign-out", async () => {
    await load();
    component.rememberReturn();
    const marker = JSON.parse(
      sessionStorage.getItem("keepintax.setup.return")!
    );
    expect(marker.owner).toBe("owner");
    expect(marker.business).toBe("biz");
    owner.set(null);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(sessionStorage.getItem("keepintax.setup.return")).toBeNull();
  });
  it("never infers private account suggestions from the name when business-only is selected", async () => {
    await load();
    component.pickScope("business");
    expect(
      component.suggestions().every((a) => a.type === "business")
    ).toBeTrue();
  });
  it("preserves the owner, business and route before banking navigation", async () => {
    await load();
    component.step.set(1);
    const navigate = spyOn(
      TestBed.inject(Router),
      "navigateByUrl"
    ).and.resolveTo(true);
    await component.bank();
    const marker = JSON.parse(
      sessionStorage.getItem("keepintax.setup.return")!
    );
    expect(marker).toEqual({
      owner: "owner",
      business: "biz",
      path: "/",
      step: 1,
      bankAttempt: jasmine.stringMatching(/^[0-9a-f-]{36}$/),
      startedAt: jasmine.any(Number),
      bankConnected: true,
      bankSources: [{ id:7, billId:null, active:true }],
    });
    expect(navigate).toHaveBeenCalledWith(jasmine.stringMatching(/^\/billing\/open-banking\?onboardingAttempt=/));
    sessionStorage.removeItem("keepintax.setup.return");
    expect(captureSetupBankReturn("owner", "success", marker.bankAttempt)).toBeTrue();
    expect(readSetupBankReturn("owner")?.phase).toBe("waiting");
  });
  it("does not navigate to a malformed saved return path", async () => {
    await load();
    component.visible.set(false);
    const navigate = spyOn(
      TestBed.inject(Router),
      "navigateByUrl"
    ).and.resolveTo(true);
    sessionStorage.setItem(
      "keepintax.setup.return",
      JSON.stringify({
        owner: "owner",
        business: "biz",
        path: "//external.example",
      })
    );
    await component.maybeOpen();
    expect(navigate).not.toHaveBeenCalled();
    expect(component.visible()).toBeFalse();
  });
  it("does not overwrite an answer typed while a refresh is in flight", async () => {
    await load();
    const refresh = (component as any).load("biz");
    const req = http.expectOne((r) => r.url === base);
    component.choose("activity", "תשובה חדשה");
    req.flush(data());
    await refresh;
    expect(component.value("activity")).toBe("תשובה חדשה");
  });
  it("treats provider callback outcomes as feedback rather than connection proof", async () => {
    await load();
    expect(
      connectionReturnMessage("/my-account?feezbackStatus=failure")
    ).toContain("לא הושלם");
    expect(
      connectionReturnMessage("/settings?outlookIntegration=error")
    ).toContain("לא הושלם");
    expect(
      connectionReturnMessage("/settings?googleIntegration=success")
    ).toContain("לפי האימות בשרת");
    expect(
      connectionReturnMessage("/agent/setup?googleIntegration=error&reason=account_conflict")
    ).toContain("מחוברת למשתמש אחר");
    expect(connectionReturnMessage("/ai")).toBe("");
    expect(component.status()?.connected).toBeTrue();
  });
  it('collapses the last open section and opens the first incomplete section on Continue', async () => {
    await load();
    component.introductionSection.set(2);
    component.toggleIntroduction(2);
    expect(component.introductionSection()).toBe(-1);
    await component.next();
    expect(component.introductionSection()).toBe(0);
    expect(component.introductionErrors()).toBeTrue();
    http.expectNone(base + '/understanding');
  });

  it('transcribes into the originating field and keeps the other draft', async () => {
    await load();
    component.form.patchValue({ activity:'תיאור', businessStory:'פרטים' });
    spyOn(component.voice, 'start').and.callFake(async options => options.send('תמלול'));
    await component.startVoice('activity');
    expect(component.value('activity')).toBe('תיאור תמלול');
    expect(component.value('businessStory')).toBe('פרטים');
    await component.startVoice('businessStory');
    expect(component.value('activity')).toBe('תיאור תמלול');
    expect(component.value('businessStory')).toBe('פרטים\nתמלול');
  });

  it("runs understanding on Continue and requires explicit confirmation before opening bank step", async () => {
    await load();
    completeAnswers();
    const save = spyOn(component as any, "saveProfile").and.resolveTo();
    const task = component.next();
    await Promise.resolve();
    const request = http.expectOne(base + "/understanding");
    expect(save).toHaveBeenCalled();
    expect(component.understandingDialog()).toBeTrue();
    request.flush({ output: profile(), continuation: "signed-ready" });
    await task;
    expect(component.step()).toBe(0);
    const accepting = component.acceptUnderstanding();
    http.expectOne(base + "/understanding/accept").flush({});
    await Promise.resolve();
    await Promise.resolve();
    http
      .expectOne(
        (r) => r.url === base && r.params.get("businessNumber") === "biz"
      )
      .flush({ ...data(), businessUnderstood: true });
    await fixture.whenStable();
    http
      .expectOne(base + "/accounts/defaults")
      .flush({ ...data(), businessUnderstood: true });
    await accepting;
    expect(component.step()).toBe(1);
    expect(component.understandingDialog()).toBeFalse();
  });
  it("opens the next introduction before allowing banking", async () => {
    await load();
    const first = { number: 'biz', name: 'נגרות', type: 'EXEMPT', introductionReady: true };
    const second = { number: 'second', name: 'שובל', type: 'EXEMPT', introductionReady: false };
    component.state.set({ ...data(), businesses: [first, second], businessUnderstood:false, missing:[] });
    const loadBusiness = spyOn(component as any, 'load').and.callFake(async (business: string) => {
      component.state.set({
        ...data(), businessNumber: business, businesses: [first, second],
        businessUnderstood: business === 'biz', missing: [],
      });
      return true;
    });
    const accounts = spyOn(component, 'ensureAccounts').and.resolveTo();
    component.step.set(0);
    component.understanding.set({ output: profile(), continuation: 'signed-ready' });
    const approval = component.acceptUnderstanding();
    const confirmation = http.expectOne(base+'/understanding/accept');
    expect(confirmation.request.body.businessNumber).toBe('biz');
    confirmation.flush({});
    await approval;
    expect(component.step()).toBe(0);
    expect(loadBusiness).toHaveBeenCalledWith('second', 'owner', jasmine.any(Number));
    expect(component.introductionNotice()).toContain('שובל');
    expect(accounts).not.toHaveBeenCalled();
    component.requestBank();
    await fixture.whenStable();
    expect(component.bankConsentVisible()).toBeFalse();
    component.state.set({ ...component.state()!, businessUnderstood:true, missing:[] });
    await component.move(1);
    expect(component.step()).toBe(1);
    expect(accounts).toHaveBeenCalledTimes(1);
  });
  it('resumes a pending introduction with a clean form and keeps both names visible', async () => {
    const businesses = [
      { number: 'biz', name: 'נגרות', type: 'EXEMPT', introductionReady: true },
      { number: 'second', name: 'צילום', type: 'EXEMPT', introductionReady: false },
    ];
    http.expectOne(base).flush({ ...data(), businesses, businessUnderstood: true, missing: [],
      answers: { ...data().answers, activity: 'נגרות' } });
    // The initial parallel status request starts in beforeEach, outside fakeAsync.
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    component.introductionSection.set(2);
    component.introductionErrors.set(true);
    http.expectOne(req => req.url === base && req.params.get('businessNumber') === 'second')
      .flush({ ...data(), businesses, businessNumber: 'second', businessUnderstood: false });
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    expect(component.step()).toBe(0);
    expect(component.introductionSection()).toBe(0);
    expect(component.introductionErrors()).toBeFalse();
    expect(component.form.controls.activity.value).toBe('');
    expect(component.introductionNotice()).toContain('נגרות');
    expect(component.introductionNotice()).toContain('צילום');
    fixture.destroy();
  });
  it('requires an owned mailbox target for both providers and binds the return to it', async () => {
    await load();
    const businesses = [...data().businesses, { number:'second', name:'עסק שני', type:'EXEMPT', introductionReady:true }];
    component.state.set({ ...data(), businesses, businessUnderstood:true, missing:[] });
    component.step.set(2);
    const integrations = TestBed.inject(IntegrationsService);
    const google = integrations.getGoogleConnectUrl = jasmine.createSpy().and.returnValue(noConnectionUpdates);
    const outlook = integrations.getOutlookConnectUrl = jasmine.createSpy().and.returnValue(noConnectionUpdates);
    await component.connectMail('GOOGLE');
    component.mailBusinessForm.controls.number.setValue('foreign');
    await component.connectMail('MICROSOFT');
    expect(google).not.toHaveBeenCalled();
    expect(outlook).not.toHaveBeenCalled();
    component.mailBusinessForm.controls.number.setValue('second');
    await component.connectMail('GOOGLE');
    await component.connectMail('MICROSOFT');
    expect(google).toHaveBeenCalledOnceWith(undefined, 'second');
    expect(outlook).toHaveBeenCalledOnceWith(undefined, 'second');
    component.state.update(s => ({ ...s!, syntheticConnections:true }));
    spyOn(TestBed.inject(OnboardingDemoConnector), 'begin').and.resolveTo({ id:'mail', returnTarget:'onboarding-connections' });
    spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    await component.connectMail('GOOGLE');
    expect(JSON.parse(sessionStorage.getItem('keepintax.setup.return')!)).toEqual(
      jasmine.objectContaining({business:'second', step:2, owner:'owner'}));
    expect(component.state()?.businessNumber).toBe('biz');
  });
  it('blocks ambiguous legacy sources and permits an owned mixed assignment', async () => {
    await load();
    const businesses = [...data().businesses, { number:'second', name:'עסק שני', type:'EXEMPT', introductionReady:true }];
    const state = { ...data(), businesses, businessUnderstood:true, missing:[], unassigned:[],
      sources:[{ ...data().sources[0], billId:2 }] };
    for (const [usageType, businessNumber, ready] of [
      ['unknown','biz',false], ['business','foreign',false], ['mixed','second',true], ['home','biz',true],
    ] as const) {
      component.state.set({ ...state, bills:[{ ...state.bills[0], businessNumber, usageType }] });
      expect(component.canEnable()).withContext(usageType).toBe(ready);
    }
  });
  it('reviews an already approved second business before banking without another model request', async () => {
    await load();
    const businesses = [{...data().businesses[0], introductionReady:true},
      { number:'second', name:'צילום', type:'EXEMPT', introductionReady:true }];
    const state = { ...data(), businesses, businessUnderstood:true, missing:[] };
    component.state.set(state);
    component.step.set(0);
    completeAnswers();
    spyOn(component,'saveProfile').and.resolveTo();
    (component as any).dirty = false;
    const next = component.next();
    await new Promise(resolve => setTimeout(resolve,0));
    http.expectOne(r => r.url === base && r.params.get('businessNumber') === 'second')
      .flush({...state, businessNumber:'second', answers:{...data().answers,activity:'צילום'}});
    await next;
    expect(component.form.controls.activity.value).toBe('צילום');
    expect(component.step()).toBe(0);
    expect(component.introductionNotice()).toContain('צילום');
    const moving = component.move(1);
    await new Promise(resolve => setTimeout(resolve,0));
    http.expectOne(base + '/accounts/defaults').flush({...state, businessNumber:'second'});
    await moving;
    expect(component.step()).toBe(1);
    fixture.destroy();
  });
  it('uses the selected business bill without switching the setup context', async () => {
    await load();
    const businesses = [...data().businesses, { number:'second', name:'עסק שני', type:'EXEMPT', introductionReady:true }];
    const bills = [...data().bills, { id:13, name:'עסק שני', businessNumber:'second', usageType:'business' }];
    const state = { ...data(), businesses, bills };
    component.state.set(state);
    component.chooseSourceBusiness(state.sources[0]);
    expect(component.choosingSourceBusiness()).toBe(7);
    http.expectNone(base+'/sources/7/assignment');
    const selected = component.assignSelectedSourceBusiness(7, 'second');
    const request = http.expectOne(base+'/sources/7/assignment');
    expect(request.request.body).toEqual({ businessNumber:'second', billId:13 });
    request.flush({});
    await selected;
    http.expectNone(base);
    expect(component.state()?.businessNumber).toBe('biz');
    expect(component.sourceBusinessName(component.state()!.sources[0])).toBe('עסק שני');
  });
  it("still allows development navigation with incomplete answers without enabling automation", async () => {
    await load();
    const moving = component.move(1);
    await Promise.resolve();
    await Promise.resolve();
    http.expectOne(base + "/accounts/defaults").flush(data());
    await moving;
    expect(component.step()).toBe(1);
    expect(component.canEnable()).toBeFalse();
    expect(consent).not.toHaveBeenCalled();
  });
  it('reuses an unchanged approved understanding without another model request', async () => {
    await load(); completeAnswers();
    component.state.set({...data(),missing:[],businessUnderstood:true});
    spyOn(component,'saveProfile').and.resolveTo();
    component.introductionSection.set(2);
    const moving=component.next();
    await Promise.resolve();await Promise.resolve();await Promise.resolve();
    http.expectNone(base+'/understanding');
    http.expectOne(base+'/accounts/defaults').flush({...data(),missing:[],businessUnderstood:true});
    await moving;expect(component.step()).toBe(1);expect(component.understandingDialog()).toBeFalse();
  });
  for (const pending of [0, 1]) {
    it('checks current results before re-entry with ' + pending + ' new transactions', async () => {
      await load();
      component.state.set(assigned());
      component.status.update(status => ({...status!, classificationStarted:true}));
      component.step.set(1);
      component.classificationRequested.set(pending > 0);
      component.results.set({pending:1 - pending, importedOutgoingCount:253, rows:[]});
      component['bankReadiness'].set('ready');
      const dispatch = spyOn(component, 'collectAndClassify').and.resolveTo(true);
      const move = spyOn(component, 'move').and.resolveTo();
      const next = component.next();
      await component.next();
      http.expectOne(r => r.url.endsWith('/onboarding/result')).flush({
        pending, importedOutgoingCount:253 + pending, classificationOutgoingCount:245 + pending,
        respondedOutgoingCount:245, rows:[], analysis:{runId:'previous',status:'complete',saving:false},
      });
      await next;
      expect(dispatch).toHaveBeenCalledTimes(pending);
      expect(move).toHaveBeenCalledOnceWith(3);
      if (!pending) {
        component.step.set(3);
        expect(component.classificationActive()).toBeFalse();
        expect(component.resultProgress()).toEqual({total:245, completed:245, percent:100});
        expect(component.resultProgressFinished()).toBeTrue();
      }
    });
  }
  it('does not dispatch or navigate on a failed re-entry check', async () => {
    await load();
    component.state.set(assigned());
    component.status.update(status => ({...status!, classificationStarted:true}));
    component.step.set(1);
    component['bankReadiness'].set('ready');
    const dispatch = spyOn(component, 'collectAndClassify');
    const next = component.next();
    http.expectOne(r => r.url.endsWith('/onboarding/result')).flush({}, {status:503,statusText:'Unavailable'});
    await next;
    expect(component.error()).toBeTruthy();
    expect(component.busy()).toBeFalse();
    expect(component.step()).toBe(1);
    expect(dispatch).not.toHaveBeenCalled();
  });
  it('keeps the loader for pending work but not clarification-only outcomes', async () => {
    await load();component.results.set({pending:3,counts:[],rows:[]});expect(component.classificationActive()).toBeFalse();component.classificationRequested.set(true);expect(component.classificationActive()).toBeTrue();
    component.results.set({pending:0,counts:[{state:'waiting',count:6}],rows:[]});expect(component.classificationActive()).toBeFalse();
  });
  it('refreshes results and broadcasts only changed current-owner classifications', async () => {
    await load();
    const transactions=(component as any).transactions, cache=(component as any).transactionCache;
    const changed=spyOn(transactions,'notifyClassificationChanged'),invalidated=spyOn(cache,'invalidate');
    const result={pending:0,counts:[{state:'classified',count:1}],rows:[{merchantName:'ספק'}]};
    for(let i=0;i<2;i++){const reading=component.readResults();http.expectOne(r=>r.url.endsWith('/onboarding/result')).flush(result);await reading;}
    expect(changed).toHaveBeenCalledTimes(1);expect(changed).toHaveBeenCalledWith('owner');expect(invalidated).toHaveBeenCalledTimes(1);
  });

  it('coalesces current-context result reads and displays saved rows while pending work continues', async () => {
    await load(); component.step.set(3);component.visible.set(true);component.classificationRequested.set(true);
    const changed=spyOn((component as any).transactions,'notifyClassificationChanged');
    const first=component.readResults(), overlapping=component.readResults();
    const reads=http.match(r=>r.url.endsWith('/onboarding/result'));
    expect(reads.length).toBe(1);
    const result={pending:36,importedOutgoingCount:57,respondedOutgoingCount:21,counts:[{state:'classified',count:'18'},{state:'failed',count:1},{state:'waiting',count:2}],rows:[{merchantName:'ספק מהבקשה המהירה',category:'עסק',subCategory:'תוכנות',amount:-50,currency:'ILS'}]};
    reads[0].flush(result);await Promise.all([first,overlapping]);fixture.detectChanges();
    expect(component.classificationActive()).toBeTrue();expect(component.resultCount(['classified'])).toBe(18);
    expect(fixture.nativeElement.textContent).toContain('ספק מהבקשה המהירה');
    const progress = (fixture.nativeElement as HTMLElement).querySelector<HTMLProgressElement>('[data-result-progress] progress');
    expect(progress?.value).toBe(21);
    expect(progress?.max).toBe(57);
    expect(component.resultCount(['failed'])).toBe(1);
    expect(changed).toHaveBeenCalledTimes(1);
    const failed=component.readResults();http.expectOne(r=>r.url.endsWith('/onboarding/result')).flush({}, {status:503,statusText:'temporary'});await failed;
    expect(component.results()).toEqual(result);fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('ספק מהבקשה המהירה');
    const refreshError = 'לא הצלחנו לעדכן את התוצאות כרגע';
    expect(fixture.nativeElement.textContent).toContain(refreshError);
    const recovered = component.readResults();
    http.expectOne(r => r.url.endsWith('/onboarding/result')).flush(result);
    await recovered;
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain(refreshError);
    expect(changed).toHaveBeenCalledTimes(1);

    const done=component.readResults();http.expectOne(r=>r.url.endsWith('/onboarding/result')).flush({...result,pending:0,counts:[{state:'classified',count:19},{state:'failed',count:1}]});await done;
    fixture.detectChanges();expect(component.classificationActive()).toBeFalse();expect(component.resultCount(['classified'])).toBe(19);
  });
  it('preserves an unrelated setup error when results refresh successfully', async () => {
    await load();
    const reading = component.readResults();
    component.error.set('לא הצלחנו לשמור את הפרטים');
    http.expectOne(r => r.url.endsWith('/onboarding/result')).flush({pending: 0, counts: [], rows: []});
    await reading;
    expect(component.error()).toBe('לא הצלחנו לשמור את הפרטים');
  });
  it('ignores a late result after the selected business changes',async()=>{
    await load(); const changed=spyOn((component as any).transactions,'notifyClassificationChanged');
    const pending=component.readResults();const request=http.expectOne(r=>r.url.endsWith('/onboarding/result'));
    component.state.update(s=>({...s!,businessNumber:'other-business'}));
    request.flush({pending:0,counts:[{state:'classified',count:18}],rows:[{merchantName:'stale'}]});await pending;
    expect(component.results()).toBeNull();expect(changed).not.toHaveBeenCalled();
  });
  it('polls saved results without refreshing metadata and avoids overlapping ticks',fakeAsync(()=>{
    http.expectOne(base).flush(data());flushMicrotasks();fixture.detectChanges();
    component.state.set({...data(),businessUnderstood:true});component.step.set(3);component.visible.set(true);
    (component as any).dirty=false;component.busy.set(false);
    let release!:()=>void;const held=new Promise<void>(r=>release=r);const calls:string[]=[];
    spyOn(component,'readResults').and.callFake(async()=>{calls.push('results');await held;});
    spyOn<any>(component,'load').and.callFake(async()=>{calls.push('metadata');});
    let callback:()=>void=()=>{};spyOn(window,'setInterval').and.callFake(((fn:()=>void)=>{callback=fn;return 12345;}) as any);
    (component as any).startPolling();callback();callback();flushMicrotasks();expect(calls).toEqual(['results']);
    expect(component.busy()).toBeFalse();expect((component as any).dirty).toBeFalse();expect(component.visible()).toBeTrue();
    release();flushMicrotasks();expect(calls).toEqual(['results']);
    (component as any).stopPolling();
  }));
  function readyPolling() {
    http.expectOne(base).flush(data());flushMicrotasks();fixture.detectChanges();
    component.state.set({...data(),businessUnderstood:true});component.step.set(3);component.visible.set(true);
    (component as any).dirty=false;component.busy.set(false);component.classificationRequested.set(true);
    component.results.set({pending:18,counts:[],rows:[]});
  }
  it('shows monthly settlements separately from private spending', fakeAsync(() => {
    readyPolling();
    component['stopPolling']();
    component.results.set({rows: [], decisions: [
      {id: 1, label: 'technical', subCategory: 'חיוב אשראי חודשי', amount: -500, currency: 'ILS'},
      {id: 2, label: 'private', amount: -10, currency: 'ILS'},
    ]});
    expect(component.resultSummary().additionalGroups.map(g => [g.name, g.rows.map(r => r.id)]))
      .toEqual([['הוצאות פרטיות', [2]], ['תנועות טכניות', [1]]]);
    expect(component.resultSummary().count).toBe(0);
  }));

  it('freezes five cards at completion and opens mail while writes continue', fakeAsync(() => {
    readyPolling();
    component['stopPolling']();
    spyOn(component, 'saveProfile').and.resolveTo();
    const rows = Array.from({length: 15}, (_, i) => ({
      id: i + 1, merchantName: 'ספק ' + i, amount: -10, currency: 'ILS', label: 'private',
    }));
    const poll = (count: number, status = 'complete', runId = 'first') => {
      component.results.set({analysis: {runId, status, saving: status === 'complete'},
        decisions: rows.slice(0, count), rows: [], pending: 30});
      fixture.detectChanges();
    };
    poll(8, 'running');
    const first = component.currentCard()?.id;
    poll(9);
    expect(component.resultProgress()?.percent).toBe(100);
    expect(component.currentCard()?.id).toBe(first);
    for (let i = 0; i < 5; i++) {
      expect(component.currentCard()).toBeTruthy();
      poll(10 + i);
      expect(component.additionalResults()[0].rows.some(row => row.id === 10 + i)).toBeTrue();
      tick(1000);
    }
    poll(15);
    expect(component.currentCard()).toBeNull();
    expect(component.additionalResults()[0].rows.length).toBe(15);
    expect(component.classificationActive()).toBeTrue();
    void component.next();
    flushMicrotasks();
    expect(component.step()).toBe(2);
    expect(component.classificationSaving()).toBeTrue();
    fixture.detectChanges();
    component.step.set(3);
    poll(15);
    expect(component.currentCard()).toBeNull();
    poll(15, 'running', 'second');
    component.results.update(r => ({...r, decisions: [...rows, {...rows[0], id: 16}]}));
    fixture.detectChanges();
    expect(component.currentCard()?.id).toBe(16);
    tick(1000);
  }));
  it('reads only results every second while active, then reads only results on the results screen',fakeAsync(()=>{
    readyPolling();let pending=18;
    const results=spyOn(component,'readResults').and.callFake(async()=>{component.results.set({pending,counts:[],rows:[]});});
    const metadata=spyOn<any>(component,'load').and.resolveTo();
    (component as any).startPolling();tick(999);expect(results).not.toHaveBeenCalled();
    tick(1);expect(results).toHaveBeenCalledTimes(1);tick(3000);expect(results).toHaveBeenCalledTimes(4);
    expect(metadata).not.toHaveBeenCalled();
    pending=0;tick(1000);expect(results).toHaveBeenCalledTimes(5);expect(component.classificationActive()).toBeFalse();
    tick(2999);expect(results).toHaveBeenCalledTimes(5);expect(metadata).not.toHaveBeenCalled();
    tick(1);expect(results).toHaveBeenCalledTimes(6);expect(metadata).not.toHaveBeenCalled();
    tick(4000);expect(results).toHaveBeenCalledTimes(7);expect(metadata).not.toHaveBeenCalled();
    (component as any).stopPolling();
  }));
  it('never overlaps a slow result read with either timer and clears both timers on stop',fakeAsync(()=>{
    readyPolling();let release!:()=>void;const held=new Promise<void>(r=>release=r);
    const results=spyOn(component,'readResults').and.callFake(async()=>{await held;});
    const metadata=spyOn<any>(component,'load').and.resolveTo();
    (component as any).startPolling();tick(1000);expect(results).toHaveBeenCalledTimes(1);
    tick(7000);expect(results).toHaveBeenCalledTimes(1);expect(metadata).not.toHaveBeenCalled();
    release();flushMicrotasks();tick(1000);expect(results).toHaveBeenCalledTimes(2);
    (component as any).stopPolling();tick(8000);expect(results).toHaveBeenCalledTimes(2);
  }));
  it('shares a real in-flight results HTTP read across poll restart without issuing duplicates',fakeAsync(()=>{
    readyPolling();(component as any).startPolling();tick(1000);
    const request=http.expectOne(r=>r.url.endsWith('/onboarding/result'));
    (component as any).startPolling();tick(5000);
    http.expectNone(r=>r.url.endsWith('/onboarding/result'));
    request.flush({pending:1,counts:[],rows:[]});flushMicrotasks();
    tick(1000);http.expectOne(r=>r.url.endsWith('/onboarding/result')).flush({pending:0,counts:[],rows:[]});flushMicrotasks();
    (component as any).stopPolling();
  }));
  it('does not start metadata refresh if classification becomes active during an idle results read',fakeAsync(()=>{
    readyPolling();component.results.set({pending:0,rows:[]});
    let release!:()=>void;const held=new Promise<void>(r=>release=r);
    const results=spyOn(component,'readResults').and.callFake(async()=>{await held;});
    const metadata=spyOn<any>(component,'load').and.resolveTo();
    (component as any).startPolling();tick(4000);expect(results).toHaveBeenCalledTimes(1);
    component.results.set({pending:18,rows:[]});release();flushMicrotasks();expect(metadata).not.toHaveBeenCalled();
    tick(1000);expect(results).toHaveBeenCalledTimes(2);expect(metadata).not.toHaveBeenCalled();
    (component as any).stopPolling();
  }));
  it('polls results even with unsaved form answers without replacing those answers', async () => {
    await load();component.state.set({...data(),businessUnderstood:true});component.step.set(3);component.visible.set(true);
    (component as any).dirty=true;
    const loadSpy=spyOn<any>(component,'load').and.resolveTo(),resultsSpy=spyOn(component,'readResults').and.resolveTo();
    let callback:()=>void=()=>{};spyOn(window,'setInterval').and.callFake(((fn:()=>void,delay:number)=>{if(delay===1000)callback=fn;return 12345;}) as any);
    component.classificationRequested.set(true);component.results.set({pending:1,rows:[]});
    (component as any).startPolling();callback();await fixture.whenStable();
    expect(loadSpy).not.toHaveBeenCalled();expect(resultsSpy).toHaveBeenCalledTimes(1);
  });

  it('requires all five new answers and retains free-form other details',async()=>{
    await load();completeAnswers();expect(component.canUnderstand()).toBeTrue();
    for(const q of component.additionalQuestions){component.choose(q.key,'');expect(component.canUnderstand()).toBeFalse();component.choose(q.key,'other');expect(component.canUnderstand()).toBeFalse();component.choose(q.key+'Other','פירוט עסקי');expect(component.canUnderstand()).toBeTrue();}
  });

  it('makes no setup or result reads while waiting for source assignment', fakeAsync(() => {
    readyPolling();
    component.step.set(1);
    const watch = spyOn(TestBed.inject(SetupConnectionUpdates), 'watch').and.returnValue(new Subject<ConnectionUpdate>());
    const metadata = spyOn<any>(component, 'load').and.resolveTo();
    const results = spyOn(component, 'readResults').and.resolveTo();
    (component as any).startPolling();
    tick(12000);
    expect(watch).not.toHaveBeenCalled();
    expect(metadata).not.toHaveBeenCalled();
    expect(results).not.toHaveBeenCalled();
    (component as any).stopPolling();
  }));
  it('persists the selected business or home purpose through the existing assignment API', async () => {
    await load();
    const bills=[...data().bills,{id:3,name:'עסק',businessNumber:'biz',usageType:'business'}];
    component.state.set({...data(),bills});
    const selected=component.setSourcePurpose(7,'business');
    const request=http.expectOne(base+'/sources/7/assignment');
    expect(request.request.body).toEqual({businessNumber:'biz',billId:3});
    request.flush({});
    await selected;
    http.expectNone(base);
    expect(component.sourcePurpose(component.state()!.sources[0])).toBe('business');
  });
  it('keeps the old list hidden during processing and reveals the persisted list on notification', async () => {
    await load();
    fakeAsync(() => {
      component.step.set(1);
      component.visible.set(true);
      component.form.patchValue({activity:'טיוטה'});
      component.bankReturn.set({
        owner:'owner', business:'biz', attempt:'attempt', returnedAt:Date.now(),
        connected:true, phase:'waiting', sources:[{id:7,billId:1,active:true}],
      });
      const updates = new Subject<ConnectionUpdate>();
      spyOn(TestBed.inject(SetupConnectionUpdates),'watch').and.returnValue(updates);
      (component as any).startPolling();
      updates.next({revision:'pending',phase:'waiting'});
      tick(18000);
      http.expectNone(base);
      updates.next({revision:'processing',phase:'processing'});
      expect(component.bankWaiting()).toBeTrue();
      expect(component.bankReturn()?.phase).toBe('processing');
      http.expectNone(base);
      tick(9000);
      http.expectNone(base);
      updates.next({revision:'ready',phase:'ready'});
      updates.next({revision:'duplicate',phase:'ready'});
      http.expectOne(req=>req.url===base).flush({
        ...data(), sources:[{id:99,type:'CREDIT_CARD',name:'חדש',active:true,billId:null}],unassigned:[99],
      });
      flushMicrotasks();
      expect(component.bankWaiting()).toBeFalse();
      expect(component.state()?.sources[0].id).toBe(99);
      expect(component.form.controls.activity.value).toBe('טיוטה');
      expect(updates.observers.length).toBe(0);
      tick(12000);
      http.expectNone(base);
      component.dismiss();
      sessionStorage.removeItem('keepintax.setup.bank-return');
    })();
  });
  it('offers a permissions-only check after the return times out', async () => {
    await load();
    component.bankReturn.set({
      owner:'owner', business:'biz', attempt:'attempt', returnedAt:Date.now()-61_000,
      connected:true, phase:'waiting', sources:[],
    });
    (component as any).startBankDeadline();
    expect(component.bankMessage()).toBe('העדכון מהבנק עדיין לא התקבל');
    expect(component.bankWaiting()).toBeFalse();
    const checking=component.checkBankConnection();
    const req=http.expectOne(r=>r.url.endsWith('/feezback/refresh-permissions'));
    expect(req.request.body).toEqual({onboardingAttempt:'attempt'});
    req.flush({complete:false});
    await checking;
    expect(component.bankReturn()?.phase).toBe('failed');
    expect(component.bankReturn()?.connected).toBeTrue();
    sessionStorage.removeItem('keepintax.setup.bank-return');
  });
  it('ignores notifications from a stale owner generation',async()=>{
    await load();component.visible.set(true);
    await (component as any).refreshConnectionUpdate('someone-else',(component as any).generation);
    http.expectNone(base);
  });



  it('uses the same home from the second business and requires an explicit mixed target', async () => {
    await load();
    const businesses = [...data().businesses, {number:'second',name:'צילום',type:'EXEMPT',introductionReady:true}];
    const bills = [...data().bills,
      {id:3,name:'חשבון מעורב נגרות',usageType:'mixed',businessNumber:'biz'},
      {id:4,name:'חשבון מעורב צילום',usageType:'mixed',businessNumber:'second'}];
    component.state.set({...data(),businesses,bills,businessNumber:'second'});
    const home = component.setSourcePurpose(7,'home');
    const assign = http.expectOne(base+'/sources/7/assignment');
    expect(assign.request.body).toEqual({businessNumber:'biz',billId:2});
    assign.flush({});
    await home;
    component.chooseSourceBusiness(component.state()!.sources[0],'mixed');
    expect(component.sourceBusinessForm.controls.number.value).toBe('');
    await component.setSourcePurpose(7,'mixed');
    await component.assignSelectedSourceBusiness(7,'foreign');
    http.expectNone(base+'/sources/7/assignment');
    const mixed = component.assignSelectedSourceBusiness(7,'second');
    const pick = http.expectOne(base+'/sources/7/assignment');
    expect(pick.request.body).toEqual({businessNumber:'second',billId:4});
    pick.flush({});
    await mixed;
    expect(component.sourceBusinessName(component.state()!.sources[0])).toBe('צילום');
    expect(component.state()!.businessNumber).toBe('second');
    http.expectNone(base+'/accounts/defaults');
  });

  it('refreshes references to merged home accounts on resume before classification', async () => {
    const prior = {...data(), businessUnderstood:true, missing:[], accountsNeedSetup:true,
      sources:[{...data().sources[0],billId:9}],unassigned:[]};
    http.expectOne(base).flush(prior);
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    // A resumed setup uses the persisted canonical IDs returned by the server.
    http.expectOne(base+'/accounts/defaults').flush({...prior,accountsNeedSetup:false,
      sources:[{...prior.sources[0],billId:2}]});
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    http.expectNone(r => r.url.endsWith('/onboarding/result'));
    expect(component.step()).toBe(1);
    expect(component.state()!.sources[0].billId).toBe(2);
    expect(component.sourcePurpose(component.state()!.sources[0])).toBe('home');
    expect(component.canEnable()).toBeFalse();
    await flushBankReadiness("ready");
    expect(component.canEnable()).toBeTrue();
    fixture.destroy();
  });

  it('assigns mixed directly for a single business', async () => {
    await load();
    component.state.set({...data(),bills:[...data().bills,{id:5,name:'חשבון מעורב נגרות',usageType:'mixed',businessNumber:'biz'}]});
    const saving = component.setSourcePurpose(7,'mixed');
    const request = http.expectOne(base+'/sources/7/assignment');
    expect(request.request.body).toEqual({businessNumber:'biz',billId:5});
    request.flush({});
    await saving;
    expect(component.sourcePurpose(component.state()!.sources[0])).toBe('mixed');
  });

  it('saves business/home usage through existing account assignments and switches exclusively',async()=>{
    await load();const bills=[...data().bills,{id:3,name:'העסק',businessNumber:'biz',usageType:'business'}];
    component.state.set({...data(),bills});
    const saving=component.setSourcePurpose(7,'business');
    expect(component.sourcePurpose(component.state()!.sources[0])).toBe('business');
    http.expectNone(base+'/accounts/defaults');
    const assign=http.expectOne(base+'/sources/7/assignment');expect(assign.request.body).toEqual({businessNumber:'biz',billId:3});assign.flush({});
    await saving;
    http.expectNone(base);
    const switching=component.setSourcePurpose(7,'home');
    expect(component.sourcePurpose(component.state()!.sources[0])).toBe('home');
    const change=http.expectOne(base+'/sources/7/assignment');expect(change.request.body.billId).toBe(2);change.flush({});
    await switching;
    http.expectNone(base);
    expect(component.sourcePurpose(component.state()!.sources[0])).toBe('home');
  });
  it('accepts another source while the first assignment is saving', async () => {
    await load();
    const first = data().sources[0];
    const second = {...first, id:8};
    const bills = [...data().bills,{id:3,name:'העסק',businessNumber:'biz',usageType:'business'}];
    const state = {...data(), bills, sources:[first,second]};
    component.state.set(state);
    const firstSave = component.setSourcePurpose(7,'business');
    const secondSave = component.setSourcePurpose(8,'home');
    expect(component.busy()).toBeFalse();
    expect(component.sourcePurpose(second)).toBe('home');
    const firstRequest = http.expectOne(base+'/sources/7/assignment');
    http.expectNone(base+'/sources/8/assignment');
    firstRequest.flush({});
    await firstSave;
    http.expectNone(base);
    http.expectOne(base+'/sources/8/assignment').flush({});
    await secondSave;
    http.expectNone(base);
    expect(component.state()?.sources.map(source => source.billId)).toEqual([3, 2]);
    expect(component.savingSource(8)).toBeFalse();
  });

  it('checks stored connection status quietly before offering Feezback', async () => {
    await load();
    component.visible.set(true);
    component.step.set(1);
    const first = data().sources[0];
    component.state.set({...data(), sources:[{...first,active:false}]});
    const retry = component.reconnectSource(first.id);
    expect(component.busy()).toBeFalse();
    http.expectOne(req=>req.url===base).flush({...data(), sources:[first]});
    await retry;
    expect(component.state()?.sources[0].active).toBeTrue();
    expect(component.bankConsentVisible()).toBeFalse();
    const failedRetry = component.reconnectSource(first.id);
    http.expectOne(req=>req.url===base).flush({...data(), sources:[{...first,active:false}]});
    await failedRetry;
    expect(component.bankConsentVisible()).toBeTrue();
  });

  it('creates missing internal defaults and never changes a shared mixed account',async()=>{
    await load();component.state.set({...data(),bills:[{id:8,name:'משותף',businessNumber:'biz',usageType:'mixed'}]});
    const saving=component.setSourcePurpose(7,'business');
    const defaults=http.expectOne(base+'/accounts/defaults');expect(defaults.request.body.businessNumber).toBe('biz');
    const bills=[{id:8,name:'משותף',businessNumber:'biz',usageType:'mixed'},{id:3,name:'העסק',businessNumber:'biz',usageType:'business'}];defaults.flush({...data(),bills});await fixture.whenStable();
    await Promise.resolve();http.expectOne(base+'/sources/7/assignment').flush({});
    await saving;
    http.expectNone(base);
    expect(component.state()!.bills[0].usageType).toBe('mixed');http.expectNone(base+'/accounts/8');
  });
  it('restores the previous usage after a failed save and refuses inactive sources',async()=>{
    await load();component.state.set({...data(),sources:[{...data().sources[0],billId:2}]});
    const bills=[...data().bills,{id:3,name:'העסק',businessNumber:'biz',usageType:'business'}];component.state.set({...component.state()!,bills});
    const saving=component.setSourcePurpose(7,'business');http.expectOne(base+'/sources/7/assignment').flush({}, {status:500,statusText:'Failed'});await saving;
    expect(component.sourcePurpose(component.state()!.sources[0])).toBe('home');expect(component.error()).toBeTruthy();
    component.state.set({...component.state()!,sources:[{...data().sources[0],active:false}]});await component.setSourcePurpose(7,'business');http.expectNone(base+'/sources/7/assignment');
  });


  for (const incomplete of [true, false]) {
    it('dispatches once after a terminal bank pull (partial: ' + incomplete + ')', async () => {
      await load();
      component.state.set(assigned());
      const collection = spyOn((component as any).collection, 'startBankForClassification');
      spyOn(component, 'readResults').and.resolveTo();
      component.step.set(1);
      component['bankReadiness'].set(incomplete ? 'partial' : 'ready');
      const pending = component.collectAndClassify();
      const duplicate = component.collectAndClassify();
      http.expectOne(environment.apiUrl + 'api/agent-automation/onboarding/authorize').flush({authorized:true});
      await Promise.resolve();
      await Promise.resolve();
      const request = http.expectOne(environment.apiUrl + 'api/agent-automation/onboarding/start');
      expect(request.request.body).toEqual({businessNumber:'biz',classificationRunId:jasmine.any(String)});
      request.flush({queued:true, bankImportIncomplete:incomplete});
      await Promise.all([pending, duplicate]);
      fixture.detectChanges();
      http.expectOne(environment.apiUrl + 'feezback/source-identities').flush([]);

      expect(collection).not.toHaveBeenCalled();
      expect(component.classificationRequested()).toBeTrue();
      expect(component.error()).toBe('');
      expect(component.incompleteBankImportFor()).toBe(incomplete ? 'biz' : null);
      const warning = document.querySelector('.owner-setup-page .notice.warning');
      expect(warning?.textContent ?? '').not.toContain('הסיווג יכלול את התנועות הזמינות');
    });
  }

});
