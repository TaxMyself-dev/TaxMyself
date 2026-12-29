import { of } from 'rxjs';
import { signal } from '@angular/core';
import { By } from '@angular/platform-browser';
import { MessageService } from 'primeng/api';
import { GenericService } from '../../services/generic.service';
import { MyPermissionsService } from '../../services/my-permissions.service';
import { AddCategoryComponent } from '../../components/add-category/add-category.component';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { fakeAsync, flushMicrotasks, TestBed, tick } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { MyAgentService } from '../../components/my-agent/my-agent.service';
import { TransactionsService } from '../transactions/transactions.page.service';
import { ContinuationComponent } from './continuation.component';

describe('home clarification dialog', () => {
  let wasHydrated: boolean;
  beforeEach(() => {
    wasHydrated = document.documentElement.classList.contains('hydrated');
  });
  afterEach(() => {
    if (!wasHydrated) document.documentElement.classList.remove('hydrated');
  });
  const question = (id: string) => ({
    id,
    version: 'v1',
    draft: '',
    question: 'מה נקנה?',
    merchant: 'חנות',
    amount: -112,
    currency: 'ILS',
    account: 'ויזה',
    date: '2026-11-15',
    rounds: 0,
  });
  function setup(initial?: Record<string, unknown>) {
    document.documentElement.classList.add('hydrated');
    const changed = jasmine.createSpy();
    const agent = { context: () => 'owner', onboardingContext: () => null };
    TestBed.configureTestingModule({
      imports: [ContinuationComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        provideRouter([]),
        { provide: MyAgentService, useValue: agent },
        MessageService,
        { provide: GenericService, useValue: { businessSelectItems: signal([{ name: 'עסק', value: '123' }]) } },
        { provide: MyPermissionsService, useValue: { getMyPermissions: () => of([]) } },
        { provide: TransactionsService, useValue: { notifyClassificationChanged: changed,
          getClassificationCategories: () => of([]),
          addCategory: () => of([{ id: 5, subCategoryName: 'השכרת אולפן', approvalStatus: 'APPROVED' }]),
        } },
      ],
    });
    const f = TestBed.createComponent(ContinuationComponent);
    f.componentRef.setInput('owner', 'owner');
    f.componentRef.setInput('business', '123');
    f.componentRef.setInput('range', '2026-12-01/2026-12-31');
    const http = TestBed.inject(HttpTestingController);
    const request = (path = 'continuation') =>
      http.expectOne((r) => r.url.endsWith('/' + path) && r.params.get('business') === '123' &&
        r.params.get('range') === '2026-12-01/2026-12-31');
    const c = f.componentInstance;
    f.detectChanges();
    request().flush(initial ?? { count: 2, batch: null, active: true });
    flushMicrotasks();
    f.detectChanges();
    if (initial) return { f, c, request, http, changed, agent };
    c.open();
    request().flush({ count: 2, batch: null, active: true, items: [question('a'), question('b')] });
    flushMicrotasks();
    f.detectChanges();
    tick(0);
    return { f, c, request, http, changed, agent };
  }
  it('keeps the split notice and answer when folded, restores the original rule preference on undo', fakeAsync(() => {
    const { f, c, request, http } = setup();
    c.current.transactions = [question('a'), question('b'), question('c')];
    c.inputText('ציוד לעסק');
    c.split('b');
    expect(c.answered).toBe(0);
    const reply = c.separateFor('b')!;
    c.inputText('פרטי', reply);
    c.toggleRow('b');
    f.detectChanges();
    const root: HTMLElement = f.nativeElement;
    expect(root.querySelector('.preview')?.textContent).toContain('פרטי');
    c.expanded.set(false);
    f.detectChanges();
    expect(root.querySelector('.split-note')?.textContent).toContain('2 מתוך 3');
    expect(root.querySelector('.split-note button')).toBeNull();
    expect(root.querySelector<HTMLInputElement>('#continuation-once')?.disabled).toBeTrue();
    tick(601);
    const draft = request('draft');
    expect(draft.request.body.separate).toEqual([{ id: 'b', draft: 'פרטי' }]);
    draft.flush({version:'v2'});
    flushMicrotasks();
    c.join('b');
    f.detectChanges();
    flushMicrotasks();
    f.detectChanges();
    expect(root.querySelector('.split-note')).toBeNull();
    expect(root.querySelector<HTMLInputElement>('#continuation-once')?.checked).toBeFalse();
    c.setOnce(true);
    c.split('a');
    c.join('a');
    expect(c.current.oneTime).toBeTrue();
    f.destroy();
    http.verify();
  }));

  it('reviews a category request and binds the drawer selection only to the initiating row', fakeAsync(() => {
    const { f, c, http } = setup();
    c.current.transactions = [question('a'), question('b')];
    c.inputText('פרטי');
    c.split('b');
    const reply = c.separateFor('b')!;
    c.inputText('צור קטגוריה הפקות ותת־קטגוריה השכרת אולפן וסווג לשם', reply);
    c.move(1);
    expect(c.drawer?.category).toBe('הפקות');
    expect(c.drawer?.name).toBe('השכרת אולפן');
    f.detectChanges();
    tick(0);
    const drawer = f.debugElement.query(By.directive(AddCategoryComponent)).componentInstance as AddCategoryComponent;
    expect(drawer.mainForm.valid).toBeTrue();
    drawer.addSwitch();
    f.detectChanges();
    tick(0);
    expect(c.drawer).toBeUndefined();
    expect(c.current.pick).toBeUndefined();
    expect(reply.pick?.id).toBe(5);
    expect(c.current.draft).toBe('פרטי');
    f.destroy();
    http.verify();
  }));

  it('allows an entitled owner outside the setup rollout to load an existing question', fakeAsync(() => {
    const { f, c, http, agent } = setup({ count: 1 });
    expect(agent.onboardingContext()).toBeNull();
    c.open();
    http.expectOne(r => r.url.endsWith('/agent-automation/continuation') && r.params.get('details') === '1')
      .flush({ count: 1, items: [question('legacy')] });
    flushMicrotasks();
    expect(c.current.id).toBe('legacy');
    f.destroy();
    http.verify();
  }));

  it('keeps technical retry available after a rejected request', fakeAsync(() => {
    const state = { count: 0, retryable: 1, batch: null };
    const { f, c, http, request } = setup(state);
    c.retryTechnical();
    request('retry').flush({ message: 'AUTOMATION_NOT_READY' }, { status: 409, statusText: 'Not ready' });
    flushMicrotasks();
    request().flush(state);
    flushMicrotasks();
    f.detectChanges();
    expect(c.busy()).toBeFalse();
    expect(f.nativeElement.querySelector('[role=alert]').textContent).toContain('פרטי העסק');
    expect(f.nativeElement.querySelector('button').disabled).toBeFalse();
    f.destroy();
    http.verify();
  }));

  it('collapses only the ordinary clarification prompt on mobile', fakeAsync(() => {
    const { f, c, http } = setup({count: 15, batch: null});
    f.componentRef.setInput('compact', true);
    f.detectChanges();
    const host: HTMLElement = f.nativeElement;
    expect(host.querySelector('.card')).toBeNull();
    expect(host.querySelector('button')?.textContent).toContain('המשך סיווג · 15 שאלות');
    c.status.set({...c.status()!, manualReviewCount: 2});
    f.detectChanges();
    expect(host.querySelector('.card a')?.textContent).toContain('2 תנועות דורשות סיווג ידני');
    expect(host.querySelector('.card a')?.getAttribute('href')).toBe('/transactions');
    f.destroy();
    http.verify();
  }));

  it('shows an aggregate manual action without listing individual transactions', fakeAsync(() => {
    const { f, c, http } = setup({
      count: 9, drafts: 2, batch: null, manualReviewCount: 1,
      manualReview: [{ id: 'manual-1', merchant: 'ספק לדוגמה', date: '2026-11-30' }],
    });
    const root: HTMLElement = f.nativeElement;
    expect(root.querySelector('.card strong')?.textContent).toBe('נשארו 9 שאלות להבהרה');
    expect(root.querySelector('.card span')?.textContent).toContain('כמה תשובות קצרות');
    expect(root.querySelector('.card a')?.textContent).toContain('תנועה אחת דורשת סיווג ידני');
    expect(root.textContent).not.toContain('ספק לדוגמה');
    expect(root.querySelector('.card button')?.textContent).toContain('המשך סיווג');
    c.status.set({...c.status()!, count: 0});
    f.detectChanges();
    expect(root.querySelector('.card a')).toBeTruthy();
    expect(root.querySelector('.card button')).toBeNull();
    http.verify();
    f.destroy();
  }));
  for (const count of [0, 9]) {
    it('ignores legacy review links while keeping ' + count + ' real questions', fakeAsync(() => {
      const { f, http } = setup({
        count, batch: null,
        manualReview: [{ id: 'old', merchant: 'legacy', date: '2026-11-30' }],
      });
      const root: HTMLElement = f.nativeElement;
      expect(root.querySelector('a')).toBeNull();
      expect(root.textContent).not.toContain('legacy');
      if (count) {
        expect(root.textContent).toContain('נשארו 9 שאלות להבהרה');
        expect(root.textContent).toContain('המשך סיווג');
      } else expect(root.querySelector('.card')).toBeNull();
      http.verify();
      f.destroy();
    }));
  }
  for (const count of [0, 11]) {
    it(`permits retry for technical failures while retaining ${count} unanswered questions`, fakeAsync(() => {
      const batch = { run: 'r', pending: 23, total: 23, business: 0, private: 0, waiting: 0 };
      const { f, request, http } = setup({ count, batch });
      tick(4000);
      request().flush({ count, retryable: 23, batch: { ...batch, pending: 0 } });
      flushMicrotasks();
      f.detectChanges();
      const root: HTMLElement = f.nativeElement;
      expect(root.textContent).not.toContain('הבדיקה הסתיימה');
      expect(root.textContent).not.toContain('הבדיקה לא הושלמה');
      expect(root.textContent).not.toContain('תנועות השתנו או לא סווגו');
      expect(root.textContent).not.toContain('בדיקה חוזרת');
      if (count) {
        expect(root.querySelector('.card')?.textContent).toContain('נשארו 11 שאלות להבהרה');
        expect(root.querySelector('.card button')?.textContent).toContain('המשך סיווג');
      }
      expect(root.textContent).toContain('תקלה טכנית מנעה סיווג של 23 תנועות');
      const retry = Array.from(root.querySelectorAll('button')).find(button => button.textContent?.includes('ניסיון נוסף'))!;
      retry.click();
      retry.click();
      const queued = request('retry');
      expect(queued.request.method).toBe('POST');
      expect(queued.request.body).toEqual({});
      queued.flush({ run: 'again', queued: 23 });
      flushMicrotasks();
      request().flush({ count, batch: { ...batch, run: 'again' } });
      flushMicrotasks();
      f.detectChanges();
      expect(root.querySelector('.checking')).toBeTruthy();
      expect(root.textContent).not.toContain('ניסיון נוסף');
      f.destroy();
      http.verify();
    }));
  }
  it('shows the grouped transactions and submits a single question identifier', fakeAsync(() => {
    const { f, c, request, http } = setup({ count: 1, batch: null });
    const first = question('a');
    c.open();
    request().flush({
      count: 1,
      batch: null,
      items: [{
        ...first,
        transactions: [
          { ...first, date: '2026-11-15T09:15:00', note: '{"referenceId":"raw-id"}' },
          { ...question('b'), date: '2026-11-16T17:30:00', note: '{"dealDescription":"חניה","referenceId":"raw-id"}' },
          { ...question('c'), date: '2026-11-15T10:45:00', note: 'חנות' },
        ],
      }],
    });
    flushMicrotasks();
    f.detectChanges();
    tick(0);
    const dialog = f.nativeElement.querySelector('[role="dialog"]') as HTMLElement;
    const toggle = dialog.querySelector<HTMLButtonElement>('.toggle-payments')!;
    expect(dialog.querySelectorAll('.payment .line').length).toBe(1);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.textContent).toContain('עוד 2 תנועות');
    expect(dialog.textContent).toContain('התשובה תחול על כל 3 התנועות');
    toggle.click();
    f.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const rows = Array.from(dialog.querySelectorAll('.payment .line'));
    const bounds = dialog.getBoundingClientRect();
    expect(bounds.width).toBeGreaterThan(0);
    expect(rows.length).toBe(3);
    expect(rows[0].textContent).toContain('15.11.2026');
    expect(rows[0].textContent).toContain('ויזה');
    expect(rows[0].textContent).toContain('112.00');
    expect(rows[0].textContent).toContain('09:15');
    expect(rows[1].textContent).toContain('חניה');
    expect(rows[1].textContent).not.toContain('17:30');
    expect(rows[2].textContent).toContain('10:45');
    expect(rows[2].textContent).not.toContain('חנות');
    expect(dialog.textContent).not.toContain('raw-id');
    for (const row of rows) {
      const rect = row.getBoundingClientRect();
      expect(rect.height).toBeGreaterThan(0);
      expect(rect.left).toBeGreaterThanOrEqual(bounds.left);
      expect(rect.right).toBeLessThanOrEqual(bounds.right);
    }
    expect(dialog.textContent).toContain('התשובה תחול על כל 3 התנועות');
    toggle.click();
    f.detectChanges();
    expect(dialog.querySelectorAll('.payment .line').length).toBe(1);
    c.inputText('ציוד לעסק');
    void c.submit();
    flushMicrotasks();
    request('draft').flush({ version: 'v2' });
    flushMicrotasks();
    const submitted = request('submit');
    expect(submitted.request.body).toEqual({ items: [{ id: 'a', version: 'v2' }] });
    submitted.flush({ run: 'r', queued: 3 });
    flushMicrotasks();
    request().flush({ count: 0, batch: null });
    flushMicrotasks();
    http.verify();
    f.destroy();
  }));
  it('saves even unfinished text on X and restores the cursor without submitting', fakeAsync(() => {
    const { f, c, request, http } = setup();
    c.current.transactions = [question('a'), question('extra')];
    f.detectChanges();
    f.nativeElement.querySelector('.toggle-payments').click();
    f.detectChanges();
    expect(f.nativeElement.querySelectorAll('.payment .line').length).toBe(2);
    c.move(1, true);
    flushMicrotasks();
    expect(c.expanded()).toBeFalse();
    expect(c.current.id).toBe('b');
    const skip = request('draft');
    expect(skip.request.body.cursor).toBe('b');
    skip.flush({ version: 'v2' });
    flushMicrotasks();
    f.detectChanges();
    const text = f.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    const height = text.offsetHeight;
    expect(height).toBe(48);
    text.value = 'קנייה למשרד\nציוד לעסק\nתשלום נוסף';
    text.dispatchEvent(new Event('input'));
    f.detectChanges();
    expect(text.offsetHeight).toBeGreaterThan(height);
    expect(text.scrollHeight).toBeLessThanOrEqual(text.clientHeight + 1);
    c.inputText('ציוד למשרד '.repeat(30));
    f.detectChanges();
    flushMicrotasks();
    expect(text.offsetHeight).toBeGreaterThan(height);
    expect(text.scrollHeight).toBeLessThanOrEqual(text.clientHeight + 1);
    text.value = 'קנייה למשרד';
    text.dispatchEvent(new Event('input'));
    f.detectChanges();
    expect(text.offsetHeight).toBe(height);
    f.nativeElement.querySelector('.close-draft button').click();
    flushMicrotasks();
    const draft = request('draft');
    expect(draft.request.body).toEqual({ id: 'b', draft: text.value, version: 'v1', cursor: 'b' });
    expect(c.visible()).toBeTrue();
    draft.flush({ version: 'v2' });
    flushMicrotasks();
    expect(c.visible()).toBeFalse();
    request().flush({ count: 2, drafts: 1, batch: null });
    flushMicrotasks();
    c.open();
    request().flush({
      count: 2,
      drafts: 1,
      batch: null,
      cursor: 'b',
      items: [question('a'), { ...question('b'), draft: text.value }],
    });
    flushMicrotasks();
    expect(c.current.draft).toBe('קנייה למשרד');
    f.destroy();
    http.verify();
  }));
  it('keeps a fixed list, confirms deletion and submits only answered ids including the last answer once', fakeAsync(() => {
    const { f, c, request, http, changed } = setup();
    c.inputText('פרטי');
    c.move(1, true);
    expect(c.confirmSkip).toBeTrue();
    expect(c.index).toBe(0);
    c.move(1, true);
    flushMicrotasks();
    request('draft').flush({ version: 'v2' });
    flushMicrotasks();
    tick(4000);
    request().flush({ count: 3, batch: null, active: false });
    flushMicrotasks();
    expect(c.items.length).toBe(2);
    expect(c.current.id).toBe('b');
    c.inputText('ציוד');
    c.submit();
    c.submit();
    flushMicrotasks();
    request('draft').flush({ version: 'v3' });
    flushMicrotasks();
    const send = request('submit');
    expect(send.request.body.items).toEqual([{ id: 'b', version: 'v3' }]);
    send.flush({ run: 'r', queued: 1, skipped: 0 });
    flushMicrotasks();
    expect(c.visible()).toBeFalse();
    request().flush({ count: 2, batch: { run: 'r', pending: 1, total: 1 } });
    flushMicrotasks();
    f.detectChanges();
    expect(f.nativeElement.querySelector('.checking .pi-spin.pi-spinner')).toBeTruthy();
    expect(f.nativeElement.querySelector('.checking').textContent).toContain('הסוכן בודק');
    changed.calls.reset();
    tick(4000);
    request().flush({ count: 2, retryable: 1,
      batch: { run: 'r', pending: 0, total: 2, business: 1, private: 0, waiting: 0 } });
    flushMicrotasks();
    expect(changed).toHaveBeenCalledOnceWith('owner');
    f.detectChanges();
    expect(f.nativeElement.querySelector('.checking')).toBeNull();
    expect(f.nativeElement.querySelector('.card').textContent).not.toContain('עסקיות 1');
    expect(f.nativeElement.querySelector('.card').textContent).not.toContain('תנועות השתנו או לא סווגו');
    f.destroy();
    http.verify();
  }));
  it('keeps text visible after failed save and retries X', fakeAsync(() => {
    const { c, f, http, request } = setup();
    c.inputText('חומרים');
    c.close();
    flushMicrotasks();
    request('draft').flush({}, { status: 503, statusText: 'offline' });
    flushMicrotasks();
    expect(c.visible()).toBeTrue();
    expect(c.current.draft).toBe('חומרים');
    expect(c.error()).toBeTruthy();
    c.close();
    flushMicrotasks();
    request('draft').flush({ version: 'ok' });
    flushMicrotasks();
    request().flush({ count: 2, batch: null });
    flushMicrotasks();
    expect(c.visible()).toBeFalse();
    f.destroy();
    http.verify();
  }));
  it('keeps navigation, long merchant names and the answer field within the dialog', fakeAsync(() => {
    const { c, f, http } = setup();
    c.current.merchant = 'אבג'.repeat(80);
    expect(f.nativeElement.querySelector('.toggle-payments')).toBeNull();
    f.detectChanges();
    tick(100);
    const dialog = f.nativeElement.querySelector('.p-dialog') as HTMLElement;
    expect(dialog.clientWidth).toBeGreaterThan(0);
    for (const width of [320, 390, 800]) {
      dialog.style.width = width + 'px';
      for (const el of Array.from(dialog.querySelectorAll<HTMLElement>('.body,.payment,.navigation,.send,.heading'))) {
        expect(el.clientWidth).toBeGreaterThan(0);
        expect(el.scrollWidth)
          .withContext(el.className + ' ' + width)
          .toBeLessThanOrEqual(el.clientWidth + 1);
      }
    }
    f.destroy();
    http.verify();
  }));
  it('does not overwrite a changed question or trap the user on a failed save', fakeAsync(() => {
    const { c, f, http, request } = setup();
    c.inputText('ציוד');
    c.close();
    flushMicrotasks();
    request('draft').flush({}, { status: 409, statusText: 'Conflict' });
    flushMicrotasks();
    expect(c.visible()).toBeTrue();
    expect(c.conflict()).toBeTrue();
    c.discard();
    request().flush({ count: 1, batch: null });
    flushMicrotasks();
    expect(c.visible()).toBeFalse();
    f.destroy();
    http.verify();
  }));
  it('stops queued writes after an owner switch', fakeAsync(() => {
    const { c, f, http, agent } = setup();
    c.inputText('עסק');
    agent.context = () => 'other';
    tick(601);
    f.destroy();
    http.verify();
  }));
});
