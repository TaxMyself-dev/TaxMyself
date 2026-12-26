import { BankingConsentNavigation } from 'src/app/services/open-banking-terms';
import { QuickClassificationComponent } from 'src/app/components/quick-classification/quick-classification.component';
import { IGenericTableAction } from 'src/app/components/generic-table/table-actions';
import { Component, DestroyRef, ElementRef, HostListener, OnInit, Signal, ViewChild, WritableSignal, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MessageService } from 'primeng/api';
import { TransactionsService } from './transactions.page.service';
import { EMPTY, catchError, from, map, Observable, switchMap, tap, Subject, Subscription, take, takeUntil, takeWhile, finalize, forkJoin } from 'rxjs';
import { isEqual } from 'lodash';
import { IColumnDataTable, IMobileCardConfig, IRowDataTable, ISelectItem, ISubCategory, ITableRowAction, ITransactionData, IUserData } from 'src/app/shared/interface';
import { bunnerImagePosition, BusinessStatus, TransactionsOutcomesColumns, TransactionsOutcomesHebrewColumns } from 'src/app/shared/enums';
import { buildTransactionColumns } from 'src/app/shared/transaction-columns.config';
import { FormBuilder, FormControl, FormGroup, Validators } from '@angular/forms';
import { ModalController } from '@ionic/angular';
import { AddTransactionComponent } from 'src/app/shared/add-transaction/add-transaction.component';
import { Router } from '@angular/router';
import { DateService } from 'src/app/services/date.service';
import { ExpenseDataService } from 'src/app/services/expense-data.service';
import { ButtonColor, ButtonSize } from '../../components/button/button.enum';
import { GenericService } from 'src/app/services/generic.service';
import { ReportingPeriodType } from 'src/app/shared/enums';
import { AuthService } from 'src/app/services/auth.service';
import { ButtonClass } from 'src/app/shared/button/button.enum';
import { SyncStatusService, isPreviousPullResult } from 'src/app/services/sync-status.service';
import { BankingSupportError, bankingRequestError } from 'src/app/components/open-banking-management/open-banking-error.component';
import { ClientPanelService } from 'src/app/services/clients-panel.service';
import { AccessHandlerService } from 'src/app/services/access-handler.service';
import { AppFeature } from 'src/app/shared/access-control';

@Component({
  selector: 'app-transactions',
  templateUrl: './transactions.page.html',
  styleUrls: ['./transactions.page.scss', '../../shared/shared-styling.scss'],
  standalone: false
})

export class TransactionsPage implements OnInit {
  readonly reportStart = signal<Date | null>(null);
  readonly bankingError = signal<BankingSupportError | null>(null);
  private readonly fullSyncRetryStarting=signal(false);
  readonly bankingFullSyncRetry={
    enabled:()=>this.hasOpenBanking()===true && !this.isDelegatedClientView(),
    busy:()=>this.fullSyncRetryStarting() || this.syncProcessStatus()==='running',
    run:()=>this.retryBankingSync(),
  };

  retryBankingSync():void {
    if(!this.bankingFullSyncRetry.enabled() || this.bankingFullSyncRetry.busy())return;
    this.fullSyncRetryStarting.set(true);
    this.syncProcessStatus.set('running');
    this.restartPolling$.next();
    this.syncStatusService.triggerFreshFullSync(()=>this.bankingFullSyncRetry.enabled()).pipe(
      take(1),takeUntilDestroyed(this.destroyRef),takeUntil(this.disconnectedReads$),
      finalize(()=>{this.fullSyncRetryStarting.set(false);if(!this.bankingFullSyncRetry.enabled())this.syncProcessStatus.set(null);}),
    ).subscribe({
      next:({previousRunId})=>{if(this.bankingFullSyncRetry.enabled())this.startSyncStatusPolling(0,previousRunId);},
      error:error=>{
        if(!this.bankingFullSyncRetry.enabled())return;
        this.syncProcessStatus.set('failed');
        this.bankingError.set(bankingRequestError(error,'OB-03'));
      },
    });
  }
  readonly hasOpenBanking = signal<boolean | null>(null);
  readonly consentDialogVisible = signal(false);
  readonly consentChecked = signal(false);
  readonly incomeLoadFailed = signal(false);
  readonly expenseLoadFailed = signal(false);
  readonly transactionsLoadFailed = computed(() => this.incomeLoadFailed() || this.expenseLoadFailed());
  private readonly clientPanel = inject(ClientPanelService);
  private readonly accessHandler = inject(AccessHandlerService);
  isDelegatedClientView(): boolean { return !!this.clientPanel.getSelectedClientId() || this.authService.isViewingAsClient(); }
  private readConnectionState(): void {
    const profile = this.authService.getUserDataFromLocalStorage();
    const expectedId = this.clientPanel.getSelectedClientId() ?? this.authService.getCurrentAuthUser()?.uid;
    this.setConnectionState(profile?.firebaseId === expectedId && typeof profile?.hasOpenBanking === 'boolean' ? profile.hasOpenBanking : null);
  }
  private setConnectionState(connected: boolean | null): void {
    const previous = this.hasOpenBanking();
    this.hasOpenBanking.set(connected);
    if (connected === false) {
      // A retained Ionic page can still hold rows from before cancellation.
      this.restartPolling$.next(); this.disconnectedReads$.next();
      this.transactionReads = undefined;
      this.syncProcessStatus.set(null);
      this.incomeLoading.set(false); this.expenseLoading.set(false);
      this.incomeLoadFailed.set(false); this.expenseLoadFailed.set(false);
      this.activeTransactionFilters = null;
      this.transactionQueryKey = undefined;
      this.clearTransactionSnapshots();
      this.filterData.set(null); this.selectedValue = ['classification', 'notClassification'];
    } else if (connected === true && previous === false) this.startSyncStatusPolling();
  }
  ionViewWillEnter(): void { this.readConnectionState(); }
  tableEmptyText(readFailed = false): string {
    if (readFailed) return 'לא הצלחנו לטעון את התנועות. אפשר לנסות שוב.';
    return this.hasOpenBanking() === false && !this.isLoadingStateTable() && !this.syncProcessStatus() &&
      !this.transactionsLoadFailed()
      ? 'אין נתונים כי אין חיבור לבנקאות פתוחה' : 'אויש, לא מצאנו את מה שחיפשת';
  }
  private consentOwner?: string;

  connectToOpenBanking(): void {
    if (this.isDelegatedClientView() || !this.accessHandler.handleFeatureAccess(AppFeature.OPEN_BANKING_CONNECT).allowed) return;
    this.consentOwner = this.authService.getCurrentAuthUser()?.uid;
    this.consentChecked.set(false); this.consentDialogVisible.set(true);
  }
  confirmConsentAndConnect(): void {
    const owner = this.consentOwner;
    if (!this.consentDialogVisible() || !this.consentChecked() || !owner || owner !== this.authService.getCurrentAuthUser()?.uid) return;
    if (this.isDelegatedClientView() || !this.accessHandler.handleFeatureAccess(AppFeature.OPEN_BANKING_CONNECT).allowed) return;
    this.consentDialogVisible.set(false); void this.router.navigate(['/billing/open-banking'], { info: new BankingConsentNavigation(owner) });
  }

  @ViewChild('filterPanelRef') filterPanelRef!: ElementRef;
  // PrimeNG 19 uses data-pc-section="panel" on every overlay panel appended to body.
  // Also include legacy class names for PrimeNG 17/18 and named classes for belt-and-suspenders.
  private readonly OVERLAY_SEL = [
    '[data-pc-section="panel"]',      // PrimeNG 19: all overlay panels
    '[data-pc-section="overlay"]',    // PrimeNG 19: p-overlay wrapper
    '.p-select-overlay',              // PrimeNG 19: p-select
    '.p-multiselect-overlay',         // PrimeNG 19: p-multiselect
    '.p-datepicker-panel',            // PrimeNG 19: p-datepicker
    '.p-dropdown-panel',              // PrimeNG 17/18 compat
    '.p-multiselect-panel',           // PrimeNG 17/18 compat
    '.p-datepicker',                  // PrimeNG 17/18 compat
    '.p-overlaypanel',
    '.p-autocomplete-panel',
  ].join(', ');

  isInPrimeOverlay(e: Event): boolean {
    // composedPath() captures the live event path at dispatch time — elements retain
    // their attributes even if PrimeNG removes the overlay from the DOM during bubbling.
    // Use matches() (not closest()) so we test each node in the path exactly once
    // without re-walking ancestors that are already covered by the iteration.
    const path = (e as any).composedPath?.() as (HTMLElement | EventTarget)[] | undefined;
    if (path?.length) {
      return path.some(n => {
        const el = n as HTMLElement;
        return typeof el?.matches === 'function' && el.matches(this.OVERLAY_SEL);
      });
    }
    // Fallback for browsers without composedPath
    const t = e.target as HTMLElement | null;
    return !!t?.closest?.(this.OVERLAY_SEL);
  }
  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent) {
    const clickedInside = this.filterPanelRef?.nativeElement.contains(event.target);
    const clickedFilterButton = (event.target as HTMLElement).closest('.sort-button');
    if (!clickedInside && !clickedFilterButton && !this.isInPrimeOverlay(event) && this.visibleFilterPannel()) {
      this.visibleFilterPannel.set(false); // 👈 close the panel
    }
  }

  equipmentList: ISelectItem[] = [{ name: "לא", value: 0 }, { name: "כן", value: 1 }];
  destroy$ = new Subject<void>();
  reportingPeriodType = ReportingPeriodType;
  bussinesesList: ISelectItem[] = [];

  mobileCardConfig: IMobileCardConfig = {
    primaryFields:    [TransactionsOutcomesColumns.NAME],
    highlightedField:  TransactionsOutcomesColumns.SUM,
    dateField:         TransactionsOutcomesColumns.BILL_DATE,
    hiddenFields:      [],
    highlightedValueFormat: 'plain'
  };

  // ─── Sync status table state ─────────────────────────────────────────────────
  /** Passed to generic-table via [processStatus]. null = normal rendering. */
  readonly syncProcessStatus = signal<'running' | 'failed' | null>(null);
  /** Emitting on this Subject cancels the current polling session so a new one can start cleanly. */
  private readonly restartPolling$ = new Subject<void>();
  private readonly disconnectedReads$ = new Subject<void>();
  private transactionReads?: Subscription;
  private activeTransactionFilters: any = null;
  private transactionQueryKey?: string;
  private lastIncomeRows?: ITransactionData[];
  private lastExpenseRows?: ITransactionData[];
  readonly incomeSnapshotReady = signal(false);
  readonly expenseSnapshotReady = signal(false);

  // ─── Row-level action loading state ─────────────────────────────────────────
  @ViewChild(QuickClassificationComponent) quickClassification?: QuickClassificationComponent;


  // ─── Row actions: expenses (incomeMode = false) ──────────────────────────────
  expenseRowActions: IGenericTableAction[] = [
    {
      name: 'restoreRejected', icon: 'pi pi-undo', title: 'בטל דחייה',
      showWhen: row => row['isRejected'] === true && row['canManageExpenses'] !== false && !row['confirmed'] && !row['isLocked'],
      isLoading: () => this.restoringRejectedTransaction(),
      action: (_, row) => this.restoreRejectedTransaction(row),
    },
    {
      name: 'associate',
      icon: 'pi pi-link',
      title: 'שייך לחשבון',
      showWhen: (row) => row['billName'] === 'לא שוייך',
      action: (_, row) => row && this.onAssociateAccount(row),
    },
    {
      name: 'classify',
      icon: 'pi pi-tag',
      title: 'סיווג תנועה',
      showWhen: (row) => row['billName'] !== 'לא שוייך' && (row['canManageExpenses'] !== false || !row['confirmed']),
      action: (_, row) => row && this.onClassifyTransaction(row, false),
    },
    {
      name: 'quickClassify',
      icon: 'pi pi-bolt',
      title: 'סיווג מהיר',
      showWhen: (row) => row['billName'] !== 'לא שוייך' && (row['canManageExpenses'] !== false || !row['confirmed']),
      showLoadingOnTrigger: true,
      isLoading: row => this.quickClassification?.loadingFor(row) ?? false,
      action: (_, row) => row && this.onQuickClassify(row),
    },
  ];

  readonly restoringRejectedTransaction = signal(false);

  restoreRejectedTransaction(row: IRowDataTable): void {
    const businessNumber = row['__businessNumberRaw'];
    const transactionId = row['slimTransactionId'];
    if (!businessNumber || !transactionId || row['canManageExpenses'] === false || this.restoringRejectedTransaction()) return;
    this.restoringRejectedTransaction.set(true);
    this.transactionService.restoreRejectedTransaction(String(businessNumber), Number(transactionId)).subscribe({
      next: () => {
        this.restoringRejectedTransaction.set(false);
        this.getTransactions(this.filterData());
        this.messageService.add({ severity: 'success', summary: 'הדחייה בוטלה', detail: 'התנועה תיבדק שוב לאישור בהתאם לסיווג שלה', key: 'br' });
      },
      error: err => {
        this.restoringRejectedTransaction.set(false);
        this.messageService.add({ severity: 'error', summary: 'ביטול הדחייה נכשל', detail: err?.error?.message ?? 'נסה שוב', key: 'br' });
      },
    });
  }

  // ─── Row actions: incomes (incomeMode = true) ────────────────────────────────
  incomeRowActions: IGenericTableAction[] = [
    {
      name: 'associate',
      icon: 'pi pi-link',
      title: 'שייך לחשבון',
      showWhen: (row) => row['billName'] === 'לא שוייך',
      action: (_, row) => row && this.onAssociateAccount(row),
    },
    {
      name: 'classify',
      icon: 'pi pi-tag',
      title: 'סיווג תנועה',
      showWhen: (row) => row['billName'] !== 'לא שוייך' && (row['canManageExpenses'] !== false || !row['confirmed']),
      action: (_, row) => row && this.onClassifyTransaction(row, true),
    },
    {
      name: 'quickClassify',
      icon: 'pi pi-bolt',
      title: 'סיווג מהיר',
      showWhen: (row) => row['billName'] !== 'לא שוייך' && (row['canManageExpenses'] !== false || !row['confirmed']),
      showLoadingOnTrigger: true,
      isLoading: row => this.quickClassification?.loadingFor(row) ?? false,
      action: (_, row) => row && this.onQuickClassify(row),
    },
  ];


  // editFieldsNamesExpenses: IColumnDataTable<TransactionsOutcomesColumns, TransactionsOutcomesHebrewColumns>[] = [
  //   { name: TransactionsOutcomesColumns.BUSINESS_NUMBER, value: TransactionsOutcomesHebrewColumns.businessNumber, type: FormTypes.DDL, listItems: this.bussinesesList },
  //   { name: TransactionsOutcomesColumns.IS_RECOGNIZED, value: TransactionsOutcomesHebrewColumns.isRecognized, type: FormTypes.DDL, listItems: this.equipmentList },
  //   { name: TransactionsOutcomesColumns.IS_EQUIPMENT, value: TransactionsOutcomesHebrewColumns.isEquipment, type: FormTypes.DDL, listItems: this.equipmentList },
  //   { name: TransactionsOutcomesColumns.REDUCTION_PERCENT, value: TransactionsOutcomesHebrewColumns.reductionPercent, type: FormTypes.NUMBER },
  //   { name: TransactionsOutcomesColumns.TAX_PERCENT, value: TransactionsOutcomesHebrewColumns.totalTax, type: FormTypes.NUMBER },
  //   { name: TransactionsOutcomesColumns.VAT_PERCENT, value: TransactionsOutcomesHebrewColumns.totalVat, type: FormTypes.NUMBER },
  //   { name: TransactionsOutcomesColumns.NAME, value: TransactionsOutcomesHebrewColumns.name, type: FormTypes.TEXT },
  //   { name: TransactionsOutcomesColumns.BILL_NUMBER, value: TransactionsOutcomesHebrewColumns.paymentIdentifier, type: FormTypes.TEXT },
  //   { name: TransactionsOutcomesColumns.BILL_NAME, value: TransactionsOutcomesHebrewColumns.billName, type: FormTypes.TEXT, cellRenderer: ICellRenderer.BILL },
  //   { name: TransactionsOutcomesColumns.CATEGORY, value: TransactionsOutcomesHebrewColumns.category, type: FormTypes.TEXT, cellRenderer: ICellRenderer.CATEGORY },
  //   { name: TransactionsOutcomesColumns.SUBCATEGORY, value: TransactionsOutcomesHebrewColumns.subCategory, type: FormTypes.TEXT, cellRenderer: ICellRenderer.SUBCATEGORY },
  //   { name: TransactionsOutcomesColumns.SUM, value: TransactionsOutcomesHebrewColumns.sum, type: FormTypes.NUMBER },
  //   { name: TransactionsOutcomesColumns.BILL_DATE, value: TransactionsOutcomesHebrewColumns.billDate, type: FormTypes.DATE },
  // ];

  // ─── Column definitions: single source of truth is BASE_TRANSACTION_COLUMNS ──
  fieldsNamesExpenses = computed<IColumnDataTable<TransactionsOutcomesColumns, TransactionsOutcomesHebrewColumns>[]>(() =>
    buildTransactionColumns({ businessStatus: this.businessStatus(), isOnlyEmployer: this.isOnlyEmployer() })
  );

  fieldsNamesIncome = computed<IColumnDataTable<TransactionsOutcomesColumns, TransactionsOutcomesHebrewColumns>[]>(() =>
    buildTransactionColumns({ businessStatus: this.businessStatus(), isOnlyEmployer: this.isOnlyEmployer(), incomeTable: true })
  );




  readonly bunnerImagePosition = bunnerImagePosition;
  readonly buttonSize = ButtonSize;
  readonly buttonColor = ButtonColor;
  readonly ButtonClass = ButtonClass;



  visibleAccountAssociationDialog: WritableSignal<boolean> = signal<boolean>(false);
  visibleAddBill: WritableSignal<boolean> = signal<boolean>(false);
  visibleClassifyTran = signal<boolean>(false);
  visibleAddCategory: WritableSignal<boolean> = signal<boolean>(false);
  subCategoryMode = signal<boolean>(false);
  categoryName = signal<string>("");
  readonly incomeLoading = signal(false);
  readonly expenseLoading = signal(false);
  readonly isLoadingStateTable = computed(() => this.incomeLoading() || this.expenseLoading());
  filteredExpensesData = signal<IRowDataTable[]>(null);
  filteredIncomesData = signal<IRowDataTable[]>(null);
  visibleFilterPannel = signal(false);
  isOnlyEmployer = signal<boolean>(false);
  businessStatus = signal<BusinessStatus>(BusinessStatus.NO_BUSINESS);


  // visibleAddSubCategory: WritableSignal<boolean> = signal<boolean>(false);
  leftPanelData = signal<IRowDataTable>(null); // Data for all version of left panels
  selectedValue: string[] = ['classification', 'notClassification'];
  // selectedValue = signal<string | null>(null);
  rows: IRowDataTable[];
  tableActionsExpense: ITableRowAction[];
  tableActionsIncomes: ITableRowAction[];
  classifyDisplayOptions = [{ value: 'classification', name: 'סווג' }, { value: 'notClassification', name: 'טרם סווג' }];
  transactionsForm: FormGroup;
  incomeForm: FormGroup;
  expensesForm: FormGroup;
  editRowExpenseForm: FormGroup;
  editRowIncomeForm: FormGroup;
  isOpen: boolean = false;
  incomesData: IRowDataTable[] = [];
  expensesData: IRowDataTable[] = [];
  addPayment: boolean = false;
  selectBill: string;
  accountsList = signal<ISelectItem[]>([]);
  filterData = signal<any>(null);
  incomeMode = signal<boolean>(false);
  sourcesList: string[] = [];
  selectedFile: File = null;
  checkClassifyBill: boolean = true;
  listCategory: ISelectItem[];
  listFilterCategory: ISelectItem[] = [{ value: null, name: 'הכל' }];
  originalSubCategoryList: ISubCategory[];
  expenseDataService = inject(ExpenseDataService);
  myIcon: string;

  filterByExpense: string = "";
  filterByIncome: string = "";
  userData: IUserData;
  businessSelect: string = "";


  private readonly destroyRef = inject(DestroyRef);
  private readonly syncStatusService = inject(SyncStatusService);
  private messageService = inject(MessageService);

  constructor(private router: Router, private formBuilder: FormBuilder, private modalController: ModalController, private dateService: DateService, private transactionService: TransactionsService, private authService: AuthService, private genericService: GenericService) {
    this.transactionService.classificationsChanged$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(owner => {
      if (!this.isDelegatedClientView() && this.authService.getCurrentAuthUser()?.uid === owner) this.getTransactions(this.filterData());
    });
    this.transactionService.cashflowPreferencesChanged$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      if (this.hasOpenBanking() !== false) this.getTransactions(this.filterData());
    });
    this.clientPanel.selectedClientId$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.readConnectionState());
    this.authService.ownerProfileUpdates$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(profile => {
      if (profile && !this.isDelegatedClientView() && this.authService.getCurrentAuthUser()?.uid === profile.firebaseId)
        this.setConnectionState(!!profile.hasOpenBanking);
    });

    this.transactionsForm = this.formBuilder.group({
      reportingPeriodType: new FormControl(
        '', Validators.required,
      ),
      month: new FormControl(
        '', [],
      ),
      year: new FormControl(
        '', [],
      ),
      startDate: new FormControl(
        '', [],
      ),
      endDate: new FormControl(
        '', [],
      ),
      accounts: new FormControl(
        '', Validators.required,
      )
    });

    this.incomeForm = this.formBuilder.group({
      incomeType: new FormControl(
        null,
      ),
      category: new FormControl(
        null,
      ),
    });

    this.expensesForm = this.formBuilder.group({
      expensesType: new FormControl(
        null,
      ),
      category: new FormControl(
        null,
      ),
    })

    this.editRowExpenseForm = this.formBuilder.group({
      [TransactionsOutcomesColumns.CATEGORY]: [0, Validators.required],
      [TransactionsOutcomesColumns.SUBCATEGORY]: [0, Validators.required],
      [TransactionsOutcomesColumns.IS_RECOGNIZED]: [0, Validators.required],
      [TransactionsOutcomesColumns.SUM]: ['', Validators.required],
      [TransactionsOutcomesColumns.TAX_PERCENT]: [0],
      [TransactionsOutcomesColumns.VAT_PERCENT]: [0],
      [TransactionsOutcomesColumns.BILL_DATE]: [Date, Validators.required,],
      [TransactionsOutcomesColumns.BILL_NAME]: ['', Validators.required,],
      [TransactionsOutcomesColumns.IS_EQUIPMENT]: [0, Validators.required],
      [TransactionsOutcomesColumns.REDUCTION_PERCENT]: [0],
      [TransactionsOutcomesColumns.NAME]: [''],
      [TransactionsOutcomesColumns.BILL_NUMBER]: [''],
      [TransactionsOutcomesColumns.BUSINESS_NUMBER]: ['', Validators.required],
    });

    this.editRowIncomeForm = this.formBuilder.group({
      [TransactionsOutcomesColumns.NAME]: [''],
      [TransactionsOutcomesColumns.BILL_NUMBER]: [''],
      [TransactionsOutcomesColumns.BILL_NAME]: ['', Validators.required,],
      [TransactionsOutcomesColumns.CATEGORY]: [0, Validators.required],
      [TransactionsOutcomesColumns.SUBCATEGORY]: [0, Validators.required],
      [TransactionsOutcomesColumns.SUM]: ['', Validators.required],
      [TransactionsOutcomesColumns.BILL_DATE]: [Date, Validators.required,],
      [TransactionsOutcomesColumns.MONTH_REPORT]: ['', Validators.required],
      [TransactionsOutcomesColumns.BUSINESS_NUMBER]: ['', Validators.required],
    });
  }


  async ngOnInit(): Promise<void> {
    this.filterData = this.transactionService.filterData;
    this.readConnectionState();
    this.startSyncStatusPolling();
    this.userData = this.authService.getUserDataFromLocalStorage();
    this.bussinesesList.push({ name: this.userData?.businessName, value: this.userData?.businessNumber });
    this.bussinesesList.push({ name: this.userData?.spouseBusinessName, value: this.userData?.spouseBusinessNumber });
    console.log(this.userData);

    if (this.userData.employmentStatus === 'employee' && this.userData.spouseEmploymentStatus === 'employee' || null) {
      this.isOnlyEmployer.set(true);
    }
    if (this.userData.businessStatus === BusinessStatus.MULTI_BUSINESS) {
      this.businessStatus.set(BusinessStatus.MULTI_BUSINESS);
    }
    else if (this.userData.businessStatus === BusinessStatus.SINGLE_BUSINESS) {
      this.businessStatus.set(BusinessStatus.SINGLE_BUSINESS);
    }

    this.transactionService.getAllBills();
    this.accountsList = this.transactionService.accountsList;
    this.getCategory();
  }

  /**
   * Sole gatekeeper for when data may be fetched.
   *
   * Reacts immediately to the first emitted status — no seenRunning guard needed
   * because the backend never returns 'empty' to the frontend.
   *
   * running   → show loading state, keep polling
   * completed → fetch data once, clear loading state, stop polling
   * failed    → show error state, clear current data, stop polling
   * error     → treat as failed, stop polling
   *
   * hasFetched prevents a duplicate fetch if 'completed' is somehow emitted twice.
   * takeWhile(..., inclusive=true) ensures the terminal emission is processed before
   * the stream completes.
   */
  private startSyncStatusPolling(timeoutRetryCount = 0, previousRunId?:string|null): void {
    // Cancels any previous polling session before starting a new one.
    // takeUntil(restartPolling$) in the pipe completes the old stream on this signal.
    this.restartPolling$.next();
    if (this.hasOpenBanking() === false) return;

    if (!this.transactionReads) this.getTransactions(this.activeTransactionFilters);

    let hasFetched = false;

    this.syncStatusService.getSyncStageStream()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        takeUntil(this.restartPolling$),
        takeWhile(
          ({ stageState }) => !stageState || stageState.processStatus === 'running' || isPreviousPullResult(stageState,previousRunId),
          /* inclusive */ true,
        ),
        catchError(err => {
          // Only fires when the client gives up polling locally (see
          // pollUntilDone's 10-min ceiling) — a genuine backend
          // processStatus:'failed' is handled below, not here. A sync that's
          // still running server-side shouldn't look like a failure, so
          // don't wipe data; quietly restart polling once before giving up.
          if (timeoutRetryCount === 0) {
            console.warn('[Transactions] Sync status poll timed out — retrying once before giving up', err);
            this.syncProcessStatus.set('running');
            setTimeout(() => this.startSyncStatusPolling(timeoutRetryCount + 1,previousRunId), 3000);
          } else {
            console.warn('[Transactions] Sync status poll timed out again — giving up without clearing data', err);
            this.messageService.add({
              severity: 'warn',
              summary: 'הסנכרון לוקח זמן רב מהצפוי',
              detail: 'התנועות עשויות להופיע עם רענון הדף בעוד מספר דקות.',
              life: 10_000,
              key: 'br',
            });
          }
          return EMPTY;
        }),
      )
      .subscribe(({ stageState }) => {
        if(isPreviousPullResult(stageState,previousRunId))return;
        if (!stageState) {
          // null = transient HTTP error during polling — keep current state, don't fail
          return;
        }

        const status = stageState.processStatus;
        this.bankingError.set(stageState.supportError ?? null);

        if (status === 'running') {
          this.syncProcessStatus.set('running');
        } else if (status === 'completed') {
          this.syncProcessStatus.set(null);
          if (!hasFetched) {
            hasFetched = true;
            this.getTransactions(this.activeTransactionFilters);
          }
        } else if (status === 'failed') {
          this.syncProcessStatus.set('failed');
          // Preserve existing data when a refresh fails.
        }
      });
  }

  /**
   * Called when the generic-table retry button is clicked.
   * Explicitly triggers a backend sync, shows the loading state immediately,
   * then restarts the polling/fetch orchestration.
   *
   * Both 'started' and 'running' (was 'already_running') responses are treated
   * identically — a sync is in progress, so we poll for it.
   */
  onSyncTriggered(): void {
    if (this.hasOpenBanking() === false) return;
    this.syncProcessStatus.set('running');
    this.syncStatusService.triggerSync()
      .pipe(take(1), takeUntil(this.disconnectedReads$))
      .subscribe({
        next: () => { if (this.hasOpenBanking() !== false) this.startSyncStatusPolling(); },
        error: (err) => {
          if (this.hasOpenBanking() === false) return;
          console.error('[Transactions] triggerSync failed during retry:', err);
          this.syncProcessStatus.set('failed');
          // Keep readable rows when starting a refresh fails.
        },
      });
  }

  ngOnDestroy() {
    this.destroy$.next();
    this.destroy$.complete();
    this.transactionService.filterData.set(null);
  }

  setFormValidators(event): void {
    console.log("event in perid type transaction: ", event.value);
    switch (event.value) {
      case this.reportingPeriodType.ANNUAL:
        this.transactionsForm.controls['month']?.setValidators([]);// for reset month control
        this.transactionsForm.controls['startDate']?.setValidators([]);// for reset month control
        this.transactionsForm.controls['endDate']?.setValidators([]);// for reset month control
        this.transactionsForm.controls['year']?.setValidators([Validators.required]);
        // this.transactionsForm.controls['year']?.updateValueAndValidity();
        Object.values(this.transactionsForm.controls).forEach((control) => {
          control.updateValueAndValidity();

        });
        console.log(this.transactionsForm);
        break;

      case this.reportingPeriodType.DATE_RANGE:
        this.transactionsForm.controls['year']?.setValidators([]);// for reset year control
        this.transactionsForm.controls['month']?.setValidators([]);// for reset month control
        this.transactionsForm.controls['startDate']?.setValidators([Validators.required]);
        this.transactionsForm.controls['startDate']?.updateValueAndValidity();
        this.transactionsForm.controls['endDate']?.setValidators([Validators.required]);
        // this.transactionsForm.controls['endDate']?.updateValueAndValidity();
        Object.values(this.transactionsForm.controls).forEach((control) => {
          control.updateValueAndValidity();
        });
        console.log(this.transactionsForm);
        break;

      case this.reportingPeriodType.BIMONTHLY:
      case this.reportingPeriodType.MONTHLY:
        this.transactionsForm.controls['startDate']?.setValidators([]);
        this.transactionsForm.controls['endDate']?.setValidators([]);
        this.transactionsForm.controls['month']?.setValidators([Validators.required]);
        this.transactionsForm.controls['year']?.setValidators([Validators.required]);
        Object.values(this.transactionsForm.controls).forEach((control) => {
          control.updateValueAndValidity();
        });
        console.log(this.transactionsForm);
    }

  }

  renameFields(obj: any): any {
    return {
      value: obj.id,
      name: obj.billName,
    };
  }

  onOpenClicked(event: boolean): void {
    this.isOpen = event
  }

  openFilterDialod(): void {
    this.visibleFilterPannel.set(!this.visibleFilterPannel());
  }

  getTransactions(filters: any | null): void {
    if (this.hasOpenBanking() === false) return;
    console.log("filters: ", filters);

    this.transactionReads?.unsubscribe();
    this.transactionReads = new Subscription();
    this.activeTransactionFilters = filters;
    const periodType = filters?.periodType;
    let accounts: ISelectItem[] = filters?.account || null;
    let categories: ISelectItem[] = filters?.category;
    let sources: ISelectItem[] = filters?.sources;
    let startDate: string;
    let endDate: string;

    let accountsNames: string[] = accounts?.map((account: ISelectItem) => account.value as string);
    console.log("accountsNames: ", accountsNames);

    let categoriesName: string[] = categories?.map((category: ISelectItem) => category.value as string);
    let sourcesName: string[] = sources?.map((source: ISelectItem) => source.value as string);
    // === Setting the date
    if (!filters) { // For default table.
      const today = new Date();
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(today.getDate() - 29); // כולל היום = 30 ימים

      ({ startDate, endDate } = this.dateService.getStartAndEndDates(
        this.reportingPeriodType.DATE_RANGE,
        null,
        null,
        thirtyDaysAgo.toISOString(),
        today.toISOString()
      ));

    }
    else {
      switch (periodType) {
        case this.reportingPeriodType.MONTHLY:
          ({ startDate, endDate } = this.dateService.getStartAndEndDates(this.reportingPeriodType.MONTHLY, filters?.year, filters?.month, null, null));
          break;
        case this.reportingPeriodType.BIMONTHLY:
          ({ startDate, endDate } = this.dateService.getStartAndEndDates(this.reportingPeriodType.BIMONTHLY, filters?.year, filters?.bimonth, null, null));
          break;
        case this.reportingPeriodType.ANNUAL:
          ({ startDate, endDate } = this.dateService.getStartAndEndDates(this.reportingPeriodType.ANNUAL, filters?.year, null, null, null));
          break;
        case this.reportingPeriodType.DATE_RANGE:
          ({ startDate, endDate } = this.dateService.getStartAndEndDates(this.reportingPeriodType.DATE_RANGE, null, null, filters?.startDate, filters?.endDate));
          break;
        default:
          const today = new Date();
          const thirtyDaysAgo = new Date();
          thirtyDaysAgo.setDate(today.getDate() - 29); // כולל היום = 30 ימים

          ({ startDate, endDate } = this.dateService.getStartAndEndDates(
            this.reportingPeriodType.DATE_RANGE,
            null,
            null,
            thirtyDaysAgo.toISOString(),
            today.toISOString()
          ));
          break;
      }
    }
    // === End setting the date //
    // For dont send empty arrays to the backend
    accountsNames = accountsNames?.length ? accountsNames : null;
    categoriesName = categoriesName?.length ? categoriesName : null;
    sourcesName = sourcesName?.length ? sourcesName : null;

    this.reportStart.set(startDate ? new Date(startDate) : null);
    const queryKey = JSON.stringify([this.authService.getCurrentAuthUser()?.uid,
      this.clientPanel.getSelectedClientId(), this.authService.getActiveBusinessNumber(),
      startDate, endDate, accountsNames, categoriesName, sourcesName]);
    if (this.transactionQueryKey !== queryKey) {
      this.transactionQueryKey = queryKey;
      this.clearTransactionSnapshots();
    }

    const incomeData$ = this.transactionService.getIncomeTransactionsData(startDate, endDate, accountsNames, categoriesName, sourcesName);

    const expensesData$ = this.transactionService.getExpenseTransactionsData(startDate, endDate, accountsNames, categoriesName, sourcesName);

    this.readTransactionTable(incomeData$, this.incomeLoading, this.incomeLoadFailed, rows => {
      this.incomeSnapshotReady.set(true);
      if (isEqual(this.lastIncomeRows, rows)) return;
      this.lastIncomeRows = rows;
      this.incomesData = this.handleTableData(rows);
      this.filteredIncomesData.set(this.filterClassifiedRows(this.incomesData));
    });
    this.readTransactionTable(expensesData$, this.expenseLoading, this.expenseLoadFailed, rows => {
      this.expenseSnapshotReady.set(true);
      if (isEqual(this.lastExpenseRows, rows)) return;
      this.lastExpenseRows = rows;
      this.expensesData = this.handleTableData(rows);
      this.filteredExpensesData.set(this.filterClassifiedRows(this.expensesData));
    });
  }

  private clearTransactionSnapshots(): void {
    this.lastIncomeRows = undefined;
    this.lastExpenseRows = undefined;
    this.incomeSnapshotReady.set(false);
    this.expenseSnapshotReady.set(false);
    this.incomesData = [];
    this.expensesData = [];
    this.filteredIncomesData.set([]);
    this.filteredExpensesData.set([]);
  }

  private readTransactionTable(
    source: Observable<ITransactionData[]>, loading: WritableSignal<boolean>,
    failed: WritableSignal<boolean>, publish: (rows: ITransactionData[]) => void,
  ): void {
    loading.set(true);
    failed.set(false);
    this.transactionReads!.add(source.pipe(
      takeUntilDestroyed(this.destroyRef),
      takeUntil(this.disconnectedReads$),
      finalize(() => loading.set(false)),
    ).subscribe({
      next: rows => {
        loading.set(false);
        publish(rows);
      },
      error: () => { failed.set(true); this.quickClassification?.onRefreshError(); },
    }));
  }

  columnsOrderByFunc(a, b): number {

    const columnsOrder = [
      'name',
      'paymentIdentifier',
      'billName',
      'category',
      'subCategory',
      'sum',
      'billDate',
      'isRecognized',
      'vatReportingDate',
      'note2',
      // 'businessName',
    ];

    const indexA = columnsOrder.indexOf(a.key);
    const indexB = columnsOrder.indexOf(b.key);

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


  handleTableData(data: ITransactionData[]) {
    const rows = [];
    //const businesses = this.genericService.businesses();
    const businesses = this.genericService.businessSelectItems();
    console.log("🚀 ~ TransactionsPage ~ handleTableData ~ businesses:", businesses)

    if (data.length) {

      data.forEach((row: ITransactionData) => {
        const { userId, ...data } = row;
        data.classificationSourceLabel=row.classificationSource==='SYSTEM'?'המערכת':row.classificationSource==='USER'?'המשתמש':row.category?'מקור לא ידוע':'—';
        if ((row as any).excludedFromCashflow) data.name = String(data.name ?? '') + ' · מוחרג מהתזרים';
        if ((row as any).isRejected) data.name = String(data.name ?? '') + ' · נדחתה כהוצאה';
        data.billName ? null : (data.billName = "לא שוייך", this.checkClassifyBill = false);
        data.category ? null : data.category = "טרם סווג";
        data.subCategory ? null : data.subCategory = "טרם סווג";
        // Resolve "תקופת דיווח" display BEFORE transforming isRecognized to a Hebrew string,
        // so we can still read the underlying boolean.
        if (!data.isRecognized) {
          data.vatReportingDate = "לא מוכר";
        } else if (!data.vatReportingDate) {
          data.vatReportingDate = "טרם דווח";
        }
        data.isRecognized ? data.isRecognized = "כן" : data.isRecognized = "לא"
        data.isEquipment ? data.isEquipment = "כן" : data.isEquipment = "לא"
        data.sum = `${this.getCurrencySymbol((data as any).currency)}${this.genericService.addComma(Math.abs(Number(data.sum)))}`;
        data.note2 ? null : data.note2 = "--";
        const rawBusinessNumber = data.businessNumber;
        (data as IRowDataTable & { __businessNumberRaw?: string }).__businessNumberRaw =
          rawBusinessNumber != null && rawBusinessNumber !== ''
            ? String(rawBusinessNumber)
            : undefined;
        const matchedBusiness = businesses.find(b => b.value === data.businessNumber);
        data.businessNumber = String(matchedBusiness ? matchedBusiness.name : "לא משוייך");
        rows.push(data);
      }
      )
    }
    return rows;
  }

  getCategory(): void {
    // The transactions page hosts both income and expense tables and sends the
    // same `categories` filter to both endpoints. Load income + expense
    // categories so the user can filter rows on either side.
    forkJoin([
      this.expenseDataService.getcategry(null, true),
      this.expenseDataService.getcategry(null, false),
    ])
      .pipe(
        takeUntil(this.destroy$),
        map(([expenses, incomes]) => [...expenses, ...incomes].map((item: any) => ({
          name: item.categoryName,
          value: item.categoryName,
        })))
      )
      .subscribe((res) => {
        this.listCategory = res;
        this.listFilterCategory.push(...res);
      })
  }


  // ─── Row-action handlers (moved from GenericTable) ───────────────────────────

  onAssociateAccount(row: IRowDataTable): void {
    this.visibleAccountAssociationDialog.set(true);
    this.leftPanelData.set(row);
  }

  onClassifyTransaction(row: IRowDataTable, incomeMode: boolean): void {
    console.log("🚀 ~ TransactionsPage ~ onClassifyTransaction ~ row:", row)
    const rawBn = row?.['__businessNumberRaw'];
    if (rawBn != null && String(rawBn).trim() !== '') {
      this.authService.setActiveBusinessNumber(String(rawBn));
    } else {
      this.authService.setActiveBusinessNumberByName(row.businessNumber as string);
    }
    this.visibleClassifyTran.set(true);
    this.leftPanelData.set(row);
    this.incomeMode.set(incomeMode);
  }

  onQuickClassify(row: IRowDataTable): void {
    this.quickClassification?.open(row);
  }

  // ─── GenericTable output handlers (kept for dialog responses) ────────────────

  openAccountAssociation(event: { state: boolean, data: IRowDataTable }): void {
    this.visibleAccountAssociationDialog.set(event.state);
    this.leftPanelData.set(event.data);
  }

  openAddBill(event: any): void {
    this.visibleAddBill.set(event);
  }

  openClassifyTran(event: { state: boolean, data: IRowDataTable, incomeMode: boolean }): void {
    this.visibleClassifyTran.set(event.state);
    this.leftPanelData.set(event.data);
    this.incomeMode.set(event.incomeMode);
  }

  readonly categoryRow = signal<IRowDataTable | undefined>(undefined);

  openAddCategory(event: { state: boolean, subCategoryMode: boolean, data: IRowDataTable, category?: string }): void {
    console.log("🚀 ~ TransactionsPage ~ openAddCategory ~ event:", event.data)
    this.visibleAddCategory.set(event.state);
    this.subCategoryMode.set(event.subCategoryMode);
    this.categoryRow.set(event.data);
    this.categoryName.set(event.category);
  }

  closeAccountAssociation(event: { visible: boolean, data: boolean }): void {
    this.visibleAccountAssociationDialog.set(event.visible);
    event.data ? this.getTransactions(this.filterData()) : null; // TODO: get transactions by the filters!!
  }

  closeAddBill(event: { visible: boolean, data?: boolean }): void {
    this.visibleAddBill.set(event.visible);
  }

  closeClassyfyTran(event: { visible: boolean, data: boolean }): void {
    this.visibleClassifyTran.set(event.visible);
    event.data ? this.getTransactions(this.filterData()) : null; // TODO: get transactions by the filters!!
  }

  closeAddCategory(event: { visible: boolean, data?: boolean }): void {
    this.visibleAddCategory.set(event.visible);
    if (event.data) {
      this.transactionService.categoryListRefreshTrigger.update(value => value + 1);
    }
  }

  onAddBill(event: FormGroup): void {
    // console.log("🚀 ~ onAddBill ~ event:", event);
    const accountName = event.controls?.['accountName']?.value;
    const businessNumber = event.controls?.['businessNumber']?.value;
    // console.log("businessbillNameNumber: ", accountName);
    // console.log("businessNumber: ", businessNumber);

    this.transactionService.addBill(accountName, businessNumber)
      .pipe(
        finalize(() => this.genericService.dismissLoader()),
        catchError((err) => {
          console.log('err in add bill: ', err);
          const isConflict = err?.status === 409 || err?.error?.status === 409;
          if (isConflict) {
            this.messageService.add({
              severity: 'error',
              summary: 'שגיאה',
              detail: 'חשבון בשם הזה כבר קיים במערכת.',
              life: 5000,
              key: 'br'
            });
          } else {
            this.messageService.add({
              severity: 'error',
              summary: 'שגיאה',
              detail: 'אירעה שגיאה בהוספת החשבון. אנא נסה שנית.',
              life: 5000,
              key: 'br'
            });
          }
          return EMPTY;
        })
      )
      .subscribe(() => {
        this.transactionService.getAllBills();
        this.closeAddBill({ visible: false });
      });


  }

  applyFilters(filters: FormGroup): void {
    this.getTransactions(filters);
    this.visibleFilterPannel.set(false);
  }

  resetFilters(event: string): void {
    console.log("🚀 ~ resetFilters ~ event:", event);

    switch (event) {
      case 'time':
        this.filterData.update(current => {
          // Reset the time-related fields
          return {
            ...current,
            year: null,
            month: null,
            bimonth: null,
            startDate: null,
            endDate: null,
            periodType: null
          };
        });
        break;

      case 'account':
        this.filterData.update(current => ({
          ...current,
          account: []
        }));
        break;

      case 'category':
        this.filterData.update(current => ({
          ...current,
          category: []
        }));
        break;
    }

    // After resetting — always call getTransactions with updated filters
    this.getTransactions(this.filterData());
  }


  imageBunnerButtonClicked(event: any): void {
    this.router.navigate(['/reports'])
  }

  onQuickClassifyClicked(event: boolean): void {
    this.getTransactions(this.filterData());
  }

  selectOption(value: string) {
    const valueExist = this.selectedValue.some(v => v === value);

    if (valueExist) {
      this.selectedValue = this.selectedValue.filter(item => item !== value);
    } else {
      this.selectedValue.push(value);
    }

    this.classifyDataFilter();
  }

  classifyDataFilter(): void {
    this.filteredExpensesData.set(this.filterClassifiedRows(this.expensesData));
    this.filteredIncomesData.set(this.filterClassifiedRows(this.incomesData));
  }

  private filterClassifiedRows(rows: IRowDataTable[]): IRowDataTable[] {
    const classified = this.selectedValue.includes('classification');
    const unclassified = this.selectedValue.includes('notClassification');
    if (classified && unclassified) return rows;
    return rows.filter(row => row.category === 'טרם סווג' ? unclassified : classified);
  }

  private getCurrencySymbol(currency: string | null | undefined): string {
    switch (currency) {
      case 'USD': return '$';
      case 'EUR': return '€';
      case 'GBP': return '£';
      case 'ILS':
      default: return '₪';
    }
  }

}
