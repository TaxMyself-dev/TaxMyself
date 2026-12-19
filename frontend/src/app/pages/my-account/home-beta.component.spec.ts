import { MyAgentService } from '../../components/my-agent/my-agent.service';
import { provideRouter, Router } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { GenericService } from '../../services/generic.service';
import { FilesService } from '../../services/files.service';
import { HomeBetaComponent, periodFor } from './home-beta.component';
import { MyAccountPage } from './my-account.page';

describe('Home beta', () => {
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
  it('keeps the original home for a real client under an administrator', () => {
    const page: any = {
      userData: { firebaseId: 'client', role: ['ADMIN'], isDemo: false },
      isDelegatedClientView: () => true,
      authService: { canAdminOperateViewingDemoUser: () => false },
    };
    expect(MyAccountPage.prototype.canPreviewHome.call(page)).toBeFalse();
    page.userData.isDemo = true;
    page.authService.canAdminOperateViewingDemoUser = () => true;
    expect(MyAccountPage.prototype.canPreviewHome.call(page)).toBeTrue();
  });
  function fixture(bankConnected = true, multipleBusinesses = false) {
    const files = { downloadFile: jasmine.createSpy() };
    TestBed.configureTestingModule({
      imports: [HomeBetaComponent],
      providers: [
        provideRouter([]),
        { provide: MyAgentService, useValue: { onboardingContext: () => 'demo' } },
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        {
          provide: GenericService,
          useValue: { businesses: () => [
            { businessName: 'סטודיו', businessNumber: '123' },
            ...(multipleBusinesses ? [{ businessName: 'עסק נוסף', businessNumber: '456' }] : []),
          ] },
        },
        { provide: FilesService, useValue: files },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const f = TestBed.createComponent(HomeBetaComponent);
    f.componentRef.setInput('owner', 'demo');
    f.componentRef.setInput('bankConnected', bankConnected);
    f.detectChanges();
    return { f, http, files };
  }
  function setup() {
    const { f, http, files } = fixture();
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
      paper: 0,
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
    return { f, http, overview, view, files };
  }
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
    spyOn(TestBed.inject(MyAgentService), 'onboardingContext').and.returnValue(null);
    overview.flush({ ...view, banking: false, connected: false, rows: [], mode: 'undecided' });
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('לחיבור בנק וכרטיסי אשראי');
    expect(f.nativeElement.textContent).not.toContain('לבחירת אופן הניהול');
    f.componentRef.setInput('canConnect', false);
    f.detectChanges();
    expect(f.nativeElement.querySelector('.invitation app-p-button')).toBeNull();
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
      expect(root.textContent).toContain('הורדת ZIP');
      expect(root.textContent).toContain('חיפוש התאמות');
      expect(root.textContent).toContain('מסמך לדוגמה');
      expect(!!root.querySelector('.delivery')).toBe(mode === 'external');
    }
    http.verify();
  });
  it('clears stale details and cancels a late response on period change without enrolling', () => {
    const { f, http, overview, view } = setup();
    const page = f.componentInstance;
    page.period.set(page.periods[1]);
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
  it('does not mark a download as delivery; only explicit confirmation sends the version', () => {
    const { f, http, overview, view, files } = setup();
    overview.flush(view);
    f.detectChanges();
    const page = f.componentInstance;
    page.download();
    http.expectOne((r) => r.url.endsWith('/zip')).flush(new Blob(['test']));
    expect(files.downloadFile).toHaveBeenCalled();
    http.expectNone((r) => r.url.endsWith('/delivered'));
    page.confirmDelivery();
    const confirm = http.expectOne((r) => r.url.endsWith('/delivered'));
    expect(confirm.request.body).toEqual(
      jasmine.objectContaining({ version: '1', confirmed: true, business: '123' })
    );
    confirm.flush({ ok: true });
    http.expectOne((r) => r.url.endsWith('/overview')).flush({ ...view, delivered: true });
    http.verify();
  });
});
