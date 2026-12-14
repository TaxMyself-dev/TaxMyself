import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormGroup } from '@angular/forms';
import { ReportingPeriodType } from 'src/app/shared/enums';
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

  it('applies the prior calendar month and handles January rollover', () => {
    jasmine.clock().install();
    try {
      jasmine.clock().mockDate(new Date(2027, 0, 15));
      const { component, form, applied } = create();
      expect(component.activePreset()).toBeNull();
      component.applyPreset(component.presets[1]);
      expect(component.activePreset()).toBe('previous');
      expect(form.value).toEqual({ businessNumber: 'first', periodMode: ReportingPeriodType.MONTHLY, year: 2026, month: '12' });
      expect(applied).toHaveBeenCalledOnceWith(form.value);
      component.applyPreset(component.presets[2]);
      expect(form.get('month')).toBeNull();
      expect(form.get('year')?.value).toBe(2027);
    } finally {
      jasmine.clock().uninstall();
    }
  });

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
