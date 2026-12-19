import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, fakeAsync, TestBed, tick } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import Aura from '@primeng/themes/aura';
import { MessageService } from 'primeng/api';
import { Toast } from 'primeng/toast';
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
      providers: [MessageService, provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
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
    paint();
    component.open(row); component.confirm(); submit().flush({ undoToken: 'handle' });
    paint();
    const notice = component.notices()[0];
    fixture.nativeElement.querySelector('.p-toast-message').dispatchEvent(new MouseEvent('mouseenter'));
    tick(9999); expect(component.notices().length).toBe(1);
    tick(1); paint(); expect(component.notices().length).toBe(0);
    expect(fixture.nativeElement.querySelector('.p-toast-message')).toBeNull();
    component.undo(notice);
    http.expectNone(() => true);
  }));
  it('closes only the selected notification and retains the other undo', fakeAsync(() => {
    paint();
    for (const id of ['first', 'second']) {
      component.open({ ...row, externalTransactionId: id });
      component.confirm(); submit().flush({ undoToken: id }); paint();
    }
    fixture.nativeElement.querySelector('.p-toast-close-button').click();
    paint();
    expect(component.notices().map(n => n.token)).toEqual(['second']);
    press('בטל פעולה');
    const undo = http.expectOne(req => req.url.endsWith('/quick-classify/undo'));
    expect(undo.request.body.undoToken).toBe('second');
    undo.flush({ undone: true }); tick(10000);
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
  for (const busy of [true, false]) it('hides database errors on undo, busy=' + busy, fakeAsync(() => {
    paint();
    component.open(row); component.confirm(); submit().flush({ undoToken: 'handle' });
    paint(); press('בטל פעולה');
    http.expectOne(req => req.url.endsWith('/quick-classify/undo')).flush({
      type: busy ? 'undo_busy' : undefined, message: 'Deadlock found when trying to get lock',
    }, { status: busy ? 503 : 500, statusText: 'Error' });
    paint();
    expect(document.body.innerText).toContain(busy ? 'עומס זמני' : 'הפעולה נכשלה');
    expect(document.body.innerText).not.toContain('Deadlock');
    expect(changed).toHaveBeenCalledTimes(1);
    expect(component.busy()).toBeFalse();
    press('הבנתי');
    tick(10000);
  }));
  it('discards the confirmation and undo on client switch', fakeAsync(() => {
    component.open(row); component.confirm(); submit().flush({ undoToken: 'handle' });
    component.open(row); client.next('other'); component.confirm();
    expect(component.notices()).toEqual([]);
    http.expectNone(() => true);
    tick(10000);
  }));
});
