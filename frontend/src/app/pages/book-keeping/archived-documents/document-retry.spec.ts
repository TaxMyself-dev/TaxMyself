import { DocumentRetryMonitor } from 'src/app/services/document-retry-monitor.service';
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { of, Subject, throwError } from "rxjs";
import { ActivatedRoute } from "@angular/router";
import { MessageService, ConfirmationService } from "primeng/api";
import { DialogService } from "primeng/dynamicdialog";
import { ArchivedDocumentsPage } from "./archived-documents.page";
import { AuthService } from "src/app/services/auth.service";
import { GenericService } from "src/app/services/generic.service";
import { DriveDocsService } from "src/app/services/drive-docs.service";
import { ExpenseDataService } from "src/app/services/expense-data.service";
import { ReportReviewService } from "src/app/services/report-review.service";
describe("archive single and selected retry controls", () => {
  let page: ArchivedDocumentsPage,
    send: jasmine.Spy,
    viewing = false;
  beforeEach(() => {
    viewing = false;
    send = jasmine.createSpy().and.returnValue(new Subject());
    TestBed.configureTestingModule({
      providers: [
        {provide:DocumentRetryMonitor,useValue:{owner:()=> 'owner',rows:()=>[],request:jasmine.createSpy().and.callFake((business,ids)=>send(business,ids)),follow:jasmine.createSpy(),unavailable:signal([]),completed:new Subject()}},
        {
          provide: AuthService,
          useValue: { isViewingAsClient: () => viewing },
        },
        {
          provide: GenericService,
          useValue: { businesses: signal([]), businessSelectItems: () => [] },
        },
        {
          provide: DriveDocsService,
          useValue: { retryProcessing: send, prepareManualReview:jasmine.createSpy().and.returnValue(of({documentId:91})), getArchivedItems: () => of([]) },
        },
        { provide: MessageService, useValue: { add: jasmine.createSpy() } },
        { provide: ConfirmationService, useValue: {} },
        { provide: ActivatedRoute, useValue: {} },
        { provide: DialogService, useValue: {} },
        { provide: ExpenseDataService, useValue: {} },
        { provide: ReportReviewService, useValue: {} },
      ],
    });
    page = TestBed.runInInjectionContext(() => new ArchivedDocumentsPage());
    page.selectedBusinessNumber.set("business");
  });
  it('preserves the upload date for review when the displayed document date is missing', () => {
    page.rawItems.set([{id: 17, itemType: 'DOCUMENT', name: 'unprocessed.pdf', status: 'PENDING', source: 'EMAIL', documentDate: null, uploadDate: '2025-12-01T12:00:00Z', canResolve: true}] as any);
    const row = page.filteredItems()[0];
    expect(row.documentDate).toBe('-');
    expect(row.reviewDate).toBe('2025-12-01T12:00:00Z');
    page.onApproveClicked(row as any);
    expect((page.approvalDialogItem() as any).reviewDate).toBe('2025-12-01T12:00:00Z');
  });
  it('hides diagnostics, partial fields and legacy wallet suffixes', () => {
    page.rawItems.set([{ id: 7, itemType: 'DOCUMENT', driveFileId: 'file', source: 'DRIVE',
      name: 'test.pdf', status: 'ERROR', processingIssue:'ANALYSIS_FAILED', missingCardLast4: '0123',
      analysisReason: 'DOCUMENT_ANALYSIS_CURRENCY_UNRESOLVED',
      reviewFields: { supplier: 'Example', date: '2026-01-03', amount: 12 } }] as any);
    expect(page.filteredItems()[0].statusDetail)
      .toBe('לא הצלחנו לפענח את המסמך במלואו.');
  });
  it('requires explicit owner confirmation outside bulk and explains review',()=>{
    const row:any={id:9,itemType:'DOCUMENT',driveFileId:'file',name:'file.pdf',source:'DRIVE',status:'ERROR',
      processingIssue:'ANALYSIS_FAILED',canRetryProcessing:true,freshAnalysis:true};
    page.rawItems.set([row]);
    (page as any).setFileActions();
    const action=page.fileActions().find(a=>a.name==='fresh-processing')!;
    expect(page.filteredItems()[0].statusDetail).toBe('לא הצלחנו לפענח את המסמך במלואו.');
    expect(action.title).toBe('ניסיון נוסף');
    expect(action.showWhen!(row)).toBe(true);
    expect(page.fileActions().find(a=>a.name==='retry-processing')!.showWhen!(row)).toBe(false);
    page.selectRetryRows([row]);
    expect(page.retrySelection()).toEqual([]);
    const confirm=jasmine.createSpy();
    TestBed.inject(ConfirmationService).confirm=confirm;
    action.action({} as any,row);
    expect(send).not.toHaveBeenCalled();
    confirm.calls.mostRecent().args[0].accept();
    expect(TestBed.inject(DocumentRetryMonitor).request).toHaveBeenCalledWith('business',['file'],jasmine.any(Array),true);
    viewing=true;
    expect(action.showWhen!(row)).toBe(false);
  });
  it("single-row action sends the file identity and blocks duplicate clicks", () => {
    (page as any).setFileActions();
    const action = page
      .fileActions()
      .find((a) => a.name === "retry-processing")!;
    const row: any = {
      canRetryProcessing: true,
      driveFileId: "file",
      itemType: "DOCUMENT",
    };
    expect(action.desktopDisplay).toBe("label");
    expect(action.icon).toBe("pi pi-refresh");
    expect(action.title).toBe("ניסיון נוסף");
    expect(action.showWhen!(row)).toBe(true);
    action.action({} as any, row);
    action.action({} as any, row);
    expect(send).toHaveBeenCalledOnceWith("business", ["file"]);
    expect(page.retryBusy()).toBe(true);
  });
  it('keeps a sending row visible across status/type/source filters without table loading',()=>{
    const row:any={id:7,itemType:'DOCUMENT',driveFileId:'file',name:'test.pdf',status:'ERROR',processingIssue:'ANALYSIS_FAILED',source:'EMAIL'};
    page.rawItems.set([row]);page.selectedStatus.set('PENDING');page.selectedSource.set('DRIVE');page.selectedDocumentType.set('receipt');
    page.retryProcessing(['file']);expect(page.filteredItems()).toHaveSize(1);expect(page.filteredItems()[0].statusLabel).toBe('ניתוח חוזר בתהליך');expect(page.isLoadingDataTable()).toBe(false);
    page.rawItems.set([]);expect(page.filteredItems()).toHaveSize(1);page.selectedBusinessNumber.set('other');expect(page.filteredItems()).toHaveSize(0);
  });
  it('starts authoritative tracking after acceptance and refreshes in background',()=>{
    const monitor=TestBed.inject(DocumentRetryMonitor);send.and.returnValue(of({results:[{fileId:'file',status:'REQUEUED',tracking:{importId:7}}],retried:1,skipped:0}));
    const refresh=spyOn(page,'fetchArchivedItems');page.retryProcessing(['file']);expect(monitor.request).toHaveBeenCalledWith('business',['file'],[]);expect(refresh).toHaveBeenCalledWith('business',true);
    monitor.completed.next({owner:'owner',business:'business',fileId:'file',tracking:{importId:7},outcome:'NOT_ACCOUNTING'});expect(refresh).toHaveBeenCalledTimes(2);
  });
  it("only retains selected eligible document files", () => {
    page.selectRetryRows([
      { driveFileId: "file", canRetryProcessing: true },
      { driveFileId: "password", canRetryProcessing: false },
      { itemType: "EXPENSE" },
    ] as any);
    expect(page.selectedRetryFiles()).toEqual(["file"]);
  });
  it("does not retry while viewing a client", () => {
    viewing = true;
    page.retryProcessing(["file"]);
    expect(send).not.toHaveBeenCalled();
  });
  it("deduplicates selected files and reports partial success", () => {
    send.and.returnValue(
      of({
        results: [{ fileId: "b", status: "UNKNOWN_OUTCOME" }],
        retried: 1,
        skipped: 1,
      })
    );
    page.retryProcessing(["a", "a", "b"]);
    expect(send).toHaveBeenCalledOnceWith("business", ["a", "b"]);
    expect(page.retryFeedback()).toContain("בדיקה ידנית");
    expect(page.retryBusy()).toBe(false);
  });
  it("keeps a configuration failure actionable and allows a later click", () => {
    send.and.returnValue(throwError(() => ({ status: 503 })));
    page.retryProcessing(["a"]);
    expect(page.retryFeedback()).toContain("הגדרות");
    expect(page.retryBusy()).toBe(false);
  });

  it('uses one final status for all unavailable download reasons',()=>{
    page.rawItems.set(['LINK_ACCESS_REQUIRED','LINK_EXPIRED','LINK_BROWSER_FAILED'].map((sourceReason,id)=>({id,itemType:'DOCUMENT',status:'ERROR',processingIssue:'DOWNLOAD_REQUIRED',sourceReason})) as any);
    expect(page.filteredItems().map(r=>r.statusLabel)).toEqual(Array(3).fill('לא ניתן להוריד את המסמך'));
  });
  it('offers manual review and retry for analysis failure, and only review for a limit',()=>{
    (page as any).setFileActions();const actions=page.fileActions();
    const failed:any={id:-1,itemType:'DOCUMENT',processingIssue:'ANALYSIS_FAILED',canResolve:true,canRetryProcessing:true,manualReviewRequired:true,driveFileId:'file'};
    const manual=actions.find(a=>a.name==='manual-completion')!;
    expect(manual.title).toBe('השלמה ידנית');
    expect(manual.showWhen!(failed)).toBe(true);
    expect(actions.find(a=>a.name==='approve-expense')!.showWhen!(failed)).toBe(false);
    viewing=true;
    expect(manual.showWhen!(failed)).toBe(false);
    viewing=false;
    expect(actions.find(a=>a.name==='retry-processing')!.showWhen!(failed)).toBe(true);
    const limit={...failed,processingIssue:'LIMIT_EXCEEDED',canRetryProcessing:false};
    expect(manual.showWhen!(limit)).toBe(true);
    expect(actions.find(a=>a.name==='retry-processing')!.showWhen!(limit)).toBe(false);
    manual.action({} as any,limit);expect(page.approvalDialogItem()?.id).toBe(91);
  });
  it('analysis-failed filter excludes download, invalid-file and limit issues',()=>{
    page.rawItems.set([
      {id:1,status:'ERROR',processingIssue:'ANALYSIS_FAILED'},
      {id:2,status:'ERROR',processingIssue:'DOWNLOAD_REQUIRED'},
      {id:3,status:'ERROR',processingIssue:'INVALID_FILE'},
      {id:4,status:'ERROR',processingIssue:'LIMIT_EXCEEDED'},
      {id:5,status:'ERROR'},
      {id:6,status:'PENDING'},
    ].map(row=>({...row,itemType:'DOCUMENT'})) as any);
    page.selectedStatus.set('ERROR');expect(page.filteredItems().map(row=>row.id)).toEqual([1,5]);
    page.selectedStatus.set('ACTIVE');expect(page.filteredItems()).toHaveSize(6);
  });
  it('retains uncertain output as ordinary pending approval',()=>{
    page.rawItems.set([{id:1,itemType:'DOCUMENT',status:'PENDING',canResolve:true}] as any);
    expect(page.filteredItems()[0].statusLabel).toBe('ממתין לאישור');
  });

 it('preserves selected filters when an apply event contains only some fields',()=>{
  page.selectedStatus.set('ERROR');page.selectedDocumentType.set('unknown');page.selectedSource.set('EMAIL');
  page.onSubmit({});expect(page.selectedStatus()).toBe('ERROR');expect(page.selectedDocumentType()).toBe('unknown');expect(page.selectedSource()).toBe('EMAIL');
 });
 it('does not erase existing rows on a failed refresh',()=>{
  const old:any=[{id:1,itemType:'DOCUMENT',status:'ERROR'}];page.rawItems.set(old);spyOn(console,'error');spyOn(TestBed.inject(DriveDocsService),'getArchivedItems').and.returnValue(throwError(()=>Error('offline')));
  page.fetchArchivedItems('business');expect(page.rawItems()).toEqual(old);expect(page.isLoadingDataTable()).toBe(false);
 });
 it('ignores an older response after a newer refresh',()=>{
  const first=new Subject<any>(),second=new Subject<any>();spyOn(TestBed.inject(DriveDocsService),'getArchivedItems').and.returnValues(first,second);
  page.fetchArchivedItems('business');page.fetchArchivedItems('business');second.next([{id:2}]);first.next([{id:1}]);expect(page.rawItems().map(r=>r.id)).toEqual([2]);
 });

 it('does not keep another business rows after a failed business-switch read',()=>{
  const fetch=spyOn(TestBed.inject(DriveDocsService),'getArchivedItems').and.returnValue(of([{id:1}] as any));page.fetchArchivedItems('business');
  spyOn(console,'error');fetch.and.returnValue(throwError(()=>Error('offline')));page.selectedBusinessNumber.set('other');page.fetchArchivedItems('other');expect(page.rawItems()).toEqual([]);
 });
});
