import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, fakeAsync, TestBed, tick } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import Aura from '@primeng/themes/aura';
import { providePrimeNG } from 'primeng/config';
import { BehaviorSubject } from 'rxjs';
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
  beforeEach(() => {
    client = new BehaviorSubject(null);
    TestBed.configureTestingModule({
      teardown: { destroyAfterEach: true },
      imports: [QuickClassificationComponent, NoopAnimationsModule],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        providePrimeNG({ theme: { preset: Aura } }),
        { provide: AuthService, useValue: { getCurrentAuthUser: () => ({ uid: 'owner' }) } },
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

  for (const page of [TransactionsPage, MyAccountPage]) for (const width of [320, 390, 1366]) {
    for (const count of [1, 2]) it(page.name + ' ' + width + 'px / ' + count + ' businesses', fakeAsync(() => {
      frame.style.cssText = 'display:block!important;width:' + width + 'px!important;height:640px!important';
      const business = count === 1 ? '111' : '222';
      const selected = count === 1 ? row : { ...row, businessNumber: 'צילום', __businessNumberRaw: business,
        category: 'ציוד', subCategory: 'עדשה' };
      const instance = Object.assign(Object.create(page.prototype), { quickClassification: component });
      paint();
      expect(innerWidth).toBe(width);
      instance.onQuickClassify(selected);
      press('ביטול');
      http.expectNone(() => true);
      instance.onQuickClassify(selected);
      paint();
      expect(document.body.innerText).toContain(selected.businessNumber);
      if (count === 2) expect(document.body.innerText).toContain('ציוד / עדשה');
      press(count === 1 ? 'אישור סיווג' : 'החלף סיווג');
      component.confirm();
      const save = submit();
      expect(save.request.body).toEqual(jasmine.objectContaining({ externalTransactionId: 'demo', confirmed: true,
        confirmOverride: count === 2, businessNumber: business }));
      expect(save.request.headers.get('businessnumber')).toBe(business);
      save.flush({ undoToken: 'handle' });
      paint();
      expect(changed).toHaveBeenCalledTimes(1);
      tick(9999);
      press('בטל פעולה');
      const undo = http.expectOne(req => req.url.endsWith('/quick-classify/undo'));
      expect(undo.request.body).toEqual({ undoToken: 'handle' });
      expect(undo.request.headers.get('businessnumber')).toBe(business);
      undo.flush({ undone: true });
      paint();
      expect(changed).toHaveBeenCalledTimes(2);
      expect(fixture.nativeElement.innerText).toContain('הסיווג המהיר בוטל');
      tick(3000);
    }));
  }
  it('removes undo after ten seconds and rejects late clicks', fakeAsync(() => {
    component.open(row); component.confirm(); submit().flush({ undoToken: 'handle' });
    const notice = component.notices()[0];
    tick(9999); expect(component.notices().length).toBe(1);
    tick(1); expect(component.notices().length).toBe(0);
    component.undo(notice);
    http.expectNone(() => true);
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
  it('discards the confirmation and undo on client switch', fakeAsync(() => {
    component.open(row); component.confirm(); submit().flush({ undoToken: 'handle' });
    component.open(row); client.next('other'); component.confirm();
    expect(component.notices()).toEqual([]);
    http.expectNone(() => true);
    tick(10000);
  }));
});
