import { allocationFeedback, draftFeedback } from 'src/app/services/allocation-feedback';
import { IncomesPage } from './incomes.page';
import { DateService } from 'src/app/services/date.service';
import { FormBuilder } from '@angular/forms';
import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';

describe('pending allocation completion choice', () => {
  function setup() {
    const page = Object.create(IncomesPage.prototype) as any;
    (page as any).confirmationService = { confirm: jasmine.createSpy('confirm') };
    (page as any).messageService = { add: jasmine.createSpy('add') };
    page.correcting = signal(false);
    page.correctionForm = new FormBuilder().nonNullable.group({ recipientId: '', recipientName: '' });
    page.pendingFinalizeRow = signal(null);
    page.allocationStatus = signal(undefined);
    page.showAllocationMethodDialog = signal(false);
    page.showAllocationInputDialog = signal(false);
    page.manualAllocationDetailsLoading = signal(false);
    page.manualAllocationDetailsError = signal(false);
    page.manualAllocationItemDescription = signal('');
    page.allocationInputValue = '';
    page.selectedBusinessNumber = () => '123456789';
    page.documentsService = {
      getDocLines: jasmine.createSpy().and.returnValue(of([
        { description: 'שירותי ייעוץ' },
        { description: 'ליווי מקצועי' },
      ])),
    };
    (page as any).resumeAutomaticAllocation = jasmine.createSpy('resumeAutomaticAllocation');
    return page;
  }

  function tablePage() {
    const page = setup();
    page.selectedDraft = signal(null);
    page.draftLoadFailed = signal(false);
    page.issuedLoadFailed = signal(false);
    page.isLoadingDataTable = signal(false);
    page.draftRequest = 0;
    page.receiptType = 'TAX_INVOICE_RECEIPT';
    page.dates = new DateService();
    page.gs = { addComma: (n: number) => String(n) };
    page.documentsService.getDocuments = () => of([{
      id: 7, docType: 'TAX_INVOICE', docNumber: '99', sumAftDisWithVAT: 12, docStatus: 'OPEN',
    }]);
    return page;
  }

  const waiting = {
    draftId: 7, businessNumber: '123456789', docType: 'TAX_INVOICE', amount: 123,
    docDate: '2026-12-31', allocation: {state: 'VALIDATION_FAILED'},
  };

  it('prepends only allocation work for this business, period and type, without issued actions', () => {
    const page = tablePage();
    page.shaamService = { allocationDrafts: () => of([
      waiting, {...waiting, draftId: 8, allocation: undefined},
      {...waiting, draftId: 9, businessNumber: '999999999'},
      {...waiting, draftId: 10, docDate: '2027-01-01'},
      {...waiting, draftId: 11, docType: page.receiptType},
    ]) };
    page.fetchDocuments('123456789', '01/12/2026', '31/12/2026', 'TAX_INVOICE');
    page.myDocuments.subscribe((rows: any[]) => {
      expect(rows.map(r => r.id)).toEqual(['allocation-7', 7]);
      expect(rows[0]).toEqual(jasmine.objectContaining({
        docNumber: '—', docStatus: 'ממתין להשלמת הפקה', allocationDraft: waiting,
      }));
      expect(rows[0].file).toBeUndefined();
      expect(rows[0].docStatusOriginal).toBeUndefined();
      expect(rows[1].docStatus).toBe('פתוח');
    });
  });

  it('keeps an approved receipt recoverable and replaces the row after issuance', () => {
    const page = tablePage();
    const receipt = {...waiting, docType: page.receiptType, allocation: {state: 'APPROVED'}};
    page.shaamService = { allocationDrafts: () => of([receipt]) };
    page.fetchDocuments('123456789');
    page.myDocuments.subscribe((rows: any[]) => expect(rows[0].docStatus).toContain('הקצאה התקבלה'));
    page.selectedDraft.set(receipt);
    page.shaamService.allocationDrafts = () => of([]);
    page.documentsService.getDocuments = () => of([{docNumber: '100', docStatus: 'CLOSE', sumAftDisWithVAT: 123}]);
    page.fetchDocuments('123456789');
    expect(page.selectedDraft()).toBeNull();
    page.myDocuments.subscribe((rows: any[]) => expect(rows.map(r => r.docNumber)).toEqual(['100']));
  });

  it('retains issued rows and warns if the allocation queue cannot load', () => {
    const page = tablePage();
    page.shaamService = { allocationDrafts: () => throwError(() => new Error('offline')) };
    page.fetchDocuments('123456789');
    page.myDocuments.subscribe((rows: any[]) => expect(rows.map(r => r.docNumber)).toEqual(['99']));
    expect(page.draftLoadFailed()).toBeTrue();
    expect(page.isLoadingDataTable()).toBeFalse();
  });

  it('requires confirmation and consumes a correction only once', () => {
    const page = setup();
    const row = { docNumber: '1' };
    page.pendingFinalizeRow.set(row);
    page.correcting.set(true);
    page.correctionForm.setValue({ recipientId: '012345674', recipientName: '' });
    page.allocationStatus.set({ canCorrectRecipient: false, requestId: 'previous' });
    page.confirmRecipientCorrection();
    expect(page.confirmationService.confirm).not.toHaveBeenCalled();
    page.allocationStatus.set({ canCorrectRecipient: true, requestId: 'previous' });
    page.confirmRecipientCorrection();
    expect(page.resumeAutomaticAllocation).not.toHaveBeenCalled();
    const { accept } = page.confirmationService.confirm.calls.mostRecent().args[0];
    accept();
    accept();
    expect(page.resumeAutomaticAllocation).toHaveBeenCalledOnceWith(row, {
      rejectedRequestId: 'previous', recipientId: '012345674', recipientName: undefined, confirmed: true,
    });
  });

  it('loads the selected document status without requesting allocation', () => {
    const page = setup();
    const status = { state: 'VALIDATION_FAILED', canRequest: false, field: 'invoice_date', code: '434',
      requestId: '00000000-0000-4000-8000-000000000001', submittedAt: '2026-01-01T10:00:00Z' };
    page.shaamService = { getInvoiceAllocationStatus: jasmine.createSpy().and.returnValue(of({
      ...status, history: [status, { requestId: 'older', state: 'REJECTED' }],
    })) };
    page.openAllocationMethodDialog({ docNumber: '1', docTypeOriginal: 'TAX_INVOICE' });
    expect(page.shaamService.getInvoiceAllocationStatus).toHaveBeenCalledWith('123456789', '1', 'TAX_INVOICE');
    expect(page.allocationStatus().history.length).toBe(1);
    const message = allocationFeedback(page.allocationStatus());
    expect(message).toContain('ישן מדי');
    expect(message).toContain('434');
    expect(message).toContain(status.requestId);
    expect(message).toContain('12:00');
    expect(page.resumeAutomaticAllocation).not.toHaveBeenCalled();
  });

  it('keeps approved diagnostic fields and identifiers out of the short rejection message', () => {
    const requestId = '00000000-0000-4000-8000-000000000001';
    const result = draftFeedback({state: 'VALIDATION_FAILED', field: 'customer_vat_number',
      requestId, submittedAt: '2026-01-01T10:00:00Z'});
    expect(result.reason).toBe('שע״מ דחה את הבקשה. בדקו את מספר העוסק של הלקוח.');
    expect(result.support).toContain(requestId);
    expect(result.support).toContain('12:00');
    const unknown = draftFeedback({state: 'VALIDATION_FAILED', providerValidation: true,
      code: 'PrivateMarker', field: 'PrivateMarker', requestId: 'PrivateMarker', submittedAt: 'PrivateMarker'});
    expect(unknown).toEqual({reason: 'שע״מ דחה את הבקשה. אין פירוט נוסף.', support: ''});
  });

  it('prefers known codes, preserving the outcome when the series is held', () => {
    for (const [code, text] of [['434', 'ישן מדי'], ['INVALID_TOKEN', 'התחברו מחדש'], ['INVALID_SCOPE', 'אין הרשאה']]) {
      const message = draftFeedback({state: 'VALIDATION_FAILED', requestId: null, code});
      expect(message.reason).toContain(text);
      expect(message.reason).not.toContain(code);
      expect(message.support).toContain(code);
    }
    expect(draftFeedback({state: 'UNKNOWN_OUTCOME', code: '434', requestId: null}).reason).toContain('אין לשלוח שוב');
    expect(draftFeedback({state: 'APPROVED', requestId: null}).reason).toContain('ללא בקשה נוספת');
    expect(draftFeedback({state: 'PROCESSING', requestId: null}).reason).toContain('בטיפול');
    expect(draftFeedback({state: 'NEVER_SENT', requestId: null}).reason).toBe('');
  });

  it('distinguishes missing historical data, local failure and outstanding work', () => {
    const feedback = (state: string) => allocationFeedback({ state, requestId: null,
      code: 'PrivateMarker', field: 'PrivateMarker' });
    expect(feedback('VALIDATION_FAILED')).toContain('לא נשמר פירוט');
    expect(feedback('REJECTED')).not.toContain('PrivateMarker');
    expect(feedback('LOCAL_VALIDATION')).toContain('לא נשלחה');
    expect(feedback('PROCESSING')).toContain('להמתין');
    expect(feedback('ALLOCATED_LOCAL_FINALIZATION_PENDING')).toContain('ללא בקשת מספר נוסף');
  });

  it('opens one method dialog without contacting SHAAM', () => {
    const page = setup();
    const row = { docNumber: '30199' } as any;

    page.openAllocationMethodDialog(row);

    expect((page as any).resumeAutomaticAllocation).not.toHaveBeenCalled();
    expect(page.pendingFinalizeRow()).toBe(row);
    expect(page.showAllocationMethodDialog()).toBeTrue();
  });

  it('does not open the method dialog without a document number', () => {
    const page = setup();

    page.openAllocationMethodDialog({});

    expect(page.showAllocationMethodDialog()).toBeFalse();
    expect((page as any).resumeAutomaticAllocation).not.toHaveBeenCalled();
    expect((page as any).messageService.add).toHaveBeenCalledWith(
      jasmine.objectContaining({ severity: 'error' }),
    );
  });

  it('uses the automatic flow when the business is connected', () => {
    const page = setup();
    const row = { issuerBusinessNumber: '123456789', docNumber: '30199' } as any;
    page.shaamService = {
      getConnectionStatus: jasmine.createSpy().and.returnValue(of({ connected: true })),
    };
    page.pendingFinalizeRow.set(row);
    page.showAllocationMethodDialog.set(true);

    page.chooseAutomaticAllocation();

    expect(page.showAllocationMethodDialog()).toBeFalse();
    expect(page.resumeAutomaticAllocation).toHaveBeenCalledOnceWith(row);
  });

  it('offers the existing connection screen when no connection exists', () => {
    const page = setup();
    page.router = { navigate: jasmine.createSpy('navigate') };
    page.shaamService = {
      getConnectionStatus: jasmine.createSpy().and.returnValue(of({ connected: false })),
    };
    page.pendingFinalizeRow.set({ issuerBusinessNumber: '123456789', docNumber: '30199' });

    page.chooseAutomaticAllocation();

    const dialog = page.confirmationService.confirm.calls.mostRecent().args[0];
    expect(dialog.acceptLabel).toBe('מעבר לחיבור');
    dialog.accept();
    expect(page.router.navigate).toHaveBeenCalledWith(
      ['/settings'],
      { queryParams: { tab: 'permissions' } },
    );
    expect(page.resumeAutomaticAllocation).not.toHaveBeenCalled();
  });

  it('opens the existing document-details dialog for manual allocation', () => {
    const page = setup();
    const row = { issuerBusinessNumber: '123456789', docNumber: '30199' };
    page.pendingFinalizeRow.set(row);
    page.showAllocationMethodDialog.set(true);

    page.chooseManualAllocation();

    // PrimeNG emits onHide for the method dialog after it is hidden by the
    // selection handler. This must not clear the row now owned by the manual
    // allocation dialog.
    page.cancelAllocationMethodDialog();

    expect(page.showAllocationMethodDialog()).toBeFalse();
    expect(page.showAllocationInputDialog()).toBeTrue();
    expect(page.pendingFinalizeRow()).toBe(row);
    expect(page.documentsService.getDocLines).toHaveBeenCalledOnceWith('123456789', '30199');
    expect(page.manualAllocationItemDescription()).toBe('שירותי ייעוץ | ליווי מקצועי');
  });

  it('clears the selected row when the method dialog is explicitly dismissed', () => {
    const page = setup();
    page.pendingFinalizeRow.set({ docNumber: '30199' });
    page.showAllocationMethodDialog.set(true);

    page.cancelAllocationMethodDialog();

    expect(page.showAllocationMethodDialog()).toBeFalse();
    expect(page.pendingFinalizeRow()).toBeNull();
  });

  it('keeps the manual dialog usable when loading line descriptions fails', () => {
    const page = setup();
    page.documentsService.getDocLines.and.returnValue(
      throwError(() => new Error('lines unavailable')),
    );
    const row = {
      issuerBusinessNumber: '123456789',
      docNumber: '30199',
      docDescription: 'תיאור כללי',
    };

    page.getAllocationFromTaxAuthority(row);

    expect(page.showAllocationInputDialog()).toBeTrue();
    expect(page.manualAllocationDetailsLoading()).toBeFalse();
    expect(page.manualAllocationDetailsError()).toBeTrue();
    expect(page.manualAllocationItemDescription()).toBe('תיאור כללי');
  });

  it('does not submit Approval when the durable status is unknown', () => {
    const page = Object.create(IncomesPage.prototype) as any;
    page.messageService = { add: jasmine.createSpy('add') };
    page.selectedBusinessNumber = () => '123456789';
    page.resolveDocType = () => 'TAX_INVOICE';
    page.gs = { getLoader: () => of(null), updateLoaderMessage: () => undefined, dismissLoader: () => undefined };
    page.shaamService = {
      getInvoiceAllocationStatus: jasmine.createSpy().and.returnValue(of({
        state: 'UNKNOWN_OUTCOME', canRequest: false, canFinalizeLocally: false,
        requiresAdminResolution: true, requestId: 'request-id', updatedAt: null,
      })),
      requestInvoiceAllocation: jasmine.createSpy(),
    };

    page.resumeAutomaticAllocation({ issuerBusinessNumber: '123456789', docNumber: '20000' });

    expect(page.shaamService.requestInvoiceAllocation).not.toHaveBeenCalled();
    expect(page.messageService.add).toHaveBeenCalledWith(
      jasmine.objectContaining({ severity: 'error' }),
    );
  });
});

describe('unissued allocation draft actions', () => {
  const draft = {draftId: 7, version: 4, businessNumber: 'test', recipientName: 'דנה לוי', editable: true};
  function pageForAction() {
    const page: any = Object.create(IncomesPage.prototype);
    page.selectedBusinessNumber = signal('test');
    page.draftAction = signal(null);
    page.router = {navigate: jasmine.createSpy()};
    page.confirmationService = {confirm: jasmine.createSpy()};
    page.shaamService = {handleDraft: jasmine.createSpy().and.returnValue(of({success: true, docNumber:'101'}))};
    page.fetchDocuments = jasmine.createSpy();
    page.dialogService = {open: jasmine.createSpy()};
    return page;
  }

  it('opens the existing editable draft by identity without exposing a provisional number', () => {
    const page = pageForAction();
    page.editIncomplete(draft);
    expect(page.router.navigate).toHaveBeenCalledWith(['/doc-create'], {queryParams: {draftId: 7, businessNumber: 'test'}});
  });

  it('requires explicit confirmation and uses the final server number', () => {
    const page = pageForAction();
    page.withoutAllocation(draft);
    expect(page.shaamService.handleDraft).not.toHaveBeenCalled();
    page.confirmationService.confirm.calls.mostRecent().args[0].accept();
    expect(page.shaamService.handleDraft).toHaveBeenCalledWith(draft, 'without', undefined);
    expect(page.dialogService.open.calls.mostRecent().args[1].data.docNumber).toBe('101');
    expect(page.dialogService.open.calls.mostRecent().args[1].data.recipientName).toBe('דנה לוי');
    expect(page.fetchDocuments).toHaveBeenCalledTimes(1);
  });

  it('blocks editing, bypass and cross-business actions while held or switched', () => {
    const page = pageForAction();
    page.withoutAllocation({...draft, editable: false});
    page.editIncomplete({...draft, editable: false});
    page.selectedBusinessNumber.set('other');
    page.completeDraft(draft, 'request');
    expect(page.confirmationService.confirm).not.toHaveBeenCalled();
    expect(page.router.navigate).not.toHaveBeenCalled();
    expect(page.shaamService.handleDraft).not.toHaveBeenCalled();
  });
});
