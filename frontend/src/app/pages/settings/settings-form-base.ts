import { israeliIdValidator } from 'src/app/shared/israeli-id';
import { allOrNoTransferDetails, transferFields } from '../../shared/transfer-details';
import { OpenBankingManagementComponent } from 'src/app/components/open-banking-management/open-banking-management.component';
import { savedConsentLabel, BankingSupportError, bankingRequestError } from 'src/app/components/open-banking-management/open-banking-error.component';
import { IGenericTableAction } from 'src/app/components/generic-table/table-actions';
import { Directive, computed, inject, OnInit, signal, ViewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { FormBuilder, FormGroup, Validators, AbstractControl, ValidationErrors } from '@angular/forms';
import { ISRAELI_PHONE_ERROR, israeliPhoneValidator } from 'src/app/shared/israeli-phone';
import { ButtonColor, ButtonSize } from 'src/app/components/button/button.enum';
import { AuthService } from 'src/app/services/auth.service';
import { GenericService } from 'src/app/services/generic.service';
import { AccessService } from 'src/app/services/access.service';
import { ModuleName } from 'src/app/shared/access-control';
import { MyPermissionsService, OwnerPermission } from 'src/app/services/my-permissions.service';
import { IUserData, Business, IChild, IColumnDataTable, IMobileCardConfig, IRowDataTable } from 'src/app/shared/interface';
import { ConfirmationService, MessageService } from 'primeng/api';
import { familyStatusOptionsList, employmentTypeOptionsList, businessTypeOptionsList, companyBusinessTypeOptionsList, businessFieldTypeOptionsList, BusinessProprietorRole, isExemptBusinessType, paymentIdentifierType, VATReportingType, TaxReportingType, inputsSize } from 'src/app/shared/enums';
import { TransactionsService } from 'src/app/pages/transactions/transactions.page.service';
import { SyncStatusService } from 'src/app/services/sync-status.service';
import { catchError, EMPTY, finalize, firstValueFrom, take } from 'rxjs';
import { DriveDocsService, MAX_UPLOAD_TO_INBOX_FILES } from 'src/app/services/drive-docs.service';
import { SETTINGS_TABS, shouldLoadOpenBankingAccountSources } from './settings-access.policy';
import {
  SHAAM_TSANDBOX_BUSINESS_NOT_ALLOWED,
  ShaamService,
} from 'src/app/services/shaam.service';
import {
  getBusinessNumberForProprietor,
  getBusinessProprietorOptions,
} from './business-proprietor';

type ShaamConnectionViewStatus =
  | 'loading'
  | 'connected'
  | 'disconnected'
  | 'reauth-required'
  | 'sandbox-blocked'
  | 'error';

@Directive()
export class SettingsFormBase implements OnInit {
  readonly bankingError = signal<BankingSupportError | null>(null);
  readonly phoneError = ISRAELI_PHONE_ERROR;
  authService = inject(AuthService);
  genericService = inject(GenericService);
  messageService = inject(MessageService);
  confirmationService = inject(ConfirmationService);
  myPermissionsService = inject(MyPermissionsService);
  transactionsService = inject(TransactionsService);
  syncStatusService = inject(SyncStatusService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  driveDocsService = inject(DriveDocsService);
  private readonly fb = inject(FormBuilder);
  private readonly accessService = inject(AccessService);
  private readonly shaamService = inject(ShaamService);

  /** sourceName of the account whose single-account pull is in flight (disables that row's button). */
  retryingSourceId = signal<string | null>(null);
  deletingSourceId = signal<number | null>(null);

  userData: IUserData | null = null;
  businesses = signal<Business[]>([]);
  children = signal<IChild[]>([]);
  savingBusinessId = signal<number | null>(null);
  savingPersonal = signal<boolean>(false);
  savingSpouse = signal<boolean>(false);
  savingChildren = signal<boolean>(false);
  addingBusiness = signal<boolean>(false);
  addBusinessModalVisible = signal<boolean>(false);
  uploadingDocsBusinessId = signal<number | null>(null);

  buttonSize = ButtonSize;
  buttonColor = ButtonColor;
  readonly inputsSize = inputsSize;
  isMobile = computed(() => this.genericService.isMobile());

  readonly tabs = computed(() => SETTINGS_TABS);
  readonly hasOpenBankingAccess = computed(() =>
    this.accessService.canAccessModule(ModuleName.OPEN_BANKING)
  );
  selectedTab: string = 'personal';

  familyStatusOptions = familyStatusOptionsList;
  employmentTypeOptions = employmentTypeOptionsList;
  nationalInsOptions = [
    { name: 'חייב',    value: true },
    { name: 'לא חייב', value: false },
  ];
  vatReportingOptions = [
    { name: 'חד חודשי',   value: VATReportingType.MONTHLY_REPORT },
    { name: 'דו חודשי',   value: VATReportingType.DUAL_MONTH_REPORT },
  ];
  taxReportingOptions = [
    { name: 'לא חייב',  value: TaxReportingType.NOT_REQUIRED },
    { name: 'חד חודשי', value: TaxReportingType.MONTHLY_REPORT },
    { name: 'דו חודשי', value: TaxReportingType.DUAL_MONTH_REPORT },
  ];
  businessFieldOptions = businessFieldTypeOptionsList;

  /** Exposed for the template (businessType !== EXEMPT check must also cover EXEMPT_PARTNERSHIP). */
  readonly isExemptBusinessType = isExemptBusinessType;

  /** Company users have no spouse/children/personal-family data — those sections are hidden. */
  isCompany(): boolean {
    return !!this.userData?.isCompany;
  }

  /** Business-type dropdown options differ for company vs. private users, same split as registration. */
  businessTypeOptions() {
    return this.isCompany() ? companyBusinessTypeOptionsList : businessTypeOptionsList;
  }

  proprietorOptions() {
    return getBusinessProprietorOptions(this.userData);
  }

  syncBusinessNumberToProprietor(
    form: FormGroup,
    proprietorRole: string | boolean,
  ): void {
    if (
      this.isCompany() ||
      (proprietorRole !== BusinessProprietorRole.PRIMARY &&
        proprietorRole !== BusinessProprietorRole.SPOUSE)
    ) {
      return;
    }

    form.get('businessNumber')?.setValue(
      getBusinessNumberForProprietor(this.userData, proprietorRole),
    );
  }

  // ─── Reactive Forms ───
  personalFormGroup  = this.buildPersonalForm();
  spouseFormGroup    = this.buildSpouseForm();
  addBusinessFormGroup  = this.buildAddBusinessForm();
  addPermissionFormGroup = this.buildAddPermissionForm();
  childrenFormArray  = this.fb.array<FormGroup>([]);
  businessesFormArray = this.fb.array<FormGroup>([]);

  /** ההרשאות שלי */
  myPermissions = signal<OwnerPermission[]>([]);
  permissionsLoading = signal(false);
  permissionsError = signal('');
  revokingPermissionId = signal<number | null>(null);
  private permissionsRequestId = 0;

  /** Account sources (credit cards + bank accounts) from backend `transactions/source` table. */
  @ViewChild('bankingManagement') bankingManagement?: OpenBankingManagementComponent;
  accountSourcesLoading = signal(false);
  accountSources = signal<
    { sourceRecordId?: number; connectionRole?: 'primary' | 'spouse'; sourceName: string; sourceType: paymentIdentifierType; billName: string | null; hasConsent: boolean; isDirect: boolean | null }[]
  >([]);

  /** Invoice-allocation OAuth status, keyed by issuer business number. */
  shaamConnectionStatuses = signal<Record<string, ShaamConnectionViewStatus>>({});
  connectingShaamBusinessNumber = signal<string | null>(null);

  /** Flat IRowDataTable rows derived from accountSources for GenericTable. */
  accountSourcesTableData = computed(() =>
    this.accountSources().map(s => ({
      id: s.sourceRecordId?.toString() ?? s.sourceName,
      sourceRecordId: s.sourceRecordId,
      sourceName: s.sourceName,
      sourceType: s.sourceType,
      hasConsent: s.hasConsent,
      connectionRoleLabel: s.connectionRole === 'spouse' ? 'בן/בת הזוג' : 'ראשי',
      sourceTypeLabel: this.getSourceTypeLabel(s.sourceType, s.isDirect),
      billName: s.billName || 'לא משויך',
      // Direct card: its transactions are received via the bank-account feed —
      // there is nothing to pull from the card feed, so no error/consent nag.
      consentStatus: savedConsentLabel(s.hasConsent, s.isDirect),
      isDirect: s.isDirect === true,
    }))
  );

  accountSourcesColumns: IColumnDataTable<string, string>[] = [
    { name: 'consentStatus',   value: 'סטטוס' },
    { name: 'sourceName',      value: 'מספר מזהה' },
    { name: 'connectionRoleLabel', value: 'חיבור' },
    { name: 'sourceTypeLabel', value: 'סוג' },
    { name: 'billName',        value: 'משויך לחשבון' },
  ];

  readonly accountSourcesMobileCardConfig: IMobileCardConfig = {
    primaryFields: ['sourceName'],
    highlightedField: 'consentStatus',
    dateField: 'sourceTypeLabel',
    hiddenFields: [],
    highlightedValueFormat: 'plain',
  };

  accountSourcesRowActions: IGenericTableAction[] = [
    {
      name: 'deleteSource', icon: 'pi pi-trash', title: 'מחק אמצעי תשלום',
      showWhen: row => row!['hasConsent'] !== true && this.deletingSourceId() === null && !this.retryingSourceId(),
      isLoading: () => this.bankingActionLoading(),
      action: (_, row) => {
        const source = this.accountSources().find(s => s.sourceRecordId === row!['sourceRecordId']);
        if (source) this.onDeleteSource(source);
      },
    },
    {
      name: 'cancelConsent', icon: 'pi pi-ban', title: 'ביטול הרשאה',
      showWhen: row => row!['hasConsent'] === true && !this.authService.isViewingAsClient(),
      isLoading: () => this.bankingActionLoading(),
      action: (_, row) => this.openSourceConsent(row),
    },
    {
      name: 'reconnectSource', icon: 'pi pi-link', title: 'חיבור מחדש',
      showWhen: row => row!['hasConsent'] !== true && !this.authService.isViewingAsClient(),
      isLoading: () => this.bankingActionLoading(),
      action: (_, row) => this.reconnectSource(row),
    },
    {
      name: 'pullSource',
      icon: 'pi pi-refresh',
      title: 'משוך תנועות',
      // Direct cards never expose a pull button — their transactions are
      // intentionally received via the bank-account feed, and the backend
      // refuses the pull anyway (skipped_direct).
      showWhen: (row) => row!['hasConsent'] === true && this.deletingSourceId() === null &&
        (!this.retryingSourceId() || this.retryingSourceId() === String(row!['sourceRecordId'] ?? row!['sourceName'])),
      isLoading: () => this.bankingActionLoading(),
      action: (_, row) => {
        const source = this.accountSources().find(s => s.sourceRecordId === row!['sourceRecordId']);
        if (source) this.onPullSource(source);
      },
    },
  ];

  bankingActionLoading(): boolean {
    return this.accountSourcesLoading() || this.retryingSourceId() !== null ||
      this.deletingSourceId() !== null || !!this.bankingManagement?.loading() ||
      !!this.bankingManagement?.busy();
  }

  private canManageSourceConsent(): boolean {
    return !this.authService.isViewingAsClient() && !!this.bankingManagement &&
      this.bankingManagement.canManage() && !this.bankingManagement.synthetic() &&
      !this.bankingActionLoading();
  }

  openSourceConsent(row?: IRowDataTable): void {
    if (!this.canManageSourceConsent() || !row) return;
    const source = this.accountSources().find(s => s.sourceRecordId === row['sourceRecordId']);
    if (!source?.hasConsent || source.sourceRecordId == null) return;
    this.bankingManagement!.openSourceConsent(source.sourceRecordId);
  }

  reconnectSource(row?: IRowDataTable): void {
    if (!this.canManageSourceConsent() || !row) return;
    const source = this.accountSources().find(s => s.sourceRecordId === row['sourceRecordId']);
    if (!source || source.hasConsent || source.sourceRecordId == null) return;
    this.bankingManagement!.reconnect();
  }

  private showSourceConsentExplanation(sourceName: string): void {
    this.confirmationService.confirm({
      key: 'payment-source',
      header: 'ביטול הרשאה לאמצעי תשלום',
      message: `לאמצעי התשלום ⁦${sourceName}⁩ יש הרשאה פעילה. לא ניתן להסיר אמצעי תשלום בודד מתוך הרשאה קיימת. כדי לבטל את ההרשאה לאמצעי זה, יש ליצור הרשאה חדשה ולבחור איזה חשבונות וכרטיסים לאשר ואיזה להשאיר ללא הרשאה.`,
      icon: 'pi pi-info-circle', acceptLabel: 'הבנתי', rejectVisible: false,
    });
  }

  onDeleteSource(source: { sourceRecordId?: number; sourceName: string; hasConsent: boolean }): void {
    if (this.bankingActionLoading() || source.sourceRecordId == null) return;
    if (source.hasConsent) { this.showSourceConsentExplanation(source.sourceName); return; }
    this.confirmationService.confirm({
      key: 'payment-source',
      header: 'מחיקת אמצעי תשלום',
      message: `למחוק את אמצעי התשלום ${source.sourceName}? האמצעי יוסר מהמערכת. התנועות ההיסטוריות יישמרו.`,
      icon: 'pi pi-exclamation-triangle', acceptLabel: 'מחק', rejectLabel: 'ביטול', rejectVisible: true,
      accept: () => {
        if (this.bankingActionLoading()) return;
        this.deletingSourceId.set(source.sourceRecordId!);
        this.transactionsService.deleteSource(source.sourceRecordId!)
          .pipe(finalize(() => this.deletingSourceId.set(null)))
          .subscribe({
            next: () => {
              this.accountSources.update(rows => rows.filter(row => row.sourceRecordId !== source.sourceRecordId));
              this.messageService.add({ severity: 'success', summary: 'הצלחה', detail: 'אמצעי התשלום נמחק', key: 'br' });
            },
            error: err => {
              if (err?.error?.code === 'SOURCE_HAS_ACTIVE_CONSENT') {
                this.fetchAccountSources();
                this.showSourceConsentExplanation(source.sourceName);
              } else {
                this.messageService.add({ severity: 'error', summary: 'שגיאה', detail: 'לא ניתן למחוק את אמצעי התשלום. נסה שוב.', key: 'br' });
              }
            },
          });
      },
    });
  }

  addPermissionDialogVisible = false;
  addPermissionEmail = '';
  addingPermission = signal(false);
  addPermissionError = signal('');

  ngOnInit() {
    this.userData = this.authService.getUserDataFromLocalStorage();
    this.initPersonalFormFromUserData();
    this.initSpouseFormFromUserData();
    this.loadBusinesses();
    this.loadChildren();
    this.fetchMyPermissions();
    // חזרה מ-OAuth של Google נוחתת כאן עם ?tab=permissions&googleIntegration=...
    this.handleReturnFromGoogleOauth();
    // מקורות חשבון (get-sources-with-types) נטענים בלחיצה על טאב "ניהול הרשאות וחשבונות" — ראה onTabChange
    // רענון נתונים מהשרת כדי להציג תאריך בן/בת זוג ועוד שדות שעודכנו (למשל בדאטאבייס)
    // Skipped while impersonating a client — restoreUserData() would resolve
    // via the x-client-user-id header and re-assign this.userData, clobbering
    // the correct value already set above from getUserDataFromLocalStorage().
    if (!this.authService.isViewingAsClient()) {
      this.authService.restoreUserData().subscribe({
        next: (data) => {
          if (data) {
            this.userData = data;
            this.initPersonalFormFromUserData();
            this.initSpouseFormFromUserData();
          }
        }
      });
    }
  }

  onTabChange(newTabValue: string): void {
    this.selectedTab = newTabValue;
    if (shouldLoadOpenBankingAccountSources(newTabValue, this.hasOpenBankingAccess())) {
      this.fetchAccountSources();
    }
    if (newTabValue === 'permissions') {
      this.loadShaamConnectionStatuses();
    }
  }

  shaamConnectionStatus(businessNumber: string | null | undefined): ShaamConnectionViewStatus {
    if (!businessNumber) return 'disconnected';
    return this.shaamConnectionStatuses()[businessNumber] ?? 'loading';
  }

  connectShaam(businessNumber: string | null | undefined): void {
    if (!businessNumber || this.connectingShaamBusinessNumber()) return;
    if (this.shaamConnectionStatus(businessNumber) === 'sandbox-blocked') return;
    const startConnection = () => this.startShaamConnection(businessNumber);
    if (this.shaamConnectionStatus(businessNumber) !== 'connected') {
      startConnection();
      return;
    }

    this.confirmationService.confirm({
      header: 'חיבור מחדש לרשות המסים',
      message: 'החיבור החדש יחליף את ההרשאה השמורה עבור העסק. להמשיך לאתר רשות המסים?',
      icon: 'pi pi-refresh',
      acceptLabel: 'המשך לחיבור מחדש',
      rejectLabel: 'ביטול',
      rejectVisible: true,
      accept: startConnection,
    });
  }

  private startShaamConnection(businessNumber: string): void {
    this.connectingShaamBusinessNumber.set(businessNumber);
    this.shaamService.initiateOAuthFlow(businessNumber, () => {
      this.connectingShaamBusinessNumber.set(null);
      this.messageService.add({
        severity: 'error',
        summary: 'החיבור לא הושלם',
        detail: 'לא ניתן להתחיל את החיבור לרשות המסים. נסה שוב מאוחר יותר.',
        life: 6000,
        key: 'br',
      });
    }, 'settings');
  }

  private loadShaamConnectionStatuses(): void {
    const businessNumbers = this.businesses()
      .map((business) => business.businessNumber?.trim())
      .filter((businessNumber): businessNumber is string => !!businessNumber);
    if (!businessNumbers.length) {
      this.shaamConnectionStatuses.set({});
      return;
    }

    this.shaamConnectionStatuses.set(Object.fromEntries(
      businessNumbers.map((businessNumber) => [businessNumber, 'loading' as const]),
    ));
    businessNumbers.forEach((businessNumber) => {
      this.shaamService.getConnectionStatus(businessNumber).pipe(take(1)).subscribe({
        next: ({ connected, requiresReauthorization }) => this.shaamConnectionStatuses.update((statuses) => ({
          ...statuses,
          [businessNumber]: connected
            ? 'connected'
            : requiresReauthorization
              ? 'reauth-required'
              : 'disconnected',
        })),
        error: (error) => this.shaamConnectionStatuses.update((statuses) => ({
          ...statuses,
          [businessNumber]: error?.error?.code === SHAAM_TSANDBOX_BUSINESS_NOT_ALLOWED
            ? 'sandbox-blocked'
            : 'error',
        })),
      });
    });
  }

  /**
   * Handles the Google OAuth return redirect (integrations.controller sends the
   * browser to /settings?tab=permissions&googleIntegration=success|error&reason=...).
   * Opens the requested tab, shows a global toast, then strips the params so a
   * refresh or back-navigation doesn't re-toast. Snapshot read is enough — the
   * redirect is always a fresh full-page load.
   */
  private handleReturnFromGoogleOauth(): void {
    const params = this.route.snapshot.queryParams;
    const tab = params['tab'];
    const googleIntegration = params['googleIntegration'] || params['outlookIntegration'];
    const reason = params['reason'];
    if (!tab && !googleIntegration) return;

    if (tab && this.tabs().some((t) => t.value === tab)) {
      this.onTabChange(tab);
    }

    if (googleIntegration === 'success') {
      this.messageService.add({
        severity: 'info',
        summary: 'חזרה מחיבור מייל',
        detail: 'מצב החשבונות מתעדכן לפי החיבור שאומת בשרת.',
        life: 4000,
        key: 'br',
      });
    } else if (googleIntegration === 'error') {
      this.messageService.add({
        severity: 'error',
        summary: 'שגיאה',
        detail: this.googleOauthErrorDetail(reason),
        life: 6000,
        key: 'br',
      });
    }

    // Remove only the OAuth-return params, keeping the rest of the URL intact.
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: null, googleIntegration: null, outlookIntegration: null, reason: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  /** Maps the backend/Google `reason` code to a user-facing Hebrew message. */
  private googleOauthErrorDetail(reason: string | undefined): string {
    switch (reason) {
      case 'access_denied':
        return 'החיבור בוטל. לא ניתנה הרשאה לחשבון המייל.';
      case 'account_conflict':
        return 'החשבון מחובר למשתמש אחר, נבחרה תיבה שונה או שמתבצע סנכרון. בדוק ונסה שוב.';
      case 'missing_code':
      case 'callback_failed':
        return 'חיבור חשבון המייל נכשל. נסה שוב.';
      default:
        return 'חיבור חשבון המייל נכשל. נסה שוב.';
    }
  }

  onBankingConnectionChanged(): void {
    if (this.hasOpenBankingAccess()) this.fetchAccountSources();
  }

  private fetchAccountSources(): void {
    this.accountSourcesLoading.set(true);
    console.log('[Settings] ניהול הרשאות וחשבונות: שולחים GET get-sources-with-types');
    this.transactionsService.getSourcesWithTypes().subscribe({
      next: (sources) => {
        if (!Array.isArray(sources)) {
          this.bankingError.set(bankingRequestError({status:200},'OB-02'));
          this.accountSourcesLoading.set(false);
          return;
        }
        const rows = sources;
        console.log('[Settings] ניהול הרשאות וחשבונות: תגובה מהשרת (get-sources-with-types)', {
          count: rows.length,
        });
        this.accountSources.set(rows);
        this.accountSourcesLoading.set(false);
      },
      error: (err) => {
        this.bankingError.set(bankingRequestError(err,'OB-02'));
        this.accountSourcesLoading.set(false);
      },
    });
  }

  /**
   * Pull transactions for ONE account/card (single attempt). The source's
   * `sourceName` is exactly the `sourceId` the backend expects, and
   * `sourceType` maps to bank/card. Routes to POST /transactions/retry-source
   * → feezbackService.retrySource → pullOneSource (no getUserAccounts re-pull).
   */
  onPullSource(s: { hasConsent: boolean; sourceRecordId?: number; sourceName: string; sourceType: paymentIdentifierType; isDirect?: boolean | null }): void {
    this.bankingError.set(null);
    if (!s.hasConsent || this.bankingActionLoading()) return; // one operation at a time
    const type: 'bank' | 'card' =
      s.sourceType === paymentIdentifierType.CREDIT_CARD ? 'card' : 'bank';
    this.retryingSourceId.set(String(s.sourceRecordId ?? s.sourceName));
    this.syncStatusService
      .retrySource(type, s.sourceName, s.sourceRecordId)
      .pipe(
        catchError((err) => {
          if (err?.status !== 409) this.bankingError.set(bankingRequestError(err, 'OB-03'));
          const detail =
            err?.status === 409
              ? 'סנכרון כבר רץ — נסה שוב בעוד מספר רגעים'
              : 'משיכת התנועות נכשלה, אנא נסה שוב';
          if (err?.status === 409) this.messageService.add({ severity: 'error', summary: 'שגיאה', detail, life: 5000, key: 'banking' });
          return EMPTY;
        }),
        finalize(() => this.retryingSourceId.set(null)),
      )
      .subscribe((result) => {
        this.bankingError.set(result.supportError ?? null);
        if (result?.status === 'skipped_direct') {
          // Backend re-detected the card as Direct mid-pull — not a failure.
          this.messageService.add({
            severity: 'info', summary: 'כרטיס דיירקט',
            detail: `${s.sourceName}: יש למשוך מחדש את עסקאות כרטיס הדיירקט`, life: 6000, key: 'banking',
          });
          this.fetchAccountSources();
          return;
        }
        const ok = result?.status === 'success';
        if (!result.supportError) this.messageService.add({
          severity: ok ? 'success' : 'warn',
          summary: ok ? 'הסתיים' : 'לא הושלם',
          detail: ok
            ? `נמשכו ${result.transactionCount} תנועות עבור ${s.sourceName}`
            : 'לא הצלחנו להשלים את משיכת התנועות. אפשר לנסות שוב.',
          life: 6000,
          key: 'banking',
        });
        this.fetchAccountSources();
      });
  }

  getSourceTypeLabel(sourceType: paymentIdentifierType, isDirect?: boolean | null): string {
    if (sourceType === paymentIdentifierType.CREDIT_CARD) {
      return isDirect === true ? 'כרטיס דיירקט' : 'כרטיס אשראי';
    }
    return 'חשבון בנק';
  }

  private initPersonalFormFromUserData(): void {
    if (this.userData) this.patchPersonalForm(this.userData);
  }

  private initSpouseFormFromUserData(): void {
    if (this.userData) this.patchSpouseForm(this.userData);
  }

  /** Convert any date to dd-mm-yyyy for display in the form */
  toDisplayDate(val: string | Date | null | undefined): string {
    if (val == null || val === '') return '';
    if (typeof val === 'object' && 'getTime' in val) val = (val as Date).toISOString?.() ?? String(val);
    const s = String(val).trim();
    if (/^\d{2}-\d{2}-\d{4}$/.test(s)) return s;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      const [y, m, d] = s.split('-');
      return `${d}-${m}-${y}`;
    }
    const d = new Date(val);
    if (isNaN(d.getTime())) return '';
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    return `${day}-${month}-${year}`;
  }

  /** Convert a Date object to yyyy-mm-dd string for API. Avoids UTC-shift by using local parts. */
  private dateToApiString(date: Date | null | undefined): string | undefined {
    if (!date) return undefined;
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  /** Convert dd-mm-yyyy or yyyy-mm-dd to yyyy-mm-dd for API */
  toApiDate(val: string | null | undefined): string | undefined {
    if (val == null || val === '') return undefined;
    const s = String(val).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    if (/^\d{2}-\d{2}-\d{4}$/.test(s)) {
      const [d, m, y] = s.split('-');
      return `${y}-${m}-${d}`;
    }
    const date = new Date(val);
    if (isNaN(date.getTime())) return undefined;
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  onProfileImageChanged(path: string | null): void {
    if (!this.userData) return;
    this.userData = { ...this.userData, profileImagePath: path };
    if (!this.authService.isViewingAsClient()) this.authService.storeUserData(this.userData);
  }
  onLogoChanged(index: number, path: string | null): void {
    const id = this.businesses()[index]?.id;
    this.businesses.update(list => list.map(b => b.id === id ? { ...b, logoPath: path } : b));
    this.genericService.updateBusinessLogoCache(id, path);
  }
  updatePersonalDetails(): void {
    if (this.personalFormGroup.invalid) {
      this.personalFormGroup.markAllAsTouched();
      return;
    }
    this.savingPersonal.set(true);
    const v = this.personalFormGroup.getRawValue();
    const payload = {
      fName:            v.fName?.trim() || undefined,
      lName:            v.lName?.trim() || undefined,
      id:               v.id?.trim() || undefined,
      email:            v.email?.trim() || undefined,
      phone:            v.phone?.trim() || undefined,
      dateOfBirth:      this.dateToApiString(v.dateOfBirth) || undefined,
      city:             v.city?.trim() || undefined,
      familyStatus:     v.familyStatus || undefined,
      employmentStatus: v.employmentStatus || undefined,
    };
    this.authService.updateUser(payload).subscribe({
      next: () => this.onUpdateSuccess(false),
      error: (err) => this.onUpdateError(false, err)
    });
  }

  updateSpouseDetails(): void {
    if (this.spouseFormGroup.invalid) {
      this.spouseFormGroup.markAllAsTouched();
      return;
    }
    this.savingSpouse.set(true);
    const v = this.spouseFormGroup.getRawValue();
    const payload = {
      spouseFName:            v.spouseFName?.trim() || undefined,
      spouseLName:            v.spouseLName?.trim() || undefined,
      spouseId:               v.spouseId?.trim() || undefined,
      spouseEmail:            v.spouseEmail?.trim() || undefined,
      spousePhone:            v.spousePhone?.trim() || undefined,
      spouseDateOfBirth:      this.dateToApiString(v.spouseDateOfBirth) || undefined,
      spouseEmploymentStatus: v.spouseEmploymentStatus || undefined,
    };
    this.authService.updateUser(payload).subscribe({
      next: () => this.onUpdateSuccess(true),
      error: (err) => this.onUpdateError(true, err)
    });
  }

  private onUpdateSuccess(isSpouse: boolean): void {
    const successDetail = isSpouse
      ? 'פרטי בן/בת זוג עודכנו בהצלחה'
      : 'הפרטים האישיים עודכנו בהצלחה';

    const setDone = () => {
      this.savingPersonal.set(false);
      this.savingSpouse.set(false);
      this.userData = this.authService.getUserDataFromLocalStorage();
      this.initPersonalFormFromUserData();
      this.initSpouseFormFromUserData();
      this.messageService.add({
        severity: 'success',
        summary: 'הצלחה',
        detail: successDetail,
        life: 3000,
        key: 'br'
      });
    };
    // Same clobbering risk as ngOnInit — skip the server refresh while
    // impersonating and just re-read the (already-correct) impersonated
    // userData directly.
    if (this.authService.isViewingAsClient()) {
      setDone();
      return;
    }

    this.authService.restoreUserData().subscribe({
      next: setDone,
      error: () => {
        this.savingPersonal.set(false);
        this.savingSpouse.set(false);
        this.messageService.add({
          severity: 'error',
          summary: 'שגיאה',
          detail: 'לא ניתן לרענן את הנתונים',
          life: 3000,
          key: 'br'
        });
      }
    });
  }

  private onUpdateError(isSpouse: boolean, err?: any): void {
    this.savingPersonal.set(false);
    this.savingSpouse.set(false);
    const apiMessage: string | undefined = err?.error?.message ?? err?.message;
    const fallback = isSpouse
      ? 'לא ניתן לעדכן את פרטי בן/בת זוג. נסה שוב מאוחר יותר.'
      : 'לא ניתן לעדכן את הפרטים האישיים. נסה שוב מאוחר יותר.';
    this.messageService.add({
      severity: 'error',
      summary: 'שגיאה',
      detail: apiMessage || fallback,
      life: 3000,
      key: 'br'
    });
  }

  loadBusinesses(): void {
    this.genericService.loadBusinessesFromServer().then(() => {
      const list = this.genericService.businesses();
      this.businesses.set(list);
      this.patchBusinessesFormArray(list);
      if (this.selectedTab === 'permissions') {
        this.loadShaamConnectionStatuses();
      }
    });
  }

  addChild(): void {
    this.children.set([...this.children(), { childFName: '', childLName: '', childDate: '' }]);
    this.childrenFormArray.push(this.buildChildForm(), { emitEvent: false });
  }

  fetchMyPermissions(): void {
    const requestId = ++this.permissionsRequestId;
    const ownerId = this.authService.getCurrentAuthUser()?.uid;
    this.permissionsLoading.set(true);
    this.permissionsError.set('');
    this.myPermissionsService.getMyPermissions(true).subscribe({
      next: (list) => {
        if (requestId !== this.permissionsRequestId || this.authService.getCurrentAuthUser()?.uid !== ownerId) return;
        this.myPermissions.set(list ?? []);
        this.permissionsLoading.set(false);
      },
      error: () => {
        if (requestId !== this.permissionsRequestId || this.authService.getCurrentAuthUser()?.uid !== ownerId) return;
        this.permissionsLoading.set(false);
        this.permissionsError.set('לא ניתן לבדוק את ההרשאות כעת. יש לנסות שוב.');
      }
    });
  }

  openAddPermissionDialog(): void {
    this.addPermissionError.set('');
    this.addPermissionEmail = '';
    this.addPermissionFormGroup.reset({ email: '' });
    this.addPermissionDialogVisible = true;
  }

  closeAddPermissionDialog(): void {
    this.addPermissionDialogVisible = false;
    this.addPermissionError.set('');
  }

  submitAddPermission(): void {
    const email = this.addPermissionEmail?.trim();
    if (!email) {
      this.addPermissionError.set('נא להזין כתובת אימייל');
      return;
    }
    this.addPermissionError.set('');
    this.addingPermission.set(true);
    this.myPermissionsService.grantViewPermission(email).subscribe({
      next: (res) => {
        this.addingPermission.set(false);
        this.closeAddPermissionDialog();
        this.fetchMyPermissions();
        this.messageService.add({
          severity: 'success',
          summary: 'הצלחה',
          detail: res.message ?? 'ההרשאה ניתנה בהצלחה',
          life: 3000,
          key: 'br'
        });
      },
      error: (err) => {
        this.addingPermission.set(false);
        const msg = err?.error?.message ?? err?.message ?? '';
        if (err?.status === 404 || (msg && msg.includes('לא קיים'))) {
          this.addPermissionError.set('המשתמש לא קיים במערכת');
        } else {
          this.addPermissionError.set(msg || 'אירעה שגיאה. נסה שוב.');
        }
      }
    });
  }

  confirmRevokePermission(p: { id: number; fullName: string; email: string }): void {
    if (this.revokingPermissionId() !== null) return;
    this.confirmationService.confirm({
      message: 'לבטל את ההרשאה לכל העסקים של החשבון? הגישה במערכת תיחסם ויתבצע ניסיון להסיר גם את השיתוף במסמכי Drive.',
      header: 'אישור ביטול הרשאה',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'בטל הרשאה',
      rejectLabel: 'חזרה',
      accept: () => this.doRevokePermission(p.id)
    });
  }

  retryDriveRevocation(permission: OwnerPermission): void {
    if (permission.status === 'REVOKED') this.doRevokePermission(permission.id, true);
  }

  private doRevokePermission(delegationId: number, retryOnly = false): void {
    if (this.revokingPermissionId() !== null) return;
    const ownerId = this.authService.getCurrentAuthUser()?.uid;
    ++this.permissionsRequestId; // Ignore a list request started before this change.
    this.permissionsLoading.set(false);
    this.permissionsError.set('');
    this.revokingPermissionId.set(delegationId);
    const request = retryOnly ? this.myPermissionsService.retryDriveRevocation(delegationId)
      : this.myPermissionsService.revokePermission(delegationId);
    request.subscribe({
      next: (result) => {
        if (this.authService.getCurrentAuthUser()?.uid !== ownerId) return;
        this.revokingPermissionId.set(null);
        this.myPermissions.update(list => list.map(p => p.id === delegationId ? { ...p, ...result } : p));
        this.messageService.add({
          severity: result.driveStatus === 'COMPLETE' ? 'success' : 'warn',
          summary: result.driveStatus === 'PENDING' ? 'נדרש המשך טיפול' : 'ההרשאה במערכת בוטלה',
          detail: result.message,
          sticky: result.driveStatus === 'PENDING',
          life: 5000,
          key: 'br'
        });
        // Refresh represented/unrepresented capabilities without signing in again.
        this.authService.refreshOwnerProfile().pipe(take(1)).subscribe({
          next: profile => {
            if (this.authService.getCurrentAuthUser()?.uid !== ownerId) return;
            if (profile) this.userData = profile;
            else this.messageService.add({ severity: 'warn', summary: 'רענון החשבון',
              detail: 'ההרשאה במערכת בוטלה. לרענון אפשרויות הפעולה בחשבון יש לטעון מחדש את העמוד.', key: 'br' });
          },
        });
      },
      error: (err) => {
        if (this.authService.getCurrentAuthUser()?.uid !== ownerId) return;
        this.revokingPermissionId.set(null);
        // A dropped response does not prove local revocation failed. Reload its
        // saved state and inspect Drive instead of silently restoring ACTIVE.
        this.fetchMyPermissions();
        const msg = err?.error?.message ?? 'לא התקבלה תוצאה מלאה. מצב ההרשאה נבדק מחדש; יש לעיין בתוצאה ברשימה.';
        this.messageService.add({
          severity: 'error',
          summary: 'שגיאה',
          detail: msg,
          life: 3000,
          key: 'br'
        });
      }
    });
  }

  openAddBusinessModal(): void {
    this.patchAddBusinessForm();
    this.addBusinessModalVisible.set(true);
  }

  submitAddBusiness(): void {
    this.addBusinessFormGroup.markAllAsTouched();
    if (this.addBusinessFormGroup.invalid) return;
    const v = this.addBusinessFormGroup.getRawValue();
    const businessType = v.businessType || undefined;
    const vatReportingType = isExemptBusinessType(businessType)
      ? VATReportingType.NOT_REQUIRED
      : v.vatReportingType;
    if (
      !isExemptBusinessType(businessType) &&
      vatReportingType !== VATReportingType.MONTHLY_REPORT &&
      vatReportingType !== VATReportingType.DUAL_MONTH_REPORT
    ) {
      this.addBusinessFormGroup.get('vatReportingType')?.setErrors({ required: true });
      return;
    }
    this.addingBusiness.set(true);
    const payload = {
      proprietorRole:   this.isCompany() ? BusinessProprietorRole.PRIMARY : v.proprietorRole,
      businessName:      v.businessName?.trim() || undefined,
      businessNumber:    v.businessNumber?.trim() || undefined,
      businessAddress:   v.businessAddress?.trim() || undefined,
      businessPhone:     v.businessPhone?.trim() || undefined,
      businessEmail:     v.businessEmail?.trim() || undefined,
      businessType,
      vatReportingType:  vatReportingType || undefined,
      advanceTaxPercent: v.advanceTaxPercent ?? undefined,
    };
    this.genericService.createBusiness(payload)
      .then(async () => {
        await this.refreshBusinessOwnerProfile();
        const updated = this.genericService.businesses();
        this.businesses.set(updated);
        this.patchBusinessesFormArray(updated);
        this.addBusinessModalVisible.set(false);
        this.messageService.add({ severity: 'success', summary: 'הצלחה', detail: 'העסק נוסף בהצלחה', life: 3000, key: 'br' });
      })
      .catch(() => {
        this.messageService.add({ severity: 'error', summary: 'שגיאה', detail: 'לא ניתן להוסיף עסק. נסה שוב מאוחר יותר.', life: 3000, key: 'br' });
      })
      .finally(() => this.addingBusiness.set(false));
  }

  private async refreshBusinessOwnerProfile(): Promise<void> {
    if (this.authService.isViewingAsClient()) return;
    const profile = await firstValueFrom(this.authService.refreshOwnerProfile());
    if (profile) this.userData = profile;
  }

  deleteBusiness(business: Business): void {
    if (business.id == null) return;
    this.confirmationService.confirm({
      message: 'האם אתה בטוח שברצונך למחוק את העסק?',
      header: 'אישור מחיקה',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'מחק',
      rejectLabel: 'ביטול',
      accept: () => {
        this.genericService.deleteBusiness(business.id!)
          .then(async () => {
            await this.refreshBusinessOwnerProfile();
            const updated = this.genericService.businesses();
            this.businesses.set(updated);
            this.patchBusinessesFormArray(updated);
            this.messageService.add({ severity: 'success', summary: 'הצלחה', detail: 'העסק נמחק', life: 3000, key: 'br' });
          })
          .catch(() => {
            this.messageService.add({ severity: 'error', summary: 'שגיאה', detail: 'לא ניתן למחוק את העסק.', life: 3000, key: 'br' });
          });
      }
    });
  }

  confirmDeleteChild(child: IChild): void {
    const index = child.index;
    if (index == null) return;
    this.confirmationService.confirm({
      message: 'האם אתה בטוח שברצונך להסיר את הילד?',
      header: 'אישור הסרה',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'הסר',
      rejectLabel: 'ביטול',
      accept: () => this.doDeleteChild(index)
    });
  }

  private doDeleteChild(index: number): void {
    this.authService.deleteChild(index).subscribe({
      next: () => {
        this.loadChildren();
        this.messageService.add({
          severity: 'success',
          summary: 'הצלחה',
          detail: 'הילד/ה נמחק/ה',
          life: 3000,
          key: 'br'
        });
      },
      error: () => {
        this.messageService.add({
          severity: 'error',
          summary: 'שגיאה',
          detail: 'לא ניתן למחוק.',
          life: 3000,
          key: 'br'
        });
      }
    });
  }

  loadChildren(): void {
    this.authService.getChildren().subscribe({
      next: (list) => {
        const arr = Array.isArray(list) ? list : [];
        arr.forEach((c: IChild) => {
          if (c.childDate) c.childDate = this.toDisplayDate(c.childDate);
        });
        this.children.set(arr);
        this.patchChildrenFormArray(arr);
      },
      error: () => this.children.set([])
    });
  }

  updateChildrenDetails(): void {
    const list = (this.childrenFormArray.controls as FormGroup[]).map(ctrl => {
      const v = ctrl.getRawValue();
      return {
        childFName: (v.childFName as string)?.trim() ?? '',
        childLName: (v.childLName as string)?.trim() ?? '',
        childDate:  this.dateToApiString(v.childDate as Date | null) ?? '',
      };
    });
    this.savingChildren.set(true);
    this.authService.updateChildren(list).subscribe({
      next: (saved) => {
        const arr = Array.isArray(saved) ? saved : [];
        arr.forEach((c: IChild) => {
          if (c.childDate) c.childDate = this.toDisplayDate(c.childDate);
        });
        this.children.set(arr);
        this.patchChildrenFormArray(arr);
        this.savingChildren.set(false);
        this.messageService.add({
          severity: 'success',
          summary: 'הצלחה',
          detail: 'פרטי הילדים עודכנו בהצלחה',
          life: 3000,
          key: 'br'
        });
      },
      error: (err) => {
        this.savingChildren.set(false);
        const apiMessage: string | undefined = err?.error?.message ?? err?.message;
        this.messageService.add({
          severity: 'error',
          summary: 'שגיאה',
          detail: apiMessage || 'לא ניתן לעדכן את פרטי הילדים. נסה שוב מאוחר יותר.',
          life: 3000,
          key: 'br'
        });
      }
    });
  }

  async saveBusiness(index: number): Promise<void> {
    const ctrl = this.businessesFormArray.at(index) as FormGroup;
    const v = ctrl.getRawValue();
    const biz = this.businesses()[index];
    const businessType = (v.businessType as string) || biz?.businessType || undefined;
    const vatReportingType = isExemptBusinessType(businessType)
      ? VATReportingType.NOT_REQUIRED
      : v.vatReportingType;
    if (
      !isExemptBusinessType(businessType) &&
      vatReportingType !== VATReportingType.MONTHLY_REPORT &&
      vatReportingType !== VATReportingType.DUAL_MONTH_REPORT
    ) {
      ctrl.get('vatReportingType')?.setErrors({ required: true });
      this.messageService.add({ severity: 'error', summary: 'חסר דיווח מע״מ', detail: 'לעסק החייב במע״מ יש לבחור דיווח חודשי או דו־חודשי', life: 3000, key: 'br' });
      return;
    }

    const advanceTaxPercent = v.advanceTaxPercent == null ? 0 : Number(v.advanceTaxPercent);
    if (isNaN(advanceTaxPercent) || advanceTaxPercent < 0 || advanceTaxPercent > 100) return;

    const id = biz?.id ?? undefined;
    const businessNumber = (v.businessNumber as string)?.trim() || biz?.businessNumber || undefined;
    if (id == null && !businessNumber) return;

    this.savingBusinessId.set(id ?? null);
    try {
      await this.genericService.updateBusiness({
        id,
        proprietorRole:   this.isCompany() ? BusinessProprietorRole.PRIMARY : v.proprietorRole,
        businessNumber:      businessNumber || undefined,
        advanceTaxPercent,
        businessName:        (v.businessName as string)?.trim()    || biz?.businessName    || undefined,
        businessAddress:     (v.businessAddress as string)?.trim() || undefined,
        businessPhone:       (v.businessPhone as string)?.trim()   || undefined,
        businessEmail:       (v.businessEmail as string)?.trim()   || undefined,
        businessType,
        businessField:       (v.businessField as string)           || undefined,
        vatReportingType,
        taxReportingType:    (v.taxReportingType as string)        || undefined,
        nationalInsRequired: (v.nationalInsRequired as boolean | null) ?? undefined,
      });
      const updated = this.genericService.businesses();
      this.businesses.set(updated);
      this.patchBusinessesFormArray(updated);
      this.messageService.add({ severity: 'success', summary: 'הצלחה', detail: 'פרטי העסק עודכנו בהצלחה', life: 3000, key: 'br' });
    } catch (err: any) {
      // The API rejected the whole update, so restore the form from the last
      // server-backed value instead of leaving unsaved edits on screen.
      ctrl.reset(this.buildBusinessForm(biz).getRawValue(), { emitEvent: false });
      const apiMessage = Array.isArray(err?.error?.message)
        ? err.error.message.join(', ')
        : err?.error?.message;
      this.messageService.add({
        severity: 'error',
        summary: 'שגיאה',
        detail: apiMessage || 'לא ניתן לעדכן את העסק. נסה שוב.',
        life: 5000,
        key: 'br',
      });
    } finally {
      this.savingBusinessId.set(null);
    }
  }

  /**
   * "העלאת מסמכים" — user picked one or more files off their
   * machine; drop them straight into the business's Drive inbox/ folder
   * (no OCR, just storage). Resets the input afterward so re-picking the
   * same filename still fires `change`.
   */
  onUploadDocsToDrive(biz: Business | undefined, input: HTMLInputElement): void {
    const files = input.files ? Array.from(input.files) : [];
    input.value = '';
    if (!files.length || biz?.id == null || !biz.businessNumber) return;

    if (files.length > MAX_UPLOAD_TO_INBOX_FILES) {
      this.messageService.add({
        severity: 'warn',
        summary: 'יותר מדי קבצים',
        detail: `ניתן להעלות עד ${MAX_UPLOAD_TO_INBOX_FILES} קבצים בבת אחת`,
        life: 4000,
        key: 'br',
      });
      return;
    }

    this.uploadingDocsBusinessId.set(biz.id);
    this.driveDocsService.uploadFilesToInbox(files, biz.businessNumber).subscribe({
      next: (uploaded) => {
        this.uploadingDocsBusinessId.set(null);
        this.messageService.add({
          severity: 'success',
          summary: 'הצלחה',
          detail: `${uploaded.length} קבצים הועלו ל-Drive בהצלחה`,
          life: 3000,
          key: 'br'
        });
      },
      error: () => {
        this.uploadingDocsBusinessId.set(null);
        this.messageService.add({
          severity: 'error',
          summary: 'שגיאה',
          detail: 'לא ניתן היה להעלות את הקבצים ל-Drive. נסה שוב מאוחר יותר.',
          life: 3000,
          key: 'br'
        });
      }
    });
  }

  formatChildDate(childDate: string | null | undefined): string {
    if (!childDate) return '-';
    const s = String(childDate).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      const [y, m, d] = s.split('-');
      return `${d}-${m}-${y}`;
    }
    const date = new Date(childDate);
    if (isNaN(date.getTime())) return childDate;
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = date.getFullYear();
    return `${day}-${month}-${year}`;
  }

  formatDateOfBirth(dateOfBirth: string | null | undefined): string {
    if (!dateOfBirth) return '-';

    // Handle different date formats
    let date: Date;

    // Check if it's already in YYYY-MM-DD format
    if (typeof dateOfBirth === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) {
      const [year, month, day] = dateOfBirth.split('-');
      date = new Date(Number(year), Number(month) - 1, Number(day));
    } else {
      // Try to parse as Date
      date = new Date(dateOfBirth);
    }

    // Check if date is valid
    if (isNaN(date.getTime())) {
      return dateOfBirth; // Return original if parsing failed
    }

    // Format as dd-mm-yyyy
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = date.getFullYear();

    return `${day}-${month}-${year}`;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Reactive Forms — builder methods
  // ─────────────────────────────────────────────────────────────────────────────

  buildPersonalForm() {
    return this.fb.group({
      fName:            this.fb.nonNullable.control(''),
      lName:            this.fb.nonNullable.control(''),
      id:               this.fb.nonNullable.control('', israeliIdValidator),
      email:            this.fb.nonNullable.control('', Validators.email),
      phone:            this.fb.nonNullable.control('', israeliPhoneValidator()),
      // Stored as Date for future app-input-date migration.
      // TODO(migration): when template switches to app-input-date,
      //   remove toDisplayDate() and read Date directly from this control.
      dateOfBirth:      this.fb.control<Date | null>(null),
      city:             this.fb.nonNullable.control(''),
      familyStatus:     this.fb.nonNullable.control(''),
      employmentStatus: this.fb.nonNullable.control(''),
    });
  }

  buildSpouseForm() {
    return this.fb.group({
      spouseFName:            this.fb.nonNullable.control(''),
      spouseLName:            this.fb.nonNullable.control(''),
      spouseId:               this.fb.nonNullable.control('', israeliIdValidator),
      spouseEmail:            this.fb.nonNullable.control('', Validators.email),
      spousePhone:            this.fb.nonNullable.control('', israeliPhoneValidator()),
      // Stored as Date for future app-input-date migration.
      // TODO(migration): spouse date is currently stored as a freeform text string
      //   (dd-mm-yyyy typed by the user). When the template switches to
      //   app-input-date, remove toDisplayDate() and read Date directly from here.
      spouseDateOfBirth:      this.fb.control<Date | null>(null),
      spouseEmploymentStatus: this.fb.nonNullable.control(''),
    });
  }

  buildAddBusinessForm() {
    return this.fb.group({
      proprietorRole:   this.fb.nonNullable.control(BusinessProprietorRole.PRIMARY, Validators.required),
      businessName:      this.fb.nonNullable.control('', Validators.required),
      businessNumber:    this.fb.nonNullable.control('', Validators.required),
      businessAddress:   this.fb.nonNullable.control(''),
      businessPhone:     this.fb.nonNullable.control('', [
        Validators.required,
        israeliPhoneValidator(),
      ]),
      businessEmail:     this.fb.nonNullable.control('', [Validators.required, Validators.email]),
      businessType:      this.fb.nonNullable.control('', Validators.required),
      vatReportingType:  this.fb.nonNullable.control(''),
      advanceTaxPercent: this.fb.control<number | null>(null, [Validators.min(0), Validators.max(100)]),
    });
  }

  buildAddPermissionForm() {
    return this.fb.group({
      email: this.fb.nonNullable.control('', [Validators.required, Validators.email]),
    });
  }

  /** Builds a single-child FormGroup. Pass no argument for an empty (new) child row. */
  buildChildForm(child?: Partial<IChild>) {
    return this.fb.group({
      childFName: this.fb.nonNullable.control(child?.childFName ?? ''),
      childLName: this.fb.nonNullable.control(child?.childLName ?? ''),
      // Stored as Date for future app-input-date migration.
      // TODO(migration): child.childDate arrives as a dd-mm-yyyy string from
      //   the API (after toDisplayDate). When the template switches to
      //   app-input-date, read Date directly and remove the toApiDate() call
      //   in updateChildrenDetails().
      childDate:  this.fb.control<Date | null>(
        child?.childDate ? this.stringToDate(child.childDate) : null
      ),
    });
  }

  /** Builds a single-business FormGroup. Pass no argument for an empty (new) business row. */
  buildBusinessForm(business?: Partial<Business>) {
    return this.fb.group({
      transferDetails: this.fb.group(Object.fromEntries(transferFields.map(field => [field.key,
        this.fb.nonNullable.control(business?.transferDetails?.[field.key] ?? '', Validators.maxLength(field.limit))
      ])), { validators: allOrNoTransferDetails }),
      proprietorRole:     this.fb.nonNullable.control<BusinessProprietorRole>(
        business?.proprietorRole ?? BusinessProprietorRole.PRIMARY,
        Validators.required,
      ),
      businessNumber:      this.fb.nonNullable.control(business?.businessNumber ?? ''),
      businessName:        this.fb.nonNullable.control(business?.businessName ?? ''),
      businessEmail:       this.fb.nonNullable.control(business?.businessEmail ?? '', Validators.email),
      businessAddress:     this.fb.nonNullable.control(business?.businessAddress ?? ''),
      businessPhone:       this.fb.nonNullable.control(business?.businessPhone ?? '', israeliPhoneValidator()),
      businessType:        this.fb.nonNullable.control<string>(business?.businessType ?? ''),
      businessField:       this.fb.nonNullable.control<string>(business?.businessField ?? ''),
      nationalInsRequired: this.fb.control<boolean | null>(business?.nationalInsRequired ?? null),
      vatReportingType:    this.fb.nonNullable.control<string>(business?.vatReportingType ?? ''),
      taxReportingType:    this.fb.nonNullable.control<string>(business?.taxReportingType ?? ''),
      advanceTaxPercent:   this.fb.control<number | null>(
        business?.advanceTaxPercent ?? null,
        [Validators.min(0), Validators.max(100)]
      ),
    });
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Reactive Forms — patch methods (sync FormGroup/FormArray from data model)
  // ─────────────────────────────────────────────────────────────────────────────

  private patchPersonalForm(u: IUserData): void {
    this.personalFormGroup.patchValue({
      fName:            u.fName ?? '',
      lName:            u.lName ?? '',
      id:               u.id ?? '',
      email:            u.email ?? '',
      phone:            u.phone ?? '',
      dateOfBirth:      this.stringToDate(u.dateOfBirth),
      city:             u.city ?? '',
      familyStatus:     u.familyStatus ?? '',
      employmentStatus: u.employmentStatus ?? '',
    }, { emitEvent: false });
  }

  private patchSpouseForm(u: IUserData): void {
    const rawDate = u.spouseDateOfBirth ?? (u as any).spouse_date_of_birth;
    this.spouseFormGroup.patchValue({
      spouseFName:            u.spouseFName ?? '',
      spouseLName:            u.spouseLName ?? '',
      spouseId:               u.spouseId ?? '',
      spouseEmail:            u.spouseEmail ?? '',
      spousePhone:            u.spousePhone ?? '',
      spouseDateOfBirth:      this.stringToDate(rawDate),
      spouseEmploymentStatus: u.spouseEmploymentStatus ?? '',
    }, { emitEvent: false });
  }

  /** Resets the add-business form to empty state (called on modal open). */
  private patchAddBusinessForm(): void {
    this.addBusinessFormGroup.reset({
      proprietorRole:   BusinessProprietorRole.PRIMARY,
      businessName:      '',
      businessNumber:    this.isCompany()
        ? ''
        : getBusinessNumberForProprietor(this.userData, BusinessProprietorRole.PRIMARY),
      businessAddress:   '',
      businessPhone:     '',
      businessEmail:     '',
      businessType:      '',
      vatReportingType:  '',
      advanceTaxPercent: null,
    });
  }

  /** Resets the permission form to empty state (called on dialog open). */
  private patchAddPermissionForm(): void {
    this.addPermissionFormGroup.reset({ email: '' });
  }

  /** Rebuilds childrenFormArray to match the current children signal. */
  private patchChildrenFormArray(children: IChild[]): void {
    this.childrenFormArray.clear({ emitEvent: false });
    for (const child of children) {
      this.childrenFormArray.push(this.buildChildForm(child), { emitEvent: false });
    }
  }

  /** Rebuilds businessesFormArray to match the current businesses signal. */
  private patchBusinessesFormArray(businesses: Business[]): void {
    this.businessesFormArray.clear({ emitEvent: false });
    for (const biz of businesses) {
      this.businessesFormArray.push(this.buildBusinessForm(biz), { emitEvent: false });
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // Reactive Forms — shared helpers
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Converts a date string in dd-mm-yyyy, yyyy-mm-dd, or ISO format to a
   * local-midnight Date object. Returns null for empty / unparseable input.
   *
   * Uses explicit year/month/day construction to avoid UTC-midnight timezone
   * shifts that `new Date('yyyy-mm-dd')` would produce.
   */
  private stringToDate(val: string | Date | null | undefined): Date | null {
    if (!val) return null;
    if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
    const s = String(val).trim();
    if (/^\d{2}-\d{2}-\d{4}$/.test(s)) {
      const [d, m, y] = s.split('-');
      const date = new Date(+y, +m - 1, +d);
      return isNaN(date.getTime()) ? null : date;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      const [y, m, d] = s.split('-');
      const date = new Date(+y, +m - 1, +d);
      return isNaN(date.getTime()) ? null : date;
    }
    const date = new Date(s);
    return isNaN(date.getTime()) ? null : date;
  }
}
