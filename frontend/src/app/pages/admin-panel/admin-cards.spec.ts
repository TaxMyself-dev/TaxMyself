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
import Aura from '@primeng/themes/aura';
import { GenericService } from '../../services/generic.service';
import { AuthService } from '../../services/auth.service';
import { AdminAiCostsComponent } from './admin-ai-costs.component';
import { AdminPanelPage } from './admin-panel.page';
import { AdminBillingComponent } from '../../shared/admin-billing/admin-billing.component';
import { BookingAccountCatalogComponent } from '../../shared/booking-account-catalog/booking-account-catalog.component';

import { ClientsDashboardComponent } from '../../shared/clients-dashboard/clients-dashboard.component';
import { CategoryManagementComponent } from '../../shared/category-management/category-management.component';
import { BillingPlansComponent } from '../../shared/admin-billing/plans/billing-plans.component';
import { BillingSubscriptionsComponent } from '../../shared/admin-billing/subscriptions/billing-subscriptions.component';
import { PendingReceiptsComponent } from '../../shared/admin-billing/pending-receipts/pending-receipts.component';
import { GenericTableComponent } from '../../components/generic-table/generic-table.component';
import { IGenericTableAction } from '../../components/generic-table/table-actions';

describe('Admin row actions', () => {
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
  for (const width of [320,360,390,1366]) {
    it('routes populated rows at ' + width, async () => {
      viewport.style.cssText = 'display:block!important;width:' + width + 'px!important;height:' + (width === 320 ? 568 : 768) + 'px!important';
      html.dir = 'rtl';
      html.classList.add('hydrated');
      TestBed.configureTestingModule({
        imports:[AdminPanelPage, IonicModule.forRoot({animated:false}), NoopAnimationsModule],
        providers:[provideRouter([]), provideHttpClient(), provideHttpClientTesting(), MessageService, DialogService,
          providePrimeNG({theme:{preset:Aura}}),
          {provide:GenericService,useValue:{isMobile:signal(width<=768),businesses:signal([]),businessSelectItems:signal([])}},
          {provide:AuthService,useValue:{getUserDataFromLocalStorage:()=>null,isViewingAsClient:()=>false}}],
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
      const mobile = width <= 768;
      const find = (selector: string) => host.querySelector<HTMLElement>(selector)!;
      const all = (selector: string) => Array.from(host.querySelectorAll<HTMLElement>(selector));
      const component = <T>(type: new (...args: any[]) => T): T =>
        fixture.debugElement.query(By.directive(type)).componentInstance;
      const checkCards = async (count: number) => {
        await render();
        if (!mobile) {
          expect(find('table')).toBeTruthy();
          expect(all('.mrc').length).toBe(0);
          return;
        }
        const cards = all('.mrc');
        expect(cards.length).toBe(count);
        for (const card of cards) {
          const toggle = card.querySelector<HTMLButtonElement>('.mrc__expand-btn');
          if (toggle) {
            toggle.click();
            await render();
            expect(toggle.getAttribute('aria-expanded')).toBe('true');
          }
          expect(card.scrollWidth).withContext(card.innerText.slice(0,45)).toBeLessThanOrEqual(card.clientWidth + 1);
          expect(card.getBoundingClientRect().left).toBeGreaterThanOrEqual(0);
          expect(card.getBoundingClientRect().right).toBeLessThanOrEqual(width);
        }
      };
      async function menu(index: number) {
        const trigger = all('.actions-trigger')[index];
        trigger.scrollIntoView({block:'center',behavior:'instant'});
        await render();
        const rect = trigger.getBoundingClientRect();
        expect(trigger.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)))
          .withContext('menu trigger ' + trigger.closest('.mrc')?.textContent?.slice(0,42)).toBeTrue();
        trigger.click();
        await render();
        const commands = all('.action-item');
        expect(commands.length).toBeGreaterThan(0);
        const box = find('.actions-dropdown').getBoundingClientRect();
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(width);
        const first = commands[0].getBoundingClientRect();
        expect(commands[0].contains(document.elementFromPoint(first.x+first.width/2,first.y+first.height/2)))
          .withContext('first action ' + commands[0].innerText).toBeTrue();
        return commands;
      }
      // Intercept callbacks at the table boundary. No impersonation, billing or destructive writes.
      async function verifyActions(actions: IGenericTableAction[], expected: string[][]) {
        const spies = new Map(actions.map(action => [action.name, spyOn(action,'action')]));
        await checkCards(expected.length);
        const table = component(GenericTableComponent);
        const rows = table.filteredDataTable();
        expect(rows.length).toBe(expected.length);
        for (const [index,names] of expected.entries()) {
          expect(table.getActionsForRow(rows[index]).map(a=>a.name)).toEqual(names);
          for (const [position,name] of names.entries()) {
            if (!mobile) {
              all('tr.table-row')[index].dispatchEvent(new MouseEvent('mouseenter'));
              await render();
            }
            const buttons = mobile ? await menu(index) : all('.floating-buttons button');
            expect(buttons.length).withContext(name).toBe(names.length);
            buttons[position].click();
            await render();
            expect(spies.get(name)!.calls.mostRecent().args[1]).withContext(name).toBe(rows[index]);
          }
        }
      }
      await render();
      await host.querySelector('ion-content')!.componentOnReady();
      const clients = component(ClientsDashboardComponent);
      clients.isLoading.set(false);
      clients.filteredUsers = [{firebaseId:'u1',fullName:'לקוח לבדיקה',email:'long.address@example.org',payStatus:'פעיל'}];
      await verifyActions(clients.fileActions, [['manageOpenBanking','enterAsUser','feezback','getAccounts',
        'refreshSources','clearCache','pullEmailDocs','pullDriveDocs']]);
      clients.driveExtractedDocs.set([{driveFileName:'sample.pdf',supplier:'חנות',amount:105,status:'success'}] as any);
      clients.driveDialogVisible.set(true);
      await render();
      const drive = document.querySelector<HTMLElement>(mobile ? '.p-dialog .mrc' : '.p-dialog table')!;
      expect(drive.textContent).toContain('sample.pdf');
      clients.driveDialogVisible.set(false);
      await render();
      page.onTabChange('billing');
      await render();
      const billing = component(AdminBillingComponent);
      const subs = component(BillingSubscriptionsComponent);
      subs.isLoading.set(false);
      const sample = {userName:'אור', businessName:'עסק', cardTokenExists:true, manualBillingActionsAllowed:true,
        nextBillingAmountAgorot:12345678, nextBillingAmountIncludingVatAgorot:14567890,
        nextBillingDate:'2026-12-21', nextBillingBreakdown:{base:{amountBeforeVatAgorot:12345678},appliedNetAgorot:0,carryNetAgorot:0},
        createdAt:'2026-01-01',planName:'תכנית',billingAccessMode:'STANDARD'};
      subs.subscriptions.set([
        {...sample, subscriptionId:11,status:'PAST_DUE',userEmail:'first@test.com'},
        {...sample, subscriptionId:12,status:'ACTIVE',billingAccessMode:'COMPLIMENTARY_FULL',userEmail:'second@test.com'},
      ] as any);
      await verifyActions(subs.rowActions, [['refund','edit','chargeNow','oneOffCharge'],['refund','edit']]);
      if (mobile) {
        expect(find('.mrc').innerText).toContain('עסק');
        expect(find('.mrc').innerText).toContain('תכנית');
        expect(find('.mrc').innerText).toContain('כולל מע״מ');
        find('.mrc .billing-charge-cell button').click();
        await render();
        expect(subs.billingDetailsSubscriptionId()).toBe(11);
        subs.billingDetailsSubscriptionId.set(null);
        await render();
      }
      const search = find('app-generic-table input.input-icon') as HTMLInputElement;
      search.value = 'second@test.com';
      search.dispatchEvent(new Event('input'));
      await render();
      expect(component(GenericTableComponent).filteredDataTable().map(r=>r['subscriptionId'])).toEqual([12]);
      billing.onSubTabChange('plans');
      await render();
      const plans = component(BillingPlansComponent);
      plans.isLoading.set(false);
      plans.plans.set([true,false].map((isActive,id)=>({isActive,id,name:'תכנית '+id,priceMonthlyAgorot:1000,isPublic:true})) as any);
      await verifyActions(plans.rowActions, [['edit','deactivate','delete'],['edit','activate','delete']]);
      billing.onSubTabChange('pendingReceipts');
      await render();
      const pending = component(PendingReceiptsComponent);
      pending.isLoading.set(false);
      pending.failures.set([{billingEventId:4,userName:'לקוח',amountAgorot:500},
        {billingEventId:5,userName:'לקוח אחר',receiptDocId:8,amountAgorot:500}] as any);
      await verifyActions(pending.rowActions, [['generate'],['resendEmail']]);

      page.onTabChange('catalog-management');
      await render();
      const categories = component(CategoryManagementComponent);
      categories.loading.set(false);
      const category = {id:55,subCategoryName:'ציוד',categoryName:'עסק'};
      categories.subCategories.set([category]);
      const edit = spyOn(categories,'openUpdateConfirm'), remove = spyOn(categories,'confirmDelete');
      await checkCards(1);
      for (const [i,callback] of [edit,remove].entries()) {
        (mobile ? await menu(0) : all('.actions-cell button'))[i].click();
        await render();
        expect(callback).toHaveBeenCalledWith(category);
      }
      page.onCatalogTabChange('cards');
      await render();
      const catalog = component(BookingAccountCatalogComponent);
      catalog.loading.set(false);
      catalog.rows.set([{id:1,name:'פעיל',code:'123',isActive:true},
        {id:2,name:'ייחוס',code:'6111-123',isActive:false}] as any);
      await checkCards(2);
      const callbacks = [spyOn(catalog,'openEdit'),spyOn(catalog,'deleteCard'),spyOn(catalog,'openActivate')];
      for (const [i,callback] of callbacks.entries()) {
        const row = i === 2 ? 1 : 0;
        if (!mobile) {
          all('tr.table-row')[row].dispatchEvent(new MouseEvent('mouseenter'));
          await render();
        }
        (mobile ? await menu(row) : all('.row-actions-overlay button'))[i === 1 ? 1 : 0].click();
        await render();
        expect(callback).toHaveBeenCalledWith(catalog.rows()[row]);
      }
      catalog.blockingSubCategories.set([{id:1,name:'ציוד מקושר',chartOwnerKey:'SYSTEM'}] as any);
      catalog.showBlockingDialog.set(true);
      await render();
      const blocked = document.querySelector<HTMLElement>(mobile ? '.p-dialog .mrc' : '.p-dialog .blocking-table')!;
      expect(blocked.textContent).toContain('ציוד מקושר');
      catalog.closeBlockingDialog();
      await render();
      page.onTabChange('ai-costs');
      await render();
      const costs = component(AdminAiCostsComponent);
      costs.loading = false;
      const event = {id:'sample',feature:'demo',operation:'test',model:'model',provider:'provider',costIls:1};
      costs.data = {totals:{events:1},features:[event],users:[{owner_id:'demo'}],daily:[{day:'2026-01-01'}],
        bills:[{provider:'Demo',billed_ils:1}],events:[event]};
      const user = spyOn(costs,'user');
      await checkCards(5);
      for (const index of [0,1]) {
        (mobile ? (await menu(index))[0] : all('.table-wrap button')[index]).click();
        await render();
      }
      expect(user).toHaveBeenCalledWith('demo');
      expect(costs.selected).toBe(event);
    }, 45000);
  }
});
