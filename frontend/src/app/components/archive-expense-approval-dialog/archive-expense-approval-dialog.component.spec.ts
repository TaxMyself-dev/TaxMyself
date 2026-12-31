import { TestBed } from '@angular/core/testing';
import { EMPTY, of } from 'rxjs';
import { MessageService, ConfirmationService } from 'primeng/api';
import { ArchiveExpenseApprovalDialogComponent } from './archive-expense-approval-dialog.component';
import { ReportReviewService } from '../../services/report-review.service';
import { AuthService } from '../../services/auth.service';
import { GenericService } from '../../services/generic.service';

describe('archive approval preview dates', () => {
  for (const [date, expected] of [
    ['2025-12-01', 2025], ['2024-01-01T23:00:00.000Z', 2024],
    ['01/12/2023', 2023], ['01-12-2022', 2022],
    [null, null], ['-', null], ['', null], ['invalid', null], ['0000-01-01', null],
  ] as const) {
    it('loads a finite preview range for ' + date, () => {
      const preview = jasmine.createSpy().and.returnValue(EMPTY);
      TestBed.configureTestingModule({providers: [
        {provide: ReportReviewService, useValue: {getCatalog: () => of([]), getPreview: preview}},
        {provide: AuthService, useValue: {getRealUserDataFromLocalStorage: () => null}},
        {provide: GenericService, useValue: {}},
        {provide: MessageService, useValue: {}}, {provide: ConfirmationService, useValue: {}},
      ]});
      const dialog = TestBed.runInInjectionContext(() => new ArchiveExpenseApprovalDialogComponent());
      dialog.visible = true; dialog.businessNumber = 'business'; dialog.documentId = 17; dialog.documentDate = date;
      dialog.ngOnChanges({visible: {} as any});
      const year = expected ?? new Date().getFullYear();
      expect(preview).toHaveBeenCalledOnceWith('business', year + '-01-01', year + '-12-31', 17);
    });
  }
});

it('fills an owner draft without adopting a preview currency or posting before confirmation',()=>{
  const approveDocCash=jasmine.createSpy().and.returnValue(EMPTY);
  const preview={rows:[{type:'doc_only',document:{documentId:17,currency:'ILS',documentType:'unknown'},
    classification:{subCategoryId:1}}]};
  TestBed.configureTestingModule({providers:[
    {provide:ReportReviewService,useValue:{getCatalog:()=>of([{subCategoryId:1,isPrivate:true}]),getPreview:()=>of(preview),approveDocCash}},
    {provide:AuthService,useValue:{getRealUserDataFromLocalStorage:()=>null}},
    {provide:GenericService,useValue:{businesses:()=>[]}},
    {provide:MessageService,useValue:{}},{provide:ConfirmationService,useValue:{}},
  ]});
  const dialog=TestBed.runInInjectionContext(()=>new ArchiveExpenseApprovalDialogComponent());
  dialog.visible=true;dialog.businessNumber='business';dialog.documentId=17;
  dialog.manualDraft={documentId:17,amount:118,documentVatAmount:18,supplier:'Sample',supplierId:'001',
    documentType:'invoice',invoiceNumber:'123',allocationNumber:null,date:'2026-06-01',currency:null,
    vatTaxableBase:null,vatExemptAmount:null};
  dialog.ngOnChanges({visible:{} as any});
  expect(dialog.draft()).toEqual(jasmine.objectContaining({supplier:'Sample',date:'2026-06-01',amount:118,currency:''}));
  expect(dialog.canApprove()).toBeFalse();
  dialog.approveExpense();
  expect(approveDocCash).not.toHaveBeenCalled();
  dialog.onFieldsChange({currency:'ILS',invoiceNumber:'corrected'});
  expect(dialog.canApprove()).toBeTrue();
  expect(approveDocCash).not.toHaveBeenCalled();
  dialog.approveExpense();
  expect(approveDocCash).toHaveBeenCalledOnceWith('business',17,jasmine.objectContaining({
    currency:'ILS',invoiceNumber:'corrected',amount:118,documentVatAmount:18,supplier:'Sample'}));
});
