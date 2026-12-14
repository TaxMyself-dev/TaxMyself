import { sameTransferDetails, transferBankOptions } from '../../shared/transfer-details';
import { TestBed } from '@angular/core/testing';
import { FormBuilder, FormControl, FormGroup } from '@angular/forms';
import { ConfirmationService, MessageService } from 'primeng/api';
import { DialogService } from 'primeng/dynamicdialog';
import { DocCreatePage } from './doc-create.page';
import { GenericService } from '../../services/generic.service';
import { DocumentsService } from '../../services/documents.service';
import { ShaamService } from '../../services/shaam.service';
import { DocumentType } from './doc-cerate.enum';

const details = { bank: 'בנק לדוגמה', branch: '001', accountNumber: '00012345', beneficiary: 'ישראל ישראלי' };
describe('document transfer details form', () => {
  let page: any;
  beforeEach(() => {
    const gs = { mapLabelToName: () => [], isMobile: () => false, businesses: () => [], updateBusiness: jasmine.createSpy().and.resolveTo({}) };
    TestBed.configureTestingModule({providers: [
      {provide: GenericService, useValue: gs}, {provide: DocumentsService, useValue: {}},
      {provide: ShaamService, useValue: {}}, {provide: ConfirmationService, useValue: {}},
      {provide: MessageService, useValue: {}},
    ]});
    const builder = {buildDocCreateForm: () => new FormGroup({}), getBaseFieldsBySection: () => []};
    page = TestBed.runInInjectionContext(() => new DocCreatePage({} as any, {} as any, gs as any,
      {getCurrentNavigation: () => null} as any, {} as any, new FormBuilder(), builder as any, {} as DialogService));
    page.myForm = new FormGroup({
      GeneralDetails: new FormGroup({ docType: new FormControl(DocumentType.TAX_INVOICE), docDate: new FormControl(new Date()) }),
      UserDetails: new FormGroup({}), LineDetails: new FormGroup({}),
    });
    page.fileSelected.set(DocumentType.TAX_INVOICE);
    page.generalFormIsValidSignal.set(true); page.userFormIsValidSignal.set(true);
    page.lineItemsDraft.set([{}]);
    page.docIndexes = {docIndex: 1, generalIndex: 1};
    page.selectedBusinessNumber = '123456789';
  });
  it('is optional by default and adds no payment rows', () => {
    expect(page.createDocIsValid()).toBeTrue();
    const payload = page.buildDocPayload();
    expect(payload.docData.transferDetails).toBeNull();
    expect(payload.paymentData).toEqual([]);
  });
  it('blocks partial instructions and preserves leading zeros when completed', () => {
    page.transferDetailsForm.patchValue({bank: details.bank});
    expect(page.createDocIsValid()).toBeFalse();
    expect(() => page.buildDocPayload()).toThrow();
    page.transferDetailsForm.setValue(details);
    expect(page.createDocIsValid()).toBeTrue();
    expect(page.buildDocPayload().docData.transferDetails).toEqual(details);
    page.transferDetailsForm.patchValue({bank: ' '});
    expect(page.createDocIsValid()).toBeFalse();
  });
  it('omits instructions after clearing all previously filled fields', () => {
    page.restoreTransferDetails(details);
    page.transferDetailsForm.reset();
    expect(page.buildDocPayload().docData.transferDetails).toBeNull();
    expect(page.createDocIsValid()).toBeTrue();
  });
  it('restores drafts with details and clears legacy draft details', () => {
    page.restoreTransferDetails(details);
    expect(page.buildDocPayload().docData.transferDetails).toEqual(details);
    page.restoreTransferDetails(undefined);
    expect(page.transferDetailsForm.get('accountNumber').value).toBeNull();
  });
  it('supports exactly transaction and tax invoices', () => {
    for (const type of Object.values(DocumentType)) {
      page.fileSelected.set(type);
      expect(page.supportsTransferDetails()).toBe([DocumentType.TAX_INVOICE, DocumentType.TRANSACTION_INVOICE].includes(type as DocumentType));
    }
  });
  it('clears instructions when the selected business changes', () => {
    page.restoreTransferDetails(details);
    page.setSelectedBusiness({businessNumber: '987654321'});
    expect(page.transferDetailsForm.get('bank').value).toBeNull();
  });
  it('clears instructions when document type changes', () => {
    page.restoreTransferDetails(details);
    page.handleDocIndexes = () => {};
    page.onSelectedDoc(DocumentType.TRANSACTION_INVOICE);
    expect(page.transferDetailsForm.get('accountNumber').value).toBeNull();
  });
  it('does not send details for an unsupported document type', () => {
    page.restoreTransferDetails(details);
    page.fileSelected.set(DocumentType.CREDIT_INVOICE);
    expect(page.buildDocPayload().docData.transferDetails).toBeNull();
  });
  it('treats whitespace-only inputs as empty and sends no PDF instructions', () => {
    page.transferDetailsForm.setValue({bank: ' ', branch: '  ', accountNumber: '', beneficiary: ' '});
    expect(page.createDocIsValid()).toBeTrue();
    expect(page.buildDocPayload().docData.transferDetails).toBeNull();
  });
  it('trims complete details and rejects overlong values', () => {
    page.transferDetailsForm.setValue({...details, bank: '  ' + details.bank + '  '});
    expect(page.buildDocPayload().docData.transferDetails).toEqual(details);
    page.transferDetailsForm.patchValue({accountNumber: '0'.repeat(41)});
    expect(page.createDocIsValid()).toBeFalse();
    expect(() => page.buildDocPayload()).toThrow();
  });
  for (let mask = 1; mask < 15; mask++) {
    it(`blocks partial field combination ${mask} without sending any document request`, () => {
      const values = Object.fromEntries(Object.entries(details).map(([key, value], index) =>
        [key, mask & (1 << index) ? value : '']));
      page.transferDetailsForm.setValue(values);
      expect(page.transferDetailsValid()).toBeFalse();
      expect(page.createDocIsValid()).toBeFalse();
      expect(() => page.buildDocPayload()).toThrow();
    });
  }

  function prepareDecision(previous: any = null) {
    page.gs.businesses = () => [{id: 42, businessNumber: '123456789', transferDetails: previous}];
    page.requiresAllocationNumber = () => false;
    page.shouldRequestAllocation = () => false;
    page.showDocumentCreationConfirmation = jasmine.createSpy('legal confirmation');
    page.gs.updateBusiness.and.resolveTo({id:42});
  }
  it('autofills only the selected business and preserves leading zeros', () => {
    prepareDecision(details);
    page.setSelectedBusiness({businessNumber: '123456789'});
    expect(page.collectTransferDetails()).toEqual(details);
    page.setSelectedBusiness({businessNumber: '987654321'});
    expect(page.collectTransferDetails()).toBeNull();
  });
  it('fills defaults on a supported type and never uses them for a receipt', () => {
    prepareDecision(details); page.handleDocIndexes = () => {};
    page.onSelectedDoc(DocumentType.TRANSACTION_INVOICE);
    expect(page.collectTransferDetails()).toEqual(details);
    page.onSelectedDoc(DocumentType.RECEIPT);
    expect(page.collectTransferDetails()).toBeNull();
  });
  it('asks before first-time save and closes without creating or saving on edit return', () => {
    prepareDecision(); page.restoreTransferDetails(details); page.confirmCreateDoc();
    expect(page.transferDecisionVisible()).toBeTrue();
    expect(page.transferDecision.previous).toBeNull();
    expect(page.showDocumentCreationConfirmation).not.toHaveBeenCalled();
    page.closeTransferDecision();
    expect(page.collectTransferDetails()).toEqual(details);
    expect(page.gs.updateBusiness).not.toHaveBeenCalled();
  });
  it('continues document-only without changing business defaults', async () => {
    prepareDecision(details); const changed = {...details, accountNumber:'000999'};
    page.restoreTransferDetails(changed); page.confirmCreateDoc();
    expect(page.transferFieldChanged('accountNumber')).toBeTrue();
    expect(page.transferFieldChanged('bank')).toBeFalse();
    await page.chooseTransferDetails(false);
    expect(page.gs.updateBusiness).not.toHaveBeenCalled();
    expect(page.showDocumentCreationConfirmation).toHaveBeenCalledTimes(1);
    expect(page.collectTransferDetails()).toEqual(changed);
  });
  it('saves by business id only after explicit permanent choice', async () => {
    prepareDecision(); page.restoreTransferDetails(details); page.confirmCreateDoc();
    await page.chooseTransferDetails(true);
    expect(page.gs.updateBusiness).toHaveBeenCalledOnceWith({id:42, transferDetails: details});
    expect(page.showDocumentCreationConfirmation).toHaveBeenCalledTimes(1);
  });
  it('retains the decision and allows document-only after a failed save', async () => {
    prepareDecision(); page.gs.updateBusiness.and.rejectWith(new Error('offline'));
    page.restoreTransferDetails(details); page.confirmCreateDoc();
    await page.chooseTransferDetails(true);
    expect(page.transferDecisionVisible()).toBeTrue();
    expect(page.transferDecisionError()).toBeTruthy();
    expect(page.savingTransferDefaults()).toBeFalse();
    expect(page.showDocumentCreationConfirmation).not.toHaveBeenCalled();
    await page.chooseTransferDetails(false);
    expect(page.showDocumentCreationConfirmation).toHaveBeenCalledTimes(1);
  });
  it('rejects duplicate saves and does not continue under a changed business context', async () => {
    prepareDecision(); let finish: () => void;
    page.gs.updateBusiness.and.returnValue(new Promise<void>(resolve => finish = resolve));
    page.restoreTransferDetails(details); page.confirmCreateDoc();
    const pending = page.chooseTransferDetails(true);
    await page.chooseTransferDetails(true);
    expect(page.documentRequestBusy()).toBeTrue();
    page.selectedBusinessNumber = '987654321'; finish!(); await pending;
    expect(page.gs.updateBusiness).toHaveBeenCalledTimes(1);
    expect(page.showDocumentCreationConfirmation).not.toHaveBeenCalled();
  });
  it('does not prompt for identical defaults or an empty first-time form', () => {
    prepareDecision(details); page.restoreTransferDetails(details); page.confirmCreateDoc();
    expect(page.transferDecisionVisible()).toBeFalse();
    expect(page.showDocumentCreationConfirmation).toHaveBeenCalledTimes(1);
    prepareDecision(); page.resetTransferDetails(); page.confirmCreateDoc();
    expect(page.transferDecisionVisible()).toBeFalse();
  });
  it('asks before clearing defaults and can clear them permanently', async () => {
    prepareDecision(details); page.resetTransferDetails(); page.confirmCreateDoc();
    expect(page.transferDecision.next).toBeNull();
    await page.chooseTransferDetails(true);
    expect(page.gs.updateBusiness).toHaveBeenCalledOnceWith({id:42, transferDetails:null});
  });
  it('restored draft snapshot wins over current defaults', () => {
    prepareDecision({...details, accountNumber:'999'});
    page.setSelectedBusiness({businessNumber:'123456789'});
    page.restoreTransferDetails(details);
    expect(page.collectTransferDetails()).toEqual(details);
    page.confirmCreateDoc();
    expect(page.transferDecision.next).toEqual(details);
  });
  it('ignores identifier formatting but detects meaningful changes and leading zeros', () => {
    expect(sameTransferDetails(details, {...details, accountNumber:'000-123 45', beneficiary:' ישראל  ישראלי '})).toBeTrue();
    expect(sameTransferDetails(details, {...details, branch:'01'})).toBeFalse();
    expect(sameTransferDetails(details, {...details, beneficiary:'ישראל-ישראלי'})).toBeFalse();
  });

});

describe('transfer bank choices', () => {
  it('uses the existing document bank list and stores bank names for PDFs', () => {
    const options=transferBankOptions();
    expect(options.length).toBe(8);
    expect(options).toContain({name:'הפועלים (12)',value:'הפועלים'});
    expect(options).toContain({name:'יהב (04)',value:'יהב'});
  });
  it('preserves historical free-text and numeric values until explicitly changed', () => {
    expect(transferBankOptions('בנק ישן')[0]).toEqual({name:'בנק ישן',value:'בנק ישן'});
    expect(transferBankOptions('12')[0]).toEqual({name:'הפועלים (12)',value:'12'});
    expect(transferBankOptions('הפועלים').length).toBe(8);
  });
});
