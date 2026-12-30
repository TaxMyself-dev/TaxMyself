import { SetupHostComponent } from '../agent-setup/setup-host.component';
import { DemoDataComponent } from '../../shared/demo-data/demo-data.component';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { By } from '@angular/platform-browser';
import { IonicModule } from '@ionic/angular';
import { MessageService } from 'primeng/api';
import { DialogService } from 'primeng/dynamicdialog';
import { providePrimeNG } from 'primeng/config';
import { appTheme } from '../../theme-preset';
import { GenericService } from '../../services/generic.service';
import { AuthService } from '../../services/auth.service';
import { AdminAiCostsComponent } from './admin-ai-costs.component';
import { AdminFeezbackComponent } from './admin-feezback.component';
import { AdminShaamAllocationsComponent } from './admin-shaam-allocations.component';
import { AdminContentComponent } from './admin-content.component';
import { AdminDocumentationComponent } from './admin-documentation.component';
import { AdminTaxFileComponent } from './admin-tax-file.component';
import { TransManagementComponent } from '../../shared/trans-management/trans-management.component';
import { AdminPanelPage } from './admin-panel.page';
import { AdminBillingComponent } from '../../shared/admin-billing/admin-billing.component';
import { BookingAccountCatalogComponent } from '../../shared/booking-account-catalog/booking-account-catalog.component';

describe('Admin action layout', () => {
  const viewport = window.frameElement as HTMLElement;
  const original = viewport.style.cssText;
  const html = document.documentElement;
  const hydrated = html.classList.contains('hydrated');
  const dir = html.dir;
  const initialTheme = html.getAttribute('data-theme');
  afterEach(() => {
    viewport.style.cssText = original;
    html.dir = dir;
    if (initialTheme) html.setAttribute('data-theme', initialTheme);
    else html.removeAttribute('data-theme');
    if (!hydrated) html.classList.remove('hydrated');
  });
  for (const [width, mode] of [[320, 'light'], [360, 'dark'], [390, 'light'], [768, 'dark'],
    [1024, 'light'], [1366, 'light'], [1440, 'dark']] as const) {
    it('fits admin actions at ' + width + ' in ' + mode, async () => {
      html.dataset['theme'] = mode;
      viewport.style.cssText = 'display:block!important;width:' + width + 'px!important;height:' + (width === 320 ? 568 : 768) + 'px!important';
      html.dir = 'rtl';
      html.classList.add('hydrated');
      TestBed.configureTestingModule({
        // AppModule loads setup eagerly. Its imports must preserve admin tab registration.
        imports:[SetupHostComponent,
          AdminPanelPage, IonicModule.forRoot({animated:false}), NoopAnimationsModule],
        providers:[provideRouter([]), provideHttpClient(), provideHttpClientTesting(), MessageService, DialogService,
          providePrimeNG({ theme: appTheme }),
          {provide:GenericService,useValue:{isMobile:signal(width<=768),businesses:signal([]),businessSelectItems:signal([])}},
          {provide:AuthService,useValue:{getCurrentAuthUser:()=>({uid:"owner"}),getUserDataFromLocalStorage:()=>null,isViewingAsClient:()=>false}}],
      });
      const fixture = TestBed.createComponent(AdminPanelPage);
      const page = fixture.componentInstance;
      const host: HTMLElement = fixture.nativeElement;
      host.style.cssText = 'position:fixed;inset:0;direction:rtl';
      const render = async () => {
        fixture.detectChanges();
        await new Promise(resolve => requestAnimationFrame(resolve));
        fixture.detectChanges();
      };
      page.onTabChange('ai-costs');
      await render();
      await (host.querySelector('ion-content') as HTMLIonContentElement).componentOnReady();
      await render();
      const selectTab = async (selector: string, value: string) => {
        const buttons = Array.from(host.querySelectorAll<HTMLIonSegmentButtonElement>(selector));
        const tab = buttons.find(item => item.value === value)!;
        await tab.componentOnReady();
        tab.scrollIntoView({inline:'nearest',block:'nearest',behavior:'instant'});
        await render();
        expect(tab.offsetTop).withContext(value).toBe(buttons[0].offsetTop);
        // Hit-test the text as a user would. Calling tab.click() bypasses broken label styles.
        const rect = (tab.firstElementChild ?? tab).getBoundingClientRect();
        const target = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        expect(target).withContext(value).toBe(tab);
        (target as HTMLElement).click();
        await render();
      };
      const inspect = (name: string) => {
        const panel = host.querySelector<HTMLElement>('.screen-admin-panel > div:nth-child(2)')!;
        const controls = Array.from(panel.querySelectorAll<HTMLElement>('button,ion-button,input,select,[role=combobox]'))
          .filter(node => node.offsetWidth && !node.closest('table,ion-segment,.p-hidden-accessible'));
        const outside = controls.filter(node => {
          const rail = node.closest<HTMLElement>('.module-grid, .topic-sidebar nav');
          if (rail && rail.scrollWidth > rail.clientWidth) {
            expect(getComputedStyle(rail).overflowX).toBe('auto');
            rail.scrollLeft += node.getBoundingClientRect().right - rail.getBoundingClientRect().right;
          }
          const b = node.getBoundingClientRect();
          return b.left < -1 || b.right > width + 1;
        }).map(node => (node.innerText || node.className) + ' ' + Math.round(node.getBoundingClientRect().left));
        expect(panel.clientWidth).withContext(name).toBeGreaterThan(0);
        expect(panel.scrollWidth).withContext(name + ' page overflow').toBeLessThanOrEqual(panel.clientWidth + 1);
        if (name === 'trans-management') expect(controls.length).toBeGreaterThanOrEqual(2);
        expect(outside).withContext(name).toEqual([]);
      };
      expect(innerWidth).toBe(width);
      for (const tab of page.tabs) {
        await selectTab('.screen-admin-panel > div:first-child ion-segment-button',tab.value);
        expect(page.selectedTab).toBe(tab.value);
        if (tab.value === 'ai-costs') {
          const costs: AdminAiCostsComponent = fixture.debugElement.query(By.directive(AdminAiCostsComponent)).componentInstance;
          costs.loading = false;
          costs.data = {totals:{events:0,incomplete:0},nextOffset:null};
          await render();
          host.querySelector('details')!.open = true;
          await render();
          expect(host.querySelectorAll('.paging button').length).toBe(5);
          const sync = spyOn(costs,'sync');
          host.querySelectorAll<HTMLButtonElement>('details .paging button').forEach(button => button.click());
          expect(sync.calls.allArgs()).toEqual([['fx-sync'],['soniox-sync'],['reprice']]);
          const load = spyOn(costs,'load');
          host.querySelector<HTMLButtonElement>('.filters button')!.click();
          expect(load).toHaveBeenCalled();
        }
        if (tab.value === 'tax-file') {
          const tax: AdminTaxFileComponent = fixture.debugElement.query(By.directive(AdminTaxFileComponent)).componentInstance;
          tax.users = [{firebaseId:'customer',fName:'בדיקה'} as any];
          tax.loadingUsers = false;
          const change = spyOn(tax,'onClientChange');
          await render();
          const select = host.querySelector<HTMLSelectElement>('.picker-grid select')!;
          select.value = 'customer';
          select.dispatchEvent(new Event('change'));
          expect(change).toHaveBeenCalled();
          expect(tax.selectedUserId).toBe('customer');
        }
        if (tab.value === 'documentation') {
          const docs: AdminDocumentationComponent = fixture.debugElement.query(By.directive(AdminDocumentationComponent)).componentInstance;
          for (const [index,button] of Array.from(host.querySelectorAll<HTMLButtonElement>('.module-grid button')).entries()) {
            button.click();
            await render();
            expect(docs.activeModuleId).toBe(docs.modules[index].id);
          }
        }
        if (tab.value === 'content') {
          const content: AdminContentComponent = fixture.debugElement.query(By.directive(AdminContentComponent)).componentInstance;
          const webinar = host.querySelector<HTMLAnchorElement>('a.webinar-card')!;
          expect(webinar.pathname).toBe('/admin-panel/webinar/2026');
          expect(webinar.target).toBe('');
          host.querySelector<HTMLButtonElement>('button.guide-card')!.click();
          expect(content.guideOpen).toBeTrue();
          content.closeGuide();
          expect(content.guideOpen).toBeFalse();
        }
        if (tab.value === 'shaam-allocations') {
          const allocations: AdminShaamAllocationsComponent = fixture.debugElement.query(By.directive(AdminShaamAllocationsComponent)).componentInstance;
          allocations.attempts = [{attemptId:1,requestId:'12345678-1234-1234-1234-123456789012'} as any];
          allocations.loading = false;
          await render();
          const resolve = spyOn(allocations,'resolve');
          host.querySelectorAll<HTMLButtonElement>('.attempt button').forEach(button => button.click());
          expect(resolve.calls.allArgs().map(args=>args[1])).toEqual(['CONFIRMED_NOT_ACCEPTED','CONFIRMED_APPROVED']);
          const refresh = spyOn(allocations,'load');
          host.querySelector<HTMLButtonElement>('.shaam-unknown header button')!.click();
          expect(refresh).toHaveBeenCalled();
        }
        if (tab.value === 'feezback') {
          const fees: AdminFeezbackComponent = fixture.debugElement.query(By.directive(AdminFeezbackComponent)).componentInstance;
          fees.enabled.set(true);
          fees.loading.set(false);
          await render();
          const refresh = spyOn(fees,'reload');
          host.querySelector<HTMLButtonElement>('.feezback-control header button')!.click();
          expect(refresh).toHaveBeenCalled();
        }
        if (tab.value === 'trans-management') {
          await Promise.all(Array.from(host.querySelectorAll('ion-button'), button => button.componentOnReady()));
          const trans: TransManagementComponent = fixture.debugElement.query(By.directive(TransManagementComponent)).componentInstance;
          const fetch = spyOn(trans,'fetchUserAccounts');
          const buttons = host.querySelectorAll<HTMLElement>('.feezback-actions ion-button');
          buttons[0].click();
          await render();
          expect(trans.consentDialogVisible()).toBeTrue();
          host.querySelector<HTMLButtonElement>('.consent-dialog__close-top')!.click();
          expect(trans.consentDialogVisible()).toBeFalse();
          buttons[1].click();
          expect(fetch).toHaveBeenCalled();
          if (trans.showSimPanel) {
            const simulate = spyOn(trans,'runSimulation'), reset = spyOn(trans,'resetSimulation');
            host.querySelectorAll<HTMLElement>('.sync-sim-actions ion-button').forEach(button => button.click());
            expect(simulate.calls.count()).toBe(4);
            expect(reset).toHaveBeenCalled();
          }
          await render();
        }
        if (tab.value === 'demo-data') {
          const demo: DemoDataComponent = fixture.debugElement.query(By.directive(DemoDataComponent)).componentInstance;
          demo.profiles.set([{id:'sample',label:'דמו',description:'בדיקה',email:'example@example.com',password:'test',exists:true,supportsDirectCardScenario:true}]);
          demo.loading.set(false);
          await render();
          const buttons = host.querySelectorAll<HTMLButtonElement>('.profile-actions button');
          const handlers = [spyOn(demo,'onSeed'),spyOn(demo,'onEnterAsPrimary'),spyOn(demo,'onReset'),
            spyOn(demo,'onSeedLegacyDuplicates'),spyOn(demo,'onApplyDirectCardFix')];
          expect(buttons[0].disabled).toBeTrue();
          for (let i=1; i<handlers.length; i++) {
            buttons[i].click();
            expect(handlers[i]).toHaveBeenCalled();
          }
          demo.profiles.set([{...demo.profiles()[0],exists:false}]);
          await render();
          host.querySelector<HTMLButtonElement>('.profile-actions button')!.click();
          expect(handlers[0]).toHaveBeenCalled();
        }
        if (tab.value === 'billing') {
          const billing: AdminBillingComponent = fixture.debugElement.query(By.directive(AdminBillingComponent)).componentInstance;
          for (const sub of billing.subTabs) {
            await selectTab('.admin-billing ion-segment-button',sub.value);
            expect(billing.selectedSubTab()).toBe(sub.value);
            inspect(sub.value);
          }
        } else if (tab.value === 'catalog-management') {
          for (const sub of page.catalogTabs) {
            await selectTab('.catalog-management ion-segment-button',sub.value);
            expect(page.selectedCatalogTab).toBe(sub.value);
            inspect(sub.value);
            const actions = Array.from(host.querySelectorAll<HTMLButtonElement>('.table-header-actions button'));
            const cards = sub.value === 'cards';
            expect(actions.length).toBe(cards ? 3 : 2);
            const boxes = actions.map(a => a.getBoundingClientRect());
            const title = host.querySelector('.table-title')!.getBoundingClientRect();
            if (width <= 768) {
              expect(boxes[0].top).toBeGreaterThanOrEqual(title.bottom);
              expect(Math.abs(boxes[0].width - boxes[1].width)).toBeLessThanOrEqual(1);
              if (width === 320) expect(boxes[1].top).toBeGreaterThan(boxes[0].bottom);
              else expect(boxes[0].top).toBe(boxes[1].top);
              if (cards) expect(boxes[2].top).toBeGreaterThan(boxes[1].bottom);
            } else {
              for (const b of boxes) {
                expect(b.width).toBe(120);
                expect(Math.abs(b.top+b.height/2 - boxes[0].top-boxes[0].height/2)).toBeLessThanOrEqual(1);
              }
            }
            for (const button of actions) {
              button.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
              await render();
              const b = button.getBoundingClientRect();
              expect(button.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)))
                .withContext(button.innerText + ' hit').toBeTrue();
            }
            if (cards) {
              const catalog: BookingAccountCatalogComponent = fixture.debugElement.query(By.directive(BookingAccountCatalogComponent)).componentInstance;
              for (const button of [actions[0], actions[0], actions[1], actions[1]]) {
                button.click();
                await render();
                const dialog = document.querySelector<HTMLElement>('.p-dialog')!;
                expect(dialog.innerText).toContain(button === actions[0] ? 'חתך הוצאות חדש' : 'כרטיס חדש');
                expect(dialog.getBoundingClientRect().width).toBeLessThanOrEqual(width);
                dialog.querySelector<HTMLButtonElement>('.p-dialog-close-button')!.click();
                await render();
                await fixture.whenRenderingDone();
                await render();
                expect(catalog.showAddDialog() || catalog.showCreateSectionDialog()).toBeFalse();
              }
              catalog.rows.set([{id:1,code:'123',name:'כרטיס בדיקה',isActive:true} as any]);
              catalog.loading.set(false);
              await render();
              const download = spyOn(HTMLAnchorElement.prototype,'click');
              actions[2].click();
              for (let i=0; i<100 && !download.calls.count(); i++) await render();
              expect(download).toHaveBeenCalledTimes(1);
            }
          }
        } else inspect(tab.value);
      }
    }, 35000);
  }
});
