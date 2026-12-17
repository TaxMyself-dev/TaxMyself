import { TestBed } from '@angular/core/testing';
import { RegisterPage } from '../pages/register/register.page';
import { ElementRef, signal } from '@angular/core';
import { FormBuilder, FormControl, Validators } from '@angular/forms';
import { SettingsNewPage } from '../pages/settings-new/settings-new.page';
import { ClientPanelPage } from '../pages/clients-panel/clients-panel.page';
import { israeliIdValidator, isValidIsraeliId } from './israeli-id';

describe('Israeli ID input', () => {
  it('requires all nine digits including a valid check digit', () => {
    for (const id of ['012345674', '123456782', '000000018']) expect(isValidIsraeliId(id)).toBeTrue();
    for (const id of ['12345674', '012345675', '0123456740', ' 012345674', '01234567a', '000000000', 123456782]) {
      expect(isValidIsraeliId(id)).toBeFalse();
    }
    expect(new FormControl('', [Validators.required, israeliIdValidator]).valid).toBeFalse();
  });

  it('stops invalid personal and spouse IDs before creating a Firebase account', () => {
    TestBed.configureTestingModule({ providers: [
      { provide: ElementRef, useValue: new ElementRef(document.createElement('div')) },
    ] });
    const auth: any = { SignUp: jasmine.createSpy(), error: signal(null) };
    const page = TestBed.runInInjectionContext(() =>
      new RegisterPage(null, null, auth, new FormBuilder(), null, null, null, null));
    const id = page.personalForm.get('id');
    const spouse = page.spouseForm.get('spouseId');
    expect(id.hasError('required')).toBeTrue();
    expect(spouse.valid).toBeTrue();
    id.setValue('12345674');
    page.handleFormRegister();
    expect(id.touched).toBeTrue();
    id.setValue('012345674');
    spouse.setValue('012345675');
    page.handleFormRegister();
    expect(spouse.touched).toBeTrue();
    expect(page.selectedFormModule()).toBe(page.registerFormModules.SPOUSE);
    expect(auth.SignUp).not.toHaveBeenCalled();
  });

  it('checks personal and spouse fields without rewriting input', () => {
    const page: any = Object.create(SettingsNewPage.prototype);
    page.fb = new FormBuilder();
    for (const control of [page.buildPersonalForm().get('id'), page.buildSpouseForm().get('spouseId')]) {
      expect(control.valid).toBeTrue();
      control.setValue('12345674');
      expect(control.hasError('israeliId')).toBeTrue();
      expect(control.value).toBe('12345674');
      control.setValue('012345674');
      expect(control.valid).toBeTrue();
    }
  });

  it('blocks a bad client ID and allows an omitted one', () => {
    const page: any = Object.create(ClientPanelPage.prototype);
    page.createClientErrors = signal({});
    page.createClientFormData = { phone: '0501234567', email: 'sample@example.com' };
    expect(page.validateCreateClientForm()).toBeTrue();
    page.createClientFormData.id = '012345675';
    expect(page.validateCreateClientForm()).toBeFalse();
    expect(page.createClientErrors().id).toBeTruthy();
  });
});
