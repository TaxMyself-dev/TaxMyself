import { AuthService } from '../../services/auth.service';
import { BillingStateService } from '../../services/billing-state.service';
import { ClientPanelService } from '../../services/clients-panel.service';
import { ModuleName } from '../../shared/access-control';
import { SyncStatusService } from '../../services/sync-status.service';
import { WorkActivityComponent } from '../../components/work-activity/work-activity.component';
import { AutomationActivityService, Run } from '../../services/automation-activity.service';
import { HomeClassificationComponent } from './home-classification.component';
import { By } from '@angular/platform-browser';
import { HomeCalculationComponent } from './home-calculation.component';
import { MyAgentService } from '../../components/my-agent/my-agent.service';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { ApplicationRef, signal } from '@angular/core';
import { SetupCollectionJob, SetupCollectionService } from '../agent-setup/setup-collection.service';
import { of } from 'rxjs';
import { HttpResponse, provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { GenericService } from '../../services/generic.service';
import { FilesService } from '../../services/files.service';
import { HomeBetaComponent, periodFor, webinarPeriod } from './home-beta.component';
import { MyAccountPage } from './my-account.page';

describe('Home beta', () => {
  it('checks activity on sync and drops old owner state even before the next response', fakeAsync(() => {
    const { f,http,overview,view }=setup();
    overview.flush(view);
    const service=TestBed.inject(AutomationActivityService);
    const stop=service.connect('demo');
    http.expectOne(r=>r.url.endsWith('/automation-activity')).flush({events:[],questions:[]});
    TestBed.inject(SyncStatusService).getSyncResponse().subscribe();
    http.expectOne(r=>r.url.endsWith('/sync-status')).flush({fullSync:{processStatus:'completed',rowsWritten:2}});
    http.expectOne(r=>r.url.endsWith('/automation-activity')).flush({events:[],questions:[{business:'123',count:2}]});
    f.detectChanges();
    expect(service.current().questions.length).toBe(1);
    expect(f.nativeElement.querySelector('.blue aside')).toBeNull();
    stop();
    f.detectChanges();
    expect(f.nativeElement.querySelector('.blue aside')).toBeNull();
    f.destroy();
    http.verify();
  }));

  it('shares one status across the expense card and bubble, separates businesses and expires success', fakeAsync(() => {
    const {f,http,overview,view} = setup(true);
    overview.flush(view);
    f.detectChanges();
    const service = TestBed.inject(AutomationActivityService);
    const stop = service.connect('demo');
    const events: Run[] = [
      {id:3,business:'123',kind:'classify',state:'running',total:6,completed:0},
      {id:2,business:'123',kind:'match',state:'running',total:3,completed:0},
      {id:1,business:'123',kind:'import',state:'done',total:8,completed:0},
      {id:4,business:'456',kind:'import',state:'done',total:99,completed:0}
    ];
    const read = () => http.expectOne(r=>r.url.endsWith('/automation-activity'));
    read().flush({events,questions:[]});
    f.detectChanges();
    http.expectOne(r=>r.url.endsWith('/overview')).flush(view);
    const card = f.nativeElement.querySelector('.blue app-work-activity aside') as HTMLElement;
    expect(card.textContent).toContain('8 תנועות חדשות');
    expect(card.textContent).not.toContain('99');
    expect(card.querySelector('.pi-spin')).toBeTruthy();
    expect(card.querySelector('button')).toBeNull();
    expect(card.textContent).toContain('מסמכים שהמתינו');
    for (const width of [288, 360, 780, 1200]) {
      f.nativeElement.style.width = width+'px';
      expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth+1);
    }
    f.destroy();
    const bubble = TestBed.createComponent(WorkActivityComponent);
    bubble.componentRef.setInput('floating',true);
    bubble.componentRef.setInput('notice',service.notice('123'));
    bubble.detectChanges();
    expect(bubble.nativeElement.querySelector('.bubble').textContent).toContain('מסמכים שהמתינו');
    bubble.nativeElement.querySelector('button').click();
    bubble.detectChanges();
    expect(bubble.nativeElement.querySelector('.bubble')).toBeNull();
    tick(3000);
    read().flush({events:events.map(e=>({...e,state:'done',completed:e.kind==='match'?3:e.kind==='classify'?6:0})),questions:[]});
    const result=service.notice('123');
    expect(result.lines.join(' ')).toContain('סיווגנו עבורך 6 הוצאות');
    expect(result.lines.join(' ')).toContain('3 מסמכים לתנועות');
    expect(result.busy).toBeFalse();
    bubble.componentRef.setInput('floating', false);
    bubble.componentRef.setInput('notice', result);
    bubble.detectChanges();
    expect(bubble.nativeElement.querySelectorAll('button').length).toBe(1);
    bubble.nativeElement.querySelector('button').click();
    bubble.detectChanges();
    expect(bubble.nativeElement.querySelector('aside')).toBeNull();
    tick(6000);
    expect(service.notice('123')).toBeNull();
    stop();
    bubble.destroy();
    http.verify();
  }));
  it('omits unmatched documents, failures and open questions from activity', fakeAsync(() => {
    const {f,http,overview,view} = setup();
    overview.flush(view);
    const service = TestBed.inject(AutomationActivityService);
    const stop=service.connect('demo');
    http.expectOne(r=>r.url.endsWith('/automation-activity')).flush({
      events:[{id:7,business:'123',kind:'match',state:'done',total:2,completed:0},
        {id:8,business:'123',kind:'classify',state:'failed',total:9,completed:0}],
      questions:[{business:'123',count:1}]
    });
    expect(service.notice('123')).toBeNull();
    tick(3000);
    http.expectOne(r=>r.url.endsWith('/automation-activity')).flush({events:[],questions:[{business:'123',count:1}]});
    tick(6000);
    expect(service.notice('123')).toBeNull();
    stop();
    expect(service.notice('123')).toBeNull();
    f.destroy();
  }));
  it('aligns one expense menu at the far left of the search row on both tabs and phones', () => {
    const { f, overview, view, http } = setup();
    const action = jasmine.createSpy('add');
    f.componentRef.setInput('expenseItems', [{ type: 'action', label: 'הוצאה ידנית', action }]);
    overview.flush(view);
    const root: HTMLElement = f.nativeElement;
    const check = (container: string, neighbor: string) => {
      f.detectChanges();
      expect(root.querySelectorAll('.expense-add').length).toBe(1);
      const add = root.querySelector<HTMLButtonElement>(container + ' .expense-add button')!;
      expect(add.getAttribute('aria-label')).toBe('הוספת הוצאה / מסמך');
      const rect = add.getBoundingClientRect();
      const field = root.querySelector<HTMLElement>(container + ' ' + neighbor)!.getBoundingClientRect();
      expect(rect.top).toBeLessThan(field.bottom);
      expect(rect.bottom).toBeGreaterThan(field.top);
      expect(rect.right).toBeLessThanOrEqual(field.left + 1);
      const row = root.querySelector<HTMLElement>(container)!.getBoundingClientRect();
      expect(Math.abs(rect.left - row.left)).withContext(container).toBeLessThanOrEqual(1);
      if (row.width > 800) expect(field.left - rect.right).toBeGreaterThan(400);
      return add;
    };
    root.style.width = '1080px';
    const add = check('.transaction-search', 'input');
    add.click();
    f.detectChanges();
    document.querySelector<HTMLButtonElement>('.home-expense-menu [role=menuitem]')!.click();
    expect(action).toHaveBeenCalledTimes(1);
    f.componentInstance.tab.set('docs');
    check('.document-search', 'input');
    f.componentRef.setInput('mobile', true);
    root.style.width = '288px';
    check('.list-tabs', 'app-p-button button');
    f.componentInstance.toggleSearch();
    check('.document-search', 'input');
    f.componentInstance.tab.set('tx');
    f.componentInstance.search('דפוס');
    check('.transaction-search', 'input');
    http.verify();
  });

  it('shows the complete estimate first on phones and keeps filters and search separate from tabs', () => {
    const {f, overview, view, http} = setup(true);
    f.componentRef.setInput('mobile', true);
    const warning = jasmine.createSpy();
    f.componentInstance.mobileWarning.subscribe(warning);
    overview.flush({...view, syncStatus:'partial_success', missing: 2,
      rows: [...view.rows, {...view.rows[0], id: 'pending'}],
      calculation: {...calculation(), estimateIds:['a']}});
    f.detectChanges();
    const host = f.nativeElement as HTMLElement;
    const get = (selector: string) => host.querySelector<HTMLElement>(selector)!;
    expect(warning).toHaveBeenCalledTimes(1);
    expect(get('.metrics')).toBeNull();
    expect(get('app-home-calculation').classList.contains('mobile-card')).toBeTrue();
    expect(get('.mobile-export button').textContent).toContain('לרו״ח');
    expect(get('.list-tabs').textContent).not.toContain('העלאת מסמך');
    expect(get('.filters app-segmented-control')).toBeNull();
    expect(get('.filters app-menu-button').textContent).toContain('כל התנועות');
    expect(get('.transaction-search')).toBeNull();
    for (const width of [288, 320, 358, 736]) {
      host.style.width = width + 'px';
      expect(get('section').scrollWidth).withContext('phone ' + width).toBeLessThanOrEqual(width + 1);
      expect(get('.potential').getBoundingClientRect().bottom).toBeLessThan(get('.blue').getBoundingClientRect().top);
      expect(get('.potential').querySelectorAll('bdi').length).toBe(6);
      const amount = get('.payment bdi').getBoundingClientRect();
      const name = get('.payment b').getBoundingClientRect();
      expect(amount.right).toBeLessThanOrEqual(name.left);
      expect(amount.bottom).toBeGreaterThan(name.top);
    }
    get('.list-tabs app-p-button button').click();
    f.detectChanges();
    expect(get('.transaction-search input')).toBeTruthy();
    f.componentInstance.search('test');
    f.detectChanges();
    get('.list-tabs app-p-button button').click();
    f.detectChanges();
    expect(f.componentInstance.query()).toBe('');
    expect(get('.transaction-search')).toBeNull();
    f.componentInstance.tab.set('docs');
    f.detectChanges();
    const scroll = spyOn(HTMLElement.prototype, 'scrollIntoView');
    get('.estimate-link button').click();
    f.detectChanges();
    TestBed.inject(ApplicationRef).tick(); // Flush the application-level afterNextRender callback.
    expect(f.componentInstance.tab()).toBe('tx');
    expect(get('.filters').textContent).toContain('ללא מסמך');
    expect(get('.filters').textContent).not.toContain('בהשלמת מסמכים');
    expect(scroll.calls.all().some(call => call.object === get('.filters'))).toBeTrue();
    expect(f.componentInstance.visible().map(r=>r.id)).toEqual(['a', 'pending']);
    get('.filters button').click();
    f.detectChanges();
    const choices = document.querySelectorAll<HTMLButtonElement>('.menu-popup [role=menuitem]');
    expect(choices.length).toBe(7);
    choices[0].click();
    f.detectChanges();
    expect(f.componentInstance.visible().length).toBe(3);
    f.componentInstance.tab.set('docs');
    f.detectChanges();
    expect(get('.document-filters').textContent).toContain('כל המסמכים');
    f.componentRef.setInput('mobile', false);
    f.detectChanges();
    host.style.width = '1140px';
    expect(get('.metrics')).toBeTruthy();
    expect(get('app-home-calculation').classList.contains('mobile-card')).toBeFalse();
    expect(get('.blue').getBoundingClientRect().left).toBeGreaterThan(get('.potential').getBoundingClientRect().right);
    expect(get('.mobile-export')).toBeNull();
    expect(get('.tools').textContent).toContain('הורדת ZIP');
    http.verify();
  });

  it('keeps the exempt mobile card and both representative document filters without export', () => {
    const {f, overview, view, http} = setup();
    f.componentRef.setInput('mobile', true);
    overview.flush({...view, mode:'represented', calculation:calculation(false)});
    f.componentInstance.tab.set('docs');
    f.detectChanges();
    const host = f.nativeElement as HTMLElement;
    host.style.width='288px';
    expect(host.querySelectorAll('.potential bdi').length).toBe(3);
    expect(host.querySelector('.potential')?.textContent).not.toContain('מע״מ');
    expect(host.querySelector('.mobile-export')).toBeNull();
    expect(host.querySelectorAll('.document-filters app-menu-button').length).toBe(2);
    expect(host.querySelector('section')!.scrollWidth).toBeLessThanOrEqual(289);
    http.verify();
  });

  // Ionic hides the test body before hydration. A hidden page has zero layout width.
  let wasHydrated: boolean;
  beforeEach(() => {
    wasHydrated = document.documentElement.classList.contains('hydrated');
    document.documentElement.classList.add('hydrated');
  });
  afterEach(() => {
    if (!wasHydrated) document.documentElement.classList.remove('hydrated');
  });
  it('rolls January back to the previous calendar pair', () => {
    expect(periodFor(new Date(2026, 0, 2), -1)).toEqual(
      jasmine.objectContaining({ key: '2025-11', endDate: '2025-12-31' })
    );
    expect(periodFor(new Date(2024, 1, 1)).endDate).toBe('2024-02-29');
  });
  it('blocks protected overview reads for a real client under an administrator', () => {
    const page: any = {
      userData: { firebaseId: 'client', role: ['ADMIN'], isDemo: false },
      isDelegatedClientView: () => true,
      authService: { canAdminOperateViewingDemoUser: () => false },
    };
    expect(MyAccountPage.prototype.canReadHomeOverview.call(page)).toBeFalse();
    page.userData.isDemo = true;
    page.authService.canAdminOperateViewingDemoUser = () => true;
    expect(MyAccountPage.prototype.canReadHomeOverview.call(page)).toBeTrue();
  });
  function fixture(bankConnected = true, multipleBusinesses = false, businessType = 'LICENSED', arrival = false, entitled?: () => boolean) {
    const files = { downloadFile: jasmine.createSpy() };
    const collection = { savingForHome: signal<{owner:string;business:string}|null>(null), retainedMailRunIds: signal<string[]>([]), awaitingMailRun: signal(false), mailActive: signal(false), mailStartFailureMessage: signal<string | null>(null), jobs: signal<SetupCollectionJob[]>([]) };
    TestBed.configureTestingModule({
      imports: [HomeBetaComponent],
      providers: [
        provideRouter([]),
        ...(arrival ? [{provide: ActivatedRoute, useValue: {
          queryParamMap: of(convertToParamMap({onboarding: 'documents', businessNumber: '123'})),
        }}] : []),
        { provide: SetupCollectionService, useValue: collection },
        ...(entitled ? [
          MyAgentService,
          { provide: AuthService, useValue: {
            currentUser: () => ({uid: 'regular'}), isViewingAsClient: () => false,
            getRealUserDataFromLocalStorage: () => ({firebaseId:'regular', role:['REGULAR'], isDemo:false}),
          }},
          { provide: ClientPanelService, useValue: {selectedClientId$: of(null)} },
          { provide: BillingStateService, useValue: {hasModuleAccess: (module: ModuleName) => module === ModuleName.AI && entitled()} },
        ] : [{ provide: MyAgentService, useValue: { context: () => 'demo', onboardingContext: () => 'demo', setupOwnerContext: () => 'demo' } }]),
        provideHttpClient(withInterceptors([(request, next) => request.url.endsWith('/agent-automation/continuation')
          ? of(new HttpResponse({body:{count:0,batch:null}})) : next(request)])),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        {
          provide: GenericService,
          useValue: { businesses: () => [
            { businessName: 'סטודיו', businessNumber: '123', businessType },
            ...(multipleBusinesses ? [{ businessName: 'עסק נוסף', businessNumber: '456' }] : []),
          ] },
        },
        { provide: FilesService, useValue: files },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const f = TestBed.createComponent(HomeBetaComponent);
    f.componentRef.setInput('owner', entitled ? 'regular' : 'demo');
    f.componentRef.setInput('bankConnected', bankConnected);
    f.detectChanges();
    return { f, http, files, collection };
  }
  it('cancels protected reads and keeps the home mounted when overview access changes', () => {
    const { f, http } = fixture();
    const request = http.expectOne(r => r.url.endsWith('/overview'));
    f.componentRef.setInput('canReadOverview', false);
    f.detectChanges();
    expect(request.cancelled).toBeTrue();
    expect(f.nativeElement.textContent).toContain('סיכום התקופה אינו זמין');
    f.componentInstance.reload();
    http.expectNone(r => r.url.endsWith('/overview'));
    http.verify();
  });
  it('shows only the account name when multiple payments belong to one account', () => {
    const {f, http, overview, view} = setup(true);
    const account = {id: 1, name: 'סטודיו', usage: 'mixed'};
    overview.flush({...view, rows: view.rows.map(row => ({...row, account}))});
    const root = f.nativeElement as HTMLElement;
    for (const mobile of [false, true]) {
      f.componentRef.setInput('mobile', mobile);
      f.detectChanges();
      expect(root.querySelector('.account-name')?.textContent.trim()).toBe(account.name);
      expect(root.querySelector('.account-picker')).toBeNull();
    }
    http.verify();
  });

  it('groups payment methods by account ID before search, counts and paging without changing the period', () => {
    const {f, http, overview, view} = setup(true);
    const home = f.componentInstance;
    const root = f.nativeElement as HTMLElement;
    const account = {id:1, name:'סטודיו', usage:'business'};
    const doc = {id:7, standaloneExpense:true, date:'2026-11-12', name:'נייר', amount:28, currency:'ILS'};
    const card = {...view.rows[0], account, providerCode:'10023', sourceType:'CREDIT_CARD',
      lastFour:'1234', paymentIdentifier:'000011111234', documentIds:[9]};
    overview.flush({...view, hideUnassigned:true, calculation:calculation(), rows:[
      card, {...view.rows[1], account, sourceType:'BANK_ACCOUNT', providerCode:'10', lastFour:'5678'},
      {...card, id:'c', account:{id:2, name:'סטודיו נוסף', usage:'mixed'}},
      {...card, id:'hidden', account:null, name:'unassigned'},
    ], documents:[doc, {...doc,id:8,transactionId:32}, {...doc,id:9}]});
    f.detectChanges();
    const summary = root.querySelector('.hero')!.textContent;
    expect(home.visible().map(r=>r.id)).toEqual(['document-7','b','a','c']);
    expect(root.textContent).not.toContain('000011111234');
    expect(root.textContent).not.toContain('unassigned');
    expect(root.querySelector('.payment-source').textContent).toContain('מסמך');
    home.openListRow(home.visible()[0]);
    expect(home.documentDetail()?.id).toBe(7);
    home.documentDetail.set(null);
    home.limit.set(40);
    root.querySelector<HTMLButtonElement>('.account-picker button').click();
    f.detectChanges();
    document.querySelectorAll<HTMLButtonElement>('.home-period-menu [role=menuitem]')[1].click();
    f.detectChanges();
    expect(home.visible().map(r=>r.id)).toEqual(['b','a']);
    expect(home.limit()).toBe(20);
    expect(home.tabs()[0].label).toBe('תנועות 2');
    expect(home.filters().map(x=>x.count).slice(0,3)).toEqual([2,1,1]);
    expect(root.querySelector('.hero')!.textContent).toBe(summary);
    expect(home.data().exportCount).toBe(1);
    expect(home.data().rows.length).toBe(4);
    expect(root.textContent).toContain('לא נדרש מסמך');
    expect(root.textContent).toContain('בנק לאומי');
    expect(root.textContent).toContain('כאל');
    home.search('נייר');
    expect(home.visible()).toEqual([]);
    expect(home.tabs()[0].label).toBe('תנועות 0');
    home.chooseAccount(null);
    expect(home.visible()[0].standalone.id).toBe(7);
    home.search('');
    home.chooseAccount(2);
    f.componentRef.setInput('mobile',true);
    root.style.width='320px';
    f.detectChanges();
    expect(root.querySelector('.payment .payment-source').textContent).toContain('סטודיו נוסף');
    expect(home.visible().map(r=>r.id)).toEqual(['c']);
    const original = home.data();
    home.data.set({...original, rows: original.rows.filter(row => row.account?.id === 2)});
    f.detectChanges();
    expect(home.accountId()).toBeNull();
    expect(root.querySelector('.account-name')?.textContent.trim()).toBe('סטודיו נוסף');
    home.data.set(original);
    home.chooseAccount(2);
    home.selected.set('456');
    f.detectChanges();
    expect(home.accountId()).toBeNull();
    http.expectOne(r=>r.params.get('business')==='456' && r.url.endsWith('/overview')).flush({...view,rows:[card]});
    home.chooseAccount(1);
    f.componentRef.setInput('owner','next');
    f.detectChanges();
    expect(home.accountId()).toBeNull();
    http.expectOne(r=>r.url.endsWith('/overview')).flush(view);
    http.verify();
  });

  function revisit() {
    const page = TestBed.createComponent(HomeBetaComponent);
    page.componentRef.setInput('owner', 'demo');
    page.componentRef.setInput('bankConnected', true);
    page.detectChanges();
    return page;
  }

  it('shows an immediate warm return, then revalidates old rows without dropping them', fakeAsync(() => {
    const {f,http,overview,view} = setup();
    overview.flush(view);
    f.destroy();
    const warm = revisit();
    expect(warm.componentInstance.data()?.version).toBe('1');
    http.expectNone(r => r.url.endsWith('/overview'));
    warm.destroy();
    tick(30_001);
    const stale = revisit();
    expect(stale.componentInstance.data()?.version).toBe('1');
    http.expectOne(r => r.url.endsWith('/overview')).flush({...view,version:'2'});
    expect(stale.componentInstance.data()?.version).toBe('2');
    stale.destroy();
    http.verify();
  }));

  it('clears stale data on denied revalidation and makes the next visit check again',fakeAsync(()=>{
    const {f,overview,http,view}=setup();
    overview.flush(view); f.destroy(); tick(30_001);
    const stale=revisit();
    expect(stale.componentInstance.data()?.version).toBe('1');
    stale.componentInstance.preview.set(7);
    stale.componentInstance.documentDetail.set({id:7,name:'invoice'} as any);
    http.expectOne(r=>r.url.endsWith('/overview')).flush({}, {status:403,statusText:'denied'});
    expect(stale.componentInstance.data()).toBeNull();
    expect(stale.componentInstance.documentDetail()).toBeNull();
    expect(stale.componentInstance.preview()).toBeNull();
    stale.destroy();
    const next=revisit();
    expect(next.componentInstance.data()).toBeNull();
    http.expectOne(r=>r.url.endsWith('/overview')).flush({...view,version:'2'});
    next.destroy(); http.verify();
  }));

  it('tracks automatic progress and retries a transient completion failure without repeat reads', fakeAsync(() => {
    const {f,http,overview,view} = setup();
    overview.flush(view); f.detectChanges();
    const stop = TestBed.inject(AutomationActivityService).connect('demo');
    const report = (state:string, completed:number) => {
      http.expectOne(r => r.url.endsWith('/automation-activity')).flush({
        events:[{id:8,business:'123',kind:'classify',state,total:3,completed}],questions:[]
      });
      f.detectChanges();
    };
    const next = () => http.expectOne(r => r.url.endsWith('/overview'));
    report('running',1); next().flush({...view, version:'2'});
    tick(3000); report('running',1); http.expectNone(r => r.url.endsWith('/overview'));
    tick(3000); report('running',2); next().flush({...view,version:'3'});
    tick(3000); report('done',3); next().flush({}, {status:503,statusText:'unavailable'});
    tick(1500); next().flush({...view,version:'4'});
    expect(f.componentInstance.data()?.version).toBe('4');
    stop(); f.destroy(); http.verify();
  }));

  it('invalidates the warm return even when a classification finished and expired off page',fakeAsync(() => {
    const {f,http,overview,view}=setup();
    overview.flush(view); f.destroy();
    const stop = TestBed.inject(AutomationActivityService).connect('demo');
    http.expectOne(r => r.url.endsWith('/automation-activity')).flush({
      events:[{id:1,business:'123',kind:'classify',state:'done',total:1,completed:1}],questions:[]
    });
    tick(3000); http.expectOne(r => r.url.endsWith('/automation-activity')).flush({events:[],questions:[]});
    const warm = revisit();
    expect(warm.componentInstance.data()).toBeNull();
    http.expectOne(r => r.url.endsWith('/overview')).flush({...view,version:'2'});
    expect(warm.componentInstance.data()?.version).toBe('2');
    stop(); warm.destroy(); http.verify();
  }));

  function setup(multiple = false, businessType = 'LICENSED', arrival = false, entitled?: () => boolean) {
    const { f, http, files, collection } = fixture(true, multiple, businessType, arrival, entitled);
    http.expectNone(r => r.method !== 'GET');
    const overview = http.expectOne((r) => r.url.endsWith('/overview') && r.params.get('business') === '123');
    const view = {
      mode: 'external',
      banking: true,
      expenses: true,
      connected: true,
      documents: [],
      total: 118,
      linked: 0,
      missing: 1,
      rejected: 0,
      businessCount: 1,
      exportCount: 1,
      version: '1',
      rows: [
        {
          id: 'a',
          name: 'בית דפוס',
          evidence: 'missing',
          kind: 'business',
          amount: -118,
          currency: 'ILS',
          date: '2026-11-10',
        },
        { id: 'b', name: 'פרטי', kind: 'private', amount: -8, currency: 'ILS', date: '2026-11-11' },
      ],
    };
    return { f, http, overview, view, files, collection };
  }

  function linkedPayment(mobile=false, overrides={}) {
    const setupResult = setup(true);
    const {f,http,overview,view}=setupResult;
    const row = {...view.rows[0],transactionId:17,billId:4,editable:true,canUnlink:true,
      evidence:'linked',documentId:9,documentIds:[9],matchStatus:'matched',...overrides};
    const doc = {id:9,name:'איתוראן',type:'invoice',status:'pending_review',date:'2026-11-10',hasFile:true};
    const home=f.componentInstance,root=f.nativeElement as HTMLElement;
    f.componentRef.setInput('mobile',mobile);
    overview.flush({...view,rows:[row],documents:[doc],missing:0,linked:1});
    f.detectChanges();
    home.openPayment(row as any);
    f.detectChanges();
    const click=(selector:string)=>{root.querySelector<HTMLButtonElement>(selector+' button').click();f.detectChanges();};
    const refresh=()=>http.expectOne(r=>r.url.endsWith('/overview')).flush({...view,
      rows:[{...row,documentId:null,documentIds:[],canUnlink:false,evidence:'missing'}]});
    return {...setupResult,home,root,row,doc,click,refresh};
  }

  for (const mobile of [false,true]) {
    it('requires a reason only on submit and allows other without notes on '+(mobile?'mobile':'desktop'), () => {
      const {home,root,f,http,click,refresh}=linkedPayment(mobile,{installmentCount:4});
      click('.start-unlink');
      const panel=root.querySelector<HTMLElement>('.comparison');
      if (mobile) panel.style.width='280px';
      expect(panel.textContent).toContain('שאר התשלומים');
      expect(panel.querySelector('.confirm-unlink button').hasAttribute('disabled')).toBeFalse();
      expect(panel.querySelector('[role=alert]')).toBeNull();
      click('.confirm-unlink');
      expect(panel.querySelector('[role=alert]').textContent).toContain('יש לבחור סיבה');
      http.expectNone(r=>r.method==='POST');
      expect(home.detail().documentId).toBe(9);
      home.unlinkForm.controls.unlinkReason.setValue('other');
      f.detectChanges();
      expect(panel.querySelector('[role=alert]')).toBeNull();
      click('.confirm-unlink');
      home.submitUnlink();
      const post=http.expectOne(r=>r.url.endsWith('/home-beta/unlink'));
      expect(post.request.body).toEqual({businessNumber:'123',transactionId:17,documentId:9,reason:'other'});
      post.flush({ok:true,undoToken:'test-undo',undoSeconds:10});
      refresh();
      f.detectChanges();
      expect(panel.textContent).toContain('שניהם נשמרו');
      expect(panel.querySelector('.start-unlink')).toBeNull();
      click('.undo-unlink');
      const undo=http.expectOne(r=>r.url.endsWith('/home-beta/undo-unlink'));
      expect(undo.request.body).toEqual({businessNumber:'123',transactionId:17,documentId:9,undoToken:'test-undo'});
      undo.flush({ok:true});
      expect(home.detail()).toBeNull();
      expect(home.message()).toContain('שוחזר');
      refresh();
      f.destroy();
      http.verify();
    });
  }

  it('expires undo after 10 seconds and searches on the refreshed payment',fakeAsync(()=>{
    const {home,root,f,http,click,refresh}=linkedPayment();
    click('.start-unlink');
    home.unlinkForm.setValue({unlinkReason:'amount',unlinkNote:'a'.repeat(501)});
    click('.confirm-unlink');
    http.expectNone(r=>r.method==='POST');
    home.unlinkForm.controls.unlinkNote.setValue('  ההפרש גדול  ');
    click('.confirm-unlink');
    const post=http.expectOne(r=>r.url.endsWith('/unlink'));
    expect(post.request.body.note).toBe('ההפרש גדול');
    post.flush({ok:true,undoToken:'temporary',undoSeconds:10});
    refresh();
    f.detectChanges();
    tick(9999);
    expect(home.undo()).not.toBeNull();
    tick(1);
    f.detectChanges();
    expect(root.querySelector('.undo-unlink')).toBeNull();
    home.undoUnlink();
    http.expectNone(r=>r.method==='POST');
    click('.search-after-unlink');
    expect(home.detail().documentId).toBeNull();
    expect(home.selecting()).toBeTrue();
    f.destroy();
    http.verify();
  }));

  it('opens the refreshed recommendation first and lets the user switch to manual search',()=>{
    const {f,http,home,click,row,view}=linkedPayment();
    click('.start-unlink');
    home.unlinkForm.controls.unlinkReason.setValue('supplier');
    click('.confirm-unlink');
    http.expectOne(r=>r.url.endsWith('/unlink')).flush({ok:true,undoToken:'temporary',undoSeconds:10});
    http.expectOne(r=>r.url.endsWith('/overview')).flush({...view,rows:[
      {...row,documentId:null,documentIds:[],canUnlink:false,evidence:'missing',recommendations:[suggestion]}]});
    f.detectChanges();
    click('.search-after-unlink');
    expect(home.detail()).toBeNull();
    expect(home.reviewing().doc.documentId).toBe(1234);
    home.searchInstead();
    expect(home.selecting()).toBeTrue();
    expect(home.detail().documentId).toBeNull();
    f.destroy();
    http.verify();
  });

  it('hides unlink on protected, shared or stale payments and blocks direct actions',()=>{
    const {f,http,home,root,row}=linkedPayment(false,{sharedFromTransactionId:12});
    expect(root.querySelector('.start-unlink')).toBeNull();
    expect(root.textContent).toContain('התשלום הראשון');
    for(const change of [{canUnlink:false},{editable:false},{documentId:12}]) {
      home.data.set({...home.data(),rows:[{...row,sharedFromTransactionId:null,...change} as any]});
      f.detectChanges();
      expect(root.querySelector('.start-unlink')).toBeNull();
      home.startUnlink();
      expect(home.unlinkStage()).toBeNull();
    }
    f.destroy();
    http.verify();
  });

  it('closes stale unlink, refreshes once and never retries automatically',()=>{
    const {f,http,home,click,refresh}=linkedPayment();
    click('.start-unlink');
    home.unlinkForm.controls.unlinkReason.setValue('date');
    click('.confirm-unlink');
    http.expectOne(r=>r.url.endsWith('/unlink')).flush({},{status:409,statusText:'Conflict'});
    expect(home.detail()).toBeNull();
    expect(home.error()).toContain('לא ניתן לשנות');
    refresh();
    f.destroy();
    http.verify();
  });

  it('never offers the previous business undo token after switching context',()=>{
    const {f,http,home,click,refresh,view}=linkedPayment();
    click('.start-unlink');
    home.unlinkForm.controls.unlinkReason.setValue('duplicate');
    click('.confirm-unlink');
    http.expectOne(r=>r.url.endsWith('/unlink')).flush({ok:true,undoToken:'temporary',undoSeconds:10});
    refresh();
    f.detectChanges();
    home.selected.set('456');
    f.detectChanges();
    expect(home.undo()).toBeNull();
    expect(home.detail()).toBeNull();
    home.undoUnlink();
    http.expectOne(r=>r.url.endsWith('/overview')&&r.params.get('business')==='456').flush(view);
    f.destroy();
    http.verify();
  });

  const suggestion = { documentId: 1234, supplier: 'Ituran', amount: 118, currency: 'ILS',
    date: '2026-10-28', days: 13, token: 'first', reason: 'סכום תואם, פער של 13 ימים' };
  function suggestions(mobile = false, pair = false) {
    const result = setup(true);
    const {f, overview, view} = result;
    const row = {...view.rows[0], name:'איתוראן', transactionId:41, recommendations:pair ? [{...suggestion, invoiceId:1233}] : [
      suggestion, {...suggestion, supplier:'ספק שני', documentId:1235, token:'second'}]};
    f.componentRef.setInput('mobile', mobile);
    overview.flush({...view, businessCount:4, missing:2, linked:2, rows:[row,
      {...view.rows[0], id:'c', transactionId:42},
      {...view.rows[0], id:'d', transactionId:43, evidence:'linked', documentId:45, matchStatus:'matched'},
      {...view.rows[0], id:'e', transactionId:44, evidence:'linked', documentId:46, matchStatus:'manual_link'}]});
    f.detectChanges();
    const root = f.nativeElement as HTMLElement;
    const click = (selector: string) => { root.querySelector<HTMLButtonElement>(selector)!.click(); f.detectChanges(); };
    return {...result, home:f.componentInstance, root, click};
  }

  it('shows both source files and confirms the pair in one decision', () => {
    const {home,click,http,f,root,view} = suggestions(false,true);
    expect(root.querySelector('.recommendation-badge button').textContent).toContain('חשבונית + קבלה');
    click('.recommendation-badge button');
    const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('.recommendation-review button'));
    for (const [label,id] of [['צפייה בחשבונית',1233],['צפייה בקבלה',1234]] as const) {
      buttons.find(button => button.textContent.includes(label)).click();
      expect(home.preview()).toBe(id);
      home.preview.set(null);
    }
    buttons.find(button => button.textContent.includes('אישור שיוך שני המסמכים')).click();
    const request = http.expectOne(r=>r.url.endsWith('/recommendation'));
    expect(request.request.body).toEqual({businessNumber:'123',transactionId:41,documentId:1234,token:'first',decision:'accept'});
    request.flush({ok:true});
    http.expectOne(r=>r.url.endsWith('/overview')).flush(view);
    f.destroy();
    http.verify();
  });

  for (const mobile of [false, true]) {
    it('offers a shared receipt on annual, private and unclassified payments without changing business totals, mobile=' + mobile, () => {
      const {f, http, overview, view} = setup(true);
      const home = f.componentInstance;
      f.componentRef.setInput('mobile', mobile);
      const rows = ['other','private','unclassified'].map((kind, i) => ({
        ...view.rows[0], id:kind, kind, transactionId:i ? null : 42, annual:!i, evidence:'not-required',
        canAttachDocument:true, recommendations:[suggestion],
      }));
      const receipt = {key:'1:0',id:suggestion.documentId,state:'unmatched'};
      overview.flush({...view, rows:[...rows, view.rows[0]], mailRun:{ids:['run'],documents:[
        receipt,{...receipt,key:'2:0'},{key:'3:0',id:5,state:'unmatched'},{key:'4:0',id:null,state:'attention'}]}});
      f.detectChanges();
      const root:HTMLElement = f.nativeElement;
      const badges = root.querySelectorAll<HTMLButtonElement>('.recommendation-badge button');
      expect(badges.length).toBe(3);
      expect(home.missingCount()).toBe(1);
      expect(home.evidenceSegments().map(s=>s.key)).toEqual(['missing']);
      expect(home.introDocs().map(d=>d.state)).toEqual(['suggested','unmatched','attention']);
      badges[2].click(); f.detectChanges();
      expect(home.reviewing().row.id).toBe('unclassified');
      const decision = mobile ? 'dismiss' : 'accept';
      if (mobile) {
        home.decide('dismiss');
        home.dismissForm.setValue({reason:'date',note:''});
      }
      home.decide(decision);
      const post = http.expectOne(r=>r.url.endsWith('/recommendation'));
      expect(post.request.body).toEqual({businessNumber:'123',externalTransactionId:'unclassified',
        documentId:suggestion.documentId,token:suggestion.token,decision,...(mobile?{reason:'date'}:{})});
      post.flush({ok:true});
      http.expectOne(r=>r.url.endsWith('/overview')).flush(view);
      f.destroy(); http.verify();
    });

    it('keeps suggestions separate from ongoing onboarding searches, mobile=' + mobile, () => {
      const {f,http,overview,view} = setup(true);
      f.componentRef.setInput('mobile',mobile);
      const onboarding = {key:'session',business:'123',startDate:'2026-10-01',endDate:'2026-12-27',
        state:'running',saving:false,acknowledged:false};
      overview.flush({...view,onboarding});
      f.detectChanges();
      http.expectOne(r=>r.params.get('period')==='intro').flush({...view,onboarding,
        mailRun:{ids:['server'],active:true,scanning:true,documents:[]},businessCount:2,missing:2,linked:0,
        rows:[{...view.rows[0],transactionId:41,recommendations:[suggestion]},
          {...view.rows[0],id:'second',transactionId:42}]});
      f.detectChanges();
      const root:HTMLElement=f.nativeElement;
      expect(root.querySelector('app-onboarding-ai-stack')).not.toBeNull();
      expect(root.querySelector('.recommendation-badge')).not.toBeNull();
      expect(f.componentInstance.pendingCount()).toBe(1);
      expect(f.componentInstance.missingCount()).toBe(1);
      expect(root.querySelector('.notice.completion, .missing-line')).toBeNull();
      expect(root.textContent).toContain('בחיפוש');
      f.destroy();
    });
  }

  for (const mobile of [false,true]) {
    it('allows choosing and accepting during a real four-second poll, mobile='+mobile, fakeAsync(()=>{
      const {home,root,click,http,f,view,collection}=suggestions(mobile);
      collection.mailActive.set(true);
      f.detectChanges();
      tick(4000);
      const poll=http.expectOne(r=>r.url.endsWith('/overview'));
      f.detectChanges();
      expect(root.querySelector<HTMLButtonElement>('.recommendation-badge button').disabled).toBeFalse();
      click('.recommendation-badge button');
      expect(home.reviewing()?.doc.documentId).toBe(1234);
      expect(Array.from(root.querySelectorAll<HTMLButtonElement>('.recommendation-review button')).every(b=>!b.disabled)).toBeTrue();
      click('.recommendation-review .evidence-actions:first-child app-p-button:nth-child(2) button');
      expect(home.reviewing()?.doc.documentId).toBe(1235);
      click('.recommendation-review .evidence-actions:last-child app-p-button:first-child button');
      expect(poll.cancelled).toBeTrue();
      home.decide('accept');
      const write=http.expectOne(r=>r.url.endsWith('/recommendation'));
      expect(write.request.body).toEqual({businessNumber:'123',transactionId:41,documentId:1235,token:'second',decision:'accept'});
      expect(root.querySelector<HTMLButtonElement>('.recommendation-badge button').disabled).toBeTrue();
      tick(4000);
      http.expectNone(r=>r.url.endsWith('/overview'));
      write.flush({ok:true});
      http.expectOne(r=>r.url.endsWith('/overview')).flush(view);
      expect(home.reviewing()).toBeNull();
      f.destroy();
      http.verify();
    }));
  }

  for (const mobile of [false,true]) {
    it('filters the period from both the bar and the legend, mobile='+mobile,()=>{
      const {home,root,click,http,f}=suggestions(mobile);
      const first=home.data().rows[0];
      home.data.update(d=>({...d,businessCount:6,rejected:1,notRequired:1,
        rows:[...d.rows,{...first,id:'f',transactionId:45,evidence:'rejected',recommendations:[]},
          {...first,id:'g',transactionId:46,evidence:'not-required',recommendations:[]}],
        documents:[{id:77,name:'standalone',standaloneExpense:true,date:'2026-11-11'} as any]}));
      f.detectChanges();
      expect(root.querySelector('.evidence-summary')).toBeNull();
      expect(home.filters().length).toBe(7);
      expect(home.missingRows().map(row=>row.transactionId)).toEqual([42]);
      expect(root.querySelector('.recommendation-badge').textContent).toContain('נמצאו 2 התאמות');
      if (mobile) expect(root.querySelector('[role=tooltip]')).toBeNull();
      else expect(root.querySelector('[role=tooltip]').textContent).toContain('13 ימים');
      const targets={linked:[43,44],recommended:[41],missing:[42],rejected:[45],'not-required':[46]};
      for (const group of ['.progress','.legend']) {
        for (const [key,ids] of Object.entries(targets)) {
          home.tab.set('docs'); home.search('no results'); home.chooseAccount(999);
          home.limit.set(80); f.detectChanges();
          const selector=group+' [data-evidence="'+key+'"] button';
          const button=root.querySelector<HTMLButtonElement>(selector);
          expect(button.getBoundingClientRect().width).toBeGreaterThan(0);
          if(group==='.progress') expect(button.getAttribute('aria-label')).toContain(String(ids.length));
          click(selector);
          expect(home.visible().map(row=>row.transactionId)).withContext(key).toEqual(ids);
          expect(home.tab()).toBe('tx');
          expect(home.limit()).toBe(20);
          expect(home.query()).toBe('');
          expect(home.accountId()).toBeNull();
        }
      }
      if (mobile) {
        click('.transaction-filters app-menu-button button');
        document.querySelector<HTMLButtonElement>('.menu-popup [role=menuitem]').click();
        f.detectChanges();
      } else {
        click('.transaction-filters .segmented-option-wrapper:nth-child(2) button');
        expect(home.filter()).toBe('business');
        click('.transaction-filters .segmented-option-wrapper:first-child button');
      }
      expect(home.filter()).toBe('all');
      expect(home.visible().length).toBe(7);
      f.destroy();http.verify();
    });
  }

  it('keeps the chosen candidate and rejection reason on a failed poll and rejects a stale submit',fakeAsync(()=>{
    const {home,click,http,f,collection,view,root}=suggestions();
    collection.mailActive.set(true);
    click('.recommendation-badge button');
    tick(4000);
    const failed=http.expectOne(r=>r.url.endsWith('/overview'));
    click('.recommendation-review .evidence-actions:last-child app-p-button:nth-child(2) button');
    home.dismissForm.setValue({reason:'supplier',note:'ספק אחר'});
    failed.flush({}, {status:503,statusText:'Unavailable'});
    tick(4000);
    const poll=http.expectOne(r=>r.url.endsWith('/overview'));
    f.detectChanges();
    expect(root.querySelector<HTMLButtonElement>('.confirm-dismiss button').disabled).toBeFalse();
    click('.confirm-dismiss button');
    expect(poll.cancelled).toBeTrue();
    const post=http.expectOne(r=>r.url.endsWith('/recommendation'));
    expect(post.request.body).toEqual({businessNumber:'123',transactionId:41,documentId:1234,
      token:'first',decision:'dismiss',reason:'supplier',note:'ספק אחר'});
    post.flush({}, {status:409,statusText:'Conflict'});
    expect(home.reviewing()).toBeNull();
    http.expectOne(r=>r.url.endsWith('/overview')).flush(view);
    expect(home.error()).toContain('ההתאמה השתנתה');
    f.destroy();http.verify();
  }));

  it('replaces a stale open recommendation with no selection when the transaction is linked elsewhere',fakeAsync(()=>{
    const {home,click,http,f,collection}=suggestions();
    collection.mailActive.set(true);
    click('.recommendation-badge button');
    tick(4000);
    const snapshot=home.data();
    http.expectOne(r=>r.url.endsWith('/overview')).flush({...snapshot,rows:[
      {...snapshot.rows[0],evidence:'linked',documentId:777, recommendations:[]}]});
    f.detectChanges();
    expect(home.reviewing()).toBeNull();
    home.decide('accept');
    http.expectNone(r=>r.method==='POST');
    f.destroy();http.verify();
  }));

  it('keeps the exact selected token through a reorder and closes on replacement',fakeAsync(()=>{
    const {home,click,http,f,collection}=suggestions();
    const snapshot=home.data();
    const row=snapshot.rows[0];
    collection.mailActive.set(true); f.detectChanges();
    click('.recommendation-badge button');
    click('.recommendation-review .evidence-actions:first-child app-p-button:nth-child(2) button');
    tick(4000);
    http.expectOne(r=>r.url.endsWith('/overview')).flush({...snapshot,
      rows:[{...row,recommendations:[...row.recommendations].reverse()}]});
    f.detectChanges();
    expect(home.reviewing()?.doc.token).toBe('second');
    tick(4000);
    home.decide('dismiss');
    home.dismissForm.patchValue({reason:'date'});
    http.expectOne(r=>r.url.endsWith('/overview')).flush({...snapshot,
      rows:[{...row,recommendations:[suggestion,{...row.recommendations[1],token:'changed'}]}]});
    f.detectChanges();
    expect(home.reviewing()).toBeNull();
    expect(home.dismissing()).toBeFalse();
    expect(home.error()).toContain('ההתאמה השתנתה');
    home.decide('accept'); home.decide('dismiss');
    http.expectNone(r=>r.method==='POST');
    f.destroy();http.verify();
  }));

  it('blocks decisions on foreground loads and after conflict until refreshed',()=>{
    const {home,click,http,f,root,view}=suggestions();
    click('.recommendation-badge button');
    home.reload();f.detectChanges();
    expect(root.querySelector<HTMLButtonElement>('.recommendation-badge button').disabled).toBeTrue();
    home.decide('accept');http.expectNone(r=>r.method==='POST');
    http.expectOne(r=>r.url.endsWith('/overview')).flush(home.data());
    home.decide('accept');
    http.expectOne(r=>r.url.endsWith('/recommendation')).flush({}, {status:409,statusText:'Conflict'});
    f.detectChanges();
    expect(root.querySelector<HTMLButtonElement>('.recommendation-badge button').disabled).toBeTrue();
    home.openRecommendation(home.data().rows[0]);home.decide('accept');
    http.expectOne(r=>r.url.endsWith('/overview')).flush(view);
    expect(home.reviewing()).toBeNull();
    f.destroy();http.verify();
  });

  for (const mobile of [false, true]) {
    it('compares ranked documents and posts only the chosen pair once on '+(mobile?'mobile':'desktop'), () => {
      const {home,root,click,http,f,view} = suggestions(mobile);
      click('.recommendation-badge button');
      expect(home.detail()).toBeNull();
      expect(home.reviewing().doc.documentId).toBe(1234);
      expect(root.querySelector('.recommendation-review').textContent).toContain('28.10.2026');
      click('.recommendation-review .evidence-actions:first-child app-p-button:nth-child(2) button');
      expect(home.reviewing().doc.documentId).toBe(1235);
      const decision = mobile ? 'dismiss' : 'accept';
      click('.recommendation-review .evidence-actions:last-child app-p-button:nth-child('+(mobile?2:1)+') button');
      if (mobile) {
        http.expectNone(r=>r.url.endsWith('/recommendation'));
        home.dismissForm.setValue({reason:'date',note:'  תאריך שגוי  '});
        click('.confirm-dismiss button');
      }
      home.decide(decision);
      const req = http.expectOne(r=>r.url.endsWith('/home-beta/recommendation'));
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual({businessNumber:'123',transactionId:41,documentId:1235,token:'second',decision,...(mobile?{reason:'date',note:'תאריך שגוי'}:{})});
      req.flush({ok:true});
      expect(home.reviewing()).toBeNull();
      http.expectOne(r=>r.url.endsWith('/overview')).flush(view);
      f.destroy();
      http.verify();
    });
  }

  it('uses server capability for private linking and upload without a transaction record', () => {
    const {f,http,overview,view} = setup(true);
    const home=f.componentInstance;
    const row={...view.rows[0],kind:'private',transactionId:null,canAttachDocument:true,evidence:'not-required'};
    const doc={id:53,amount:118,currency:'ILS',date:row.date,linkable:true,type:'receipt',name:'קבלה'};
    const snapshot={...view,rows:[row],documents:[doc]};
    overview.flush(snapshot);f.detectChanges();
    const payment=home.data().rows[0];
    home.openPayment(payment); f.detectChanges();
    expect(f.nativeElement.textContent).toContain('שיוך מסמך קיים');
    home.startComparison();home.linkDocuments(payment);
    const link=http.expectOne(r=>r.url.endsWith('/link'));
    expect(link.request.body).toEqual(jasmine.objectContaining({id:row.id,documentIds:[53]}));
    link.flush({ok:true});
    http.expectOne(r=>r.url.endsWith('/overview')).flush(snapshot);
    const input = {files:[new File(['test'],'receipt.pdf')]} as unknown as HTMLInputElement;
    home.attach(input,{...payment,canAttachDocument:false});
    http.expectNone(r=>r.url.endsWith('/evidence/0'));
    home.attach(input,payment);
    const post=http.expectOne(r=>r.url.endsWith('/evidence/0'));
    expect(post.request.body.get('externalTransactionId')).toBe(row.id);
    post.flush({ok:true});
    http.expectOne(r=>r.url.endsWith('/overview')).flush(view);
    f.destroy();http.verify();
  });

  it('requires dismissal feedback, cancels and clears it when selecting another document',()=>{
    const {home,root,click,http,f,view}=suggestions();
    const badge = root.querySelector<HTMLElement>('.recommendation-badge');
    expect(getComputedStyle(badge).backgroundColor).toBe('rgb(241, 234, 255)');
    expect(getComputedStyle(badge,'::before').backgroundColor).toBe('rgb(124, 58, 237)');
    expect(getComputedStyle(badge.querySelector('button')).color).toBe('rgb(89, 34, 163)');
    click('.recommendation-badge button');
    const reject='.recommendation-review .evidence-actions:last-child app-p-button:nth-child(2) button';
    click(reject);
    expect(root.querySelector<HTMLButtonElement>('.confirm-dismiss button').disabled).toBeFalse();
    click('.confirm-dismiss button');
    expect(root.textContent).toContain('יש לבחור סיבה לדחיית ההמלצה');
    home.dismissForm.setValue({reason:'amount',note:'x'.repeat(501)});
    click('.confirm-dismiss button');
    http.expectNone(r=>r.url.endsWith('/recommendation'));
    click('.cancel-dismiss button');
    expect(home.dismissForm.controls.reason.value).toBeNull();
    click(reject);
    home.dismissForm.setValue({reason:'supplier',note:'לא להעביר למסמך אחר'});
    click('.recommendation-review .evidence-actions:first-child app-p-button:nth-child(2) button');
    expect(home.dismissing()).toBeFalse();
    expect(home.dismissForm.controls.note.value).toBe('');
    click(reject);
    home.dismissForm.controls.reason.setValue('other');
    click('.confirm-dismiss button');
    const post=http.expectOne(r=>r.url.endsWith('/recommendation'));
    expect(post.request.body).toEqual({businessNumber:'123',transactionId:41,documentId:1235,
      token:'second',decision:'dismiss',reason:'other'});
    post.flush({ok:true});
    http.expectOne(r=>r.url.endsWith('/overview')).flush(view);
    f.destroy();
    http.verify();
  });

  it('retains a recommendation on close, allows manual search and invalidates on a business switch', () => {
    const {home,click,http,f,view} = suggestions();
    click('.recommendation-badge button');
    home.closeRecommendation();
    expect(home.pendingCount()).toBe(1);
    click('.recommendation-badge button');
    home.searchInstead();
    expect(home.selecting()).toBeTrue();
    expect(home.detail().transactionId).toBe(41);
    home.closeDetail();
    click('.recommendation-badge button');
    home.selected.set('456');
    f.detectChanges();
    expect(home.reviewing()).toBeNull();
    home.decide('accept');
    http.expectOne(r=>r.url.endsWith('/overview') && r.params.get('business')==='456').flush(view);
    f.destroy();
    http.verify();
  });

  it('keeps the touch action above the mobile details overlay and reveals the desktop tooltip on focus', () => {
    const {root, f, http} = suggestions(true);
    root.style.width='320px';
    const badge = root.querySelector<HTMLElement>('.recommendation-badge');
    const button = badge.querySelector('button');
    // Karma shares a page with the runner, whose body may not scroll.
    Object.assign(root.style, {position:'fixed', top:'0', left:'0', zIndex:'99999'});
    root.style.top = (80 - button.getBoundingClientRect().top)+'px';
    const rect = button.getBoundingClientRect();
    expect(rect.width).toBeGreaterThan(0);
    const hit = document.elementFromPoint(rect.left+rect.width/2, rect.top+rect.height/2);
    expect(button.contains(hit)).withContext(JSON.stringify([rect,hit?.outerHTML.slice(0,180)])).toBeTrue();
    expect(badge.scrollWidth).toBeLessThanOrEqual(badge.clientWidth + 1);
    root.style.width='1000px';
    f.componentRef.setInput('mobile',false);
    f.detectChanges();
    const tip = root.querySelector<HTMLElement>('.recommendation-tip');
    expect(getComputedStyle(tip).display).toBe('none');
    root.querySelector<HTMLButtonElement>('.recommendation-badge button').focus();
    expect(getComputedStyle(tip).display).toBe('block');
    f.destroy();
    http.verify();
  });

  it('previews a document outside the visible period and refuses a stale click as the period changes', () => {
    const {click,home,http,f} = suggestions();
    click('.recommendation-badge button');
    click('.recommendation-review > app-p-button button');
    http.expectOne(r=>r.url.endsWith('/extracted/1234/file')).flush(new Blob(['test'],{type:'application/pdf'}));
    home.closeDocumentPreview();
    expect(home.reviewing().doc.documentId).toBe(1234);
    home.period.set(periodFor(new Date(2023,1,1)));
    home.decide('accept');
    expect(home.reviewing()).toBeNull();
    f.destroy();
    http.verify();
  });

  it('refreshes a stale recommendation without automatically retrying the decision', () => {
    const {home,click,http,f,view} = suggestions();
    click('.recommendation-badge button');
    home.decide('accept');
    http.expectOne(r=>r.url.endsWith('/recommendation')).flush({}, {status:409,statusText:'Conflict'});
    expect(home.reviewing()).toBeNull();
    http.expectOne(r=>r.url.endsWith('/overview')).flush(view);
    expect(home.pendingCount()).toBe(0);
    f.destroy();
    http.verify();
  });

  it('reruns matching through the icon beside the last sync time and refreshes the overview in place', () => {
    const { f, http, overview, view } = setup();
    const lastSync = '2026-12-25T08:15:00Z';
    overview.flush({ ...view, lastSync, syncStatus: 'partial_success' });
    f.detectChanges();
    const root = f.nativeElement as HTMLElement;
    const button = root.querySelector<HTMLButtonElement>('.rematch button')!;
    const metrics = root.querySelector<HTMLElement>('.metrics')!;
    expect(button.getAttribute('aria-label')).toBe('בדיקה חוזרת של התאמות');
    const time = root.querySelector<HTMLTimeElement>('.last-sync time')!;
    const icon = button.querySelector<HTMLElement>('.pi-sync')!;
    expect(getComputedStyle(icon).fontSize).toBe('13px');
    expect(time.dateTime).toBe(lastSync);
    expect(time.textContent).toMatch(/25\.12\.2026 \d{2}:\d{2}/);
    expect(root.textContent).toContain('הסנכרון לא הושלם');
    for (const width of [320, 1000]) {
      metrics.style.width = width + 'px';
      const bounds = button.getBoundingClientRect();
      expect(bounds.width).toBe(20);
      expect(bounds.height).toBe(20);
      expect(getComputedStyle(button).borderTopWidth).toBe('0px');
      expect(bounds.left).toBeGreaterThanOrEqual(time.getBoundingClientRect().right);
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
    }

    button.click();
    f.detectChanges();
    expect(button.disabled).toBeTrue();
    button.click();
    const request = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/rematch'));
    expect(request.request.body).toEqual({ business: '123' });
    request.flush({ paired: 2 });
    http.expectOne(r => r.url.endsWith('/overview')).flush({ ...view, linked: 2 });
    f.detectChanges();
    expect(root.textContent).toContain('נמצאו 2 התאמות חדשות.');
    expect(button.disabled).toBeFalse();
    http.verify();
  });

  it('reports matching errors and allows retry by the account owner', () => {
    const { f, http, overview, view } = setup();
    overview.flush(view);
    f.detectChanges();
    const root = f.nativeElement as HTMLElement;
    const button = root.querySelector<HTMLButtonElement>('.rematch button')!;
    expect(root.querySelector('.last-sync small')?.textContent).toContain('טרם נרשם זמן סנכרון');
    button.click();
    http.expectOne(r => r.url.endsWith('/rematch')).flush(null, { status: 500, statusText: 'Failed' });
    f.detectChanges();
    expect(root.textContent).toContain('בדיקת ההתאמות לא הושלמה');
    expect(button.disabled).toBeFalse();

    button.click();
    http.expectOne(r => r.url.endsWith('/rematch')).flush({ paired: 0 });
    http.expectOne(r => r.url.endsWith('/overview')).flush(view);
    f.detectChanges();
    expect(root.textContent).toContain('לא נמצאו התאמות חדשות.');

    f.componentRef.setInput('canConnect', false);
    f.detectChanges();
    expect(root.querySelector('.rematch')).toBeNull();
    expect(f.componentInstance.data()).toBeNull();
    http.expectOne(r => r.url.endsWith('/overview')).flush(view);
    f.componentInstance.rematch();
    http.expectNone(r => r.url.endsWith('/rematch'));
    http.verify();
  });

  it('shows private document status on desktop and mobile in All and Private without changing filters', () => {
    const { f, http, overview, view } = setup();
    const privateRow = { ...view.rows[1], evidence: 'missing', subCategory: 'פנאי' };
    overview.flush({ ...view, rows: [view.rows[0], privateRow,
      { ...privateRow, id: 'c', documentId: 7, evidence: 'linked' },
      { ...privateRow, id: 'd', documentIds: [8], evidence: 'linked' }] });
    const home = f.componentInstance;
    for (const mobile of [false, true]) {
      f.componentRef.setInput('mobile', mobile);
      for (const filter of ['all', 'private'] as const) {
        home.select(filter);
        f.detectChanges();
        const payments = Array.from((f.nativeElement as HTMLElement).querySelectorAll('.payment'));
        if (filter === 'all') expect(payments.shift().textContent).toContain(mobile ? 'ללא מסמך' : 'חסר מסמך');
        expect(payments.length).toBe(3);
        expect(payments[0].textContent).toContain('לא נדרש מסמך');
        expect(payments[0].textContent).not.toContain('חסר מסמך');
        expect(payments[0].textContent).toContain('פנאי');
        for (const row of payments.slice(1)) expect(row.textContent).toContain('יש מסמך');
        expect(home.filters().find(option => option.value === 'missing').count).toBe(1);
        expect(home.data().rows[1].evidence).toBe('missing');
      }
    }
    home.select('missing');
    expect(home.visible().map(row => row.id)).toEqual(['a']);
    http.verify();
  });

  it('cancels stale dashboard responses on business and owner switches', () => {
    const { f, http, overview, view } = setup(true);
    f.componentInstance.selected.set('456');
    f.detectChanges();
    expect(overview.cancelled).toBeTrue();
    const second = http.expectOne(r => r.url.endsWith('/overview') && r.params.get('business') === '456');
    f.componentRef.setInput('owner', 'other');
    f.detectChanges();
    expect(second.cancelled).toBeTrue();
    expect(f.nativeElement.querySelector('.invitation')).toBeNull();
    http.expectOne(r => r.url.endsWith('/overview')).flush(view);
    f.detectChanges();
    expect(f.nativeElement.querySelector('.invitation')).toBeNull();
    http.verify();
  });

  it('renders the no-document-required badge for income and fees', () => {
    const { f, http, overview, view } = setup();
    overview.flush({ ...view, missing: 0, notRequired: 1, rows: [
      { ...view.rows[0], evidence: 'not-required' },
      { ...view.rows[0], id: 'income', kind: 'income', amount: 334, evidence: 'not-required' },
    ] });
    f.detectChanges();
    const badges = (f.nativeElement as HTMLElement).querySelectorAll('.payment .not-required');
    expect(badges.length).toBe(2);
    expect(badges[0].textContent).toContain('לא נדרש מסמך');
    expect(getComputedStyle(badges[0]).backgroundColor).toBe('rgb(225, 239, 255)');
    http.verify();
  });

  it('shows disabled fields and evidence actions for a reported payment', () => {
    const { f, http, overview, view } = setup();
    const row = { ...view.rows[0], transactionId: 17, billId: 4, editable: false, evidence: 'linked',
      documentIds: [9], category: 'ציוד', subCategory: 'מחשוב', taxPercent: 75, readOnlyReason: 'reported' };
    overview.flush({ ...view, rows: [row], missing: 0, linked: 1,
      documents: [{ id: 9, name: 'אסמכתא', type: 'receipt', status: 'attached', hasFile: true }] });
    f.detectChanges();
    const root = f.nativeElement as HTMLElement;
    expect(root.textContent).toContain('יש מסמך');
    f.componentInstance.openPayment(row as any);
    f.detectChanges();
    expect(root.textContent).toContain('התנועה כבר דווחה');
    expect(root.textContent).toContain('אסמכתא');
    expect(root.textContent).toContain('צילום או העלאת מסמך');
    expect(root.textContent).toContain('שיוך מסמך קיים');
    const fields = root.querySelectorAll<HTMLInputElement>('.payment-readonly input');
    expect(Array.from(fields).every(field => field.disabled)).toBeTrue();
    expect(Array.from(fields).map(field => field.value)).toContain('מחשוב');
    expect(Array.from(fields).map(field => field.value)).toContain('75%');
    expect(root.querySelector('app-home-classification')).toBeNull();
    const grid = root.querySelector<HTMLElement>('.payment-readonly')!;
    for (const width of [280, 510]) {
      grid.style.width = width + 'px';
      expect(grid.getBoundingClientRect().height).toBeGreaterThan(0);
      expect(grid.scrollWidth).toBeLessThanOrEqual(grid.clientWidth + 1);
    }
    http.verify();
  });

  it('uses the webinar settings instead of a live bank enrollment link', () => {
    const page: any = Object.create(MyAccountPage.prototype);
    page.userData = {firebaseId:'onboarding-demo-exempt-v1'};
    page.router = {navigateByUrl:jasmine.createSpy('navigate')};
    page.connectToOpenBanking();
    expect(page.router.navigateByUrl).toHaveBeenCalledOnceWith('/settings?section=banking');
    expect(page.checkNewHomeCache()).toBeUndefined();
  });

  for (const profile of ['exempt','licensed']) {
    it('uses the shared receipt stack, save hold and close icon for ' + profile + ' demo', fakeAsync(() => {
      const {f, http, overview, view, collection} = setup(false,profile.toUpperCase(),true);
      overview.flush(view);
      const uid = 'onboarding-demo-' + profile + '-v1';
      spyOn(TestBed.inject(MyAgentService),'context').and.returnValue(uid);
      spyOn(TestBed.inject(MyAgentService),'onboardingContext').and.returnValue(uid);
      f.componentRef.setInput('owner',uid);
      f.componentRef.setInput('mobile',profile === 'exempt');
      collection.savingForHome.set({owner:uid,business:'123'});
      collection.mailActive.set(true);
      f.detectChanges();
      const home = f.componentInstance, root = f.nativeElement as HTMLElement;
      expect(root.querySelector('app-onboarding-ai-stack')?.textContent).toContain('סורק את המייל שלך');
      const session = {key:'mail',business:'123',state:'running',saving:false,acknowledged:false,
        startDate:'2026-09-01',endDate:'2026-11-30'};
      const read = () => http.expectOne(r => r.url.endsWith('/overview'));
      read().flush({...view,onboarding:session,initialMonth:'2026-12'});
      f.detectChanges();
      expect(home.period().key).toBe('intro');
      const receipt = {key:'d',id:null,name:'בית דפוס',amount:118,currency:'ILS',state:'processing',stage:'analyzing'};
      const first = {...view,onboarding:session,mailRun:{ids:['mail'],active:true,scanning:true,documents:[receipt]}};
      read().flush(first);
      f.detectChanges();
      expect(root.querySelector('app-onboarding-ai-stack')?.textContent).toContain('בית דפוס');
      expect(root.querySelector('.hero, .mail-import, app-continuation')).toBeNull();
      collection.jobs.set([{demoAttemptId:'mail',kind:'mail',key:'m',label:'Gmail',startedAt:'now',state:'running',
        progress:{completed:8,total:40,matched:1,review:7}}]);
      f.detectChanges();
      const next = {...first,rows:[{...view.rows[0],documentId:17,documentIds:[17]},view.rows[1]],
        mailRun:{...first.mailRun,documents:[{...receipt,id:17,state:'matched'}]}};
      read().flush(next);
      f.detectChanges();
      expect(root.querySelector('app-onboarding-ai-stack')?.textContent).toContain('המסמך הותאם לתנועה');
      expect(home.freshMatches().has(17)).toBeTrue();
      expect(root.querySelector('.party i')).not.toBeNull();
      collection.savingForHome.set(null);
      f.detectChanges();
      read().flush({...next,onboarding:{...session,state:'completed'},mailRun:{...next.mailRun,active:false}});
      f.detectChanges();
      expect(root.querySelector('app-onboarding-ai-stack')?.textContent).toContain('הסתיימה בהצלחה');
      expect(home.holdSummary()).toBeFalse();
      expect(root.querySelectorAll('app-onboarding-ai-stack button').length).toBe(1);
      root.querySelector<HTMLButtonElement>('.close-panel button').click();
      f.detectChanges();
      expect(root.querySelector('app-onboarding-ai-stack')).toBeNull();
      expect(root.textContent).not.toContain('סיכום תקופת ההיכרות');
      const ack = http.expectOne(r=>r.url.endsWith('/onboarding/acknowledge'));
      expect(ack.request.body).toEqual({business:'123',key:'mail'});
      ack.flush({ok:true});
      f.destroy();
    }));
  }

  it('renders demo mail batch counts and progress without a review button', () => {
    const {f, http, overview, view, collection} = setup();
    overview.flush(view);
    spyOn(TestBed.inject(GenericService), 'businesses').and.returnValue([
      {businessName:'תמר — אדריכלות (הדגמה)', businessNumber:'123'} as any,
    ]);
    const uid='onboarding-demo-licensed-v1';
    spyOn(TestBed.inject(MyAgentService), 'context').and.returnValue(uid);
    spyOn(TestBed.inject(MyAgentService), 'onboardingContext').and.returnValue(uid);
    f.componentRef.setInput('owner',uid);
    collection.jobs.set([{key:'mail:m',kind:'mail',demoAttemptId:'m',state:'running',label:'Gmail',startedAt:'now',
      progress:{completed:12,total:30,matched:10,review:2}}]);
    collection.mailActive.set(true);
    f.detectChanges();
    http.expectOne(r=>r.url.endsWith('/overview')).flush(view);
    f.detectChanges();
    expect(f.nativeElement.querySelector('.mail-import-status').textContent).toContain('12 מתוך 30');
    expect(f.nativeElement.textContent).toContain('תמר — אדריכלות');
    expect(f.nativeElement.textContent).not.toContain('(הדגמה)');
    const progress = f.nativeElement.querySelector('.mail-import progress') as HTMLProgressElement;
    expect(progress.value).toBe(12);
    expect(progress.max).toBe(30);
    expect(f.nativeElement.querySelector('.mail-import button')).toBeNull();
    f.destroy();
  });

  for (const phase of ['WAITING', 'DELAYED', 'STOPPING', 'STOPPED', 'CANCELLED'] as const) {
    it('shows the expected mail banner for ' + phase, () => {
      const {f,http,overview,view,collection}=setup();
      const terminal=['STOPPED','CANCELLED'].includes(phase);
      collection.jobs.set([{key:'mail:7',kind:'mail',label:'Gmail',state:terminal?'failed':'pending',runId:'run',startedAt:'2026-12-24T00:00:00Z',mailActivity:{phase,lastProgressAt:'2026-12-24T00:00:00Z',idleSeconds:60,canRetry:terminal,canCancel:true}}]);
      collection.mailActive.set(!terminal);overview.flush({...view,mailRun:{ids:['run'],active:true,attention:false,documents:[]}});
      f.detectChanges();
      expect(f.nativeElement.querySelector('.mail-import-status')).not.toBeNull();
      expect(!!f.nativeElement.querySelector('.mail-spinner')).toBe(!terminal);
      expect(f.nativeElement.querySelector('.mail-import')?.textContent.trim()).toBe(
        terminal ? 'החיפוש נעצר. נא לפנות לתמיכה.' : 'מחפשים מסמכים במייל',
      );
      expect(f.nativeElement.querySelector('.mail-import button')).toBeNull();
      f.destroy();
    });
  }
  it('distinguishes checking for existing work from starting a new pull', () => {
    const {f,collection}=fixture();
    collection.awaitingMailRun.set(true);
    f.detectChanges();
    expect(f.nativeElement.querySelector('.mail-import-status')?.textContent).toContain('בודקים את מצב המשיכה מהמייל');
    expect(f.nativeElement.textContent).not.toContain('מחפשים מסמכים במייל');
    f.destroy();
  });
  for (const quick of [true, false]) {
    it('restores a regular AI owner with ' + (quick ? 'an already finished scan' : 'a long scan and a second visit'), fakeAsync(() => {
      const entitled = signal(quick);
      const {f, http, overview, view} = setup(false, 'LICENSED', true, entitled);
      const session = {key:'regular-run', business:'123', startDate:'2026-10-01', endDate:'2026-12-31',
        state:'running', saving:false, acknowledged:false};
      const running = {...view, onboarding:session, mailRun:{ids:['run'], active:true, scanning:true, documents:[]}};
      const done = {...view, onboarding:{...session, state:'completed'}, mailRun:{ids:['run'], active:false, documents:[]}};
      const intro = () => http.expectOne(r => r.url.endsWith('/overview') && r.params.get('period') === 'intro');
      const panel = () => page.nativeElement.querySelector('app-onboarding-ai-stack');
      let page = f;
      overview.flush(quick ? done : running);
      page.detectChanges();
      if (!quick) {
        expect(panel()).toBeNull();
        expect(page.componentInstance.introPeriod()).toBeNull();
        entitled.set(true);
        page.detectChanges();
        http.expectOne(r => r.url.endsWith('/overview')).flush(running);
        page.detectChanges();
        intro().flush(running);
        page.detectChanges();
        expect(panel()).not.toBeNull();
        tick(4000);
        intro().flush(running);
        page.detectChanges();
        page.destroy();
        http.expectNone(r => r.method !== 'GET');
        tick(45 * 60 * 1000);
        http.expectNone(r => r.url.endsWith('/overview'));
        page = TestBed.createComponent(HomeBetaComponent);
        page.componentRef.setInput('owner', 'regular');
        page.componentRef.setInput('bankConnected', true);
        page.detectChanges();
        http.expectOne(r => r.url.endsWith('/overview')).flush(running);
        page.detectChanges();
        intro().flush(running);
        page.detectChanges();
        expect(panel()).not.toBeNull();
        tick(4000);
      }
      intro().flush(done);
      page.detectChanges();
      if (!quick) {
        // The terminal server snapshot includes the final results. Avoid a duplicate fetch.
        expect(page.componentInstance.data()?.onboarding?.state).toBe("completed");
        http.expectNone(r => r.url.endsWith("/overview"));
        tick(8000);
        http.expectNone(r => r.url.endsWith('/overview'));
      }
      expect(page.componentInstance.period().key).toBe('intro');
      expect(page.componentInstance.introPeriod()?.label).toContain('01.10.2026');
      expect(panel()?.textContent).toContain('הסתיימה בהצלחה');
      page.destroy();
      http.expectOne(r => r.url.endsWith('/onboarding/acknowledge')).flush({ok:true});
      http.verify();
    }));
  }

  it('resumes the server session on another device and releases the summary only on a saved snapshot', fakeAsync(() => {
    const { f, http, overview, view } = setup();
    const session = {key:'session',business:'123',startDate:'2026-10-01',endDate:'2026-12-27',
      state:'running',saving:true,acknowledged:false};
    const home = f.componentInstance;
    const root: HTMLElement = f.nativeElement;
    overview.flush({...view,onboarding:session});
    f.detectChanges();
    expect(home.period().key).toBe('intro');
    expect(home.introPeriod()?.label).toContain('01.10.2026');
    const active = {...view,onboarding:session,mailRun:{ids:['server'],active:true,scanning:true,documents:[]}};
    http.expectOne(r=>r.params.get('period')==='intro').flush(active);
    f.detectChanges();
    expect(root.querySelector('app-onboarding-ai-stack')).not.toBeNull();
    expect(root.querySelector('.hero')).toBeNull();
    expect(root.querySelector('app-continuation')).toBeNull();
    tick(4000);
    const terminal = {...active,onboarding:{...session,state:'completed',saving:false},
      rows:[{...view.rows[0],documentId:17},view.rows[1]],
      mailRun:{ids:['server'],active:false,scanning:false,documents:[
        {key:'17:0',id:17,state:'matched',name:'ספק'},
        {key:'18:0',importId:18,id:null,state:'attention',name:'קובץ לבדיקה',hasFile:true}
      ]}};
    http.expectOne(r=>r.params.get('period')==='intro').flush(terminal);
    f.detectChanges();
    http.expectNone(r=>r.url.endsWith('/overview'));
    expect(root.querySelector('.hero')).not.toBeNull();
    expect(root.querySelector('app-onboarding-ai-stack')?.textContent).toContain('הסתיימה בהצלחה');
    expect(root.querySelector('.new-match')).not.toBeNull();
    expect(root.querySelectorAll('app-onboarding-ai-stack button').length).toBe(1);
    (home as any).readIntro({...terminal,onboarding:{...terminal.onboarding,acknowledged:true}});
    f.detectChanges();
    expect(root.querySelector('app-onboarding-ai-stack')).not.toBeNull();
    root.querySelector<HTMLButtonElement>('.close-panel button').click();
    f.detectChanges();
    expect(root.querySelector('app-onboarding-ai-stack')).toBeNull();
    expect(root.textContent).not.toContain('סיכום תקופת ההיכרות');
    f.destroy();
  }));

  for (const state of ['running', 'completed']) {
    it('leaving Home only acknowledges a finished scan, state ' + state, () => {
      const {f,http,overview,view} = setup();
      const onboarding = {key:'leaving',business:'123',state,saving:false,acknowledged:false,
        startDate:'2026-10-01',endDate:'2026-12-27'};
      overview.flush({...view,onboarding});
      f.detectChanges();
      http.expectOne(r => r.params.get('period') === 'intro').flush({...view,onboarding,
        mailRun:{ids:['r'],active:state==='running',documents:[]}});
      f.detectChanges();
      expect(f.nativeElement.querySelector('app-onboarding-ai-stack')).not.toBeNull();
      f.destroy();
      if (state === 'completed') {
        const ack=http.expectOne(r=>r.url.endsWith('/onboarding/acknowledge'));
        expect(ack.request.body).toEqual({business:'123',key:'leaving'});
        ack.flush({ok:true});
      } else http.expectNone(r=>r.url.endsWith('/onboarding/acknowledge'));
    });
  }

  it('keeps the period available without reopening a dismissed panel on a later visit', () => {
    const {f,overview,view}=setup();
    overview.flush({...view,onboarding:{key:'done',business:'123',state:'completed',saving:false,
      startDate:'2026-10-01',endDate:'2026-12-27',acknowledged:true}});
    f.detectChanges();
    expect(f.componentInstance.period().key).not.toBe('intro');
    expect(f.componentInstance.introPeriod()?.label).toContain('תקופת ההיכרות');
    expect(f.nativeElement.querySelector('app-onboarding-ai-stack')).toBeNull();
    f.destroy();
  });

  it('shows only this onboarding run, including concurrent work and genuine matches', () => {
    const {f,http,overview,view,collection}=setup(true,'LICENSED',true);
    const root:HTMLElement=f.nativeElement;
    const job:SetupCollectionJob={kind:'mail',key:'mail:1',label:'Gmail',state:'running',runId:'now',
      startedAt:'2026-12-27T12:00:00Z',mailPhase:'searching'};
    collection.jobs.set([job]);
    collection.mailActive.set(true);
    const activity=TestBed.inject(AutomationActivityService);
    const stop=activity.connect('demo');
    http.expectOne(r=>r.url.endsWith('/automation-activity')).flush({events:[
      {id:3,business:'123',kind:'classify',state:'running',total:300,completed:0}
    ],questions:[]});
    f.detectChanges();
    expect(overview.cancelled).toBeTrue();
    expect(root.textContent).toContain('מחפשים חשבוניות וקבלות');
    expect(root.querySelector('.onboarding-progress dl')).toBeNull();
    http.expectOne(r=>r.params.get('mailRuns')==='now').flush({...view,mailRun:{
      ids:['now'],active:true,attention:false,documents:[
        {id:1,state:'matched'},{id:2,state:'unmatched'},{id:null,state:'processing'},{id:null,state:'attention'}
      ]}});
    f.detectChanges();
    const card=root.querySelector<HTMLElement>('.onboarding-progress')!;
    expect(Array.from(card.querySelectorAll('dd'),x=>x.textContent)).toEqual(['1','1','1','1']);
    expect(root.querySelector('app-work-activity')).toBeNull();
    expect(root.querySelector('.mail-import')).toBeNull();
    for(const width of [320,390,1024]) {
      root.style.width=width+'px';
      expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth+1);
    }
    f.componentInstance.selected.set('456');
    f.detectChanges();
    expect(root.querySelector('.onboarding-progress')).toBeNull();
    stop(); f.destroy();
  });

  it('withholds provisional totals and questions until the saved overview is read', () => {
    const {f,http,overview,view,collection}=setup(false,'LICENSED',true);
    overview.flush({...view,businessCount:0,total:0,rows:[]});
    collection.savingForHome.set({owner:'demo',business:'123'});
    f.detectChanges();
    const root:HTMLElement=f.nativeElement;
    expect(root.textContent).toContain('שומרים את סיווגי התנועות');
    expect(root.querySelector('.hero')).toBeNull();
    expect(root.querySelector('app-continuation')).toBeNull();
    http.expectOne(r=>r.url.endsWith('/overview')).flush({...view,businessCount:0,total:0,rows:[]});
    collection.savingForHome.set(null);
    f.detectChanges();
    expect(root.querySelector('.hero')).toBeNull();
    http.expectOne(r=>r.url.endsWith('/overview')).flush(view);
    f.detectChanges();
    expect(root.querySelector('.pending-summary')).toBeNull();
    expect(root.querySelector('.hero')).not.toBeNull();
    f.destroy();
  });

  it('separates a completed scan with files to review from an incomplete pull or stop', () => {
    const {f,overview,view,collection}=setup(false,'LICENSED',true);
    overview.flush(view);
    const job:SetupCollectionJob={kind:'mail',key:'mail:1',label:'Gmail',state:'partial',
      startedAt:'2026-12-27T12:00:00Z',reviewOnly:true};
    collection.jobs.set([job]); f.detectChanges();
    const text=()=>f.nativeElement.querySelector('.onboarding-progress').textContent;
    expect(text()).toContain('הסריקה הסתיימה בהצלחה');
    expect(text()).toContain('דורשים טיפול');
    collection.jobs.set([{...job,reviewOnly:false}]); f.detectChanges();
    expect(text()).toContain('הסתיים חלקית');
    collection.jobs.set([{...job,state:'failed'}]); f.detectChanges();
    expect(text()).toContain('החיפוש נעצר');
    f.destroy();
  });

  it('keeps mail progress visible when a concurrent activity notice was dismissed', () => {
    const {f,http,overview,view,collection}=setup();
    overview.flush(view);
    const activity=TestBed.inject(AutomationActivityService);
    const stop=activity.connect('demo');
    http.expectOne(r=>r.url.endsWith('/automation-activity')).flush({events:[
      {id:3,business:'123',kind:'match',state:'running',total:3,completed:0}
    ],questions:[]});
    collection.mailActive.set(true);
    f.detectChanges();
    const root:HTMLElement=f.nativeElement;
    expect(root.querySelector('app-work-activity')?.textContent).toContain('מחפשים מסמכים במייל');
    activity.dismissed.set(f.componentInstance.activityNotice()!.key);
    f.detectChanges();
    expect(root.querySelector('.mail-import-status')?.textContent).toContain('מחפשים מסמכים במייל');
    stop();
    f.destroy();
  });
  it('shows a fast import before the overview loads and never drops the result on stale IDs', () => {
    const {f,http,overview,view,collection}=setup();
    const job: SetupCollectionJob = {kind:'mail',key:'mail:7',label:'Gmail',state:'running',
      startedAt:'2026-12-25T09:00:00Z',runId:'new'};
    collection.jobs.set([job]);
    collection.mailActive.set(true);
    f.detectChanges();
    const root:HTMLElement=f.nativeElement;
    expect(root.querySelector('.mail-spinner')).not.toBeNull();
    expect(overview.cancelled).toBeTrue();
    const next=http.expectOne(r=>r.params.get('mailRuns')==='new');
    collection.jobs.set([{...job,state:'success'}]);
    collection.mailActive.set(false);
    f.detectChanges();
    expect(root.querySelector('.mail-import-status')?.textContent).toContain('הסתיים בהצלחה');
    expect(root.querySelector('.mail-spinner')).toBeNull();
    next.flush({...view,mailRun:{ids:['old'],active:true,documents:[]}});
    f.detectChanges();
    expect(root.querySelectorAll('.mail-import-status').length).toBe(1);
    expect(root.querySelector('.mail-import-status')?.textContent).toContain('הסתיים בהצלחה');
    f.destroy();
  });
  it('keeps an owner mail status visible without the banking card and clears it on owner switch', () => {
    const {f,collection}=fixture(false);
    collection.jobs.set([{kind:'mail',key:'mail:7',label:'Gmail',state:'running',startedAt:'2026-12-25T09:00:00Z'}]);
    collection.mailActive.set(true);
    f.detectChanges();
    expect(f.nativeElement.querySelector('.mail-spinner')).not.toBeNull();
    f.componentRef.setInput('owner','other');
    f.detectChanges();
    expect(f.nativeElement.querySelector('.mail-import')).toBeNull();
    f.destroy();
  });
  it('uses durable mail progress, bounds silent periods and refreshes immediately on settlement',fakeAsync(()=>{
    const {f,http,overview,view,collection}=setup();
    overview.flush(view);
    const job:SetupCollectionJob={kind:'mail',key:'mail:1',label:'Gmail',state:'running',runId:'r',startedAt:'now',
      mailActivity:{phase:'ACTIVE',lastProgressAt:'one',idleSeconds:0,canRetry:false,canCancel:true}};
    collection.jobs.set([job]); collection.mailActive.set(true); f.detectChanges();
    const read=()=>http.expectOne(r=>r.url.endsWith('/overview'));
    read().flush(view); f.detectChanges();
    tick(8000); http.expectNone(r=>r.url.endsWith('/overview'));
    tick(4000); read().flush({...view,version:'2'}); f.detectChanges();
    collection.jobs.set([{...job,mailActivity:{...job.mailActivity,lastProgressAt:'two'}}]);
    f.detectChanges(); tick(4000); read().flush({...view,version:'3'}); f.detectChanges();
    collection.jobs.set([{...job,state:'success'}]); collection.mailActive.set(false); f.detectChanges();
    read().flush({...view,version:'4'}); f.detectChanges();
    expect(f.componentInstance.data()?.version).toBe('4');
    tick(8000); f.destroy(); http.verify();
  }));

  it('shows documents as mail arrives and refreshes the first match without clearing the filter', fakeAsync(() => {
    const { f, http, overview, view, collection } = setup();
    const root: HTMLElement = f.nativeElement;
    const job: SetupCollectionJob = {
      kind: 'mail', key: 'mail:1', label: 'Gmail', state: 'running',
      startedAt: '2026-11-11T08:00:00Z',
    };
    collection.jobs.set([job]);
    collection.mailActive.set(true);
    overview.flush(view);
    f.componentInstance.select('business');
    f.componentInstance.limit.set(40);
    f.detectChanges();
    expect(root.querySelector('.mail-import-status')?.textContent).toContain('מחפשים מסמכים במייל');

    collection.jobs.set([{ ...job, mailPhase: 'queued' }]);
    f.detectChanges();
    expect(root.querySelector('.mail-import-status')?.textContent).toContain('מחפשים מסמכים במייל');
    collection.jobs.set([{ ...job, state: 'pending' }]);
    f.detectChanges();
    expect(root.querySelector('.mail-import-status')?.textContent).toContain('מחפשים מסמכים במייל');

    const document = { id: 7, name: 'חשבונית', source: 'EMAIL', createdAt: '2026-11-11T08:02:00Z', hasFile: true };
    const second = { ...document, id: 8, name: 'קבלה' };
    tick(4000);
    http.expectOne(r => r.url.endsWith('/overview')).flush({ ...view, documents: [document, second] });
    f.detectChanges();
    expect(root.querySelector('.mail-spinner')).not.toBeNull();
    expect(root.querySelector('.mail-import button')).toBeNull();

    collection.jobs.set([{ ...job, state: 'success' }]);
    collection.mailActive.set(false);
    f.detectChanges();
    http.expectOne(r => r.url.endsWith('/overview')).flush({
      ...view, documents: [document], linked: 1, missing: 0,
      calculation: { ...calculation(), excluded: 27 },
      rows: [{ ...view.rows[0], evidence: 'linked', documentId: 7 }, view.rows[1]],
    });
    f.detectChanges();
    expect(root.querySelector('.mail-import-status')?.textContent).toContain('החיפוש הסתיים בהצלחה');
    expect(root.querySelector('.mail-import button')).toBeNull();
    expect(root.querySelector('.blue strong')?.textContent).toContain('1 מתוך 1');
    expect(f.componentInstance.filter()).toBe('business');
    expect(f.componentInstance.limit()).toBe(40);
    expect(root.querySelector('.potential')).not.toBeNull();
    expect(root.textContent).not.toContain('אותם נתוני הוצאות משמשים לשני החישובים');
    expect(root.textContent).not.toContain('חסרים נתונים לחישוב מלא של');
    for (const width of [320, 390, 780, 781, 820, 1440]) {
      root.style.width = width + 'px';
      const card = root.querySelector('.mail-import') as HTMLElement;
      const status = card.querySelector('.mail-import-status')!;
      expect(card.getBoundingClientRect().width).toBeGreaterThan(0);
      expect(status.getBoundingClientRect().height).toBeGreaterThan(0);
      expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth + 1);
    }
    tick(10000);
    http.expectNone(r => r.url.endsWith('/overview'));
    f.destroy();
  }));

  it('keeps polling while a stored file reaches analysis and later matches', fakeAsync(() => {
    const { f, http, overview, view, collection } = setup();
    const runId = '31234567-1234-1234-1234-123456789abc';
    const run = { ids: [runId], active: true, attention: false };
    const document = { key: '7:0', importId: 7, id: null, hasFile: true,
      name: 'חשבונית.pdf', amount: null, currency: 'ILS', state: 'processing' as const, stage: 'queued' as const };
    const expectOverview = () => http.expectOne(r => r.url.endsWith('/overview') && r.params.get('mailRuns') === runId);
    overview.flush(view);
    collection.retainedMailRunIds.set([runId]);
    f.detectChanges();
    expectOverview().flush({ ...view, mailRun: { ...run, documents: [] } });
    f.detectChanges();

    tick(4000);
    expectOverview().flush({ ...view, mailRun: { ...run, documents: [document] } });
    f.detectChanges();
    const root: HTMLElement = f.nativeElement;
    expect(root.querySelector('.mail-spinner')).not.toBeNull();
    expect(root.querySelector('.mail-import button')).toBeNull();

    tick(4000);
    expectOverview().flush({ ...view, linked: 1, missing: 0, rows: [
      { ...view.rows[0], evidence: 'linked', documentId: 12 }, view.rows[1],
    ], mailRun: { ...run, documents: [{ ...document, id: 12, state: 'matched' }] } });
    f.detectChanges();
    expect(root.querySelector('.mail-spinner')).not.toBeNull();
    expect(root.querySelector('.blue strong')?.textContent).toContain('1 מתוך 1');
    f.destroy();
  }));

  it('restores a successful banner when a completed run has documents to review', fakeAsync(() => {
    const { f, http, overview, view, collection } = setup();
    const runId = '12345678-1234-1234-1234-123456789abc';
    overview.flush(view);
    collection.retainedMailRunIds.set([runId]);
    f.detectChanges();
    const read = http.expectOne(r => r.url.endsWith('/overview') && r.params.get('mailRuns') === runId);
    const runView = {
      ...view,
      mailRun: { ids: [runId], active: false, attention: true, documents: [
        { key: '1', id: 1, name: 'חשבונית', state: 'attention', amount: 118, currency: 'ILS', hasFile: true },
      ] },
    };
    read.flush(runView);
    f.detectChanges();
    expect(f.nativeElement.querySelector('.mail-import-status')?.textContent).toContain('החיפוש הסתיים בהצלחה. ניתן לצפות במסמכים בארכיון.');
    f.destroy();

    const reopen = () => {
      const page = TestBed.createComponent(HomeBetaComponent);
      page.componentRef.setInput('owner', 'demo');
      page.componentRef.setInput('bankConnected', true);
      page.detectChanges();
      http.expectNone(r => r.url.endsWith('/overview'));
      expect(page.componentInstance.data()?.mailRun?.ids).toEqual([runId]);
      page.detectChanges();
      return page;
    };
    const returned = reopen();
    const root: HTMLElement = returned.nativeElement;
    expect(root.querySelector('.mail-import')?.textContent?.trim())
      .toBe('החיפוש הסתיים בהצלחה. ניתן לצפות במסמכים בארכיון.');
    expect(root.querySelector('.mail-import button')).toBeNull();
    returned.destroy();
  }));

  it('shows the start failure on the home card after the request stops', fakeAsync(() => {
    const { f, http, overview, view, collection } = setup();
    const root: HTMLElement = f.nativeElement;
    const job: SetupCollectionJob = {
      kind: 'mail', key: 'mail:1', label: 'Gmail', state: 'running',
      startedAt: '2026-11-11T08:00:00Z',
    };
    overview.flush(view);
    collection.jobs.set([job]);
    collection.mailActive.set(true);
    f.detectChanges();
    expect(root.querySelector('.mail-import-status')?.textContent).toContain('מחפשים מסמכים');

    collection.jobs.set([{ ...job, state: 'failed' }]);
    collection.mailStartFailureMessage.set('לא הצלחנו להגיע לשרת כדי להתחיל את המשיכה.');
    collection.mailActive.set(false);
    f.detectChanges();
    http.expectOne(r => r.url.endsWith('/overview')).flush(view);
    f.detectChanges();
    expect(root.querySelector('.mail-import-status')?.textContent).toContain('החיפוש נעצר. נא לפנות לתמיכה.');
    expect(root.querySelector('.mail-spinner')).toBeNull();
    collection.mailStartFailureMessage.set(null);
    collection.jobs.set([{ ...job, state: 'failed', mailError: 'ACCESS' }]);
    f.detectChanges();
    expect(root.querySelector('.mail-import-status')?.textContent).toContain('החיפוש נעצר. נא לפנות לתמיכה.');
    expect(root.querySelector('.mail-import button')).toBeNull();
    const runId = '12345678-1234-1234-1234-123456789abc';
    collection.jobs.set([{ ...job, state: 'failed', mailError: 'ACCESS', runId }]);
    f.detectChanges();
    http.expectOne(r => r.params.get('mailRuns') === runId).flush({
      ...view,
      mailRun: { ids: [runId], active: false, attention: true, documents: [] },
    });
    f.detectChanges();
    expect(root.querySelector('.mail-import button')).toBeNull();
    f.destroy();
  }));

  function checkCardLayout(root: HTMLElement, exempt: boolean) {
    const originalWidth = root.style.width;
    for (const width of [320, 390, 820, 1140, 1800]) {
      root.style.width = width + 'px';
      const area = root.querySelector('section')!;
      expect(area.scrollWidth).withContext('width ' + width).toBeLessThanOrEqual(width + 1);
      const blue = root.querySelector('.hero .blue')!.getBoundingClientRect();
      const lime = root.querySelector('.potential')!.getBoundingClientRect();
      const link = root.querySelector('.calculation-link button')!.getBoundingClientRect();
      expect(link.width).toBeGreaterThan(0);
      expect(link.left - lime.left).toBeGreaterThanOrEqual(0);
      expect(link.left - lime.left).toBeLessThan(30);
      expect(lime.bottom - link.bottom).toBeGreaterThanOrEqual(0);
      expect(lime.bottom - link.bottom).toBeLessThan(24);
      if (width <= 780) {
        expect(lime.top).toBeGreaterThan(blue.bottom);
        expect(lime.width).toBeCloseTo(blue.width, 0);
      } else {
        expect(blue.left).toBeGreaterThan(lime.right);
        expect(blue.width / (blue.width + lime.width)).toBeCloseTo(exempt ? 0.6 : 0.4, 2);
      }
    }
    root.style.width = originalWidth;
  }

  function calculation(showVat = true) {
    const amounts = { vat: showVat ? 4.5 : null, tax: showVat ? 38.59 : 40.12 };
    const rates = { vat: showVat ? 25 : null, tax: 34 };
    const line = { target: 'single', id: 'a', gross: 118, custom: false, amounts, rates, editable: true, source: 'estimate' };
    return { showVat, amounts, documented: { vat: null, tax: null }, estimated: amounts, estimateCount: 1,
      excluded: 0, choices: [{ label: 'תחבורה / דלק', id: 6, ...rates }, { label: 'תחבורה / ביטוח', id: 7, vat: 0, tax: 45 }],
      standalone: [{ name: 'מסמך לדוגמה', target: 'doc', date: '2026-11-02', label: 'דלק', subId: 6, custom: false, rates }],
      categories: [{ target: 'group', name: 'דלק', parent: 'תחבורה', subId: 6, gross: 118, amounts, lines: [line], editable: true, rule: rates }] };
  }

  it('shows pending document potential once and keeps payment-only estimates out of the dialog', async () => {
    const { f, overview, view, http } = setup();
    const c = calculation();
    const pending = { vat: 53.38, tax: 296.57 };
    const category = c.categories[0];
    overview.flush({ ...view, calculation: { ...c, documentOnly: true, estimateCount: 2,
      documented: category.amounts, estimated: { vat: 62.38, tax: 351.07 }, amounts: { vat: 66.88, tax: 389.66 },
      categories: [ { ...category, lines: [{ ...category.lines[0], source: 'document' }] },
        { ...category, target: 'pending', amounts: pending, name: 'טרם סווג', lines: [
          { ...category.lines[0], id: 'doc-44', target: 'doc-44', amounts: pending, documentName: 'קרביץ', rates: null },
        ] } ],
    } });
    f.detectChanges();
    const root = f.nativeElement as HTMLElement;
    const values = (selector: string) => Array.from(root.querySelectorAll(selector), el => el.textContent.replace(/[^0-9.]/g, ''));
    expect(values('.potential .completion bdi')).toEqual(['62', '351']);
    expect(values('.potential .full bdi')).toEqual(['67', '390']);
    expect(root.querySelector<HTMLButtonElement>('.estimate-link button')!.disabled).toBeFalse();
    root.querySelector<HTMLButtonElement>('.calculation-link button')!.click();
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    expect(values('.breakdown .total mark bdi')).toEqual(['57.88', '335.16']);
    http.verify();
  });

  it('keeps six-digit amounts on one line and filters only projected payments', () => {
    const { f, overview, view, http } = setup();
    overview.flush({ ...view, rows: [...view.rows, { ...view.rows[0], id: 'pending' }],
      calculation: { ...calculation(), estimateIds: ['a'], amounts: { vat: 118864.15, tax: 660354.98 },
        documented: { vat: 102664.15, tax: 570354.98 }, estimated: { vat: 16200, tax: 90000 } } });
    f.detectChanges();
    const root = f.nativeElement as HTMLElement;
    const amounts = Array.from(root.querySelectorAll<HTMLElement>('.potential bdi'));
    expect(amounts.map(el => el.textContent)).toEqual(['₪118,864', '₪660,355', '₪102,664', '₪570,355', '₪16,200', '₪90,000']);
    for (const width of [320, 390, 820, 1140, 1800]) {
      root.style.width = width + 'px';
      for (const el of amounts) {
        expect(el.scrollWidth).withContext(width + ' ' + el.textContent).toBeLessThanOrEqual(el.clientWidth + 1);
        expect(el.getBoundingClientRect().height).toBeLessThan(parseFloat(getComputedStyle(el).fontSize) * 1.5);
      }
    }
    f.componentInstance.tab.set('docs');
    f.componentInstance.search('unrelated');
    root.querySelector<HTMLButtonElement>('.estimate-link button')!.click();
    f.detectChanges();
    expect(f.componentInstance.tab()).toBe('tx');
    expect(f.componentInstance.visible().map(r => r.id)).toEqual(['a']);
    f.componentInstance.select('missing');
    expect(f.componentInstance.visible().length).toBe(2);
    http.verify();
  });

  it('uses seven stable compact filters and a single selected value, including zero counts', async () => {
    const { f, overview, view, http } = setup();
    overview.flush({ ...view, calculation: calculation() });
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    const root = f.nativeElement as HTMLElement;
    const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>('.transaction-filters .compact [role="radio"]'));
    expect(tabs.map(tab => tab.textContent.trim().replace(/\s+/g, ' '))).toEqual(
      ['הכל 2', 'הוצאות עסקיות 1', 'הוצאות פרטיות 1', 'טרם סווגו 0', 'ללא מסמך 1', 'הכנסות 0', 'דוח שנתי 0']);
    expect(tabs[0].getAttribute('aria-checked')).toBe('true');
    tabs[4].click();
    tabs[4].click();
    f.detectChanges();
    expect(tabs[4].getAttribute('aria-checked')).toBe('true');
    expect(root.querySelectorAll('.payment').length).toBe(1);
    expect(root.querySelector('.breakdown')).toBeNull();
    expect(root.querySelectorAll('.metric').length).toBe(2);
    checkCardLayout(root, false);
    http.verify();
  });

  it('keeps a payment without a category visible under unclassified', () => {
    const { f, overview, view, http } = setup();
    const unresolved = { id: 'unresolved', name: 'תנועה ללא קטגוריה', kind: 'unclassified',
      amount: -24, currency: 'ILS', date: '2026-11-10' };
    overview.flush({ ...view, rows: [...view.rows, unresolved] });
    f.detectChanges();
    const root: HTMLElement = f.nativeElement;
    const tab = Array.from(root.querySelectorAll<HTMLButtonElement>('.transaction-filters .compact [role="radio"]'))
      .find(button => button.textContent.includes('טרם סווגו'))!;
    expect(tab.textContent).toContain('1');
    tab.click();
    f.detectChanges();
    expect(root.querySelectorAll('.payment').length).toBe(1);
    expect(root.querySelector('.payment')?.textContent).toContain(unresolved.name);
    http.verify();
  });

  it('searches beyond the first page within the selected filter and resets on owner change', () => {
    const { f, overview, view, http } = setup();
    const income = { ...view.rows[0], name: 'Studio', kind: 'income', amount: 1234 };
    const annual = { ...income, kind: 'other', annual: true, id: 'annual', subCategory: 'תרומה' };
    const rows = Array.from({ length: 21 }, (_, i) => ({ ...income, id: String(i), name: 'לקוח' }));
    overview.flush({ ...view, rows: [...rows, { ...income, id: 'income' }, annual] });
    f.detectChanges();
    const root = f.nativeElement as HTMLElement;
    const c = f.componentInstance;
    const input = root.querySelector<HTMLInputElement>('.transaction-search input')!;
    const type = (value: string) => {
      input.value = value;
      input.dispatchEvent(new Event('input'));
      f.detectChanges();
    };
    c.select('income');
    c.limit.set(40);
    root.style.width = '320px';
    expect(input.clientWidth).toBeGreaterThan(220);
    type('x'.repeat(100));
    const search = root.querySelector('.transaction-search')!;
    expect(search.scrollWidth).toBeLessThanOrEqual(search.clientWidth + 1);
    type(' STUDIO ');
    expect(c.limit()).toBe(20);
    expect(c.visible().map(r => r.id)).toEqual(['income']);
    expect(c.filters().find(t => t.value === 'income').count).toBe(1);
    c.select('annual');
    expect(c.visible().map(r => r.id)).toEqual(['annual']);
    type('לקוח');
    expect(root.querySelector('.payment')).toBeNull();
    type('1,234');
    expect(c.visible().length).toBe(1);
    type('תרומה');
    expect(c.visible().length).toBe(1);
    root.querySelector<HTMLButtonElement>('.transaction-search button')!.click();
    f.detectChanges();
    expect(input.value).toBe('');
    expect(c.filter()).toBe('annual');
    type('תרומה');
    f.componentRef.setInput('owner', 'next');
    f.detectChanges();
    http.expectOne(r => r.url.endsWith('/overview')).flush(view);
    expect(c.query()).toBe('');
    expect(c.filter()).toBe('all');
    http.verify();
  });

  it('filters documents before pagination and keeps document and transaction searches independent', () => {
    const { f, overview, view, http } = setup();
    const doc = { name: 'לקוח', type: 'receipt', date: '2026-05-04', amount: null,
      currency: 'ILS', hasFile: true, status: 'approved', transactionId: 1 };
    const documents = Array.from({ length: 21 }, (_, i) => ({ ...doc, id: i + 1 }));
    overview.flush({ ...view, mode: 'represented', documents: [
      ...documents,
      { ...doc, id: 22, name: 'Studio', type: 'invoice', amount: 1234 },
      { ...doc, id: 23, name: 'Studio', transactionId: null },
      { ...doc, id: 24, name: 'Studio', status: 'rejected' },
    ] });
    const root = f.nativeElement as HTMLElement;
    const c = f.componentInstance;
    c.search('תנועה');
    c.tab.set('docs');
    c.documentStatus.set('approved');
    c.documentLink.set('linked');
    c.docLimit.set(40);
    f.detectChanges();

    const input = root.querySelector<HTMLInputElement>('input[aria-label="חיפוש במסמכים"]')!;
    const search = root.querySelector<HTMLElement>('.document-search')!;
    const type = (value: string) => {
      input.value = value;
      input.dispatchEvent(new Event('input'));
      f.detectChanges();
    };
    for (const width of ['900px', '320px']) {
      root.style.width = width;
      expect(input.getBoundingClientRect().width).toBeGreaterThan(0);
      type('x'.repeat(100));
      expect(search.scrollWidth).toBeLessThanOrEqual(search.clientWidth + 1);
      expect(root.querySelector('.payment')).toBeNull();
    }
    for (const term of [' STUDIO ', 'חשבונית מס', '04.05.2026', '1,234']) {
      type(term);
      expect(c.visibleDocs().some(row => row.id === 22)).toBeTrue();
    }
    expect(c.docLimit()).toBe(20);
    expect(c.visibleDocs().map(row => row.id)).toEqual([22]);
    expect(root.querySelector('.payment')?.textContent).toContain('Studio');

    search.querySelector<HTMLButtonElement>('button')!.click();
    f.detectChanges();
    expect(input.value).toBe('');
    expect(c.visibleDocs().length).toBe(22);
    expect(c.query()).toBe('תנועה');
    type('Studio');
    f.componentRef.setInput('owner', 'next');
    f.detectChanges();
    http.expectOne(r => r.url.endsWith('/overview')).flush(view);
    expect(c.documentQuery()).toBe('');
    http.verify();
  });

  it('shows category rates only in the dialog and writes the selected transaction or category', async () => {
    const { f, overview, view, http } = setup();
    const data = { ...view, calculation: calculation() };
    overview.flush(data);
    f.detectChanges();
    const root = f.nativeElement as HTMLElement;
    function click(selector: string) {
      root.querySelector<HTMLButtonElement>(selector)!.click();
      f.detectChanges();
    }
    click('.calculation-link button');
    await f.whenStable();
    f.detectChanges();
    const dialog = root.querySelector<HTMLElement>('.breakdown')!;
    const label = dialog.querySelector('.category')!.textContent.replace(/\s+/g,' ');
    expect(label).toContain('25% מוכר למע״מ');
    expect(label).toContain('34% מוכר למס הכנסה');
    expect(dialog.querySelector('.transaction')).toBeNull();
    click('.category .name button');
    expect(dialog.querySelector('.transaction')!.textContent).toContain('בית דפוס');
    expect(dialog.querySelector('.transaction')!.textContent).not.toMatch(/%|×/);
    click('.transaction .action button');
    for (const width of [290, 350, 800]) {
      dialog.style.width = width + 'px';
      expect(dialog.scrollWidth).withContext('dialog ' + width).toBeLessThanOrEqual(width + 1);
    }
    const vat = dialog.querySelector<HTMLInputElement>('#vat')!;
    vat.value = '101';
    vat.dispatchEvent(new Event('input'));
    f.detectChanges();
    expect(dialog.querySelector<HTMLButtonElement>('.actions button')!.disabled).toBeTrue();
    vat.value = '60';
    vat.dispatchEvent(new Event('input'));
    f.detectChanges();
    click('.actions button');
    const save = http.expectOne(r => r.url.endsWith('/classification-rule'));
    expect(save.request.body).toEqual({ business: '123', period: f.componentInstance.period().key,
      vat: 60, tax: 34, reset: false, subId: 6, target: 'single' });
    save.flush({ok:true});
    http.expectOne(r => r.url.endsWith('/overview')).flush(data);
    f.detectChanges();
    expect(dialog.querySelector('.editor')).toBeNull();
    click('.category .action button');
    click('.actions button');
    expect(dialog.textContent).toContain('בכל התקופות');
    const category = http.expectOne(r => r.url.endsWith('/classification-rule'));
    expect(category.request.body.target).toBe('group');
    category.flush({}, { status: 409, statusText: 'Conflict' });
    f.detectChanges();
    expect(dialog.querySelector('[role="alert"]')).not.toBeNull();
    const conflictRefresh = http.expectOne(r => r.url.endsWith('/overview'));
    f.componentInstance.period.set(f.componentInstance.periods()[1]);
    f.detectChanges();
    expect(conflictRefresh.cancelled).toBeTrue();
    expect(root.querySelector('.breakdown')).toBeNull();
    http.expectOne(r => r.url.endsWith('/overview')).flush(data);
    http.verify();
  });

  it('edits documents without a matching transaction and distinguishes inheritance from a custom rate', async () => {
    const { f, overview, view, http } = setup();
    const data = { ...view, calculation: calculation() };
    overview.flush(data);
    f.detectChanges();
    const root = f.nativeElement as HTMLElement;
    root.querySelector<HTMLButtonElement>('.calculation-link button')!.click();
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    const child = f.debugElement.query(By.directive(HomeCalculationComponent)).componentInstance as HomeCalculationComponent;
    for (const custom of [false, true]) {
      root.querySelector<HTMLButtonElement>('.document-row button')!.click();
      f.detectChanges();
      expect(root.querySelector('.editor app-input-select')).not.toBeNull();
      child.form.controls.subId.setValue(7);
      child.chooseSub();
      expect(child.form.controls.tax.value).toBe(45);
      if (custom) child.form.controls.tax.setValue(22.55);
      f.detectChanges();
      root.querySelector<HTMLButtonElement>('.actions button')!.click();
      const write = http.expectOne(r => r.url.endsWith('/classification-rule'));
      expect(write.request.body).toEqual(jasmine.objectContaining({target: 'doc', subId: 7,
        vat: custom ? 0 : null, tax: custom ? 22.55 : null, reset: !custom }));
      write.flush({ ok: true });
      http.expectOne(r => r.url.endsWith('/overview')).flush(data);
      f.detectChanges();
    }
    http.verify();
  });

  it('omits VAT from the card, popup and submitted rates of an exempt business', async () => {
    const { f, overview, view, http } = setup();
    overview.flush({ ...view, calculation: calculation(false) });
    f.detectChanges();
    const root = f.nativeElement as HTMLElement;
    expect(root.querySelectorAll('.metric').length).toBe(1);
    checkCardLayout(root, true);
    root.querySelector<HTMLButtonElement>('.calculation-link button')!.click();
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    root.querySelector<HTMLButtonElement>('.category .action button')!.click();
    f.detectChanges();
    expect(root.querySelector('.breakdown')!.textContent).not.toContain('מע״מ');
    expect(root.querySelector('#vat')).toBeNull();
    root.querySelector<HTMLButtonElement>('.actions button')!.click();
    const save = http.expectOne(r => r.url.endsWith('/classification-rule'));
    expect(save.request.body.vat).toBeNull();
    save.flush({ ok: true });
    http.expectOne(r => r.url.endsWith('/overview')).flush({ ...view, calculation: calculation(false) });
    http.verify();
  });

  it('renders both branches in RTL at mobile and desktop widths, filters without changing the period totals', () => {
    const { f, http, overview, view } = setup();
    overview.flush(view);
    f.detectChanges();
    const root = f.nativeElement as HTMLElement;
    for (const width of [360, 1140]) {
      root.style.width = width + 'px';
      const area = root.querySelector('section')!;
      expect(area.dir).toBe('rtl');
      expect(area.clientWidth).toBe(width);
      expect(area.scrollWidth).toBeLessThanOrEqual(area.clientWidth + 1);
      expect(root.querySelectorAll('.payment').length).toBe(2);
      expect(root.querySelector('.tools')).not.toBeNull();
      expect(root.querySelector('.invitation')).toBeNull();
    }
    f.componentInstance.select('missing');
    f.detectChanges();
    expect(root.querySelectorAll('.payment').length).toBe(1);
    expect(root.querySelector('.metrics')?.textContent).toContain('2');
    f.componentInstance.reload();
    http
      .expectOne((r) => r.url.endsWith('/overview'))
      .flush({ ...view, banking: false, connected: false, rows: [] });
    f.detectChanges();
    expect(root.textContent).toContain('בואו נתחיל');
    expect(root.textContent).not.toContain('העלאת מסמך');
    expect(root.querySelector('.tools, .delivery, .document-actions, .notice, .payment')).toBeNull();
    for (const width of [320, 390, 640, 720, 820, 1440]) {
      root.style.width = width + 'px';
      const panel = root.querySelector('.invitation')!;
      expect(panel.clientWidth).toBe(width);
      const pitch = root.querySelector('.pitch')!.getBoundingClientRect();
      const example = root.querySelector('.example')!.getBoundingClientRect();
      const action = root.querySelector('.start-setup button')!;
      const rect = action.getBoundingClientRect();
      const bounds = panel.getBoundingClientRect();
      expect(getComputedStyle(panel).backgroundColor).toBe('rgb(255, 255, 255)');
      expect(getComputedStyle(action).backgroundColor).toBe('rgb(235, 253, 113)');
      expect(getComputedStyle(action).color).toBe('rgb(0, 0, 0)');
      expect(rect.height).toBeGreaterThanOrEqual(58);
      expect(rect.width).toBeGreaterThanOrEqual(250);
      expect(Math.abs(rect.left + rect.width / 2 - bounds.left - width / 2)).toBeLessThan(2);
      expect(rect.top).toBeGreaterThan(pitch.bottom);
      if (width <= 640) {
        expect(example.top).toBeGreaterThan(rect.bottom);
      } else {
        expect(example.right).toBeLessThan(pitch.left);
        expect(rect.top).toBeGreaterThan(example.bottom);
      }
      expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth + 1);
      expect(root.querySelector('.example')!.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);
    }
    expect(root.querySelector('.metrics')).toBeNull();
    http.verify();
  });
  it('shows only onboarding even with multiple businesses, without loading or enrolling for expenses', () => {
    const { f, http } = fixture(false, true);
    const section = f.nativeElement.querySelector('section');
    expect(section.children.length).toBe(1);
    expect(section.firstElementChild.matches('.invitation')).toBeTrue();
    expect(section.querySelector('app-menu-button')).toBeNull();
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    expect(f.nativeElement.textContent).toContain('דוגמה להמחשה');
    expect(f.nativeElement.textContent).not.toContain('הורדת ZIP');
    f.nativeElement.querySelector('.start-setup button').click();
    expect(navigate).toHaveBeenCalledOnceWith(['/agent/setup'], {
      queryParams: { from: 'home-beta', businessNumber: '123' },
    });
    http.verify();
  });
  it('starts dashboard queries only after connection and cancels them on disconnect', () => {
    const { f, http } = fixture(false);
    http.expectNone(() => true);
    f.componentRef.setInput('bankConnected', true);
    f.detectChanges();
    http.expectNone(r => r.method !== 'GET');
    const pending = http.expectOne(r => r.url.endsWith('/overview'));
    f.componentRef.setInput('bankConnected', false);
    f.detectChanges();
    expect(pending.cancelled).toBeTrue();
    expect(f.nativeElement.querySelector('.tools')).toBeNull();
    expect(f.nativeElement.querySelector('.start-setup')).not.toBeNull();
    http.verify();
  });
  it('keeps the consent fallback for owners without AI access and never starts setup for a delegate', () => {
    const { f, http, overview, view } = setup();
    spyOn(TestBed.inject(MyAgentService), 'setupOwnerContext').and.returnValue(null);
    overview.flush({ ...view, banking: false, connected: false, rows: [], mode: 'undecided' });
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('לחיבור בנק וכרטיסי אשראי');
    expect(f.nativeElement.textContent).not.toContain('לבחירת אופן הניהול');
    f.componentRef.setInput('canConnect', false);
    f.detectChanges();
    expect(f.nativeElement.querySelector('.invitation app-p-button')).toBeNull();
    expect(f.componentInstance.data()).toBeNull();
    http.expectOne(r => r.url.endsWith('/overview')).flush({...view, banking:false, connected:false, rows:[]});
    http.verify();
  });
  it('keeps bank sync time and export without refresh or approval controls in any mode', () => {
    const { f, http, overview, view } = setup();
    const root = f.nativeElement as HTMLElement;
    const modes = ['undecided', 'self', 'represented', 'external'];
    for (const [index, mode] of modes.entries()) {
      if (index) {
        f.componentRef.setInput('refreshKey', index);
        f.detectChanges();
      }
      const read = index ? http.expectOne(r => r.url.endsWith('/overview')) : overview;
      expect(read.request.method).toBe('GET');
      read.flush({ ...view, mode, lastSync: '2026-11-12T08:00:00Z', syncStatus: 'success',
        documents: [{ id: 1, name: 'מסמך לדוגמה', status: 'pending_review', currency: 'ILS', amount: 118 }] });
      f.detectChanges();
      expect(root.querySelector('.tools .pi-refresh, .tools .pi-cog')).toBeNull();
      expect(root.textContent).not.toMatch(/אישור הוצאות|מי מאשר|אופן הניהול|ניהול עצמי|רואה חשבון במערכת|ממתין לבדיקה/);
      expect(root.textContent).toContain('סנכרון אחרון');
      expect(root.textContent.includes('הורדת ZIP')).toBe(mode !== 'represented');
      expect(root.textContent).toContain('להשלמת המסמכים');
      f.componentInstance.tab.set('docs');
      f.detectChanges();
      expect(root.textContent).toContain('מסמך לדוגמה');
      expect(root.textContent.includes('ממתין לאישור')).toBe(mode==='represented');
      expect(root.querySelector('.delivery')).toBeNull();
      f.componentInstance.tab.set('tx');
    }
    http.verify();
  });
  it('offers each calendar year once and reloads the overview for the selected year', () => {
    const { f, http, overview, view } = setup();
    const page = f.componentInstance;
    expect(page.period()).toEqual(periodFor(new Date()));
    const years = [...new Set(page.periods().map(p => p.key.slice(0, 4)))];
    const annual = page.periodItems().filter(item => item.type === 'action' && item.label.startsWith('שנתי '));
    expect(annual.length).toBe(years.length);
    const first = annual[0];
    if (first.type !== 'action') throw new Error('Expected an annual action');
    expect(first.label).toBe('שנתי ' + years[0]);
    first.action!();
    f.detectChanges();
    expect(overview.cancelled).toBeTrue();
    expect(page.period()).toEqual({ key: years[0], label: first.label,
      startDate: years[0] + '-01-01', endDate: years[0] + '-12-31' });
    http.expectOne(r => r.url.endsWith('/overview') && r.params.get('period') === years[0]).flush(view);
    http.verify();
  });

  it('opens the webinar on the last completed month or its pair and respects manual changes', () => {
    expect(webinarPeriod('2027-01', true).key).toBe('2026M12');
    expect(webinarPeriod('2027-01', false).key).toBe('2026-11');
    expect(webinarPeriod('2026-12', false).key).toBe('2026-11');
    expect(webinarPeriod('2026-11', false).key).toBe('2026-09');
    const {f,http,overview,view} = setup(false,'EXEMPT');
    const page = f.componentInstance;
    overview.flush(view);
    f.componentRef.setInput('owner','onboarding-demo-exempt-v1');
    f.detectChanges();
    const pinned = periodFor(new Date(),-4,true).startDate.slice(0,7);
    const target = webinarPeriod(pinned,true);
    http.expectOne(r => r.params.get('webinarStart') === '1').flush({...view, initialMonth:pinned});
    f.detectChanges();
    expect(page.period()).toEqual(target);
    http.expectOne(r => r.params.get('period') === target.key && !r.params.has('webinarStart')).flush(view);
    const current = page.periodItems().find(i => i.type === 'action' && i.label === page.periods()[0].label);
    if (current?.type !== 'action') throw new Error('Missing current month');
    current.action!();
    f.detectChanges();
    http.expectOne(r => r.params.get('period') === page.periods()[0].key)
      .flush({...view, initialMonth:pinned, rows:[], exportCount:0});
    f.detectChanges();
    expect(page.period()).toEqual(page.periods()[0]);
    f.componentRef.setInput('owner','onboarding-demo-licensed-v1');
    f.detectChanges();
    const late = http.expectOne(r => r.params.get('webinarStart') === '1');
    const annual = page.periodItems()[0];
    if (annual.type !== 'action') throw new Error('Missing year');
    annual.action!();
    late.flush({...view,initialMonth:pinned});
    f.detectChanges();
    expect(page.period().label).toBe(annual.label);
    http.expectOne(r => r.params.get('period') === page.period().key && !r.params.has('webinarStart')).flush(view);
    f.componentRef.setInput('owner','ordinary');
    f.detectChanges();
    expect(page.period()).toEqual(page.periods()[0]);
    http.expectOne(r => r.params.get('period') === page.period().key && !r.params.has('webinarStart')).flush(view);
    http.verify();
  });

  it('offers only months and years for exempt businesses and switches periods with the business', () => {
    expect(periodFor(new Date(2024, 1, 1), 0, true)).toEqual({
      key:'2024M02', startDate:'2024-02-01', endDate:'2024-02-29', label:'פברואר 2024',
    });
    expect(periodFor(new Date(2026, 0, 2), -1, true).key).toBe('2025M12');
    const {f,http,overview,view} = setup(true, 'EXEMPT');
    const page = f.componentInstance;
    expect(overview.request.params.get('period')).toBe(periodFor(new Date(), 0, true).key);
    expect(page.periods().length).toBe(24);
    expect(page.periodItems().some(i => i.type === 'action' && i.label.includes('–'))).toBeFalse();
    const annual = page.periodItems()[0];
    if (annual.type !== 'action') throw new Error('Missing year');
    annual.action!();
    f.detectChanges();
    expect(overview.cancelled).toBeTrue();
    const year = http.expectOne(r => r.url.endsWith('/overview') && r.params.get('period') === String(new Date().getFullYear()));
    page.selected.set('456');
    f.detectChanges();
    expect(year.cancelled).toBeTrue();
    expect(page.periods().length).toBe(12);
    expect(page.period()).toEqual(periodFor(new Date()));
    const pair = http.expectOne(r => r.params.get('business') === '456' && r.params.get('period') === page.period().key);
    page.selected.set('123');
    f.detectChanges();
    expect(pair.cancelled).toBeTrue();
    expect(page.period()).toEqual(periodFor(new Date(), 0, true));
    http.expectOne(r => r.params.get('business') === '123' && r.params.get('period') === page.period().key).flush(view);
    http.verify();
  });

  it('clears stale details and cancels a late response on period change without enrolling', () => {
    const { f, http, overview, view } = setup();
    const page = f.componentInstance;
    page.period.set(page.periods()[1]);
    f.detectChanges();
    expect(overview.cancelled).toBeTrue();
    http.expectNone((r) => r.url.endsWith('/enter'));
    http
      .expectOne((r) => r.url.endsWith('/overview') && r.params.get('period') === page.period().key)
      .flush({ ...view, mode: 'undecided', documents: [{ id: 1, status: 'pending_review' }] });
    f.detectChanges();
    expect(f.nativeElement.textContent).not.toContain('לבחירת אופן הניהול');
    expect(f.nativeElement.textContent).not.toContain('לבדיקה ואישור הוצאות');
    http.verify();
  });
  it('edits an income with its own catalog and loads the destination income options', async () => {
    const { f, overview, view, http } = setup(true);
    const income = { id: 7, category: 'הכנסות אחרות', name: 'קצבה', private: false, vat: null, tax: null };
    const expense = { id: 6, category: 'תחבורה', name: 'דלק', private: false, vat: 25, tax: 34 };
    const row = { ...view.rows[0], kind: 'income', amount: 334, editable: true, billId: 4,
      category: income.category, subCategory: income.name, subId: income.id };
    const data = { ...view, classificationOptions: [expense], incomeClassificationOptions: [income], rows: [row] };
    overview.flush(data);
    f.componentInstance.openPayment(row as any);
    f.detectChanges();
    const root = f.nativeElement as HTMLElement;
    const editor = f.debugElement.query(By.css('app-home-classification')).componentInstance;
    expect(root.querySelector('.transaction-title')?.textContent).toContain('334');
    expect(editor.available()).toEqual([income]);
    expect(root.querySelector('.payment-readonly')).toBeNull();
    const target = editor.businessItems().find((item: {value: string}) => item.value !== '123').value;
    editor.form.controls.business.setValue(target);
    editor.selectBusiness();
    const catalog = http.expectOne(r => r.url.endsWith('/classification-options'));
    expect(catalog.request.params.get('kind')).toBe('income');
    expect(catalog.request.params.get('business')).toBe(target);
    catalog.flush({ options: [{ ...income, id: 8 }], showVat: false });
    editor.submit();
    const save = http.expectOne(r => r.url.endsWith('/classify'));
    expect(save.request.body).toEqual(jasmine.objectContaining({
      id: row.id, targetBusiness: target, subId: 8, applyToMerchant: false, vat: null, tax: null,
    }));
    save.flush({ ok: true });
    http.expectOne(r => r.url.endsWith('/overview')).flush(data);
    http.verify();
  });

  it('uses the same inline editor from the calculation and submits the same-bill rule with the row identity',async()=>{
    const {f,overview,view,http}=setup();
    const data = {...view,classificationOptions:[
      {id:6,category:'תחבורה',name:'דלק',private:false,vat:25,tax:34},
      {id:8,category:'פנאי',name:'קפה',private:true,vat:null,tax:null}],
      calculation:{...calculation(),documentOnly:true},
      rows:[{...view.rows[0],category:'תחבורה',subCategory:'דלק',editable:true,billId:4,billName:'אשראי',subId:6}]};
    overview.flush(data);
    f.detectChanges();
    const root:HTMLElement = f.nativeElement;
    expect(root.querySelector('.payment')?.textContent).toContain('תחבורה · דלק');
    expect(root.querySelector('.list-tabs')?.textContent).not.toContain('העלאת מסמך');
    const click=(selector:string)=>{root.querySelector<HTMLButtonElement>(selector)!.click();f.detectChanges()};
    click('.payment button');
    await f.whenStable();f.detectChanges();
    expect(root.querySelector('app-home-classification').textContent).toContain('מוכר למע״מ');
    click('app-home-classification .actions button');
    await f.whenStable();f.detectChanges();
    click('.calculation-link button');
    await f.whenStable();f.detectChanges();
    click('.category .name button');
    click('.transaction .action button');
    await f.whenStable();f.detectChanges();
    click('app-home-classification .scope .segmented-option-wrapper:last-child [role="radio"]');
    expect(root.querySelector('app-home-classification').textContent).toContain('קודמות ועתידיות');
    click('app-home-classification .actions app-p-button:last-child button');
    const save=http.expectOne(r=>r.url.endsWith('/classify'));
    expect(save.request.body).toEqual(jasmine.objectContaining({id:'a',billId:4,applyToMerchant:true,subId:6,vat:null,tax:null}));
    save.flush({ok:true});
    http.expectOne(r=>r.url.endsWith('/overview')).flush(data);http.verify();
  });

  it('keeps the expense category on a private draft and hides file actions without changing the saved row', async () => {
    const {f, overview, view, http} = setup();
    const data = {...view, classificationOptions: [
      {id:6, category:'תחבורה', name:'דלק', private:false, vat:25, tax:34},
      {id:8, category:'פנאי', name:'קפה', private:true, vat:null, tax:null}],
      rows:[{...view.rows[0], category:'תחבורה', subCategory:'דלק', editable:true, transactionId:1, billId:4, subId:6}]};
    overview.flush(data);
    f.detectChanges();
    const root: HTMLElement = f.nativeElement;
    const click = (selector: string) => {root.querySelector<HTMLButtonElement>(selector)!.click(); f.detectChanges()};
    click('.payment button');
    await f.whenStable();
    f.detectChanges();
    const editor = root.querySelector('app-home-classification')!;
    const types = 'app-home-classification > app-segmented-control ';
    const choosePrivate = () => {
      const option = Array.from(root.querySelectorAll<HTMLButtonElement>(types + 'button'))
        .find(button => button.textContent.trim() === 'הוצאה פרטית');
      option!.click();
      f.detectChanges();
    };
    expect(root.querySelector('.evidence-actions')?.textContent).toContain('צילום או העלאת מסמך');
    expect(editor.querySelector('.scope [aria-checked="true"]')?.textContent).toContain('רק התנועה הזו');
    choosePrivate();
    expect(root.querySelector('.evidence-actions')).toBeNull();
    expect(editor.querySelector('.rates')).toBeNull();
    expect(editor.querySelector('.actions app-p-button:last-child')?.textContent.trim()).toBe('שמור');
    click(types + '.segmented-option-wrapper:first-child button');
    expect(root.querySelector('.evidence-actions')).not.toBeNull();
    expect(editor.querySelector('.rates')).not.toBeNull();
    choosePrivate();
    click('app-home-classification .actions app-p-button:last-child button');
    const save = http.expectOne(r => r.url.endsWith('/classify'));
    expect(save.request.body).toEqual(jasmine.objectContaining({
      privateOverride:true, subId:6, applyToMerchant:false, tax:null, vat:null
    }));
    save.flush({ok:true});
    http.expectOne(r => r.url.endsWith('/overview')).flush(data);
    http.verify();
  });

  it('changes annual to technical without private override or recognition rates', () => {
    const {f, overview, view, http} = setup(true);
    const annual = {id: 6, category: 'דוח שנתי', name: 'תרומות', scope: 'annual', private: false};
    const technical = {id: 7, category: 'בנק, אשראי ותנועות', name: 'חיוב אשראי חודשי', scope: 'technical', private: false};
    overview.flush({...view, classificationOptions: [annual, technical], rows: [{...view.rows[0],
      amount: -150, kind: 'other', annual: true, subId: 6, editable: true, transactionId: 1, billId: 4}]});
    f.detectChanges();
    f.componentInstance.openPayment(f.componentInstance.data().rows[0]);
    f.detectChanges();
    const editor: HomeClassificationComponent = f.debugElement.query(By.directive(HomeClassificationComponent)).componentInstance;
    expect(editor.type()).toBe('annual');
    expect(editor.choice()?.id).toBe(6);
    editor.selectType('private');
    expect(editor.available()).toEqual([]);
    editor.selectType('technical');
    editor.form.controls.parent.setValue(technical.category);
    editor.selectCategory();
    editor.form.controls.sub.setValue(7);
    editor.selectSub();
    editor.submit();
    const request = http.expectOne(r => r.url.endsWith('/classify'));
    expect(request.request.body).toEqual(jasmine.objectContaining({subId: 7, privateOverride: false, tax: null, vat: null}));
    request.flush({}, {status: 400, statusText: 'test'});
    http.verify();
  });

  it('refreshes the selected business catalog, ignores late responses and moves a linked payment with explicit scope', async () => {
    const {f, overview, view, http} = setup(true);
    const option = {id: 6, category: 'תחבורה', name: 'דלק', private: false, vat: 25, tax: 34};
    const data = {...view, classificationOptions: [option], calculation: calculation(),
      rows: [{...view.rows[0], category:'תחבורה', subCategory:'דלק', subId:6, editable:true,
        transactionId:1, billId:4, evidence:'linked', documentId:14}]};
    overview.flush(data);
    f.detectChanges();
    f.componentInstance.openPayment(f.componentInstance.data().rows[0]);
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    const editor: HomeClassificationComponent = f.debugElement.query(By.directive(HomeClassificationComponent)).componentInstance;
    const select = (bn: string) => {
      editor.form.controls.business.setValue(bn);
      editor.selectBusiness();
      f.detectChanges();
    };
    expect(editor.form.controls.business.value).toBe('123');
    select('456');
    const pending = http.expectOne(r => r.url.endsWith('/classification-options'));
    expect(editor.choice()).toBeNull();
    editor.selectType('private');
    f.detectChanges();
    expect(pending.cancelled).toBeTrue();
    expect(f.nativeElement.querySelector('app-input-select[controlName="business"]')).toBeNull();
    editor.selectType('business');
    select('456');
    http.expectOne(r => r.url.endsWith('/classification-options') && r.params.get('business')==='456')
      .flush({options:[{...option,id:16,vat:null,tax:45}],showVat:false});
    f.detectChanges();
    expect(editor.showVat()).toBeFalse();
    expect(editor.choice()?.tax).toBe(45);
    expect(f.nativeElement.textContent).toContain('המסמכים המשויכים');
    editor.scope.set('merchant');
    editor.submit();
    const save = http.expectOne(r=>r.url.endsWith('/classify'));
    expect(save.request.body).toEqual(jasmine.objectContaining({business:'123', targetBusiness:'456',
      subId:16, applyToMerchant:true, privateOverride:false, expectedDocument:14}));
    save.flush({ok:true});
    http.expectOne(r=>r.url.endsWith('/overview')).flush(data);
    http.verify();
  });

  it('combines document status with payment linkage and keeps optional rejection reasons out of tasks',()=>{
    const {f,overview,view,http}=setup();
    overview.flush({...view,mode:'represented',missing:0,documents:[
      {id:1,name:'ראשון',status:'rejected',rejectionReason:'כפילות'},
      {id:2,name:'שני',status:'rejected',transactionId:5},
      {id:3,name:'שלישי',status:'pending_review'}]});
    const c=f.componentInstance;
    c.tab.set('docs');c.documentStatus.set('rejected');c.documentLink.set('solo');f.detectChanges();
    expect(c.visibleDocs().map(d=>d.id)).toEqual([1]);
    c.documentDetail.set(c.visibleDocs()[0]);f.detectChanges();
    expect(f.nativeElement.textContent).toContain('כפילות');
    expect(f.nativeElement.textContent).not.toContain('להשלמת המסמכים');
    http.verify();
  });

  it('displays the updated club but sends the original statement name on classification', () => {
    const {f,overview,view,http} = setup(true,'LICENSED');
    const row = {...view.rows[0],id:'TA2-25',name:'גלי הכרמל – מועדון ספורט',
      statementName:'פיט פלוס – כרמל',editable:true,billId:2};
    overview.flush({...view,rows:[row]});
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain(row.name);
    expect(f.nativeElement.textContent).not.toContain(row.statementName);
    f.componentInstance.saveClassification(row as any,{} as any);
    const save=http.expectOne(r=>r.url.endsWith('/classify'));
    expect(save.request.body).toEqual(jasmine.objectContaining({name:row.statementName,id:row.id}));
    save.flush({ok:true});
    http.expectOne(r=>r.url.endsWith('/overview')).flush(view);
    http.verify();
  });

  for (const [profile,mobile] of [['licensed',false],['exempt',true]] as const) {
    it('opens missing webinar expenses and attaches only after confirmation for ' + profile, () => {
      const {f,overview,view,http} = setup(true,profile.toUpperCase());
      const page = f.componentInstance;
      const row = {...view.rows[0],id:'expense',transactionId:51,editable:true,billId:2,
        canAttachDocument:true,webinarReceipt:true,billName:'כרטיס',name:'מוניות מפרץ חיפה'};
      const missing = {...view,rows:[row,view.rows[1]],version:'new'};
      overview.flush(missing);
      page.showMissing();
      expect(page.completing()).toBeFalse();
      f.componentRef.setInput('owner','onboarding-demo-' + profile + '-v1');
      f.componentRef.setInput('mobile',mobile);
      f.detectChanges();
      http.expectOne(r=>r.url.endsWith('/overview')).flush(missing);
      f.detectChanges();
      const click = (selector:string) => {
        const element = document.querySelector<HTMLButtonElement>(selector)!;
        expect(element).withContext(selector).toBeTruthy();
        element.click();
        f.detectChanges();
      };
      click(mobile ? '.missing-line button' : '.completion button');
      expect(document.querySelectorAll('.missing-list article').length).toBe(1);
      click('.missing-list button');
      expect(document.querySelector('.sample-receipt')?.textContent).toContain(row.name);
      expect(document.querySelector('.comparison input[type="file"]')).toBeNull();
      http.expectNone(r=>r.method==='POST');
      page.closeDetail();
      f.detectChanges();
      page.showEstimated();
      f.detectChanges();
      click('.missing-list button');
      click('.sample-receipt + app-p-button button');
      page.confirmSample(page.detail());
      const request = http.expectOne(r=>r.url.endsWith('/webinar-evidence'));
      expect(request.request.body).toEqual({business:'123',period:page.period().key,id:'expense',version:'new'});
      request.flush({ok:true,documentId:33});
      http.expectOne(r=>r.url.endsWith('/overview')).flush({...view,rows:[{...row,evidence:'linked',documentId:33}],missing:0,linked:1});
      f.detectChanges();
      expect(page.missingRows().length).toBe(0);
      expect(page.message()).toContain(row.name);
      http.expectOne(r=>r.url.endsWith('/extracted/33/file')).flush(new Blob(['sample'],{type:'application/pdf'}));
      page.closeDocumentPreview();
      page.selected.set('456');
      f.detectChanges();
      expect(page.detail()).toBeNull();
      expect(page.completing()).toBeFalse();
      http.expectOne(r=>r.params.get('business')==='456').flush(view);
      http.verify();
    });
  }

  it('offers only same-currency equal-amount candidates and sends a complementary pair after confirmation',()=>{
    const {f,overview,view,http}=setup();
    const invoice={id:11,name:'invoice',amount:118,currency:'ILS',type:'invoice',linkable:true};
    const receipt={...invoice,id:12,type:'receipt'};
    overview.flush({...view,rows:[{...view.rows[0],transactionId:5,editable:true}],
      documents:[invoice,receipt,{...invoice,id:13,amount:120},{...invoice,id:14,currency:'EUR'}]});
    const c=f.componentInstance,row=c.data().rows[0];
    c.openPayment(row);
    c.startComparison();
    expect(c.candidates().map(d=>d.id)).toEqual([11,12]);
    expect(c.comparing().id).toBe(11);
    c.compareNext();
    expect(c.candidates().map(d=>d.id)).toEqual([12]);
    http.expectNone(r=>r.method==='POST');
    c.linkDocuments(row);
    const req=http.expectOne(r=>r.url.endsWith('/link'));
    expect(req.request.body.documentIds).toEqual([11,12]);
    req.flush({ok:true});
    http.expectOne(r=>r.url.endsWith('/overview')).flush(view);
    expect(c.detail()).toBeNull();http.verify();
  });

  it('shows the original and billed amounts in Home and offers exact foreign document candidates both ways', () => {
    const { f, overview, view, http } = setup();
    const payment = { ...view.rows[0], name: 'Anthropic', transactionId: 5, editable: true,
      amount: -32.22, ils: -32.22, originalAmount: 10.16, originalCurrency: 'USD' };
    const invoice = { id: 11, name: 'Anthropic invoice', amount: 10.16, currency: 'USD',
      date: '2026-11-10', type: 'invoice', linkable: true };
    const fee = { ...payment, id: 'fee', name: 'עמלת עסקאות מט"ח בחו"ל', transactionId: 6,
      amount: -1.47, ils: -1.47, originalAmount: null, originalCurrency: null, cardFxFee: true };
    overview.flush({ ...view, rows: [payment, fee], documents: [{ ...invoice, ilsAmount: 1.47 },
      { ...invoice, id: 12, amount: 10.15, ilsAmount: 32.22 }] });
    f.detectChanges();
    const component = f.componentInstance;
    const root: HTMLElement = f.nativeElement;
    for (const width of [320, 390, 1440]) {
      root.style.width = width + 'px';
      const amount = root.querySelector<HTMLElement>('.payment bdi');
      expect(amount?.textContent).toContain('10.16');
      expect(amount?.textContent).toContain('32.22');
      expect(amount!.getBoundingClientRect().width).toBeGreaterThan(0);
      expect(amount!.getBoundingClientRect().right).toBeLessThanOrEqual(root.getBoundingClientRect().right + 1);
    }
    const feeAmount = Array.from(root.querySelectorAll('.payment')).find(item =>
      item.textContent?.includes('עמלת עסקאות'))?.querySelector('bdi')?.textContent;
    expect(feeAmount).toContain('1.47');
    expect(feeAmount).not.toContain('$');
    const doc = component.data().documents[0];
    const row = component.data().rows[0];
    expect(component.possiblePayments(doc).map(result => result.id)).toEqual([row.id]);
    component.openPayment(row);
    component.startComparison();
    f.detectChanges();
    expect(component.candidates().map(result => result.id)).toEqual([11]);
    const title = document.querySelector('.transaction-title strong');
    expect(title?.textContent).toContain('10.16');
    expect(title?.textContent).toContain('32.22');
    http.expectOne(request => request.url.endsWith('/extracted/11/file')).flush(new Blob(['invoice']));
    http.verify();
  });

  for (const [profile, mobile] of [['licensed', false], ['exempt', true]] as const) {
    it('keeps the webinar ZIP visible until files arrive for ' + profile, () => {
      const { f, http, overview, view, files } = setup(false, profile.toUpperCase());
      const page = f.componentInstance;
      const host = f.nativeElement as HTMLElement;
      const button = () => host.querySelector<HTMLButtonElement>(mobile ? '.mobile-export button' : '.tools > app-p-button button');
      f.componentRef.setInput('mobile', mobile);
      overview.flush({...view, exportCount: 0});
      f.detectChanges();
      expect(button()).toBeNull();
      const uid = 'onboarding-demo-' + profile + '-v1';
      spyOn(TestBed.inject(MyAgentService), 'context').and.returnValue(uid);
      spyOn(TestBed.inject(MyAgentService), 'onboardingContext').and.returnValue(uid);
      f.componentRef.setInput('owner', uid);
      page.period.set(periodFor(new Date(2026, 11, 15), 0, profile === 'exempt'));
      f.detectChanges();
      http.expectOne(r => r.url.endsWith('/overview')).flush({...view, exportCount: 0});
      f.detectChanges();
      expect(button()?.disabled).toBeTrue();
      expect(host.textContent).toContain('אין מסמכים מוכנים להורדה בתקופה זו');
      button()!.click();
      http.expectNone(r => r.url.endsWith('/zip'));
      page.reload();
      http.expectOne(r => r.url.endsWith('/overview')).flush({...view, version:'new'});
      f.detectChanges();
      expect(button()?.disabled).toBeFalse();
      button()!.click();
      const blob = new Blob(['test']);
      http.expectOne(r => r.url.endsWith('/zip') && r.params.get('period') === (profile === 'exempt' ? '2026M12' : '2026-11') &&
        r.params.get('version') === 'new').flush(blob);
      expect(files.downloadFile).toHaveBeenCalledOnceWith(
        profile === 'exempt' ? 'מסמכים דצמבר 2026.zip' : 'מסמכים נובמבר–דצמבר 2026.zip', blob);
      page.reload();
      http.expectOne(r => r.url.endsWith('/overview')).flush({...view, mode:'represented', exportCount:0});
      f.detectChanges();
      expect(button()).toBeNull();
      http.verify();
    });
  }

  it('keeps the ZIP download free of delivery state', () => {
    const { f, http, overview, view, files } = setup();
    overview.flush(view);
    f.detectChanges();
    const page = f.componentInstance;
    page.download();
    http.expectOne((r) => r.url.endsWith('/zip')).flush(new Blob(['test']));
    expect(files.downloadFile).toHaveBeenCalledWith('מסמכים ' + page.period().label + '.zip', jasmine.any(Blob));
    page.period.set({key:'2026',label:'שנתי 2026',startDate:'2026-01-01',endDate:'2026-12-31'});
    f.detectChanges();
    http.expectOne(r => r.url.endsWith('/overview')).flush(view);
    page.download();
    http.expectOne(r => r.url.endsWith('/zip') && r.params.get('period') === '2026').flush(new Blob(['year']));
    expect(files.downloadFile).toHaveBeenCalledWith('מסמכים 2026.zip', jasmine.any(Blob));
    http.expectNone((r) => r.url.endsWith('/delivered'));
    f.detectChanges();
    expect(f.nativeElement.textContent).not.toContain('העברתי');
    http.verify();
  });
});
