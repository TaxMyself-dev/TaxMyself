import { draftLineReady, draftPaymentReady } from './document-draft-readiness';
import { TestBed } from '@angular/core/testing';
import { FormBuilder } from '@angular/forms';
import { GenericService } from '../../services/generic.service';
import { DocumentsService } from '../../services/documents.service';
import { ShaamService } from '../../services/shaam.service';
import { ConfirmationService, MessageService } from 'primeng/api';
import { DocCreateBuilderService } from './doc-create-builder.service';
import { BusinessType } from '../../shared/enums';
import { computed, signal } from '@angular/core';
import { FormControl, FormGroup } from '@angular/forms';
import { of, Subject, throwError } from 'rxjs';
import { DocumentWorkspaceState, DocumentWorkspaceStore } from './document-workspace-state';
import { DocCreatePage } from './doc-create.page';
import { DocumentType } from './doc-cerate.enum';

describe('tab document workspace storage', () => {
  let store: DocumentWorkspaceStore;
  const state: DocumentWorkspaceState = {schemaVersion: 1, businessNumber: 'b1', docType: 'RECEIPT',
    forms: {general: {businessNumber: 'b1', docType: 'RECEIPT'}, line: {description: 'unfinished'}},
    lines: [], payments: [], ui: {editingLineIndex: 0}};
  beforeEach(() => {store = new DocumentWorkspaceStore();});
  afterEach(() => Object.keys(sessionStorage).filter(k => k.startsWith(DocumentWorkspaceStore.prefix))
    .forEach(k => sessionStorage.removeItem(k)));
  it('survives route recreation and refresh without mixing actors or effective users', () => {
    const key = store.key('actor', 'owner');
    store.write(key, state);
    expect(new DocumentWorkspaceStore().read(key)).toEqual(state);
    expect(store.read(store.key('actor', 'another-owner'))).toBeNull();
    expect(store.read(store.key('another-actor', 'owner'))).toBeNull();
  });
  it('keeps an independent snapshot including uncommitted fields', () => {
    const key = store.key('a', 'b');
    store.write(key, state);
    const read = store.read(key)!;
    read.forms.line.description = 'changed';
    expect(store.read(key)!.forms.line.description).toBe('unfinished');
  });
  it('retains navigation recovery in memory if browser storage is unavailable', () => {
    spyOn(Storage.prototype, 'setItem').and.throwError('quota');
    const key = store.key('a', 'b');
    expect(store.write(key, state)).toBeFalse();
    expect(store.read(key)).toEqual(state);
    store.clear(key);
    expect(store.read(key)).toBeNull();
  });
  it('rejects malformed and unsupported stored versions and missing identities', () => {
    expect(store.key('', 'b')).toBe('');
    const key = store.key('a', 'b');
    sessionStorage.setItem(key, '{broken');
    expect(store.read(key)).toBeNull();
    sessionStorage.setItem(key, JSON.stringify({...state, schemaVersion: 2}));
    expect(store.read(key)).toBeNull();
  });
});

describe('explicit document drafts and workspace coordination', () => {
  let page: any;
  beforeEach(() => {
    page = Object.create(DocCreatePage.prototype);
    Object.defineProperty(page, 'generalDetailsForm', {value: new FormGroup({businessNumber: new FormControl('b1'), docType: new FormControl(DocumentType.RECEIPT)}), configurable: true});
    Object.defineProperty(page, 'userDetailsForm', {value: new FormGroup({recipientName: new FormControl('partial customer')}), configurable: true});
    Object.defineProperty(page, 'lineDetailsForm', {value: new FormGroup({description: new FormControl('not added yet')}), configurable: true});
    page.paymentInputForm = new FormGroup({paymentSum: new FormControl('12')});
    page.transferDetailsForm = new FormGroup({bank: new FormControl('00')});
    page.withholdingTaxForm = new FormGroup({withholdingTaxAmount: new FormControl(0)});
    page.initialIndexForm = new FormGroup({initialIndex: new FormControl(100)});
    for (const name of ['isFileSelected', 'isUserExpanded', 'isWithholdingTaxExpanded', 'sendEmailToRecipient',
      'createPDFIsLoading', 'createPreviewPDFIsLoading', 'allocationNumberLoading', 'savingDraft']) page[name] = signal(false);
    page.lineItemsDraft = signal([]); page.paymentsDraft = signal([]);
    page.editingLineIndex = signal(null); page.editingPaymentIndex = signal(null);
    page.withholdingTaxAmount = signal(0); page.totalAmount = signal(0);
    page.documentRequestBusy = computed(() => page.createPDFIsLoading() || page.savingDraft());
    page.activePaymentMethod = {id: 'CASH'};
    page.workspaceReady = true; page.workspaceIdentity = 'identity'; page.currentWorkspaceIdentity = () => 'identity';
    page.docCreateService = {createDocumentDraft: jasmine.createSpy().and.returnValue(of({id: 4, version: 1})),
      updateDocumentDraft: jasmine.createSpy().and.returnValue(of({id: 4, version: 2}))};
    page.messageService = {add: jasmine.createSpy()};
    page.resetDocFormsAndDrafts = jasmine.createSpy();
    page.confirmationService = {confirm: jasmine.createSpy()};
  });
  it('restores agent payload-only drafts including recipient email preference', () => {
    page.draftBusinessNumber='b1'; page.draftsLoading=signal(false); page.draftRows=[];
    page.generalDetailsForm.controls.docType.setValue(null);
    page.restoreWorkspace=jasmine.createSpy().and.returnValue(true);page.persistWorkspace=jasmine.createSpy();
    page.docCreateService.getDocumentDraft=jasmine.createSpy().and.returnValue(of({id:7,version:2,businessNumber:'b1',docType:DocumentType.RECEIPT,payload:{docData:{recipientName:'Saved',recipientEmail:'saved@example.com',sendEmailToRecipient:true},linesData:[],paymentData:[]}}));
    page.openDocumentDraft({id:7});
    const state=page.restoreWorkspace.calls.mostRecent().args[0];
    expect(state.draftId).toBe(7);expect(state.draftVersion).toBe(2);
    expect(state.forms.user.recipientEmail).toBe('saved@example.com');expect(state.ui.sendEmailToRecipient).toBeTrue();
  });
  it('asks before replacing the current workspace with a linked draft',()=>{
    page.draftsLoading=signal(false);page.docCreateService.getDocumentDraft=jasmine.createSpy();
    page.openDocumentDraft({id:7});
    expect(page.confirmationService.confirm).toHaveBeenCalled();expect(page.docCreateService.getDocumentDraft).not.toHaveBeenCalled();
  });
  it('opens saved drafts with the selected business in the shared selector and loads its drafts', () => {
    page.draftFilterForm = new FormGroup({businessNumber: new FormControl('old')});
    page.gs = {businesses: () => [{businessNumber: 'fallback'}]};
    Object.defineProperty(page, 'selectedBusinessNumber', {value: 'b1', configurable: true});
    page.refreshDrafts = jasmine.createSpy();
    page.openDrafts();
    expect(page.draftsVisible).toBeTrue();
    expect(page.draftFilterForm.controls.businessNumber.value).toBe('b1');
    expect(page.draftBusinessNumber).toBe('b1');
    expect(page.refreshDrafts).toHaveBeenCalledTimes(1);
  });
  it('loads only the newly selected business drafts and discards a late previous response', () => {
    page.draftsLoading = signal(false);
    page.draftFilterForm = new FormGroup({businessNumber: new FormControl('b1')});
    const first = new Subject<any[]>(), second = new Subject<any[]>();
    page.docCreateService.listDocumentDrafts = jasmine.createSpy().and.returnValues(first, second);
    page.onDraftBusinessChanged();
    page.draftFilterForm.controls.businessNumber.setValue('b2');
    page.onDraftBusinessChanged();
    second.next([{id: 2}]); second.complete();
    first.next([{id: 1}]); first.complete();
    expect(page.docCreateService.listDocumentDrafts.calls.allArgs()).toEqual([['b1'], ['b2']]);
    expect(page.draftBusinessNumber).toBe('b2');
    expect(page.draftRows).toEqual([{id: 2}]);
    expect(page.draftsLoading()).toBeFalse();
  });
  it('routes mobile draft menu actions to the existing save, list and confirmed clear flows', () => {
    for (const name of ['saveDocumentDraft', 'openDrafts', 'clearDocument']) page[name] = jasmine.createSpy(name);
    const actions = page.mobileDraftMenuItems.filter((item: any) => item.type === 'action');
    expect(actions.map((item: any) => item.id)).toEqual(['save-draft', 'saved-drafts', 'clear-document']);
    actions.forEach((item: any) => item.action());
    expect(page.saveDocumentDraft).toHaveBeenCalledTimes(1);
    expect(page.openDrafts).toHaveBeenCalledTimes(1);
    expect(page.clearDocument).toHaveBeenCalledTimes(1);
  });
  it('requires a business and document type for mobile save and disables all actions while busy', () => {
    page.generalDetailsForm.get('docType').setValue(null);
    expect(page.mobileDraftMenuItems.find((item: any) => item.id === 'save-draft').disabled).toBeTrue();
    expect(page.mobileDraftMenuItems.find((item: any) => item.id === 'saved-drafts').disabled).toBeFalse();
    page.generalDetailsForm.get('docType').setValue(DocumentType.RECEIPT);
    page.generalDetailsForm.get('businessNumber').setValue(null);
    expect(page.mobileDraftMenuItems.find((item: any) => item.id === 'save-draft').disabled).toBeTrue();
    page.generalDetailsForm.get('businessNumber').setValue('b1');
    expect(page.mobileDraftMenuItems.find((item: any) => item.id === 'save-draft').disabled).toBeFalse();
    page.createPDFIsLoading.set(true);
    expect(page.mobileDraftMenuItems.filter((item: any) => item.type === 'action').every((item: any) => item.disabled)).toBeTrue();
  });
  it('offers mobile separate-save only on conflict and reuses the existing conflict action', () => {
    page.saveAsSeparateDraft = jasmine.createSpy();
    expect(page.mobileDraftMenuItems.some((item: any) => item.id === 'save-separate-draft')).toBeFalse();
    page.draftConflict = true;
    page.mobileDraftMenuItems.find((item: any) => item.id === 'save-separate-draft').action();
    expect(page.saveAsSeparateDraft).toHaveBeenCalledTimes(1);
  });
  it('captures business/type and entries still being edited without issuance validation', () => {
    const state = page.captureWorkspace();
    expect(state.businessNumber).toBe('b1');
    expect(state.docType).toBe(DocumentType.RECEIPT);
    expect(state.forms.line.description).toBe('not added yet');
    expect(state.forms.payment.paymentSum).toBe('12');
    expect(state.forms.transfer.bank).toBe('00');
  });
  it('saves incomplete document and clears only after the server confirms success', () => {
    const response = new Subject<any>();
    page.docCreateService.createDocumentDraft.and.returnValue(response);
    page.saveDocumentDraft();
    expect(page.resetDocFormsAndDrafts).not.toHaveBeenCalled();
    expect(page.savingDraft()).toBeTrue();
    const body = page.docCreateService.createDocumentDraft.calls.mostRecent().args[0];
    expect(body.editorState.forms.line.description).toBe('not added yet');
    expect(body.payload.docData.issuerBusinessNumber).toBe('b1');
    response.next({id: 4}); response.complete();
    expect(page.resetDocFormsAndDrafts).toHaveBeenCalledTimes(1);
    expect(page.savingDraft()).toBeFalse();
  });
  it('retains all input and releases save lock on failure', () => {
    page.docCreateService.createDocumentDraft.and.returnValue(throwError(() => ({status: 500})));
    page.saveDocumentDraft();
    expect(page.resetDocFormsAndDrafts).not.toHaveBeenCalled();
    expect(page.lineDetailsForm.value.description).toBe('not added yet');
    expect(page.savingDraft()).toBeFalse();
  });
  it('updates the selected draft with its version and offers separate save on conflict', () => {
    page.savedDraftId = 4; page.savedDraftVersion = 2;
    page.docCreateService.updateDocumentDraft.and.returnValue(throwError(() => ({status: 409})));
    page.saveDocumentDraft();
    expect(page.docCreateService.updateDocumentDraft.calls.mostRecent().args[0]).toBe(4);
    expect(page.docCreateService.updateDocumentDraft.calls.mostRecent().args[1].version).toBe(2);
    expect(page.draftConflict).toBeTrue();
    expect(page.resetDocFormsAndDrafts).not.toHaveBeenCalled();
    page.saveAsSeparateDraft();
    expect(page.docCreateService.createDocumentDraft).toHaveBeenCalledTimes(1);
  });
  it('does not clear a different effective user when a request completes late', () => {
    const response = new Subject<any>();
    page.docCreateService.createDocumentDraft.and.returnValue(response);
    page.saveDocumentDraft();
    page.currentWorkspaceIdentity = () => 'different';
    response.next({id: 4}); response.complete();
    expect(page.resetDocFormsAndDrafts).not.toHaveBeenCalled();
  });
  it('does not reset a new route when a save completes after leaving the component', () => {
    const response = new Subject<any>();
    page.docCreateService.createDocumentDraft.and.returnValue(response);
    page.saveDocumentDraft();
    page.persistWorkspace = jasmine.createSpy();
    page.ngOnDestroy();
    response.next({id: 4}); response.complete();
    expect(page.workspaceReady).toBeFalse();
    expect(page.resetDocFormsAndDrafts).not.toHaveBeenCalled();
  });
  it('requires business/type for a durable draft and prevents overlapping saves', () => {
    page.generalDetailsForm.get('docType').setValue(null);
    page.saveDocumentDraft();
    expect(page.docCreateService.createDocumentDraft).not.toHaveBeenCalled();
    page.generalDetailsForm.get('docType').setValue(DocumentType.RECEIPT);
    page.savingDraft.set(true);
    page.saveDocumentDraft();
    expect(page.docCreateService.createDocumentDraft).not.toHaveBeenCalled();
  });
  it('clear asks before resetting and does not delete the saved server draft', () => {
    page.clearDocument();
    expect(page.resetDocFormsAndDrafts).not.toHaveBeenCalled();
    page.confirmationService.confirm.calls.mostRecent().args[0].accept();
    expect(page.resetDocFormsAndDrafts).toHaveBeenCalledTimes(1);
  });
});


describe('complete partial document route round trip', () => {
  let pages: any[];
  let auth: any, api: any, store: DocumentWorkspaceStore;
  const businesses = [
    {businessNumber: 'b1', businessName: 'First', businessType: BusinessType.EXEMPT},
    {businessNumber: 'b2', businessName: 'Second', businessType: BusinessType.LICENSED},
  ];
  beforeEach(() => {
    pages = [];
    auth = {getCurrentAuthUser: () => ({uid: 'actor-roundtrip'}),
      getUserDataFromLocalStorage: () => ({firebaseId: 'owner-roundtrip'})};
    api = {getClients: () => of([]), getDocIndexes: () => of({docIndex: 101, generalIndex: 201, isInitial: false})};
    store = new DocumentWorkspaceStore();
    TestBed.configureTestingModule({providers: [
      {provide: GenericService, useValue: {businesses: () => businesses, businessSelectItems: () => [],
        mapLabelToName: () => [], isMobile: () => false}},
      {provide: DocumentsService, useValue: {}}, {provide: ShaamService, useValue: {}},
      {provide: ConfirmationService, useValue: {confirm: jasmine.createSpy()}},
      {provide: MessageService, useValue: {add: jasmine.createSpy()}},
      {provide: DocumentWorkspaceStore, useValue: store},
    ]});
  });
  afterEach(() => {
    pages.forEach(page => page.ngOnDestroy());
    Object.keys(sessionStorage).filter(k => k.startsWith(DocumentWorkspaceStore.prefix))
      .forEach(k => sessionStorage.removeItem(k));
  });
  function create(): any {
    const gs = TestBed.inject(GenericService);
    const page = TestBed.runInInjectionContext(() => new DocCreatePage(auth, {} as any, gs,
      {getCurrentNavigation: () => null} as any, api, new FormBuilder(), new DocCreateBuilderService(), {} as any));
    pages.push(page);
    page.ngOnInit();
    return page;
  }
  it('restores business, type, expanded fields, unfinished item and payment inputs', () => {
    const first = create();
    first.generalDetailsForm.patchValue({businessNumber: 'b2', docType: DocumentType.TAX_INVOICE});
    first.onBusinessSelection('b2');
    first.onSelectedDoc(DocumentType.TAX_INVOICE);
    first.expandUserDetails();
    first.userDetailsForm.patchValue({recipientName: 'customer draft', recipientAddress: 'unfinished address'});
    first.lineDetailsForm.patchValue({description: 'half typed item', sum: 25});
    first.paymentInputForm.patchValue({paymentSum: 17});
    first.transferDetailsForm.patchValue({bank: '001'});
    first.ngDoCheck();
    first.ngOnDestroy();
    const restored = create();
    expect(restored.selectedBusinessNumber).toBe('b2');
    expect(restored.generalDetailsForm.get('docType').value).toBe(DocumentType.TAX_INVOICE);
    expect(restored.userDetailsForm.get('recipientName').value).toBe('customer draft');
    expect(restored.isUserExpanded()).toBeTrue();
    expect(restored.lineDetailsForm.get('description').value).toBe('half typed item');
    expect(restored.transferDetailsForm.get('bank').value).toBe('001');
    expect(restored.lineItemsDraft()).toEqual([]);
    expect(restored.isFileSelected()).toBeTrue();
  });
  it('draft snapshots override business transfer defaults, including an explicitly empty snapshot', () => {
    const defaults = {bank: 'בנק לאומי', branch: '001', accountNumber: '000123', beneficiary: 'business'};
    const gs = TestBed.inject(GenericService) as any;
    gs.businesses = () => businesses.map(b => b.businessNumber === 'b2' ? {...b, transferDetails: defaults} : b);
    const page = create();
    page.generalDetailsForm.patchValue({businessNumber: 'b2', docType: DocumentType.TAX_INVOICE});
    page.onBusinessSelection('b2'); page.onSelectedDoc(DocumentType.TAX_INVOICE);
    expect(page.transferDetailsForm.getRawValue()).toEqual(defaults);
    const state = page.captureWorkspace();
    const snapshot = {...defaults, accountNumber: '009999', beneficiary: 'draft'};
    state.forms.transfer = snapshot;
    expect(page.restoreWorkspace(state)).toBeTrue();
    expect(page.transferDetailsForm.getRawValue()).toEqual(snapshot);
    state.forms.transfer = {};
    expect(page.restoreWorkspace(state)).toBeTrue();
    expect(Object.values(page.transferDetailsForm.getRawValue()).every(value => value === null)).toBeTrue();
  });
  it('blocks draft actions during bank-default saving and bank issuance during draft saving', () => {
    const page = create();
    page.docCreateService.createDocumentDraft = jasmine.createSpy();
    page.savingTransferDefaults.set(true);
    expect(page.documentRequestBusy()).toBeTrue();
    page.saveDocumentDraft(); page.clearDocument();
    expect(page.docCreateService.createDocumentDraft).not.toHaveBeenCalled();
    expect(page.confirmationService.confirm).not.toHaveBeenCalled();
    page.savingTransferDefaults.set(false);
    page.savingDraft.set(true);
    expect(page.documentRequestBusy()).toBeTrue();
    page.confirmCreateDoc();
    expect(page.transferDecisionVisible()).toBeFalse();
    expect(page.confirmationService.confirm).not.toHaveBeenCalled();
    page.savingDraft.set(false);
    expect(page.documentRequestBusy()).toBeFalse();
  });
  it('resets business/type and every editable row after an explicit clear', () => {
    const page = create();
    page.generalDetailsForm.patchValue({businessNumber: 'b2', docType: DocumentType.TAX_INVOICE});
    page.onBusinessSelection('b2'); page.onSelectedDoc(DocumentType.TAX_INVOICE);
    page.userDetailsForm.patchValue({recipientName: 'typed'});
    page.lineDetailsForm.patchValue({description: 'typed row'});
    page.transferDetailsForm.patchValue({bank: '001'});
    page.resetDocFormsAndDrafts();
    expect(page.generalDetailsForm.get('businessNumber').value).toBeNull();
    expect(page.generalDetailsForm.get('docType').value).toBeNull();
    expect(page.selectedBusinessNumber).toBe('');
    expect(page.userDetailsForm.get('recipientName').value).toBeNull();
    expect(page.lineDetailsForm.get('description').value).toBeNull();
    expect(page.transferDetailsForm.get('bank').value).toBeNull();
    expect(page.isFileSelected()).toBeFalse();
    expect(page.savedDraftId).toBeUndefined();
  });
});

describe('partial draft issuance readiness',()=>{
 it('requires completed row fields rather than accepting a placeholder row count',()=>{
  const ready={description:'Service',unitQuantity:'1',sum:'100',discount:0,vatOpts:'INCLUDE',vatRate:18};
  expect(draftLineReady(ready)).toBeTrue();
  for(const row of [{...ready,sum:undefined},{...ready,description:''},{...ready,vatRate:undefined},{...ready,vatOpts:undefined},{...ready,unitQuantity:0}]) expect(draftLineReady(row)).toBeFalse();
 });
 it('blocks missing received payment evidence',()=>{
  expect(draftPaymentReady({paymentMethod:'CASH',paymentSum:100,paymentDate:'2026-11-26'})).toBeTrue();
  expect(draftPaymentReady({paymentMethod:'CASH',paymentSum:100})).toBeFalse();
  expect(draftPaymentReady({paymentMethod:'CASH',paymentSum:0,paymentDate:'2026-11-26'})).toBeFalse();
 });
});
