import { Component, signal } from '@angular/core';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { By } from '@angular/platform-browser';
import { MessageService } from 'primeng/api';
import { ToastModule } from 'primeng/toast';
import { providePrimeNG } from 'primeng/config';
import Aura from '@primeng/themes/aura';
import { MyAccountPage } from '../../pages/my-account/my-account.page';
import { TransactionsPage } from '../../pages/transactions/transactions.page';
import { AccountAssociationDialogComponent } from './account-association-dialog.component';

@Component({
  standalone: true,
  imports: [AccountAssociationDialogComponent, ToastModule],
  template: `
    <p-toast position="bottom-right" key="br" />
    <p-toast position="bottom-right" key="association" />
    @if (page.visibleAccountAssociationDialog()) {
      <app-account-association-dialog [isVisible]="true" [rowData]="page.leftPanelData()"
        [accounts]="page.accountsList()" (visibleChange)="page.closeAccountAssociation($event)"
        (openAddBillClicked)="page.openAddBill($event)" />
    }`,
})
class Host { page: any; }

describe('Associate a payment method', () => {
  const frame = window.frameElement as HTMLElement;
  const original = frame.style.cssText;
  const hydrated = document.documentElement.classList.contains('hydrated');
  beforeAll(() => document.documentElement.classList.add('hydrated'));
  afterAll(() => {
    frame.style.cssText = original;
    if (!hydrated) document.documentElement.classList.remove('hydrated');
  });

  for (const page of [TransactionsPage, MyAccountPage]) for (const width of [320, 390, 1366]) {
    for (const count of [1, 2]) for (const scenario of ['success', 'server', 'offline']) {
      it([page.name, width, count, scenario].join(' / '), fakeAsync(() => {
        frame.style.cssText = 'display:block!important;width:' + width + 'px!important;height:740px!important';
        expect(innerWidth).toBe(width);
        TestBed.configureTestingModule({
          imports: [Host],
          providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
            provideNoopAnimations(), MessageService, providePrimeNG({ theme: { preset: Aura } })],
        });
        const fixture = TestBed.createComponent(Host);
        fixture.nativeElement.dir = 'rtl';
        const http = TestBed.inject(HttpTestingController);
        const refresh = jasmine.createSpy('refresh');
        const accounts = [{ name: 'נגרות', value: 11 }, { name: 'צילום', value: 22 }].slice(0, count);
        const selected = accounts[count - 1];
        const filters = { month: 12 };
        const instance = fixture.componentInstance.page = Object.assign(Object.create(page.prototype), {
          visibleAccountAssociationDialog: signal(false), leftPanelData: signal(null), accountsList: signal(accounts),
          filterData: signal(filters), getTransactions: refresh, refreshOverview: refresh, visibleAddBill: signal(false),
          transactionService: {getAllBills: () => instance.accountsList.set(accounts)},
        });
        const sourceType = (count === 1) === (page === TransactionsPage) ? 'BANK_ACCOUNT' : 'CREDIT_CARD';
        const sourceName = sourceType === 'BANK_ACCOUNT' ? '00123456' : '0034';
        const sourceRecordId = 80 + count;
        instance.onAssociateAccount({ paymentIdentifier: sourceName, sourceType, sourceRecordId });
        function paint() { fixture.detectChanges(); tick(); fixture.detectChanges(); }
        function click(el: HTMLElement) {
          const box = el.getBoundingClientRect();
          expect(box.width).toBeGreaterThan(0);
          expect(box.left).toBeGreaterThanOrEqual(-1);
          expect(box.right).toBeLessThanOrEqual(innerWidth + 1);
          expect(el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)))
            .withContext(el.textContent).toBeTrue();
          el.click(); paint();
        }
        paint();
        const dialog = fixture.debugElement.query(By.directive(AccountAssociationDialogComponent))
          .componentInstance as AccountAssociationDialogComponent;
        const save = document.querySelector<HTMLButtonElement>('.p-drawer-footer button')!;
        expect(save.disabled).toBeTrue();
        click(document.querySelector<HTMLElement>('.p-drawer .p-select')!);
        const options = Array.from(document.querySelectorAll<HTMLElement>('.p-select-option'));
        expect(options.length).toBe(count);
        click(options.find(o => o.textContent.trim() === selected.name)!);
        expect(dialog.myForm.get('account').value).toBe(selected.value);
        const request = () => {
          click(save);
          expect(save.disabled).toBeTrue();
          expect(document.querySelector('.p-toast-message-error')).toBeNull();
          expect(document.querySelector('.p-drawer .p-select.p-disabled')).toBeTruthy();
          expect(dialog.isLoading()).toBeTrue();
          save.click();
          dialog.associationPaymentMethod(selected.value);
          dialog.openAddBill();
          dialog.onVisibleChange(false);
          expect(instance.visibleAddBill()).toBeFalse();
          expect(instance.visibleAccountAssociationDialog()).toBeTrue();
          const req = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/transactions/' + selected.value + '/sources'));
          expect(req.request.body).toEqual({ sourceName, sourceType, sourceRecordId });
          expect(refresh).not.toHaveBeenCalled();
          return req;
        };
        let req = request();
        if (scenario !== 'success') {
          if (scenario === 'offline') req.error(new ProgressEvent('error'));
          else req.flush({ message: 'internal details' }, { status: 500, statusText: 'Server error' });
          paint();
          expect(instance.visibleAccountAssociationDialog()).toBeTrue();
          expect(dialog.isLoading()).toBeFalse();
          expect(save.disabled).toBeFalse();
          expect(dialog.myForm.get('account').value).toBe(selected.value);
          expect(document.querySelector('.p-drawer .p-select-label').textContent).toContain(selected.name);
          expect(refresh).not.toHaveBeenCalled();
          const error = document.querySelector<HTMLElement>('.p-toast-bottom-right .p-toast-message-error')!;
          expect(error.innerText).toContain(scenario === 'offline' ? 'אין חיבור' : 'לא ניתן לשייך');
          expect(error.innerText).not.toContain('internal details');
          expect(error.getBoundingClientRect().bottom).toBeLessThanOrEqual(innerHeight + 1);
          const toastBox = error.getBoundingClientRect();
          expect(error.contains(document.elementFromPoint(toastBox.x + toastBox.width / 2, toastBox.y + toastBox.height / 2))).toBeTrue();
          req = request();
        }
        req.flush({ id: sourceRecordId });
        paint();
        expect(instance.visibleAccountAssociationDialog()).toBeFalse();
        expect(document.querySelector('.p-drawer')).toBeNull();
        expect(refresh).toHaveBeenCalledTimes(1);
        if (page === TransactionsPage) expect(refresh).toHaveBeenCalledWith(filters);
        expect(document.querySelectorAll('.p-toast-message').length).toBe(1);
        expect(document.querySelector('.p-toast-message-success').textContent).toContain('שויך לחשבון');
        http.verify();
        tick(5000); fixture.destroy(); tick();
      }));
    }
  }
});
