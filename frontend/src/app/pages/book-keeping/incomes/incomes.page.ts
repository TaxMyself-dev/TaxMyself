import { allocationFeedback, allocationError, draftFeedback } from 'src/app/services/allocation-feedback';
import { israeliIdValidator } from 'src/app/shared/israeli-id';
import type { RecipientCorrection, ShaamAllocationStatus } from 'src/app/services/shaam.service';
import { IGenericTableAction } from 'src/app/components/generic-table/table-actions';
import { Component, OnInit, signal, inject, ViewChild, TemplateRef } from '@angular/core';
import { EMPTY, forkJoin, of, throwError } from 'rxjs';
import { catchError, finalize, map, switchMap, take } from 'rxjs/operators';
import { DocumentsService } from 'src/app/services/documents.service';
import { DateService } from 'src/app/services/date.service';
import { GenericService } from 'src/app/services/generic.service';
import { IColumnDataTable, IMobileCardConfig, IRowDataTable, IUserData } from 'src/app/shared/interface';
import {
  BusinessStatus,
  BusinessType,
  DocumentsTableColumns,
  DocumentsTableHebrewColumns,
  FormTypes,
  ReportingPeriodType,
  isExemptBusinessType,
} from 'src/app/shared/enums';
import { AuthService } from 'src/app/services/auth.service';
import { FilesService } from 'src/app/services/files.service';
import { DocTypeDisplayName, DocumentType } from '../../doc-create/doc-cerate.enum';
import { FilterField } from 'src/app/components/filter-tab/filter-fields-model.component';
import { FormBuilder, FormGroup, Validators } from '@angular/forms';
import { ConfirmationService, MessageService } from 'primeng/api';
import { Router } from '@angular/router';
import { ButtonColor, ButtonSize } from 'src/app/components/button/button.enum';
import { DialogService } from 'primeng/dynamicdialog';
import { DocSuccessDialogComponent } from 'src/app/components/create-doc-success-dialog/create-doc-success-dialog.component';
import {
  SHAAM_TSANDBOX_BUSINESS_NOT_ALLOWED,
  ShaamService, AllocationDraft, incompleteNotice,
} from 'src/app/services/shaam.service';

// Israeli Tax Authority page where the user manually requests an allocation number.
const TAX_AUTHORITY_ALLOCATION_URL = 'https://www.gov.il/he/service/request-assignment-number-for-tax-invoice';

const PENDING_ALLOCATION_STATUS = 'PENDING_ALLOCATION';

@Component({
  selector: 'app-incomes',
  templateUrl: './incomes.page.html',
  styleUrls: ['./incomes.page.scss', '../../../shared/shared-styling.scss'],
  standalone: false
})
export class IncomesPage implements OnInit {

  // ===========================
  // Inject services
  // ===========================
  private gs = inject(GenericService);
  private authService = inject(AuthService);
  private documentsService = inject(DocumentsService);
  private filesService = inject(FilesService);
  private confirmationService = inject(ConfirmationService);
  private messageService = inject(MessageService);
  private fb = inject(FormBuilder);
  private router = inject(Router);
  private dialogService = inject(DialogService);
  private shaamService = inject(ShaamService);

  private readonly dates = inject(DateService);
  readonly selectedDraft = signal<AllocationDraft | null>(null);
  readonly issuedLoadFailed = signal(false);
  readonly draftAction = signal<number | null>(null);
  readonly draftLoadFailed = signal(false);
  readonly draftFeedback = draftFeedback;
  readonly receiptType = DocumentType.TAX_INVOICE_RECEIPT;
  private draftRequest = 0;

  // Only the server's allocation queue can add an unnumbered row to this view.
  private allocationRows(drafts: AllocationDraft[], business: string, start?: string, end?: string, type?: string) {
    const from = start && this.dates.toIsoDate(start);
    const until = end && this.dates.toIsoDate(end);
    return drafts.filter(draft => {
      if (draft.businessNumber !== business || !draft.allocation?.state ||
          (draft.docType !== DocumentType.TAX_INVOICE && draft.docType !== this.receiptType) ||
          (type && draft.docType !== type)) return false;
      const day = this.dates.toIsoDate(draft.docDate);
      return (!from || day >= from) && (!until || day <= until);
    }).map(draft => ({
      id: 'allocation-' + draft.draftId,
      allocationDraft: draft,
      docType: DocTypeDisplayName[draft.docType as DocumentType],
      docDate: draft.docDate,
      docNumber: '—',
      recipientName: draft.recipientName,
      sumAftDisWithVAT: this.gs.addComma(draft.amount),
      docStatus: draft.allocation.state === 'APPROVED'
        ? 'הקצאה התקבלה · השלמת הפקה' : 'ממתין להשלמת הפקה',
    }));
  }

  editIncomplete(row: AllocationDraft) {
    if (!row.editable || this.draftAction()) return;
    this.router.navigate(['/doc-create'], {queryParams: {draftId: row.draftId, businessNumber: row.businessNumber}});
  }

  continueManual(row: AllocationDraft) {
    this.pendingFinalizeRow.set({...row.manual, allocationDraft: row} as any);
    this.allocationInputValue = '';
    this.manualAllocationItemDescription.set(row.manual?.['description'] ?? '');
    this.showAllocationInputDialog.set(true);
  }

  withoutAllocation(row: AllocationDraft) {
    if (!row.editable || this.draftAction()) return;
    this.confirmationService.confirm({
      header: 'הפקה ללא מספר הקצאה',
      message: 'המסמך יופק סופית ויירשם בספרים. אם נדרשת הקצאה, הלקוח לא יוכל לנכות מס תשומות ללא מספר תקף. לאחר ההפקה לא ניתן יהיה לערוך את המסמך.',
      acceptLabel: 'הפק ללא מספר הקצאה', rejectLabel: 'חזרה',
      accept: () => this.completeDraft(row, 'without'),
    });
  }

  completeDraft(row: AllocationDraft, action: 'request' | 'approved' | 'manual' | 'without', number?: string) {
    if (this.draftAction() || row.businessNumber !== this.selectedBusinessNumber()) return;
    if ((action === 'request' || action === 'without') && !row.editable) return;
    if (action === 'approved' && row.allocation.state !== 'APPROVED') return;
    if (action === 'manual' && !row.manual) return;
    this.draftAction.set(row.draftId);
    this.shaamService.handleDraft(row, action, number).pipe(take(1),
      finalize(() => {
        this.draftAction.set(null);
        if (row.businessNumber === this.selectedBusinessNumber())
          this.fetchDocuments(row.businessNumber, this.startDate, this.endDate, this.form?.value?.docType);
      })).subscribe({
      next: result => {
        if (row.businessNumber !== this.selectedBusinessNumber()) return;
        if (result?.success && result.docNumber) {
          this.dialogService.open(DocSuccessDialogComponent, {header: '', width: '400px', rtl: true,
            data: {docNumber: result.docNumber, file: result.file, copyFile: result.copyFile, recipientName: row.recipientName,
              docType: DocTypeDisplayName[row.docType as DocumentType]}});
        } else this.messageService.add({severity: 'warn', summary: incompleteNotice,
          detail: allocationFeedback(result?.allocation), life: 12000});
      },
      error: err => {
        if (row.businessNumber !== this.selectedBusinessNumber()) return;
        this.messageService.add({severity: 'warn', summary: 'יש לבדוק את מצב ההפקה',
          detail: err?.error?.code === 'ALLOCATION_SERIES_HELD' ? err.error.message :
            action === 'manual' ? 'בדקו את מספר ההקצאה ואת מצב המסמך ברשימה.' : allocationError(err), life: 12000});
      },
    });
  }

  // For the allocation-number entry dialog
  readonly buttonSize = ButtonSize;
  readonly buttonColor = ButtonColor;
  showAllocationMethodDialog = signal<boolean>(false);
  showAllocationInputDialog = signal<boolean>(false);
  manualAllocationDetailsLoading = signal<boolean>(false);
  manualAllocationDetailsError = signal<boolean>(false);
  manualAllocationItemDescription = signal<string>('');
  allocationInputValue = '';
  // Exposed as a signal so the dialog template can show the doc's details
  // (recipient id, sum before VAT, date, doc #/type) — they're what the user
  // needs to paste into the Tax Authority site to fetch the allocation #.
  pendingFinalizeRow = signal<IRowDataTable | null>(null);

  // ===========================
  // Global state
  // ===========================
  userData!: IUserData;

  // Business related
  selectedBusinessNumber = signal<string>("");
  selectedBusinessName = signal<string>("");
  BusinessStatus = BusinessStatus;
  businessStatus: BusinessStatus = BusinessStatus.SINGLE_BUSINESS;
  businessOptions = this.gs.businessSelectItems;

  startDate!: string;
  endDate!: string;

  isLoadingDataTable = signal<boolean>(false);
  myDocuments: any;
  fileActions = signal<IGenericTableAction[]>([]);

  @ViewChild('statusCell', { static: true }) statusCell!: TemplateRef<any>;
  readonly correctionForm = this.fb.nonNullable.group({
    recipientId: ['', [Validators.required, israeliIdValidator]],
    recipientName: ['', [Validators.maxLength(255), Validators.pattern(/^[^<>\x00-\x1f]+$/)]],
  });
  readonly correcting = signal(false);
  readonly allocationFeedback = allocationFeedback;
  readonly allocationStatus = signal<ShaamAllocationStatus | null | undefined>(undefined);

  mobileCardConfig: IMobileCardConfig = {
    useCellTemplates: true,
    primaryFields: [DocumentsTableColumns.DOC_TYPE],
    highlightedField: DocumentsTableColumns.DOC_SUM,
    dateField: DocumentsTableColumns.DOC_DATE,
    summaryFields: [DocumentsTableColumns.DOC_NUMBER, DocumentsTableColumns.RECIPIENT_NAME, DocumentsTableColumns.DOC_STATUS],
    hiddenFields: [],
  };


  // ===========================
  // Table config
  // ===========================
  documentsTableFields: IColumnDataTable<DocumentsTableColumns, DocumentsTableHebrewColumns>[] = [
    { name: DocumentsTableColumns.DOC_DATE, value: DocumentsTableHebrewColumns.docDate, type: FormTypes.DATE },
    { name: DocumentsTableColumns.DOC_TYPE, value: DocumentsTableHebrewColumns.docType, type: FormTypes.TEXT },
    { name: DocumentsTableColumns.DOC_NUMBER, value: DocumentsTableHebrewColumns.docNumber, type: FormTypes.TEXT },
    { name: DocumentsTableColumns.PARENT_DOC, value: DocumentsTableHebrewColumns.parentDoc, type: FormTypes.TEXT },
    { name: DocumentsTableColumns.RECIPIENT_NAME, value: DocumentsTableHebrewColumns.recipientName, type: FormTypes.TEXT },
    { name: DocumentsTableColumns.DOC_SUM, value: DocumentsTableHebrewColumns.sumAftDisWithVAT, type: FormTypes.NUMBER },
    { name: DocumentsTableColumns.DOC_STATUS, value: DocumentsTableHebrewColumns.docStatus, type: FormTypes.TEXT },
  ];
  readonly documentSearchColumns: string[] = [
    DocumentsTableColumns.DOC_DATE,
    DocumentsTableColumns.DOC_TYPE,
    DocumentsTableColumns.DOC_NUMBER,
    DocumentsTableColumns.PARENT_DOC,
    DocumentsTableColumns.RECIPIENT_NAME,
    DocumentsTableColumns.DOC_SUM,
    DocumentsTableColumns.DOC_STATUS,
  ];
  showMiniMenu = signal(false);
  // Holds the selected row for download
  selectedRowForDownload = signal<IRowDataTable | null>(null);

  // Mapping of original doc → opposite doc type + label
  private oppositeDocMap: Record<string, { docType: DocumentType; label: string }> = {
    'חשבונית מס': { docType: DocumentType.CREDIT_INVOICE, label: 'חשבונית זיכוי' },
    'חשבון עסקה': { docType: DocumentType.RECEIPT, label: 'קבלה' }, // default; overridden by business type
  };

  // Mapping of original doc → opposite doc type + label
  private closeDocMap: Record<string, { docType: DocumentType; label: string }> = {
    'חשבונית מס': { docType: DocumentType.RECEIPT, label: 'קבלה' },
    'חשבון עסקה': { docType: DocumentType.TAX_INVOICE_RECEIPT, label: 'חשבונית מס קבלה' }, // default; overridden by business type
  };

  // ===========================
  // Filter config (used by FilterTab)
  // ===========================
  form: FormGroup = this.fb.group({});
  filterConfig: FilterField[] = [];


  // ===========================
  // Init
  // ===========================
  async ngOnInit() {
    this.documentsTableFields.find(column => column.name === DocumentsTableColumns.DOC_STATUS)!.cellTemplate = this.statusCell;

    this.setFileActions();

    this.userData = this.authService.getUserDataFromLocalStorage();
    this.businessStatus = this.userData.businessStatus;
    const businesses = this.gs.businesses();
    const requested = this.router.parseUrl?.(this.router.url)?.queryParams?.['businessNumber'];
    const selected = businesses.find(b => b.businessNumber === requested) ?? businesses[0];
    this.selectedBusinessNumber.set(selected.businessNumber);
    this.selectedBusinessName.set(selected.businessName);

    // Create the form with essential controls early
    this.form = this.fb.group({
      businessNumber: [this.selectedBusinessNumber()],
    });

    this.form.get('businessNumber')?.valueChanges.subscribe(businessNumber => {
      if (!businessNumber) return;

      const business = this.gs.businesses().find(
        b => b.businessNumber === businessNumber
      );

      this.selectedBusinessNumber.set(business?.businessNumber ?? '');
      this.selectedBusinessName.set(business?.businessName ?? '');

      console.log("Change: business number is ", this.selectedBusinessNumber());
      

      // Auto-fetch only when business changes
      this.fetchDocuments(this.selectedBusinessNumber());
    });

    const currentYear = new Date().getFullYear();

    this.filterConfig = [
      {
        type: 'select',
        controlName: 'businessNumber',
        label: 'בחר עסק',
        required: true,
        options: this.gs.businessSelectItems,
        defaultValue: this.selectedBusinessNumber()
      },
      {
        type: 'period',
        controlName: 'period',
        required: true,
        allowedPeriodModes: [ReportingPeriodType.MONTHLY, ReportingPeriodType.BIMONTHLY, ReportingPeriodType.ANNUAL, ReportingPeriodType.DATE_RANGE],
        periodDefaults: this.gs.getDefaultPeriodConfig({ year: currentYear })
      },
      {
        type: 'select',
        controlName: 'docType',
        label: 'סוג מסמך',
        // Derived from the enum so every issued document type is filterable —
        // the hardcoded subset omitted חשבונית מס קבלה / חשבון עסקה, which made
        // the filter return nothing for documents of those (very common) types.
        options: Object.values(DocumentType).map((t) => ({
          name: DocTypeDisplayName[t] ?? t,
          value: t,
        }))
      }
    ];

    // 5️⃣ Fetch initial data
    this.fetchDocuments(this.selectedBusinessNumber());

    // 6️⃣ If we got here from the doc-create "Get from tax authority" flow,
    // auto-open the allocation-input dialog populated with the just-saved
    // doc's details. (Snapshot is passed via navigation state.)
    const nav = this.router.getCurrentNavigation();
    const fromHistory = (history.state ?? {}) as { autoOpenAllocationFor?: any };
    const autoOpenRow = nav?.extras?.state?.['autoOpenAllocationFor'] ?? fromHistory.autoOpenAllocationFor;
    if (autoOpenRow) {
      this.pendingFinalizeRow.set(autoOpenRow as IRowDataTable);
      this.manualAllocationItemDescription.set(autoOpenRow.description ?? '');
      this.allocationInputValue = '';
      this.showAllocationInputDialog.set(true);
      // Clear it so a normal refresh of this page doesn't reopen the dialog.
      if (history.replaceState) {
        const { autoOpenAllocationFor, ...rest } = history.state ?? {};
        history.replaceState(rest, '');
      }
    }
  }

  // Exposed to the template for the "Open Tax Authority site" link.
  readonly taxAuthorityUrl = TAX_AUTHORITY_ALLOCATION_URL;


  // ===========================
  // Handle filter submit
  // ===========================
  onSubmit(formValues: any): void {
    const effectiveBusiness = this.gs.getEffectiveBusinessNumber(this.form, formValues.businessNumber, this.userData);
    const { startDate, endDate } = this.gs.getPeriodDatesFromForm(this.form);

    this.selectedBusinessNumber.set(effectiveBusiness);
    this.startDate = startDate;
    this.endDate = endDate;
    this.fetchDocuments(effectiveBusiness, startDate, endDate, formValues.docType);
  }


  // ===========================
  // Fetch documents from server
  // ===========================
  fetchDocuments(
    businessNumber: string,
    startDate?: string,
    endDate?: string,
    docType?: string
  ): void {

    const request = ++this.draftRequest;
    this.selectedDraft.set(null);
    this.draftLoadFailed.set(false);
    this.issuedLoadFailed.set(false);
    this.isLoadingDataTable.set(true);

    const pending = businessNumber ? this.shaamService.allocationDrafts(businessNumber).pipe(
      map(drafts => this.allocationRows(drafts, businessNumber, startDate, endDate, docType)),
      catchError(() => {
        if (request === this.draftRequest) this.draftLoadFailed.set(true);
        return of([]);
      }),
    ) : of([]);

    const issued = this.documentsService
  .getDocuments(businessNumber, startDate, endDate, docType)
  .pipe(
    map((rows: any[]) => {
      return rows.map(row => {
        // Format parent document: type + number (if exists)
        // Use HTML with <br> for multi-line display
        let parentDoc = '';
        if (row.parentDocType && row.parentDocNumber) {
          const parentDocTypeName = DocTypeDisplayName[row.parentDocType] ?? row.parentDocType;
          parentDoc = `${parentDocTypeName}<br>${row.parentDocNumber}`;
        }
        
        // Format sum: add "ש"ח" and handle negative sign on the right for RTL
        // The column name is 'sumAftDisWithVAT' (from DocumentsTableColumns.DOC_SUM)
        const sumValue = row.sumAftDisWithVAT as number;
        const isNegative = sumValue < 0;
        const absValue = Math.abs(sumValue);
        const formattedSum = this.gs.addComma(absValue);
        // For negative numbers in RTL: put minus on the right, e.g., "123- ש"ח"
        const sumWithCurrency = isNegative 
          ? `${formattedSum}-`
          : `${formattedSum}`;
        
        const rawStatus = row.docStatus?.toUpperCase();
        let statusLabel = '';
        if (rawStatus === 'OPEN') statusLabel = 'פתוח';
        else if (rawStatus === 'CLOSE') statusLabel = 'סגור';
        else if (rawStatus === PENDING_ALLOCATION_STATUS) statusLabel = '⚠️ ממתין למספר הקצאה';

        return {
        ...row,
        sumAftDisWithVAT: sumWithCurrency, // Update the field that matches the column name
        docType: DocTypeDisplayName[row.docType] ?? row.docType,
        docTypeOriginal: row.docType, // raw enum, preserved for action handlers
        docStatus: statusLabel,
          docStatusOriginal: row.docStatus, // Keep original value for conditional checks
          parentDoc: parentDoc, // Add parent doc formatted string with HTML
        };
      });
    }),
    catchError(() => {
      if (request === this.draftRequest) this.issuedLoadFailed.set(true);
      return of([]);
    }),
  );

    this.myDocuments = forkJoin({ pending, issued }).pipe(
      map(rows => [...rows.pending, ...rows.issued]),
      finalize(() => {
        if (request === this.draftRequest) this.isLoadingDataTable.set(false);
      }),
    );
  }


  private setFileActions(): void {
    const isTaxInvoiceType = (row: IRowDataTable) => {
      const rawType = (row as any)?.docTypeOriginal ?? (row as any)?.docType;
      return rawType === DocumentType.TAX_INVOICE
          || rawType === DocumentType.TAX_INVOICE_RECEIPT;
    };

    const isPending = (row: IRowDataTable) => {
      const rawStatus = (row as any)?.docStatusOriginal ?? (row as any)?.docStatus;
      return rawStatus === PENDING_ALLOCATION_STATUS;
    };

    // Automatic allocation is resumed only for the persisted, locked pending
    // invoice. Already-issued invoices need a separate correction flow.
    const needsAllocationNumber = (row: IRowDataTable) => {
      return isTaxInvoiceType(row) && isPending(row);
    };

    // "Issue without allocation #" only makes sense while the doc is still
    // pending — once it's already issued (OPEN/CLOSE), this action is a no-op.
    const canFinalizeWithoutAllocation = (row: IRowDataTable) =>
      isTaxInvoiceType(row) && isPending(row);

    // Pending allocation actions precede stored-file document actions in every layout.
    this.fileActions.set([
      // ── Pending-allocation actions (visible only when the doc is awaiting
      // a decision about its allocation number). ──
      {
        name: 'get-allocation-from-tax',
        desktopDisplay: 'icon',
        icon: 'pi pi-refresh',
        title: 'הפק מספר הקצאה',
        showWhen: needsAllocationNumber,
        action: (_event: any, row: IRowDataTable) => this.openAllocationMethodDialog(row),
      },
      {
        name: 'finalize-no-allocation',
        desktopDisplay: 'icon',
        icon: 'pi pi-check',
        title: 'הפק ללא מספר הקצאה',
        showWhen: canFinalizeWithoutAllocation,
        action: (_event: any, row: IRowDataTable) => this.finalizeWithoutAllocation(row),
      },
      {
        name: 'preview',
        desktopDisplay: 'icon',
        fileRequirement: 'stored',
        icon: 'pi pi-eye',
        title: 'צפה בקובץ',
        action: (event: any, row: IRowDataTable) => {
          this.onPreviewFileClicked(row);
        }
      },
      {
        name: 'download',
        desktopDisplay: 'icon',
        fileRequirement: 'stored',
        icon: 'pi pi-download',
        title: 'הורד קובץ',
        action: (event: any, row: IRowDataTable) => {
          this.openDownloadMenu(row);
        }
      },
      {
        name: 'cancel',
        desktopDisplay: 'icon',
        fileRequirement: 'stored',
        icon: 'pi pi-times',
        title: 'ביטול',
        action: (event: any, row: IRowDataTable) => {
          this.cancelDoc(row);
        }
      },
      {
        name: 'close',
        desktopDisplay: 'icon',
        fileRequirement: 'stored',
        showWhen: (row) => String(row['docStatusOriginal'] ?? row['docStatus'] ?? '').toUpperCase() !== 'CLOSE',
        icon: 'pi pi-lock',
        title: 'הפק מסמך נגדי',
        action: (event: any, row: IRowDataTable) => {
          this.closeDoc(row);
        }
      },

    ]);
  }


  // -----------------------------------------------------
  // Allocation-number finalize handlers
  // -----------------------------------------------------

  /** Resolve the raw DocumentType enum from a row (handles Hebrew-display case). */
  private resolveDocType(row: IRowDataTable): DocumentType | null {
    const preserved = (row as any).docTypeOriginal;
    if (preserved && Object.values(DocumentType).includes(preserved)) {
      return preserved as DocumentType;
    }
    const hebrewDocType = row.docType as string;
    if (Object.values(DocumentType).includes(hebrewDocType as DocumentType)) {
      return hebrewDocType as DocumentType;
    }
    const entry = Object.entries(DocTypeDisplayName).find(([, name]) => name === hebrewDocType);
    return entry ? (entry[0] as DocumentType) : null;
  }

  /**
   * Opens the Tax Authority allocation-request page in a new tab and, in the
   * same step, surfaces the input dialog so the user can paste the number
   * back into our app once they have it.
   */
  getAllocationFromTaxAuthority(row: IRowDataTable): void {
    // Don't redirect to the Tax Authority automatically — the dialog opens
    // with a clickable link the user follows on their own pace.
    this.pendingFinalizeRow.set(row);
    this.allocationInputValue = '';
    this.manualAllocationDetailsError.set(false);
    this.manualAllocationItemDescription.set(
      String((row as any).docDescription ?? '').trim(),
    );
    this.showAllocationInputDialog.set(true);

    const businessNumber = ((row as any).issuerBusinessNumber as string) || this.selectedBusinessNumber();
    const docNumber = ((row as any).docNumber ?? (row as any).doc_number)?.toString();
    if (!businessNumber || !docNumber) return;

    this.manualAllocationDetailsLoading.set(true);
    this.documentsService.getDocLines(businessNumber, docNumber).pipe(
      take(1),
      catchError((error) => {
        console.error('Failed to load manual-allocation document lines', error);
        this.manualAllocationDetailsError.set(true);
        return of([]);
      }),
      finalize(() => this.manualAllocationDetailsLoading.set(false)),
    ).subscribe((lines) => {
      const descriptions = (lines ?? [])
        .map((line: any) => String(line?.description ?? '').trim())
        .filter((description: string) => !!description);
      if (descriptions.length) {
        this.manualAllocationItemDescription.set(descriptions.join(' | '));
      }
    });
  }

  openAllocationMethodDialog(row: IRowDataTable): void {
    const docNumber = ((row as any).docNumber ?? (row as any).doc_number)?.toString();
    if (!docNumber) {
      this.messageService.add({ severity: 'error', summary: 'שגיאה', detail: 'לא ניתן לזהות את מספר המסמך', life: 4000, key: 'br' });
      return;
    }

    this.pendingFinalizeRow.set(row);
    this.allocationInputValue = '';
    this.showAllocationMethodDialog.set(true);
    this.correcting.set(false);
    this.correctionForm.reset();
    this.allocationStatus.set(undefined);
    const type = this.resolveDocType(row);
    const business = (row as any).issuerBusinessNumber || this.selectedBusinessNumber();
    if (!type || !business) {
      this.allocationStatus.set(null);
      return;
    }
    this.shaamService.getInvoiceAllocationStatus(business, docNumber, type).pipe(
      take(1), catchError(() => of(null)),
    ).subscribe(status => {
      if (this.pendingFinalizeRow() !== row) return;
      this.allocationStatus.set(status ? {
        ...status, history: status.history?.filter(attempt => attempt.requestId !== status.requestId),
      } : null);
    });
  }

  cancelAllocationMethodDialog(): void {
    this.showAllocationMethodDialog.set(false);
    // PrimeNG emits onHide when the method dialog is closed programmatically.
    // During the manual transition the input dialog already owns this row, so
    // clearing it here would hide all of the document details in that dialog.
    if (this.showAllocationInputDialog()) return;
    this.pendingFinalizeRow.set(null);
  }

  chooseManualAllocation(): void {
    const row = this.pendingFinalizeRow();
    if (!row) return;
    this.showAllocationMethodDialog.set(false);
    this.getAllocationFromTaxAuthority(row);
  }

  confirmRecipientCorrection(): void {
    const row = this.pendingFinalizeRow();
    const status = this.allocationStatus();
    if (!row || !status?.canCorrectRecipient || !status.requestId || this.correctionForm.invalid) return;
    const { recipientId, recipientName } = this.correctionForm.getRawValue();
    const correction: RecipientCorrection = {
      recipientId, recipientName: recipientName.trim() || undefined,
      rejectedRequestId: status.requestId, confirmed: true,
    };
    this.confirmationService.confirm({
      header: 'אישור תיקון ושליחה מחדש',
      message: 'בדקתי באתר רשות המסים שהבקשה נדחתה בגלל פרטי המקבל ושאין מספר הקצאה. המסמך טרם נמסר ולא דווח. התיקון יישמר במסמך הקיים גם אם הבקשה תידחה שוב.',
      acceptLabel: 'אישור ושליחה לשע״מ', rejectLabel: 'חזרה', rejectVisible: true,
      accept: () => {
        if (this.pendingFinalizeRow() !== row || this.allocationStatus() !== status || !this.correcting()) return;
        this.correcting.set(false);
        this.correctionForm.reset();
        this.showAllocationMethodDialog.set(false);
        this.resumeAutomaticAllocation(row, correction);
      },
    });
  }

  chooseAutomaticAllocation(): void {
    const row = this.pendingFinalizeRow();
    if (!row) return;

    const businessNumber = ((row as any).issuerBusinessNumber as string) || this.selectedBusinessNumber();
    if (!businessNumber) {
      this.messageService.add({ severity: 'error', summary: 'שגיאה', detail: 'לא ניתן לזהות את העסק', life: 4000, key: 'br' });
      return;
    }

    this.showAllocationMethodDialog.set(false);
    this.shaamService.getConnectionStatus(businessNumber).pipe(take(1)).subscribe({
      next: (connection) => {
        if (connection?.connected) {
          this.resumeAutomaticAllocation(row);
          return;
        }
        this.offerShaamConnection();
      },
      error: (error) => {
        const sandboxBlocked = error?.error?.code === SHAAM_TSANDBOX_BUSINESS_NOT_ALLOWED;
        this.messageService.add({
          severity: 'error',
          summary: sandboxBlocked ? 'עסק זה אינו מורשה לבדיקת שע״מ' : 'לא ניתן לבדוק את החיבור לשע״מ',
          detail: sandboxBlocked
            ? 'בסביבת הבדיקות ניתן לבקש מספר הקצאה רק דרך עסק הדמו הייעודי של שע״מ.'
            : 'בדיקת החיבור נכשלה. נסה שוב מאוחר יותר או עבור להגדרות החיבור.',
          life: 7000,
          key: 'br',
        });
      },
    });
  }

  private offerShaamConnection(): void {
    this.confirmationService.confirm({
      header: 'נדרש חיבור לרשות המסים',
      message: 'לא קיים חיבור פעיל לשירות מספרי ההקצאה. ניתן להתחבר דרך מסך ההגדרות.',
      icon: 'pi pi-info-circle',
      acceptLabel: 'מעבר לחיבור',
      rejectLabel: 'ביטול',
      rejectVisible: true,
      accept: () => this.router.navigate(['/settings'], { queryParams: { tab: 'permissions' } }),
    });
  }

  private resumeAutomaticAllocation(row: IRowDataTable, correction?: RecipientCorrection): void {
    const businessNumber = ((row as any).issuerBusinessNumber as string) || this.selectedBusinessNumber();
    const docNumber = ((row as any).docNumber ?? (row as any).doc_number)?.toString();
    const docType = this.resolveDocType(row);
    if (!businessNumber || !docNumber || !docType) {
      this.messageService.add({ severity: 'error', summary: 'שגיאה', detail: 'לא ניתן לזהות את המסמך', life: 4000, key: 'br' });
      return;
    }

    this.gs.getLoader().subscribe();
    this.gs.updateLoaderMessage('בודק ומפיק מספר הקצאה, אנא המתן...');

    this.shaamService.getInvoiceAllocationStatus(businessNumber, docNumber, docType).pipe(
      switchMap((status) => {
        if (correction) {
          if (status.canCorrectRecipient && status.requestId === correction.rejectedRequestId) {
            return this.shaamService.requestInvoiceAllocation(businessNumber, docNumber, docType, correction);
          }
          return throwError(() => ({ status: 409, error: { allocation: status } }));
        }
        if (status.canRequest || status.canFinalizeLocally) {
          return this.shaamService.requestInvoiceAllocation(businessNumber, docNumber, docType);
        }
        return throwError(() => ({ status: 409, error: { allocation: status } }));
      }),
      take(1),
      finalize(() => this.gs.dismissLoader()),
      catchError((error) => {
        this.messageService.add({
          severity: 'error',
          summary: 'ההקצאה לא הושלמה',
          detail: allocationError(error),
          life: 15000,
          key: 'br',
        });
        return EMPTY;
      }),
    ).subscribe((response: any) => {
      if (!response?.success || !response?.docNumber) {
        this.messageService.add({
          severity: 'warn',
          summary: 'החשבונית לא אושרה',
          detail: allocationFeedback(response?.allocation),
          life: 6000,
          key: 'br',
        });
        return;
      }
      this.dialogService.open(DocSuccessDialogComponent, {
        header: '',
        width: '400px',
        data: {
          docNumber: response.docNumber,
          file: response.file,
          copyFile: response.copyFile,
          recipientName: row.recipientName,
          docType: (row as any).docType,
        },
      });
      this.fetchDocuments(
        this.selectedBusinessNumber(),
        this.startDate,
        this.endDate,
        this.form?.value?.docType,
      );
    });
  }

  // TODO: re-enable when SHAAM auto-flow is wired up.
  // private requestAllocationAutomatically(row: IRowDataTable): void {
  //   // Will call the SHAAM service to request an allocation number on the
  //   // user's behalf, then call finalizeAllocation with the returned number.
  // }

  cancelAllocationInputDialog(): void {
    this.pendingFinalizeRow.set(null);
    this.allocationInputValue = '';
    this.manualAllocationDetailsLoading.set(false);
    this.manualAllocationDetailsError.set(false);
    this.manualAllocationItemDescription.set('');
    this.showAllocationInputDialog.set(false);
  }

  submitAllocationInputDialog(): void {
    const value = this.allocationInputValue?.trim();
    const row = this.pendingFinalizeRow();
    if (!value || !row) return;
    this.showAllocationInputDialog.set(false);
    if ((row as any).allocationDraft) {
      this.completeDraft((row as any).allocationDraft, 'manual', value);
      return;
    }
    this.callFinalize(row, value);
  }

  finalizeWithoutAllocation(row: IRowDataTable): void {
    const businessNumber = ((row as any).issuerBusinessNumber as string) || this.selectedBusinessNumber();
    const docNumber = ((row as any).docNumber ?? (row as any).doc_number)?.toString();
    const docType = this.resolveDocType(row);
    if (!businessNumber || !docNumber || !docType) return;
    this.shaamService.getInvoiceAllocationStatus(businessNumber, docNumber, docType)
      .pipe(take(1))
      .subscribe({
        next: (status) => {
          if (status.state === 'PROCESSING' || status.requiresAdminResolution) {
            this.messageService.add({
              severity: 'error',
              summary: 'לא ניתן להשלים את המסמך',
              detail: status.requiresAdminResolution
                ? 'תוצאת בקשת ההקצאה אינה ידועה. נדרש בירור מנהל לפני כל פעולה נוספת.'
                : 'בקשת ההקצאה עדיין מתבצעת. יש להמתין.',
              life: 7000,
              key: 'br',
            });
            return;
          }
          this.confirmFinalizeWithoutAllocation(row);
        },
        error: (error) => this.messageService.add({
          severity: 'error', summary: 'שגיאה',
          detail: error?.error?.message || 'לא ניתן לבדוק את מצב בקשת ההקצאה.',
          life: 5000, key: 'br',
        }),
      });
  }

  private confirmFinalizeWithoutAllocation(row: IRowDataTable): void {
    this.confirmationService.confirm({
      message: 'האם אתה בטוח שברצונך להפיק את המסמך ללא מספר הקצאה?<br>הלקוח שלך לא יוכל לקזז את המע״מ.',
      header: 'אישור הפקה ללא מספר הקצאה',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'כן, הפק ללא מספר הקצאה',
      rejectLabel: 'ביטול',
      acceptVisible: true,
      rejectVisible: true,
      // Match the project's design system (BLACK buttons) instead of PrimeNG's
      // default green/danger. `p-button-contrast` is the dark variant in v19.
      acceptButtonStyleClass: 'p-button-contrast',
      rejectButtonStyleClass: 'p-button-contrast',
      accept: () => this.callFinalize(row, null),
    });
  }

  private callFinalize(row: IRowDataTable, allocationNum: string | null): void {
    // Prefer the row's own issuerBusinessNumber when present — it survives
    // navigations (e.g. coming from doc-create with another business
    // selected) better than the page-level selectedBusinessNumber.
    const businessNumber = ((row as any).issuerBusinessNumber as string) || this.selectedBusinessNumber();
    const docNumber = ((row as any).docNumber ?? (row as any).doc_number)?.toString();
    const docType = this.resolveDocType(row);
    if (!businessNumber || !docNumber || !docType) {
      console.error('finalizeAllocation: missing identifiers', { businessNumber, docNumber, docType });
      this.messageService.add({ severity: 'error', summary: 'שגיאה', detail: 'לא ניתן לזהות את המסמך', life: 4000, key: 'br' });
      return;
    }

    // Show the global loader (same UX as the regular create flow).
    this.gs.getLoader().subscribe();
    this.gs.updateLoaderMessage('מפיק את המסמך, אנא המתן...');

    this.documentsService.finalizeAllocation(businessNumber, docNumber, docType, allocationNum)
      .pipe(
        take(1),
        finalize(() => this.gs.dismissLoader()),
        catchError(err => {
          console.error('finalizeAllocation failed', err);
          this.messageService.add({
            severity: 'error',
            summary: 'שגיאה',
            detail: err?.error?.message || 'הפקת המסמך נכשלה. נסה שנית.',
            life: 5000,
            key: 'br',
          });
          return EMPTY;
        }),
      )
      .subscribe((response: any) => {
        this.pendingFinalizeRow.set(null);
        this.allocationInputValue = '';

        // Same success dialog as the regular create flow — gives the user the
        // doc number + download links for the freshly-generated PDFs.
        if (response?.docNumber) {
          this.dialogService.open(DocSuccessDialogComponent, {
            header: '',
            width: '400px',
            data: {
              docNumber: response.docNumber,
              file: response.file,
              copyFile: response.copyFile,
              recipientName: row.recipientName,
              docType: DocTypeDisplayName[response.docType as DocumentType] ?? response.docType,
            },
          });
        }

        this.fetchDocuments(businessNumber, this.startDate, this.endDate);
      });
  }


  // -----------------------------------------------------
  // Called when user clicks the download icon in the table
  // -----------------------------------------------------
  openDownloadMenu(row: IRowDataTable) {
    console.log("🔥 openDownloadMenu fired!", row);
    this.selectedRowForDownload.set(row);
    this.showMiniMenu.set(true);
  }

  // -----------------------------------------------------
  // Original file download
  // -----------------------------------------------------
  downloadOriginal() {
    const row = this.selectedRowForDownload();
    if (!row?.file) {
      console.error("Original file missing on row:", row);
      return;
    }

    this.filesService.downloadFirebaseFile(row.file as string, {
      docType: String(row.docType ?? ''),
      recipientName: String(row.recipientName ?? ''),
    });
    this.showMiniMenu.set(false);
  }

  // -----------------------------------------------------
  // Copy file download
  // -----------------------------------------------------
  downloadCopy() {
    const row = this.selectedRowForDownload();
    if (!row?.copyFile) {
      console.error("Copy file missing on row:", row);
      return;
    }

    this.filesService.downloadFirebaseFile(row.copyFile as string, {
      docType: String(row.docType ?? ''),
      recipientName: String(row.recipientName ?? ''),
    });
    this.showMiniMenu.set(false);
  }


  onPreviewFileClicked(expense: IRowDataTable): void {
    if (!(expense.file === undefined || expense.file === "" || expense.file === null)) {
      this.filesService.previewFile(expense.file as string).subscribe();

    }
    else {
      alert("לא נשמר קובץ עבור הוצאה זו")
    }
  }


  // -----------------------------------------------------
  // Called when user clicks the cancel icon in the table
  // -----------------------------------------------------
  cancelDoc(row: IRowDataTable): void {

    console.log("cancelDoc is called: row.docType is ", row.docType, "type of row.docType is ", typeof row.docType);

    const docType = typeof row.docType === 'string' ? row.docType : String(row.docType ?? '');
    const docStatus = (row as any)?.docStatusOriginal?.toUpperCase();

    switch (docType) {
      case 'חשבון עסקה':
        // Check if document is already closed
        if (docStatus === 'CLOSE') {
          this.confirmationService.confirm({
            message: 'המסמך כבר סגור.',
            header: 'סגירת מסמך',
            icon: 'pi pi-info-circle',
            rejectLabel: 'סגור',
            acceptVisible: false,
          });
          break;
        }
        this.confirmationService.confirm({
          message: 'לא ניתן לבטל מסמך שהופק.<br>האם ברצונך לסמן את המסמך כסגור?',
          header: 'ביטול מסמך',
          icon: 'pi pi-exclamation-triangle',
          acceptLabel: 'כן, סמן כסגור',
          rejectLabel: 'ביטול',
          accept: () => {
            this.updateDocStatusToClose(row);
          },
          reject: () => {
            console.log("User cancelled status update.");
          }
        });
        break;

      case 'קבלה':
        this.confirmationService.confirm({
          message: 'לא ניתן לבטל מסמך שהופק.<br>במידת הצורך, ניתן להפיק קבלה במינוס לצורך תיקון או החזרת תשלום',
          header: 'ביטול מסמך',
          icon: 'pi pi-exclamation-triangle',
          acceptLabel: 'הפק קבלה במינוס',
          rejectLabel: 'ביטול',
          acceptVisible: true,
          accept: () => {
            this.redirectToOppositeDoc(row, DocumentType.RECEIPT, true); // true = isNegativeReceipt
          },
          reject: () => {
            console.log("User cancelled negative receipt creation.");
          }
        });
        break;

      case 'חשבונית מס':
        this.confirmationService.confirm({
          message: 'לא ניתן לבטל מסמך שהופק.<br>במידת הצורך, ניתן להפיק חשבונית זיכוי לצורך תיקון או החזרת תשלום',
          header: 'ביטול מסמך',
          icon: 'pi pi-exclamation-triangle',
          acceptLabel: 'הפק חשבונית זיכוי',
          rejectLabel: 'ביטול',
          acceptVisible: true,
          accept: () => {
            this.redirectToOppositeDoc(row, DocumentType.CREDIT_INVOICE, false);
          },
          reject: () => {
            console.log("User cancelled negative receipt creation.");
          }
        });
        break;

      case 'חשבונית מס קבלה':
        this.confirmationService.confirm({
          message: 'לא ניתן לבטל מסמך שהופק.<br>במידת הצורך, יש להפיק חשבונית זיכוי וקבלה במינוס לצורך תיקון או החזרת תשלום',
          header: 'ביטול מסמך',
          icon: 'pi pi-exclamation-triangle',
          acceptLabel: 'הפק חשבונית זיכוי',
          rejectLabel: 'ביטול',
          acceptVisible: true,
          accept: () => {
            this.redirectToOppositeDoc(row, DocumentType.CREDIT_INVOICE, false);
          },
          reject: () => {
            console.log("User cancelled negative receipt creation.");
          }
        });
        break;

      default:
        console.error(`סוג מסמך לא מזוהה: ${docType}`);
        throw new Error(`סוג מסמך לא מזוהה: ${docType}`);
    }

  }


   // -----------------------------------------------------
  // Called when user clicks the lock icon in the table
  // -----------------------------------------------------
  closeDoc(row: IRowDataTable): void {

    const businessType = this.getSelectedBusinessType();
    const isExempt = isExemptBusinessType(businessType);
    const docType = typeof row.docType === 'string' ? row.docType : String(row.docType ?? '');
    const docStatus = (row as any)?.docStatusOriginal?.toUpperCase();

    // Check if document is already closed
    if (docStatus === 'CLOSE') {
      this.confirmationService.confirm({
        message: 'המסמך כבר סגור.',
        header: 'סגירת מסמך',
        icon: 'pi pi-info-circle',
        rejectLabel: 'סגור',
        acceptVisible: false,
      });
      return;
    }

    switch (docType) {

      case 'חשבון עסקה':
        if (isExempt) {
          this.confirmationService.confirm({
            message: 'האם ברצונך לסגור את המסמך עם קבלה?',
            header: 'סגירת מסמך',
            icon: 'pi pi-exclamation-triangle',
            acceptLabel: 'הפק קבלה',
            rejectLabel: 'ביטול',
            acceptVisible: true,
            rejectVisible: true,
            accept: () => {
              this.redirectToOppositeDoc(row, DocumentType.RECEIPT);
            },
            reject: () => {
              console.log("User cancelled status update.");
            }
          });
        } else {
          this.confirmationService.confirm({
            message: 'האם ברצונך לסגור את המסמך עם חשבונית מס קבלה?',
            header: 'סגירת מסמך',
            icon: 'pi pi-exclamation-triangle',
            acceptLabel: 'הפק חשבונית מס קבלה',
            rejectLabel: 'ביטול',
            acceptVisible: true,
            rejectVisible: true,
            accept: () => {
              this.redirectToOppositeDoc(row, DocumentType.TAX_INVOICE_RECEIPT);
            },
            reject: () => {
              console.log("User cancelled status update.");
            }
          });
        }
      break;

      case 'חשבונית מס':
        this.confirmationService.confirm({
          message: 'האם ברצונך לסגור את המסמך עם קבלה?',
          header: 'סגירת מסמך',
          icon: 'pi pi-exclamation-triangle',
          acceptLabel: 'הפק קבלה',
          rejectLabel: 'ביטול',
          acceptVisible: true,
          rejectVisible: true,
          accept: () => {
            // Navigate to create the opposite document
            // Status will be updated to CLOSE only after the closing document is successfully created
            this.redirectToOppositeDoc(row, DocumentType.RECEIPT, false, true); // true = shouldCloseParentDoc
          },
          reject: () => {
            console.log("User cancelled status update.");
          }
        });
      break;

      default:
        console.error(`סוג מסמך לא מזוהה: ${docType}`);
        throw new Error(`סוג מסמך לא מזוהה: ${docType}`);
    }
  }


  private redirectToOppositeDoc(row: IRowDataTable, oppositeDocType: DocumentType, isNegativeReceipt: boolean = false, shouldCloseParentDoc: boolean = false) {
    const businessNumber = this.selectedBusinessNumber();
    
    // Find the original docType enum from the Hebrew name
    const hebrewDocType = row.docType as string;
    
    // Check if row.docType is already an enum value
    let originalDocType: DocumentType | null = null;
    if (Object.values(DocumentType).includes(hebrewDocType as DocumentType)) {
      // Already an enum value
      originalDocType = hebrewDocType as DocumentType;
    } else {
      // Try to find enum from Hebrew name
      const originalDocTypeEntry = Object.entries(DocTypeDisplayName).find(
        ([_, name]) => name === hebrewDocType
      );
      originalDocType = originalDocTypeEntry ? (originalDocTypeEntry[0] as DocumentType) : null;
    }
    
    // Try to fetch lines; if fails, navigate with base payload
    const docNumber = (row as any)?.docNumber ?? (row as any)?.doc_number;
    
    // Extract only the fields we need from row, explicitly excluding generalDocIndex
    const { generalDocIndex, ...rowWithoutGeneralIndex } = row as any;
    
    const basePayload = {
      docType: oppositeDocType,
      sourceDoc: {
        ...rowWithoutGeneralIndex,
        docType: originalDocType, // Use enum if found, otherwise null (will be handled in prefillFromOppositeDoc)
        docTypeName: hebrewDocType, // Keep Hebrew name for display
        docNumber: docNumber ? String(docNumber) : undefined, // Add docNumber if it exists
        // Explicitly exclude generalDocIndex to prevent it from being used for the new document
        generalDocIndex: undefined,
      },
      businessNumber,
      businessName: this.selectedBusinessName(),
      isNegativeReceipt, // Pass the flag to indicate if this is a negative receipt
      shouldCloseParentDoc, // Flag to indicate if parent document should be closed after creation
    };

    if (isNegativeReceipt) {
      this.documentsService.getDocDetails(businessNumber, String(docNumber ?? ''), DocumentType.RECEIPT)
        .pipe(take(1))
        .subscribe({
          next: details => this.navigateToDocCreate({
            ...basePayload,
            sourceDoc: {
              ...details.docData,
              generalDocIndex: undefined,
              linesData: details.linesData,
              paymentData: details.paymentData,
            },
          }),
          error: () => this.messageService.add({
            severity: 'error', summary: 'טעינת הקבלה נכשלה',
            detail: 'לא ניתן לטעון את פרטי הקבלה והתשלומים. נסו שוב.',
          }),
        });
      return;
    }
        
    if (!docNumber) {
      this.navigateToDocCreate(basePayload);
      return;
    }

    this.documentsService.getDocLines(businessNumber, String(docNumber))
      .pipe(
        take(1),
        catchError(err => {
          console.error('Failed to fetch doc lines, proceeding without them', err);
          return of(null);
        })
      )
      .subscribe(lines => {
        const payloadWithLines = lines ? { 
          ...basePayload, 
          sourceDoc: { 
            ...basePayload.sourceDoc, // Keep all fields from basePayload.sourceDoc
            linesData: lines 
          } 
        } : basePayload;
        this.navigateToDocCreate(payloadWithLines);
      });

    this.showMiniMenu.set(false);
  }

  private navigateToDocCreate(payload: any) {
    this.router.navigate(['/doc-create'], {
      info: { oppositeDocPayload: payload },
    });
  }




  private getOppositeDoc(row: IRowDataTable): { docType: DocumentType; label: string } | undefined {
    const docTypeKey = typeof row.docType === 'string' ? row.docType : String(row.docType ?? '');
    
    // Handle חשבון עסקה - depends on business type
    if (docTypeKey === 'חשבון עסקה') {
      const businessType = this.getSelectedBusinessType();
      const isExempt = isExemptBusinessType(businessType);
      return {
        docType: isExempt ? DocumentType.RECEIPT : DocumentType.TAX_INVOICE_RECEIPT,
        label: isExempt ? 'קבלה' : 'חשבונית מס קבלה',
      };
    }
    
    // Handle חשבונית מס
    if (docTypeKey === 'חשבונית מס') {
      return {
        docType: DocumentType.CREDIT_INVOICE,
        label: 'חשבונית זיכוי',
      };
    }
    
    // Fallback for any other document types
    return undefined;
  }


  /**
  * Resolve close doc type/label, including business-type rules for חשבון עסקה.
  */
  private getCloseDoc(row: IRowDataTable): { docType: DocumentType; label: string } | undefined {
  
    const docTypeKey = typeof row.docType === 'string' ? row.docType : String(row.docType ?? '');

    if (docTypeKey === 'חשבון עסקה') {
      const businessType = this.getSelectedBusinessType();
      const isExempt = isExemptBusinessType(businessType);
      return {
        docType: isExempt ? DocumentType.RECEIPT : DocumentType.TAX_INVOICE_RECEIPT,
        label: isExempt ? 'קבלה' : 'חשבונית מס קבלה',
      };
    }

    return this.oppositeDocMap[docTypeKey];
  }


  private getSelectedBusinessType(): BusinessType | null {
    const biz = this.gs.businesses().find(b => b.businessNumber === this.selectedBusinessNumber());
    return biz?.businessType ?? null;
  }

  /**
   * Update document status to CLOSE
   * @param row - The document row to update
   * @param onSuccess - Optional callback to execute after successful status update
   */
  private updateDocStatusToClose(row: IRowDataTable, onSuccess?: () => void): void {
    const businessNumber = this.selectedBusinessNumber();
    const docNumber = (row as any)?.docNumber ?? (row as any)?.doc_number;
    const hebrewDocType = row.docType as string;
    
    // Find the original docType enum from the Hebrew name
    let originalDocType: DocumentType | null = null;
    if (Object.values(DocumentType).includes(hebrewDocType as DocumentType)) {
      originalDocType = hebrewDocType as DocumentType;
    } else {
      const originalDocTypeEntry = Object.entries(DocTypeDisplayName).find(
        ([_, name]) => name === hebrewDocType
      );
      originalDocType = originalDocTypeEntry ? (originalDocTypeEntry[0] as DocumentType) : null;
    }

    if (!originalDocType || !docNumber) {
      console.error('Cannot update status: missing docType or docNumber', { originalDocType, docNumber });
      // If callback provided, still execute it even if update fails (for navigation flow)
      if (onSuccess) {
        onSuccess();
      }
      return;
    }

    this.documentsService.updateDocStatus(
      businessNumber,
      String(docNumber),
      originalDocType,
      'CLOSE'
    ).pipe(
      take(1),
      catchError(err => {
        console.error('Failed to update document status', err);
        alert('שגיאה בעדכון סטטוס המסמך');
        // If callback provided, still execute it even if update fails (for navigation flow)
        if (onSuccess) {
          onSuccess();
        }
        return EMPTY;
      })
    ).subscribe(() => {
      console.log('Document status updated to CLOSE');
      // Refresh the documents list
      this.fetchDocuments(businessNumber, this.startDate, this.endDate);
      // Execute callback if provided (e.g., navigate to create opposite document)
      if (onSuccess) {
        onSuccess();
      }
    });
  }

  
}
