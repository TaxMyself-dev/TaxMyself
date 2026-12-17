import { Table } from 'primeng/table';
import { providePrimeNG } from 'primeng/config';
import Aura from '@primeng/themes/aura';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { signal } from '@angular/core';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { GenericService } from 'src/app/services/generic.service';
import { IRowDataTable } from 'src/app/shared/interface';
import { TableRowActionsMenuComponent } from '../table-row-actions-menu/table-row-actions-menu.component';
import { GenericTableComponent } from './generic-table.component';
import { IGenericTableAction } from './table-actions';

describe('GenericTable unified row actions', () => {
  let fixture: ComponentFixture<GenericTableComponent<any, any>>;
  let component: GenericTableComponent<any, any>;
  const mobile = signal(false);
  const row: IRowDataTable = { id: 7, name: 'מסמך', sum: 100, date: '2026-10-14', file: 'stored.pdf' };
  let callback: jasmine.Spy;
  let action: IGenericTableAction;

  beforeEach(async () => {
    mobile.set(false);
    await TestBed.configureTestingModule({
      imports: [GenericTableComponent, NoopAnimationsModule],
      providers: [provideRouter([]), providePrimeNG({ theme: { preset: Aura } }), { provide: GenericService, useValue: { isMobile: () => mobile() } }],
    }).compileComponents();
    fixture = TestBed.createComponent(GenericTableComponent);
    component = fixture.componentInstance;
    callback = jasmine.createSpy('action');
    action = { name: 'preview', icon: 'pi pi-eye', title: 'צפה', action: callback, fileRequirement: 'stored', desktopDisplay: 'icon' };
    fixture.componentRef.setInput('columnsTitle', [{ name: 'name', value: 'שם' }]);
    fixture.componentRef.setInput('dataTable', [row]);
    fixture.componentRef.setInput('actions', [action]);
    fixture.detectChanges();
  });


  it('places the shared mobile search below the table title and reserves space for the icon', fakeAsync(() => {
    mobile.set(true);
    fixture.componentRef.setInput('title', 'מסמכים');
    fixture.componentRef.setInput('placeholderSearch', 'חיפוש מסמך');
    fixture.detectChanges(); tick(); fixture.detectChanges();
    const input = fixture.nativeElement.querySelector('.input-icon') as HTMLInputElement;
    const icon = fixture.nativeElement.querySelector('p-inputicon') as HTMLElement;
    const styles = getComputedStyle(input);
    const title = fixture.nativeElement.querySelector('.table-title') as HTMLElement;
    expect(input.placeholder).toBe('חיפוש מסמך');
    expect(getComputedStyle(title).gridRowStart).toBe('1');
    expect(getComputedStyle(input.closest('p-iconfield')!).gridRowStart).toBe('2');
    expect(styles.borderTopWidth).toBe('1px');
    expect(styles.borderTopRightRadius).toBe('24px');
    expect(parseFloat(styles.paddingInlineStart)).toBeGreaterThan(32);
    expect(getComputedStyle(icon).pointerEvents).toBe('none');
  }));

  it('opens and collapses the shared mobile detail region with the same card mounted', fakeAsync(() => {
    mobile.set(true);
    fixture.componentRef.setInput('mobileCardConfig', { primaryFields: ['name'], hiddenFields: [] });
    fixture.componentRef.setInput('columnsTitle', ['name', 'sum', 'date', 'file'].map(name => ({ name, value: name })));
    fixture.detectChanges(); tick(); fixture.detectChanges();
    const details = fixture.nativeElement.querySelector('.mrc__extra') as HTMLElement;
    const toggle = fixture.nativeElement.querySelector('.mrc__expand-btn') as HTMLButtonElement;
    expect(getComputedStyle(toggle).minHeight).toBe('44px');
    if (matchMedia('(prefers-reduced-motion: no-preference)').matches) {
      expect(getComputedStyle(details).transitionProperty).toContain('grid-template-rows');
    }
    expect(details.hasAttribute('inert')).toBeTrue();
    toggle.click(); fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(details.hasAttribute('inert')).toBeFalse();
    toggle.click(); fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(details.hasAttribute('inert')).toBeTrue();
  }));

  it('keeps the mobile section toggle usable across repeated collapse and reopen cycles', fakeAsync(() => {
    mobile.set(true);
    fixture.componentRef.setInput('mobileCardConfig', { primaryFields: ['name'], hiddenFields: [] });
    fixture.detectChanges(); tick(); fixture.detectChanges();
    const toggle: HTMLButtonElement = fixture.nativeElement.querySelector('.mobile-section-toggle');
    const wrapper: HTMLElement = fixture.nativeElement.querySelector('.mobile-section-wrapper');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    for (let cycle = 0; cycle < 2; cycle++) {
      toggle.click(); fixture.detectChanges(); tick(350); fixture.detectChanges();
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(getComputedStyle(wrapper).height).toBe('0px');
      expect(wrapper.querySelector('app-mobile-row-card')).not.toBeNull();
      toggle.click(); fixture.detectChanges(); tick(350); fixture.detectChanges();
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(wrapper.textContent).toContain('מסמך');
      expect(fixture.nativeElement.querySelector('.p-dialog-mask,.cdk-overlay-backdrop')).toBeNull();
    }
  }));
  it('renders only a desktop window and can scroll to rows outside it when opted in', fakeAsync(() => {
    // Ionic hides the body before hydration; layout tests model a rendered app.
    const wasHydrated = document.documentElement.classList.contains('hydrated');
    document.documentElement.classList.add('hydrated');
    try {
      const rows = Array.from({ length: 160 }, (_, id) => ({ id, name: 'row ' + id }));
      fixture.componentRef.setInput('virtualRows', true);
      fixture.componentRef.setInput('dataTable', rows);
      fixture.componentRef.setInput('tableHeight', '380px');
      fixture.detectChanges(); tick(1100); fixture.detectChanges();
      const table = fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
      expect(table.virtualScroll).toBeTrue();
      expect(fixture.nativeElement.querySelectorAll('tr.table-row').length).toBeGreaterThan(0);
      expect(fixture.nativeElement.querySelectorAll('tr.table-row').length).toBeLessThan(40);
      table.scrollToVirtualIndex(120);
      const viewport: HTMLElement = fixture.nativeElement.querySelector('.p-virtualscroller');
      expect(viewport.clientHeight).toBeGreaterThan(0);
      expect(viewport.scrollHeight).toBeGreaterThan(viewport.clientHeight);
      expect(viewport.scrollTop).toBeGreaterThan(0);
      viewport.dispatchEvent(new Event('scroll'));
      tick(1100); fixture.detectChanges(); tick(1000); fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('row 120');
    } finally {
      if (!wasHydrated) document.documentElement.classList.remove('hydrated');
    }
  }));

  it('mounts nearby mobile cards and recycles them as their groups leave the viewport', fakeAsync(() => {
    const observers: IntersectionObserverCallback[] = [];
    const disconnect = jasmine.createSpy('disconnect');
    spyOn(window, 'IntersectionObserver').and.callFake(function (callback) {
      observers.push(callback);
      return { observe: () => {}, disconnect } as unknown as IntersectionObserver;
    });
    mobile.set(true);
    fixture.componentRef.setInput('virtualRows', true);
    fixture.componentRef.setInput('mobileCardConfig', { primaryFields: ['name'], hiddenFields: [] });
    fixture.componentRef.setInput('columnsTitle', ['name', 'sum', 'date', 'note'].map(name => ({ name, value: name })));
    fixture.componentRef.setInput('dataTable',
      Array.from({ length: 36 }, (_, id) => ({ id, name: 'row ' + id })));
    fixture.detectChanges(); tick(); fixture.detectChanges();
    expect(observers.length).toBe(6);
    const showGroup = (index: number, isIntersecting: boolean) =>
      observers[index]([{ isIntersecting } as IntersectionObserverEntry], null as unknown as IntersectionObserver);
    showGroup(0, true); fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('app-mobile-row-card').length).toBe(6);
    expect(fixture.nativeElement.textContent).toContain('row 0');
    fixture.nativeElement.querySelector('app-mobile-row-card .mrc__expand-btn').click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-mobile-row-card .mrc__expand-btn').textContent).toContain('פחות');
    showGroup(0, false); showGroup(5, true); fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('app-mobile-row-card').length).toBe(6);
    expect(fixture.nativeElement.textContent).not.toContain('row 0');
    expect(fixture.nativeElement.textContent).toContain('row 35');
    showGroup(5, false); showGroup(0, true); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-mobile-row-card .mrc__expand-btn').textContent).toContain('פחות');
    fixture.destroy();
    expect(disconnect).toHaveBeenCalledTimes(6);
  }));

  it('keeps a known empty snapshot visible during a background refresh', () => {
    fixture.componentRef.setInput('dataTable', []);
    fixture.componentRef.setInput('snapshotReady', true);
    fixture.componentRef.setInput('isLoadingState', true);
    fixture.componentRef.setInput('useSyncState', true);
    fixture.componentRef.setInput('processStatus', 'running');
    expect(component.effectiveIsLoading()).toBeFalse();
  });

  it('uses composite archive identities for mobile checkbox selection',()=>{
    const a:any={id:7,archiveSelectionKey:'DOCUMENT-7'},b:any={id:7,archiveSelectionKey:'EXPENSE-7'};
    fixture.componentRef.setInput('selectionKey','archiveSelectionKey');
    component.onMobileRowChecked(a,true);expect(component.isMobileRowChecked(b)).toBeFalse();
    component.onMobileRowChecked(b,true);expect(component.mobileSelectedRows().length).toBe(2);
    component.onMobileRowChecked(a,false);expect(component.mobileSelectedRows()).toEqual([b]);
  });
  it('keeps desktop checkbox selection independent for equal numeric ids',()=>{
    const a:any={id:7,archiveSelectionKey:'DOCUMENT-7',name:'מסמך'},b:any={id:7,archiveSelectionKey:'EXPENSE-7',name:'הוצאה'};
    fixture.componentRef.setInput('selectionKey','archiveSelectionKey');fixture.componentRef.setInput('dataTable',[a,b]);fixture.componentRef.setInput('showCheckbox',true);fixture.componentRef.setInput('selectionModeCheckBox','multiple');fixture.detectChanges();
    const table=fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
    table.toggleRowWithCheckbox({originalEvent:new MouseEvent('click'),rowIndex:0},a);table.toggleRowWithCheckbox({originalEvent:new MouseEvent('click'),rowIndex:1},b);
    expect(component.selectedTrans.length).toBe(2);
  });
  it('keeps opted-in hover actions inside a narrow table and aligned with its row', fakeAsync(() => {
    fixture.componentRef.setInput('rowActionsWithinTable', true);
    fixture.detectChanges();
    const table: HTMLElement = fixture.nativeElement.querySelector('.table');
    table.style.width='320px';table.style.marginLeft='180px';
    const tr: HTMLElement = table.querySelector('tbody tr')!;
    component.onRowEnter(0,row,{currentTarget:tr} as unknown as MouseEvent);
    tick(100);fixture.detectChanges();tick(500);fixture.detectChanges();
    const actions: HTMLElement=table.querySelector('.floating-buttons')!;
    const bounds=table.getBoundingClientRect(),buttons=actions.getBoundingClientRect(),rowBounds=tr.getBoundingClientRect();
    expect(getComputedStyle(actions).position).toBe('absolute');
    expect(buttons.left).toBeGreaterThanOrEqual(bounds.left-1);
    expect(buttons.right).toBeLessThanOrEqual(bounds.right+1);
    expect(Math.abs(buttons.top-rowBounds.top)).toBeLessThan(2);
    actions.querySelector('button')!.click();
    expect(callback).toHaveBeenCalledOnceWith(null,row);
    component.onRowLeave();tick(400);fixture.detectChanges();
  }));
  it('retains viewport positioning for consumers that do not opt in', fakeAsync(() => {
    const tr=fixture.nativeElement.querySelector('tbody tr');
    component.onRowEnter(0,row,{currentTarget:tr} as unknown as MouseEvent);
    tick(100);fixture.detectChanges();tick(500);
    expect(component.rowActionsWithinTable()).toBeFalse();
    expect(getComputedStyle(fixture.nativeElement.querySelector('.floating-buttons')).position).toBe('fixed');
    component.onRowLeave();tick(400);
  }));

  for (const mobileView of [false,true]) {
    it(`keeps retained rows visible during a background pull and after failure (mobile=${mobileView})`, () => {
      mobile.set(mobileView);
      if (mobileView) fixture.componentRef.setInput('mobileCardConfig',{primaryFields:['name']});
      fixture.componentRef.setInput('useSyncState',true);
      fixture.componentRef.setInput('preserveRowsDuringSync',true);
      fixture.componentRef.setInput('processStatus','running');
      fixture.detectChanges();
      expect(component.effectiveIsLoading()).toBeFalse();
      expect(component.dataTable()).toEqual([row]);
      expect(fixture.nativeElement.textContent).toContain('מסמך');
      expect(fixture.nativeElement.querySelector('.pi-spinner-dotted')).toBeNull();
      expect(fixture.nativeElement.textContent).toContain('נתונים נמשכים מהבנק');
      expect(fixture.nativeElement.querySelector('.table-container').getAttribute('aria-busy')).toBe('false');
      fixture.componentRef.setInput('processStatus','failed');fixture.detectChanges();
      expect(component.effectiveIsLoading()).toBeFalse();
      expect(fixture.nativeElement.textContent).toContain('מסמך');
      expect(fixture.nativeElement.querySelector('.sync-error-text')).toBeNull();
      expect(fixture.nativeElement.querySelector('.pi-spinner-dotted')).toBeNull();
    });
    it(`keeps retained rows readable until refreshed table data arrives (mobile=${mobileView})`, () => {
      mobile.set(mobileView);
      if (mobileView) fixture.componentRef.setInput('mobileCardConfig',{primaryFields:['name']});
      fixture.componentRef.setInput('useSyncState',true);
      fixture.componentRef.setInput('preserveRowsDuringSync',true);
      fixture.componentRef.setInput('processStatus','completed');
      fixture.componentRef.setInput('isLoadingState',true);fixture.detectChanges();
      expect(component.effectiveIsLoading()).toBeFalse();
      expect(component.dataTable()).toEqual([row]);
      fixture.componentRef.setInput('isLoadingState',false);fixture.detectChanges();
      expect(component.effectiveIsLoading()).toBeFalse();
      expect(fixture.nativeElement.textContent).toContain('מסמך');
      expect(fixture.nativeElement.querySelector('.table-container').getAttribute('aria-busy')).toBe('false');
    });
  }

  function menu(): TableRowActionsMenuComponent {
    return fixture.debugElement.query(By.directive(TableRowActionsMenuComponent)).componentInstance;
  }
  for (const mobileLayout of [false, true]) {
    it(`uses optional empty text only for an empty source and preserves search/failure/loading states (mobile=${mobileLayout})`, () => {
      mobile.set(mobileLayout);
      fixture.componentRef.setInput('mobileCardConfig', { primaryFields: ['name'] });
      fixture.componentRef.setInput('emptyText', 'אין נתונים כי אין חיבור לבנקאות פתוחה');
      fixture.componentRef.setInput('dataTable', []); fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('אין נתונים כי אין חיבור לבנקאות פתוחה');
      fixture.componentRef.setInput('dataTable', [row]); component.searchTerm.set('missing-name'); fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('אויש, לא מצאנו את מה שחיפשת');
      expect(fixture.nativeElement.textContent).not.toContain('אין נתונים כי אין חיבור לבנקאות פתוחה');
      fixture.componentRef.setInput('dataTable', []); component.searchTerm.set('');
      fixture.componentRef.setInput('useSyncState', true); fixture.componentRef.setInput('processStatus', 'failed'); fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('שגיאה במשיכת הנתונים');
      expect(fixture.nativeElement.textContent).not.toContain('אין נתונים כי אין חיבור לבנקאות פתוחה');
      fixture.componentRef.setInput('processStatus', 'running'); fixture.detectChanges();
      expect(fixture.nativeElement.textContent).not.toContain('אין נתונים כי אין חיבור לבנקאות פתוחה');
    });
  }

  it('renders the same filtered actions in desktop, mobile cards and mobile table rows', () => {
    fixture.componentRef.setInput('actions', [action, { ...action, name: 'hidden', showWhen: () => false }]);
    component.hoveredRowInfo.set({ row, top: 0 });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.floating-buttons app-p-button').length).toBe(1);
    mobile.set(true);
    fixture.detectChanges();
    expect(menu().actions().map(a => a.name)).toEqual(['preview']);
    expect(fixture.nativeElement.querySelector('.floating-buttons')).toBeNull();
    fixture.componentRef.setInput('mobileCardConfig', { primaryFields: ['name'], highlightedField: 'sum', dateField: 'date' });
    fixture.detectChanges();
    expect(menu().actions().map(a => a.name)).toEqual(['preview']);
  });

  for (const cards of [false, true]) {
    it('executes a mobile ' + (cards ? 'card' : 'table') + ' action on its explicit row without hover', () => {
      mobile.set(true);
      if (cards) fixture.componentRef.setInput('mobileCardConfig', { primaryFields: ['name'], highlightedField: 'sum', dateField: 'date' });
      fixture.detectChanges();
      (fixture.nativeElement.querySelector('.actions-trigger') as HTMLButtonElement).click();
      fixture.detectChanges();
      (fixture.nativeElement.querySelector('.action-item') as HTMLButtonElement).click();
      expect(callback).toHaveBeenCalledOnceWith(null, row);
      expect(component.hoveredRowInfo()).toBeNull();
    });
  }

  it('hides the mobile trigger when all actions are unavailable', () => {
    mobile.set(true);
    fixture.componentRef.setInput('actions', [{ ...action, showWhen: () => false }]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.actions-trigger')).toBeNull();
  });

  it('exposes an opt-in attachment fallback on mobile even with no configured actions', () => {
    mobile.set(true);
    fixture.componentRef.setInput('actions', []);
    fixture.componentRef.setInput('dataTable', [{ id: 8 }]);
    fixture.componentRef.setInput('fileAttachmentEnabled', true);
    fixture.detectChanges();
    expect(menu().actions().map(a => a.name)).toEqual(['__attach-file']);
    expect(fixture.nativeElement.querySelector('.actions-trigger')).not.toBeNull();
  });

  it('rechecks visibility and loading before execution', () => {
    fixture.componentRef.setInput('actions', [{ ...action, showWhen: () => false }]);
    component.executeAction(action, row);
    expect(callback).not.toHaveBeenCalled();
    const loading = { ...action, isLoading: () => true };
    fixture.componentRef.setInput('actions', [loading]);
    component.executeAction(loading, row);
    expect(callback).not.toHaveBeenCalled();
  });

  it('never provides a file input to an ordinary edit action', () => {
    const edit = { ...action, name: 'edit' };
    fixture.componentRef.setInput('actions', [edit]);
    component.executeAction(edit, row);
    expect(callback).toHaveBeenCalledOnceWith(null, row);
  });

  it('keeps a stable file input and gives replacement the selected row', () => {
    const replace = { ...action, name: 'edit', execution: 'fileInput' as const };
    fixture.componentRef.setInput('actions', [replace]);
    mobile.set(true);
    fixture.detectChanges();
    const input = component.fileInput.nativeElement;
    component.executeAction(replace, row);
    expect(callback).toHaveBeenCalledOnceWith(input, row);
    component.hoveredRowInfo.set({ row: { id: 99 }, top: 0 });
    fixture.detectChanges();
    expect(component.fileInput.nativeElement).toBe(input);
  });

  function selectFile(input: HTMLInputElement, file?: File): void {
    const transfer = new DataTransfer();
    if (file) transfer.items.add(file);
    input.files = transfer.files;
    input.dispatchEvent(new Event('change'));
  }

  it('emits one attachment event for the selected row even if hover changes', () => {
    const target = { id: 8 };
    const file = new File(['pdf'], 'receipt.pdf', { type: 'application/pdf' });
    fixture.componentRef.setInput('fileAttachmentEnabled', true);
    fixture.detectChanges();
    const input = component.fileInput.nativeElement;
    spyOn(input, 'click');
    const emit = spyOn(component.fileChange, 'emit');
    component.triggerFileInput(target);
    component.hoveredRowInfo.set({ row, top: 0 });
    selectFile(input, file);
    expect(emit).toHaveBeenCalledOnceWith({ row: target, file });
    selectFile(input, file);
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it('leaves replacement files for the parent listener without emitting an attachment', () => {
    const file = new File(['pdf'], 'replacement.pdf');
    let selected: File | undefined;
    const replace: IGenericTableAction = { ...action, execution: 'fileInput', action: input => {
      input.addEventListener('change', () => selected = input.files[0], { once: true });
    } };
    fixture.componentRef.setInput('actions', [replace]);
    fixture.detectChanges();
    const emit = spyOn(component.fileChange, 'emit');
    component.executeAction(replace, row);
    selectFile(component.fileInput.nativeElement, file);
    expect(selected).toBe(file);
    expect(emit).not.toHaveBeenCalled();
  });

  it('does not upload when a file selection is canceled', () => {
    fixture.componentRef.setInput('fileAttachmentEnabled', true);
    fixture.detectChanges();
    spyOn(component.fileInput.nativeElement, 'click');
    const emit = spyOn(component.fileChange, 'emit');
    component.triggerFileInput({ id: 8 });
    selectFile(component.fileInput.nativeElement);
    expect(emit).not.toHaveBeenCalled();
  });

  it('clears the attachment target on a native picker cancel event', () => {
    fixture.componentRef.setInput('fileAttachmentEnabled', true);
    fixture.detectChanges();
    const input = component.fileInput.nativeElement;
    spyOn(input, 'click');
    const emit = spyOn(component.fileChange, 'emit');
    component.triggerFileInput({ id: 8 });
    input.dispatchEvent(new Event('cancel'));
    selectFile(input, new File(['pdf'], 'ignored.pdf'));
    expect(emit).not.toHaveBeenCalled();
  });

  it('uses the current callback when an action definition is refreshed', () => {
    const nextCallback = jasmine.createSpy('updated action');
    fixture.componentRef.setInput('actions', [{ ...action, action: nextCallback }]);
    component.executeAction(action, row);
    expect(callback).not.toHaveBeenCalled();
    expect(nextCallback).toHaveBeenCalledOnceWith(null, row);
  });

  it('does not create a picker or attachment action when file editing is disabled', () => {
    fixture.componentRef.setInput('fileAttachmentEnabled', true);
    fixture.componentRef.setInput('fileEditingEnabled', false);
    fixture.detectChanges();
    expect(component.fileInput).toBeUndefined();
    expect(component.getActionsForRow({ id: 8 })).toEqual([]);
    expect(component.getActionsForRow(row).map(a => a.name)).toEqual(['preview']);
  });

  it('treats a Drive link as stored even without a Firebase path', () => {
    expect(component.hasStoredFile({ id: 7, sourceDocumentId: 42 })).toBeTrue();
    expect(component.showAttachButton({ id: 7, sourceDocumentId: 42 })).toBeFalse();
    expect(component.getActionsForRow({ id: 7, sourceDocumentId: 42 }).map(a => a.name)).toEqual(['preview']);
  });

  it('keeps unchanged action inputs stable without caching mutable row visibility', () => {
    const mutableRow = { id: 80, allowed: true };
    const conditional = { ...action, fileRequirement: undefined, showWhen: (target: IRowDataTable) => !!target['allowed'] };
    fixture.componentRef.setInput('actions', [conditional]);
    const first = component.getActionsForRow(mutableRow);
    expect(component.getActionsForRow(mutableRow)).toBe(first);
    fixture.componentRef.setInput('dataTable', [mutableRow]);
    const refreshed = component.getActionsForRow(mutableRow);
    expect(refreshed).not.toBe(first);
    expect(component.getActionsForRow(mutableRow)).toBe(refreshed);
    mutableRow.allowed = false;
    expect(component.getActionsForRow(mutableRow)).toEqual([]);
    component.executeAction(conditional, mutableRow);
    expect(callback).not.toHaveBeenCalled();
    mutableRow.allowed = true;
    expect(component.getActionsForRow(mutableRow)).toEqual([conditional]);
    const replacement = { ...conditional, action: jasmine.createSpy('replacement') };
    fixture.componentRef.setInput('actions', [replacement]);
    expect(component.getActionsForRow(mutableRow)[0]).toBe(replacement);
    component.executeAction(conditional, mutableRow);
    expect(replacement.action).toHaveBeenCalledOnceWith(null, mutableRow);
  });

});
