import { TestBed } from '@angular/core/testing';
import { FormBuilder } from '@angular/forms';
import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { ConfirmationService, MessageService } from 'primeng/api';
import { DocCreatePage } from './doc-create.page';
import { DocCreateBuilderService } from './doc-create-builder.service';
import { DocumentWorkspaceStore } from './document-workspace-state';
import { draftLineReady, draftPaymentReady } from './document-draft-readiness';
import { DocumentType } from './doc-cerate.enum';
import { GenericService } from '../../services/generic.service';
import { DocumentsService } from '../../services/documents.service';
import { ShaamService } from '../../services/shaam.service';
import { BusinessType } from '../../shared/enums';
import { IncomesPage } from '../book-keeping/incomes/incomes.page';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';

describe('negative receipt from issued source', () => {
  let page: any;
  let payload: any;
  beforeEach(() => {
    spyOn(console, 'log');
    payload = {
      docType: DocumentType.RECEIPT, businessNumber: 'b1', businessName: 'Business',
      isNegativeReceipt: true, shouldCloseParentDoc: true,
      sourceDoc: {
        docType: DocumentType.RECEIPT, docNumber: '3001', docDate: '2026-12-13',
        recipientName: 'Customer', currency: 'ILS', sumAftDisWithVAT: '1000.00',
        linesData: [{description: 'Receipt', unitQuantity: '2', sumBefVatPerUnit: '500.0000',
          sumAftDisBefVatPerLine: '1000.00', vatPerLine: 0, vatOpts: 3}],
        paymentData: [
          {paymentMethod: 'BANK_TRANSFER', paymentAmount: '600.0000', paymentDate: '2026-12-13',
            bankNumber: '12', branchNumber: '001', accountNumber: '000123', paymentLineNumber: '1'},
          {paymentMethod: 'CHECK', paymentAmount: '400.0000', paymentDate: '2026-12-14',
            checkNumber: '000045', paymentLineNumber: '2'},
        ],
      },
    };
    const businesses = [{businessNumber: 'b1', businessName: 'Business', businessType: BusinessType.EXEMPT}];
    TestBed.configureTestingModule({providers: [
      {provide: GenericService, useValue: {businesses: () => businesses, businessSelectItems: () => [],
        mapLabelToName: () => [], isMobile: () => false}},
      {provide: DocumentsService, useValue: {}}, {provide: ShaamService, useValue: {}},
      {provide: ConfirmationService, useValue: {confirm: jasmine.createSpy()}},
      {provide: MessageService, useValue: {add: jasmine.createSpy()}},
      {provide: DocumentWorkspaceStore, useValue: new DocumentWorkspaceStore()},
    ]});
    const api: any = {preloadPdf: () => of({accepted: true}), getClients: () => of([]),
      listDocumentDrafts: () => of([]), getDocIndexes: () => of({docIndex: 3002, generalIndex: 201, isInitial: false})};
    const auth: any = {getCurrentAuthUser: () => ({uid: 'negative-receipt-test'}),
      getUserDataFromLocalStorage: () => ({firebaseId: 'negative-receipt-test'})};
    page = TestBed.runInInjectionContext(() => new DocCreatePage(auth, {} as any,
      TestBed.inject(GenericService), {getCurrentNavigation: () => ({extras: {info: {oppositeDocPayload: payload}}})} as any,
      api, new FormBuilder(), new DocCreateBuilderService(), {} as any));
  });
  afterEach(() => {
    page.ngOnDestroy();
    Object.keys(sessionStorage).filter(k => k.includes('negative-receipt-test')).forEach(k => sessionStorage.removeItem(k));
  });
  it('prefills zero-VAT persisted lines and all payments, ready to issue without editing', async () => {
    await page.ngOnInit();
    expect(page.lineItemsDraft()[0].sum).toBe(-500);
    expect(page.totalAmount()).toBe(-1000);
    expect(page.totalPayments()).toBe(-1000);
    expect(page.paymentsDraft()[0]).toEqual(jasmine.objectContaining({paymentSum: -600, bankNumber: '12', branchNumber: '001', accountNumber: '000123'}));
    expect(page.paymentsDraft()[1]).toEqual(jasmine.objectContaining({paymentSum: -400, checkNumber: '000045', paymentLineNumber: 2}));
    expect(page.paymentsDraft()[1].paymentDate).toEqual(new Date('2026-12-14'));
    expect(page.parentDocNumber).toBe('3001');
    expect(page.createDocIsValid()).toBeTrue();
    const result = page.buildDocPayload();
    expect(result.docData.docType).toBe(DocumentType.RECEIPT);
    expect(result.docData.totalWithoutVat - result.docData.totalDiscount).toBe(-1000);
    expect(result.paymentData.map((p: any) => p.paymentSum)).toEqual([-600, -400]);
  });
  it('blocks missing or mismatched payments and fills the remaining negative amount', async () => {
    payload.sourceDoc.paymentData = [];
    await page.ngOnInit();
    expect(page.createDocIsValid()).toBeFalse();
    page.setSumInPaymentForm();
    expect(page.paymentInputForm.get('paymentSum').value).toBe(-1000);
    page.addPayment();
    expect(page.createDocIsValid()).toBeTrue();
    page.paymentsDraft.update((rows: any[]) => rows.map(row => ({...row, paymentSum: -999})));
    page.recalcTotalPayments();
    expect(page.createDocIsValid()).toBeFalse();
  });
  it('uses the raw header amount when a legacy receipt has no source lines', async () => {
    payload.sourceDoc.linesData = [];
    await page.ngOnInit();
    expect(page.totalAmount()).toBe(-1000);
    expect(page.createDocIsValid()).toBeTrue();
  });
  it('keeps ordinary receipt generation positive and does not copy refund payments', async () => {
    payload.isNegativeReceipt = false;
    await page.ngOnInit();
    expect(page.totalAmount()).toBe(1000);
    expect(page.paymentsDraft()).toEqual([]);
    expect(page.createDocIsValid()).toBeFalse();
  });
  it('accepts negative receipt totals, but not negative invoice lines', async () => {
    await page.ngOnInit();
    expect(page.createDocIsValid()).toBeTrue();
    page.fileSelected.set(DocumentType.TAX_INVOICE);
    expect(page.createDocIsValid()).toBeFalse();
  });
});

describe('receipt cancellation navigation', () => {
  let page: any;
  beforeEach(() => {
    page = Object.create(IncomesPage.prototype);
    page.selectedBusinessNumber = signal('b1'); page.selectedBusinessName = signal('Business');
    page.navigateToDocCreate = jasmine.createSpy();
    page.messageService = {add: jasmine.createSpy()};
    page.documentsService = {getDocDetails: jasmine.createSpy(), getDocLines: jasmine.createSpy()};
  });
  it('uses the authoritative source instead of the table-formatted amount', () => {
    const details = {docData: {docNumber: '3001', docType: DocumentType.RECEIPT, sumAftDisWithVAT: '1000.00'}, linesData: [{}], paymentData: [{}]};
    page.documentsService.getDocDetails.and.returnValue(of(details));
    page.redirectToOppositeDoc({docNumber: '3001', docType: 'קבלה', sumAftDisWithVAT: '1,000'}, DocumentType.RECEIPT, true, true);
    expect(page.documentsService.getDocDetails).toHaveBeenCalledOnceWith('b1', '3001', DocumentType.RECEIPT);
    const payload = page.navigateToDocCreate.calls.mostRecent().args[0];
    expect(payload.sourceDoc.sumAftDisWithVAT).toBe('1000.00');
    expect(payload.sourceDoc.paymentData).toBe(details.paymentData);
    expect(payload.isNegativeReceipt).toBeTrue();
    expect(payload.shouldCloseParentDoc).toBeTrue();
  });
  it('stays on the list and shows an error if the complete source cannot be loaded', () => {
    page.documentsService.getDocDetails.and.returnValue(throwError(() => new Error('failed')));
    page.redirectToOppositeDoc({docNumber: '3001', docType: 'קבלה'}, DocumentType.RECEIPT, true, true);
    expect(page.navigateToDocCreate).not.toHaveBeenCalled();
    expect(page.messageService.add).toHaveBeenCalled();
  });
  it('passes source selection through transient navigation info rather than browser history', () => {
    const source = {docType: DocumentType.RECEIPT, businessNumber: 'b1'};
    page.router = {navigate: jasmine.createSpy()};
    (IncomesPage.prototype as any).navigateToDocCreate.call(page, source);
    expect(page.router.navigate).toHaveBeenCalledOnceWith(['/doc-create'], {info: {oppositeDocPayload: source}});
  });
});

describe('receipt source HTTP request', () => {
  it('sends the complete source identity', () => {
    TestBed.configureTestingModule({imports: [HttpClientTestingModule]});
    TestBed.inject(DocumentsService).getDocDetails('b1', '3001', DocumentType.RECEIPT).subscribe();
    const http = TestBed.inject(HttpTestingController);
    const request = http.expectOne(req => req.url.endsWith('/documents/get-doc-details'));
    expect(request.request.params.get('issuerBusinessNumber')).toBe('b1');
    expect(request.request.params.get('docNumber')).toBe('3001');
    expect(request.request.params.get('docType')).toBe(DocumentType.RECEIPT);
    request.flush({docData: {}, linesData: [], paymentData: []}); http.verify();
  });
});

describe('signed receipt readiness', () => {
  const line = {description: 'Receipt', unitQuantity: 1, sum: -1000, discount: 0, vatOpts: 'WITHOUT'};
  const payment = {paymentMethod: 'CASH', paymentSum: -1000, paymentDate: '2026-12-13'};
  it('permits complete negative rows only when explicitly enabled', () => {
    expect(draftLineReady(line)).toBeFalse(); expect(draftPaymentReady(payment)).toBeFalse();
    expect(draftLineReady(line, true)).toBeTrue(); expect(draftPaymentReady(payment, true)).toBeTrue();
    expect(draftLineReady({...line, sum: 1000})).toBeTrue();
    expect(draftPaymentReady({...payment, paymentSum: 1000})).toBeTrue();
  });
  it('still rejects incomplete or non-finite lines and payments', () => {
    for (const patch of [{sum: undefined}, {sum: NaN}, {sum: Infinity}, {description: ''}, {unitQuantity: 0}, {discount: 1001}, {vatOpts: undefined}]) {
      expect(draftLineReady({...line, ...patch}, true)).toBeFalse();
    }
    for (const patch of [{paymentSum: 0}, {paymentSum: 1000}, {paymentSum: NaN}, {paymentSum: undefined}, {paymentDate: ''}, {paymentMethod: ''}]) {
      expect(draftPaymentReady({...payment, ...patch}, true)).toBeFalse();
    }
  });
});
