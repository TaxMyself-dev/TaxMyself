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
import { of, Subject } from "rxjs";
import { Router } from "@angular/router";
import { SetupComponent } from "./setup.component";
import { MyAgentService } from "../../components/my-agent/my-agent.service";
import { StartupService } from "../../services/startup.service";
import { IntegrationsService } from "../../services/integrations.service";
import { captureSetupBankReturn } from "../../services/owner-setup-return";

describe("owner setup full page composition", () => {
  let bodyDisplay: string;
  let bodyPriority: string;
  beforeEach(() => {
    localStorage.removeItem("keepintax.setup.entry:owner");
    bodyDisplay = document.body.style.getPropertyValue("display");
    bodyPriority = document.body.style.getPropertyPriority("display");
    // Component tests do not bootstrap Ionic's app shell. The shared test body's
    // computed display is none; expose this harness for real layout measurement.
    document.body.style.setProperty("display", "block", "important");
  });
  afterEach(() => {
    localStorage.removeItem("keepintax.setup.entry:owner");
    sessionStorage.removeItem("keepintax.setup.return");
    sessionStorage.removeItem("keepintax.setup.bank-return");
    if (bodyDisplay)
      document.body.style.setProperty("display", bodyDisplay, bodyPriority);
    else document.body.style.removeProperty("display");
  });
  async function openSetup() {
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
            beginSetup: async (business: string) => ({business, state: 'setup'}),
            setupOwnerContext: () => "owner",
            loadSetupAccess: () => undefined,
            reply: jasmine.createSpy('reply').and.resolveTo(),
            status: async () => ({
              connected: false,
              classificationStarted: false,
              businesses: [],
            }),
          },
        },
        { provide: StartupService, useValue: { ready: signal(true) } },
      ],
    });
    const fixture = TestBed.createComponent(SetupComponent),
      http = TestBed.inject(HttpTestingController);
    // Mirror the shell so the test checks actual home visibility, not just spinner presence.
    const root = document.createElement("app-root");
    const workspace = document.createElement("div");
    workspace.className = "app-workspace";
    const originalParent = fixture.nativeElement.parentNode;
    originalParent.appendChild(root);
    root.append(workspace, fixture.nativeElement);
    fixture.detectChanges();
    fixture.detectChanges();
    expect(root.querySelector(".setup-resolving")).not.toBeNull();
    expect(getComputedStyle(workspace).display).toBe("none");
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
    const modal = document.querySelector(".owner-setup-page") as HTMLElement;
    expect(modal)
      .withContext("full setup page must be visible")
      .toBeTruthy();
    expect(root.querySelector(".setup-resolving")).toBeNull();
    expect(getComputedStyle(workspace).display).toBe("none");
    originalParent.appendChild(fixture.nativeElement);
    expect(getComputedStyle(workspace).display).not.toBe("none");
    root.remove();
    return {fixture, http, modal};
  }

  it('keeps current-run progress through sparse polls, partial results and saving', async () => {
    const {fixture, http, modal} = await openSetup();
    const component = fixture.componentInstance;
    modal.querySelector<HTMLButtonElement>('.welcome button')!.click();
    component.step.set(3);
    component.classificationRequested.set(true);
    component['requestedAnalysis'].set('new-run');
    const history = {
      pending: 18, rows: [], importedOutgoingCount: 53, classificationOutgoingCount: 53,
      respondedOutgoingCount: 35,
    };
    const progressHost = () => modal.querySelector('[data-result-progress]');
    const poll = async (analysis: object | undefined, rows: object[] = []) => {
      const read = component.readResults();
      http.expectOne(r => r.url.endsWith('/onboarding/result'))
        .flush({ ...history, rows, analysis });
      await read;
      fixture.detectChanges();
    };
    fixture.detectChanges();
    const initialHost = progressHost();
    expect(initialHost?.querySelector('progress')?.position).toBe(-1);
    await poll({runId: 'old-run', status: 'complete', saving: false, progress: {total: 53, completed: 53}});
    expect(progressHost()).toBe(initialHost);
    expect(progressHost()?.querySelector('progress')?.position).toBe(-1);

    const renderProgress = (completed: number, status: 'running' | 'complete', saving: boolean) => {
      component.results.set({...history, analysis: {
        runId: 'new-run', status, saving, progress: {total: 18, completed},
      }});
      fixture.detectChanges();
      const bar = modal.querySelector<HTMLProgressElement>('[data-result-progress] progress')!;
      expect(bar.max).toBe(18);
      expect(bar.value).toBe(completed);
      expect(bar.parentElement?.textContent).not.toContain('מתוך');
      expect(bar.parentElement?.textContent).toContain(Math.floor(1000 * completed / 18) / 10 + '%');
      expect(bar.getBoundingClientRect().width).toBeGreaterThan(0);
    };
    await poll({runId: 'new-run', progress: {total: 18, completed: 0}});
    expect(progressHost()).toBe(initialHost);
    expect(progressHost()?.querySelector('progress')?.value).toBe(0);
    renderProgress(0, 'running', false);
    renderProgress(5, 'running', false);
    expect(modal.querySelector('[data-result-progress] .pi-spin')).not.toBeNull();
    const partial = [{id: 1, merchantName: 'תוצאה חלקית', recognized: true, amount: -18}];
    await poll({runId: 'new-run', progress: null}, partial);
    expect(progressHost()).toBe(initialHost);
    expect(progressHost()?.querySelector('progress')?.value).toBe(5);
    expect(component.results().rows).toEqual(partial);
    await poll(undefined, partial);
    expect(progressHost()?.querySelector('progress')?.value).toBe(5);

    component.results.update(result => ({...result, analysis: {
      runId: 'new-run', status: 'complete', saving: true, progress: {total: 18, completed: 18},
    }}));
    fixture.detectChanges();
    expect(progressHost()).toBe(initialHost);
    expect(progressHost()?.querySelector('progress')?.position).toBe(1);
    expect(progressHost()?.querySelector('bdi')?.textContent).toBe('100%');
    expect(progressHost()?.querySelector('.pi-spin')).toBeNull();
    const saving = modal.querySelector('[data-result-saving]');
    expect(saving?.textContent?.trim()).toBe('הסיווג הושלם מתבצעת שמירה של הנתונים, ניתן להמשיך בתהליך');
    expect(saving?.querySelector('.pi-spin, progress')).toBeNull();
    const next = Array.from(modal.querySelectorAll<HTMLButtonElement>('.footer button'))
      .find(button => button.textContent?.includes('להמשך לחיבור המייל'));
    expect(next?.disabled).toBeFalse();
    expect(modal.querySelector('[data-analysis-complete]')).toBeNull();
    expect(component.resultProgressFinished()).toBeFalse();
    await poll({runId: 'new-run', status: 'complete', saving: false}, partial);
    expect(progressHost()).toBeNull();
    expect(modal.querySelector('[data-result-saving]')).toBeNull();
    expect(modal.querySelector('[data-analysis-complete]')?.textContent).toContain('סיימנו לסווג');

    component['requestedAnalysis'].set('next-run');
    fixture.detectChanges();
    expect(progressHost()?.querySelector('progress')?.position).toBe(-1);
    await poll({runId: 'next-run', status: 'failed', saving: false});
    expect(progressHost()).toBeNull();
    expect(modal.querySelector('.classification-state')?.textContent).toContain('הניתוח הופסק');
    fixture.destroy();
  });

  for (const action of ['retry deferral', 'find documents'] as const) {
    it(`shows only the clicked mail action loading and can ${action} after a failed deferral`, async () => {
      const {fixture, http, modal} = await openSetup();
      const component = fixture.componentInstance;
      component.welcome.set(false);
      component.step.set(2);
      component.state.update(state => ({...state!, businessUnderstood:true, missing:[]}));
      component.status.update(status => ({...status!, connected:true}));
      expect(component.canEnable()).toBeTrue();
      const mail = {accounts:[{provider:'GOOGLE', connected:true}]} as any;
      component.mailStatus.set(mail);
      const mailStatus = new Subject<typeof mail>();
      const readMail = spyOn(TestBed.inject(IntegrationsService), 'getGmailSyncStatus').and.returnValue(mailStatus);
      const close = spyOn(component, 'close').and.callThrough();
      const finish = spyOn(component, 'finish').and.callThrough();
      const authorize = spyOn(component, 'scheduleClassification').and.resolveTo();
      const start = spyOn(component.collection, 'start').and.resolveTo();
      spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
      fixture.detectChanges();
      const later = modal.querySelector<HTMLButtonElement>('.setup-top button')!;
      const documents = Array.from(modal.querySelectorAll<HTMLButtonElement>('.footer button'))
        .find(button => button.textContent?.includes('תמצא לי את המסמכים'))!;

      const defer = async () => {
        later.click();
        await Promise.resolve();
        fixture.detectChanges();
        const entry = http.expectOne(r => r.url.endsWith('/api/agent-setup/entry'));
        expect(entry.request.body).toEqual({action:'later', businessNumber:'biz', step:2, section:0});
        expect(later.querySelector('.p-button-loading-icon')).not.toBeNull();
        expect(documents.querySelector('.p-button-loading-icon')).toBeNull();
        expect(documents.disabled).toBeTrue();
        expect(component.visible()).toBeTrue();
        expect(readMail).not.toHaveBeenCalled();
        expect(authorize).not.toHaveBeenCalled();
        expect(start).not.toHaveBeenCalled();
        return entry;
      };

      const failed = await defer();
      failed.flush({}, {status:500, statusText:'Server error'});
      await close.calls.mostRecent().returnValue;
      fixture.detectChanges();
      expect(component.step()).toBe(2);
      expect(component.visible()).toBeTrue();
      expect(modal.querySelector('.error[role=alert]')?.textContent).toContain('לא הצלחנו לשמור');
      expect(later.querySelector('.p-button-loading-icon')).toBeNull();
      expect(later.disabled).toBeFalse();

      if (action === 'retry deferral') {
        const retry = await defer();
        retry.flush({setupDeferred:true});
        await close.calls.mostRecent().returnValue;
        expect(component.state()?.setupResume?.step).toBe(2);
        expect(start).not.toHaveBeenCalled();
      } else {
        documents.click();
        fixture.detectChanges();
        expect(documents.querySelector('.p-button-loading-icon')).not.toBeNull();
        expect(later.querySelector('.p-button-loading-icon')).toBeNull();
        http.expectNone(r => r.url.endsWith('/api/agent-setup/entry'));
        mailStatus.next(mail);
        await finish.calls.mostRecent().returnValue;
        expect(authorize).toHaveBeenCalledWith(true);
        expect(start).toHaveBeenCalledOnceWith('owner', false, false, true);
      }
      expect(component.visible()).toBeFalse();
      fixture.destroy();
    });
  }

  for (const [accountType, syntheticConnections] of [['owner', false], ['demo', true]] as const) {
    it(`updates the ${accountType} totals with the category when its first card lands`, async () => {
      const {fixture, modal} = await openSetup();
      const c = fixture.componentInstance;
      c.state.update(state => ({...state!, syntheticConnections}));
      c.welcome.set(false);
      c.step.set(3);
      c.classificationRequested.set(true);
      c.results.set({pending: 2, rows: []});
      fixture.detectChanges();
      const amounts = () => Array.from(modal.querySelectorAll('.result-totals strong bdi'), el => el.textContent);
      const count = () => modal.querySelector('.classification-total p:last-child')?.textContent;
      const ils = new Intl.NumberFormat('he-IL', {style:'currency', currency:'ILS', minimumFractionDigits:0});
      expect(amounts()).toEqual([ils.format(0), ils.format(0)]);
      c.results.set({pending: 1, rows: [{id: 1, category:'רכב ותחבורה', merchantName:'ספק', amount:-120, currency:'ILS', taxPercent:50}]});
      fixture.detectChanges();
      fixture.detectChanges();
      expect(amounts()).toEqual([ils.format(0), ils.format(0)]);
      expect(modal.querySelector('.result-ticket')).not.toBeNull();
      expect(modal.querySelector('.category-list summary')).toBeNull();
      expect(count()).toContain('0 הוצאות');
      await fixture.whenStable();
      fixture.detectChanges();
      expect(amounts()).toEqual([ils.format(120), ils.format(60)]);
      expect(count()).toContain('1 הוצאות');
      const category = modal.querySelector('.category-list summary');
      expect(category?.textContent).toContain('רכב ותחבורה');
      expect(category?.textContent).toContain('תנועה אחת');
      expect(category?.getBoundingClientRect().height).toBeGreaterThan(0);
      expect(modal.textContent).not.toContain('בסיווג…');
      expect(modal.textContent?.includes('ממתינים לתנועה הבאה')).toBe(!syntheticConnections);
      fixture.destroy();
    });
  }

  it('counts clarification cases and keeps the matching transactions expandable', async () => {
    const {fixture, modal} = await openSetup();
    const component = fixture.componentInstance;
    component.welcome.set(false);
    component.step.set(3);
    const transaction = { label: 'clarification', amount: -50, currency: 'ILS', merchantName: 'ספק חוזר' };
    component.results.set({pending: 0, rows: [], decisions: [
      {...transaction, id: 1, clarificationGroupId: 'shared'},
      {...transaction, id: 2, clarificationGroupId: 'shared'},
      {...transaction, id: 3, clarificationGroupId: 'distinct'},
    ]});
    fixture.detectChanges();
    const group = modal.querySelector<HTMLDetailsElement>('.additional-group')!;
    const summary = group.querySelector('summary')!;
    expect(summary.textContent).toContain('2 מקרים לבדיקה');
    expect(group.open).toBeFalse();

    group.open = true;
    expect(group.textContent).not.toContain('מקובצות ב־');
    const shared = group.querySelector<HTMLDetailsElement>('.clarification-case')!;
    expect(shared.open).toBeFalse();
    expect(shared.querySelector('summary')?.textContent).toContain('ספק חוזר · 2 תנועות');
    expect(shared.querySelectorAll('article').length).toBe(2);
    expect(group.querySelectorAll('article').length).toBe(3);
    shared.open = true;
    expect(shared.querySelector('article')?.getBoundingClientRect().height).toBeGreaterThan(0);

    component.results.update(result => ({...result, decisions: [...result.decisions,
      {...transaction, id: 4, amount: -75, clarificationGroupId: 'shared'},
    ]}));
    fixture.detectChanges();
    expect(summary.textContent).toContain('2 מקרים לבדיקה');
    expect(shared.open).toBeTrue();
    expect(shared.querySelector('summary')?.textContent).toContain('ספק חוזר · 3 תנועות');
    const amounts = Array.from(shared.querySelectorAll('.classification-amount'), el => el.textContent);
    const ils = new Intl.NumberFormat('he-IL', {style:'currency', currency:'ILS', minimumFractionDigits:0});
    expect(amounts).toEqual([ils.format(50), ils.format(50), ils.format(75)]);
    fixture.destroy();
  });

  it('matches six distinct pie slices to their dots and icons despite shared category IDs', async () => {
    const {fixture, modal} = await openSetup();
    const view = fixture.componentInstance;
    modal.querySelector<HTMLButtonElement>('.welcome button')!.click();
    view.step.set(3);
    const names = ['דיור והוצאות הבית', 'מקדמות מס הכנסה', 'גביית מע״מ',
      'החזרי מס ודוח שנתי', 'רכב ותחבורה', 'בנק, אשראי ותנועות'];
    const rows = names.map((category, i) => ({
      id: i + 1, category, categoryId: 8, merchantName: category, amount: -100, currency: 'ILS',
    }));
    view.results.set({rows, pending: 0});
    fixture.detectChanges();
    fixture.detectChanges();
    const gradient = getComputedStyle(modal.querySelector('.category-pie')!).backgroundImage;
    const colors = Array.from(modal.querySelectorAll('.category-list summary'), line => {
      const color = getComputedStyle(line.querySelector('app-setup-category-icon')!).color;
      expect(getComputedStyle(line.querySelector('.category-percentage i')!).backgroundColor).toBe(color);
      expect(gradient).toContain(color);
      return color;
    });
    expect(new Set(colors).size).toBe(names.length);
    fixture.destroy();
  });

  it('shortens only bookkeeping-only groups and keeps the group stable when an accountant joins', async () => {
    const {fixture} = await openSetup();
    const component = fixture.componentInstance;
    const rows = [1, 2, 3].map(id => ({
      id, category: 'עסק', subCategory: 'הנהלת חשבונות', merchantName: 'ספק', amount: -420, currency: 'ILS',
    }));
    component.results.set({rows});
    const [group] = component.resultSummary().groups;
    expect(group.name).toBe('הנהלת חשבונות');
    expect(group.rows.length).toBe(3);
    expect(group.total).toContain('1,260');
    component.results.set({rows: [...rows, {...rows[0], id: 4, subCategory: 'רואה חשבון'}]});
    const mixed = component.resultSummary().groups;
    expect(mixed.length).toBe(1);
    expect(mixed[0].key).toBe(group.key);
    expect(mixed[0].name).toBe('הנהלת חשבונות וראיית חשבון');
    expect(mixed[0].rows.length).toBe(4);
    expect(mixed[0].total).toContain('1,680');
    fixture.destroy();
  });

  it('groups business aliases once and keeps the original classifications in the breakdown', async () => {
    const {fixture} = await openSetup();
    const component = fixture.componentInstance;
    const rows = [
      ['רכב ותחבורה', 'דלק'], ['רכב ותחבורה', 'כבישי אגרה'],
      ['עסק', 'רואה חשבון'], ['עסק', 'הנהלת חשבונות'],
      ['עסק', 'ספקים'], ['עסק', 'ייעוץ מקצועי'],
      ['עסק', 'הוצאות משרד'], ['עסק', 'שליחויות'],
      ['עסק', 'עמלות ודמי כרטיס'], ['בנק, אשראי ותנועות', 'עמלות ודמי כרטיס'],
      ['דיור והוצאות הבית', 'חשמל'], ['עסק', 'תחום חדש'], ['אישי מותאם', 'ספקים'],
    ].map(([category, subCategory], i) => ({
      id: i + 1, category, subCategory, merchantName: 'ספק', amount: -10, currency: 'ILS',
    }));
    component.results.set({rows, decisions: [{...rows[0], label: 'business'}]});
    const summary = component.resultSummary();
    expect(summary.count).toBe(13);
    expect(summary.groups.map(g => [g.name, g.rows.length])).toEqual([
      ['רכב ותחבורה', 2], ['הנהלת חשבונות וראיית חשבון', 2],
      ['ספקים ויועצים חיצוניים', 2], ['הוצאות משרד', 2], ['עמלות ודמי ניהול', 2],
      ['דיור והוצאות הבית', 1], ['תחום חדש', 1], ['אישי מותאם', 1],
    ]);
    expect(summary.groups[0].rows.map(r => r.subCategory)).toEqual(['דלק', 'כבישי אגרה']);
    fixture.destroy();
  });

  it("keeps bank actions above the bottom edge with an outlined back arrow and no divider", async () => {
    const {fixture, modal} = await openSetup();
    const component = fixture.componentInstance;
    component.welcome.set(false);
    component.step.set(1);
    fixture.detectChanges();
    const bounds = modal.getBoundingClientRect();
    const footerButtons = Array.from(modal.querySelectorAll<HTMLButtonElement>('.footer button'));
    expect(footerButtons.length).toBe(2);
    expect(footerButtons[0].getAttribute('aria-label')).toBe('חזרה');
    expect(footerButtons[1].textContent).toContain('התחל סיווג');
    const actions = modal.querySelector<HTMLElement>('.footer.bank-actions')!;
    expect(getComputedStyle(actions).borderTopWidth).toBe('0px');
    const backStyle = getComputedStyle(footerButtons[0]);
    expect(parseFloat(backStyle.borderTopWidth)).toBeGreaterThanOrEqual(1);
    expect(backStyle.borderTopColor).not.toBe('rgba(0, 0, 0, 0)');
    expect(footerButtons[0].getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
    for (const button of footerButtons) {
      const rect = button.getBoundingClientRect();
      expect(bounds.bottom - rect.bottom).toBeGreaterThanOrEqual(window.innerWidth <= 620 ? 18 : 24);
    }
    footerButtons[0].click();
    await fixture.whenStable();
    expect(component.step()).toBe(0);
  });

  it("renders five questions, read-only registration and four top steps within the viewport", async () => {
    const {fixture, http, modal} = await openSetup();
    const welcome = modal.querySelector<HTMLElement>(".welcome")!;
    expect(welcome.querySelector("#welcome-title")?.textContent).toContain("איזה כיף שהצטרפת");
    expect(welcome.clientWidth).toBeGreaterThan(300);
    expect(welcome.scrollWidth).toBeLessThanOrEqual(welcome.clientWidth + 1);
    expect(modal.querySelector("#setup-activity")).toBeNull();
    welcome.querySelector<HTMLButtonElement>("button")!.click();
    fixture.detectChanges();
    expect(modal.querySelector("#setup-activity")).not.toBeNull();
    expect(localStorage.getItem("keepintax.setup.entry:owner")).toBeNull();
    http.expectNone(r => r.method === "POST");
    fixture.componentInstance.status.update(status => ({...status!, connected:true}));
    expect(modal.querySelector(".business-picker")).toBeNull();
    const original = fixture.componentInstance.state()!;
    const multi = { ...original, businesses: [...original.businesses, {number:'b',name:'צילום',type:'EXEMPT',introductionReady:false}] };
    fixture.componentInstance.state.set(multi);
    fixture.detectChanges();
    expect(modal.textContent).toContain('המערכת זיהתה שיש לך שני עסקים');
    expect(modal.textContent).toContain('נעבור על שניהם. בוא נתחיל עם העסק ״עסק בדיקה״');
    fixture.componentInstance.step.set(2);
    fixture.detectChanges();
    expect(modal.textContent).toContain('לאיזה עסק לשייך את תיבת המייל?');
    expect(modal.querySelector<HTMLButtonElement>('.gmail-action button')!.disabled).toBeTrue();
    expect(modal.querySelector<HTMLButtonElement>('button.channel')!.disabled).toBeTrue();
    fixture.componentInstance.mailBusinessForm.controls.number.setValue('b');
    fixture.detectChanges();
    expect(modal.querySelector<HTMLButtonElement>('.outlook-action button')!.disabled).toBeFalse();
    expect(modal.querySelector<HTMLButtonElement>('button.channel')!.disabled).toBeFalse();
    const mail = modal.querySelector<HTMLElement>('.mail-step-content')!;
    const centerX = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return rect.left + rect.width / 2;
    };
    const screenCenter = centerX(modal);
    expect(Math.abs(centerX(mail) - screenCenter)).toBeLessThan(10);
    for (const selector of ['h1', '.lead', 'h2', '.mailbox-connection p', '.muted']) {
      expect(getComputedStyle(mail.querySelector(selector)!).textAlign).withContext(selector).toBe('center');
    }
    expect(Math.abs(centerX(mail.querySelector('.setup-business-choice')!) - screenCenter)).toBeLessThan(10);
    const mailButtons = Array.from(mail.querySelectorAll('.choices button'), b => b.getBoundingClientRect());
    expect(mailButtons.length).toBe(2);
    const groupCenter = (Math.min(...mailButtons.map(b => b.left)) + Math.max(...mailButtons.map(b => b.right))) / 2;
    expect(Math.abs(groupCenter - screenCenter)).toBeLessThan(10);
    expect(modal.querySelector('.mail-step')!.scrollWidth).toBeLessThanOrEqual(modal.querySelector('.mail-step')!.clientWidth + 1);
    const view = fixture.componentInstance;
    view.state.set({...multi, syntheticConnections: true});
    fixture.detectChanges();
    expect(mail.querySelectorAll('.choices button.black').length).toBe(2);
    expect(mail.querySelector<HTMLButtonElement>('.outlook-action button')!.disabled).toBeTrue();
    expect(mail.querySelector<HTMLButtonElement>('.gmail-action button')!.disabled).toBeFalse();
    view.step.set(3);
    view.state.set({...multi, businesses:[original.businesses[0], {...multi.businesses[1], type:'LICENSED'}]});
    const reading = view.readResults();
    for (const [number, id, amount] of [['biz', 1, -100], ['b', 2, -118]] as const) {
      http.expectOne(r => r.url.endsWith('/onboarding/result') && r.params.get('businessNumber') === number)
        .flush({rows:[{id, amount, category:'ציוד', merchantName:number, transactionDate:'2026-12-01', taxPercent:50, vatPercent:100}],
          decisions:[{id:id+2, label:'private', amount:-5}], vatRatesByYear:{2026:0.18},
          importedOutgoingCount:2, classificationOutgoingCount:2, respondedOutgoingCount:2, pending:0});
    }
    await reading;
    fixture.detectChanges();
    fixture.detectChanges();
    const cards = modal.querySelectorAll('.classification-total');
    expect(cards.length).toBe(4);
    expect(cards[0].textContent).toContain('עסק בדיקה');
    expect(cards[0].textContent).toContain('100');
    expect(cards[1].textContent).toContain('קיזוז מס');
    expect(cards[1].textContent).toContain('50');
    expect(cards[2].textContent).toContain('צילום');
    expect(cards[2].textContent).toContain('118');
    expect(cards[3].textContent).toContain('קיזוז מע״מ');
    expect(cards[3].textContent).toContain('18');
    expect(modal.querySelector('.result-stage')).toBeNull();
    expect(modal.querySelectorAll('.classification-group-rows article').length).toBe(4);
    expect(modal.querySelectorAll('.category-pie').length).toBe(2);
    expect(modal.querySelectorAll('.additional-group').length).toBe(1);
    expect(modal.querySelectorAll('.additional-group article').length).toBe(2);
    expect(view.resultProgress()).toEqual({total:4,completed:4,percent:100});
    const mixedRuns = view.readResults();
    http.expectOne(r => r.url.endsWith('/onboarding/result') && r.params.get('businessNumber') === 'biz')
      .flush({classificationOutgoingCount:2, respondedOutgoingCount:2, pending:0});
    http.expectOne(r => r.url.endsWith('/onboarding/result') && r.params.get('businessNumber') === 'b')
      .flush({classificationOutgoingCount:2, respondedOutgoingCount:2, pending:2,
        analysis:{runId:'other', status:'complete', saving:true}});
    await mixedRuns;
    expect(view.classificationActive()).toBeTrue();
    expect(view.classificationInProgress()).toBeFalse();
    expect(view.resultProgressFinished()).toBeFalse();
    fixture.detectChanges();
    expect(modal.querySelector('[data-result-progress] bdi')?.textContent).toBe('100%');
    expect(modal.querySelector('[data-result-progress] .pi-spin')).toBeNull();
    expect(modal.querySelector('[data-result-saving]')).not.toBeNull();
    expect(modal.querySelector('[data-analysis-complete]')).toBeNull();
    const savedRuns = view.readResults();
    http.expectOne(r => r.url.endsWith('/onboarding/result') && r.params.get('businessNumber') === 'biz')
      .flush({classificationOutgoingCount:2, respondedOutgoingCount:2, pending:0});
    http.expectOne(r => r.url.endsWith('/onboarding/result') && r.params.get('businessNumber') === 'b')
      .flush({classificationOutgoingCount:2, respondedOutgoingCount:2, pending:0,
        analysis:{runId:'other', status:'complete', saving:false}});
    await savedRuns;
    fixture.detectChanges();
    expect(view.resultProgressFinished()).toBeTrue();
    expect(modal.querySelector('[data-result-progress]')).toBeNull();
    view.results.set(null);
    fixture.componentInstance.step.set(0);
    fixture.componentInstance.state.set(original);
    fixture.detectChanges();
    expect(modal.textContent).not.toContain("דיווח ופרטים נוספים");
    expect(modal.querySelectorAll(".introduction-section").length).toBe(3);
    fixture.componentInstance.introductionSection.set(2); fixture.detectChanges();
    const story = modal.querySelector<HTMLTextAreaElement>('#setup-business-story')!;
    expect(story.rows).toBe(1);
    const storyHeight = story.offsetHeight;
    expect(storyHeight).toBeLessThanOrEqual(50);
    fixture.componentInstance.form.controls.businessStory.setValue('שורה ראשונה\nשורה שנייה');
    fixture.detectChanges();
    expect(story.offsetHeight).toBeGreaterThan(storyHeight);
    fixture.componentInstance.form.controls.businessStory.setValue('');
    expect(modal.textContent).not.toContain('מהי תקופת דיווח המע״מ');
    const stepMap = modal.querySelector<HTMLElement>('nav.steps')!;
    expect(stepMap.querySelectorAll('.step').length).toBe(4);
    expect(stepMap.querySelector('[aria-current="step"]')?.textContent).toContain('העסק שלך');
    expect(getComputedStyle(stepMap.querySelector('.active .number')!).backgroundColor).toBe('rgb(235, 253, 113)');
    const heading = modal.querySelector<HTMLButtonElement>('.introduction-heading')!;
    expect(heading.getAttribute('aria-expanded')).toBe('false');
    heading.click();
    fixture.detectChanges();
    expect(heading.getAttribute('aria-expanded')).toBe('true');
    const workplaceIcons = Array.from(modal.querySelectorAll<HTMLImageElement>('.workplace-options img'));
    expect(workplaceIcons.length).toBe(3);
    await Promise.all(workplaceIcons.map(icon => icon.decode()));
    expect(workplaceIcons.every(icon => icon.naturalWidth > 0 && icon.getBoundingClientRect().width > 0)).toBeTrue();
    expect(stepMap.getBoundingClientRect().bottom).toBeLessThanOrEqual(heading.getBoundingClientRect().top);
    expect(modal.getBoundingClientRect().width).toBe(document.documentElement.clientWidth);
    expect(modal.getBoundingClientRect().height).toBe(document.documentElement.clientHeight);
    expect(modal.closest('.p-dialog-mask')).toBeNull();
    expect(modal.querySelector('.setup-top button')?.textContent).toContain('אמשיך אחר כך');
    expect(modal.querySelector("app-dev-agent")).toBeNull();
    expect(modal.querySelector(".identity")).toBeNull();
    const bounds = modal.getBoundingClientRect();
    expect(bounds.width).toBeGreaterThan(300);
    expect(bounds.left).toBeGreaterThanOrEqual(0);
    expect(bounds.right).toBeLessThanOrEqual(window.innerWidth + 1);
    const component=fixture.componentInstance;
    const activity = modal.querySelector<HTMLTextAreaElement>('#setup-activity')!;
    expect(activity.tagName).toBe('TEXTAREA');
    expect(parseFloat(getComputedStyle(activity).paddingInlineEnd)).toBeGreaterThan(44);
    const initialHeight = activity.getBoundingClientRect().height;
    component.form.controls.activity.setValue('פעילות עסקית ארוכה עם פירוט השירותים והמוצרים שהעסק מספק. '.repeat(12));
    fixture.detectChanges();
    expect(activity.getBoundingClientRect().height).toBeGreaterThan(initialHeight);
    expect(getComputedStyle(activity).overflowY).toBe('hidden');
    component.form.controls.activity.setValue('');
    fixture.detectChanges();
    expect(activity.rows).toBe(1);
    expect(activity.offsetHeight).toBe(storyHeight);
    component.voiceField.set('activity');
    component.voice.state.set('connecting');
    fixture.detectChanges();
    expect(modal.querySelector('app-setup-dictation button .pi-spinner')).not.toBeNull();
    expect(modal.querySelector('app-setup-dictation [role="status"]')?.textContent).toContain('מתחברים למיקרופון');
    component.voice.state.set('idle');
    fixture.detectChanges();
    for(const key of ['workplace','vehicle','vehicleUse','materials','employees']) {
      component.introductionSection.set(['materials','employees'].includes(key) ? 1 : 0);
      if(key==='vehicleUse') component.choose('vehicle','yes');
      component.choose(key,'other');
      fixture.detectChanges();
      const input=modal.querySelector(`#setup-${key}Other`) as HTMLTextAreaElement;
      expect(input).withContext(key+' must open a free answer').toBeTruthy();
      const compact = input.offsetHeight;
      input.value = 'פירוט'.repeat(100);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      fixture.detectChanges();
      expect(input.offsetHeight).toBeGreaterThan(compact);
      expect(input.scrollHeight).toBeLessThanOrEqual(input.clientHeight + 1);
      input.value='תשובה מותאמת '+key;
      input.dispatchEvent(new Event('input',{bubbles:true}));
      fixture.detectChanges();
      expect(input.offsetHeight).toBe(compact);
      expect(component.value(key+'Other')).toBe(input.value);
    }
    component.introductionSection.set(0); component.choose('workplace','home');fixture.detectChanges();
    expect(modal.querySelector('#setup-workplaceOther')).toBeNull();
    component.understandingDialog.set(true);
    fixture.detectChanges();
    expect(modal.querySelector('.footer .pi-arrow-right')).not.toBeNull();
    modal.querySelector<HTMLButtonElement>('.setup-back button')!.click();
    fixture.detectChanges();
    expect(component.understandingDialog()).toBeFalse();
    expect(component.value('workplace')).toBe('home');
    component.step.set(1);fixture.detectChanges();expect(modal.querySelector('.bank-invitation')?.textContent).toContain('חברו חשבונות בנק וכרטיסי אשראי');expect(modal.textContent).not.toContain('תיבות אימייל');
    expect(modal.textContent).not.toContain('מה תרצה לנהל כאן');expect(modal.textContent).not.toContain('החשבונות במערכת');
    const markers = Array.from(stepMap.querySelectorAll<HTMLElement>('.number'));
    expect(markers.length).toBe(4);
    const check = stepMap.querySelector<HTMLImageElement>('.completed .number img')!;
    await check.decode();
    expect(check.src).toContain('assets/owner-onboarding/step-done.svg');
    expect(getComputedStyle(markers[0]).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    expect(getComputedStyle(markers[2]).backgroundColor).toBe('rgb(70, 116, 120)');
    for (const marker of [...markers, check]) {
      const bounds = marker.getBoundingClientRect();
      expect(bounds.width).toBe(29);
      expect(bounds.height).toBe(29);
    }
    expect(stepMap.scrollWidth).toBeLessThanOrEqual(stepMap.clientWidth + 1);
    component.state.set({...component.state()!,bills:[{id:2,name:'עסק',businessNumber:'biz',usageType:'business'}],sources:[{id:7,name:'1234',type:'CREDIT_CARD',active:true,billId:2},{id:8,name:'1235678',type:'BANK_ACCOUNT',active:false,billId:null},{id:9,name:'9999',type:'CREDIT_CARD',active:true,billId:null}],unassigned:[]});
    fixture.detectChanges();
    expect(modal.textContent).not.toContain('טוען את שמות הבנקים');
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
    expect(table.querySelector('[data-source-id="8"] button')?.textContent).toContain('נסה לחבר מחדש');
    expect(table.querySelector('[data-source-id="8"] .pi-times-circle')).not.toBeNull();
    expect(table.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth+1);expect(table.getBoundingClientRect().left).toBeGreaterThanOrEqual(0);
    const selecting=spyOn(component,'setSourcePurpose');home.click();fixture.detectChanges();expect(selecting).toHaveBeenCalledWith(7,'home');
    const initialPosition = home.getBoundingClientRect();
    component.savingSourcePurpose.set(new Map([[7, 'home']]));
    fixture.detectChanges();
    expect(home.getAttribute('aria-pressed')).toBe('true');
    expect(table.querySelectorAll('.source-purpose-choice .pi-spinner').length).toBe(1);
    expect(home.querySelector('.pi-spinner')).not.toBeNull();
    expect(home.getBoundingClientRect().width).toBeCloseTo(initialPosition.width, 0);
    expect(home.getBoundingClientRect().left).toBeCloseTo(initialPosition.left, 0);
    expect(home.getBoundingClientRect().top).toBeCloseTo(initialPosition.top, 0);
    component.savingSourcePurpose.set(new Map());
    const singleBusiness = component.state()!;
    component.state.set({
      ...singleBusiness,
      businesses: [...singleBusiness.businesses, { number:'next', name:'עסק נוסף', type:'EXEMPT', introductionReady:true }],
      bills: [...singleBusiness.bills,
        { id: 10, name: 'מעורב', businessNumber: 'next', usageType: 'mixed' },
        { id: 11, name: 'עסק נוסף', businessNumber: 'next', usageType: 'business' },
        { id: 12, name: 'מעורב', businessNumber: 'biz', usageType: 'mixed' },
      ],
    });
    fixture.detectChanges();
    const changeBusiness = Array.from(table.querySelectorAll('button'))
      .find(button => button.hasAttribute('payment-business'))!;
    expect(changeBusiness).toBeDefined();
    changeBusiness.click();fixture.detectChanges();
    const picker = table.querySelector('.payment-business-picker') as HTMLElement;
    expect(picker.querySelector('app-input-select')).not.toBeNull();
    const sourceRow = table.querySelector('[data-source-id="7"]')!;
    expect(picker.closest('tr')?.previousElementSibling).toBe(sourceRow);
    const logo = sourceRow.querySelector('img')!.getBoundingClientRect();
    const buttons = sourceRow.querySelector('.source-purpose-group')!.getBoundingClientRect();
    if (table.clientWidth <= 640) {
      expect(buttons.top).toBeGreaterThanOrEqual(logo.bottom);
    } else {
      expect(Math.abs((logo.top + logo.bottom - buttons.top - buttons.bottom) / 2)).toBeLessThan(20);
    }
    for (const control of Array.from(modal.querySelectorAll<HTMLElement>('.footer button, .source-purpose-choice, .payment-business-picker button, .payment-business-picker app-input-select'))) {
      const area = control.closest('.footer, .source-purpose-group, .payment-business-picker')!.getBoundingClientRect();
      const rect = control.getBoundingClientRect();
      expect(rect.left).withContext(control.textContent!).toBeGreaterThanOrEqual(area.left - 1);
      expect(rect.right).withContext(control.textContent!).toBeLessThanOrEqual(area.right + 1);
      expect(rect.left).toBeGreaterThanOrEqual(bounds.left);
      expect(rect.right).toBeLessThanOrEqual(bounds.right);
      expect(control.scrollWidth).toBeLessThanOrEqual(control.clientWidth + 1);
    }
    expect(picker.getBoundingClientRect().width).toBeGreaterThan(100);
    expect(picker.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth+1);
    const footerButtons = Array.from(modal.querySelectorAll<HTMLButtonElement>('.footer button'));
    expect(footerButtons.map(button => button.textContent?.trim())).toEqual(['', 'התחל סיווג']);
    expect(footerButtons[0].getAttribute('aria-label')).toBe('חזרה');
    const centers = footerButtons.map(button => {
      const rect = button.getBoundingClientRect();
      return (rect.top + rect.bottom) / 2;
    });
    expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(2);
    const addSource = modal.querySelector('.bank-add-source')!.getBoundingClientRect();
    expect(addSource.top - table.getBoundingClientRect().bottom).toBeGreaterThanOrEqual(23);
    const mixed = table.querySelector<HTMLButtonElement>('#source-mixed-7')!;
    mixed.click(); fixture.detectChanges();
    expect(mixed.getAttribute('aria-pressed')).toBe('true');
    const list = table.closest<HTMLElement>('.payment-purposes')!;
    const originalWidth = list.style.width;
    for (const width of ['940px', '320px']) {
      list.style.width = width;
      const group = sourceRow.querySelector('.source-purpose-group')!.getBoundingClientRect();
      const field = picker.querySelector('app-input-select')!.getBoundingClientRect();
      expect(Math.abs(field.left - group.left)).withContext(width).toBeLessThanOrEqual(1);
      expect(field.top).toBeGreaterThanOrEqual(group.bottom);
      expect(field.top - group.bottom).withContext(width).toBeLessThan(32);
      for (const choice of [business, mixed]) {
        const rect = choice.getBoundingClientRect();
        const center = (rect.left + rect.right) / 2;
        expect(center).toBeGreaterThan(field.left);
        expect(center).toBeLessThan(field.right);
      }
    }
    list.style.width = originalWidth;
    expect(selecting).toHaveBeenCalledTimes(1);
    expect(picker.querySelector('app-p-button')).toBeNull();
    selecting.and.callThrough();
    const selectBusiness = (name: string) => {
      (table.querySelector('.payment-business-picker [role="combobox"]') as HTMLElement).click();
      fixture.detectChanges();
      const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'))
        .find(item => item.textContent?.trim() === name);
      expect(option).toBeDefined();
      option?.click();
      fixture.detectChanges();
    };
    selectBusiness('עסק נוסף');
    const mixedAssignment = http.expectOne(request => request.url.endsWith('/sources/7/assignment'));
    expect(mixedAssignment.request.body).toEqual({ businessNumber: 'next', billId: 10 });
    mixedAssignment.flush({});
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    fixture.detectChanges();
    expect(table.querySelector('.payment-business-picker')).toBeNull();
    expect(changeBusiness.textContent).toContain('עסק נוסף');

    changeBusiness.click(); fixture.detectChanges();
    selectBusiness(singleBusiness.businesses[0].name);
    const editedAssignment = http.expectOne(request => request.url.endsWith('/sources/7/assignment'));
    expect(editedAssignment.request.body).toEqual({ businessNumber: 'biz', billId: 12 });
    editedAssignment.flush({});
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    fixture.detectChanges();

    business.click(); fixture.detectChanges();
    selectBusiness('עסק נוסף');
    const businessAssignment = http.expectOne(request => request.url.endsWith('/sources/7/assignment'));
    expect(businessAssignment.request.body).toEqual({ businessNumber: 'next', billId: 11 });
    businessAssignment.flush({});
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    fixture.detectChanges();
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
    expect(modal.querySelector('.payment-purpose-table')?.textContent).toContain('נסה לחבר מחדש');
    expect(modal.querySelector('.source-purpose-choice')).toBeNull();
    expect(modal.querySelector('.bank-retry')?.textContent).toContain('ניסיון חוזר');
    component.status.set(connectedStatus);
    component.bankReturn.set(null);fixture.detectChanges();
    component.classificationRequested.set(true);component.results.set({pending:4,rows:[]});fixture.detectChanges();
    expect(modal.querySelector('.classification-status')).toBeNull();
    expect(modal.querySelector('p-progressSpinner')).toBeNull();
    expect(modal.textContent).not.toContain('אפשר להתחיל עם:');
    expect(fixture.nativeElement.querySelector('.collection-progress')).toBeNull();
    component.results.set({pending:0,rows:[{merchantName:'ספק'}]});fixture.detectChanges();
    expect(modal.querySelector('.classification-status')).toBeNull();
    expect(modal.textContent).not.toContain('הצגת תוצאות הסיווג');
    component.state.update(s => ({...s!, sources: s!.sources.filter(source => source.id === 7)}));
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/feezback/source-identities')).flush([]);
    fixture.detectChanges();
    expect(modal.textContent).toContain('חלק מפרטי הזיהוי לא התקבלו');
    expect(modal.textContent).toContain('מעולה, החיבור הצליח!');
    expect(modal.textContent).toContain('כדי לדייק בזיהוי הוצאות העסק');
    expect(modal.textContent).toContain('למה משמש כל חשבון או כרטיס?');
    expect(modal.textContent).not.toContain('החיבור נעשה בהצלחה');
    expect(modal.textContent).not.toContain('בחרו אפשרות אחת לכל אמצעי תשלום');
    const refreshedTable = modal.querySelector('.payment-purpose-table') as HTMLTableElement;
    expect(refreshedTable.textContent).toContain('1234');
    expect(refreshedTable.textContent).not.toContain('בנק הפועלים');
    expect(refreshedTable.querySelector('.source-purpose-choice')).not.toBeNull();
    expect(refreshedTable.textContent).not.toContain('חיבור מחדש');
    component.state.update(s => ({...s!, sources: s!.sources.map(source => ({...source, aspspCode:'12'}))}));
    fixture.detectChanges();
    expect(refreshedTable.textContent).toContain('בנק הפועלים');
    expect(refreshedTable.querySelector('img')?.getAttribute('src')).toBe('assets/banks/12.png');
    component.results.set({pending:0,rows:[],canReset:true});
    component.step.set(3);fixture.detectChanges();
    expect(modal.textContent).not.toContain('איפוס הסיווגים');
    const emptyResults = component.results();
    const fullCount = {pending:245, rows:[], importedOutgoingCount:253, classificationOutgoingCount:245,
      respondedOutgoingCount:245, analysis:{runId:'previous', status:'running', saving:false}};
    component.results.set(fullCount);
    fixture.detectChanges();
    expect(modal.querySelector('[data-result-progress] bdi')).toBeNull();
    expect(modal.querySelector<HTMLProgressElement>('[data-result-progress] progress')?.position).toBe(-1);
    component.step.set(2);
    fixture.detectChanges();
    const statusLine = modal.querySelector<HTMLElement>('.classification-background-status')!;
    const spinner = statusLine.querySelector('.pi-spin')!.getBoundingClientRect();
    expect(statusLine.getAttribute('role')).toBe('status');
    expect(statusLine.textContent?.trim()).toBe('הסיווג ממשיך ברקע');
    expect(getComputedStyle(statusLine).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    expect(getComputedStyle(statusLine).borderTopWidth).toBe('0px');
    expect(statusLine.getBoundingClientRect().height).toBeLessThan(28);
    expect(spinner.width).toBeGreaterThan(0);
    expect(spinner.width).toBeLessThanOrEqual(14);
    expect(spinner.right).toBeLessThanOrEqual(window.innerWidth + 1);
    expect(spinner.left).toBeGreaterThanOrEqual(0);
    console.log('CLASSIFICATION_STATUS_VERIFIED', window.innerWidth, spinner.width, statusLine.getBoundingClientRect().height);
    const savingOnly = {...fullCount, analysis:{...fullCount.analysis, status:'complete', saving:true}};
    component.results.set(savingOnly);
    fixture.detectChanges();
    expect(component.classificationActive()).toBeTrue();
    expect(modal.querySelector('.classification-background-status')).toBeNull();

    component.step.set(3);
    component.results.set({...savingOnly, analysis:{...savingOnly.analysis, incomplete:true}});
    fixture.detectChanges();
    expect(modal.querySelector('[data-result-progress] bdi')?.textContent).toBe('100%');
    component.results.set(savingOnly);
    fixture.detectChanges();
    expect(modal.querySelector('.lead')?.textContent).toContain('253 תנועות');
    expect(modal.querySelector('.lead')?.textContent).toContain('8 כבר סווגו ידנית');
    expect(modal.querySelector('[data-result-progress] bdi')?.textContent).toBe('100%');
    expect(modal.querySelector('[data-result-progress] .pi-spin')).toBeNull();
    expect(modal.querySelector('[data-result-saving]')).not.toBeNull();
    component.results.set(emptyResults);
    fixture.detectChanges();
    const emptyCards = modal.querySelectorAll('.result-totals > .classification-total');
    expect(emptyCards.length).toBe(2);
    expect(emptyCards[0].textContent).toContain('0 הוצאות');
    expect(modal.textContent).toContain('עדיין אין תוצאות סיווג להצגה.');
    expect(modal.querySelector('[data-analysis-complete]')).toBeNull();
    const ils = new Intl.NumberFormat('he-IL', {style:'currency', currency:'ILS', minimumFractionDigits:0});
    expect(emptyCards[1].querySelector('bdi')?.textContent).toBe(ils.format(0));
    component.step.set(2);fixture.detectChanges();expect(modal.textContent).toContain('תיבות אימייל');expect(modal.textContent).not.toContain('למה אמצעי התשלום משמש');
    expect(modal.querySelector('app-setup-document-channels')).not.toBeNull();
    expect(modal.querySelector('.footer')?.textContent).toContain('תמצא לי את המסמכים');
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
    const authorize = spyOn(component,'scheduleClassification').and.resolveTo();
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/feezback/source-identities')).flush([]);
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve, 0));
    const readiness = http.match(r => r.url.endsWith('/onboarding/bank-readiness')).filter(r => !r.cancelled);
    expect(readiness.length).toBe(1);
    readiness[0].flush({status:'failed'});
    fixture.detectChanges();
    const retry = modal.querySelector<HTMLButtonElement>('.retry-bank-pull button')!;
    expect(retry.textContent).toContain('נסה שוב');
    expect(component.canEnable()).toBeFalse();
    retry.click();
    void component.retryBankPull();
    fixture.detectChanges();
    expect(modal.querySelector('.retry-bank-pull')).toBeNull();
    expect(component.canEnable()).toBeFalse();
    const claim = http.expectOne(r => r.url.endsWith('/onboarding/bank-retry'));
    expect(claim.request.method).toBe('POST');
    expect(claim.request.body).toEqual({});
    claim.flush({status:'waiting'});
    await Promise.resolve();
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve, 0));
    http.expectOne(r => r.url.endsWith('/onboarding/bank-readiness')).flush({status:'partial', connectionPending:true});
    fixture.detectChanges();
    expect(modal.textContent).toContain('חיבור נוסף עדיין ממתין');
    expect(component.canEnable()).toBeTrue();
    const assigned = component.state()!;
    component.state.set({ ...assigned, unassigned: [999] });
    fixture.detectChanges();
    expect(modal.textContent).toContain('יש להשלים שיוך');
    expect(component.canEnable()).toBeFalse();
    component.state.set(assigned);
    fixture.detectChanges();
    spyOn(component,'saveProfile').and.resolveTo();
    const start = Array.from(modal.querySelectorAll('button')).find(
      button => button.textContent?.trim() === 'סווג תנועות זמינות',
    )!;
    expect(start.disabled).toBeFalse();
    start.click();
    await Promise.resolve();
    expect(authorize).toHaveBeenCalled();
    expect(component.step()).toBe(1);
    const dispatch = http.expectOne(r => r.url.endsWith('/api/agent-automation/onboarding/start'));
    // This render fixture supplies each result snapshot directly.
    component['stopPolling']();
    const runId = dispatch.request.body.classificationRunId;
    expect(runId).toMatch(/^[0-9a-f-]{36}$/);
    dispatch.flush({bankImportIncomplete:false, classificationRunId:runId});
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(component.step()).toBe(3);
    fixture.detectChanges();
    const expectTiming = (milestone: string) => {
      const request = http.expectOne(r => r.url.endsWith('/api/agent-automation/onboarding/timing') &&
        r.body.milestone === milestone);
      expect(request.request.body.runId).toBe(runId);
      expect(request.request.body.elapsedMs).toBeGreaterThanOrEqual(0);
      request.flush({recorded:true});
    };
    expectTiming('clicked');
    // These fixtures exercise the legacy response without run-scoped progress.
    component['requestedAnalysis'].set(null);
    http.expectOne(r => r.url.endsWith('/api/agent-automation/onboarding/result'))
      .flush({pending:36,counts:[{state:'classified',count:1}],rows:[previousRow]});
    await fixture.whenStable();
    component.step.set(3);fixture.detectChanges();
    expect(milestones().map(event => event.milestone)).toEqual(['clicked']);
    component.results.set({pending:35,counts:[{state:'classified',count:2}],rows:[previousRow],importedOutgoingCount:40,respondedOutgoingCount:2});
    fixture.detectChanges();
    await fixture.whenStable(); fixture.detectChanges();
    expect(modal.querySelector('[data-result-progress]')?.textContent).toContain('5%');
    expect(milestones().map(event => event.milestone)).toEqual(['clicked','saved_counter_rendered']);
    expectTiming('saved_counter_rendered');
    const expense = {id:43,merchantName:'ספק מהבקשה המהירה',category:'עסק',subCategory:'תוכנות',amount:-50,currency:'ILS'};
    const preview = {...expense,label:'business',saving:true};
    const question = {id:41,merchantName:'תנועה להבהרה',label:'clarification',amount:-18,currency:'ILS',saving:true};
    const withPreviousResults = component.results();
    component.results.set({...withPreviousResults, rows:[], importedRows:[expense], respondedOutgoingCount:0});
    fixture.detectChanges();
    expect(modal.querySelector('[data-result-progress]')?.textContent).toContain('0%');
    const initialTotals = modal.querySelector<HTMLElement>('.result-totals')!;
    expect(Array.from(initialTotals.querySelectorAll('strong bdi'), el => el.textContent)).toEqual([ils.format(0), ils.format(0)]);
    expect(initialTotals.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      modal.querySelector('[data-result-progress]')!.getBoundingClientRect().top);
    expect(modal.querySelector('.classification-row')).toBeNull();
    expect(modal.querySelector('.result-stage')).toBeNull();
    component.results.set({...withPreviousResults, importedRows:[expense], decisions:[preview,question]});
    fixture.detectChanges();
    expect(modal.querySelector('.classification-card > .classification-row')).toBeNull();
    expect(modal.querySelector('.result-stage')?.textContent).not.toContain(expense.merchantName);
    expect(modal.querySelector('.classification-total strong bdi')?.textContent).toBe(ils.format(0));
    expect(modal.querySelector('.classification-total')?.textContent).toContain('0 הוצאות');
    expect(modal.querySelector('[data-result-progress]')).not.toBeNull();
    expect(milestones().map(event => event.milestone)).toEqual(['clicked','saved_counter_rendered']);

    const counts = [{state:'classified',count:18},{state:'waiting',count:2},{state:'failed',count:1}];
    const saved = {...preview,saving:false,itemId:'item-43',recognized:true,paymentSource:'ישראכרט 8742'};
    const second = {id:44,merchantName:'ספק שני',category:'עסק',subCategory:'ציוד',amount:-700,currency:'ILS',transactionDate:'2026-12-07',taxPercent:0,vatPercent:18};
    const savedQuestion = {...question,saving:false,itemId:'item-41',question:'למה שימשה התנועה?'};
    const imported = Array.from({length:5}, (_, index) => ({
      id:50 + index, merchantName:'תנועה שהתקבלה', amount:-20, currency:'ILS',
    }));
    component.results.set({pending:36,counts,rows:[{...expense,taxPercent:30,vatPercent:0,paymentSource:saved.paymentSource},second],
      decisions:[saved,savedQuestion],importedRows:imported,importedCount:73,importedOutgoingCount:65,respondedOutgoingCount:20,window:{from:'2026-10-01',to:'2026-12-20'},vatRatesByYear:{2026:0.18}});
    fixture.detectChanges();
    // Trigger the fixture's render pass on the second card before the queue drains.
    await new Promise(resolve => setTimeout(resolve, 1200));
    fixture.detectChanges();
    expect(modal.querySelector('[data-saved-expense="43"]')?.textContent).toContain(expense.merchantName);
    await fixture.whenStable();
    fixture.detectChanges();
    const progress=modal.querySelector('[data-result-progress]') as HTMLElement;
    expect(progress.textContent).toContain('30.7%');
    const bar = progress.querySelector('progress')!;
    expect([bar.value,bar.max]).toEqual([20,65]);
    expect(modal.querySelector('.lead bdi')?.getAttribute('dir')).toBe('ltr');
    const savings = modal.querySelector('.savings-total')!;
    expect(savings.querySelector('p')?.textContent).toContain('פוטנציאל קיזוז מס');
    expect(savings.textContent).not.toContain('הוצאה פוטנציאלית לניכוי מההכנסה');
    expect(savings.querySelector('strong bdi')?.textContent).toBe(ils.format(15));
    const exemptState = component.state()!;
    component.state.set({...exemptState, businesses: exemptState.businesses.map(b =>
      b.number === exemptState.businessNumber ? {...b, type:'LICENSED'} : b)});
    fixture.detectChanges();
    expect(savings.textContent).toContain('פוטנציאל קיזוז מע״מ');
    expect(savings.querySelector('bdi')?.textContent).toBe(ils.format(19.22));
    component.state.set(exemptState);
    fixture.detectChanges();
    expect(modal.querySelector('.classification-total')?.textContent).toContain('750');
    expect(modal.querySelector('.classification-total')?.textContent).toContain('2 הוצאות');
    expect(modal.querySelectorAll('.classification-card > .classification-row').length).toBe(0);
    expect(modal.querySelector('.result-stage .ticket-merchant')).toBeNull();
    const details = modal.querySelector<HTMLDetailsElement>('.classification-details')!;
    const group = details.querySelector<HTMLDetailsElement>('.classification-group')!;
    expect(details.open).toBeTrue();
    expect(group.querySelector('app-setup-category-icon[data-icon=desktop] path')?.getAttribute('d')).toBeTruthy();
    expect(details.querySelector(':scope > summary')?.textContent).toContain('הצג פירוט לפי קטגוריות');

    const pie = details.querySelector<HTMLElement>('.category-pie')!;
    const gradient = getComputedStyle(pie).backgroundImage;
    const colors = Array.from(details.querySelectorAll('.category-list summary'), line => {
      const color = getComputedStyle(line.querySelector('app-setup-category-icon')!).color;
      expect(getComputedStyle(line.querySelector('.category-percentage i')!).backgroundColor).toBe(color);
      expect(gradient).toContain(color);
      return color;
    });
    expect(new Set(colors).size).toBe(2);
    expect(Array.from(details.querySelectorAll('.category-list summary strong'), el => el.textContent?.trim()))
      .toEqual(['תוכנות ומנויים', 'ציוד']);
    expect(group.querySelector('.category-percentage')?.textContent).toContain('6.7%');
    expect(group.open).toBeFalse();
    group.open = true;
    const rowsRegion = group.querySelector<HTMLElement>('.classification-group-rows')!;
    expect(getComputedStyle(rowsRegion).overflowY).toBe('auto');
    expect(parseFloat(getComputedStyle(rowsRegion).maxBlockSize)).toBeCloseTo(window.innerHeight / 2, 0);
    expect(group.querySelector('summary')?.textContent).toContain('50');
    expect(group.textContent).toContain('ישראכרט 8742');
    expect(rowsRegion.textContent).toContain('תוכנות');
    expect(rowsRegion.textContent).not.toContain('ספק שני');
    expect(group.textContent).toContain('ספק מהבקשה המהירה');
    const card = modal.querySelector<HTMLElement>('.classification-card')!;
    const cardBounds = card.getBoundingClientRect(), groupBounds = group.getBoundingClientRect();
    expect(cardBounds.width).toBeGreaterThan(240);
    expect(groupBounds.height).toBeGreaterThan(60);
    expect(groupBounds.left).toBeGreaterThanOrEqual(cardBounds.left);
    expect(groupBounds.right).toBeLessThanOrEqual(cardBounds.right);
    expect(details.querySelector('.additional-group')?.textContent).toContain('נבדוק בהמשך');
    expect(details.textContent).not.toContain('הוצאות פרטיות');
    expect(modal.querySelector('.lead')?.textContent).toContain('65 תנועות יוצאות');
    expect(modal.querySelector('.lead')?.textContent).not.toContain('73');
    details.open = false;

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
      .flush({...component.results(),pending:36,decisions:[savedQuestion],analysis:{runId,status:'complete',saving:true,lastRowId:45}});
    await settled;
    fixture.detectChanges();
    expect(modal.querySelector('[data-analysis-complete]')).toBeNull();
    expect(modal.querySelector('.classification-total')?.textContent).toContain('750');
    expect(modal.querySelector('.classification-total')?.textContent).toContain('2 הוצאות');
    const last = {id:45,merchantName:'תוצאת המודל האחרונה',amount:-19,currency:'ILS',label:'private',saving:true};
    const liveExpense = {id:46, merchantName:'הוצאה מהסיווג החי', amount:-100, currency:'ILS', transactionDate:'2026-12-20',
      label:'business', recognized:true, saving:false, taxPercent:40, vatPercent:50};
    const arriving = component.readResults();
    http.expectOne(r => r.url.endsWith('/api/agent-automation/onboarding/result'))
      .flush({...component.results(),analysis:{runId,status:'complete',saving:true,lastRowId:45},decisions:[saved,savedQuestion,last,liveExpense]});
    await arriving;
    fixture.detectChanges();
    fixture.detectChanges();
    expect(modal.querySelector('.result-stage')).toBeNull();
    expect(details.textContent).toContain(last.merchantName);
    expect(modal.querySelector('[data-result-progress] bdi')?.textContent).toBe('100%');
    expect(modal.querySelector('[data-result-progress] .pi-spin')).toBeNull();
    expect(modal.querySelector('[data-result-saving]')).not.toBeNull();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(modal.querySelector('.classification-total')?.textContent).toContain('850');
    expect(component.classificationActive()).toBeTrue();
    expect(modal.querySelector('.classification-total')?.textContent).toContain('3 הוצאות');
    expect(savings.querySelector('bdi')?.textContent).toBe(ils.format(55));
    component.state.set({...exemptState, businesses: exemptState.businesses.map(b =>
      b.number === exemptState.businessNumber ? {...b, type:'LICENSED'} : b)});
    fixture.detectChanges();
    expect(savings.querySelector('bdi')?.textContent).toBe(ils.format(26.85));
    component.state.set(exemptState);
    const whileSaving = component.results();
    component.results.set({...whileSaving, rows:[...whileSaving.rows, {...liveExpense,taxPercent:25}]});
    fixture.detectChanges();
    expect(modal.querySelector('.classification-total')?.textContent).toContain('3 הוצאות');
    expect(savings.querySelector('bdi')?.textContent).toBe(ils.format(40));
    component.results.set(whileSaving);
    fixture.detectChanges();
    expect(modal.querySelector('[data-analysis-complete]')).toBeNull();
    expect(modal.querySelector('[data-result-progress] bdi')?.textContent).toBe('100%');
    expect(modal.querySelector('[data-result-progress] .pi-spin')).toBeNull();
    expect(modal.querySelector('[data-result-saving]')).not.toBeNull();
    component.results.update(result => ({
      ...result,
      analysis: { ...result.analysis, saving: false },
      decisions: [saved, savedQuestion, { ...last, saving: false }, liveExpense],
    }));
    fixture.detectChanges();
    expectTiming('completed_rendered');
    expect(modal.querySelector('[data-result-progress]')).toBeNull();
    expect(modal.querySelector('[data-analysis-complete]')?.textContent).toContain('סיימנו לסווג את ההוצאות שלך');
    const additionalBusiness = {id:71, merchantName:'ספק עסקי לבדיקה', amount:-9, currency:'ILS', label:'business'};
    component.results.set({ ...component.results(), analysis: null, decisions:[...component.results().decisions,additionalBusiness] });
    fixture.detectChanges();
    const privateGroup = Array.from(modal.querySelectorAll('.classification-group')).find(
      group => group.querySelector('summary')?.textContent?.includes('הוצאות פרטיות'),
    );
    expect(privateGroup?.textContent).toContain('תוצאת המודל האחרונה');
    expect(privateGroup?.querySelector('summary')?.textContent).toContain('תנועה אחת');
    expect(privateGroup?.querySelector('.classification-label')?.textContent).toContain('פרטית');
    expect(privateGroup?.closest('.expense-breakdown')).toBeNull();
    expect(modal.querySelector('.result-ticket')?.textContent).toContain(additionalBusiness.merchantName);
    expect(Array.from(modal.querySelectorAll('.additional-group')).map(group => group.querySelector('strong')?.textContent?.trim())).toEqual(['הוצאות פרטיות','נבדוק בהמשך']);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(modal.querySelector('.expense-breakdown')?.textContent).toContain(additionalBusiness.merchantName);
    const historic = {id:2, merchantName:'טעינה של הוצאה קיימת', amount:-1, currency:'ILS'};
    component.classificationRequested.set(false);
    const previousResults = component.results();
    component.results.set(null);
    fixture.detectChanges();
    expect(modal.querySelector('.result-totals')).toBeNull();
    expect(modal.querySelector('app-setup-result-progress')?.textContent).toContain('טוענים את תוצאות הסיווג');
    const travel = Array.from({length:7}, (_,i) => ({
      ...historic, id:100+i, merchantName:'קודמת', category:'רכב ותחבורה', subCategory:'דלק',
    }));
    const water = {...historic,activityAt:'2026-12-19',category:'דיור והוצאות הבית',subCategory:'מים'};
    component.results.set({...previousResults,pending:0,rows:[...travel,water]});
    fixture.detectChanges();
    expect(modal.querySelector('.result-stage')).toBeNull();
    expect(modal.querySelector('app-setup-category-icon[data-icon=water] path')?.getAttribute('d')).toBeTruthy();
    expect(modal.querySelector('app-setup-category-icon[data-icon=car] path')?.getAttribute('d')).toBeTruthy();
    expect(modal.querySelectorAll('.classification-group-rows article').length).toBeGreaterThanOrEqual(8);
    const breakdown = modal.querySelector<HTMLDetailsElement>('.classification-details')!;
    breakdown.open = false;
    component.renderedAnalysis.set(null);
    component['requestedAnalysis'].set(runId);
    component.results.update(result => ({...result,analysis:{runId,status:'complete',saving:false,lastRowId:100}}));
    fixture.detectChanges();
    fixture.detectChanges();
    expect(component.renderedAnalysis()).toBe(runId);
    expect(breakdown.open).toBeFalse();
    component.classificationRequested.set(true);
    component.results.update(result => ({...result,analysis:null,pending:2}));
    fixture.detectChanges();
    breakdown.open = true;
    const firstArrival = {id:3, category:'רכב ותחבורה', subCategory:'דלק', merchantName:'ראשונה בסבב החדש', amount:-1, currency:'ILS', activityAt:'2026-12-20T10:00:00Z'};
    const lastArrival = {id:4, merchantName:'אחרונה בסבב החדש', amount:-1, currency:'ILS', activityAt:'2026-12-20T10:01:00Z'};
    component.results.update(result => ({...result, pending:0, rows:[...(result.rows ?? []),firstArrival,lastArrival]}));
    fixture.detectChanges();
    expect(modal.querySelector('.result-stage .ticket-merchant strong')?.textContent).toBe(firstArrival.merchantName);
    expect(modal.querySelector('.result-stage')?.textContent).not.toContain(lastArrival.merchantName);
    component.results.update(result => ({...result}));
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve, 600));
    fixture.detectChanges();
    expect(component.currentCard()?.id).toBe(firstArrival.id);
    expect(modal.querySelectorAll('.result-ticket').length).toBe(1);
    const stage = modal.querySelector<HTMLElement>('.result-stage')!;
    const totals = modal.querySelector<HTMLElement>('.result-totals')!;
    const boxes = totals.querySelectorAll<HTMLElement>('.classification-total');
    expect(boxes[0].getBoundingClientRect().top).toBeCloseTo(boxes[1].getBoundingClientRect().top, 0);
    expect(boxes[0].querySelector('strong')!.getBoundingClientRect().top).toBeCloseTo(
      boxes[1].querySelector('strong')!.getBoundingClientRect().top, 0);
    expect(totals.getBoundingClientRect().height).toBeLessThan(136);
    expect(totals.scrollWidth).toBeLessThanOrEqual(totals.clientWidth);
    expect(totals.getBoundingClientRect().bottom).toBeLessThanOrEqual(stage.getBoundingClientRect().top);
    expect(stage.getBoundingClientRect().bottom).toBeLessThanOrEqual(breakdown.getBoundingClientRect().top);
    expect(stage.style.getPropertyValue("--card-cycle")).toBe("1000ms");
    const ticket = stage.querySelector<HTMLElement>('.result-ticket')!;
    const icon = ticket.querySelector<SVGPathElement>('app-setup-category-icon[data-icon=car] path');
    const ticketIcon = ticket.querySelector<HTMLElement>('app-setup-category-icon')!;
    const groupIcon = modal.querySelector<HTMLElement>('.card-target summary app-setup-category-icon')!;
    expect(getComputedStyle(ticketIcon).color).toBe('rgb(155, 179, 248)');
    expect(getComputedStyle(ticketIcon).backgroundColor).toBe(getComputedStyle(ticketIcon).color);
    expect(getComputedStyle(icon!).stroke).toBe('rgb(23, 63, 69)');
    expect(getComputedStyle(groupIcon).color).toBe(getComputedStyle(ticketIcon).color);
    expect(getComputedStyle(groupIcon).backgroundColor).toBe(getComputedStyle(ticketIcon).backgroundColor);
    expect(getComputedStyle(groupIcon).backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
    expect(icon?.getTotalLength()).toBeGreaterThan(0);
    expect(icon?.getBoundingClientRect().width).toBeGreaterThan(0);
    expect(ticket.scrollWidth).toBeLessThanOrEqual(ticket.clientWidth + 1);
    expect(ticket.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight);
    expect(stage.scrollWidth).toBeLessThanOrEqual(stage.clientWidth + 1);
    expect(ticket.querySelector('.ticket-answer')?.textContent).toContain('רכב ותחבורה');
    expect(modal.querySelector('.card-target summary')?.textContent).toContain('רכב ותחבורה');
    expect(breakdown.textContent).not.toContain(firstArrival.merchantName);
    await new Promise(resolve => setTimeout(resolve, 600));
    fixture.detectChanges();
    expect(breakdown.textContent).toContain(firstArrival.merchantName);
    expect(modal.querySelector('.result-ticket strong')?.textContent).toBe(lastArrival.merchantName);
    breakdown.open = false;
    expect(modal.querySelectorAll('.result-ticket').length).toBe(1);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(modal.querySelector('.result-stage')).toBeNull();
    expect(breakdown.textContent).toContain(lastArrival.merchantName);
    expect(modal.querySelector('.result-totals')).toBe(totals);
    expect(totals.getBoundingClientRect().bottom).toBeLessThanOrEqual(breakdown.getBoundingClientRect().top);
    expect(breakdown.open).toBeFalse();
    http.expectNone(r => r.url.endsWith('/api/agent-automation/onboarding/timing'));
    component.results.set({pending:18,rows:[],experiment:{run:{pullStatus:'failed'}}});
    expect(component.classificationActive()).toBeFalse();
    component.state.set(stateBeforeClassification);
    component.dismiss();fixture.detectChanges();await fixture.whenStable();fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.setup-reminder')).toBeNull();
    expect(component.state()!.missing.length).toBeGreaterThan(0);
    http.verify();
  }, 30000);
});
