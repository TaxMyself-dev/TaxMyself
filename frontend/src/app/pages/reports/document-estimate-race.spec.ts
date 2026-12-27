import { signal } from '@angular/core';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Subject, of } from 'rxjs';
import { VatReportJournalPage } from '../vat-report-journal/vat-report-journal.page';
import { PnLReportJournalPage } from '../pnl-report-journal/pnl-report-journal.page';
import { DocumentEstimateService, EstimateRequest } from './document-estimate.component';

for (const Page of [VatReportJournalPage, PnLReportJournalPage]) {
  describe(Page.name + ' request isolation', () => {
    function setup() {
      const preview = new Subject<any>();
      const report = new Subject<any>();
      const status = new Subject<any>();
      const read = jasmine.createSpy().and.returnValues(of({mode: 'official'}), of({mode: 'estimate'}));
      TestBed.configureTestingModule({providers: [{provide: DocumentEstimateService, useValue: {read}}]});
      const request = TestBed.runInInjectionContext(() => new EstimateRequest());
      const api = {
        getReportSubmissionStatus: () => status, getVatReportData: () => report, getPnLReportData: () => report,
      };
      const page = Object.assign(Object.create(Page.prototype), {
        estimate: request, startDate: signal('2026-01-01'), endDate: signal('2026-01-31'),
        businessNumber: signal('first'), isRequestSent: signal(true), isReportLoading: signal(false),
        isLoadingStatePeryodSelectButton: signal(false), canManageExpenses: signal(false),
        inboxProcessingState: signal('idle'), inboxDocumentsPending: signal(0), reportSubmitted: signal(false),
        vatReportData: signal(null), osekZair: signal(false), router: {navigate: jasmine.createSpy()},
        destroyRef: {onDestroy: () => () => {}},
        confirmationService: {confirm: jasmine.createSpy(), close: jasmine.createSpy()},
        reportReviewService: {previewCheck: jasmine.createSpy().and.returnValue(preview)},
        genericService: {getLoader: () => of(null), dismissLoader: jasmine.createSpy()},
        vatReportService: api, pnlReportService: api,
      });
      const load = () => page.loadMode(page.businessNumber(), page.startDate(), page.endDate(),
        () => page.officialPreview(page.businessNumber(), page.endDate()));
      load();
      const change = () => {
        page.businessNumber.set('second');
        page.startDate.set('2026-02-01');
        page.endDate.set('2026-02-28');
        load();
        expect(request.data()?.mode).toBe('estimate');
      };
      return { page, preview, report, status, change };
    }

    it('ignores a late official preview after selecting an estimate business', () => {
      const {page, preview, change} = setup();
      spyOn(page, 'proceedDirectlyToReport');
      change();
      preview.next({hasPendingDocs: true, inboxDocumentsPending: 1, documentsProcessing: true});
      preview.next({hasPendingDocs: false, inboxDocumentsPending: 0});
      expect(page.proceedDirectlyToReport).not.toHaveBeenCalled();
      expect(page.confirmationService.confirm).not.toHaveBeenCalled();
      expect(page.inboxProcessingState()).toBe('idle');
    });

    it('invalidates an open review prompt and pending poll even when only the period changes', fakeAsync(() => {
      const {page, preview} = setup();
      spyOn(page, 'proceedDirectlyToReport');
      preview.next({hasPendingDocs: true, inboxDocumentsPending: 1, documentsProcessing: true});
      const dialog = page.confirmationService.confirm.calls.mostRecent().args[0];
      page.resetReportContext();
      dialog.accept();
      dialog.reject();
      tick(3500);
      expect(page.confirmationService.close).toHaveBeenCalled();
      expect(page.reportReviewService.previewCheck).toHaveBeenCalledTimes(1);
      expect(page.router.navigate).not.toHaveBeenCalled();
      expect(page.proceedDirectlyToReport).not.toHaveBeenCalled();
    }));

    it('cancels report and submission requests that are already in flight', () => {
      const {page, preview, report, status, change} = setup();
      preview.next({hasPendingDocs: false, inboxDocumentsPending: 0});
      expect(report.observed).toBeTrue();
      expect(status.observed).toBeTrue();
      change();
      expect(report.observed).toBeFalse();
      expect(status.observed).toBeFalse();
      status.next({isSubmitted: true});
      expect(page.reportSubmitted()).toBeFalse();
    });
  });
}
