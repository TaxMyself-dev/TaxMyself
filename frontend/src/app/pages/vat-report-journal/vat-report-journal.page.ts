import { IGenericTableAction } from 'src/app/components/generic-table/table-actions';
import { Component, computed, DestroyRef, inject, Input, OnInit, signal } from '@angular/core';
import { takeUntil } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { VatReportJournalService } from './vat-report-journal.service';
import { FormBuilder, FormControl, FormGroup, Validators } from '@angular/forms';
import { EMPTY, Observable, catchError, filter, finalize, forkJoin, from, fromEvent, map, merge, of, switchMap, take, tap, timer } from 'rxjs';
import { BusinessStatus, FormTypes, ICellRenderer, inputsSize, ReportingPeriodType, ReportingPeriodTypeLabels, VATReportingType } from 'src/app/shared/enums';
//import { ButtonSize } from 'src/app/shared/button/button.enum';
import { ButtonSize } from 'src/app/components/button/button.enum';
import { ExpenseFormColumns, ExpenseFormHebrewColumns } from 'src/app/shared/enums';
import { IColumnDataTable, IRowDataTable, ISelectItem, ITableRowAction, IUserData, IVatReportData } from 'src/app/shared/interface';
import { ActivatedRoute, Router } from '@angular/router';
import { FilesService, IFileUploadItem } from 'src/app/services/files.service';
import { ModalController } from '@ionic/angular';
import { PopupConfirmComponent } from 'src/app/shared/popup-confirm/popup-confirm.component';
import { EstimateRequest } from '../reports/document-estimate.component';
import { GenericService } from 'src/app/services/generic.service';
import { DateService } from 'src/app/services/date.service';
import { AuthService } from 'src/app/services/auth.service';
import { ButtonColor } from 'src/app/components/button/button.enum';
import { TransactionsService } from '../transactions/transactions.page.service';
import { MessageService, ConfirmationService } from 'primeng/api';
import { ReportPreviewCheck, ReportReviewService } from 'src/app/services/report-review.service';
import { DriveDocsService } from 'src/app/services/drive-docs.service';
import { FilterField } from 'src/app/components/filter-tab/filter-fields-model.component';
import { resolveVatReportBusinessNumber } from 'src/app/shared/vat-report-eligibility';
import { ExpenseDataService } from 'src/app/services/expense-data.service';
import { reportFilterQueryFromFormValue, reportPeriodDefaultsFromQuery } from 'src/app/shared/report-filter-navigation';
import { getPreviousVatPeriodDefault } from 'src/app/shared/report-period-defaults';


@Component({
  selector: 'app-vat-report-journal',
  templateUrl: './vat-report-journal.page.html',
  styleUrls: ['./vat-report-journal.page.scss', '../../shared/shared-styling.scss'],
  standalone: false
})
export class VatReportJournalPage implements OnInit {

  readonly estimate = new EstimateRequest();
  private gs = inject(GenericService);
  private fb = inject(FormBuilder);
  private destroyRef = inject(DestroyRef);
  private expenseDataService = inject(ExpenseDataService);

  confirmationService = inject(ConfirmationService);
  private reportReviewService = inject(ReportReviewService);
  private route = inject(ActivatedRoute);

  // Business related
  businessNumber = signal<string>("");
  readonly reportBusinessName = computed(() =>
    this.gs.businesses().find(
      business => business.businessNumber === this.businessNumber(),
    )?.businessName?.trim() ?? '',
  );
  BusinessStatus = BusinessStatus;
  businessStatus: BusinessStatus = BusinessStatus.SINGLE_BUSINESS;
  businessOptions = this.gs.vatReportBusinessSelectItems;

  // Filter related
  form: FormGroup = this.fb.group({});
  filterConfig: FilterField[] = [];
  startDate = signal<string>("");
  endDate = signal<string>("");

  visibleConfirmTransDialog = signal<boolean>(false);

  /** Visibility for the Drive-inbox pre-flight dialog. Opened by onSubmit()
   *  BEFORE the existing trans-confirm pre-flight so any new invoices land
   *  as confirmed expenses before they get classified into the VAT report. */
  visibleInboxDialog = signal<boolean>(false);


  /** True when the report for the currently-selected period has already been
   *  marked as submitted (any transaction in the period has `isLocked = true`).
   *  Drives the swap between the "סמן כדווח" button and the "הדוח הוגש" badge. */
  reportSubmitted = signal<boolean>(false);
  canManageExpenses = signal<boolean>(true);

  readonly ButtonSize = ButtonSize;
  readonly reportingPeriodType = ReportingPeriodType;
  readonly UPLOAD_FILE_FIELD_NAME = 'fileName';
  readonly UPLOAD_FILE_FIELD_FIREBASE = 'firebaseFile';
  readonly COLUMNS_TO_IGNORE = ['businessNumber', 'id', 'file', 'sourceDocumentId', 'sourceDocumentFileName', 'transId', 'vatReportingDate', 'firebaseFile', 'fileName'];
  readonly ACTIONS_TO_IGNORE = ['preview']

  years: number[] = Array.from({ length: 15 }, (_, i) => new Date().getFullYear() - i);
  vatReportData = signal<IVatReportData>(null);
  /** Raw (unformatted) vatableTurnover from the last fetch — mirrors P&L's
   *  incomeRaw/incomeEdited so a manual edit of "עסקאות חייבות" survives
   *  into the exported PDF instead of being silently re-derived (usually 0)
   *  from the journal. */
  vatableTurnoverRaw: number = 0;
  /** True once the user has manually edited "עסקאות חייבות" in-browser. */
  vatableTurnoverEdited: boolean = false;
  arrayLength = signal<number>(0);
  isLoadingButtonConfirmDialog = signal<boolean>(false);
  isLoadingStatePeryodSelectButton = signal<boolean>(false);
  isRequestSent = signal<boolean>(false);
  inboxProcessingState = signal<'idle' | 'processing' | 'ready' | 'failed'>('idle');
  inboxDocumentsPending = signal<number>(0);
  private inboxProcessingBusinessNumber: string | null = null;
  displayExpenses: boolean = false;
  tableActions: ITableRowAction[];
  fileActions: IGenericTableAction[];
  arrayFile: { id: number, file: File | string }[] = [];
  filesAttachedMap = signal<Map<number, File>>(new Map());
  previousFile: string;
  tableData$: Observable<IRowDataTable[]>;
  items$: Observable<IRowDataTable[]>;
  item: IRowDataTable;
  rows: IRowDataTable[] = [];
  isSkip: boolean = false;
  userData: IUserData;

  optionsTypesList = [{ value: ReportingPeriodType.MONTHLY, name: ReportingPeriodTypeLabels[ReportingPeriodType.MONTHLY] },
  { value: ReportingPeriodType.BIMONTHLY, name: ReportingPeriodTypeLabels[ReportingPeriodType.BIMONTHLY] }];
  transToConfirm: Observable<IRowDataTable[]>;
  dataTable: Observable<IRowDataTable[]>;


  readonly fieldsNamesToShow: IColumnDataTable<ExpenseFormColumns, ExpenseFormHebrewColumns>[] = [
    { name: ExpenseFormColumns.SUPPLIER, value: ExpenseFormHebrewColumns.supplier, type: FormTypes.TEXT },
    { name: ExpenseFormColumns.DATE, value: ExpenseFormHebrewColumns.date, type: FormTypes.DATE, cellRenderer: ICellRenderer.DATE },
    { name: ExpenseFormColumns.SUM, value: ExpenseFormHebrewColumns.sum, type: FormTypes.NUMBER, cellRenderer: ICellRenderer.AMOUNT_ILS },
    { name: ExpenseFormColumns.CATEGORY, value: ExpenseFormHebrewColumns.category, type: FormTypes.DDL },
    { name: ExpenseFormColumns.SUB_CATEGORY, value: ExpenseFormHebrewColumns.subCategory, type: FormTypes.DDL },
    // Combined amount + recognition % (same renderer the confirm-expense dialog uses).
    { name: ExpenseFormColumns.TOTAL_VAT, value: ExpenseFormHebrewColumns.totalVat, cellRenderer: ICellRenderer.AMOUNT_WITH_PERCENT },
    { name: ExpenseFormColumns.TOTAL_TAX, value: ExpenseFormHebrewColumns.totalTax, cellRenderer: ICellRenderer.AMOUNT_WITH_PERCENT },
  ];

  reportOrder: string[] = [
    'vatableTurnover',
    'vatOnVatableTurnover',
    'nonVatableTurnover',
    'vatRefundOnAssets',
    'vatRefundOnExpenses',
    'vatPayment'
  ];

  vatReportFieldTitles = {
    vatableTurnover: 'עסקאות חייבות',
    vatOnVatableTurnover: 'סה"כ מע"מ',
    nonVatableTurnover: 'עסקאות פטורות או בשיעור אפס',
    vatRefundOnAssets: 'תשומות ציוד',
    vatRefundOnExpenses: 'תשומות אחרות',
    vatPayment: 'סה"כ לתשלום'
  };

  isLoadingPDF = signal<boolean>(false);

  buttonSize = ButtonSize;
  inputSize = inputsSize;
  buttonColor = ButtonColor;

  constructor(private genericService: GenericService, private dateService: DateService, private filesService: FilesService, private router: Router, public vatReportService: VatReportJournalService, private formBuilder: FormBuilder, private modalController: ModalController, public authService: AuthService, private transactionService: TransactionsService, private messageService: MessageService, private driveDocsService: DriveDocsService
  ) { }


  async ngOnInit() {

    this.setFileActions();

    this.userData = this.authService.getUserDataFromLocalStorage();
    this.businessStatus = this.userData.businessStatus;
    // Refresh against the effective identity before making the eligibility
    // decision. This is especially important after a restored delegated-client
    // session, where a cached business list can briefly belong to the actor.
    await this.gs.loadBusinessesFromServer();

    const businesses = this.gs.businesses();
    const eligibleBusinesses = this.gs.vatReportEligibleBusinesses();
    if (eligibleBusinesses.length === 0) {
      this.messageService.add({
        severity: 'warn',
        summary: 'דוח מע"מ אינו זמין',
        detail: 'לא קיים בחשבון עסק החייב בדיווח מע"מ.',
        life: 4000,
        key: 'br',
      });
      await this.router.navigate(['/reports']);
      return;
    }

    this.businessNumber.set(eligibleBusinesses[0].businessNumber);

    // Returning from /report-review (the query params it navigates back
    // with) — reload the report for the same business/period the user was
    // reviewing instead of waiting for them to re-submit the filter form.
    const returnParams = this.route.snapshot.queryParamMap;
    const isReviewReturn = !!returnParams.get('reviewed');
    if (isReviewReturn) {
      const bn = resolveVatReportBusinessNumber(
        businesses,
        returnParams.get('businessNumber'),
      );
      const start = returnParams.get('startDate') ?? '';
      const end = returnParams.get('endDate') ?? '';
      this.businessNumber.set(bn);
      this.startDate.set(start);
      this.endDate.set(end);
      this.isRequestSent.set(true);
      this.isLoadingStatePeryodSelectButton.set(true);
      this.loadMode(bn, start, end, () => this.getVatReportData(start, end, bn));
    }

    const selectedBusiness = eligibleBusinesses.find(
      business => business.businessNumber === this.businessNumber(),
    ) ?? eligibleBusinesses[0];
    const initialPeriodMode = selectedBusiness.vatReportingType === VATReportingType.MONTHLY_REPORT
      ? ReportingPeriodType.MONTHLY
      : ReportingPeriodType.BIMONTHLY;
    const previousPeriod = getPreviousVatPeriodDefault(new Date(), initialPeriodMode);
    const defaultPeriodConfig = this.gs.getDefaultPeriodConfig({
      periodMode: initialPeriodMode,
      year: previousPeriod.year,
      month: previousPeriod.month,
      bimonthlyDefaultMonth: previousPeriod.month,
    });

    const businessFilter: FilterField[] = eligibleBusinesses.length > 1 ? [{
        type: 'select',
        controlName: 'businessNumber',
        label: 'בחר עסק',
        required: true,
        options: this.gs.vatReportBusinessSelectItems,
        defaultValue: this.businessNumber(),
      }] : [];

    this.filterConfig = [
      ...businessFilter,
      {
        type: 'period',
        controlName: 'period',
        required: true,
        allowedPeriodModes: [initialPeriodMode],
        periodDefaults: isReviewReturn
          ? reportPeriodDefaultsFromQuery(returnParams, defaultPeriodConfig)
          : defaultPeriodConfig,
      },
    ];

    // Clear any previously-rendered report when the user changes the business
    // or period. Prevents confusing a stale report with the new selection
    // before the user clicks "הצג". Also resets arrayLength so the empty-state
    // message is gated on a fresh count, not a stale one from a previous run.
    this.form.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(values => {
        this.syncPeriodModeToBusiness(values?.businessNumber);
        this.resetReportContext();
        this.isLoadingStatePeryodSelectButton.set(false);
        this.vatReportData.set(null);
        this.dataTable = of([]);
        this.rows = [];
        this.isRequestSent.set(false);
        this.arrayLength.set(0);
        this.vatableTurnoverRaw = 0;
        this.vatableTurnoverEdited = false;
        // New period selected — submission state is unknown until the next
        // report fetch resolves it.
        this.reportSubmitted.set(false);
      });
  }

  private syncPeriodModeToBusiness(selectedBusinessNumber?: string): void {
    const businessNumber = selectedBusinessNumber || this.businessNumber();
    const business = this.gs.businesses().find(item => item.businessNumber === businessNumber);
    if (!business) return;
    const expectedMode = business.vatReportingType === VATReportingType.MONTHLY_REPORT
      ? ReportingPeriodType.MONTHLY
      : ReportingPeriodType.BIMONTHLY;
    const periodField = this.filterConfig.find(field => field.controlName === 'period');
    if (periodField) periodField.allowedPeriodModes = [expectedMode];
    const modeControl = this.form.get('periodMode');
    if (modeControl && modeControl.value !== expectedMode) {
      // Emit so PeriodSelectComponent rebuilds/reconciles its month control.
      // The equality guard above prevents a valueChanges loop.
      modeControl.setValue(expectedMode);
    }
  }

  beforeSelectFile(event): void {

    if (!this.isSkip && event.data.file != "") {
      this.isSkip = true;
      event.event.preventDefault()
      from(this.modalController.create({
        component: PopupConfirmComponent,
        componentProps: {
          message: "להוצאה זו כבר שמור קובץ, אתה בטוח שברצונך להחליפו?",
          buttonTextConfirm: "כן",
          buttonTextCancel: "לא"
        },
        cssClass: 'vatReport-modal'
      }))
        .pipe(
          catchError((err) => {
            alert("openPopupMessage error");
            return EMPTY;
          }),
          switchMap((modal) => from(modal.present())
            .pipe(
              catchError((err) => {
                alert("openPopupMessage switchMap error");
                console.log(err);
                return EMPTY;
              }),
              switchMap(() => from(modal.onWillDismiss())
                .pipe(
                  catchError((err) => {
                    console.log("err in close popover get vat report: ", err);
                    return EMPTY;
                  })
                ))
            )))
        .subscribe((res) => {
          console.log("res in close popover: ", res);
          if (res.data) {
            event.event.target.click();
          }
          this.isSkip = false
        });
    }
  }

  addFile(event: any, row: IRowDataTable): void {
    console.log("in add file");

    if ((row.firebaseFile !== "" && row.firebaseFile !== undefined && row.firebaseFile !== null)) { // if already exist file
      if (event.target.files[0]) { // choose another file
        console.log("in if add file");

        row[this.UPLOAD_FILE_FIELD_FIREBASE] = event.target.files[0]; // chnage file in row
        row[this.UPLOAD_FILE_FIELD_NAME] = event.target.files[0]?.name;
        console.log("array file: ", this.arrayFile);

        this.arrayFile.map((expense) => { // change file in array
          if (expense.id === row.id) {
            expense.file = event.target.files[0];
          }
        })
      }
      else { // for delete file
        row[this.UPLOAD_FILE_FIELD_FIREBASE] = "";
        row[this.UPLOAD_FILE_FIELD_NAME] = "";
        this.arrayFile = this.arrayFile.filter((expense) => {
          return expense.id !== row.id
        })
      }
    }
    else { // first time selected file
      row[this.UPLOAD_FILE_FIELD_FIREBASE] = event.target.files[0];
      row[this.UPLOAD_FILE_FIELD_NAME] = event.target.files[0]?.name;
      this.arrayFile.push({ id: row.id as number, file: event.target.files[0] })
    }
  }

  onPreviewFileClicked(expense: IRowDataTable): void {
    if (this.hasManualFile(expense)) {
      this.filesService.previewFile(expense.file as string).subscribe();
      return;
    }

    if (this.hasSourceDocument(expense)) {
      const expenseId = Number(expense.id);
      this.genericService.getLoader().subscribe();
      this.expenseDataService.getSourceDocumentFile(expenseId)
        .pipe(
          catchError((error) => {
            console.error('Error previewing source Drive document:', error);
            this.messageService.add({
              severity: 'error',
              summary: 'שגיאה',
              detail: 'לא ניתן לפתוח את מסמך המקור',
              life: 3000,
              key: 'br'
            });
            return EMPTY;
          }),
          finalize(() => this.genericService.dismissLoader())
        )
        .subscribe((blob) => this.filesService.previewFile1(blob));
      return;
    }

    this.messageService.add({
      severity: 'info',
      summary: 'אין קובץ',
      detail: 'לא נשמר קובץ עבור הוצאה זו',
      life: 3000,
      key: 'br'
    });
  }

  onSubmit(formValues: any): void {
    const effectiveBusiness = resolveVatReportBusinessNumber(
      this.gs.businesses(),
      formValues?.businessNumber,
    );
    if (!effectiveBusiness) {
      return;
    }
    const { startDate, endDate } = this.gs.getPeriodDatesFromForm(this.form);

    this.isLoadingStatePeryodSelectButton.set(true);
    this.businessNumber.set(effectiveBusiness);
    this.startDate.set(startDate);
    this.endDate.set(endDate);
    this.isRequestSent.set(true);

    this.loadMode(effectiveBusiness, startDate, endDate, () => this.officialPreview(effectiveBusiness, endDate));
  }

  private resetReportContext(): void {
    this.estimate.reset();
    this.inboxProcessingBusinessNumber = null;
    this.inboxProcessingState.set('idle');
    this.inboxDocumentsPending.set(0);
    this.reportSubmitted.set(false);
  }

  private loadMode(bn: string, start: string, end: string, official: () => void) {
    this.resetReportContext();
    this.vatReportData.set(null);
    this.isLoadingStatePeryodSelectButton.set(true);
    this.estimate.load('vat', bn, start, end, official, () => {
      this.isLoadingStatePeryodSelectButton.set(false);
      this.isRequestSent.set(false);
    });
  }

  private officialPreview(effectiveBusiness: string, endDate: string) {
    // Cheap pre-flight (folder listing + SELECT 1, no OCR). Decides
    // whether to bother opening the full review modal at all:
    //   - inbox empty AND no unconfirmed expenses → skip dialog, jump
    //     straight to the report data load.
    //   - otherwise → ask the user "review now or later?" — yes opens
    //     the modal, no proceeds to the report without reviewing.
    // On any network failure the safe fallback is to open the modal
    // (better to surface review rows the user might miss than to skip
    // them silently).
    this.reportReviewService.previewCheck(effectiveBusiness, endDate)
      .pipe(takeUntil(this.estimate.cancelled), catchError(() => of({
        hasPendingDocs: true,
        hasUnconfirmedExpenses: true,
        documentsProcessing: false,
        inboxDocumentsPending: 0,
        canManageExpenses: true,
      })))
      .subscribe(check => {
        this.canManageExpenses.set(check.canManageExpenses !== false);
        this.handleInboxProcessing(check, effectiveBusiness);
        if (!check.hasPendingDocs && !check.hasUnconfirmedExpenses) {
          this.proceedDirectlyToReport();
          return;
        }
        this.promptReviewBeforeReport(check);
      });
  }

  /** Pre-flight came back with NO files-to-OCR and NO unconfirmed
   *  expenses — skip the review modal entirely and load the report data.
   *  Also reached from the prompt's reject path ("לא כרגע"), where the
   *  loader was cleared by promptReviewBeforeReport to avoid stacking
   *  behind the confirm dialog — re-engage it here so the page shows the
   *  loader during the getVatReportData round-trip. Idempotent: when the
   *  caller already had the flag set (the direct-to-report branch), this
   *  is a no-op. */
  private proceedDirectlyToReport(): void {
    this.isLoadingStatePeryodSelectButton.set(true);
    this.getVatReportData(this.startDate(), this.endDate(), this.businessNumber());
  }

  /** Pre-flight found pending work. Ask the user whether to review now
   *  (navigates to /report-review) or skip (jump to the report). The
   *  Hebrew message references whichever signals tripped so the user
   *  knows what they're being asked about. */
  private promptReviewBeforeReport(
    check: ReportPreviewCheck,
  ): void {
    // Clear the page-loader before the prompt opens so the user sees the
    // confirm dialog without a spinner stacked behind it. On No,
    // proceedDirectlyToReport reverts to getVatReportData which keeps
    // isLoadingStatePeryodSelectButton true until its finalize fires.
    this.isLoadingStatePeryodSelectButton.set(false);
    const reasons: string[] = [];
    if (check.hasPendingDocs) reasons.push('מסמכים שעדיין לא אושרו');
    if (check.hasUnconfirmedExpenses) reasons.push('תנועות שטרם אושרו כהוצאות');
    const detail = reasons.join(' ו');
    const current = this.estimate.prompt(() => this.confirmationService.close());
    this.confirmationService.confirm({
      key: 'reviewBeforeReport',
      header: 'נמצאו הוצאות שעדיין לא אושרו',
      message: `מצאנו ${detail}. האם תרצה לעבור עליהן כעת?`,
      // Match the doc-create confirmation design: warning-triangle icon and
      // two black (contrast) buttons.
      icon: 'pi pi-exclamation-triangle',
      acceptButtonProps: { severity: 'contrast', label: 'כן' },
      rejectButtonProps: { severity: 'contrast', label: 'לא כרגע' },
      accept: () => {
        if (!current()) return;
        this.router.navigate(['report-review'], {
          queryParams: {
            businessNumber: this.businessNumber(),
            startDate: this.startDate(),
            endDate: this.endDate(),
            returnTo: 'vat-report',
            ...reportFilterQueryFromFormValue(this.form.getRawValue()),
          },
        });
      },
      reject: () => {
        if (current()) this.proceedDirectlyToReport();
      },
    });
  }

  private handleInboxProcessing(check: ReportPreviewCheck, businessNumber: string): void {
    this.inboxProcessingBusinessNumber = businessNumber;
    if (check.inboxDocumentsPending <= 0) {
      this.inboxProcessingState.set('idle');
      this.inboxDocumentsPending.set(0);
      return;
    }
    this.inboxDocumentsPending.set(check.inboxDocumentsPending);
    this.inboxProcessingState.set('processing');
    if (check.documentsProcessing) {
      this.pollInboxProcessing(businessNumber);
      return;
    }
    this.runInboxProcessing(businessNumber);
  }

  private runInboxProcessing(businessNumber: string): void {
    this.driveDocsService.processInbox(businessNumber)
      .pipe(takeUntil(this.estimate.cancelled), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: result => {
          if (this.inboxProcessingBusinessNumber !== businessNumber) return;
          if (result.alreadyProcessing || (result.queued ?? 0) > 0) {
            this.pollInboxProcessing(businessNumber);
            return;
          }
          if (result.failed > 0) {
            this.inboxProcessingState.set('failed');
            this.inboxDocumentsPending.set(result.failed);
            return;
          }
          this.finishInboxProcessing(businessNumber);
        },
        error: () => {
          if (this.inboxProcessingBusinessNumber === businessNumber) {
            this.inboxProcessingState.set('failed');
          }
        },
      });
  }

  private pollInboxProcessing(businessNumber: string): void {
    timer(3000)
      .pipe(
        switchMap(() => this.reportReviewService.previewCheck(businessNumber, this.endDate())),
        takeUntil(this.estimate.cancelled),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: check => {
          if (this.inboxProcessingBusinessNumber !== businessNumber) return;
          this.inboxDocumentsPending.set(check.inboxDocumentsPending);
          if (check.inboxDocumentsPending === 0) {
            this.finishInboxProcessing(businessNumber);
          } else if (check.documentsProcessing) {
            this.pollInboxProcessing(businessNumber);
          } else {
            this.runInboxProcessing(businessNumber);
          }
        },
        error: () => {
          if (this.inboxProcessingBusinessNumber === businessNumber) {
            this.inboxProcessingState.set('failed');
          }
        },
      });
  }

  private finishInboxProcessing(businessNumber: string): void {
    if (this.inboxProcessingBusinessNumber !== businessNumber) return;
    this.inboxDocumentsPending.set(0);
    this.inboxProcessingState.set('ready');
    if (this.businessNumber() === businessNumber && this.vatReportData()) {
      this.getVatReportData(this.startDate(), this.endDate(), businessNumber);
    }
  }

  retryInboxProcessing(): void {
    const businessNumber = this.businessNumber();
    if (!businessNumber) return;
    this.inboxProcessingBusinessNumber = businessNumber;
    this.inboxProcessingState.set('processing');
    this.runInboxProcessing(businessNumber);
  }

  openProcessedDocuments(): void {
    this.router.navigate(['report-review'], {
      queryParams: {
        businessNumber: this.businessNumber(),
        startDate: this.startDate(),
        endDate: this.endDate(),
        returnTo: 'vat-report',
        ...reportFilterQueryFromFormValue(this.form.getRawValue()),
      },
    });
  }

  
  getTransToConfirm(): void {
    this.visibleConfirmTransDialog.set(true);
    this.transToConfirm = this.transactionService.getTransToConfirm(
      this.startDate(),
      this.endDate(),
      this.businessNumber()
    ).pipe(
      catchError(err => {
        console.error("Error in getTransToConfirm:", err);
        return EMPTY;
      }),
      tap((data: IRowDataTable[]) => {
        // Set arrayLength FIRST so closeDialogWithoutConfirm sees the correct
        // value (used to decide whether to prompt for pending expenses).
        this.arrayLength.set(data?.length ?? 0);
        if (!data?.length) {
          this.closeDialogWithoutConfirm(false);
        }
        console.log("🚀 ~ tap ~ data:", data)
      }),
      map(data => {
        return data?.map(row => ({
          ...row,
          disabled: row.canManageExpenses === false || row.disabled,
          sum: this.genericService.addComma(Math.abs(row.sum as number)),
          isRecognized: row.isRecognized ? 'כן' : 'לא',
          businessNumber: row?.businessNumber === this.userData.businessNumber
            ? this.userData.businessName
            : this.userData.spouseBusinessName
        }))
      }
      ),

    )

  }


  getVatReportData(startDate: string, endDate: string, businessNumber: string) {
    console.log("in get vat report data");
    // this.isLoading.set(true);
    // this.genericService.getLoader().subscribe();

    console.log("startDate is ", startDate);
    console.log("endDate is ", endDate);
    console.log("businessNumber is ", businessNumber);

    this.vatReportService.getVatReportData(startDate, endDate, businessNumber)
      .pipe(
        takeUntil(this.estimate.cancelled),
        finalize(() => this.isLoadingStatePeryodSelectButton.set(false)),
        catchError((error) => {
          console.log("error in get vat report data: ", error);
          return EMPTY;
        }),
        map((data) => {
          this.setVatReportRows(Array.isArray(data.expenses) ? data.expenses : []);
          const reportData = { ...data };
          delete reportData.expenses;
          Object.keys(reportData).forEach((field) => { //convert all to type string for display with comma
            reportData[field] = this.genericService.addComma(reportData[field]);
          });
          console.log(reportData);
          return reportData;
        })
      )
      .subscribe((res) => {
        console.log("🚀 ~ VatReportJournalPage ~ getVatReportData ~ res:", res);

        this.vatReportData.set(res);
        this.vatableTurnoverRaw = this.genericService.convertStringToNumber(res.vatableTurnover);
        this.vatableTurnoverEdited = false;
        console.log("🚀 ~ VatReportJournalPage ~ .subscribe ~ this.vatReportData in subscribe:", this.vatReportData())
      });

    // Fire alongside the report fetch — drives the "סמן כדווח" vs
    // "הדוח הוגש" button swap once the response lands.
    this.vatReportService.getReportSubmissionStatus(businessNumber, startDate)
      .pipe(takeUntil(this.estimate.cancelled), catchError(() => EMPTY))
      .subscribe((status) => this.reportSubmitted.set(status.isSubmitted));
  }

  updateIncome(event: any) {
    console.log("updateIncome event: ", event);

    if (event === "") {
      console.log("event is empty string, setting to 0");
      event = '0';
    }

    // Mirrors P&L's incomeRaw/incomeEdited — the exported PDF uses this
    // override instead of re-deriving vatableTurnover (usually 0) from the journal.
    this.vatableTurnoverRaw = this.genericService.convertStringToNumber(event);
    this.vatableTurnoverEdited = true;

    // Step 1: Update vatableTurnover
    this.vatReportData.update((prev) => ({
      ...prev,
      vatableTurnover: event, // Update vatableTurnover with the new value
    }));
    // }
    // else {


    // Step 2: Convert all fields to number for calculation
    // const numericData = Object.fromEntries(
    //   Object.entries(this.vatReportData()).map(([key, value]) => [
    //     key,
    //     this.genericService.convertStringToNumber(value),
    //   ])
    // ) as IVatReportData;

    const numericData = {} as Record<string, string | number>;
    Object.entries(this.vatReportData()).forEach(([key, value]) => {
      if (key !== 'expenses') {
        numericData[key] = this.genericService.convertStringToNumber(value);
      }
    });
    console.log("🚀 ~ VatReportJournalPage ~ updateIncome ~ numericData:", numericData)

    // Step 3: Recalculate vatPayment
    const vatPayment = (
      Number(numericData.vatableTurnover) * Number(numericData.vatRate) -
      Number(numericData.vatRefundOnAssets) -
      Number(numericData.vatRefundOnExpenses)
    ).toFixed(2);

    // Step 4: Update vatPayment
    this.vatReportData.update((prev) => ({
      ...(numericData as unknown as IVatReportData),
      vatPayment,
    }));

    // Step 5: Convert all values back to display strings
    // const stringFormatted = Object.fromEntries(
    //   Object.entries(this.vatReportData()).map(([key, value]) => [
    //     key,
    //     this.genericService.addComma(value),
    //   ])
    // ) as IVatReportData;
    const stringFormatted = {} as Record<string, string | number>;
    Object.entries(this.vatReportData()).forEach(([key, value]) => {
      if (key !== 'expenses') {
        stringFormatted[key] = this.genericService.addComma(value);
      }
    });


    this.vatReportData.set(stringFormatted as unknown as IVatReportData);
    // }
  }

  /** Visibility for the redirect-expenses prompt (`<p-dialog>` in the template). */
  redirectPromptVisible = signal<boolean>(false);

  /** Re-entry guard — confirm-trans-dialog can fire its close event twice
   *  (button click + inner p-dialog onHide); without this we'd schedule the
   *  prompt twice and could end up with stacked dialogs. */
  private redirectPromptOpen = false;

  /** Two-way model used by `[(visible)]` on the inline p-dialog so the X
   *  close button keeps state in sync. */
  get redirectPromptVisibleModel(): boolean {
    return this.redirectPromptVisible();
  }
  set redirectPromptVisibleModel(value: boolean) {
    this.redirectPromptVisible.set(value);
    if (!value) this.redirectPromptOpen = false;
  }

  closeDialogWithoutConfirm(event: boolean): void {
    console.log("🚀 ~ VatReportJournalPage ~ closeDialogWithoutConfirm ~ event:", event)
    this.visibleConfirmTransDialog.set(event);

    // User cancelled the confirm dialog while expenses are still pending.
    // Block the empty report and prompt them to re-open the confirm flow.
    // 250ms gives the confirm-trans dialog and its overlay portal time to
    // fully unmount before the new dialog opens — keeps overlays from stacking.
    if (!event && this.arrayLength() > 0 && !this.redirectPromptOpen) {
      this.redirectPromptOpen = true;
      setTimeout(() => this.openPendingExpensesPrompt(), 250);
      return;
    }

    this.getVatReportData(this.startDate(), this.endDate(), this.businessNumber());
  }

  /** Show the redirect prompt (driven by an inline <p-dialog>, not
   *  ConfirmationService — direct click handlers, no first-click-no-op). */
  private openPendingExpensesPrompt(): void {
    this.redirectPromptVisible.set(true);
  }

  /** "ביטול" inside the redirect prompt — close it and stay on this page. */
  onRedirectPromptCancel(): void {
    this.redirectPromptVisible.set(false);
    this.redirectPromptOpen = false;
  }

  /** "מעבר לאישור הוצאות" inside the redirect prompt — close it and re-open
   *  the confirm-trans dialog so the user can confirm the pending expenses. */
  onRedirectPromptAccept(): void {
    this.redirectPromptVisible.set(false);
    this.redirectPromptOpen = false;
    // Defer one tick so p-dialog's hide animation finishes before the
    // confirm-trans dialog opens — prevents brief overlay stacking.
    setTimeout(() => this.getTransToConfirm(), 0);
  }

  confirmTrans(event: { transactions: IRowDataTable[], files: { id: number, file: File }[] }): void {
    if (!event.transactions.length) {
      this.messageService.add({
        severity: 'error',
        summary: 'Error',
        sticky: true,
        detail: "לא נבחרה אף תנועה",
        life: 3000,
        key: 'br'
      });
      return;
    }
    console.log("🚀 ~ VatReportJournalPage ~ confirmTrans ~ event:", event)
    this.isLoadingButtonConfirmDialog.set(true);

    // Step 1: Confirm transactions as expenses
    this.transactionService.addTransToExpense(event.transactions)
      .pipe(
        catchError((err) => {
          console.log("Error in confirmTrans: ", err);
          this.messageService.add({
            severity: 'error',
            summary: 'Error',
            sticky: true,
            detail: "אירעה שגיאה באישור התנועות, נא לנסות שוב מאוחר יותר",
            life: 3000,
            key: 'br'
          });
          this.isLoadingButtonConfirmDialog.set(false);
          return EMPTY;
        }),
        switchMap((res) => {
          // Step 2: If files were attached, upload and attach them
          if (event.files && event.files.length > 0) {
            console.log(`Uploading ${event.files.length} files for confirmed transactions...`);
            return this.filesService.uploadAndSaveMultipleFilesToServer(
              event.files, this.businessNumber(),
              (uploadedFiles) => this.vatReportService.addFileToExpenses(uploadedFiles, true)
            ).pipe(
              tap(() => {
                this.messageService.add({
                  severity: 'success',
                  summary: 'Success',
                  detail: `אושרו ${event.transactions.length} תנועות והועלו ${event.files.length} קבצים בהצלחה`,
                  life: 3000,
                  key: 'br'
                });
              }),
              catchError((fileErr) => {
                console.error("Error uploading files:", fileErr);
                this.messageService.add({
                  severity: 'error',
                  summary: 'Error',
                  detail: `אושרו ${event.transactions.length} תנועות אך העלאת הקבצים נכשלה`,
                  life: 5000,
                  key: 'br'
                });
                return of(res); // Continue anyway
              })
            );
          } else {
            // No files to upload
            this.messageService.add({
              severity: 'success',
              summary: 'Success',
              detail: `אושרו ${event.transactions.length} תנועות בהצלחה`,
              life: 3000,
              key: 'br'
            });
            return of(res);
          }
        }),
        finalize(() => {
          this.isLoadingButtonConfirmDialog.set(false);
          this.visibleConfirmTransDialog.set(false);
        })
      )
      .subscribe((res) => {
        // Refresh data after transactions are confirmed
        this.getVatReportData(this.startDate(), this.endDate(), this.businessNumber());
      })
  }

  // updateIncome(event: any) {
  //   console.log("updateIncome event: ", event);

  //   if (event === "") {
  //     event = '0';
  //     this.vatReportData.update((prevData) => ({
  //       ...prevData,
  //       vatableTurnover: '0',
  //     }));
  //     Object.keys(this.vatReportData()).forEach((field) => { // convert all to type number for math manipulation
  //       this.vatReportData[field] = this.genericService.convertStringToNumber(this.vatReportData[field]);
  //       console.log("🚀 ~ VatReportJournalPage ~ Object.keys ~ this.vatReport[field]:", this.vatReportData[field])

  //     });
  //     this.vatReportData.update((prevData) => ({
  //       ...prevData,
  //       vatPayment: (
  //         Number(this.vatReportData().vatableTurnover) * Number(this.vatReportData().vatRate) -
  //         Number(this.vatReportData().vatRefundOnAssets) -
  //         Number(this.vatReportData().vatRefundOnExpenses)
  //       ).toFixed(2)
  //     }));
  //     Object.keys(this.vatReportData()).map((field) => { //convert all to type string for display with comma
  //       this.vatReportData()[field] = this.genericService.addComma(this.vatReportData()[field]);
  //     });
  //   }
  // }


  private setVatReportRows(data: IRowDataTable[]): void {
    const rows: IRowDataTable[] = [];
    const visible = data.filter(row => Number(row.totalVatPayable ?? 0) !== 0);

    visible.forEach(row => {
      const {
        reductionDone, reductionPercent, expenseNumber, loadingDate, note,
        supplierID, userId, isReported, monthReport, ...tableData
      } = row;
      if (row.file != undefined && row.file != null && row.file != '') {
        tableData[this.UPLOAD_FILE_FIELD_NAME] = row.file;
      } else if (this.hasSourceDocument(row)) {
        tableData[this.UPLOAD_FILE_FIELD_NAME] = row.sourceDocumentFileName || 'מסמך מקור';
      }
      rows.push(tableData);
    });
    this.rows = rows;
    this.dataTable = of(rows);
  }

  showExpenses() {
    this.displayExpenses = !this.displayExpenses
  }

  columnsOrderByFunc(a, b): number {
    const columnsAddExpenseOrder = [
      'supplier',
      'date',
      'sum',
      'category',
      'subCategory',
      'vatPercent',
      'taxPercent',
      'totalVat',
      'totalTax',
    ];

    const indexA = columnsAddExpenseOrder.indexOf(a.key);
    const indexB = columnsAddExpenseOrder.indexOf(b.key);

    if (indexA === -1 && indexB !== -1) {
      return 1; // objA is not in the order list, move it to the end
    } else if (indexA !== -1 && indexB === -1) {
      return -1; // objB is not in the order list, move it to the end
    } else if (indexA === -1 && indexB === -1) {
      return 0; // both keys are not in the order list, leave them as is
    }

    if (indexA < indexB) {
      return -1;
    } else if (indexA > indexB) {
      return 1;
    } else {
      return 0;
    }
  }

  onFileChange(e: { row: IRowDataTable, file?: File }) {
    console.log("onFileChange event: ", e);
    this.addFileToExpense(e)
  }


  addFileToExpense(e: { row: IRowDataTable, file?: File }): void {
    if (!this.canManageExpenses()) return;
    this.genericService.getLoader().subscribe();
    this.filesService.addFileToExpense(e.row, this.businessNumber(), e.file)
      .pipe(
        tap(() => {
          this.getVatReportData(this.startDate(), this.endDate(), this.businessNumber());
        }),
        finalize(() => {
          this.genericService.dismissLoader();
        })
      )
      .subscribe(() => {
        this.messageService.add({
          severity: 'success',
          summary: 'Success',
          detail: 'קובץ הועלה בהצלחה',
          life: 5000,
          key: 'br'
        });
      })
  }

  onChange(event: string): void {
    console.log("onChange event: ", event);
    this.updateIncome(event);
  }

  show(): void {
    console.log("in show");

    this.visibleConfirmTransDialog.set(true);
  }


  /**
   * "סמן כדווח" — user confirms they've submitted the report at the tax
   * authority. Locks all transactions stamped with this period so they
   * become read-only (lock icon shows in the תזרים table). Two-step
   * confirm via ConfirmationService to avoid accidental locks.
   */
  onMarkAsSubmitted(): void {
    if (!this.startDate() || !this.businessNumber() || this.estimate.data() || this.estimate.failed()) return;
    const current = this.estimate.prompt(() => this.confirmationService.close());
    this.confirmationService.confirm({
      // Scoped key — other ConfirmDialog consumers on this page (file delete /
      // replace) caused the first accept click to be swallowed because the
      // unkeyed dialog instance was receiving the request twice.
      key: 'markSubmitted',
      message: 'פעולה זו תנעל את כל ההוצאות בתקופה ולא ניתן יהיה לשנותן. להמשיך?',
      header: 'סימון דוח כדווח',
      icon: 'pi pi-exclamation-triangle',
      acceptButtonProps: { severity: 'contrast', label: 'סמן כדווח' },
      rejectButtonProps: { severity: 'secondary', outlined: true, label: 'ביטול' },
      accept: () => {
        if (!current()) return;
        this.vatReportService.markReportAsSubmitted(this.businessNumber(), this.startDate())
          .pipe(
            takeUntil(this.estimate.cancelled),
            catchError((err) => {
              this.messageService.add({
                severity: 'error',
                summary: 'Error',
                detail: 'סימון הדוח כדווח נכשל',
                life: 5000,
                key: 'br',
              });
              console.error('markReportAsSubmitted failed:', err);
              return EMPTY;
            }),
          )
          .subscribe((res) => {
            this.messageService.add({
              severity: 'success',
              summary: 'הדוח סומן כדווח',
              detail: `${res.count} תנועות ננעלו לתקופה ${res.periodLabel}`,
              life: 4000,
              key: 'br',
            });
            // Flip the local flag so the button swaps to the success indicator
            // without waiting for the round-trip on the next getVatReportData.
            this.reportSubmitted.set(true);
            // Re-fetch the report so dataTable rows reflect the new lock state
            // when the user navigates to the תזרים page.
            this.getVatReportData(this.startDate(), this.endDate(), this.businessNumber());
          });
      },
      reject: () => {},
    });
  }

  /**
   * Display value for a row in the VAT summary card. Most keys come straight
   * off `vatReportData()`, but `vatOnVatableTurnover` is derived live from
   * `vatableTurnover * vatRate` so it tracks the editable turnover input.
   */
  getReportDisplayValue(key: string): string {
    const data = this.vatReportData();
    if (!data) return '';
    if (key === 'vatOnVatableTurnover') {
      const turnover = this.genericService.convertStringToNumber(String(data.vatableTurnover ?? ''));
      const rate = this.genericService.convertStringToNumber(String(data.vatRate ?? ''));
      if (!Number.isFinite(turnover) || !Number.isFinite(rate)) return '';
      const vat = Math.round(turnover * rate * 100) / 100;
      return this.genericService.addComma(vat);
    }
    return String(data[key] ?? '');
  }

  /**
   * Requests a server-rendered PDF (pdfkit, RTL Hebrew) from the backend and
   * downloads it. No browser print dialog involved, so the output has no
   * browser-injected header/footer (date/title/URL/page numbers).
   */
  exportToPdf(): void {
    if (!this.vatReportData()) return;

    this.isLoadingPDF.set(true);
    const vatableTurnoverOverride = this.vatableTurnoverEdited ? this.vatableTurnoverRaw : undefined;
    this.vatReportService.generateVatReportPDF(this.startDate(), this.endDate(), this.businessNumber(), vatableTurnoverOverride)
      .pipe(
        catchError((err) => {
          console.error('error generating vat report pdf: ', err);
          this.messageService.add({
            severity: 'error',
            summary: 'Error',
            detail: 'הפקת קובץ ה-PDF נכשלה. אנא נסה שוב.',
            life: 5000,
            key: 'br',
          });
          return EMPTY;
        }),
        finalize(() => this.isLoadingPDF.set(false)),
      )
      .subscribe((blob) => {
        this.filesService.downloadFile(`דוח מעמ ${this.startDate()} - ${this.endDate()}.pdf`, blob);
      });
  }

  onDeleteFile(row: IRowDataTable): void {
    this.filesService.deleteFileCompletely(row.id as number, row.file as string)
      .pipe(
        tap(() => {
          this.messageService.add({
            severity: 'success',
            summary: 'Success',
            detail: 'קובץ נמחק בהצלחה',
            life: 5000,
            key: 'br'
          });
          this.getVatReportData(this.startDate(), this.endDate(), this.businessNumber());
        }),
        catchError((error) => {
          this.messageService.add({
            severity: 'error',
            summary: 'Error',
            detail: 'שגיאה במחיקת הקובץ, אנא נסה/י שנית',
            life: 5000,
            key: 'br'
          });
          console.error("Error deleting file:", error);
          return of(null);
        }),
        finalize(() => {
          this.genericService.dismissLoader();
        })
      )
      .subscribe();
  }

  onDownloadFile(row: IRowDataTable): void {
    if (this.hasManualFile(row)) {
      void this.filesService.downloadFirebaseFile(row.file as string);
      return;
    }

    if (!this.hasSourceDocument(row)) {
      return;
    }

    const expenseId = Number(row.id);
    const fileName = String(row.sourceDocumentFileName || `expense-${expenseId}`);
    this.genericService.getLoader().subscribe();
    this.expenseDataService.getSourceDocumentFile(expenseId)
      .pipe(
        catchError((error) => {
          console.error('Error downloading source Drive document:', error);
          this.messageService.add({
            severity: 'error',
            summary: 'שגיאה',
            detail: 'לא ניתן להוריד את מסמך המקור',
            life: 3000,
            key: 'br'
          });
          return EMPTY;
        }),
        finalize(() => this.genericService.dismissLoader())
      )
      .subscribe((blob) => this.filesService.downloadFile(fileName, blob));
  }

  private hasManualFile(row: IRowDataTable): boolean {
    return typeof row?.file === 'string' && row.file.trim() !== '';
  }

  private hasSourceDocument(row: IRowDataTable): boolean {
    return Number(row?.sourceDocumentId ?? 0) > 0 && Number(row?.id ?? 0) > 0;
  }

  private hasStoredFile(row: IRowDataTable): boolean {
    return this.hasManualFile(row) || this.hasSourceDocument(row);
  }

  private setFileActions(): void {
    this.fileActions = [
      {
        name: 'preview',
        desktopDisplay: 'icon',
        fileRequirement: 'stored',
        icon: 'pi pi-eye',
        title: 'צפה בקובץ',
        showWhen: (row: IRowDataTable) => this.hasStoredFile(row),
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
        showWhen: (row: IRowDataTable) => this.hasStoredFile(row),
        action: (event: any, row: IRowDataTable) => {
          this.onDownloadFile(row);
        }
      },
      {
        name: 'edit',
        desktopDisplay: 'icon',
        fileRequirement: 'stored',
        execution: 'fileInput',
        requiresFileEditing: true,
        icon: 'pi pi-pencil',
        title: 'ערוך קובץ (החלף)',
        showWhen: (row: IRowDataTable) => this.canManageExpenses() && this.hasManualFile(row),
        action: (fileInput: HTMLInputElement, row: IRowDataTable) => {
          this.confirmationService.confirm({
            message: 'האם אתה בטוח שאתה רוצה להחליף את הקובץ הקיים?',
            header: 'החלפת קובץ',
            icon: 'pi pi-exclamation-triangle',
            acceptLabel: 'החלף',
            rejectLabel: 'לא',
            accept: () => {
              fileInput.value = '';
              merge(fromEvent(fileInput, 'change'), fromEvent(fileInput, 'cancel')).pipe(
                take(1),
                map(() => fileInput.files?.[0] || null),
                filter((file): file is File => !!file)
              )
                .subscribe((file) => {
                  this.addFileToExpense({ row, file });
                });

              fileInput.click();
            },
            reject: () => { }
          });
        }
      },
      {
        name: 'delete',
        desktopDisplay: 'icon',
        fileRequirement: 'stored',
        requiresFileEditing: true,
        icon: 'pi pi-trash',
        title: 'מחק קובץ',
        showWhen: (row: IRowDataTable) => this.canManageExpenses() && this.hasManualFile(row),
        action: (event: any, row: IRowDataTable) => {
          this.confirmationService.confirm({
            message: 'האם אתה בטוח שאתה רוצה למחוק את הקובץ?',
            header: 'מחיקת קובץ',
            icon: 'pi pi-exclamation-triangle',
            acceptLabel: 'מחק',
            rejectLabel: 'לא',
            accept: () => {
              this.onDeleteFile(row);
            },
            reject: () => { }
          });
        }
      },
    ];
  }

}
