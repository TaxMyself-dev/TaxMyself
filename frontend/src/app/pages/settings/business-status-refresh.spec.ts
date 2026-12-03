import { fakeAsync, flushMicrotasks } from '@angular/core/testing';
import { signal } from '@angular/core';
import { FormControl, FormGroup } from '@angular/forms';
import { of } from 'rxjs';
import { SettingsFormBase } from './settings-form-base';
import { BusinessStatus, BusinessType } from '../../shared/enums';

describe('settings business mutation profile refresh', () => {
  function setup() {
    const page = Object.create(SettingsFormBase.prototype) as any;
    const profile = { firebaseId: 'owner', businessStatus: BusinessStatus.MULTI_BUSINESS };
    page.userData = { firebaseId: 'owner', businessStatus: BusinessStatus.SINGLE_BUSINESS };
    page.authService = {
      isViewingAsClient: jasmine.createSpy().and.returnValue(false),
      refreshOwnerProfile: jasmine.createSpy().and.returnValue(of(profile)),
    };
    page.genericService = {
      createBusiness: jasmine.createSpy().and.resolveTo({ id: 2 }),
      deleteBusiness: jasmine.createSpy().and.resolveTo(),
      businesses: () => [{ id: 1 }, { id: 2 }],
    };
    page.addBusinessFormGroup = new FormGroup({
      businessName: new FormControl('Second business'), businessType: new FormControl(BusinessType.EXEMPT),
    });
    page.addingBusiness = signal(false);
    page.addBusinessModalVisible = signal(true);
    page.businesses = signal([]);
    page.patchBusinessesFormArray = jasmine.createSpy();
    page.messageService = { add: jasmine.createSpy() };
    page.confirmationService = { confirm: jasmine.createSpy() };
    return { page, profile };
  }

  it('refreshes the cached owner before completing a successful create', fakeAsync(() => {
    const { page, profile } = setup();
    page.submitAddBusiness(); flushMicrotasks();
    expect(page.genericService.createBusiness).toHaveBeenCalled();
    expect(page.authService.refreshOwnerProfile).toHaveBeenCalledTimes(1);
    expect(page.userData).toBe(profile);
    expect(page.addBusinessModalVisible()).toBeFalse();
    expect(page.addingBusiness()).toBeFalse();
  }));

  it('refreshes the owner after confirmed deletion, including the last business', fakeAsync(() => {
    const { page, profile } = setup(); profile.businessStatus = BusinessStatus.NO_BUSINESS;
    page.deleteBusiness({ id: 1 });
    expect(page.genericService.deleteBusiness).not.toHaveBeenCalled();
    page.confirmationService.confirm.calls.mostRecent().args[0].accept(); flushMicrotasks();
    expect(page.genericService.deleteBusiness).toHaveBeenCalledWith(1);
    expect(page.authService.refreshOwnerProfile).toHaveBeenCalledTimes(1);
    expect(page.userData.businessStatus).toBe(BusinessStatus.NO_BUSINESS);
  }));

  it('keeps a successful mutation successful when profile refresh returns null', fakeAsync(() => {
    const { page } = setup(); page.authService.refreshOwnerProfile.and.returnValue(of(null));
    page.submitAddBusiness(); flushMicrotasks();
    expect(page.addBusinessModalVisible()).toBeFalse();
    expect(page.messageService.add).toHaveBeenCalledWith(jasmine.objectContaining({ severity: 'success' }));
  }));

  it('does not refresh or change the cached profile after failed create/delete', fakeAsync(() => {
    const { page } = setup(); const previous = page.userData;
    page.genericService.createBusiness.and.rejectWith(new Error('failed'));
    page.genericService.deleteBusiness.and.rejectWith(new Error('failed'));
    page.submitAddBusiness(); flushMicrotasks();
    page.deleteBusiness({ id: 1 });
    page.confirmationService.confirm.calls.mostRecent().args[0].accept(); flushMicrotasks();
    expect(page.authService.refreshOwnerProfile).not.toHaveBeenCalled();
    expect(page.userData).toBe(previous);
  }));

  it('never refreshes the real owner from a represented-client mutation callback', fakeAsync(() => {
    const { page } = setup(); page.authService.isViewingAsClient.and.returnValue(true);
    page.submitAddBusiness(); flushMicrotasks();
    expect(page.authService.refreshOwnerProfile).not.toHaveBeenCalled();
  }));
});
