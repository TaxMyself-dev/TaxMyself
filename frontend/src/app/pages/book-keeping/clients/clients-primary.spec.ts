import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { ConfirmationService, MessageService } from 'primeng/api';
import { DialogService } from 'primeng/dynamicdialog';
import { providePrimeNG } from 'primeng/config';
import Aura from '@primeng/themes/aura';
import { NEVER, of } from 'rxjs';
import { GenericService } from '../../../services/generic.service';
import { DocCreateService } from '../../doc-create/doc-create.service';
import { ClientsPageModule } from './clients.module';
import { ClientsPage } from './clients.page';

describe('Clients business selection', () => {
  const viewport = window.frameElement as HTMLElement;
  const original = viewport.style.cssText;
  const html = document.documentElement;
  const dir = html.dir;
  const hydrated = html.classList.contains('hydrated');
  const primary = {businessNumber:'111', businessName:'נגרות', proprietorRole:'PRIMARY'};
  const spouse = {businessNumber:'222', businessName:'עיצוב', proprietorRole:'SPOUSE'};
  afterEach(() => {
    viewport.style.cssText = original;
    html.dir = dir;
    if (!hydrated) html.classList.remove('hydrated');
  });

  for (const [width,height] of [[360,640],[1366,768]]) {
    for (const count of [1,2]) it(`loads the selected business at ${width}px with ${count} businesses`, async () => {
      viewport.style.cssText = `display:block!important;width:${width}px!important;height:${height}px!important`;
      html.classList.add('hydrated');
      html.dir = 'rtl';
      const mobile = width < 768;
      const businesses = signal<typeof primary[]>([]);
      const businessSelectItems = computed(() => businesses().map(b => ({name:b.businessName,value:b.businessNumber})));
      const getClients = jasmine.createSpy().and.callFake((bn: string) =>
        of([{clientRowId:1, name:'לקוח ' + bn, phone:'0500000000'}]));
      const open = jasmine.createSpy().and.returnValue({onClose:NEVER});
      TestBed.configureTestingModule({
        imports:[ClientsPageModule, NoopAnimationsModule],
        providers:[provideRouter([]), providePrimeNG({theme:{preset:Aura}}), ConfirmationService, MessageService,
          {provide:GenericService,useValue:{businesses,businessSelectItems,isMobile:signal(mobile)}},
          {provide:DocCreateService,useValue:{getClients}},
          {provide:DialogService,useValue:{open}}],
      });
      const fixture = TestBed.createComponent(ClientsPage);
      const root: HTMLElement = fixture.nativeElement;
      root.style.cssText='position:fixed;inset:0;direction:rtl;background:white';
      const render = async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        await new Promise(resolve => requestAnimationFrame(resolve));
      };
      const find = (selector: string) => document.querySelector<HTMLElement>(selector)!;
      const add = () => find('.table-actions > app-p-button button') as HTMLButtonElement;
      await render();
      expect(innerWidth).toBe(width);
      expect(add().disabled).toBeTrue();
      expect(getClients).not.toHaveBeenCalled();
      businesses.set(count === 1 ? [primary] : [spouse,primary]);
      await render();
      expect(getClients).toHaveBeenCalledOnceWith('111');
      expect(root.innerText).toContain('לקוח 111');
      expect(add().disabled).toBeFalse();
      const actions = find('.table-actions').getBoundingClientRect();
      expect(Math.abs(add().getBoundingClientRect().left - actions.left)).toBeLessThanOrEqual(1);
      add().click();
      expect(open.calls.mostRecent().args[1].data.businessNumber).toBe('111');
      if (count === 1) {
        expect(find('.table-actions app-input-select, .table-actions app-filter-tab')).toBeNull();
        return;
      }
      const picker = find(mobile ? '.table-actions app-filter-tab button' : '.table-actions .p-select');
      const box = picker.getBoundingClientRect(), button = add().getBoundingClientRect();
      expect(Math.abs(box.right - actions.right)).toBeLessThanOrEqual(1);
      if (!mobile) {
        const title = find('.table-title').getBoundingClientRect();
        expect(box.top).toBeGreaterThan(title.bottom);
        expect(Math.abs(box.right - title.right)).toBeLessThanOrEqual(1);
      }
      expect(Math.abs(box.top + box.height/2 - button.top - button.height/2)).toBeLessThanOrEqual(2);
      if (mobile) { picker.click(); await render(); }
      expect(find('.p-select-label').innerText).toContain(primary.businessName);
      find('.p-select-dropdown').click();
      await render();
      const option = Array.from(document.querySelectorAll<HTMLElement>('[role=option]'))
        .find(el => el.innerText.includes(spouse.businessName))!;
      option.click();
      await render();
      if (mobile) {
        expect(getClients).toHaveBeenCalledTimes(1);
        find('.p-dialog-footer button').click();
        await render();
      }
      expect(getClients.calls.allArgs()).toEqual([['111'],['222']]);
      expect(root.innerText).toContain('לקוח 222');
      expect(root.innerText).not.toContain('לקוח 111');
      businesses.set([primary,spouse]);
      await render();
      add().click();
      expect(open.calls.mostRecent().args[1].data.businessNumber).toBe('222');
      businesses.set([primary]);
      await render();
      expect(getClients.calls.mostRecent().args).toEqual(['111']);
      businesses.set([]);
      await render();
      expect(add().disabled).toBeTrue();
      expect(root.innerText).not.toContain('לקוח 111');
      businesses.set([{...spouse, businessNumber:''},spouse,{...primary,proprietorRole:''}]);
      await render();
      expect(getClients.calls.mostRecent().args).toEqual(['222']);
    }, 10000);
  }
});
