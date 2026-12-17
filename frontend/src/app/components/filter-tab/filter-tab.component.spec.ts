import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormGroup } from '@angular/forms';
import { GenericService } from 'src/app/services/generic.service';
import { FilterTabComponent } from './filter-tab.component';

describe('Bookkeeping mobile filter actions', () => {
  const mobile = signal(true);

  beforeEach(() => {
    mobile.set(true);
    TestBed.configureTestingModule({
      imports: [FilterTabComponent],
      providers: [{ provide: GenericService, useValue: { isMobile: mobile } }],
    }).overrideTemplate(FilterTabComponent, '');
  });

  function create() {
    const fixture = TestBed.createComponent(FilterTabComponent);
    const form = new FormGroup({});
    fixture.componentRef.setInput('mobileSheet', true);
    fixture.componentRef.setInput('parentForm', form);
    fixture.componentRef.setInput('config', [
      { type: 'select', controlName: 'businessNumber', defaultValue: 'first', required: true },
      { type: 'period', controlName: 'period' },
    ]);
    const applied = jasmine.createSpy('applied');
    fixture.componentInstance.apply.subscribe(applied);
    fixture.detectChanges();
    return { component: fixture.componentInstance, form, applied };
  }

  it('discards an unapplied draft and submits the confirmed one once', () => {
    const { component, form, applied } = create();
    component.openSheet();
    component.draft()?.get('businessNumber')?.setValue('discarded');
    component.draft.set(null);
    expect(form.get('businessNumber')?.value).toBe('first');
    expect(applied).not.toHaveBeenCalled();

    component.openSheet();
    component.draft()?.get('businessNumber')?.setValue('confirmed');
    component.applyDraft();
    expect(applied).toHaveBeenCalledOnceWith({ businessNumber: 'confirmed' });
    expect(component.draft()).toBeNull();
    mobile.set(false);
    expect(component.useSheet()).toBeFalse();
  });
});
