import { computed, signal } from '@angular/core';
import { Subject } from 'rxjs';
import { ReportReviewPage } from './report-review.page';

function setup(type = 'tx_only', otherRows: any[] = []) {
  const page: any = Object.create(ReportReviewPage.prototype);
  const row: any = { type, slimTransactionId: type === 'doc_only' ? null : 1, documentId: type === 'tx_only' ? null : 10 };
  const rejected = new Subject();
  Object.assign(page, {
    rows: signal([row, ...otherRows]),
    counts: signal({ matched: type === 'matched' ? 1 : 0, docOnly: otherRows.length, txOnly: type === 'tx_only' ? 1 : 0 }),
    rejectingRow: signal(null), rejectionReason: signal(''), classifyingRow: signal(null),
    isActioning: signal(false), isLoading: signal(false), canManageExpenses: signal(true),
    businessNumber: signal('business-a'), startDate: signal('2026-01-01'), endDate: signal('2026-12-31'),
    focusDocumentId: signal(null), mode: signal('with_banking'), catalog: signal(null), vatRatesByYear: signal({}),
    reviewService: { rejectTx: jasmine.createSpy().and.returnValue(rejected),
      rejectMatched: jasmine.createSpy().and.returnValue(rejected), deleteDoc: jasmine.createSpy().and.returnValue(rejected),
      routeTx: jasmine.createSpy().and.returnValue(rejected), fileDoc: jasmine.createSpy().and.returnValue(rejected),
      archiveDoc: jasmine.createSpy().and.returnValue(rejected) },
    messageService: { add: jasmine.createSpy() }, onClose: jasmine.createSpy(),
    toEditableRow: (r: any) => r,
  });
  page.hasAnyRows = computed(() => page.rows().length > 0);
  return { page, row, rejected };
}

describe('review transaction rejection', () => {
  for (const annual of [true, false]) {
    it(`routes a standalone transaction ${annual ? 'to annual' : 'for later'} and leaves remaining rows visible`, () => {
      const other = { type: 'doc_only' };
      const { page, row, rejected } = setup('tx_only', [other]);
      page.startClassification(row);
      if (annual) page.classifyForAnnualReport(); else page.classifyForLater();
      expect(page.reviewService.routeTx).toHaveBeenCalledOnceWith('business-a', 1, annual ? 'annual' : 'deferred');
      rejected.next({}); rejected.complete();
      expect(page.rows()).toEqual([other]);
      expect(page.onClose).not.toHaveBeenCalled();
    });
  }
  it('opens confirmation and cancellation sends no request', () => {
    const { page, row } = setup();
    page.startReject(row);
    expect(page.rejectingRow()).toBe(row);
    expect(page.reviewService.rejectTx).not.toHaveBeenCalled();
    page.cancelReject();
    expect(page.rejectingRow()).toBeNull();
    expect(page.rows()).toEqual([row]);
    expect(page.reviewService.rejectTx).not.toHaveBeenCalled();
  });

  it('waits for success, prevents double submit and keeps other rows on screen', () => {
    const other = { type: 'doc_only' };
    const { page, row, rejected } = setup('tx_only', [other]);
    page.startReject(row); page.confirmReject(); page.confirmReject();
    expect(page.reviewService.rejectTx).toHaveBeenCalledOnceWith('business-a', 1);
    expect(page.rows()).toEqual([row, other]);
    rejected.next({}); rejected.complete();
    expect(page.rejectingRow()).toBeNull();
    expect(page.rows()).toEqual([other]);
    expect(page.onClose).not.toHaveBeenCalled();
  });

  it('returns to the report after rejecting the last standalone transaction', () => {
    const { page, row, rejected } = setup();
    page.startReject(row); page.confirmReject(); rejected.next({}); rejected.complete();
    expect(page.onClose).toHaveBeenCalledTimes(1);
  });

  it('rejects a matched row with one atomic request and stays with the other rows', () => {
    const other = { type: 'doc_only', documentId: 20 };
    const { page, row, rejected } = setup('matched', [other]);
    page.startReject(row);
    page.rejectionReason.set(' duplicate ');
    page.confirmReject();
    expect(page.reviewService.rejectMatched).toHaveBeenCalledOnceWith('business-a', 10, 1, 'duplicate');
    expect(page.reviewService.deleteDoc).not.toHaveBeenCalled();
    expect(page.reviewService.rejectTx).not.toHaveBeenCalled();
    rejected.next({}); rejected.complete();
    expect(page.rows()).toEqual([other]);
    expect(page.onClose).not.toHaveBeenCalled();
  });

  it('closes after both sides of the last matched row are rejected', () => {
    const { page, row, rejected } = setup('matched');
    page.startReject(row); page.confirmReject();
    expect(page.onClose).not.toHaveBeenCalled();
    rejected.next({}); rejected.complete();
    expect(page.onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps confirmation and the transaction after a failed rejection', () => {
    const { page, row, rejected } = setup();
    page.startReject(row); page.confirmReject(); rejected.error(new Error('offline'));
    expect(page.rejectingRow()).toBe(row);
    expect(page.rows()).toEqual([row]);
    expect(page.isActioning()).toBeFalse();
    expect(page.onClose).not.toHaveBeenCalled();
  });

  it('retains the whole matched row if the atomic rejection fails', () => {
    const { page, row, rejected } = setup('matched');
    page.startReject(row); page.confirmReject(); rejected.error(new Error('conflict'));
    expect(page.rows()).toEqual([row]);
    expect(page.rejectingRow()).toBe(row);
    expect(page.onClose).not.toHaveBeenCalled();
  });

  it('rejects only the document on a document-only row and preserves its optional reason', () => {
    const { page, row, rejected } = setup('doc_only');
    page.startReject(row); page.rejectionReason.set('duplicate'); page.confirmReject();
    expect(page.reviewService.deleteDoc).toHaveBeenCalledOnceWith(10, 'duplicate');
    expect(page.reviewService.rejectMatched).not.toHaveBeenCalled();
    expect(page.reviewService.rejectTx).not.toHaveBeenCalled();
    rejected.next({}); rejected.complete();
    expect(page.rows()).toEqual([]);
    expect(page.onClose).toHaveBeenCalledTimes(1);
  });

  it('does not open confirmation without management permission', () => {
    const { page, row } = setup();
    page.canManageExpenses.set(false); page.startReject(row);
    expect(page.rejectingRow()).toBeNull();
    expect(page.reviewService.rejectTx).not.toHaveBeenCalled();
  });
});
