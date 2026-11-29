import { TestBed } from '@angular/core/testing';
import { FormBuilder } from '@angular/forms';
import { ConfirmationService, MessageService } from 'primeng/api';
import { of, Subject } from 'rxjs';
import { ExpenseDataService } from 'src/app/services/expense-data.service';
import { BookkeepingCatalogService, IBookingAccountRow } from 'src/app/services/bookkeeping-catalog.service';
import { CategoryManagementComponent } from './category-management.component';

describe('Sub-category selected-account preview', () => {
  let component: CategoryManagementComponent;
  let accounts: Subject<IBookingAccountRow[]>;
  let expenseService: jasmine.SpyObj<ExpenseDataService>;
  let confirmation: jasmine.SpyObj<ConfirmationService>;
  const card = (id: number, values: Partial<IBookingAccountRow> = {}): IBookingAccountRow => ({
    id, code: String(61300 + id * 10), name: 'מחשב', type: 'expense',
    sectionId: 1, sectionName: 'פחת', code6111: '3580', category6111: 'הוצאות הנהלה וכלליות',
    subCategory6111: 'פחת', formPart: 'A', vatPercent: 0, taxPercent: 45,
    reductionPercent: 15, isEquipment: true, recognitionType: 'RECOGNIZED',
    reportScope: 'pnl', isActive: true, ownerType: 'SYSTEM', chartOwnerKey: 'SYSTEM',
    accountantId: null, businessNumber: null, ownerName: null, visibleBusinessTypes: [], ...values,
  });
  const detail = (label: string) => component.editAccountDetails().find(item => item.label === label)?.value;
  const row = (accountId: number | null) => ({ id: 97, accountId, subCategoryName: 'מחשב', categoryName: 'ציוד', necessity: 'IMPORTANT' });

  beforeEach(() => {
    accounts = new Subject();
    expenseService = jasmine.createSpyObj('ExpenseDataService', ['getAllDefaultSubCategories', 'updateDefaultSubCategory']);
    expenseService.getAllDefaultSubCategories.and.returnValue(of([]));
    expenseService.updateDefaultSubCategory.and.returnValue(of({}) as any);
    confirmation = jasmine.createSpyObj('ConfirmationService', ['confirm']);
    TestBed.configureTestingModule({ providers: [
      FormBuilder,
      { provide: ExpenseDataService, useValue: expenseService },
      { provide: BookkeepingCatalogService, useValue: { listAccounts: () => accounts } },
      { provide: ConfirmationService, useValue: confirmation },
      { provide: MessageService, useValue: jasmine.createSpyObj('MessageService', ['add']) },
    ] });
    component = TestBed.runInInjectionContext(() => new CategoryManagementComponent());
    component.ngOnInit();
  });

  it('shows separate tax, VAT and depreciation values, and refreshes when the selection changes', () => {
    accounts.next([card(1), card(2, { taxPercent: 100, vatPercent: 66.67, reductionPercent: 33.33, code6111: '8050', formPart: 'C' })]);
    component.openUpdateConfirm(row(1));
    expect(detail('אחוז הכרה למס הכנסה')).toBe('45%');
    expect(detail('אחוז הכרה במע״מ')).toBe('0%');
    expect(detail('אחוז פחת')).toBe('15%');
    component.accountPickerForm.patchValue({ accountId: 2 });
    expect(detail('אחוז הכרה למס הכנסה')).toBe('100%');
    expect(detail('אחוז הכרה במע״מ')).toBe('66.67%');
    expect(detail('אחוז פחת')).toBe('33.33%');
    expect(detail('קוד 6111')).toBe('8050');
    expect(detail('חלק בטופס 6111')).toBe('מאזן');
  });

  it('resolves the selected card when accounts arrive after the dialog opens', () => {
    component.openUpdateConfirm(row(1));
    expect(component.loadingAccounts()).toBeTrue();
    expect(component.selectedEditAccount()).toBeNull();
    accounts.next([card(1)]);
    accounts.complete();
    expect(component.loadingAccounts()).toBeFalse();
    expect(detail('שם הכרטיס')).toBe('מחשב');
  });

  it('clears stale details for a cleared, unmapped or missing card', () => {
    accounts.next([card(1)]);
    component.openUpdateConfirm(row(1));
    expect(component.editAccountDetails().length).toBeGreaterThan(0);
    component.accountPickerForm.patchValue({ accountId: null });
    expect(component.editAccountDetails()).toEqual([]);
    component.openUpdateConfirm(row(999));
    expect(component.selectedEditAccount()).toBeNull();
    component.openUpdateConfirm(row(null));
    expect(component.editAccountDetails()).toEqual([]);
  });

  it('distinguishes missing values from zero and empty visibility from all businesses', () => {
    accounts.next([card(1, { taxPercent: null, reductionPercent: null, isEquipment: null, recognitionType: null })]);
    component.openUpdateConfirm(row(1));
    expect(detail('אחוז הכרה למס הכנסה')).toBe('—');
    expect(detail('אחוז הכרה במע״מ')).toBe('0%');
    expect(detail('אחוז פחת')).toBe('—');
    expect(detail('ציוד')).toBe('—');
    expect(detail('הכרה')).toBe('—');
    expect(detail('נראה לסוגי עסק')).toBe('לא נראה לאף עסק');
  });

  it('reports loading failure without manufacturing accounting defaults', () => {
    component.openUpdateConfirm(row(1));
    accounts.error(new Error('offline'));
    expect(component.loadingAccounts()).toBeFalse();
    expect(component.accountsLoadFailed()).toBeTrue();
    expect(component.editAccountDetails()).toEqual([]);
  });

  it('saves only the sub-category fields and selected pointer, never the displayed card data', () => {
    accounts.next([card(1), card(2)]);
    component.openUpdateConfirm(row(1));
    component.accountPickerForm.patchValue({ accountId: 2 });
    component.confirmAndSaveEdit();
    confirmation.confirm.calls.mostRecent().args[0].accept!();
    expect(expenseService.updateDefaultSubCategory).toHaveBeenCalledOnceWith(97, {
      subCategoryName: 'מחשב', categoryName: 'ציוד', necessity: 'IMPORTANT', accountId: 2,
    });
  });
});
