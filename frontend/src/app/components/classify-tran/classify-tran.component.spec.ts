import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import Aura from '@primeng/themes/aura';
import { providePrimeNG } from 'primeng/config';
import { MessageService } from 'primeng/api';
import { of } from 'rxjs';
import { AuthService } from '../../services/auth.service';
import { GenericService } from '../../services/generic.service';
import { MyPermissionsService } from '../../services/my-permissions.service';
import { AddCategoryComponent } from '../add-category/add-category.component';
import { ClassifyTranComponent } from './classify-tran.component';

describe('Transaction business catalog', () => {
  const frame = window.frameElement as HTMLElement;
  const style = frame?.style.cssText;
  const hydrated = document.documentElement.classList.contains('hydrated');
  beforeAll(() => document.documentElement.classList.add('hydrated'));
  afterAll(() => {
    if (frame) frame.style.cssText = style;
    if (!hydrated) document.documentElement.classList.remove('hydrated');
  });

  for (const width of [320, 390, 1366]) describe(width + 'px', () => {
    let fixture: ComponentFixture<ClassifyTranComponent>;
    let component: ClassifyTranComponent;
    let http: HttpTestingController;
    const options = [{ name: 'נגרות', value: '111' }, { name: 'צילום', value: '222' }];
    async function render() {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
    async function mount(count: number, income = false) {
      frame.style.cssText = 'display:block!important;width:' + width + 'px!important;height:680px!important';
      TestBed.configureTestingModule({
        teardown: { destroyAfterEach: true },
        imports: [ClassifyTranComponent, AddCategoryComponent, NoopAnimationsModule],
        providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(), MessageService,
          providePrimeNG({ theme: { preset: Aura } }),
          { provide: GenericService, useValue: { businessSelectItems: signal(options.slice(0, count)), isMobile: signal(width < 768) } },
          { provide: AuthService, useValue: { getActiveBusinessNumber: () => '222' } },
          { provide: MyPermissionsService, useValue: { getMyPermissions: () => of([]) } },
        ],
      });
      http = TestBed.inject(HttpTestingController);
      fixture = TestBed.createComponent(ClassifyTranComponent);
      component = fixture.componentInstance;
      fixture.componentRef.setInput('isVisible', true);
      fixture.componentRef.setInput('incomeMode', income);
      fixture.componentRef.setInput('rowData', { externalTransactionId: 'tx', __businessNumberRaw: count === 1 ? null : '111' });
      await render();
      expect(innerWidth).toBe(width);
    }
    afterEach(() => {
      // The parent removes the open panel with @if. Hiding it just before
      // destruction detaches PrimeNG's animationend listener from a leaving mask.
      fixture.destroy();
      expect(document.querySelector('.p-drawer-mask')).withContext('drawer left behind').toBeNull();
      http.verify();
    });
    function request(path: string, business: string) {
      return http.expectOne(r => r.url.endsWith('/' + path) && r.headers.get('businessnumber') === business);
    }
    async function click(selector: string, label?: string) {
      const el = Array.from(document.querySelectorAll<HTMLElement>(selector))
        .find(item => item.offsetWidth && (!label || item.textContent.trim() === label));
      if (!el) throw Error('Missing ' + selector + ' ' + label);
      el.scrollIntoView({ block: 'center' });
      await render();
      const box = el.getBoundingClientRect();
      expect(box.left).withContext(selector).toBeGreaterThanOrEqual(-1);
      expect(box.right).withContext(selector).toBeLessThanOrEqual(innerWidth + 1);
      el.click();
      await render();
    }
    async function select(label: string, value: string) {
      await click('[role="combobox"][aria-label="' + label + '"]');
      await click('[role="option"]', value);
    }
    for (const count of [1, 2]) it('selects and submits with ' + count + ' businesses', async () => {
      await mount(count);
      request('get-categories', '111').flush([{ categoryName: 'עץ' }]);
      await render();
      if (count === 1) await click('.classify-once input');
      await click('.advanced-header');
      const number = count === 1 ? '111' : '222';
      if (count === 2) {
        await select('בחר עסק', 'צילום');
        request('get-categories', number).flush([{ categoryName: 'צילום אירועים' }]);
        await render();
        expect(component.categoryList().map(x => x.name)).toEqual(['צילום אירועים']);
      } else {
        expect(document.querySelector('[aria-label="בחר עסק"]')).toBeNull();
      }
      const categoryName = count === 1 ? 'עץ' : 'צילום אירועים';
      await select('בחר קטגוריה', categoryName);
      const sub = request('get-sub-categories', number);
      expect(sub.request.params.get('categoryName')).toBe(categoryName);
      sub.flush([{ categoryName, subCategoryName: 'ציוד', id: 32, isEquipment: true }]);
      await render();
      await select('בחר תת קטגוריה', 'ציוד');
      await click('.footer button', 'סיווג תנועה');
      const save = request('classify-trans', number);
      expect(save.request.body).toEqual(jasmine.objectContaining({
        isSingleUpdate: count === 1, businessNumber: number, category: categoryName, subCategory: 'ציוד', subCategoryId: 32,
      }));
      save.flush({ type: count === 1 ? 'confirm_override' : 'confirm_rule_override' },
        { status: 409, statusText: 'Conflict' });
      await render();
      http.expectNone(r => r.url.endsWith('/classify-trans'));
      await click('.p-confirmdialog button', 'כן, דרוס');
      const retry = request('classify-trans', number);
      expect(retry.request.body).toEqual({ ...save.request.body, confirmOverride: true });
      retry.flush({});
    });
    it('cancels stale lists, resets tax choices, handles errors and empty results', async () => {
      await mount(2, true);
      const form = component.myForm;
      const old = request('get-categories', '111');
      form.patchValue({ businessNumber: '222' });
      expect(old.cancelled).toBeTrue();
      const income = request('get-categories', '222');
      expect(income.request.params.get('isExpense')).toBe('false');
      income.flush([{ categoryName: 'צילום' }]);
      form.patchValue({ categoryName: 'צילום' });
      component.getSubCategory('צילום');
      const children = request('get-sub-categories', '222');
      expect(children.request.params.get('isExpense')).toBe('false');
      component.getSubCategory('צילום');
      expect(children.cancelled).toBeTrue();
      request('get-sub-categories', '222').flush([{ id: 3, subCategoryName: 'אירועים', vatPercent: 77 }]);
      form.patchValue({ subCategoryName: 'אירועים' });
      component.subCategorySelected('אירועים');
      form.patchValue({ noVat: true, businessNumber: '111' });
      expect(component.selectedSubCategory()).toBeNull();
      expect(component.groupedSubCategory()).toEqual([]);
      expect(form.getRawValue()).toEqual(jasmine.objectContaining({ categoryName: '', subCategoryName: '', noVat: false, vatPercent: null }));
      component.classifyTransaction();
      request('get-categories', '111').flush({}, { status: 500, statusText: 'failed' });
      await render();
      await click('[role="alert"] button', 'נסה שוב');
      request('get-categories', '111').flush([]);
      expect(component.categoryList()).toEqual([]);
      expect(form.invalid).toBeTrue();
    });
    for (const count of [1, 2]) it('scopes nested category and subcategory creation with ' + count + ' businesses', async () => {
      await mount(count);
      request('get-categories', '111').flush([{ categoryName: 'עץ' }]);
      const bn = count === 1 ? '111' : '222';
      if (count === 2) {
        component.myForm.patchValue({ businessNumber: bn });
        request('get-categories', bn).flush([{ categoryName: 'עץ' }]);
      }
      component.myForm.patchValue({ categoryName: 'עץ' });
      for (const sub of [false, true]) {
        let data;
        const output = sub ? component.openAddSubCategoryClicked : component.openAddCategoryClicked;
        output.subscribe(event => data = event.data);
        if (sub) component.openAddSubCategory({ state: true, subCategoryMode: true });
        else component.openAddCategory();
        expect(data.__businessNumberRaw).toBe(bn);
        const add = TestBed.createComponent(AddCategoryComponent);
        add.componentRef.setInput('rowData', data);
        add.componentRef.setInput('subCategoryMode', sub);
        add.componentRef.setInput('categoryName', 'עץ');
        add.componentRef.setInput('isVisible', true);
        add.detectChanges();
        await add.whenStable();
        await add.whenRenderingDone();
        expect(document.querySelectorAll(".p-drawer-mask").length).toBe(2);
        const editor = add.componentInstance;
        editor.mainForm.patchValue({ categoryName: 'עץ', subCategories: [{ subCategoryName: 'אלון', isRecognized: false }] });
        editor.addSwitch();
        request(sub ? 'add-user-sub-categories' : 'add-user-category', bn).flush({});
        add.destroy();
        expect(document.querySelectorAll(".p-drawer-mask").length).toBe(1);
      }
      component.transactionService.categoryListRefreshTrigger.update(n => n + 1);
      await render();
      request('get-categories', bn).flush([{ categoryName: 'עץ' }]);
      request('get-sub-categories', bn).flush([{ id: 7, subCategoryName: 'אלון' }]);
      expect(component.originalSubCategoryList()[0].id).toBe(7);
    });
  });
});
