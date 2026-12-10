import { GenericService } from '../../services/generic.service';
import { of, Subject } from 'rxjs';
import { FormBuilder, FormGroup, FormArray } from '@angular/forms';
import { signal } from '@angular/core';
import { SettingsFormBase } from '../settings/settings-form-base';
import { SettingsNewPage } from './settings-new.page';
import { BusinessType, VATReportingType } from '../../shared/enums';

const details = {bank:'בנק לדוגמה',branch:'001',accountNumber:'00012345',beneficiary:'ישראל ישראלי'};
describe('business bank settings', () => {
  let page: any;
  beforeEach(() => {
    page = Object.create(SettingsFormBase.prototype); page.fb = new FormBuilder();
  });
  it('requires all or none of the four fields and enforces lengths', () => {
    const form = page.buildBusinessForm({transferDetails:details});
    const bank = form.get('transferDetails') as FormGroup;
    expect(bank.valid).toBeTrue();
    bank.patchValue({bank:''}); expect(bank.invalid).toBeTrue();
    bank.reset(); expect(bank.valid).toBeTrue();
    bank.setValue({...details,accountNumber:'0'.repeat(41)}); expect(bank.invalid).toBeTrue();
  });
  it('omits bank details when saving the business profile', async () => {
    const business = {id:42,businessNumber:'123456789',businessType:BusinessType.EXEMPT,
      vatReportingType:VATReportingType.NOT_REQUIRED,transferDetails:details};
    const group = page.buildBusinessForm(business);
    page.businessesFormArray = new FormArray([group]); page.businesses = signal([business]);
    page.isCompany = () => false; page.savingBusinessId = signal(null);
    page.genericService = { updateBusiness:jasmine.createSpy().and.resolveTo(business), businesses:()=>[business] };
    page.patchBusinessesFormArray = jasmine.createSpy(); page.messageService = {add:jasmine.createSpy()};
    await page.saveBusiness(0);
    expect(page.genericService.updateBusiness).toHaveBeenCalledWith(jasmine.objectContaining({id:42}));
    expect(page.genericService.updateBusiness.calls.mostRecent().args[0]).not.toEqual(jasmine.objectContaining({transferDetails:details}));
  });
  it('cancels bank editing independently of the business profile', () => {
    const editor:any = Object.create(SettingsNewPage.prototype);
    editor.savingBankId = signal(null);
    editor.bankEditingId = signal(42);
    const group = page.buildBusinessForm({transferDetails:details});
    group.get('transferDetails').patchValue({accountNumber:'999'});
    editor.cancelBankDetails(group, {id:42, transferDetails:details});
    expect(group.get('transferDetails').value).toEqual(details);
    expect(editor.bankEditingId()).toBeNull();
  });
  it('clears bank details through a bank-only update after confirmation', async () => {
    const editor:any = Object.create(SettingsNewPage.prototype);
    const business = {id:42, firebaseId:'owner', transferDetails:details};
    const saved = {...business, transferDetails:null};
    editor.bankEditingId = signal(null); editor.savingBankId = signal(null);
    editor.businessEditing = signal(null); editor.savingBusinessId = signal(null);
    editor.businesses = signal([business]); editor.authService = {isViewingAsClient:()=>false};
    editor.genericService = {updateBusiness:jasmine.createSpy().and.resolveTo(saved)};
    editor.confirmationService = {confirm:jasmine.createSpy()};
    editor.messageService = {add:jasmine.createSpy()};
    const group = page.buildBusinessForm(business);
    editor.confirmDeleteBankDetails(group, business);
    expect(editor.genericService.updateBusiness).not.toHaveBeenCalled();
    editor.confirmationService.confirm.calls.mostRecent().args[0].accept();
    await Promise.resolve();
    expect(editor.genericService.updateBusiness).toHaveBeenCalledOnceWith({id:42, transferDetails:null});
    expect(editor.businesses()).toEqual([saved]);
  });
});

describe('confirmed business transfer cache', () => {
  function setup() {
    const service:any = Object.create(GenericService.prototype);
    const previous={id:42,firebaseId:'owner',transferDetails:null};
    const saved={...previous,transferDetails:details};
    service._businesses=signal([previous]);service.businesses=()=>service._businesses();
    service.identityStorage={setBusinesses:jasmine.createSpy()};
    service.http={patch:jasmine.createSpy().and.returnValue(of(saved))};
    service.loadBusinessesFromServer=jasmine.createSpy().and.resolveTo();
    return {service,saved};
  }
  it('retains a confirmed PATCH result when the later list refresh cannot update it', async () => {
    const {service,saved}=setup();
    await service.updateBusiness({id:42,transferDetails:details});
    expect(service.businesses()).toEqual([saved]);
    expect(service.identityStorage.setBusinesses).toHaveBeenCalledWith([saved]);
  });
  it('does not insert a trailing update into another business context', async () => {
    const {service}=setup(); const response=new Subject();service.http.patch.and.returnValue(response);
    const pending=service.updateBusiness({id:42,transferDetails:details});
    const other={id:99,firebaseId:'other',transferDetails:null};service._businesses.set([other]);
    response.next({id:42,firebaseId:'owner',transferDetails:details});response.complete();await pending;
    expect(service.businesses()).toEqual([other]);
  });
  it('does not change cached defaults after a failed PATCH', async () => {
    const {service}=setup();const response=new Subject();service.http.patch.and.returnValue(response);
    const pending=service.updateBusiness({id:42,transferDetails:details});response.error(new Error('offline'));
    await expectAsync(pending).toBeRejected();
    expect(service.businesses()[0].transferDetails).toBeNull();
    expect(service.identityStorage.setBusinesses).not.toHaveBeenCalled();
  });
});
