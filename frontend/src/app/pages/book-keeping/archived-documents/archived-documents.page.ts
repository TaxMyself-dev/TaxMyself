import { DocumentRetryMonitor } from 'src/app/services/document-retry-monitor.service';
import { EMAIL_LINK_REASONS } from 'src/app/services/email-document-links.service';
import { GenericTableComponent } from 'src/app/components/generic-table/generic-table.component';
import { documentRetryMessage, documentRetryError } from 'src/app/services/document-retry';
import { ProtectedPdfUploadFlow } from 'src/app/services/protected-pdf-upload';
import { IGenericTableAction } from 'src/app/components/generic-table/table-actions';
import { Component, DestroyRef, OnInit, computed, signal, inject, viewChild } from '@angular/core';
import { of, timer } from 'rxjs';
import { catchError, finalize, switchMap, map } from 'rxjs/operators';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ArchiveDocumentClassification, DriveDocsService, ArchivedItem, RecordSource, ArchiveItemStatus } from 'src/app/services/drive-docs.service';
import { GenericService } from 'src/app/services/generic.service';
import { IColumnDataTable, IMobileCardConfig, IRowDataTable, IUserData, ISelectItem } from 'src/app/shared/interface';
import { BusinessStatus, BusinessType, FormTypes, ICellRenderer, VATReportingType } from 'src/app/shared/enums';
import { AuthService } from 'src/app/services/auth.service';
import { FilterField } from 'src/app/components/filter-tab/filter-fields-model.component';
import { FormBuilder, FormGroup } from '@angular/forms';
import { ConfirmationService, MessageService } from 'primeng/api';
import { ActivatedRoute } from '@angular/router';
import { DialogService } from 'primeng/dynamicdialog';
import { ExpenseDataService } from 'src/app/services/expense-data.service';
import { MannualExpenseComponent } from 'src/app/components/mannual-expense/mannual-expense.component';
import { ReportReviewService } from 'src/app/services/report-review.service';

/** Hebrew labels for `ArchiveItemStatus` (see backend `src/enum.ts`). */
export const ARCHIVE_STATUS_LABELS: Record<ArchiveItemStatus, string> = {
  PASSWORD_REQUIRED: 'PDF נעול בסיסמה',
  NO_INVOICE_FOUND: 'לא זוהה מסמך חשבונאי',
  DELETED: 'נמחק',
  PENDING: 'ממתין לאישור',
  APPROVED: 'אושר',
  FILED_ANNUAL: 'שייך לדוח שנתי',
  ARCHIVED: 'לטיפול בהמשך',
  REJECTED: 'נדחה',
  ERROR: 'ניתוח נכשל',
};

/** Hebrew labels for `RecordSource` (see backend `src/enum.ts`). */
export const RECORD_SOURCE_LABELS: Record<RecordSource, string> = {
  DRIVE: 'דרייב',
  EMAIL: 'מייל',
  MANUAL: 'ידני',
  OPEN_BANKING: 'תנועה',
  WHATSAPP: 'וואטסאפ',
};

export const RECORD_SOURCE_ICONS: Record<RecordSource, { iconClass?: string; iconUrl?: string }> = {
  DRIVE: { iconUrl: 'assets/google-drive-mark.svg' },
  EMAIL: { iconClass: 'pi pi-envelope' },
  MANUAL: { iconClass: 'pi pi-pencil' },
  OPEN_BANKING: { iconClass: 'pi pi-arrow-right-arrow-left' },
  WHATSAPP: { iconClass: 'pi pi-whatsapp' },
};

/** Hebrew labels for `ExtractedDocumentType` (see backend `extracted-document.entity.ts`). */
export const DOCUMENT_TYPE_LABELS: Record<string, string> = {
  invoice: 'חשבונית',
  receipt: 'קבלה',
  insurance_policy: 'פוליסת ביטוח',
  license_fee: 'אגרות רישוי',
  tax_invoice_receipt: 'חשבונית מס קבלה',
  credit_invoice: 'חשבונית זיכוי',
  invoice_receipt_pair: 'חשבונית + קבלה',
  form_106: 'טופס 106',
  tax_form: 'אישור מס',
  contract: 'חוזה',
  unknown: 'לא ידוע',
};

/** Synthetic "document type" for EXPENSE rows — an expense with no underlying
 *  document (manual entry or a classified bank/card transaction; which one
 *  is already distinguished by the מקור העלאה column, not this one). */
const TRANSACTION_TYPE_VALUE = 'NO_DOCUMENT';
const TRANSACTION_TYPE_LABEL = 'הוצאה';

@Component({
  selector: 'app-archived-documents',
  templateUrl: './archived-documents.page.html',
  styleUrls: ['./archived-documents.page.scss', '../../../shared/shared-styling.scss'],
  standalone: false
})
export class ArchivedDocumentsPage implements OnInit {
  readonly archiveTable=viewChild(GenericTableComponent);
  readonly retryMonitor=inject(DocumentRetryMonitor);
  readonly sendingRows=signal<ArchivedItem[]>([]);
  private sendingBusiness=signal('');
  readonly retryBusy=signal(false);
  readonly selectedRetryFiles=signal<string[]>([]);
  readonly retryFeedback=signal('');
  readonly retrySelection=computed(()=>this.filteredItems().filter(row=>!row.freshAnalysis && row.canRetryProcessing && row.driveFileId && this.selectedRetryFiles().includes(row.driveFileId)).map(row=>row.driveFileId!));
  canRetryDocuments():boolean { return !this.authService.isViewingAsClient(); }
  selectRetryRows(rows:IRowDataTable[]):void {
    this.selectedRetryFiles.set(rows.filter(row=>!row['freshAnalysis'] && row['canRetryProcessing'] && typeof row['driveFileId']==='string').map(row=>String(row['driveFileId'])));
  }
  private analysisDetail(item:ArchivedItem):string {
    if(item.missingCardLast4)return 'לא נמצא כרטיס מחובר שמסתיים ב־'+item.missingCardLast4+'. כדאי לבדוק את החיבורים.';
    if(!item.analysisReason)return '';
    const reasons:Record<string,string>={
      unreadable:'לא הצלחנו לקרוא את המסמך.',ambiguous:'לא ניתן לזהות את המסמך בוודאות.',
      DOCUMENT_ANALYSIS_CURRENCY_UNRESOLVED:'המטבע חסר או לא ברור.',
      DOCUMENT_ANALYSIS_INCOMPLETE_VAT_SPLIT:'חסר פירוט הסכומים החייבים והפטורים.',
      DOCUMENT_ANALYSIS_MISSING_FIELDS:'חסר סכום או תאריך.',
      DOCUMENT_ANALYSIS_INVALID_DATE:'התאריך אינו תקין.',
      DOCUMENT_ANALYSIS_DATE_UNCERTAIN:'תאריך המסמך אינו ברור.',
      DOCUMENT_ANALYSIS_DATE_REVIEW:'התאריך חריג ביחס למועד ההעלאה.',
      DOCUMENT_ANALYSIS_VAT_MISMATCH:'הסכום לפני מע״מ והמע״מ אינם מסתכמים לסכום לתשלום.',
      DOCUMENT_ANALYSIS_RATE_MISMATCH:'סכום המע״מ אינו תואם לשיעור המודפס.',
      DOCUMENT_ANALYSIS_ROUNDING_UNVERIFIED:'לא ניתן לאמת את סכום העיגול.',
      DOCUMENT_ANALYSIS_INVALID_AMOUNT:'סכום לא תקין.',
    };
    const f=item.reviewFields;
    const values=f?[f['supplier'],f['date'],f['amount'],f['currency']].filter(x=>x!=null).join(' · '):'';
    return [reasons[item.analysisReason]||'הפענוח דורש בדיקה ידנית.',values && 'לבדיקה בלבד — '+values,
      item.freshAnalysis&&!this.canRetryDocuments()?'רק בעל החשבון יכול להפעיל פענוח חדש.':''].filter(Boolean).join(' ');
  }

  retryProcessing(fileIds:string[],freshAnalysis=false):void {
    if(this.retryBusy() || !this.canRetryDocuments() || !fileIds.length)return;
    fileIds=fileIds.filter(id=>!this.retryMonitor.rows(this.selectedBusinessNumber()).some(r=>r.fileId===id));
    if(!fileIds.length)return;
    const requestOwner=this.retryMonitor.owner();this.sendingBusiness.set(this.selectedBusinessNumber());
    const snapshots=this.rawItems().filter(row=>row.driveFileId && fileIds.includes(row.driveFileId)).map(row=>({...row,retryPosition:this.rawItems().indexOf(row)}));
    this.sendingRows.set(snapshots);
    this.retryBusy.set(true);this.retryFeedback.set('');
    const business=this.selectedBusinessNumber();
    const ids=[...new Set(fileIds)];
    (freshAnalysis?this.retryMonitor.request(business,ids,snapshots,true):this.retryMonitor.request(business,ids,snapshots))
      .pipe(finalize(()=>{this.retryBusy.set(false);this.sendingRows.set([]);}),takeUntilDestroyed(this.destroyRef))
      .subscribe({next:result=>{
        if(requestOwner!==this.retryMonitor.owner())return;
        if(business!==this.selectedBusinessNumber())return;
        this.retryFeedback.set(documentRetryMessage(result));this.selectedRetryFiles.set([]);this.archiveTable()?.clearSelection();
        this.messageService.add({severity:result.skipped?'warn':'success',summary:'ניסיון עיבוד חוזר',detail:this.retryFeedback(),key:'br',life:10000});
        this.fetchArchivedItems(this.selectedBusinessNumber(),true);
      },error:error=>{this.retryFeedback.set(documentRetryError(error.status));}});
  }

  readonly sourceUpload=signal<ArchivedItem|null>(null);
  readonly sourceBusy=signal(false);
  readonly sourceUploadError=signal('');
  readonly sourceFileReady=signal(false);
  private sourceFile:File|null=null;
  private sourceBusiness='';
  private fetchGeneration=0;
  private archiveBusiness='';
  openEmailSource(row:ArchivedItem):void {
    if(!row.sourceItemId||!this.canRetryDocuments())return;
    const business=this.selectedBusinessNumber(),tab=window.open('about:blank','_blank');if(tab)tab.opener=null;
    this.driveDocsService.originalEmailSource(row.sourceItemId,business).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({next:r=>{
      if(business!==this.selectedBusinessNumber()){tab?.close();return;}
      try{const url=new URL(r.url);if(url.protocol!=='https:'||url.username||url.password)throw Error();if(tab)tab.location.href=url.href;}
      catch{tab?.close();this.messageService.add({severity:'error',summary:'לא ניתן לפתוח את המקור',key:'br'});}
    },error:()=>{tab?.close();this.messageService.add({severity:'error',summary:'לא ניתן לפתוח את המקור',key:'br'});}});
  }
  openSourceUpload(row:ArchivedItem):void {if(this.sourceBusy())return;this.closeSourceUpload();this.sourceBusiness=this.selectedBusinessNumber();this.sourceUpload.set(row);}
  closeSourceUpload():void {if(this.sourceBusy())return;this.sourceUpload.set(null);this.sourceFile=null;this.sourceFileReady.set(false);this.sourceUploadError.set('');}
  selectSourceFile(event:Event):void {
    const file=(event.target as HTMLInputElement).files?.[0];this.sourceFile=null;this.sourceFileReady.set(false);this.sourceUploadError.set('');
    if(!file)return;if(file.size>10*1024*1024||!file.name.toLowerCase().endsWith('.pdf')){this.sourceUploadError.set('יש לבחור PDF עד 10MB.');return;}
    this.sourceFile=file;this.sourceFileReady.set(true);
  }
  uploadSourceFile():void {
    const row=this.sourceUpload(),file=this.sourceFile,business=this.sourceBusiness;
    if(!row?.sourceItemId||!file||this.sourceBusy()||business!==this.selectedBusinessNumber()||!this.canRetryDocuments())return;
    this.sourceBusy.set(true);
    this.driveDocsService.uploadEmailSource(row.sourceItemId,business,file).pipe(finalize(()=>this.sourceBusy.set(false)),takeUntilDestroyed(this.destroyRef)).subscribe({next:()=>{
      this.sourceBusy.set(false);this.closeSourceUpload();if(business!==this.selectedBusinessNumber())return;this.fetchArchivedItems(business);
      this.messageService.add({severity:'success',summary:'המסמך התקבל',detail:'התוצאה תופיע בטבלה בסיום העיבוד.',key:'br'});
    },error:()=>this.sourceUploadError.set('לא ניתן להעלות את הקובץ. בדקו שהוא PDF תקין ונסו שוב.')});
  }
  readonly replacementFlow = new ProtectedPdfUploadFlow();
  readonly protectedReplacement = this.replacementFlow.document;
  readonly replacementBusy = this.replacementFlow.busy;
  readonly protectedHistory = signal<any | null>(null);
  get replacementFile(): File | null { return this.replacementFlow.file; }
  get replacementConfirmed(): boolean { return this.replacementFlow.confirmed; }
  set replacementConfirmed(value: boolean) { this.replacementFlow.confirmed = value; }
  get replacementError(): string { return this.replacementFlow.error; }

  protectedOperationLabel(upload?: string, processing?: string): string {
    if (processing === 'NO_INVOICE_FOUND') return 'העיבוד הסתיים; לא זוהה מסמך חשבונאי בעותק הפתוח';
    if (processing === 'SUCCEEDED') return 'העיבוד הושלם';
    if (processing === 'FAILED') return 'העותק נשמר, אך עיבודו נכשל';
    if (upload === 'DELIVERY_FAILED') return 'העותק נשמר; העברתו לעיבוד לא הושלמה';
    if (upload === 'QUEUED') return 'העותק נשמר וממתין לעיבוד';
    if (upload === 'UPLOAD_FAILED') return 'ההעלאה לא הושלמה; המקור נשמר';
    if (upload === 'RESERVED') return 'העלאת העותק טרם הושלמה';
    return 'העותק נשמר וממתין להעברה לעיבוד';
  }

  openProtectedReplacement(row: ArchivedItem): void {
    this.replacementFlow.open(row, this.selectedBusinessNumber());
  }
  selectOpenCopy(event: Event): void {
    this.replacementFlow.select((event.target as HTMLInputElement).files?.[0]);
  }
  submitOpenCopy(): void {
    this.replacementFlow.submit(request => this.driveDocsService.replaceProtectedPdf(request.documentId, request.businessNumber, request.file, request.key, request.confirmed), () => {
      this.messageService.add({ severity: 'success', summary: 'העותק נשמר', detail: 'העותק הפתוח נשמר וממתין לעיבוד. המקור נשמר בהיסטוריה.', key: 'br' });
      this.fetchArchivedItems(this.selectedBusinessNumber());
    });
  }
  showProtectedHistory(row: ArchivedItem): void {
    if (!row.protectedDocumentId) return;
    this.driveDocsService.protectedPdfHistory(row.protectedDocumentId, this.selectedBusinessNumber())
      .subscribe({ next: history => this.protectedHistory.set(history), error: () => this.messageService.add({ severity: 'error', summary: 'לא ניתן להציג היסטוריה', key: 'br' }) });
  }
  retryProtectedDelivery(row: ArchivedItem): void {
    if (!row.protectedDocumentId || !row.canRetryDelivery) return;
    this.driveDocsService.retryProtectedDelivery(row.protectedDocumentId, this.selectedBusinessNumber())
      .subscribe({ next: () => this.fetchArchivedItems(this.selectedBusinessNumber()), error: () => this.messageService.add({ severity: 'error', summary: 'לא ניתן לחדש את ההעברה לעיבוד', key: 'br' }) });
  }

  // ===========================
  // Inject services
  // ===========================
  private gs = inject(GenericService);
  private authService = inject(AuthService);
  private driveDocsService = inject(DriveDocsService);
  private fb = inject(FormBuilder);
  private confirmationService = inject(ConfirmationService);
  private messageService = inject(MessageService);
  private route = inject(ActivatedRoute);
  private dialogService = inject(DialogService);
  private expenseDataService = inject(ExpenseDataService);
  private reportReviewService = inject(ReportReviewService);
  private destroyRef = inject(DestroyRef);
  constructor() {
    this.retryMonitor.completed.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(result=>{
      if(result.business===this.selectedBusinessNumber()) {
        this.retryFeedback.set('');this.fetchArchivedItems(result.business,true);
      }
    });
  }

  // ===========================
  // Global state
  // ===========================
  userData!: IUserData;

  // Business related
  selectedBusinessNumber = signal<string>("");
  selectedBusinessName = signal<string>("");
  BusinessStatus = BusinessStatus;
  businessStatus: BusinessStatus = BusinessStatus.SINGLE_BUSINESS;
  businessOptions = this.gs.businessSelectItems();

  isLoadingDataTable = signal<boolean>(false);
  rawItems = signal<ArchivedItem[]>([]);
  selectedStatus = signal<string>('ACTIVE');
  selectedDocumentType = signal<string>('');
  selectedSource = signal<string>('');
  fileActions = signal<IGenericTableAction[]>([]);
  approvalDialogItem = signal<(ArchivedItem & { reviewDate?: string | null }) | null>(null);
  classificationDialogItem = signal<ArchivedItem | null>(null);
  rejectionReasonEditorVisible = signal(false);
  rejectionReasonDraft = signal('');

  readonly archiveStatusLabels = ARCHIVE_STATUS_LABELS;
  readonly recordSourceLabels = RECORD_SOURCE_LABELS;

  // ===========================
  // Table config
  // ===========================
  mobileCardConfig: IMobileCardConfig = {
    primaryFields: ['name'],
    highlightedField: 'sourceLabel',
    dateField: 'uploadDate',
    hiddenFields: ['id', 'driveFileId', 'itemType', 'status', 'statusLabel', 'documentType', 'vatReportPeriod', 'annualReportingYear'],
    highlightedValueFormat: 'plain'
  };

  readonly archivedDocsTableFields = computed<IColumnDataTable<string, string>[]>(() => [
    { name: 'name', value: 'שם המסמך / תנועה', type: FormTypes.TEXT },
    { name: 'documentTypeLabel', value: 'סוג מסמך', type: FormTypes.TEXT },
    { name: 'statusLabel', value: 'סטטוס', type: FormTypes.TEXT, cellRenderer: ICellRenderer.STATUS_BADGE },
    { name: 'documentDate', value: 'תאריך מסמך', type: FormTypes.DATE },
    { name: 'uploadDate', value: 'תאריך העלאה', type: FormTypes.DATE },
    { name: 'sourceLabel', value: 'מקור העלאה', type: FormTypes.TEXT, cellRenderer: ICellRenderer.SOURCE_BADGE },
    { name: 'routingNote', value: 'שיוך לעסק', type: FormTypes.TEXT },
  ]);

  readonly archiveSearchColumns = [
    'routingNote',
    'name',
    'documentTypeLabel',
    'statusLabel',
    'statusDetail',
    'retryOriginalSearchText',
    'documentDate',
    'uploadDate',
    'sourceLabel',
  ];

  // Client-side filter over the fully-fetched per-business row set — mirrors
  // the small dataset size this page has always worked with (no pagination).
  readonly filteredItems = computed(() => {
    const status = this.selectedStatus();
    const docType = this.selectedDocumentType();
    const source = this.selectedSource();
    const selectedBusiness = this.gs.businesses().find(
      business => business.businessNumber === this.selectedBusinessNumber(),
    );
    const vatPeriodIsRelevant = !!selectedBusiness
      && [
        BusinessType.LICENSED,
        BusinessType.LIMITED_COMPANY,
        BusinessType.AUTHORIZED_PARTNERSHIP,
      ].includes(selectedBusiness.businessType)
      && selectedBusiness.vatReportingType !== VATReportingType.NOT_REQUIRED;
    const active=this.retryMonitor.rows(this.selectedBusinessNumber());
    const sending=this.sendingBusiness()===this.selectedBusinessNumber()?this.sendingRows():[];
    const pinned=[...active.flatMap(r=>r.row?[r.row]:[]),...sending];
    const activeFiles=new Set([...active.map(r=>r.fileId),...sending.map(r=>r.driveFileId)]);
    const rows=[...this.rawItems()];
    for(const row of pinned)if(!rows.some(current=>current.driveFileId===row.driveFileId))rows.splice(Math.min((row as any).retryPosition ?? rows.length,rows.length),0,row);
    return rows
      // "All" means all ACTIVE archive items, never soft-deleted items.
      // Deleted documents are visible only through the dedicated option.
      .filter(item => {
        if(item.driveFileId && activeFiles.has(item.driveFileId))return true;
        if (status === 'DELETED') return item.status === 'DELETED';
        if (item.status === 'DELETED') return false;
        if (status === 'ERROR') return item.status === 'ERROR' && (!item.processingIssue || item.processingIssue === 'ANALYSIS_FAILED');
        return status === 'ACTIVE' || item.status === status;
      })
      .filter(item => (item.driveFileId && activeFiles.has(item.driveFileId)) || !docType || (
        item.documentType
          ?? (item.itemType === 'DOCUMENT' ? 'unknown' : TRANSACTION_TYPE_VALUE)
      ) === docType)
      .filter(item => (item.driveFileId && activeFiles.has(item.driveFileId)) || !source || item.source === source)
      .map(item => {
        const retryInProgress=!!item.driveFileId && activeFiles.has(item.driveFileId);
        const sourceIcon = RECORD_SOURCE_ICONS[item.source];
        return {
          ...item,
          retryInProgress,
          retryOriginalSearchText:retryInProgress ? 'ניתוח נכשל '+(pinned.find(row=>row.driveFileId===item.driveFileId)?.name || item.name) : '',
          canRetryProcessing:!retryInProgress && item.canRetryProcessing,
          canResolve:!retryInProgress && item.canResolve,
          canReclassify:!retryInProgress && item.canReclassify,
          canManageExpenses:!retryInProgress && item.canManageExpenses,
          archiveSelectionKey: item.itemType + '-' + item.id,
        documentTypeLabel: item.documentType
          ? (DOCUMENT_TYPE_LABELS[item.documentType] ?? item.documentType)
            : item.itemType === 'DOCUMENT'
              ? DOCUMENT_TYPE_LABELS.unknown
              : TRANSACTION_TYPE_LABEL,
        sourceLabel: this.recordSourceLabels[item.source] ?? item.source,
        sourceIconClass: sourceIcon?.iconClass ?? null,
        sourceIconUrl: sourceIcon?.iconUrl ?? null,
        statusLabel: retryInProgress ? 'ניתוח חוזר בתהליך' : item.processingIssue ? ({DOWNLOAD_REQUIRED:'לא ניתן להוריד את המסמך',ANALYSIS_FAILED:'ניתוח נכשל',INVALID_FILE:'קובץ לא תקין',LIMIT_EXCEEDED:'המסמך חורג מהמגבלה'}[item.processingIssue]) : this.archiveStatusLabels[item.status] ?? item.status,
        statusDetail: retryInProgress ? (this.retryMonitor.unavailable().includes(this.selectedBusinessNumber()) ? 'לא ניתן לעדכן כרגע את מצב הניתוח. נמשיך לבדוק אוטומטית.' : 'בסיום תוצג הודעה עם תוצאת הניתוח.') : item.analysisReason || item.missingCardLast4 ? this.analysisDetail(item) : item.processingIssue==='DOWNLOAD_REQUIRED' ? (EMAIL_LINK_REASONS[item.sourceReason||'']||'הקובץ לא נקלט. ניתן לפתוח את המקור ולהעלות PDF ידנית.') : item.processingIssue==='LIMIT_EXCEEDED' ? 'המסמך נשמר. אפשר לצפות בו ולמלא פרטים לאישור ידני.' : item.processingIssue==='INVALID_FILE' ? 'לא ניתן לקרוא את הקובץ. אפשר להעלות קובץ חלופי.' : item.processingBlocked ? 'העיבוד נעצר. אפשר לנסות שוב; תוצאה קיימת תישמר.' : item.status === 'NO_INVOICE_FOUND'
          ? 'העיבוד הסתיים ללא מסמך חשבונאי מזוהה. המסמך נשמר לבדיקה; זו אינה שגיאה טכנית.'
          : item.status === 'PASSWORD_REQUIRED'
          ? 'נדרש עותק PDF שניתן לפתוח ללא סיסמה. המקור נשמר.'
          : item.protectedDocumentId && item.replacementUploadStatus
          ? this.protectedOperationLabel(item.replacementUploadStatus, item.replacementProcessingStatus)
          : item.status === 'REJECTED'
          ? (item.rejectionReason?.trim() || 'לא הוזנה סיבת דחייה')
          : item.status === 'ERROR' && item.rejectionReason === 'ai_uncertain'
            ? 'ה־AI לא הצליח להכריע אם זהו מסמך חשבונאי. הקובץ נשמר לבדיקה.'
          : item.status === 'APPROVED'
            ? [
                vatPeriodIsRelevant && item.vatReportPeriod
                  ? `תקופת מע״מ: ${item.vatReportPeriod}`
                  : null,
                item.annualReportingYear ? `דוח שנתי: ${item.annualReportingYear}` : null,
              ].filter(Boolean).join('\n') || null
            : null,
        // Keep the raw date separate from the table's display placeholders.
        reviewDate: item.documentDate || item.uploadDate || null,
        documentDate: item.documentDate ? item.documentDate.slice(0, 10) : '-',
        uploadDate: item.uploadDate ? item.uploadDate.slice(0, 10) : '-',
        };
      });
  });

  // ===========================
  // Filter config (used by FilterTab)
  // ===========================
  form: FormGroup = this.fb.group({});
  filterConfig: FilterField[] = [];

  private readonly statusOptions: ISelectItem[] = [
    { name: ARCHIVE_STATUS_LABELS.PASSWORD_REQUIRED, value: 'PASSWORD_REQUIRED' },
    { name: ARCHIVE_STATUS_LABELS.NO_INVOICE_FOUND, value: 'NO_INVOICE_FOUND' },
    { name: 'הכל', value: 'ACTIVE' },
    { name: ARCHIVE_STATUS_LABELS.APPROVED, value: 'APPROVED' },
    { name: ARCHIVE_STATUS_LABELS.FILED_ANNUAL, value: 'FILED_ANNUAL' },
    { name: ARCHIVE_STATUS_LABELS.ARCHIVED, value: 'ARCHIVED' },
    { name: ARCHIVE_STATUS_LABELS.REJECTED, value: 'REJECTED' },
    { name: ARCHIVE_STATUS_LABELS.PENDING, value: 'PENDING' },
    { name: ARCHIVE_STATUS_LABELS.ERROR, value: 'ERROR' },
    { name: 'מסמכים שנמחקו', value: 'DELETED' },
  ];

  private readonly documentTypeOptions: ISelectItem[] = [
    { name: 'הכל', value: '' },
    ...Object.entries(DOCUMENT_TYPE_LABELS).map(([value, name]) => ({ name, value })),
    { name: TRANSACTION_TYPE_LABEL, value: TRANSACTION_TYPE_VALUE },
  ];

  private readonly sourceOptions: ISelectItem[] = [
    { name: 'הכל', value: '' },
    { name: RECORD_SOURCE_LABELS.OPEN_BANKING, value: 'OPEN_BANKING' },
    { name: RECORD_SOURCE_LABELS.DRIVE, value: 'DRIVE' },
    { name: RECORD_SOURCE_LABELS.EMAIL, value: 'EMAIL' },
    { name: RECORD_SOURCE_LABELS.WHATSAPP, value: 'WHATSAPP' },
    { name: RECORD_SOURCE_LABELS.MANUAL, value: 'MANUAL' },
  ];

  // ===========================
  // Init
  // ===========================
  async ngOnInit() {
    this.setFileActions();

    this.userData = this.authService.getUserDataFromLocalStorage();
    this.businessStatus = this.userData.businessStatus;

    // Businesses are identity-scoped. Always refresh them after navigation
    // so an accountant leaving a client view cannot use the client's cached
    // first business while the signed-in accountant's request is in flight.
    await this.gs.loadBusinessesFromServer();
    const businesses = this.gs.businesses();
    if (businesses.length === 0) {
      this.rawItems.set([]);
      return;
    }
    const requestedBusinessNumber = this.route.snapshot.queryParamMap.get('businessNumber');
    const initialBusiness = businesses.find(b => b.businessNumber === requestedBusinessNumber) ?? businesses[0];
    this.selectedBusinessNumber.set(initialBusiness.businessNumber);
    this.selectedBusinessName.set(initialBusiness.businessName);

    this.form = this.fb.group({
      businessNumber: [this.selectedBusinessNumber()],
      status: ['ACTIVE'],
      documentType: [''],
      source: [''],
    });

    this.form.get('businessNumber')?.valueChanges.subscribe(businessNumber => {
      if (!businessNumber) return;

      const business = this.gs.businesses().find(
        b => b.businessNumber === businessNumber
      );

      this.selectedBusinessNumber.set(business?.businessNumber ?? '');
      this.selectedBusinessName.set(business?.businessName ?? '');

      this.fetchArchivedItems(this.selectedBusinessNumber());
    });

    this.form.get('status')?.valueChanges.subscribe(value => this.selectedStatus.set(value ?? 'ACTIVE'));
    this.form.get('documentType')?.valueChanges.subscribe(value => this.selectedDocumentType.set(value ?? ''));
    this.form.get('source')?.valueChanges.subscribe(value => this.selectedSource.set(value ?? ''));

    this.filterConfig = [
      ...(this.businessOptions.length > 1 ? [{
        type: 'select' as const,
        controlName: 'businessNumber',
        label: 'בחר עסק',
        required: true,
        options: this.businessOptions,
        defaultValue: this.selectedBusinessNumber(),
      }] : []),
      {
        type: 'select',
        controlName: 'status',
        label: 'סטטוס',
        options: this.statusOptions,
        defaultValue: 'ACTIVE',
      },
      {
        type: 'select',
        controlName: 'documentType',
        label: 'סוג מסמך',
        options: this.documentTypeOptions,
        defaultValue: '',
      },
      {
        type: 'select',
        controlName: 'source',
        label: 'מקור העלאה',
        options: this.sourceOptions,
        defaultValue: '',
      },
    ];

    this.fetchArchivedItems(this.selectedBusinessNumber());
    // Keep an already-open archive in sync with background Drive/WhatsApp OCR
    // without showing a full-table loading state on every refresh.
    timer(10000, 10000)
      .pipe(
        switchMap(() => {
          const business=this.selectedBusinessNumber(),generation=this.fetchGeneration;
          return this.driveDocsService.getArchivedItems(business)
            .pipe(map(items=>({items,business,generation})),catchError(()=>of(null)));
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(items => {
        if(items&&items.business===this.selectedBusinessNumber()&&items.generation===this.fetchGeneration)this.rawItems.set(items.items);
      });
  }

  // ===========================
  // Handle filter submit
  // ===========================
  onSubmit(formValues: any): void {
    if (formValues.businessNumber && formValues.businessNumber !== this.selectedBusinessNumber()) {
      const business = this.gs.businesses().find(
        b => b.businessNumber === formValues.businessNumber
      );
      this.selectedBusinessNumber.set(formValues.businessNumber);
      if (business) {
        this.selectedBusinessName.set(business.businessName);
      }
      this.fetchArchivedItems(this.selectedBusinessNumber());
    }

    this.selectedStatus.set(formValues.status ?? this.selectedStatus());
    this.selectedDocumentType.set(formValues.documentType ?? this.selectedDocumentType());
    this.selectedSource.set(formValues.source ?? this.selectedSource());
  }

  // ===========================
  // Fetch archived items from server
  // ===========================
  fetchArchivedItems(businessNumber: string, background=false): void {
    if(this.archiveBusiness&&this.archiveBusiness!==businessNumber)this.rawItems.set([]);
    this.archiveBusiness=businessNumber;
    const generation=++this.fetchGeneration;
    if(this.sourceUpload()&&this.sourceBusiness!==businessNumber){this.sourceUpload.set(null);this.sourceFile=null;this.sourceFileReady.set(false);}
    if(!background)this.isLoadingDataTable.set(true);

    this.driveDocsService
      .getArchivedItems(businessNumber)
      .pipe(
        catchError(err => {
          console.error("Error fetching archived items:", err);
          return of(null);
        }),
        finalize(() => {if(generation===this.fetchGeneration)this.isLoadingDataTable.set(false);})
      )
      .subscribe(items => {if(items&&generation===this.fetchGeneration && businessNumber===this.selectedBusinessNumber())this.rawItems.set(items);});
  }

  private setFileActions(): void {
    this.fileActions.set([
      {name:'retry-in-progress',desktopDisplay:'icon',icon:'pi pi-spin pi-spinner',title:'ניתוח חוזר בתהליך',showWhen:row=>!!row['retryInProgress'],action:()=>{}},
      {name:'open-email-source',desktopDisplay:'icon',icon:'pi pi-external-link',title:'פתח מקור',showWhen:row=>!!row['sourceItemId']&&this.canRetryDocuments(),action:(_event,row)=>this.openEmailSource(row as unknown as ArchivedItem)},
      {name:'upload-email-source',desktopDisplay:'icon',icon:'pi pi-upload',title:'העלה מסמך',showWhen:row=>!row['retryInProgress']&&!!row['sourceItemId']&&!!row['processingIssue']&&this.canRetryDocuments(),action:(_event,row)=>this.openSourceUpload(row as unknown as ArchivedItem)},
      { name:'fresh-processing',desktopDisplay:'icon',icon:'pi pi-refresh',title:'פענוח חדש',
        showWhen:row=>!!row['freshAnalysis'] && !!row['canRetryProcessing'] && this.canRetryDocuments(),
        action:(_event,row)=>{
          const business=this.selectedBusinessNumber(),owner=this.retryMonitor.owner();
          this.confirmationService.confirm({header:'פענוח חדש',message:'המסמך יישלח שוב לפענוח. הפעולה עלולה להיות כרוכה בתשלום וניתן לבצע אותה פעם אחת. להמשיך?',
            acceptLabel:'פענוח חדש',rejectLabel:'ביטול',accept:()=>{
              if(business===this.selectedBusinessNumber()&&owner===this.retryMonitor.owner())this.retryProcessing([String(row['driveFileId'])],true);
            }});
        }},
      { name:'retry-processing',desktopDisplay:'icon',icon:'pi pi-refresh',title:'ניסיון ניתוח חוזר',
        showWhen:row=>!row['freshAnalysis'] && !!row['canRetryProcessing'] && this.canRetryDocuments(),
        action:(_event,row)=>this.retryProcessing([String(row['driveFileId'])]) },
      { name: 'upload-open-copy', desktopDisplay: 'icon', icon: 'pi pi-lock-open', title: 'העלה עותק ללא הגנה',
        showWhen: row => !!(row as any).canUploadOpenCopy,
        action: (_event, row) => this.openProtectedReplacement(row as unknown as ArchivedItem) },
      { name: 'protected-history', desktopDisplay: 'icon', icon: 'pi pi-history', title: 'היסטוריית גרסאות',
        showWhen: row => !!(row as any).protectedDocumentId && !!(row as any).canManageExpenses,
        action: (_event, row) => this.showProtectedHistory(row as unknown as ArchivedItem) },
      { name: 'retry-protected-delivery', desktopDisplay: 'icon', icon: 'pi pi-refresh', title: 'נסה שוב להעביר לעיבוד',
        showWhen: row => !!(row as any).canRetryDelivery,
        action: (_event, row) => this.retryProtectedDelivery(row as unknown as ArchivedItem) },
      {
        name: 'approve-expense',
        desktopDisplay: 'icon',
        icon: 'pi pi-check-circle',
        title: 'בדיקה ואישור',
        showWhen: (row: IRowDataTable) =>
          ['DOCUMENT', 'EXPENSE', 'TRANSACTION'].includes((row as any).itemType)
          && !!(row as any).canResolve
          && (row as any).documentKind !== 'ANNUAL_DOCUMENT',
        action: (_event: any, row: IRowDataTable) => this.onApproveClicked(row),
      },
      {
        name: 'edit-pending-expense',
        desktopDisplay: 'icon',
        icon: 'pi pi-pencil',
        title: 'ערוך הוצאה לפני אישור',
        showWhen: (row: IRowDataTable) =>
          (row as any).itemType === 'EXPENSE'
          && (row as any).status === 'PENDING'
          && !!(row as any).canManageExpenses,
        action: (_event: any, row: IRowDataTable) => this.onEditPendingExpense(row),
      },
      {
        name: 'reclassify-document',
        desktopDisplay: 'icon',
        icon: 'pi pi-tag',
        title: 'שנה סיווג',
        showWhen: (row: IRowDataTable) =>
          (row as any).itemType === 'DOCUMENT' && !!(row as any).canReclassify,
        action: (_event: any, row: IRowDataTable) =>
          this.openClassificationDialog(row as unknown as ArchivedItem),
      },
      {
        name: 'preview',
        desktopDisplay: 'icon',
        icon: 'pi pi-eye',
        title: 'הצג קובץ',
        showWhen: (row: IRowDataTable) => !!(row as any).driveFileId,
        action: (event: any, row: IRowDataTable) => {
          this.onPreviewClicked(row);
        }
      },
      {
        name: 'delete',
        desktopDisplay: 'icon',
        icon: 'pi pi-trash',
        title: 'מחק מסמך',
        showWhen: (row: IRowDataTable) =>
          (row as any).itemType === 'DOCUMENT'
          && (row as any).status !== 'DELETED'
          && (row as any).status !== 'APPROVED'
          && Number(row.id)>0
          && !((row as any).protectedDocumentId && Number(row.id) < 0)
          && !!(row as any).canManageExpenses
          && !!(row as any).driveFileId,
        action: (event: any, row: IRowDataTable) => {
          this.onDeleteClicked(row);
        }
      },
      {
        name: 'restore',
        desktopDisplay: 'icon',
        icon: 'pi pi-refresh',
        title: 'שחזר מסמך',
        showWhen: (row: IRowDataTable) =>
          (row as any).itemType === 'DOCUMENT'
          && (row as any).status === 'DELETED'
          && !!(row as any).canManageExpenses,
        action: (event: any, row: IRowDataTable) => {
          this.onRestoreClicked(row);
        }
      },
    ]);
  }

  onApproveClicked(doc: IRowDataTable): void {
    const id = Number(doc.id ?? 0);
    if (!id || !(doc as any).canResolve) return;
    if((doc as any).manualReviewRequired){
      if(this.retryBusy()||!this.canRetryDocuments())return;
      const business=this.selectedBusinessNumber();this.retryBusy.set(true);
      this.driveDocsService.prepareManualReview(business,String(doc['driveFileId'])).pipe(finalize(()=>this.retryBusy.set(false)),takeUntilDestroyed(this.destroyRef)).subscribe({next:result=>{
        if(business!==this.selectedBusinessNumber())return;
        this.approvalDialogItem.set({...doc,id:result.documentId,manualReviewRequired:false,status:'PENDING'} as unknown as ArchivedItem);
        this.fetchArchivedItems(business);
      },error:()=>this.messageService.add({severity:'error',summary:'לא ניתן לפתוח לבדיקה',detail:'המסמך עשוי להיות בטיפול או שכבר אושר. רעננו ונסו שוב.',key:'br'})});return;
    }
    if ((doc as any).itemType === 'TRANSACTION') {
      this.confirmationService.confirm({
        header: 'אישור הוצאה',
        message: 'לאשר את התנועה כהוצאה ולרשום אותה בספרים?',
        icon: 'pi pi-check-circle',
        acceptLabel: 'אשר',
        rejectLabel: 'ביטול',
        accept: () => this.reportReviewService.approveTxNoDoc(
          this.selectedBusinessNumber(),
          id,
          (doc as any).vatReportPeriod
            ? { reportPeriod: (doc as any).vatReportPeriod }
            : undefined,
        ).subscribe({
          next: () => {
            this.messageService.add({ severity: 'success', summary: 'ההוצאה אושרה', key: 'br' });
            this.fetchArchivedItems(this.selectedBusinessNumber());
          },
          error: (err) => this.messageService.add({
            severity: 'error',
            summary: 'האישור נכשל',
            detail: err?.error?.message ?? 'לא ניתן לאשר את התנועה כהוצאה',
            key: 'br',
          }),
        }),
      });
      return;
    }
    if ((doc as any).itemType === 'EXPENSE') {
      this.confirmationService.confirm({
        header: 'אישור הוצאה',
        message: 'לאשר את ההוצאה ולרשום אותה בספרים?',
        icon: 'pi pi-check-circle',
        acceptLabel: 'אשר',
        rejectLabel: 'ביטול',
        accept: () => this.expenseDataService.approvePendingExpense(id).subscribe({
          next: () => {
            this.messageService.add({ severity: 'success', summary: 'ההוצאה אושרה', key: 'br' });
            this.fetchArchivedItems(this.selectedBusinessNumber());
          },
          error: (err) => this.messageService.add({
            severity: 'error',
            summary: 'האישור נכשל',
            detail: err?.error?.message ?? 'לא ניתן לאשר את ההוצאה',
            key: 'br',
          }),
        }),
      });
      return;
    }
    this.approvalDialogItem.set(doc as unknown as ArchivedItem);
  }

  onEditPendingExpense(row: IRowDataTable): void {
    const id = Number(row.id ?? 0);
    if (!id) return;
    this.authService.setActiveBusinessNumber(this.selectedBusinessNumber());
    this.expenseDataService.getExpenseById(id).subscribe({
      next: (expense) => {
        const ref = this.dialogService.open(MannualExpenseComponent, {
          header: 'עריכת הוצאה לפני אישור',
          width: '480px',
          style: { maxWidth: '95vw' },
          rtl: true,
          modal: true,
          focusOnShow: false,
          data: {
            editMode: true,
            expense: {
              ...expense,
              taxPercent: Number(expense.taxPercentSnapshot) || 0,
              vatPercent: Number(expense.vatPercentSnapshot) || 0,
              isEquipment: !!expense.isEquipmentSnapshot,
              reductionPercent: Number(expense.reductionPercentSnapshot) || 0,
              reportScopeRaw: expense.reportScope,
            },
          },
        });
        ref.onClose.subscribe((result) => {
          if (result != null) this.fetchArchivedItems(this.selectedBusinessNumber());
        });
      },
      error: () => this.messageService.add({ severity: 'error', summary: 'טעינת ההוצאה נכשלה', key: 'br' }),
    });
  }

  closeApprovalDialog(): void {
    this.approvalDialogItem.set(null);
  }

  onExpenseApproved(): void {
    this.approvalDialogItem.set(null);
    this.fetchArchivedItems(this.selectedBusinessNumber());
  }

  openClassificationDialog(item: ArchivedItem): void {
    this.classificationDialogItem.set(item);
    this.rejectionReasonEditorVisible.set(false);
    this.rejectionReasonDraft.set(item.rejectionReason?.trim() ?? '');
  }

  closeClassificationDialog(): void {
    this.classificationDialogItem.set(null);
    this.rejectionReasonEditorVisible.set(false);
    this.rejectionReasonDraft.set('');
  }

  isCurrentClassification(classification: ArchiveDocumentClassification): boolean {
    return this.classificationDialogItem()?.status === classification;
  }

  beginRejectDocument(): void {
    this.rejectionReasonEditorVisible.set(true);
  }

  cancelRejectDocument(): void {
    this.rejectionReasonEditorVisible.set(false);
  }

  saveRejectedDocument(): void {
    this.reclassifyDocument('REJECTED', this.rejectionReasonDraft().trim() || null);
  }

  reclassifyDocument(
    classification: ArchiveDocumentClassification,
    rejectionReason?: string | null,
  ): void {
    const item = this.classificationDialogItem();
    if (!item?.canReclassify) return;
    if (classification !== 'REJECTED' && this.isCurrentClassification(classification)) return;
    this.classificationDialogItem.set(null);
    this.rejectionReasonEditorVisible.set(false);
    this.isLoadingDataTable.set(true);
    this.driveDocsService.reclassifyArchivedDocument(item.id, classification, rejectionReason)
      .pipe(
        catchError(err => {
          console.error('Document reclassification failed', err);
          this.messageService.add({
            severity: 'error', summary: 'שגיאה',
            detail: err?.error?.message ?? 'שינוי סיווג המסמך נכשל', life: 4000, key: 'br',
          });
          return of(null);
        }),
        finalize(() => this.isLoadingDataTable.set(false)),
      )
      .subscribe(result => {
        if (!result) return;
        this.fetchArchivedItems(this.selectedBusinessNumber());
        this.messageService.add({
          severity: 'success', summary: 'סיווג המסמך עודכן',
          detail: 'המסמך נשאר בארכיון תחת הסיווג החדש', life: 3000, key: 'br',
        });
      });
  }

  onPreviewClicked(doc: IRowDataTable): void {
    const driveFileId = (doc as any).driveFileId;
    if (!driveFileId) return;
    window.open(`https://drive.google.com/file/d/${driveFileId}/view`, '_blank');
  }

  onDeleteClicked(doc: IRowDataTable): void {
    const documentId = Number(doc.id ?? 0);
    if (!documentId || (doc as any).itemType !== 'DOCUMENT' || (doc as any).status === 'APPROVED') return;

    this.confirmationService.confirm({
      header: 'מחיקת מסמך',
      message: 'האם אתה בטוח שאתה מעוניין למחוק את המסמך? הקובץ יישמר וניתן יהיה למצוא אותו בסינון לפי סטטוס נמחק.',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'מחק',
      rejectLabel: 'ביטול',
      acceptButtonStyleClass: 'p-button-danger',
      accept: () => this.deleteArchivedDocument(documentId),
    });
  }

  private deleteArchivedDocument(documentId: number): void {
    this.isLoadingDataTable.set(true);
    this.driveDocsService.deleteArchivedDocument(documentId)
      .pipe(
        catchError(err => {
          console.error('Error deleting archived document:', err);
          this.isLoadingDataTable.set(false);
          this.messageService.add({
            severity: 'error',
            summary: 'שגיאה',
            detail: 'מחיקת המסמך נכשלה',
            life: 3000,
            key: 'br',
          });
          return of(null);
        }),
      )
      .subscribe(result => {
        if (!result) return;
        // Refetch so the soft-deleted row disappears from the default view
        // and remains available through the DELETED status filter.
        this.fetchArchivedItems(this.selectedBusinessNumber());
        this.messageService.add({
          severity: 'success',
          summary: 'המסמך נמחק מהארכיון',
          detail: 'הקובץ נשמר וניתן לצפות בו דרך סינון מסמכים שנמחקו',
          life: 3000,
          key: 'br',
        });
      });
  }

  onRestoreClicked(doc: IRowDataTable): void {
    const documentId = Number(doc.id ?? 0);
    if (!documentId || (doc as any).itemType !== 'DOCUMENT') return;

    this.isLoadingDataTable.set(true);
    this.driveDocsService.restoreArchivedDocument(documentId)
      .pipe(
        catchError(err => {
          console.error('Error restoring archived document:', err);
          this.isLoadingDataTable.set(false);
          this.messageService.add({
            severity: 'error',
            summary: 'שגיאה',
            detail: 'שחזור המסמך נכשל',
            life: 3000,
            key: 'br',
          });
          return of(null);
        }),
      )
      .subscribe(result => {
        if (!result) return;
        this.fetchArchivedItems(this.selectedBusinessNumber());
        this.messageService.add({
          severity: 'success',
          summary: 'המסמך שוחזר',
          detail: 'המסמך חזר לסטטוס שהיה לו לפני המחיקה',
          life: 3000,
          key: 'br',
        });
      });
  }
}
