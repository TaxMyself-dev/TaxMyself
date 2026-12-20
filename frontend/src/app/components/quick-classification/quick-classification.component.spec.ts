import { GenericService } from '../../services/generic.service';
import { MyPermissionsService } from '../../services/my-permissions.service';
import { ClassifyTranComponent } from '../classify-tran/classify-tran.component';
import { of } from 'rxjs';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, fakeAsync, TestBed, tick } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import Aura from '@primeng/themes/aura';
import { MessageService } from 'primeng/api';
import { Toast } from 'primeng/toast';
import { providePrimeNG } from 'primeng/config';
import { computed, signal } from '@angular/core';
import { TransactionsService } from '../../pages/transactions/transactions.page.service';
import { TransactionCacheService } from '../../services/transaction-cache.service';
import { BehaviorSubject, ReplaySubject, Subject } from 'rxjs';
import { AuthService } from '../../services/auth.service';
import { ClientPanelService } from '../../services/clients-panel.service';
import { MyAccountPage } from '../../pages/my-account/my-account.page';
import { TransactionsPage } from '../../pages/transactions/transactions.page';
import { QuickClassificationComponent } from './quick-classification.component';

describe('Quick classification', () => {
  const frame = window.frameElement as HTMLElement;
  const original = frame.style.cssText;
  const hydrated = document.documentElement.classList.contains('hydrated');
  beforeAll(() => document.documentElement.classList.add('hydrated'));
  afterAll(() => {
    frame.style.cssText = original;
    if (!hydrated) document.documentElement.classList.remove('hydrated');
  });
  let fixture: ComponentFixture<QuickClassificationComponent>;
  let component: QuickClassificationComponent;
  let http: HttpTestingController;
  let client: BehaviorSubject<string | null>;
  let changed: jasmine.Spy;
  const options = [{ value: '111', name: 'נגרות' }, { value: '222', name: 'צילום' }];
  const businesses = signal(options);
  const mobile = signal(false);
  beforeEach(() => {
    client = new BehaviorSubject(null);
    TestBed.configureTestingModule({
      teardown: { destroyAfterEach: true },
      imports: [ClassifyTranComponent, QuickClassificationComponent, NoopAnimationsModule],
      providers: [MessageService, provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        providePrimeNG({ theme: { preset: Aura } }),
         { provide: GenericService, useValue: { businessSelectItems: businesses, isMobile: mobile } },
        { provide: MyPermissionsService, useValue: { getMyPermissions: () => of([]) } },
        { provide: AuthService, useValue: { getActiveBusinessNumber: () => '111', getCurrentAuthUser: () => ({ uid: 'owner' }) } },
        { provide: ClientPanelService, useValue: { selectedClientId$: client, getSelectedClientId: () => client.value } }],
    });
    fixture = TestBed.createComponent(QuickClassificationComponent);
    component = fixture.componentInstance;
    changed = jasmine.createSpy();
    component.changed.subscribe(changed);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => { fixture.destroy(); http.verify(); });

  function paint() { fixture.detectChanges(); tick(); fixture.detectChanges(); }
  function press(label: string) {
    paint();
    const button = Array.from(document.querySelectorAll('button')).find(el => el.offsetWidth && el.innerText.trim() === label);
    if (!button) throw Error('Missing button ' + label);
    const box = button.getBoundingClientRect();
    expect(box.left).withContext(label).toBeGreaterThanOrEqual(-1);
    expect(box.right).withContext(label).toBeLessThanOrEqual(innerWidth + 1);
    expect(box.bottom).withContext(label).toBeLessThanOrEqual(innerHeight + 1);
    expect(button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))).withContext(label).toBeTrue();
    button.click();
    paint();
  }
  const submit = () => http.expectOne(req => req.url.endsWith('/quick-classify'));
  const row = { externalTransactionId: 'demo', name: 'עץ', sum: '₪180', businessNumber: 'נגרות', __businessNumberRaw: '111' };

  // Wire the actual refresh methods of both retained Ionic pages. HTTP responses
  // below drive their normal row mapping and filtering without a page reload.
  function attachLists(origin: typeof TransactionsPage | typeof MyAccountPage) {
    const other = TestBed.createComponent(QuickClassificationComponent);
    document.body.appendChild(fixture.nativeElement);
    other.detectChanges();
    const common = {
      transactionService: TestBed.inject(TransactionsService), hasOpenBanking: signal(true),
      destroyRef: { onDestroy: () => () => {} },
      genericService: { addComma: String, businessSelectItems: businesses },
    };
    const home = Object.assign(Object.create(MyAccountPage.prototype), common, {
      transactionRows: new ReplaySubject(1), isLoadingDataTable: signal(false),
      userData: { businessNumber: '111', businessName: 'נגרות', spouseBusinessName: 'צילום' },
    });
    const cash = Object.assign(Object.create(TransactionsPage.prototype), common, {
      reportingPeriodType: { DATE_RANGE: 'range' }, dateService: { getStartAndEndDates: () => ({ startDate: '2026-12-01', endDate: '2026-12-31' }) },
      visibleClassifyTran: signal(false), leftPanelData: signal(null), incomeMode: signal(false), filterData: signal(null),
      authService: { setActiveBusinessNumber: jasmine.createSpy(), getCurrentAuthUser: () => ({ uid: 'owner' }), getActiveBusinessNumber: () => '111' },
      clientPanel: TestBed.inject(ClientPanelService), disconnectedReads$: new Subject(),
      selectedValue: ['classification', 'notClassification'], filteredIncomesData: signal([]), filteredExpensesData: signal([]),
      incomeSnapshotReady: signal(false), expenseSnapshotReady: signal(false), incomeLoading: signal(false),
      expenseLoading: signal(false), incomeLoadFailed: signal(false), expenseLoadFailed: signal(false),
    });
    fixture.componentRef.setInput('listLoading', origin === MyAccountPage ? home.isLoadingDataTable :
      computed(() => cash.incomeLoading() || cash.expenseLoading()));
    let homeRows: any[];
    home.transactionRows.subscribe(rows => homeRows = rows);
    (origin === MyAccountPage ? component : other.componentInstance).changed.subscribe(() => home.getTransToClassify());
    (origin === TransactionsPage ? component : other.componentInstance).changed.subscribe(() => cash.getTransactions(null));
    return {
      cash,
      update: (businessNumber: string, category: string | null) => {
        const item = { ...row, sum: -180, businessNumber, category };
        http.expectOne(r => r.url.endsWith('/get-incomes')).flush([]);
        paint();
        expect(component.loadingFor(row)).toBeTrue();
        http.expectOne(r => r.url.endsWith('/get-expenses')).flush([item]);
        http.expectOne(r => r.url.endsWith('/get-trans-to-classify')).flush(category ? [] : [item]);
        expect(cash.filteredExpensesData()[0].category).toBe(category ?? 'טרם סווג');
        expect(cash.filteredExpensesData()[0].__businessNumberRaw).toBe(businessNumber);
        expect(homeRows.map(r => r.__businessNumberRaw)).toEqual(category ? [] : [businessNumber]);
      },
      destroy: () => other.destroy(),
    };
  }

  for (const page of [TransactionsPage, MyAccountPage]) for (const width of [320, 390, 1366]) {
    for (const count of [1, 2]) it(page.name + ' ' + width + 'px / ' + count + ' businesses', fakeAsync(() => {
      frame.style.cssText = 'display:block!important;width:' + width + 'px!important;height:640px!important';
      const business = count === 1 ? '111' : '222';
      const replace = count === 2 && page === TransactionsPage;
      const selected = count === 1 ? row : { ...row, businessNumber: 'צילום', __businessNumberRaw: business,
        ...(replace ? { category: 'ציוד', subCategory: 'עדשה' } : {}) };
      businesses.set(options.slice(0, count));
      mobile.set(width < 768);
      const lists = attachLists(page);
      const invalidate = spyOn(TestBed.inject(TransactionCacheService), 'invalidate').and.callThrough();
      const instance = Object.assign(Object.create(page.prototype), { quickClassification: component });
      paint();
      expect(innerWidth).toBe(width);
      instance.onQuickClassify(selected);
      press('ביטול');
      http.expectNone(() => true);
      instance.onQuickClassify(selected);
      paint();
      expect(document.body.innerText).toContain(selected.businessNumber);
      if (replace) expect(document.body.innerText).toContain('ציוד / עדשה');
      press(replace ? 'החלף סיווג' : 'אישור סיווג');
      component.confirm();
      const save = submit();
      expect(save.request.body).toEqual(jasmine.objectContaining({ externalTransactionId: 'demo', confirmed: true,
        confirmOverride: replace, businessNumber: business }));
      expect(save.request.headers.get('businessnumber')).toBe(business);
      expect(component.loadingFor(selected)).toBeTrue();
      expect(component.loadingFor({ ...selected, externalTransactionId: 'other' })).toBeFalse();
      save.flush({ classified: true });
      paint();
      expect(component.loadingFor(selected)).toBeTrue();
      expect(fixture.nativeElement.querySelector('.p-toast .pi-spinner')).toBeTruthy();
      lists.update(business, 'שונות');
      paint();
      expect(component.loadingFor(selected)).toBeFalse();
      expect(changed).toHaveBeenCalledTimes(1);
      const toast = fixture.nativeElement.querySelector('.p-toast-bottom-right') as HTMLElement;
      expect(toast.querySelector('.p-toast-message-success .p-toast-close-button')).toBeTruthy();
      const reference = TestBed.createComponent(Toast);
      // TestBed detaches previous root fixtures when creating another root.
      document.body.appendChild(fixture.nativeElement);
      reference.componentRef.setInput('position', 'bottom-right');
      reference.componentRef.setInput('key', 'br');
      reference.detectChanges();
      TestBed.inject(MessageService).add({ key: 'br', severity: 'success', summary: 'הצלחה', detail: 'בדיקה', sticky: true });
      reference.detectChanges(); tick(); reference.detectChanges();
      const standard = reference.nativeElement.querySelector('.p-toast-bottom-right') as HTMLElement;
      const actual = toast.getBoundingClientRect();
      const expected = standard.getBoundingClientRect();
      expect([actual.right, actual.bottom, actual.width]).toEqual([expected.right, expected.bottom, expected.width]);
      expect(fixture.nativeElement.querySelectorAll('.p-toast-message').length).toBe(1);
      reference.destroy();
      tick();
      expect(toast.innerText).toContain('סיווג מהיר בוצע');
      expect(toast.innerText).not.toContain('בטל פעולה');
      expect(invalidate).toHaveBeenCalledTimes(1);
      tick(10000); paint();
      expect(toast.querySelector('.p-toast-message')).toBeNull();

      // The home inbox excludes classified rows. Reopen the refreshed cash-flow row.
      const cash = lists.cash;
      cash.onClassifyTransaction(cash.filteredExpensesData()[0], false);
      expect(cash.authService.setActiveBusinessNumber).toHaveBeenCalledWith(business);
      const dialog = TestBed.createComponent(ClassifyTranComponent);
      const render = () => { dialog.detectChanges(); tick(); dialog.detectChanges(); };
      dialog.componentRef.setInput('rowData', cash.leftPanelData());
      dialog.componentRef.setInput('incomeMode', cash.incomeMode());
      dialog.componentRef.setInput('isVisible', cash.visibleClassifyTran());
      dialog.componentInstance.visibleChange.subscribe(event => cash.closeClassyfyTran(event));
      const request = (path: string) => http.expectOne(r => r.url.endsWith('/' + path)
        && r.headers.get('businessnumber') === business);
      const click = (selector: string, label?: string) => {
        const el = Array.from(document.querySelectorAll<HTMLElement>(selector))
          .find(e => e.offsetWidth && (!label || e.textContent.trim() === label));
        if (!el) throw Error('Missing ' + selector + ' ' + label);
        el.scrollIntoView({ block: 'center' });
        el.click(); render();
      };
      render();
      request('get-categories').flush([{ categoryName: 'משרד' }]); render();
      click('.classify-once input');
      click('.advanced-header');
      click('[role="combobox"][aria-label="בחר קטגוריה"]');
      click('[role="option"]', 'משרד');
      request('get-sub-categories').flush([{ categoryName: 'משרד', subCategoryName: 'נייר', id: 32 }]);
      render();
      click('[role="combobox"][aria-label="בחר תת קטגוריה"]');
      click('[role="option"]', 'נייר');
      click('.footer button', 'סיווג תנועה');
      const manual = request('classify-trans');
      expect(manual.request.body).toEqual(jasmine.objectContaining({ externalTransactionId: 'demo',
        businessNumber: business, category: 'משרד', subCategory: 'נייר', isSingleUpdate: true }));
      manual.flush({ type: 'confirm_override' }, { status: 409, statusText: 'Conflict' });
      render();
      http.expectNone(r => r.url.endsWith('/classify-trans'));
      click('.p-confirmdialog button', 'כן, דרוס');
      const retry = request('classify-trans');
      expect(retry.request.body).toEqual({ ...manual.request.body, confirmOverride: true });
      retry.flush({}); render();
      expect(cash.visibleClassifyTran()).toBeFalse();
      http.expectOne(r => r.url.endsWith('/get-incomes')).flush([]);
      http.expectOne(r => r.url.endsWith('/get-expenses')).flush([{ ...row, sum: -180,
        businessNumber: business, category: 'משרד', subCategory: 'נייר' }]);
      expect(cash.filteredExpensesData()[0].category).toBe('משרד');
      expect(cash.filteredExpensesData()[0].__businessNumberRaw).toBe(business);
      dialog.destroy();
      lists.destroy();
      tick(3000);
    }));
  }
  it('invalidates pending reads when classification succeeds', fakeAsync(() => {
    const cache = TestBed.inject(TransactionCacheService);
    const pending = new Subject<any>();
    const old = jasmine.createSpy('stale response');
    cache.read(JSON.stringify(['owner', null, '222']), 'pending', () => pending).subscribe(old);
    paint(); component.open(row); component.confirm(); submit().flush({ classified: true });
    expect(pending.observed).toBeFalse();
    expect(old).not.toHaveBeenCalled();
    tick(10000);
  }));
  it('clears progress and explains a failed refresh after a successful classification', fakeAsync(() => {
    const loading = signal(false);
    fixture.componentRef.setInput('listLoading', loading);
    paint();
    component.open(row); component.confirm(); submit().flush({ classified: true });
    loading.set(true);
    paint();
    expect(component.loadingFor(row)).toBeTrue();
    component.onRefreshError(); loading.set(false); paint();
    expect(component.loadingFor(row)).toBeFalse();
    expect(component.error()).toContain('לא התעדכנה');
    expect(document.body.innerText).toContain('עדכון רשימת התנועות');
    tick(10000);
  }));
  it('shows a Hebrew message if classification exhausts its deadlock retries', fakeAsync(() => {
    paint(); component.open(row); component.confirm();
    submit().flush({ type: 'classify_busy', message: 'Deadlock' }, { status: 503, statusText: 'Busy' });
    paint();
    expect(document.body.innerText).toContain('לא ניתן לסווג');
    expect(document.body.innerText).not.toContain('Deadlock');
    expect(changed).not.toHaveBeenCalled();
  }));
  it('requires a new decision after a concurrent classification, then explains locks', fakeAsync(() => {
    component.open(row); component.confirm();
    submit().flush({ type: 'confirm_override', category: 'משרד', subCategory: 'נייר' }, { status: 409, statusText: 'Conflict' });
    expect(component.pending().category).toBe('משרד');
    expect(changed).not.toHaveBeenCalled();
    component.confirm();
    const retry = submit();
    expect(retry.request.body.expectedCategory).toBe('משרד');
    retry.flush({ type: 'blocked_report_submitted' }, { status: 423, statusText: 'Locked' });
    expect(component.error()).toContain('דוח שכבר הוגש');
    component.close();
    component.open({ ...row, isLocked: true });
    expect(component.error()).toContain('דוח שכבר הוגש');
    expect(changed).not.toHaveBeenCalled();
  }));
  it('discards the confirmation and notification on client switch', fakeAsync(() => {
    component.open(row); component.confirm(); submit().flush({ classified: true });
    component.open(row); client.next('other'); component.confirm();
    paint();
    expect(component.pending()).toBeNull();
    expect(fixture.nativeElement.querySelector('.p-toast-message')).toBeNull();
    http.expectNone(() => true);
    tick(10000);
  }));
});
