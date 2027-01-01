import { draftLineReady, draftPaymentReady } from './document-draft-readiness';
import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { FormBuilder } from '@angular/forms';
import { GenericService } from '../../services/generic.service';
import { DocumentsService } from '../../services/documents.service';
import { ShaamService } from '../../services/shaam.service';
import { ConfirmationService, ConfirmEventType, MessageService } from 'primeng/api';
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
    page.gs = {businesses: () => [{businessNumber: 'b1'}, {businessNumber: 'b2'}]};
    page.savedDraftBusinessNumbers = signal([]);
    page.savedDraftPresenceVersion = 0;
    page.savedDraftPresenceContext = '';
    page.refreshSavedDraftAvailability = jasmine.createSpy('refresh availability');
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
    page.gs = {businesses: () => [{businessNumber: 'fallback'}, {businessNumber: 'b1'}]};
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
  it('routes mobile draft menu actions to save and list without a clear action', () => {
    for (const name of ['saveDocumentDraft', 'openDrafts']) page[name] = jasmine.createSpy(name);
    const actions = page.mobileDraftMenuItems.filter((item: any) => item.type === 'action');
    expect(actions.map((item: any) => item.id)).toEqual(['save-draft', 'saved-drafts']);
    actions.forEach((item: any) => item.action());
    expect(page.saveDocumentDraft).toHaveBeenCalledTimes(1);
    expect(page.openDrafts).toHaveBeenCalledTimes(1);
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
    expect(page.refreshSavedDraftAvailability).toHaveBeenCalledTimes(1);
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
});


describe('complete partial document route round trip', () => {
  let pages: any[];
  let auth: any, api: any, store: DocumentWorkspaceStore;
  let previousHistoryState: any;
  const businesses = [
    {businessNumber: 'b1', businessName: 'First', businessType: BusinessType.EXEMPT},
    {businessNumber: 'b2', businessName: 'Second', businessType: BusinessType.LICENSED},
  ];
  beforeEach(() => {
    spyOn(console, 'log');
    pages = [];
    previousHistoryState = history.state;
    auth = {getCurrentAuthUser: () => ({uid: 'actor-roundtrip'}),
      getUserDataFromLocalStorage: () => ({firebaseId: 'owner-roundtrip'})};
    api = {preloadPdf: () => of({accepted: true}), getClients: () => of([]), listDocumentDrafts: () => of([]), getDocIndexes: () => of({docIndex: 101, generalIndex: 201, isInitial: false}),
      loadDraft: jasmine.createSpy('load legacy draft').and.returnValue(of({exists: false})),
      getDocumentDraft: jasmine.createSpy('load selected draft')};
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
    history.replaceState(previousHistoryState, '');
    sessionStorage.removeItem('draft_businessNumber');
    sessionStorage.removeItem('draft_docType');
    sessionStorage.removeItem('allocation_draft_id');
    Object.keys(sessionStorage).filter(k => k.startsWith(DocumentWorkspaceStore.prefix))
      .forEach(k => sessionStorage.removeItem(k));
  });
  function create(navigation: any = null, queryParams: Record<string, string> = {}): any {
    const gs = TestBed.inject(GenericService);
    const page = TestBed.runInInjectionContext(() => new DocCreatePage(auth, {} as any, gs,
      {getCurrentNavigation: () => navigation, url: '/doc-create', parseUrl: () => ({queryParams})} as any,
      api, new FormBuilder(), new DocCreateBuilderService(), {} as any));
    pages.push(page);
    page.ngOnInit();
    return page;
  }
  function selectReceipt(page: DocCreatePage): void {
    page.generalDetailsForm.patchValue({businessNumber: 'b1', docType: DocumentType.RECEIPT});
    page.onBusinessSelection('b1');
    page.onSelectedDoc(DocumentType.RECEIPT);
  }
  function departurePrompt(): any {
    return (TestBed.inject(ConfirmationService).confirm as jasmine.Spy).calls.mostRecent().args[0];
  }
  it('allows a pristine page and ignores presentation changes and fetched numbering defaults', () => {
    const page = create();
    page.isPaymentExpanded = true;
    page.expandUserDetails();
    page.expandGeneralDetails();
    page.initialIndexForm.patchValue({initialIndex: 9000});
    expect(page.hasUnsavedDocumentChanges()).toBeFalse();
    expect(page.confirmDocumentDeparture()).toBeTrue();
    expect(TestBed.inject(ConfirmationService).confirm).not.toHaveBeenCalled();
  });
  it('protects unfinished fields, added rows and source metadata even when the form is invalid', () => {
    const page = create();
    for (const change of [
      () => page.userDetailsForm.patchValue({recipientName: 'Partial'}),
      () => page.lineDetailsForm.patchValue({description: 'Not added'}),
      () => page.paymentInputForm.patchValue({paymentSum: -100}),
      () => page.lineItemsDraft.set([{description: 'Added', sum: -100}]),
      () => page.paymentsDraft.set([{paymentSum: -100}]),
      () => {page.activePaymentMethod = {id: 'CASH'};},
      () => {page.parentDocNumber = '10000';},
    ]) {
      page.markDocumentClean();
      change();
      expect(page.hasUnsavedDocumentChanges()).toBeTrue();
    }
  });
  it('deduplicates pending departures and treats X/Escape as staying, not discarding', async () => {
    const page = create(); selectReceipt(page);
    const first = page.confirmDocumentDeparture();
    expect(page.confirmDocumentDeparture()).toBe(first);
    expect(TestBed.inject(ConfirmationService).confirm).toHaveBeenCalledTimes(1);
    departurePrompt().reject(ConfirmEventType.CANCEL);
    expect(await first).toBeFalse();
    const retry = page.confirmDocumentDeparture();
    departurePrompt().reject(ConfirmEventType.REJECT);
    expect(await retry).toBeTrue();
    expect(page.hasUnsavedDocumentChanges()).toBeTrue();
  });
  it('waits for draft persistence before leaving and saves unfinished inputs and source links', async () => {
    const saved = new Subject<any>();
    api.createDocumentDraft = jasmine.createSpy().and.returnValue(saved);
    const page = create(); selectReceipt(page);
    page.lineDetailsForm.patchValue({description: 'unfinished'});
    page.paymentInputForm.patchValue({paymentSum: -100});
    page.parentDocNumber = '10000';
    const decision = page.confirmDocumentDeparture();
    let settled = false; decision.then(() => settled = true);
    departurePrompt().accept();
    await Promise.resolve();
    expect(settled).toBeFalse();
    expect(page.savingDraft()).toBeTrue();
    const body = api.createDocumentDraft.calls.mostRecent().args[0];
    expect(body.editorState.forms.line.description).toBe('unfinished');
    expect(body.editorState.forms.payment.paymentSum).toBe(-100);
    expect(body.payload.docData.parentDocNumber).toBe('10000');
    saved.next({id: 1, version: 1}); saved.complete();
    expect(await decision).toBeTrue();
    expect(page.hasUnsavedDocumentChanges()).toBeFalse();
    expect(page.confirmDocumentDeparture()).toBeTrue();
  });
  for (const status of [500, 409]) {
    it(`keeps the document and cancels departure when draft saving fails (${status})`, async () => {
      api.createDocumentDraft = jasmine.createSpy().and.returnValue(throwError(() => ({status})));
      const page = create(); selectReceipt(page);
      page.lineDetailsForm.patchValue({description: 'Keep me'});
      const decision = page.confirmDocumentDeparture();
      departurePrompt().accept();
      expect(await decision).toBeFalse();
      expect(page.lineDetailsForm.value.description).toBe('Keep me');
      expect(page.hasUnsavedDocumentChanges()).toBeTrue();
      expect(page.savingDraft()).toBeFalse();
      expect(page.draftConflict).toBe(status === 409);
    });
  }
  it('keeps partial content when draft prerequisites are missing and blocks departure while busy', async () => {
    const page = create();
    page.userDetailsForm.patchValue({recipientName: 'Partial'});
    const decision = page.confirmDocumentDeparture();
    departurePrompt().accept();
    expect(await decision).toBeFalse();
    expect(page.userDetailsForm.value.recipientName).toBe('Partial');
    page.savingDraft.set(true);
    expect(page.confirmDocumentDeparture()).toBeFalse();
  });
  it('treats an explicitly opened saved draft as clean until it changes and updates its version', async () => {
    api.getDocumentDraft.and.returnValue(of({id: 7, version: 2, businessNumber: 'b1', docType: DocumentType.RECEIPT,
      payload: {docData: {recipientName: 'Saved'}, linesData: [], paymentData: []}}));
    api.updateDocumentDraft = jasmine.createSpy().and.returnValue(of({id: 7, version: 3}));
    const page = create(); page.draftBusinessNumber = 'b1';
    page.openDocumentDraft({id: 7});
    expect(page.confirmDocumentDeparture()).toBeTrue();
    page.userDetailsForm.patchValue({recipientName: 'Edited'});
    const decision = page.confirmDocumentDeparture(); departurePrompt().accept();
    expect(await decision).toBeTrue();
    expect(api.updateDocumentDraft.calls.mostRecent().args[0]).toBe(7);
    expect(api.updateDocumentDraft.calls.mostRecent().args[1].version).toBe(2);
  });
  it('attaches a native unload warning only for unsaved content and removes it on reset/destroy', () => {
    const attach = spyOn(window, 'addEventListener').and.callThrough();
    const detach = spyOn(window, 'removeEventListener').and.callThrough();
    const page = create();
    const unload = () => {const event = new Event('beforeunload', {cancelable: true}); page.warnBeforeDocumentUnload(event); return event.defaultPrevented;};
    page.ngDoCheck(); expect(unload()).toBeFalse();
    page.userDetailsForm.patchValue({recipientName: 'Unsaved'});
    page.ngDoCheck(); expect(unload()).toBeTrue();
    expect(attach).toHaveBeenCalledWith('beforeunload', page.warnBeforeDocumentUnload);
    page.resetDocFormsAndDrafts(); expect(unload()).toBeFalse();
    expect(detach).toHaveBeenCalledWith('beforeunload', page.warnBeforeDocumentUnload);
    page.userDetailsForm.patchValue({recipientName: 'Unsaved again'});
    page.ngDoCheck(); expect(unload()).toBeTrue();
    detach.calls.reset();
    page.ngOnDestroy(); expect(unload()).toBeFalse();
    expect(detach).toHaveBeenCalledWith('beforeunload', page.warnBeforeDocumentUnload);
  });
  it('bypasses the native warning only for the exact stored SHAAM departure and restores it on connection failure', fakeAsync(() => {
    const page = create(); selectReceipt(page);
    spyOn(page, 'buildDocPayload').and.returnValue({docData: {issuerBusinessNumber: 'b1'}});
    api.saveDraft = jasmine.createSpy().and.returnValue(of({success: true}));
    const shaam = TestBed.inject(ShaamService) as any;
    shaam.initiateOAuthFlow = jasmine.createSpy();
    page.showShaamConnectionRequiredDialog(); tick(150); departurePrompt().accept();
    const unload = () => {const event = new Event('beforeunload', {cancelable: true}); page.warnBeforeDocumentUnload(event); return event.defaultPrevented;};
    expect(unload()).toBeFalse();
    page.userDetailsForm.patchValue({recipientName: 'Later edit'});
    expect(unload()).toBeTrue();
    page.userDetailsForm.patchValue({recipientName: ''});
    page.showShaamConnectionError = jasmine.createSpy();
    shaam.initiateOAuthFlow.calls.mostRecent().args[1](new Error('offline'));
    expect(page.shaamDepartureFingerprint).toBeUndefined();
    expect(unload()).toBeTrue();
  }));
  it('reopens numbering with the saved starting number and updates the heading only after save', () => {
    api.getDocIndexes = () => of({docIndex: 3000, generalIndex: 201, isInitial: false, canEditInitialIndex: true});
    const saved = new Subject<number>();
    api.updateInitialDocNumber = jasmine.createSpy().and.returnValue(saved);
    const page = create();
    selectReceipt(page);
    expect(page.documentHeadingNumber).toBe(3000);
    expect(page.showInitialIndexDialog).toBeFalse();
    page.openInitialIndexEditor();
    expect(page.showInitialIndexDialog).toBeTrue();
    expect(page.initialIndexForm.value.initialIndex).toBe(3000);
    page.initialIndexForm.setValue({initialIndex: 3001});
    page.onClickInitialIndex();
    expect(api.updateInitialDocNumber).toHaveBeenCalledOnceWith(DocumentType.RECEIPT, 3001, 'b1');
    expect(page.documentHeadingNumber).toBe(3000);
    saved.next(3001);
    saved.complete();
    expect(page.documentHeadingNumber).toBe(3001);
    expect(page.showInitialIndexDialog).toBeFalse();
  });
  it('shows an issued series number but does not open the editor', () => {
    api.getDocIndexes = () => of({docIndex: 3001, generalIndex: 201, isInitial: false, canEditInitialIndex: false});
    const page = create();
    selectReceipt(page);
    expect(page.documentHeadingNumber).toBe(3001);
    page.openInitialIndexEditor();
    expect(page.showInitialIndexDialog).toBeFalse();
  });
  it('refreshes the heading and disables editing when issuance wins a race', () => {
    api.getDocIndexes = jasmine.createSpy().and.returnValues(
      of({docIndex: 3000, generalIndex: 201, isInitial: false, canEditInitialIndex: true}),
      of({docIndex: 3001, generalIndex: 202, isInitial: false, canEditInitialIndex: false}),
    );
    api.updateInitialDocNumber = () => throwError(() => ({status: 409}));
    const page = create();
    selectReceipt(page);
    page.openInitialIndexEditor();
    page.onClickInitialIndex();
    expect(page.documentHeadingNumber).toBe(3001);
    expect(page.docIndexes.canEditInitialIndex).toBeFalse();
    expect(page.showInitialIndexDialog).toBeFalse();
  });
  it('starts blank on re-entry despite an automatically saved workspace and source link', () => {
    const first = create();
    first.generalDetailsForm.patchValue({businessNumber: 'b2', docType: DocumentType.TAX_INVOICE});
    first.onBusinessSelection('b2');
    first.onSelectedDoc(DocumentType.TAX_INVOICE);
    first.expandUserDetails();
    first.userDetailsForm.patchValue({recipientName: 'customer draft', recipientAddress: 'unfinished address'});
    first.lineDetailsForm.patchValue({description: 'half typed item', sum: 25});
    first.paymentInputForm.patchValue({paymentSum: 17});
    first.transferDetailsForm.patchValue({bank: '001'});
    first.parentDocType = DocumentType.RECEIPT;
    first.parentDocNumber = '10000';
    first.docSubtitle = 'Previous correction';
    first.ngDoCheck();
    first.ngOnDestroy();
    const restored = create();
    expect(restored.selectedBusinessNumber).toBe('b1');
    expect(restored.generalDetailsForm.get('docType').value).toBeFalsy();
    expect(restored.userDetailsForm.get('recipientName').value).toBeFalsy();
    expect(restored.isUserExpanded()).toBeFalse();
    expect(restored.lineDetailsForm.get('description').value).toBeFalsy();
    expect(restored.paymentInputForm.get('paymentSum').value).toBeFalsy();
    expect(restored.transferDetailsForm.get('bank').value).toBeFalsy();
    expect(restored.lineItemsDraft()).toEqual([]);
    expect(restored.paymentsDraft()).toEqual([]);
    expect(restored.isFileSelected()).toBeFalse();
    expect(restored.parentDocType).toBeNull();
    expect(restored.parentDocNumber).toBeNull();
    expect(restored.docSubtitle).toBeNull();
  });
  for (const trigger of ['refresh', 'popstate']) {
    it(`ignores old cancellation history on ${trigger}`, () => {
      const state = {oppositeDocPayload: {docType: DocumentType.RECEIPT, businessNumber: 'b1',
        isNegativeReceipt: true, sourceDoc: {docType: DocumentType.RECEIPT, docNumber: '10000', sum: 1000}}};
      history.replaceState(state, '');
      const page = create(trigger === 'refresh' ? null : {trigger, extras: {state}});
      expect(page.generalDetailsForm.get('docType').value).toBeFalsy();
      expect(page.parentDocNumber).toBeNull();
      expect(page.lineItemsDraft()).toEqual([]);
      expect(page.paymentsDraft()).toEqual([]);
    });
  }
  it('does not load OAuth drafts from session markers on ordinary entry or after a delay', fakeAsync(() => {
    sessionStorage.setItem('draft_businessNumber', 'b1');
    sessionStorage.setItem('draft_docType', DocumentType.RECEIPT);
    const page = create();
    tick(1000);
    expect(api.loadDraft).not.toHaveBeenCalled();
    expect(api.getDocumentDraft).not.toHaveBeenCalled();
    expect(page.lineItemsDraft()).toEqual([]);
  }));
  it('loads only the exact OAuth draft after explicit continuation and never falls back', () => {
    sessionStorage.setItem('draft_businessNumber', 'b2');
    sessionStorage.setItem('draft_docType', DocumentType.TAX_INVOICE);
    create({extras: {info: {resumeShaamDraft: true}}});
    expect(api.loadDraft).toHaveBeenCalledOnceWith('b2', DocumentType.TAX_INVOICE);
    create();
    expect(api.loadDraft).toHaveBeenCalledTimes(1);
  });
  it('does not replay an OAuth continuation from persisted navigation state', () => {
    sessionStorage.setItem('draft_businessNumber', 'b2');
    sessionStorage.setItem('draft_docType', DocumentType.TAX_INVOICE);
    history.replaceState({resumeShaamDraft: true}, '');
    create({trigger: 'popstate', extras: {state: {resumeShaamDraft: true}}});
    expect(api.loadDraft).not.toHaveBeenCalled();
  });
  it('freezes the document leaving for SHAAM and restores it only through explicit continuation', fakeAsync(() => {
    const original = create();
    original.generalDetailsForm.patchValue({businessNumber: 'b2', docType: DocumentType.TAX_INVOICE});
    original.onBusinessSelection('b2');
    original.onSelectedDoc(DocumentType.TAX_INVOICE);
    original.expandUserDetails();
    original.userDetailsForm.patchValue({recipientName: 'Original customer', recipientAddress: 'Original address'});
    original.lineDetailsForm.patchValue({description: 'Uncommitted item', sum: 25});
    original.transferDetailsForm.patchValue({bank: 'Original bank', branch: '001', accountNumber: '0099', beneficiary: 'Original beneficiary'});
    original.lineItemsDraft.set([{description: 'Service', sum: 100, unitQuantity: 1, discount: 0,
      vatOpts: 'WITHOUT', sumBefVatPerUnit: 100, sumAftDisBefVatPerLine: 100, vatPerLine: 0}]);
    original.parentDocType = DocumentType.TRANSACTION_INVOICE;
    original.parentDocNumber = '5001';
    original.savedDraftId = 7; original.savedDraftVersion = 2;
    spyOn(original, 'buildDocPayload').and.returnValue({docData: {issuerBusinessNumber: 'b2'}});
    api.createDoc = jasmine.createSpy().and.returnValue(of({draftId: 7, version: 3}));
    const shaam: any = TestBed.inject(ShaamService);
    shaam.initiateOAuthFlow = jasmine.createSpy();
    original.showShaamConnectionRequiredDialog();
    tick(150);
    const confirmation = TestBed.inject(ConfirmationService).confirm as jasmine.Spy;
    confirmation.calls.mostRecent().args[0].accept();
    expect(api.createDoc).toHaveBeenCalledWith(jasmine.objectContaining({draftId: 7, draftVersion: 2,
      docData: jasmine.objectContaining({docStatus: 'PENDING_ALLOCATION'})}));
    expect(shaam.initiateOAuthFlow).toHaveBeenCalledWith('b2', jasmine.any(Function));
    const another = create();
    expect(another.parentDocNumber).toBeNull();
    expect(another.userDetailsForm.get('recipientName').value).toBeFalsy();
    another.userDetailsForm.patchValue({recipientName: 'Other work'});
    another.ngDoCheck();
    const returned = create({extras: {info: {resumeShaamDraft: true}}});
    expect(returned.selectedBusinessNumber).toBe('b2');
    expect(returned.userDetailsForm.get('recipientName').value).toBe('Original customer');
    expect(returned.userDetailsForm.get('recipientAddress').value).toBe('Original address');
    expect(returned.lineDetailsForm.get('description').value).toBe('Uncommitted item');
    expect(returned.lineItemsDraft()[0].description).toBe('Service');
    expect(returned.transferDetailsForm.get('accountNumber').value).toBe('0099');
    expect(returned.parentDocNumber).toBe('5001');
    expect(returned.savedDraftId).toBe(7); expect(returned.savedDraftVersion).toBe(3);
    expect(returned.allocationDraftOpen).toBeTrue();
    expect(returned.requestAllocationVoluntarily()).toBeTrue();
    expect(api.loadDraft).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('draft_businessNumber')).toBeNull();
    expect(store.read(returned.shaamReturnWorkspaceKey)).toBeNull();
  }));
  it('recovers a staged invoice receipt by exact ID after OAuth when the editor snapshot is gone', () => {
    sessionStorage.setItem('draft_businessNumber', 'b2');
    sessionStorage.setItem('draft_docType', DocumentType.TAX_INVOICE_RECEIPT);
    sessionStorage.setItem('allocation_draft_id', '17');
    api.getDocumentDraft.and.returnValue(of({id:17, version:4, status:'ALLOC_WAIT', businessNumber:'b2',
      docType:DocumentType.TAX_INVOICE_RECEIPT, payload:{docData:{recipientName:'Customer'},linesData:[],paymentData:[]}}));
    const page = create({extras: {info: {resumeShaamDraft: true}}});
    expect(api.getDocumentDraft).toHaveBeenCalledOnceWith(17, 'b2');
    expect(api.loadDraft).not.toHaveBeenCalled();
    expect(page.savedDraftVersion).toBe(4);
    expect(page.allocationDraftOpen).toBeTrue();
    expect(sessionStorage.getItem('allocation_draft_id')).toBeNull();
  });
  it('restores the selected OAuth document only after the continue action', () => {
    sessionStorage.setItem('draft_businessNumber', 'b2');
    sessionStorage.setItem('draft_docType', DocumentType.TAX_INVOICE);
    api.loadDraft.and.returnValue(of({exists: true, draft: {docData: {
      docType: DocumentType.TAX_INVOICE, recipientName: 'Explicit continuation', docDate: '2026-12-13',
    }, linesData: [], paymentData: []}}));
    const page = create({extras: {info: {resumeShaamDraft: true}}});
    expect(api.loadDraft).toHaveBeenCalledOnceWith('b2', DocumentType.TAX_INVOICE);
    expect(page.userDetailsForm.get('recipientName').value).toBe('Explicit continuation');
    expect(sessionStorage.getItem('draft_businessNumber')).toBeNull();
  });
  it('does not search other drafts if the explicitly requested OAuth draft fails to load', () => {
    sessionStorage.setItem('draft_businessNumber', 'b2');
    sessionStorage.setItem('draft_docType', DocumentType.TAX_INVOICE);
    api.loadDraft.and.returnValue(throwError(() => ({status: 500})));
    const page = create({extras: {info: {resumeShaamDraft: true}}});
    expect(api.loadDraft).toHaveBeenCalledOnceWith('b2', DocumentType.TAX_INVOICE);
    expect(page.parentDocNumber).toBeNull();
    expect(page.lineItemsDraft()).toEqual([]);
  });
  it('does not guess another business or type for stale OAuth continuation context', () => {
    sessionStorage.setItem('draft_businessNumber', 'unavailable');
    sessionStorage.setItem('draft_docType', DocumentType.RECEIPT);
    create({extras: {info: {resumeShaamDraft: true}}});
    expect(api.loadDraft).not.toHaveBeenCalled();
    sessionStorage.setItem('draft_businessNumber', 'b1');
    sessionStorage.setItem('draft_docType', 'invalid');
    create({extras: {info: {resumeShaamDraft: true}}});
    expect(api.loadDraft).not.toHaveBeenCalled();
  });
  it('requires explicit approval before loading a draft URL, even on a blank page', () => {
    api.getDocumentDraft.and.returnValue(of({id: 7, version: 1, businessNumber: 'b1', docType: DocumentType.RECEIPT,
      payload: {docData: {docType: DocumentType.RECEIPT, recipientName: 'Chosen customer',
        parentDocType: DocumentType.RECEIPT, parentDocNumber: '10000'}, linesData: [], paymentData: []}}));
    const page = create(null, {draftId: '7', businessNumber: 'b1'});
    const confirmation = TestBed.inject(ConfirmationService).confirm as jasmine.Spy;
    expect(confirmation).toHaveBeenCalledTimes(1);
    expect(api.getDocumentDraft).not.toHaveBeenCalled();
    expect(page.parentDocNumber).toBeNull();
    expect(page.userDetailsForm.get('recipientName').value).toBeFalsy();
    confirmation.calls.mostRecent().args[0].accept();
    expect(api.getDocumentDraft).toHaveBeenCalledOnceWith(7, 'b1');
    expect(page.parentDocNumber).toBe('10000');
    expect(page.userDetailsForm.get('recipientName').value).toBe('Chosen customer');
    const refreshed = create(null, {draftId: '7', businessNumber: 'b1'});
    expect(confirmation).toHaveBeenCalledTimes(2);
    expect(api.getDocumentDraft).toHaveBeenCalledTimes(1);
    expect(refreshed.parentDocNumber).toBeNull();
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
    page.saveDocumentDraft(); page.openDrafts();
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
  for (const businessCount of [0, 1, 2]) {
    it(`resets document content with ${businessCount} available businesses and selects only a sole business`, () => {
      const page = create();
      selectReceipt(page);
      page.userDetailsForm.patchValue({recipientName: 'Previous recipient'});
      page.lineDetailsForm.patchValue({description: 'Previous line'});
      page.lineItemsDraft.set([{description: 'Previous committed line'}]);
      page.paymentsDraft.set([{paymentSum: 100}]);
      page.savedDraftId = 7;
      const available = businessCount === 1 ? [businesses[1]] : businesses.slice(0, businessCount);
      spyOn(TestBed.inject(GenericService), 'businesses').and.returnValue(available as any);

      page.resetDocFormsAndDrafts();

      expect(page.generalDetailsForm.get('businessNumber').value).toBe(businessCount === 1 ? 'b2' : null);
      expect(page.selectedBusinessNumber).toBe(businessCount === 1 ? 'b2' : '');
      expect(page.showBusinessSelector).toBe(businessCount !== 1);
      if (businessCount === 1) {
        expect(page.selectedBusinessName).toBe('Second');
        expect(page.selectedBusinessType()).toBe(BusinessType.LICENSED);
      }
      expect(page.generalDetailsForm.get('docType').value).toBeNull();
      expect(page.userDetailsForm.get('recipientName').value).toBeNull();
      expect(page.lineDetailsForm.get('description').value).toBeNull();
      expect(page.lineItemsDraft()).toEqual([]);
      expect(page.paymentsDraft()).toEqual([]);
      expect(page.isFileSelected()).toBeFalse();
      expect(page.savedDraftId).toBeUndefined();
      expect(page.hasUnsavedDocumentChanges()).toBeFalse();
    });
  }
  it('resets business/type and every editable row through the existing document reset', () => {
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

describe('saved draft visibility across businesses', () => {
  let page: any, identity: string, numbers: string[];
  beforeEach(() => {
    identity = 'actor:owner'; numbers = ['b1', 'b2'];
    page = Object.create(DocCreatePage.prototype);
    page.currentWorkspaceIdentity = () => identity;
    page.workspaceIdentity = identity;
    page.gs = {businesses: () => numbers.map(businessNumber => ({businessNumber}))};
    page.savedDraftBusinessNumbers = signal([]);
    page.hasSavedDrafts = computed(() => page.savedDraftBusinessNumbers().length > 0);
    page.savedDraftPresenceVersion = 0; page.savedDraftPresenceContext = '';
    page.savedDraftPresenceDestroyed = false;
    page.docCreateService = {listDocumentDrafts: jasmine.createSpy().and.returnValue(of([]))};
    page.documentRequestBusy = () => false; page.draftsLoading = signal(false);
    page.draftFilterForm = new FormGroup({businessNumber: new FormControl('')});
    page.selectedBusinessNumber = 'b1';
  });
  afterEach(() => page.ngOnDestroy());
  it('checks all distinct businesses and discovers a draft outside the selected business', () => {
    numbers = ['b1', 'b2', 'b3', 'b2'];
    page.docCreateService.listDocumentDrafts.and.callFake((business: string) => of(business === 'b2' ? [{id: 2}] : []));
    page.refreshSavedDraftAvailability();
    expect(page.docCreateService.listDocumentDrafts.calls.allArgs()).toEqual([['b1'], ['b2'], ['b3']]);
    expect(page.hasSavedDrafts()).toBeTrue();
    expect(page.savedDraftBusinessNumbers()).toEqual(['b2']);
    page.openDrafts();
    expect(page.draftBusinessNumber).toBe('b2');
    expect(page.draftFilterForm.controls.businessNumber.value).toBe('b2');
  });
  it('keeps the desktop entry hidden when all businesses have no drafts', () => {
    page.refreshSavedDraftAvailability();
    expect(page.hasSavedDrafts()).toBeFalse();
    expect(page.docCreateService.listDocumentDrafts).toHaveBeenCalledTimes(2);
  });
  it('does not scan on every change-detection pass but reacts to businesses loaded later', () => {
    numbers = []; page.ngDoCheck();
    expect(page.docCreateService.listDocumentDrafts).not.toHaveBeenCalled();
    numbers = ['b1', 'b2']; page.ngDoCheck(); page.ngDoCheck();
    expect(page.docCreateService.listDocumentDrafts).toHaveBeenCalledTimes(2);
    page.docCreateService.listDocumentDrafts.and.callFake((business: string) => of(business === 'b3' ? [{id: 3}] : []));
    numbers.push('b3'); page.ngDoCheck();
    expect(page.savedDraftBusinessNumbers()).toEqual(['b3']);
    numbers = ['b1']; page.ngDoCheck();
    expect(page.hasSavedDrafts()).toBeFalse();
  });
  it('hides the previous owner results immediately and ignores late responses after identity changes', () => {
    const old = new Subject<any[]>(), current = new Subject<any[]>();
    numbers = ['b1'];
    page.docCreateService.listDocumentDrafts.and.returnValue(old);
    page.ngDoCheck(); old.next([{id: 1}]);
    expect(page.hasSavedDrafts()).toBeTrue();
    identity = 'actor:new-owner'; numbers = ['other'];
    page.docCreateService.listDocumentDrafts.and.returnValue(current);
    page.ngDoCheck();
    expect(page.hasSavedDrafts()).toBeFalse();
    old.next([{id: 2}]); old.complete(); current.next([]); current.complete();
    expect(page.hasSavedDrafts()).toBeFalse();
  });
  it('does not expose results if identity changes before the next lifecycle check', () => {
    const response = new Subject<any[]>();
    page.docCreateService.listDocumentDrafts.and.returnValue(response);
    page.refreshSavedDraftAvailability(); identity = 'new-owner';
    response.next([{id: 1}]); response.complete();
    expect(page.hasSavedDrafts()).toBeFalse();
  });
  it('a failed business request does not suppress drafts in another business or invent drafts', () => {
    page.docCreateService.listDocumentDrafts.and.callFake((business: string) => business === 'b1'
      ? throwError(() => new Error('offline')) : of([{id: 2}]));
    page.refreshSavedDraftAvailability();
    expect(page.savedDraftBusinessNumbers()).toEqual(['b2']);
    page.docCreateService.listDocumentDrafts.and.returnValue(throwError(() => new Error('offline')));
    page.refreshSavedDraftAvailability();
    expect(page.savedDraftBusinessNumbers()).toEqual(['b2']);
  });
  it('removes the entry after the last draft is deleted while retaining other-business drafts', () => {
    page.docCreateService.listDocumentDrafts.and.returnValue(of([{id: 1}]));
    page.refreshSavedDraftAvailability();
    page.draftBusinessNumber = 'b2';
    page.docCreateService.listDocumentDrafts.and.returnValue(of([]));
    page.refreshDrafts();
    expect(page.savedDraftBusinessNumbers()).toEqual(['b1']);
    page.draftBusinessNumber = 'b1'; page.refreshDrafts();
    expect(page.hasSavedDrafts()).toBeFalse();
  });
  it('rechecks all businesses after a confirmed deletion and cancels a stale scan', () => {
    const old = new Subject<any[]>();
    page.docCreateService.listDocumentDrafts.and.returnValue(old); page.refreshSavedDraftAvailability();
    page.draftBusinessNumber = 'b1';
    page.docCreateService.removeDocumentDraft = jasmine.createSpy().and.returnValue(of({success: true}));
    page.confirmationService = {confirm: jasmine.createSpy()};
    page.docCreateService.listDocumentDrafts.and.returnValue(of([]));
    page.deleteDocumentDraft({id: 1, version: 1});
    page.confirmationService.confirm.calls.mostRecent().args[0].accept();
    old.next([{id: 1}]); old.complete();
    expect(page.hasSavedDrafts()).toBeFalse();
    expect(page.docCreateService.listDocumentDrafts.calls.allArgs()).toContain(['b2']);
  });
  it('limits concurrent business checks and unsubscribes when the page is destroyed', () => {
    numbers = ['b1', 'b2', 'b3', 'b4', 'b5', 'b6'];
    const responses = numbers.map(() => new Subject<any[]>());
    page.docCreateService.listDocumentDrafts.and.callFake((business: string) => responses[numbers.indexOf(business)]);
    page.refreshSavedDraftAvailability();
    expect(page.docCreateService.listDocumentDrafts).toHaveBeenCalledTimes(4);
    responses[0].next([]); responses[0].complete();
    expect(page.docCreateService.listDocumentDrafts).toHaveBeenCalledTimes(5);
    page.ngOnDestroy();
    responses[1].next([{id: 2}]); responses[1].complete();
    expect(page.hasSavedDrafts()).toBeFalse();
    expect(page.docCreateService.listDocumentDrafts).toHaveBeenCalledTimes(5);
  });
});
