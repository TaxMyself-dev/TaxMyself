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
        { provide: TransactionsService, useValue: { categories: signal([]), addCategory } },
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
