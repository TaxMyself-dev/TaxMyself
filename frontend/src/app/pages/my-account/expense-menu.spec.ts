import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';
import { providePrimeNG } from 'primeng/config';
import Aura from '@primeng/themes/aura';
import { ToastModule } from 'primeng/toast';
import { MenuButtonComponent } from '../../components/menu-button/menu-button.component';
import { BankingNotificationService } from '../../components/open-banking-management/banking-notification.service';
import { BankingToastContentComponent } from '../../components/open-banking-management/banking-toast-content.component';

@Component({
  standalone: true,
  imports: [ToastModule, BankingToastContentComponent, MenuButtonComponent],
  template: `
    <p-toast position="bottom-right" key="banking">
      <ng-template pTemplate="message" let-message><app-banking-toast-content [message]="message" /></ng-template>
    </p-toast>
    <app-menu-button style="position:fixed;right:12px;top:28vh" icon="pi pi-plus" ariaLabel="הוספת הוצאה / מסמך" title="הוספת הוצאה / מסמך"
      popupClass="home-expense-menu" keepOpenOn="p-toast[key=banking] .p-toast-close-button"
      [items]="items" [positions]="[
        {originX:'start',originY:'bottom',overlayX:'start',overlayY:'top',offsetY:8},
        {originX:'end',originY:'bottom',overlayX:'end',overlayY:'top',offsetY:8},
        {originX:'start',originY:'top',overlayX:'start',overlayY:'bottom',offsetY:-8}
      ]" />
  `,
})
class ExpenseHost {
  readonly select = jasmine.createSpy('select');
  readonly items = ['הוצאה ידנית', 'העלאה מהירה ל-Drive', 'צילום והעלאה ל-Drive']
    .map(label => ({type:'action' as const, label, action: () => this.select(label)}));
}

describe('Home expense menu with a banking notification', () => {
  const viewport = window.frameElement as HTMLElement;
  const original = viewport.style.cssText;
  const html = document.documentElement;
  const hydrated = html.classList.contains('hydrated');
  const dir = html.dir;
  afterEach(() => {
    viewport.style.cssText = original;
    html.dir = dir;
    if (!hydrated) html.classList.remove('hydrated');
  });

  for (const [width, height] of [[320,568],[390,844],[1366,768]]) {
    it('keeps actions clickable and dismisses only the notice at ' + width, async () => {
      viewport.style.cssText = `display:block!important;width:${width}px!important;height:${height}px!important`;
      html.classList.add('hydrated');
      html.dir = 'rtl';
      TestBed.configureTestingModule({
        imports: [ExpenseHost, NoopAnimationsModule],
        providers: [MessageService, provideRouter([]), providePrimeNG({theme:{preset:Aura}})],
      });
      const fixture = TestBed.createComponent(ExpenseHost);
      const render = async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        await new Promise(resolve => setTimeout(resolve, 200));
        fixture.detectChanges();
      };
      const find = (selector: string) => document.querySelector<HTMLElement>(selector)!;
      const hit = (node: HTMLElement) => {
        const box = node.getBoundingClientRect();
        const target = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        expect(node.contains(target)).withContext(node.className + ' covered by ' + target?.tagName + '.' + target?.className).toBeTrue();
      };
      await render();
      expect(innerWidth).toBe(width);
      const notify = () => TestBed.inject(BankingNotificationService).support({
        code:'OB-03', errorId:'sample-transaction-sync-error', message:'לא הצלחנו להשלים את הפעולה. המידע הקיים נשמר. אפשר לנסות שוב.',
      }, {enabled:()=>true, busy:()=>false, run:()=>{}});
      notify();
      await render();
      const trigger = find('app-menu-button button');
      hit(trigger);
      trigger.click();
      await render();
      const rows = Array.from(document.querySelectorAll<HTMLElement>('.home-expense-menu [role=menuitem]'));
      expect(rows.length).toBe(3);
      if (width === 320) {
        const notice = find('.p-toast-message').getBoundingClientRect();
        expect(rows.some(row => {
          const rect = row.getBoundingClientRect();
          const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
          return x > notice.left && x < notice.right && y > notice.top && y < notice.bottom;
        })).withContext('At least one action must overlap the banking notification').toBeTrue();
      }
      rows.forEach(hit);
      const close = find('p-toast .p-toast-close-button');
      hit(close);
      (close.querySelector('svg') ?? close).dispatchEvent(new MouseEvent('click', {bubbles:true}));
      await render();
      expect(find('.p-toast-message')).toBeNull();
      expect(find('.home-expense-menu')).toBeTruthy();
      rows[0].click();
      await render();
      expect(fixture.componentInstance.select).toHaveBeenCalledOnceWith('הוצאה ידנית');
      expect(find('.home-expense-menu')).toBeNull();
      trigger.click();
      await render();
      notify();
      await render();
      find('.p-toast-message').click();
      await render();
      expect(find('.home-expense-menu')).toBeNull();
      expect(find('.p-toast-message')).toBeTruthy();
    });
  }
});
