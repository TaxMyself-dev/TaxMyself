import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MessageService } from 'primeng/api';
import { of } from 'rxjs';
import { TransactionsService } from 'src/app/pages/transactions/transactions.page.service';
import { GenericService } from 'src/app/services/generic.service';
import { MyPermissionsService } from 'src/app/services/my-permissions.service';
import { ISelectItem } from 'src/app/shared/interface';

import { AddCategoryComponent } from './add-category.component';

describe('AddCategoryComponent business selection', () => {
  const businesses = signal<ISelectItem[]>([]);
  let addCategory: jasmine.Spy;

  beforeEach(() => {
    businesses.set([]);
    addCategory = jasmine.createSpy('addCategory').and.returnValue(of([]));
    TestBed.configureTestingModule({
      imports: [AddCategoryComponent],
      providers: [
        MessageService,
        { provide: GenericService, useValue: { businessSelectItems: businesses } },
        { provide: TransactionsService, useValue: { categories: signal([]), addCategory, addSubCategory: addCategory, getClassificationCategories: () => of([{ name: "חשמל", value: "חשמל" }]) } },
        { provide: MyPermissionsService, useValue: { getMyPermissions: () => of([]) } },
      ],
    }).overrideTemplate(AddCategoryComponent, '');
  });

  function create() {
    const fixture = TestBed.createComponent(AddCategoryComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    component.mainForm.get('categoryName')?.setValue('חשמל');
    component.getSubCategoryFormByIndex(0).get('subCategoryName')?.setValue('משרד');
    return component;
  }

  it('pins the originating business and emits the actual created subcategory', () => {
    businesses.set([{name:'א', value:'111'}, {name:'ב', value:'222'}]);
    addCategory.and.returnValue(of([{ id: 7, subCategoryName: 'משרד', approvalStatus: 'APPROVED' }]));
    const f = TestBed.createComponent(AddCategoryComponent);
    f.componentRef.setInput('continuation', { business: '222', category:'חשמל', name:'משרד' });
    f.detectChanges();
    const c = f.componentInstance;
    const saved = jasmine.createSpy();
    c.created.subscribe(saved);
    expect(c.existingMode()).toBeTrue();
    c.addSwitch();
    expect(addCategory).toHaveBeenCalledWith(jasmine.objectContaining({categoryName:'חשמל'}), '222');
    expect(saved).toHaveBeenCalledWith({category:'חשמל', name:'משרד', id:7, ready:true});
  });

  it('uses the only business without requiring a choice', () => {
    businesses.set([{ name: 'עסק א', value: '111' }]);
    const component = create();
    component.addCategory();
    expect(addCategory).toHaveBeenCalledOnceWith(jasmine.objectContaining({ categoryName: 'חשמל' }), '111');
  });

  it('requires a choice with multiple businesses and saves under that business', () => {
    businesses.set([{ name: 'עסק א', value: '111' }, { name: 'עסק ב', value: '222' }]);
    const component = create();
    component.addCategory();
    expect(addCategory).not.toHaveBeenCalled();
    component.mainForm.get('businessNumber')?.setValue('222');
    component.addCategory();
    expect(addCategory).toHaveBeenCalledOnceWith(jasmine.objectContaining({ categoryName: 'חשמל' }), '222');
  });
});
