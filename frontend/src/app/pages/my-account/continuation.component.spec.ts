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
    const agent = { onboardingContext: () => 'owner', inbox: jasmine.createSpy().and.resolveTo({}) };
    TestBed.configureTestingModule({
      imports: [ContinuationComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        provideRouter([]),
        { provide: MyAgentService, useValue: agent },
        { provide: TransactionsService, useValue: { notifyClassificationChanged: changed } },
      ],
    });
    const f = TestBed.createComponent(ContinuationComponent);
    f.componentRef.setInput('owner', 'owner');
    f.componentRef.setInput('business', '123');
    const http = TestBed.inject(HttpTestingController);
    const request = (path = 'continuation') =>
      http.expectOne((r) => r.url.endsWith('/' + path) && r.params.get('business') === '123');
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
  it('opens manual review with the saved notice and offers no retry for it', fakeAsync(() => {
    const { f, http } = setup({
      count: 0, batch: null,
      manualReview: [{ id: 'manual-1', merchant: 'פיזבק טכנולו-י', date: '2026-11-30' }],
    });
    const root: HTMLElement = f.nativeElement;
    const link = root.querySelector('a')!;
    expect(link.getAttribute('href')).toBe('/agent/chat?classificationNotice=manual-1');
    root.style.display = 'block';
    for (const width of [320, 1024]) {
      root.style.width = width + 'px';
      const banner = root.querySelector('.card')!.getBoundingClientRect();
      const linkBounds = link.getBoundingClientRect();
      expect(linkBounds.height).toBeGreaterThan(0);
      expect(linkBounds.left).toBeGreaterThanOrEqual(banner.left);
      expect(linkBounds.right).toBeLessThanOrEqual(banner.right);
    }
    expect(root.textContent).toContain('פיזבק טכנולו-י');
    expect(root.textContent).not.toContain('בדיקה חוזרת');
    expect(root.textContent).not.toContain('המשך סיווג');
    http.verify();
    f.destroy();
  }));
  for (const count of [0, 11]) {
    it(`hides unresolved outcomes while retaining ${count} unanswered questions`, fakeAsync(() => {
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
        expect(root.querySelector('.card')?.textContent).toContain('נשארו 11 תנועות להבהרה');
        expect(root.querySelector('.card button')?.textContent).toContain('המשך סיווג');
      } else {
        expect(root.querySelector('.card')).toBeNull();
      }
      f.destroy();
      http.verify();
    }));
  }
  it('saves even unfinished text on X and restores the cursor without submitting', fakeAsync(() => {
    const { f, c, request, http } = setup();
    c.move(1, true);
    flushMicrotasks();
    expect(c.current.id).toBe('b');
    const skip = request('draft');
    expect(skip.request.body.cursor).toBe('b');
    skip.flush({ version: 'v2' });
    flushMicrotasks();
    f.detectChanges();
    const text = f.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    text.value = 'קנייה למשרד';
    text.dispatchEvent(new Event('input'));
    f.detectChanges();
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
    expect(c.completed()?.business).toBe(1);
    f.detectChanges();
    expect(f.nativeElement.querySelector('.checking')).toBeNull();
    expect(f.nativeElement.querySelector('.card').textContent).toContain('עסקיות 1');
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
    agent.onboardingContext = () => 'other';
    tick(601);
    f.destroy();
    http.verify();
  }));
});
