import { provideRouter } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { GenericService } from '../../services/generic.service';
import { FilesService } from '../../services/files.service';
import { HomeBetaComponent, periodFor } from './home-beta.component';
import { MyAccountPage } from './my-account.page';

describe('Home beta', () => {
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
  function setup() {
    const files = { downloadFile: jasmine.createSpy() };
    TestBed.configureTestingModule({
      imports: [HomeBetaComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        {
          provide: GenericService,
          useValue: { businesses: () => [{ businessName: 'סטודיו', businessNumber: '123' }] },
        },
        { provide: FilesService, useValue: files },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const f = TestBed.createComponent(HomeBetaComponent);
    f.componentRef.setInput('owner', 'demo');
    f.componentRef.setInput('bankConnected', true);
    f.detectChanges();
    http.expectOne((r) => r.url.endsWith('/enter')).flush({ ok: true });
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
      expect(area.scrollWidth).toBeLessThanOrEqual(area.clientWidth + 1);
      expect(root.querySelectorAll('.payment').length).toBe(2);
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
    expect(root.textContent).toContain('לחיבור בנק');
    expect(root.querySelector('.metrics')).toBeNull();
    http.verify();
  });
  it('clears stale details and cancels a late response on period change without enrolling twice', () => {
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
    expect(f.nativeElement.textContent).toContain('לבחירת אופן הניהול');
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
