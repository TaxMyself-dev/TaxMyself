import { BankingConsentNavigation } from '../../services/open-banking-terms';
import { AppFeature } from '../../shared/access-control';
import { signal } from '@angular/core';
import { of, Subject } from 'rxjs';
import { FormArray, FormControl, FormGroup, Validators } from '@angular/forms';
import { SettingsNewPage, activePersonalSection } from './settings-new.page';

describe('new personal settings', () => {
  it('tracks manual scrolling and the short final section', () => {
    expect(activePersonalSection(600, 60, false)).toBe('account');
    expect(activePersonalSection(170, 60, false)).toBe('businesses');
    expect(activePersonalSection(224, 0, false)).toBe('businesses');
    expect(activePersonalSection(280, 60, true)).toBe('businesses');
    expect(activePersonalSection(600, 60, false)).toBe('account');
  });
  it('scrolls within the content container rather than the document', () => {
    const page: any = Object.create(SettingsNewPage.prototype);
    const scrollTo = jasmine.createSpy('scrollTo');
    page.activeSection = signal<'account' | 'businesses'>('account');
    page.scroller = { nativeElement: { scrollTop: 80, scrollHeight: 2000, clientHeight: 500, getBoundingClientRect: () => ({ top: 60 }), scrollTo } } as any;
    page.businessSection = { nativeElement: { getBoundingClientRect: () => ({ top: 700 }) } } as any;
    page.goTo('businesses');
    expect(scrollTo).toHaveBeenCalledWith(jasmine.objectContaining({ top: 688 }));
    page.goTo('account');
    expect(scrollTo).toHaveBeenCalledWith(jasmine.objectContaining({ top: 0 }));
  });
  it('blocks invalid personal saves and represented-client mutations', () => {
    const page: any = Object.create(SettingsNewPage.prototype);
    page.personalFormGroup = new FormGroup({ email: new FormControl('invalid', Validators.email) }) as any;
    page.authService = { isViewingAsClient: () => false } as any;
    page.persistAccountForm = jasmine.createSpy('save');
    page.savePersonal();
    expect(page.persistAccountForm).not.toHaveBeenCalled();
    page.personalFormGroup.get('email')!.setValue('valid@example.com');
    page.authService = { isViewingAsClient: () => true } as any;
    page.savePersonal();
    expect(page.persistAccountForm).not.toHaveBeenCalled();
    page.authService = { isViewingAsClient: () => false } as any;
    page.savePersonal();
    expect(page.persistAccountForm).toHaveBeenCalledTimes(1);
  });
  it('cancels only business edits and preserves the last saved values', () => {
    const page: any = Object.create(SettingsNewPage.prototype);
    page.businessEditing = signal<number | null>(null);
    const group = new FormGroup({ businessName: new FormControl('Saved business') });
    page.businessesFormArray = new FormArray([group]) as any;
    page.beginBusiness(0);
    group.patchValue({ businessName: 'Unsaved edit' });
    page.cancelBusiness();
    expect(group.value.businessName).toBe('Saved business');
    expect(page.businessEditing()).toBeNull();
  });
  it('removes a draft child locally and confirms deletion of a saved child', () => {
    const page: any = Object.create(SettingsNewPage.prototype);
    page.children = signal<any[]>([{ index: 7 }, {}]);
    page.childrenFormArray = new FormArray([new FormGroup({}), new FormGroup({})]);
    page.childEditing = signal<number | null>(1);
    page.confirmDeleteChild = jasmine.createSpy('confirm');
    page.removeNewChild(1);
    expect(page.childrenFormArray.length).toBe(1);
    expect(page.confirmDeleteChild).not.toHaveBeenCalled();
    page.removeNewChild(0);
    expect(page.confirmDeleteChild).toHaveBeenCalledWith(jasmine.objectContaining({ index: 7 }));
  });

  for (const isSpouse of [false, true]) {
    it(`returns ${isSpouse ? 'spouse' : 'personal'} fields to read-only only after successful save`, () => {
      const page: any = Object.create(SettingsNewPage.prototype);
      const request = new Subject<unknown>();
      const form = new FormGroup({ email: new FormControl('valid@example.com') });
      page.personalFormGroup = form;
      page.spouseFormGroup = form;
      page.personalEditing = signal(true);
      page.spouseEditing = signal(true);
      page.savingPersonal = signal(false);
      page.savingSpouse = signal(false);
      page.messageService = { add: jasmine.createSpy('message') };
      page.authService = { isViewingAsClient: () => false, updateUser: () => request,
        restoreUserData: () => of({ fName: 'Saved', email: 'saved@example.com' }) };
      isSpouse ? page.saveSpouse() : page.savePersonal();
      const editing = isSpouse ? page.spouseEditing : page.personalEditing;
      const saving = isSpouse ? page.savingSpouse : page.savingPersonal;
      expect(editing()).toBeTrue();
      expect(saving()).toBeTrue();
      request.next({});
      expect(editing()).toBeFalse();
      expect(saving()).toBeFalse();
      expect(page.userData.fName).toBe('Saved');
      expect(form.get('email')!.value).toBe('saved@example.com');
    });
    it(`keeps ${isSpouse ? 'spouse' : 'personal'} form editable after a failed save`, () => {
      const page: any = Object.create(SettingsNewPage.prototype);
      const request = new Subject<unknown>();
      page.personalFormGroup = new FormGroup({ email: new FormControl('valid@example.com') });
      page.spouseFormGroup = page.personalFormGroup;
      page.personalEditing = signal(true);
      page.spouseEditing = signal(true);
      page.savingPersonal = signal(false);
      page.savingSpouse = signal(false);
      page.messageService = { add: jasmine.createSpy('message') };
      page.authService = { isViewingAsClient: () => false, updateUser: () => request };
      isSpouse ? page.saveSpouse() : page.savePersonal();
      request.error(new Error('failed'));
      expect((isSpouse ? page.spouseEditing : page.personalEditing)()).toBeTrue();
      expect((isSpouse ? page.savingSpouse : page.savingPersonal)()).toBeFalse();
      expect(page.personalFormGroup.get('email').value).toBe('valid@example.com');
    });
  }
  it('keeps children editable while saving or after failure, and locks them after success', () => {
    const page: any = Object.create(SettingsNewPage.prototype);
    let request = new Subject<any[]>();
    page.childEditing = signal<number | null>(0);
    page.savingChildren = signal(false);
    page.children = signal<any[]>([]);
    page.childrenFormArray = new FormArray([new FormGroup({ childFName: new FormControl('Child'),
      childLName: new FormControl('Family'), childDate: new FormControl(new Date(2016, 6, 5)) })]);
    page.messageService = { add: jasmine.createSpy('message') };
    page.authService = { isViewingAsClient: () => false, updateChildren: jasmine.createSpy('save').and.callFake(() => request) };
    page.buildChildForm = (child: any) => new FormGroup({ childFName: new FormControl(child.childFName) });
    page.saveFamilyChildren();
    expect(page.authService.updateChildren).toHaveBeenCalledWith([
      { childFName: 'Child', childLName: 'Family', childDate: '2016-07-05' },
    ]);
    expect(page.childEditing()).toBe(0);
    request.error(new Error('failed'));
    expect(page.childEditing()).toBe(0);
    expect(page.savingChildren()).toBeFalse();
    request = new Subject<any[]>();
    page.saveFamilyChildren();
    request.next([{ index: 1, childFName: 'Child' }]);
    expect(page.childEditing()).toBeNull();
    expect(page.savingChildren()).toBeFalse();
    expect(page.childrenFormArray.at(0).get('childFName').value).toBe('Child');
  });});


describe('cancel new personal settings edits', () => {
  it('restores values including dates after clear, resets validation, and exits without saving', () => {
    const page: any = Object.create(SettingsNewPage.prototype);
    page.personalFormGroup = new FormGroup({name: new FormControl('Saved'), dateOfBirth: new FormControl(new Date(1990, 2, 4))});
    page.personalEditing = signal(false);
    page.savingPersonal = signal(false);
    page.beginPersonal();
    page.personalFormGroup.reset();
    page.personalFormGroup.markAllAsTouched();
    page.cancelPersonal();
    expect(page.personalFormGroup.value.name).toBe('Saved');
    expect(page.personalFormGroup.value.dateOfBirth).toEqual(new Date(1990, 2, 4));
    expect(page.personalFormGroup.pristine).toBeTrue();
    expect(page.personalFormGroup.untouched).toBeTrue();
    expect(page.personalEditing()).toBeFalse();
  });
  it('does not cancel while a save is pending', () => {
    const page: any = Object.create(SettingsNewPage.prototype);
    page.savingPersonal = signal(true);
    page.personalEditing = signal(true);
    page.cancelPersonal();
    expect(page.personalEditing()).toBeTrue();
  });
});


describe('cancel family edits', () => {
  function pageWithFamily(): any {
    const page: any = Object.create(SettingsNewPage.prototype);
    page.savingSpouse=signal(false);page.savingChildren=signal(false);
    page.spouseEditing=signal(false);page.showSpouse=signal(false);page.childEditing=signal(null);
    page.userData={spouseFName:'Saved spouse'};
    page.spouseFormGroup=new FormGroup({spouseFName:new FormControl('Saved spouse'),spouseDateOfBirth:new FormControl(new Date(1990,1,2))});
    page.children=signal([{index:1},{index:2}]);
    page.childrenFormArray=new FormArray([
      new FormGroup({childFName:new FormControl('First'),childDate:new FormControl(new Date(2020,2,3))}),
      new FormGroup({childFName:new FormControl('Second')})]);
    return page;
  }
  it('restores spouse values after clearing and exits edit mode', () => {
    const page=pageWithFamily();page.beginSpouse();page.spouseFormGroup.reset();page.spouseFormGroup.markAllAsTouched();page.cancelSpouse();
    expect(page.spouseFormGroup.value.spouseFName).toBe('Saved spouse');
    expect(page.spouseFormGroup.value.spouseDateOfBirth).toEqual(new Date(1990,1,2));
    expect(page.spouseFormGroup.untouched).toBeTrue();expect(page.spouseEditing()).toBeFalse();
  });
  it('restores one child including dates and cancels a prior edit when switching children', () => {
    const page=pageWithFamily();page.beginChild(0);page.childrenFormArray.at(0).reset();page.beginChild(1);
    expect(page.childrenFormArray.at(0).value.childFName).toBe('First');
    expect(page.childrenFormArray.at(0).value.childDate).toEqual(new Date(2020,2,3));
    page.childrenFormArray.at(1).reset();page.cancelChild();
    expect(page.childrenFormArray.at(1).value.childFName).toBe('Second');
    expect(page.childEditing()).toBeNull();
  });
  it('discards new family drafts without deleting saved relatives', () => {
    const page=pageWithFamily();page.userData={};page.spouseFormGroup.reset();page.beginSpouse();page.showSpouse.set(true);page.cancelSpouse();
    expect(page.hasSpouse()).toBeFalse();
    page.childrenFormArray.push(new FormGroup({childFName:new FormControl('Draft')}));
    page.children.update(list=>[...list,{}]);page.beginChild(2,true);page.cancelChild();
    expect(page.childrenFormArray.length).toBe(2);expect(page.children().length).toBe(2);
    expect(page.childrenFormArray.at(0).value.childFName).toBe('First');
  });
  it('blocks cancellation during pending saves', () => {
    const page=pageWithFamily();page.beginSpouse();page.beginChild(0);page.savingSpouse.set(true);page.savingChildren.set(true);
    page.cancelSpouse();page.cancelChild();expect(page.spouseEditing()).toBeTrue();expect(page.childEditing()).toBe(0);
  });
});


describe('clear child fields', () => {
  it('clears non-nullable names and the date, keeps other children and supports cancel', () => {
    const page: any = Object.create(SettingsNewPage.prototype);
    page.savingChildren=signal(false);page.childEditing=signal(null);
    const date=new Date(2020,2,3);
    const child=new FormGroup({childFName:new FormControl('First',{nonNullable:true}),childLName:new FormControl('Last',{nonNullable:true}),childDate:new FormControl(date)});
    const sibling=new FormGroup({childFName:new FormControl('Sibling',{nonNullable:true})});
    page.childrenFormArray=new FormArray([child,sibling]);
    page.beginChild(0);page.clearChild(0);
    expect(child.getRawValue()).toEqual({childFName:'',childLName:'',childDate:null});
    expect(sibling.value.childFName).toBe('Sibling');expect(page.childEditing()).toBe(0);
    page.cancelChild();expect(child.getRawValue()).toEqual({childFName:'First',childLName:'Last',childDate:date});
    expect(page.childEditing()).toBeNull();
  });
});

describe('additional bank account in settings', () => {
  function setup() {
    const page = Object.create(SettingsNewPage.prototype);
    page.authService = { isViewingAsClient: signal(false), getCurrentAuthUser: signal({uid: 'owner'}) };
    page.bankingActivated = signal(true);
    page.webinarOwner = signal(false);
    page.hasOpenBankingAccess = signal(true);
    page.bankingManagement = { synthetic: signal(false), targets: signal({hasOpenBanking: true}) };
    page.bankingActionLoading = signal(false);
    page.settingsAccess = { getFeatureState: jasmine.createSpy().and.returnValue({visible: true}) };
    page.bankingAccess = { handleFeatureAccess: jasmine.createSpy().and.returnValue({allowed: true}) };
    page.bankConsentOwner = signal(null);
    page.bankConsentChecked = signal(false);
    page.settingsRouter = { navigate: jasmine.createSpy() };
    return page;
  }

  it('requires fresh consent from the same owner before opening enrollment once', () => {
    const page = setup();
    page.bankConsentChecked.set(true);
    page.openBankConsent();
    expect(page.settingsAccess.getFeatureState).toHaveBeenCalledWith(AppFeature.ADD_OPEN_BANKING_BUTTON);
    expect(page.bankingAccess.handleFeatureAccess).toHaveBeenCalledWith(AppFeature.OPEN_BANKING_CONNECT);
    expect(page.bankConsentOwner()).toBe('owner');
    expect(page.bankConsentChecked()).toBeFalse();
    page.confirmBankConsent();
    page.bankConsentChecked.set(true);
    page.authService.getCurrentAuthUser.set({uid: 'other'});
    page.confirmBankConsent();
    expect(page.settingsRouter.navigate).not.toHaveBeenCalled();
    page.authService.getCurrentAuthUser.set({uid: 'owner'});
    page.confirmBankConsent();
    page.confirmBankConsent();
    expect(page.settingsRouter.navigate).toHaveBeenCalledOnceWith(['/billing/open-banking'],
      {info: new BankingConsentNavigation('owner')});
  });

  it('hides the action for disconnected, synthetic, represented and ineligible accounts', () => {
    const page = setup();
    expect(page.canAddBankAccount()).toBeTrue();
    for (const flag of [page.webinarOwner, page.authService.isViewingAsClient, page.bankingManagement.synthetic,
        page.hasOpenBankingAccess, page.bankingActivated]) {
      flag.set(!flag());
      expect(page.canAddBankAccount()).toBeFalse();
      flag.set(!flag());
    }
    page.userData = {hasOpenBanking: true};
    page.bankingManagement.targets.set({hasOpenBanking: false});
    expect(page.canAddBankAccount()).toBeFalse();
    page.bankingManagement.targets.set({hasOpenBanking: true});
    page.settingsAccess.getFeatureState.and.returnValue({visible: false});
    expect(page.canAddBankAccount()).toBeFalse();
  });

  it('blocks parallel operations and rechecks access before navigation', () => {
    const page = setup();
    page.bankingActionLoading.set(true);
    page.openBankConsent();
    expect(page.bankConsentOwner()).toBeNull();
    page.bankingActionLoading.set(false);
    page.openBankConsent();
    page.bankConsentChecked.set(true);
    page.bankingAccess.handleFeatureAccess.and.returnValue({allowed: false});
    page.confirmBankConsent();
    expect(page.settingsRouter.navigate).not.toHaveBeenCalled();
  });
});
