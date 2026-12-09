import { signal } from '@angular/core';
import { Subject } from 'rxjs';
import { ReportReviewPage } from './report-review.page';

function pageForEvidence() {
  const page: any = Object.create(ReportReviewPage.prototype);
  page.businessNumber = signal('business-a');
  page.mode = signal('with_banking');
  page.viewMode = signal('regular');
  page.isExemptBusiness = signal(false);
  page.canManageExpenses = signal(true);
  page.isActioning = signal(false);
  page.rows = signal<any[]>([]);
  page.messageService = { add: jasmine.createSpy('toast') };
  const response = new Subject<{hasPhysicalDocument: boolean}>();
  page.reviewService = { setPhysicalDocument: jasmine.createSpy('save').and.returnValue(response) };
  return { page, response };
}
const transaction = () => ({ rowKey: 'tx_only:x:1', type: 'tx_only', slimTransactionId: 1,
  hasPhysicalDocument: false, mappingStatus: 'READY', selected: false });

describe('review evidence and business-specific display', () => {
  it('explains why a completely extracted document still cannot be approved without classification', () => {
    const {page} = pageForEvidence();
    const row = {...transaction(), type: 'doc_only', extractionStatus: 'complete',
      amount: 846.73, mappingStatus: 'UNCLASSIFIED'};
    expect(page.reviewIssue(row)).toBe('חסר סיווג');
    expect(page.canApprove(row)).toBeFalse();
    row.mappingStatus = 'READY';
    expect(page.reviewIssue(row)).toBeNull();
    expect(page.canApprove(row)).toBeTrue();
    expect(page.reviewIssue({...row, sourceAmountMissing: true})).toBe('חסר סכום');
    expect(page.canApprove({...row, sourceAmountMissing: true})).toBeFalse();
    expect(page.reviewIssue({...row, mappingStatus: 'MISSING_MAPPING'})).toBe('חסר מיפוי חשבונאי');
    expect(page.reviewStatusMessage({...row, duplicateWarning: true, saveError: 'קיימת הוצאה דומה'})).toBe('קיימת הוצאה דומה');
    expect(page.reviewStatusMessage({...row, saveError: 'הייבוא נכשל'})).toBe('הייבוא נכשל');
    expect(page.reviewStatusMessage(row)).toBeNull();
  });

  it('blocks a missing document, persists a physical declaration, and blocks again when cleared', () => {
    const {page, response} = pageForEvidence();
    const row = transaction();
    page.rows.set([row]);
    expect(page.canApprove(row)).toBeFalse();
    page.setPhysicalDocument(row, true);
    expect(page.canApprove(row)).toBeFalse();
    expect(page.reviewService.setPhysicalDocument).toHaveBeenCalledWith('business-a', 1, true);
    response.next({hasPhysicalDocument: true}); response.complete();
    const saved = page.rows()[0];
    expect(page.canApprove(saved)).toBeTrue();
    saved.selected = true;
    const clear = new Subject<{hasPhysicalDocument: boolean}>();
    page.reviewService.setPhysicalDocument.and.returnValue(clear);
    page.setPhysicalDocument(saved, false);
    expect(saved.selected).toBeFalse();
    expect(page.canApprove(saved)).toBeFalse();
    clear.next({hasPhysicalDocument: false}); clear.complete();
    expect(page.canApprove(page.rows()[0])).toBeFalse();
  });

  it('does not let physical evidence bypass classification, extraction issues or permissions', () => {
    const {page} = pageForEvidence();
    expect(page.canApprove({...transaction(), hasPhysicalDocument: true, mappingStatus: 'MISSING_MAPPING'})).toBeFalse();
    expect(page.canApprove({...transaction(), type: 'matched', hasPhysicalDocument: true, extractionStatus: 'issue'})).toBeFalse();
    expect(page.canApprove({...transaction(), type: 'doc_only', extractionStatus: 'complete'})).toBeTrue();
    page.canManageExpenses.set(false);
    page.setPhysicalDocument(transaction(), true);
    expect(page.reviewService.setPhysicalDocument).not.toHaveBeenCalled();
    expect(page.canApprove({...transaction(), hasPhysicalDocument: true})).toBeFalse();
  });

  it('keeps the persisted state after a failed save and discards results for a different business', () => {
    const {page, response} = pageForEvidence();
    const row = transaction(); page.rows.set([row]);
    page.setPhysicalDocument(row, true);
    response.error(new Error('offline'));
    expect(page.rows()[0].hasPhysicalDocument).toBeFalse();
    expect(page.isActioning()).toBeFalse();
    expect(page.messageService.add).toHaveBeenCalled();
    const late = new Subject<{hasPhysicalDocument: boolean}>();
    page.reviewService.setPhysicalDocument.and.returnValue(late);
    page.setPhysicalDocument(row, true);
    page.businessNumber.set('business-b');
    const other = {...transaction()}; page.rows.set([other]);
    late.next({hasPhysicalDocument: true}); late.complete();
    expect(page.rows()[0]).toBe(other);
    expect(other.hasPhysicalDocument).toBeFalse();
  });

  it('offers documents-only wording and no physical declaration writes without banking', () => {
    const {page} = pageForEvidence();
    page.mode.set('documents_only');
    page.counts = signal({docOnly: 2, matched: 0, txOnly: 0});
    expect(page.subtitleText()).toBe('סקירה של 2 מסמכים');
    page.setPhysicalDocument(transaction(), true);
    expect(page.reviewService.setPhysicalDocument).not.toHaveBeenCalled();
  });

  it('updates cached columns for exempt businesses and keeps actions leftmost after status', () => {
    const {page} = pageForEvidence();
    const templates = Array.from({length: 14}, () => ({}));
    const columns = () => page.buildColumns(...templates).map((c: any) => c.name);
    expect(columns()).not.toContain('documentTypeLabel');
    expect(columns().slice(-2)).toEqual(['documentStatus', 'rowActions']);
    expect(columns()).toContain('reportPeriod');
    page.isExemptBusiness.set(true);
    expect(columns()).not.toContain('reportPeriod');
    page.viewMode.set('professional');
    expect(columns()).not.toContain('vatPercent');
    expect(columns()).not.toContain('reportPeriod');
    page.isExemptBusiness.set(false);
    expect(columns()).toContain('vatPercent');
    expect(columns()).toContain('reportPeriod');
  });
});
