import { computed, signal } from '@angular/core';
import { of } from 'rxjs';
import { DocCreatePage } from './doc-create.page';

describe('manual allocation from document creation', () => {
  function setup(): any {
    const page = Object.create(DocCreatePage.prototype) as any;
    page.showAllocationDecisionDialog = signal(true);
    page.createPDFIsLoading = signal(false);
    page.createPreviewPDFIsLoading = signal(false);
    page.allocationNumberLoading = signal(false);
    page.documentRequestBusy = computed(
      () => page.createPDFIsLoading() || page.createPreviewPDFIsLoading() || page.allocationNumberLoading(),
    );
    page.selectedBusinessNumber = '';
    page.fileSelected = () => 'TAX_INVOICE';
    page.refreshSavedDraftAvailability = jasmine.createSpy();
    page.clearWorkspaceState = jasmine.createSpy();
    page.buildDocPayload = jasmine.createSpy().and.returnValue({
      docData: {
        issuerBusinessNumber: '777777715',
        docType: 'TAX_INVOICE',
        docDate: '2026-11-19',
        recipientId: '123456782', recipientName: 'דנה לוי',
        totalVatApplicable: 6001, totalWithoutVat: 0, totalDiscount: 0, totalVat: 1080.18,
        sumAftDisBefVAT: 6001,
        vatSum: 1080.18,
      },
    });
    page.docCreateService = {
      createDoc: jasmine.createSpy().and.returnValue(of({ docNumber: '30005' })),
    };
    page.messageService = { add: jasmine.createSpy() };
    page.resetDocFormsAndDrafts = jasmine.createSpy();
    page.router = { navigate: jasmine.createSpy() };
    return page;
  }

  it('routes an unnumbered manual reservation back to its business and exact version', () => {
    const page = setup();
    const draft = {draftId: 42, version: 3, businessNumber: '777777715', manual: {docNumber: '100'}};
    page.docCreateService.createDoc.and.returnValue(of(draft));
    page.onCreateWithManualAllocation();
    expect(page.docCreateService.createDoc.calls.mostRecent().args[0].docData.manualReservation).toBeTrue();
    expect(page.router.navigate).toHaveBeenCalledWith(['/book-keeping/incomes'], {
      queryParams: {businessNumber: draft.businessNumber},
      state: {autoOpenAllocationFor: {...draft.manual, allocationDraft: draft}},
    });
  });

  it('uses the draft identity for automatic allocation before a number exists', () => {
    const page = setup();
    const draft = {draftId: 42, version: 3, businessNumber: '777777715', docType: 'TAX_INVOICE'};
    page.docCreateService.createDoc.and.returnValue(of(draft));
    page.requestAllocationForPersistedDocument = jasmine.createSpy();
    page.createPendingAllocationDoc({requestAllocation: true});
    expect(page.requestAllocationForPersistedDocument).toHaveBeenCalledWith('777777715', '', 'TAX_INVOICE', 'דנה לוי', draft);
  });

  it('persists a pending document and opens the populated manual flow', () => {
    const page = setup();

    page.onCreateWithManualAllocation();

    expect(page.showAllocationDecisionDialog()).toBeFalse();
    expect(page.docCreateService.createDoc).toHaveBeenCalledWith(
      jasmine.objectContaining({
        docData: jasmine.objectContaining({
          docStatus: 'PENDING_ALLOCATION',
          allocationNum: null,
        }),
      }),
    );
    expect(page.router.navigate).toHaveBeenCalledWith(
      ['/book-keeping/incomes'],
      {
        state: {
          autoOpenAllocationFor: jasmine.objectContaining({
            issuerBusinessNumber: '777777715',
            docNumber: '30005',
            recipientId: '123456782',
          }),
        },
      },
    );
  });
});
