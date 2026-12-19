import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { ModalController } from '@ionic/angular';
import Aura from '@primeng/themes/aura';
import { providePrimeNG } from 'primeng/config';
import { ConfirmationService } from 'primeng/api';
import { AuthService } from '../../services/auth.service';
import { GenericService } from '../../services/generic.service';
import { SettingsNewCategoriesComponent } from './settings-new-categories.component';

describe('Category settings business isolation', () => {
  const frame = window.frameElement as HTMLElement;
  const style = frame?.style.cssText;
  const hydrated = document.documentElement.classList.contains('hydrated');
  beforeAll(() => document.documentElement.classList.add('hydrated'));
  afterAll(() => {
    if (frame) frame.style.cssText = style;
    if (!hydrated) document.documentElement.classList.remove('hydrated');
  });

  for (const width of [320, 360, 1366]) describe(width + 'px', () => {
    let fixture: ComponentFixture<SettingsNewCategoriesComponent>;
    let component: SettingsNewCategoriesComponent;
    let http: HttpTestingController;
    let root: HTMLElement;
    const businesses = [
      { businessNumber: '111', businessName: 'עסק א' },
      { businessNumber: '222', businessName: 'עסק ב' },
    ];
    const rule = { id: 39, transactionName: 'כלל ראשון', category: 'ציוד', subCategory: 'נייר' };
    const category = { categoryName: 'קבוצה ראשונה', userCategory: { id: 71 }, subCategories: [] };
    const refresh = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      await new Promise(resolve => requestAnimationFrame(resolve));
    };
    function request(path: string, bn: string, method = 'GET') {
      return http.expectOne(r => r.method === method && r.url.endsWith('/' + path)
        && r.params.get('businessNumber') === bn);
    }
    function lists(bn: string) {
      return { rules: request('transactions/rules', bn), groups: request('expenses/user-categories', bn) };
    }
    async function mount(count = 2) {
      frame.style.cssText = 'display:block!important;width:' + width + 'px!important;height:640px!important';
      TestBed.configureTestingModule({
        imports: [SettingsNewCategoriesComponent, NoopAnimationsModule],
        providers: [
          provideRouter([]), provideHttpClient(), provideHttpClientTesting(), providePrimeNG({ theme: { preset: Aura } }),
          { provide: GenericService, useValue: { isMobile: signal(width < 768) } },
          { provide: AuthService, useValue: { isViewingAsClient: () => false } },
          { provide: ModalController, useValue: {} },
        ],
      });
      http = TestBed.inject(HttpTestingController);
      fixture = TestBed.createComponent(SettingsNewCategoriesComponent);
      component = fixture.componentInstance;
      root = fixture.nativeElement;
      root.style.cssText = 'display:block;position:fixed;inset:0;direction:rtl;overflow:auto';
      fixture.componentRef.setInput('businesses', businesses.slice(0, count));
      fixture.detectChanges();
      http.expectOne(r => r.url.endsWith('/cashflow-preferences')).flush({ hasDirectCard: false });
      await refresh();
      expect(innerWidth).toBe(width);
      return lists('111');
    }
    afterEach(() => http.verify());

    async function clickButton(label: string, selector = 'button') {
      const button = Array.from(document.querySelectorAll<HTMLButtonElement>(selector))
        .find(b => b.offsetWidth && b.innerText.trim() === label)!;
      expect(button).withContext(label).toBeDefined();
      button.scrollIntoView({ block: 'center' });
      await refresh();
      const box = button.getBoundingClientRect();
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(innerWidth);
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      expect(button.contains(hit)).withContext(label + ' hit ' + (hit?.className ?? 'outside viewport')).toBeTrue();
      button.click();
      await refresh();
    }

    it('cancels both pending reads, including a rapid return to the original business', async () => {
      const a = await mount();
      component.onBusinessChange('222');
      const b = lists('222');
      expect(a.rules.cancelled && a.groups.cancelled).toBeTrue();
      b.groups.flush([category]);
      await refresh();
      expect(root.innerText).not.toContain(category.categoryName);
      component.onBusinessChange('111');
      expect(b.rules.cancelled).toBeTrue();
      const current = lists('111');
      current.rules.flush([]);
      current.groups.flush([]);
      await refresh();
      expect(root.innerText).toContain('אין כללי סיווג');
      expect(root.innerText).toContain('לא הוספת עדיין');
      expect(root.innerText).not.toContain(category.categoryName);
    });

    for (const failed of ['groups', 'rules'] as const) {
      it('clears stale rows, handles failed ' + failed + ' and retries the selected business', async () => {
        const a = await mount();
        a.rules.flush([rule]);
        a.groups.flush([category]);
        await refresh();
        expect(root.innerText).toContain(rule.transactionName);
        expect(root.innerText).toContain(category.categoryName);
        root.querySelector<HTMLElement>('.biz-selector-row .p-select')!.click();
        await refresh();
        Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'))
          .find(option => option.innerText.trim() === 'עסק ב')!.click();
        await refresh();
        expect(component.selectedBusinessNumber()).toBe('222');
        expect(root.querySelector('[role=status]')).toBeTruthy();
        expect(root.querySelector('app-generic-table')).toBeNull();
        const b = lists('222');
        b[failed].flush({}, { status: 500, statusText: 'Unavailable' });
        expect(b[failed === 'groups' ? 'rules' : 'groups'].cancelled).toBeTrue();
        await refresh();
        expect(root.innerText).toContain('נכשלה');
        expect(root.querySelector('.empty-row')).toBeNull();
        expect(root.innerText).not.toContain(rule.transactionName);
        expect(root.innerText).not.toContain(category.categoryName);
        await clickButton('נסה שוב');
        const retry = lists('222');
        retry.groups.flush([]);
        retry.rules.flush([{ ...rule, id: 41, transactionName: 'כלל שני' }]);
        await refresh();
        expect(root.innerText).toContain('כלל שני');
        expect(root.innerText).not.toContain('נכשלה');
      });
    }

    it('dismisses old editors and prevents even a delayed confirmation from mutating a stale row', async () => {
      const a = await mount();
      a.rules.flush([rule]);
      a.groups.flush([category]);
      await refresh();
      const confirmations = fixture.debugElement.injector.get(ConfirmationService);
      const confirm = spyOn(confirmations, 'confirm');
      component.confirmDeleteRule(rule as any);
      component.confirmDeleteCategory(component.categoriesTableData()[0]);
      component.openEditRule(rule as any);
      const cats = http.expectOne(r => r.url.endsWith('/get-categories'));
      const subs = request('expenses/get-sub-categories', '111');
      component.onBusinessChange('222');
      expect(cats.cancelled && subs.cancelled).toBeTrue();
      expect(component.editRuleVisible()).toBeFalse();
      component.saveEditRule();
      confirm.calls.allArgs().forEach(([config]) => config.accept!());
      const b = lists('222');
      b.rules.flush([]);
      b.groups.flush([]);
      await refresh();
      expect(root.innerText).not.toContain(rule.transactionName);
    });

    for (const count of [1, 2]) it('edits and deletes in the selected business among ' + count, async () => {
      const bn = count === 1 ? '111' : '222';
      const first = await mount(count);
      if (count === 2) {
        first.rules.flush([]);
        first.groups.flush([]);
        component.onBusinessChange(bn);
      }
      const a = count === 1 ? first : lists(bn);
      a.rules.flush([rule]);
      a.groups.flush([]);
      await refresh();
      async function actions() {
        if (width < 768) root.querySelector<HTMLElement>('.actions-trigger')!.click();
        else root.querySelector('tbody tr')!.dispatchEvent(new MouseEvent('mouseenter'));
        await refresh();
      }
      await actions();
      await clickButton('ערוך');
      const cats = http.expectOne(r => r.url.endsWith('/get-categories'));
      const subs = request('expenses/get-sub-categories', bn);
      expect(cats.request.headers.get('businessnumber')).toBe(bn);
      expect(subs.request.headers.get('businessnumber')).toBe(bn);
      cats.flush([{ categoryName: rule.category }]);
      subs.flush([{ id: 9, subCategoryName: rule.subCategory }]);
      await refresh();
      await clickButton('שמור');
      const patch = request('transactions/rules/39', bn, 'PATCH');
      expect(patch.request.body.businessNumber).toBeUndefined();
      expect(patch.request.body.subCategoryId).toBe(9);
      patch.flush({});
      await refresh();
      const updated = lists(bn);
      updated.rules.flush([rule]);
      updated.groups.flush([]);
      await refresh();
      await actions();
      await clickButton('מחק');
      await clickButton('מחק', '.p-confirmdialog button');
      request('transactions/rules/39', bn, 'DELETE').flush({ unclassifiedCount: 0 });
      const final = lists(bn);
      final.rules.flush([]);
      final.groups.flush([]);
      await refresh();
      expect(root.innerText).toContain('אין כללי סיווג');
    });
  });
});
