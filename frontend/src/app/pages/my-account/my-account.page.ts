import { BankingConsentNavigation } from 'src/app/services/open-banking-terms';
import { SetupCollectionService } from '../agent-setup/setup-collection.service';
import { isWebinarOwner } from '../onboarding-demo-provider/onboarding-demo-connector.service';
import { SubscriptionHistoryNoticeComponent } from '../../components/subscription-history-notice.component';
import { TrialHistoryNoticeComponent } from 'src/app/components/trial-history-notice.component';
import { QuickClassificationComponent } from 'src/app/components/quick-classification/quick-classification.component';
import { HomeBetaComponent } from './home-beta.component';
import { AccountImageComponent } from 'src/app/components/account-image/account-image.component';
import { BankingSupportError, OpenBankingErrorComponent, bankingRequestError } from 'src/app/components/open-banking-management/open-banking-error.component';
import { IGenericTableAction } from 'src/app/components/generic-table/table-actions';
import { CommonModule } from '@angular/common';
import { Component, computed, effect, DestroyRef, ElementRef, inject, OnInit, signal, ViewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular';
import { AvatarModule } from 'primeng/avatar';
import { AvatarGroupModule } from 'primeng/avatargroup';
import { ProgressSpinnerModule } from 'primeng/progressspinner';
import { DialogService } from 'primeng/dynamicdialog';
import { isEqual } from 'lodash';
import { catchError, EMPTY, filter, finalize, map, Observable, of, ReplaySubject, Subscription, Subject, take, tap, takeUntil, takeWhile, switchMap, throwError, timer } from 'rxjs';
import { AccountAssociationDialogComponent } from 'src/app/components/account-association-dialog/account-association-dialog.component';
import { AddBillComponent } from 'src/app/components/add-bill/add-bill.component';
import { AddCategoryComponent } from 'src/app/components/add-category/add-category.component';
import { ButtonComponent } from 'src/app/components/button/button.component';
import { ButtonColor, ButtonSize } from 'src/app/components/button/button.enum';
import { ClassifyTranComponent } from 'src/app/components/classify-tran/classify-tran.component';
import { ConnectedPosition } from '@angular/cdk/overlay';
import { MannualExpenseComponent } from 'src/app/components/mannual-expense/mannual-expense.component';
import { MenuButtonComponent } from 'src/app/components/menu-button/menu-button.component';
import { MenuButtonItem } from 'src/app/components/menu-button/menu-button.model';
import { QuickUploadDriveDialogComponent } from 'src/app/components/quick-upload-drive-dialog/quick-upload-drive-dialog.component';
import { AuthService } from 'src/app/services/auth.service';
import { ClientPanelService } from 'src/app/services/clients-panel.service';
import { ExpenseDataService } from 'src/app/services/expense-data.service';
import { GenericService } from 'src/app/services/generic.service';
import { BusinessStatus, TransactionsOutcomesColumns } from 'src/app/shared/enums';
import { IMobileCardConfig, IItemNavigate, IRowDataTable, ISelectItem, ITransactionData, IUserData } from 'src/app/shared/interface';
import { SharedModule } from 'src/app/shared/shared.module';
import { buildTransactionColumns } from 'src/app/shared/transaction-columns.config';
import { captureSetupBankReturn, clearOwnerSetupReturn, ownerSetupReturn } from '../../services/owner-setup-return';
import { AgentConsentComponent } from '../../components/my-agent/agent-consent.component';
import { TransactionsService } from '../transactions/transactions.page.service';
import { OpenBankingNavigationService } from 'src/app/services/open-banking-navigation.service';
import { FeezbackService } from 'src/app/services/feezback.service';
import { SourceResult, SyncStatusService, isPreviousPullResult } from 'src/app/services/sync-status.service';
import { MessageService } from 'primeng/api';
import { BillingStateService } from 'src/app/services/billing-state.service';
import { AccessService, FeatureState } from 'src/app/services/access.service';
import { AccessHandlerService } from 'src/app/services/access-handler.service';
import { AppFeature, ModuleName } from 'src/app/shared/access-control';
import { AdminPanelService } from 'src/app/services/admin-panel.service';
import { DirectCardNoticeComponent } from 'src/app/components/direct-card-notice/direct-card-notice.component';

@Component({
  selector: 'app-my-account',
  templateUrl: './my-account.page.html',
  styleUrls: ['./my-account.page.scss'],
  standalone: true,
  imports: [SubscriptionHistoryNoticeComponent, TrialHistoryNoticeComponent, HomeBetaComponent, AgentConsentComponent, AccountImageComponent, OpenBankingErrorComponent, DirectCardNoticeComponent,
    CommonModule,
    FormsModule,
    IonicModule,
    SharedModule,
    AvatarModule,
    AvatarGroupModule,
    ButtonComponent,
    MenuButtonComponent,
    AccountAssociationDialogComponent,
    AddBillComponent,
    ClassifyTranComponent,
    QuickClassificationComponent,
    AddCategoryComponent,
    ProgressSpinnerModule,
],
  providers: [DialogService]
})
export class MyAccountPage implements OnInit {
  // Root uses Angular router-outlet; Ionic entry hooks are not guaranteed.
  readonly directNoticeActive = signal(true);
  readonly betaRefresh = signal(0);

  canReadHomeOverview(): boolean {
    if (!this.userData?.firebaseId) return false;
    if (this.isDelegatedClientView() || this.authService.isViewingAsClient()) {
      return this.authService.canAdminOperateViewingDemoUser() && this.userData.isDemo === true;
    }
    return this.userData.isDemo === true || !!this.userData.role?.includes('ADMIN') ||
      this.accessService.canAccessModule(ModuleName.AI);
  }

  readonly agentConsentReturn=signal(false);
  readonly directNoticeRefresh = signal(0);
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
      take(1),takeUntilDestroyed(this.destroyRef),
      finalize(()=>{this.fullSyncRetryStarting.set(false);if(!this.bankingFullSyncRetry.enabled())this.syncProcessStatus.set(null);}),
    ).subscribe({
      next:({previousRunId})=>{if(this.bankingFullSyncRetry.enabled())this.startSyncStatusPolling(true,0,previousRunId);},
      error:error=>{
        if(!this.bankingFullSyncRetry.enabled())return;
        this.syncProcessStatus.set('failed');
        this.bankingError.set(bankingRequestError(error,'OB-03'));
      },
    });
  }

  transactionService = inject(TransactionsService);
  genericService = inject(GenericService);
  expenseService = inject(ExpenseDataService);
  private readonly openBankingNavigation = inject(OpenBankingNavigationService);
  feezbackService = inject(FeezbackService);
  messageService = inject(MessageService);
  private readonly syncStatusService = inject(SyncStatusService);
  private readonly billingStateService = inject(BillingStateService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly accessService = inject(AccessService);
  private readonly accessHandlerService = inject(AccessHandlerService);
  private readonly clientPanelService = inject(ClientPanelService);
  private readonly adminPanelService = inject(AdminPanelService);

  readonly access = {
    createDocumentRecommended: computed(() => this.accessService.getFeatureState(AppFeature.DOC_CREATE_BUTTON_RECOMMENDED_PIVOT)),
    transactionsRecommended:   computed(() => this.accessService.getFeatureState(AppFeature.TRANSACTIONS_BUTTON_RECOMMENDED_PIVOT)),
    addExpense:                computed(() => this.accessService.getFeatureState(AppFeature.ADD_EXPENSE_BUTTON)),
    openBankingConnect:        computed(() => this.accessService.getFeatureState(AppFeature.OPEN_BANKING_CONNECT)),
    addOpenBankingButton:      computed(() => this.accessService.getFeatureState(AppFeature.ADD_OPEN_BANKING_BUTTON)),
    openBankingTable:          computed(() => this.accessService.getFeatureState(AppFeature.OPEN_BANKING_TABLE)),
  };

  onDocCreateCardClick(): void {
    if (this.isDelegatedClientView() && !this.authService.canAdminOperateViewingDemoUser()) {
      this.messageService.add({
        severity: 'warn',
        summary: 'אין הרשאה להפקת מסמך',
        detail: 'לא ניתן להפיק מסמך כאשר מנהל או רואה חשבון עובדים מתוך חשבון הלקוח.',
        life: 4500,
        key: 'br',
      });
      return;
    }
    const result = this.accessHandlerService.handleFeatureAccess(AppFeature.DOC_CREATE_BUTTON_RECOMMENDED_PIVOT);
    if (result.allowed) {
      this.router.navigate(['/doc-create']);
    }
  }

  onTransactionsCardClick(): void {
    const result = this.accessHandlerService.handleFeatureAccess(AppFeature.TRANSACTIONS_BUTTON_RECOMMENDED_PIVOT);
    if (result.allowed) {
      this.router.navigate(['/transactions']);
    }
  }

  dialogService = inject(DialogService);
  // dialogRef = inject(DynamicDialogRef);
  // dialogConfig = inject(DynamicDialogConfig);
  isLoadingDataTable = signal<boolean>(false);
  /** Passed to generic-table via [processStatus]. null = normal rendering. */
  readonly syncProcessStatus = signal<'running' | 'failed' | null>(null);
  readonly syncSourceResults = signal<SourceResult[]>([]);
  readonly syncRanThisSession = signal(false);
  readonly isRetryingSource = signal<string | null>(null);
  /** Emitting on this Subject cancels the current polling session so a new one can start cleanly. */
  private readonly restartPolling$ = new Subject<void>();
  // mobileMenuOpen = signal<boolean>(false);
  isLoadingFeezback = signal<boolean>(false);
  isLoadingUserAccounts = signal<boolean>(false);
  userData: IUserData;
  readonly isResettingDemoData = signal(false);
  transToClassify: Observable<ITransactionData[]>;
  private readonly transactionRows = new ReplaySubject<ITransactionData[]>(1);
  private transactionRead?: Subscription;
  private lastTransactionRows?: IRowDataTable[];
  readonly waitingForSyncStart = signal(false);

  buttonSize = ButtonSize;
  buttonColor = ButtonColor;
  isMobile = computed(() => this.genericService.isMobile());
  readonly moreActions = signal(false);
  @ViewChild(HomeBetaComponent) private home?: HomeBetaComponent;

  warnPartialOverview(): void {
    if (!this.bankingError()) {
      this.messageService.add({ key: 'br', severity: 'warn', summary: 'הסנכרון לא הושלם',
        detail: 'ייתכן שחלק מהתנועות חסרות.', closable: true, life: 10000 });
    }
  }

  // Feezback onboarding dialog (shown only when arriving from Feezback URL)
  // 'awaiting-webhook' = consent OK, waiting for the UserDataIsAvailable webhook
  //   (discovery) before the pull button can be enabled.
  // 'prompt'           = discovery done; waiting for the user to click "pull".
  feezbackDialogVisible = signal<boolean>(false);
  feezbackDialogStatus = signal<'awaiting-webhook' | 'prompt' | 'loading' | 'success' | 'failure' | null>(null);
  /** Cancels the post-consent webhook-readiness poll when it resolves / dialog closes. */
  private readonly stopWebhookPoll$ = new Subject<void>();
  feezbackDialogTitle = signal<string>('');
  /** Remembers the dev `?simulate=true` flag across the prompt → pull click (query params are cleared on return). */
  private pendingPostConsentSimulate = false;
  /** Dev sim scenario (?scenario=) — drives Stage B/C simulate-webhook / simulate-pull calls. */
  private pendingPostConsentScenario = 'success';
  /** Decorative status indicator next to the dialog title. null = no icon. */
  feezbackDialogIcon = signal<'success' | 'warning' | 'error' | null>(null);

  /**
   * Classifies the failure by retry capability. A pending/failed source with
   * consentId + resourceId is a sync error ("נסה שוב"); missing provider
   * identifiers means the source requires reconnection.
   * null when no source is in a failed/not-synced state.
   */
  dialogErrorType = computed<'consent' | 'sync' | null>(() => {
    const rows = this.syncSourceResults();
    if (rows.length === 0) return null;
    const hasConsentIssue = rows.some(r => this.needsSourceReconnect(r));
    if (hasConsentIssue) return 'consent';
    const hasSyncFail = rows.some(r => this.canRetrySource(r));
    return hasSyncFail ? 'sync' : null;
  });

  /**
   * True when EVERY source is directly retryable (no successes, no consent gaps).
   * Drives the single big "נסה שוב" button for the all-failed-sync case.
   * For partial sync failures (some success, some failed), we show per-source retry instead.
   */
  dialogAllSyncFailed = computed<boolean>(() => {
    const rows = this.syncSourceResults();
    if (rows.length === 0) return false;
    return rows.every(r => this.canRetrySource(r));
  });

  /** A discovered source with both provider identifiers can be pulled again. */
  canRetrySource(source: SourceResult): boolean {
    const retryableStatus = source.status === 'failed' || source.status === 'not_synced';
    return retryableStatus && !!source.consentId && !!source.resourceId;
  }

  /** Reconnect only when a pending/failed source lacks provider authorization data. */
  needsSourceReconnect(source: SourceResult): boolean {
    const pendingStatus = source.status === 'failed' || source.status === 'not_synced';
    return pendingStatus && (!source.consentId || !source.resourceId);
  }

  // Consent dialog — shown before redirecting to Feezback portal
  consentDialogVisible = signal<boolean>(false);
  consentChecked = signal<boolean>(false);

  // ─── CardCom payment result banner ───────────────────────────────────────
  // Shown after the user returns from the CardCom hosted payment page.
  // Query params only mark "the user returned" — billing/me is the source of truth.
  readonly cardcomReturnDetected = signal(false);
  readonly paymentBannerDismissed = signal(false);
  readonly paymentPolling = signal(false);
  readonly resendingReceiptEmail = signal(false);
  readonly retryingInvoice = signal(false);
  private readonly cardcomRedirectFailure = signal<{ responseCode: string | null; status: string | null } | null>(null);
  /**
   * Which CardCom flow the current return belongs to. Set from a sessionStorage
   * marker written before redirect (change-payment-method sets 'CHANGE_PM';
   * checkout leaves it unset → 'CHECKOUT'). Drives which banner is shown, since
   * both flows share the same success/failed redirect URL.
   */
  private readonly cardcomFlow = signal<'CHECKOUT' | 'CHANGE_PM'>('CHECKOUT');
  private paymentReturnDetectedAt = 0;
  private paymentPollAttempts = 0;
  private hasCanonicalCheckoutContext = false;
  /**
   * Bounded poll spans the same window as PAYMENT_STATUS_TIMEOUT_MS (90s) so we
   * keep checking for a late-arriving webhook right up until the timeout fires.
   */
  private readonly PAYMENT_POLL_MAX_ATTEMPTS = 30;
  private readonly PAYMENT_POLL_INTERVAL_MS = 3000;
  /** Accept a billingPaymentResult as "for this return" if created up to this long before detection (clock skew / webhook racing the redirect). */
  private readonly PAYMENT_FRESHNESS_WINDOW_MS = 2 * 60_000;
  /**
   * Hard timeout: if we still don't know the outcome (webhook never arrived,
   * network issue, ngrok down, provider issue, etc.) after this long, stop
   * waiting and show PAYMENT_STATUS_UNKNOWN instead of spinning forever.
   */
  private readonly PAYMENT_STATUS_TIMEOUT_MS = 90_000;
  private paymentTimeoutHandle: ReturnType<typeof setTimeout> | null = null;
  /** Set once PAYMENT_STATUS_TIMEOUT_MS has elapsed since the CardCom redirect with no resolved outcome. */
  readonly paymentTimedOut = signal(false);

  private static readonly PAYMENT_STATUS_UNKNOWN_MESSAGE =
    'לא הצלחנו להשלים באופן אוטומטי את תהליך הפעלת המנוי.\n' +
    'ייתכן שהתשלום שלך כבר עובד בהצלחה.\n' +
    'אנא אל תבצע/י תשלום נוסף.\n' +
    'צור/י קשר עם התמיכה ואנחנו נבדוק את העסקה ונשלים את ההפעלה במידת הצורך.';

  readonly paymentResultBanner = computed<
    | { kind: 'success'; message: string }
    | { kind: 'email-failed'; message: string; eventId: number }
    | { kind: 'invoice-failed'; message: string; eventId: number }
    | { kind: 'failed'; message: string; detail?: string }
    | { kind: 'unknown'; message: string }
    | { kind: 'processing'; message: string }
    | null
  >(() => {
    if (!this.cardcomReturnDetected() || this.paymentBannerDismissed()) return null;
    // Change-payment-method returns are handled by paymentMethodResultBanner.
    if (this.cardcomFlow() === 'CHANGE_PM') return null;

    const redirectFailure = this.cardcomRedirectFailure();
    if (redirectFailure) {
      return {
        kind: 'failed',
        message: 'התשלום נכשל',
        detail: redirectFailure.responseCode ? `קוד שגיאה: ${redirectFailure.responseCode}` : undefined,
      };
    }

    const result = this.billingStateService.billingPaymentResult();
    const isFresh =
      !!result &&
      (this.hasCanonicalCheckoutContext || new Date(result.createdAt).getTime() >= this.paymentReturnDetectedAt - this.PAYMENT_FRESHNESS_WINDOW_MS);

    const processingState = {
      kind: 'processing' as const,
      message: 'ממתינים לאימות התשלום ולהשלמת הפעלת המנוי והחשבונית. אין לבצע תשלום נוסף.',
    };

    if (isFresh && result) {
      if (result.paymentStatus === 'FAILED') {
        return { kind: 'failed', message: 'התשלום נכשל', detail: result.failureReason ?? undefined };
      }
      // Charge was verified by CardCom but our own activation logic failed —
      // never call this "payment failed", the user may already be charged.
      if (result.paymentStatus === 'ACTIVATION_FAILED') {
        return { kind: 'unknown', message: MyAccountPage.PAYMENT_STATUS_UNKNOWN_MESSAGE };
      }
      if (result.receiptDocId != null) {
        if (result.receiptEmailSent === false) {
          return {
            kind: 'email-failed',
            message: 'התשלום בוצע בהצלחה והחשבונית נוצרה, אבל השליחה למייל נכשלה.',
            eventId: result.latestPaymentEventId!,
          };
        }
        return {
          kind: 'success',
          message: `התשלום בוצע בהצלחה.${result.receiptEmail ? ` חשבונית מס קבלה נשלחה למייל: ${result.receiptEmail}` : ' חשבונית מס קבלה נשלחה למייל שלך.'}`,
        };
      }
      // Payment succeeded but the receipt document hasn't been created yet.
      // Distinguish "still generating" from "generation permanently failed" —
      // payment success is already confirmed here, so this is never "failed payment".
      if (result.receiptFailed || this.paymentTimedOut()) {
        return {
          kind: 'invoice-failed',
          message: 'התשלום בוצע בהצלחה.\nהייתה תקלה בהפקה או בשליחה של החשבונית.',
          eventId: result.latestPaymentEventId!,
        };
      }
      return processingState;
    }

    // No resolved outcome yet — webhook may still be in flight, or may never arrive.
    if (this.paymentTimedOut()) {
      return { kind: 'unknown', message: MyAccountPage.PAYMENT_STATUS_UNKNOWN_MESSAGE };
    }

    return processingState;
  });

  /**
   * Banner shown after returning from a change-payment-method (CreateTokenOnly)
   * flow. Never involves a charge/receipt — it only confirms the saved card was
   * replaced. Driven by billing/me's paymentMethodUpdateResult.
   */
  readonly paymentMethodResultBanner = computed<
    | { kind: 'success'; message: string }
    | { kind: 'failed'; message: string; detail?: string }
    | { kind: 'unknown'; message: string }
    | { kind: 'processing'; message: string }
    | null
  >(() => {
    if (!this.cardcomReturnDetected() || this.paymentBannerDismissed()) return null;
    if (this.cardcomFlow() !== 'CHANGE_PM') return null;

    const redirectFailure = this.cardcomRedirectFailure();
    if (redirectFailure) {
      return {
        kind: 'failed',
        message: 'החלפת אמצעי התשלום נכשלה',
        detail: redirectFailure.responseCode ? `קוד שגיאה: ${redirectFailure.responseCode}` : undefined,
      };
    }

    const result = this.billingStateService.paymentMethodUpdateResult();
    const isFresh =
      !!result &&
      new Date(result.createdAt).getTime() >= this.paymentReturnDetectedAt - this.PAYMENT_FRESHNESS_WINDOW_MS;

    if (isFresh && result) {
      if (result.status === 'SUCCESS') {
        const cardLabel = result.last4 ? ` (מסתיים ב-${result.last4})` : '';
        return { kind: 'success', message: `אמצעי התשלום עודכן בהצלחה${cardLabel}.` };
      }
      return { kind: 'failed', message: 'החלפת אמצעי התשלום נכשלה', detail: result.failureReason ?? undefined };
    }

    // No charge occurs in this flow, so a lost webhook is low-risk — show a calm
    // "still processing" message that resolves to an informational note on timeout.
    if (this.paymentTimedOut()) {
      return {
        kind: 'unknown',
        message:
          'לא הצלחנו לאשר את עדכון אמצעי התשלום באופן אוטומטי.\n' +
          'ייתכן שהעדכון עדיין מתבצע — רענן/י את העמוד בעוד מספר דקות.',
      };
    }
    return { kind: 'processing', message: 'מעדכנים את אמצעי התשלום שלך...' };
  });



  private readonly allItemsNavigate: IItemNavigate[] = [
    { name: "הפקת מסמך", link: "/doc-create", image: "../../../assets/icon-doc-create.svg", content: 'מפיקים מסמך בקלי קלות', id: '0', index: 'zero' },
    { name: "הנהלת חשבונות", link: "/book-keeping", image: "../../../assets/icon-my-docs.svg", content: 'ניהול הכנסות והוצאות העסק', id: '1', index: 'one' },
    { name: "התזרים שלי", link: "/transactions", image: "../../../assets/icon-my-trans.svg", content: 'צפייה וסיווג תנועות בחשבון', id: '2', index: 'two' },
    { name: "דוחות", link: "/reports", image: "../../../assets/icon-report-create.svg", content: 'דוחות לרשויות בקליק', id: '3', index: 'three' },
  ];

  /**
   * Reactive list of recommended-action cards.
   * Filters items based on access state so HIDE-configured features are never rendered.
   * Document creation deliberately stays visible in delegated-client mode;
   * its controlled click handler explains that the acting user lacks permission.
   */
  readonly itemsNavigate = computed<IItemNavigate[]>(() => {
    const showTransactions = this.access.transactionsRecommended().visible;
    return this.allItemsNavigate.filter(item => {
      if (item.link === '/transactions') return showTransactions;
      return true;
    });
  });

  // ─── User-context signals (set in ngOnInit from userData) ────────────────
  isOnlyEmployer = signal<boolean>(false);
  businessStatus = signal<BusinessStatus>(BusinessStatus.NO_BUSINESS);
  hasOpenBanking = signal<boolean>(false);
  readonly BusinessStatus = BusinessStatus;

  /** True whenever an accountant or admin is operating in a represented
   * client's context. Personal identity and onboarding prompts belong to the
   * account owner, so the delegated dashboard deliberately hides them.
   * The selected-client marker is synchronous and survives route changes;
   * unlike viewAsUserData it cannot briefly become false during loading. */
  isDelegatedClientView(): boolean {
    return this.clientPanelService.getSelectedClientId() != null;
  }

  private readonly setupCollection = inject(SetupCollectionService);

  resetDemoData(): void {
    if (!this.userData?.canSelfResetDemoData || this.isDelegatedClientView() || this.isResettingDemoData()) return;
    if (!window.confirm('לאפס את סביבת הדמו? כל השינויים שביצעת בנתוני הדמו יימחקו.')) return;

    this.isResettingDemoData.set(true);
    this.adminPanelService.resetDemoTestData()
      .pipe(finalize(() => this.isResettingDemoData.set(false)))
      .subscribe({
        next: (result) => {
          if (result.restartOnboarding) {
            const owner = this.authService.getCurrentAuthUser()?.uid;
            if (owner) {
              clearOwnerSetupReturn(owner);
              this.setupCollection.resetForOwner(owner);
            }
            void this.router.navigateByUrl('/agent/setup', { replaceUrl: true });
            return;
          }
          this.messageService.add({
            severity: 'success',
            summary: 'סביבת הדמו אופסה',
            detail: 'נתוני הבנקאות הוחזרו לנקודת ההתחלה.',
            life: 4000,
            key: 'br',
          });
          this.transactionService.getAllBills();
          this.getTransToClassify();
          this.startSyncStatusPolling();
        },
        error: (error) => {
          this.messageService.add({
            severity: 'error',
            summary: 'האיפוס נכשל',
            detail: error?.error?.message ?? 'לא הצלחנו לאפס את סביבת הדמו. נסי שוב.',
            life: 5000,
            key: 'br',
          });
        },
      });
  }

  // ─── Column definitions: derived from shared config ───────────────────────
  fieldsNamesExpenses = computed(() =>
    buildTransactionColumns({
      businessStatus: this.businessStatus(),
      isOnlyEmployer: this.isOnlyEmployer(),
      myAccountUnclassified: true,
    })
  );

  // ─── Mobile card configuration ───────────────────────────────────────────
  mobileCardConfig: IMobileCardConfig = {
    primaryFields:    [TransactionsOutcomesColumns.NAME],
    highlightedField:  TransactionsOutcomesColumns.SUM,
    dateField:         TransactionsOutcomesColumns.BILL_DATE,
    hiddenFields:      [],
    highlightedValueFormat: 'plain',   // sum is pre-formatted with the currency symbol (₪/$/€/£)
  };

  // ─── Dialog visibility signals ────────────────────────────────────────────
  visibleAccountAssociationDialog = signal<boolean>(false);
  visibleClassifyTran             = signal<boolean>(false);
  visibleAddBill                  = signal<boolean>(false);
  visibleAddCategory              = signal<boolean>(false);

  // ─── Shared panel data ────────────────────────────────────────────────────
  leftPanelData     = signal<IRowDataTable>(null);
  incomeMode        = signal<boolean>(false);
  subCategoryMode   = signal<boolean>(false);
  categoryName      = signal<string>('');
  accountsList      = signal<ISelectItem[]>([]);
  @ViewChild(QuickClassificationComponent) quickClassification?: QuickClassificationComponent;


  private static isBillUnassigned(row: IRowDataTable): boolean {
    const b = row?.['billName'];
    return !b || String(b).trim() === '' || b === 'לא שוייך';
  }

  // ─── Row actions ─────────────────────────────────────────────────────────
  rowActions: IGenericTableAction[] = [
    {
      name: 'associate',
      icon: 'pi pi-link',
      title: 'שייך לחשבון',
      showWhen: (row) => MyAccountPage.isBillUnassigned(row),
      action: (_, row) => row && this.onAssociateAccount(row),
    },
    {
      name: 'classify',
      icon: 'pi pi-tag',
      title: 'סיווג תנועה',
      showWhen: (row) => !MyAccountPage.isBillUnassigned(row),
      action: (_, row) => row && this.onClassifyTransaction(row),
    },
    {
      name: 'quickClassify',
      icon: 'pi pi-bolt',
      title: 'סיווג מהיר',
      showWhen: (row) => !MyAccountPage.isBillUnassigned(row),
      showLoadingOnTrigger: true,
      isLoading: row => this.quickClassification?.loadingFor(row) ?? false,
      action: (_, row) => row && this.onQuickClassify(row),
    },
  ];

  constructor(
    private authService: AuthService,
    private route: ActivatedRoute,
    private router: Router,
  ) {
    this.observeOwnerProfile();
    this.observeClassificationChanges();
  }

  private observeClassificationChanges(): void {
    this.transactionService.classificationsChanged$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(owner => {
      if (!this.isDelegatedClientView() && !this.authService.isViewingAsClient() && this.authService.getCurrentAuthUser()?.uid === owner) this.getTransToClassify();
    });
  }

  private observeOwnerProfile(): void {
    this.authService.ownerProfileUpdates$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(profile => {
      if (profile && !this.isDelegatedClientView() && !this.authService.isViewingAsClient() &&
        this.authService.getCurrentAuthUser()?.uid === profile.firebaseId) {
        this.userData = profile;
        this.hasOpenBanking.set(!!profile.hasOpenBanking);
        if (this.transToClassify) this.getTransToClassify();
      }
    });
  }

  ionViewWillEnter(): void {
    this.directNoticeActive.set(true);
    this.directNoticeRefresh.update(value => value + 1);
    // Ionic may retain this page while Settings updates the owner's profile.
    const profile = this.authService.getUserDataFromLocalStorage();
    if (profile) { this.userData = profile; this.hasOpenBanking.set(!!profile.hasOpenBanking); }
    if (this.transToClassify) this.getTransToClassify();
  }

  ionViewWillLeave(): void {
    this.directNoticeActive.set(false);
  }

  private readonly bankingTracePage = Math.random().toString(36).slice(2, 12);

  private traceBanking(event: string, details: Record<string, unknown> = {}): void {
    console.info('[BankingFlow] ' + JSON.stringify({ at: new Date().toISOString(),
      pageTrace: this.bankingTracePage, event, dialogStatus: this.feezbackDialogStatus(),
      dialogVisible: this.feezbackDialogVisible(), ...details }));
  }

  private readonly bankingDialogTrace = effect(() => {
    this.traceBanking('dialog_state', { syncStatus: this.syncProcessStatus() });
  });

  private readonly syncNewHomeCacheOnEntry = effect(onCleanup => {
    const request = this.checkNewHomeCache();
    if (request) onCleanup(() => request.unsubscribe());
  });

  private checkNewHomeCache(): Subscription | undefined {
    if (isWebinarOwner(this.userData?.firebaseId) || !this.directNoticeActive() || !this.hasOpenBanking() || !this.canReadHomeOverview() ||
        this.isDelegatedClientView() || this.authService.isViewingAsClient()) return undefined;

    return this.syncStatusService.syncIfCacheEmpty().subscribe({
      next: ({ syncing }) => {
        if (syncing) this.startSyncStatusPolling();
      },
      error: error => console.warn('[MyAccount] Home cache check failed', error?.status),
    });
  }

  ngOnInit() {
    console.log("MyAccountPage initialized");

    this.userData = this.authService.getUserDataFromLocalStorage();
    if (this.userData?.employmentStatus === 'employee' && this.userData?.spouseEmploymentStatus === 'employee') {
      this.isOnlyEmployer.set(true);
    }
    if (this.userData?.businessStatus === BusinessStatus.MULTI_BUSINESS) {
      this.businessStatus.set(BusinessStatus.MULTI_BUSINESS);
    } else if (this.userData?.businessStatus === BusinessStatus.SINGLE_BUSINESS) {
      this.businessStatus.set(BusinessStatus.SINGLE_BUSINESS);
    }

    this.hasOpenBanking.set(!!this.userData?.hasOpenBanking);

    this.transactionService.getAllBills();
    this.accountsList = this.transactionService.accountsList;

    if (isWebinarOwner(this.userData?.firebaseId)) {
      // Re-read the true connection state after a synthetic consent or reset.
      // Do not start a live sync or a post-login Feezback fallback.
      this.authService.refreshOwnerProfile().pipe(take(1), takeUntilDestroyed(this.destroyRef)).subscribe();
      return;
    }
    if (this.hasOpenBanking()) {
      // Read cached rows while polling determines whether a job is running.
      this.syncProcessStatus.set(null);

      if (this.consumeDemoBankLoaderFlag()) {
        // Demo entrance: hold the "נתונים נמשכים מהבנק" loader for 5s
        // before letting the real sync polling resolve (which would
        // instantly flip to 'completed' for seeded demo data).
        setTimeout(() => this.startSyncStatusPolling(), 5000);
      } else {
        // A fresh login gets a bounded scheduling grace period. Ordinary
        // navigation immediately uses the persisted job state.
        this.startSyncStatusPolling(this.consumeFreshLoginFlag());
      }
    }

    this.initFeezbackDialogFromReturnUrl();
    this.initPaymentResultFromReturnUrl();

    this.destroyRef.onDestroy(() => {
      if (this.paymentTimeoutHandle) clearTimeout(this.paymentTimeoutHandle);
    });
  }

  /** Reads and clears the one-shot flag set by AuthService.signIn(true) on an
   *  actual fresh login (see its doc-comment) — tells us a post-login sync
   *  was just triggered, so the first poll should wait for 'running'. */
  private consumeFreshLoginFlag(): boolean {
    if (typeof sessionStorage === 'undefined') return false;
    const flag = sessionStorage.getItem('tm.freshLoginSync');
    if (!flag) return false;
    sessionStorage.removeItem('tm.freshLoginSync');
    return true;
  }

  /** Reads and clears the one-shot flag set by the admin demo-data panel when
   *  it routed into this page on behalf of a demo user. */
  private consumeDemoBankLoaderFlag(): boolean {
    if (typeof sessionStorage === 'undefined') return false;
    const flag = sessionStorage.getItem('tm.demoSimulateBankLoader');
    if (!flag) return false;
    sessionStorage.removeItem('tm.demoSimulateBankLoader');
    return true;
  }

  /** Feezback consent redirect lands on `/my-account?feezbackStatus=...` (see backend JWT redirects). */
  private initFeezbackDialogFromReturnUrl(): void {
    const status = this.route.snapshot.queryParamMap.get('feezbackStatus');
    const simulate = this.route.snapshot.queryParamMap.get('simulate') === 'true';
    const scenario = this.route.snapshot.queryParamMap.get('scenario') ?? 'success';
    if (status !== 'success' && status !== 'failure') return;
    const setupOwner = this.authService?.getCurrentAuthUser?.()?.uid;
    const setupAttempt = this.route.snapshot.queryParamMap.get('onboardingAttempt');
    if (setupAttempt !== null) {
      if (setupOwner && captureSetupBankReturn(setupOwner, status, setupAttempt)) {
        this.openBankingNavigation.clear();
        void this.router.navigateByUrl('/agent/setup', { replaceUrl: true });
      } else {
        void this.router.navigateByUrl('/my-account', { replaceUrl: true });
      }
      return;
    }
    if (ownerSetupReturn(setupOwner)) {
      this.openBankingNavigation.clear();
      void this.router.navigateByUrl('/agent/setup', { replaceUrl: true });
      return;
    }
    if (status === 'failure') {
      void this.openBankingNavigation.returnToOrigin();
      return;
    }
    this.traceBanking('consent_browser_return', { status, simulate });
    this.openBankingNavigation.clear();
    this.pendingPostConsentScenario = scenario;

    void this.router.navigate(['/my-account'], {
      replaceUrl: true,
      queryParams: {},
      queryParamsHandling: '',
    });

    if (status === 'success') {
      // Consent succeeded, but the user can only pull AFTER the
      // UserDataIsAvailable webhook has run discovery (Source rows with
      // consentId + resourceId). Show the dialog immediately in
      // 'awaiting-webhook' (loader) and poll until discovery completes,
      // then flip to 'prompt'.
      this.feezbackDialogStatus.set('awaiting-webhook');
      this.feezbackDialogTitle.set('שמחים שהצטרפת לבנקאות הפתוחה');
      this.feezbackDialogIcon.set(null);
      this.feezbackDialogVisible.set(true);
      this.pendingPostConsentSimulate = simulate;

      // Browser return is not proof of a valid provider connection.

      if (simulate) {
        // Dev: drive the SAME temporal flow as production. The real
        // post-consent-sync poll runs (prints "[PostConsent] … waiting for
        // data-available webhook"); after 15s we fire dev/simulate-webhook
        // (prints the real DATA-AVAILABLE/SOURCE-DISCOVERY block + flips the
        // backend to 'completed') so the same poll then advances to 'prompt'.
        console.log('[MyAccount][DevSim] awaiting-webhook — real poll running; simulating data-available webhook in 15s');
        this.pollForWebhookReady();
        setTimeout(() => {
          if (this.feezbackDialogStatus() !== 'awaiting-webhook') return;
          this.syncStatusService.simulateWebhook(this.pendingPostConsentScenario)
            .pipe(take(1), takeUntilDestroyed(this.destroyRef))
            .subscribe({
              next: () => console.log('[MyAccount][DevSim] simulated data-available webhook fired'),
              error: (e) => console.error('[MyAccount][DevSim] simulateWebhook failed', e),
            });
        }, 15_000);
      } else {
        this.pollForWebhookReady();
      }
    }
  }

  /**
   * CardCom redirects back to /my-account with hosted-page params after checkout.
   * These params only mark "the user returned from CardCom" — billing/me (the
   * webhook's result) is the source of truth for payment/invoice/email status.
   */
  private initPaymentResultFromReturnUrl(): void {
    const params = this.route.snapshot.queryParamMap;
    const responseCode = params.get('ResponseCode') ?? params.get('responsecode');
    const status = params.get('Status') ?? params.get('status');
    const lowProfileCode = params.get('lowprofilecode') ?? params.get('LowProfileCode');
    const internalDealNumber = params.get('internalDealNumber') ?? params.get('internaldealnumber');

    const cardcomReturned = !!(responseCode || status || lowProfileCode || internalDealNumber);
    if (!cardcomReturned) return;

    this.cardcomReturnDetected.set(true);
    this.paymentBannerDismissed.set(false);
    this.paymentReturnDetectedAt = Date.now();

    // Which flow are we returning from? Set before redirect (change-payment-method
    // writes 'CHANGE_PM'; checkout leaves it unset). Consume the one-shot marker.
    const flowMarker =
      typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('tm.cardcomFlow') : null;
    this.cardcomFlow.set(flowMarker === 'CHANGE_PM' ? 'CHANGE_PM' : 'CHECKOUT');
    if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem('tm.cardcomFlow');
    const checkoutId = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('tm.checkoutLowProfileId') : null;
    this.hasCanonicalCheckoutContext = this.cardcomFlow() === 'CHECKOUT' && !!checkoutId;
    this.billingStateService.setCheckoutReturnContext(this.cardcomFlow() === 'CHECKOUT' ? checkoutId : null);
    if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem('tm.checkoutLowProfileId');

    // CardCom convention: ResponseCode/Status === '0' means success.
    const redirectIndicatesFailure =
      (responseCode != null && responseCode !== '0') || (status != null && status !== '0');
    this.cardcomRedirectFailure.set(redirectIndicatesFailure ? { responseCode, status } : null);

    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {},
      replaceUrl: true,
    });

    this.billingStateService.refreshBillingState().then(() => {
      if (!redirectIndicatesFailure) {
        this.startPaymentTimeoutTimer();
        this.startPaymentResultPolling();
      }
    });
  }

  /**
   * Stop-loss for the "webhook never arrives" failure mode: charge succeeds at
   * CardCom but the webhook is lost (network issue, ngrok down, provider issue),
   * so billing/me never resolves a terminal outcome. Without this, the banner
   * would stay on "processing" forever and the user might pay again, risking a
   * duplicate charge. After PAYMENT_STATUS_TIMEOUT_MS, flip to PAYMENT_STATUS_UNKNOWN.
   */
  private startPaymentTimeoutTimer(): void {
    if (this.paymentTimeoutHandle) clearTimeout(this.paymentTimeoutHandle);
    this.paymentTimedOut.set(false);
    this.paymentTimeoutHandle = setTimeout(() => {
      this.paymentTimedOut.set(true);
    }, this.PAYMENT_STATUS_TIMEOUT_MS);
  }

  /** Bounded poll — webhook may still be finishing receipt generation when the user lands back. */
  private startPaymentResultPolling(): void {
    this.paymentPollAttempts = 0;
    this.pollPaymentResultTick();
  }

  private pollPaymentResultTick(): void {
    // Change-payment-method flow: resolve on a fresh paymentMethodUpdateResult.
    if (this.cardcomFlow() === 'CHANGE_PM') {
      const pm = this.billingStateService.paymentMethodUpdateResult();
      const pmFresh =
        !!pm &&
        new Date(pm.createdAt).getTime() >= this.paymentReturnDetectedAt - this.PAYMENT_FRESHNESS_WINDOW_MS;

      if (pmFresh || this.paymentPollAttempts >= this.PAYMENT_POLL_MAX_ATTEMPTS) {
        this.paymentPolling.set(false);
        if (this.paymentTimeoutHandle) {
          clearTimeout(this.paymentTimeoutHandle);
          this.paymentTimeoutHandle = null;
        }
        if (pmFresh && pm?.status === 'SUCCESS' && sessionStorage.getItem('tm.openBankingEnrollmentReturn') === '1') {
          sessionStorage.removeItem('tm.openBankingEnrollmentReturn');
          void this.router.navigate(['/billing/open-banking'], { queryParams: { resumeCard: '1' } });
        }
        return;
      }

      this.paymentPolling.set(true);
      this.paymentPollAttempts++;
      setTimeout(() => {
        this.billingStateService.refreshBillingState().finally(() => this.pollPaymentResultTick());
      }, this.PAYMENT_POLL_INTERVAL_MS);
      return;
    }

    const result = this.billingStateService.billingPaymentResult();
    const isFresh =
      !!result &&
      (this.hasCanonicalCheckoutContext || new Date(result.createdAt).getTime() >= this.paymentReturnDetectedAt - this.PAYMENT_FRESHNESS_WINDOW_MS);
    const isDone =
      isFresh &&
      result &&
      (result.paymentStatus === 'FAILED' ||
        result.paymentStatus === 'ACTIVATION_FAILED' ||
        result.receiptDocId != null ||
        result.receiptFailed);

    if (isDone || this.paymentPollAttempts >= this.PAYMENT_POLL_MAX_ATTEMPTS) {
      this.paymentPolling.set(false);
      if (this.paymentTimeoutHandle) {
        clearTimeout(this.paymentTimeoutHandle);
        this.paymentTimeoutHandle = null;
      }
      return;
    }

    this.paymentPolling.set(true);
    this.paymentPollAttempts++;
    setTimeout(() => {
      this.billingStateService.refreshBillingState().finally(() => this.pollPaymentResultTick());
    }, this.PAYMENT_POLL_INTERVAL_MS);
  }

  resendReceiptEmailClick(eventId: number): void {
    this.resendingReceiptEmail.set(true);
    this.billingStateService.resendReceiptEmail(eventId)
      .then(result => {
        if (!result.sent) {
          this.messageService.add({
            severity: 'error',
            summary: 'שגיאה',
            detail: result.error ?? 'שליחת החשבונית במייל נכשלה. נסה שוב.',
            life: 5000,
            key: 'br',
          });
        }
      })
      .finally(() => this.resendingReceiptEmail.set(false));
  }

  retryInvoiceClick(eventId: number): void {
    this.retryingInvoice.set(true);
    this.billingStateService.generateMissingReceipt(eventId)
      .then(result => {
        if (!result.sent && !result.created) {
          this.messageService.add({
            severity: 'error',
            summary: 'שגיאה',
            detail: result.error ?? 'הפקת החשבונית נכשלה. נסה שוב.',
            life: 5000,
            key: 'br',
          });
        }
      })
      .finally(() => this.retryingInvoice.set(false));
  }

  dismissPaymentResultBanner(): void {
    this.paymentBannerDismissed.set(true);
  }

  /**
   * Polls POST /transactions/post-consent-sync until the UserDataIsAvailable
   * webhook has completed discovery ('completed'), then enables the pull button
   * by flipping the dialog from 'awaiting-webhook' to 'prompt'. Bounded so a
   * lost webhook doesn't spin forever — after MAX_ATTEMPTS we show a failure.
   */
  private pollForWebhookReady(): void {
    this.stopWebhookPoll$.next(); // cancel any previous poll
    const INTERVAL_MS = 4000;
    const MAX_ATTEMPTS = 45; // ~3 min
    let attempt = 0;

    const tick = (): void => {
      attempt++;
      const requestStartedAt = Date.now();
      this.traceBanking('readiness_request', {attempt});
      this.syncStatusService.triggerPostConsentSync()
        .pipe(take(1), takeUntil(this.stopWebhookPoll$), takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (res) => {
            this.traceBanking('readiness_response', {attempt, status:res.status, durationMs:Date.now()-requestStartedAt, supportCode:res.supportError?.code, errorId:res.supportError?.errorId});
            if (this.feezbackDialogStatus() !== 'awaiting-webhook') return; // dialog moved on
            if (res.status === 'failed') {
              this.bankingError.set(res.supportError ?? null);
              this.feezbackDialogStatus.set('failure');
              this.feezbackDialogTitle.set('לא הצלחנו להשלים את בדיקת החיבור. פרטי השגיאה מופיעים במסך.');
              return;
            }
            if (res.status === 'completed') {
              this.authService.restoreUserData().pipe(take(1), takeUntilDestroyed(this.destroyRef)).subscribe({
                next: user => {
                  this.traceBanking('readiness_profile', {hasOpenBanking:!!user?.hasOpenBanking});
                  this.hasOpenBanking.set(!!user?.hasOpenBanking);
                  this.feezbackDialogStatus.set(user?.hasOpenBanking ? 'prompt' : 'failure');
                  if(user?.hasOpenBanking && !this.isDelegatedClientView())this.agentConsentReturn.set(true);
                  if (!user?.hasOpenBanking) this.feezbackDialogTitle.set('לא נמצא חיבור פעיל לבנקאות הפתוחה.');
                },
                error: () => {
                  this.feezbackDialogStatus.set('failure');
                  this.feezbackDialogTitle.set('לא הצלחנו לאמת את החיבור. נסה לרענן בעוד מספר דקות.');
                },
              });
              return;
            }
            if (attempt >= MAX_ATTEMPTS) {
              this.traceBanking('readiness_exhausted', {attempt, lastStatus:res.status});
              this.feezbackDialogStatus.set('failure');
              this.feezbackDialogIcon.set('error');
              this.feezbackDialogTitle.set('משיכת הנתונים מתעכבת. נסה לרענן בעוד מספר דקות.');
              return;
            }
            setTimeout(tick, INTERVAL_MS);
          },
          error: (err) => {
            this.traceBanking('readiness_http_error', {attempt, httpStatus:err?.status, durationMs:Date.now()-requestStartedAt, exhausted:attempt>=MAX_ATTEMPTS});
            // Transient — keep polling within the attempt budget.
            if (attempt >= MAX_ATTEMPTS || this.feezbackDialogStatus() !== 'awaiting-webhook') {
              return;
            }
            setTimeout(tick, INTERVAL_MS);
          },
        });
    };
    tick();
  }

  /**
   * User clicked "למשיכת התנועות לחץ כאן" in the post-consent prompt dialog.
   * This is now the SOLE entry point for the post-consent transaction pull
   * (the webhook no longer triggers a sync). Flips the dialog to 'loading',
   * fires POST /transactions/trigger-sync, then polls /sync-status until terminal.
   */
  onPullTransactionsClick(): void {
    this.traceBanking('pull_clicked');
    this.restartPolling$.next();
    this.syncSourceResults.set([]);
    this.feezbackDialogStatus.set('loading');
    this.feezbackDialogTitle.set('שמחים שהצטרפת לבנקאות הפתוחה!');
    this.feezbackDialogIcon.set(null);

    if (this.pendingPostConsentSimulate) {
      // Dev simulator path — fire Stage C (dev/simulate-pull): prints the real
      // SYNC RESULTS [FULL SYNC] block + seeds the finished sync state, then
      // poll the seeded state to render the terminal dialog.
      console.log('[MyAccount][DevSim] pull clicked — firing simulate-pull then polling seeded state');
      this.syncStatusService.simulatePull(this.pendingPostConsentScenario)
        .pipe(take(1), takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: () => this.startSyncStatusPolling(true),
          error: (e) => {
            console.error('[MyAccount][DevSim] simulatePull failed', e);
            this.startSyncStatusPolling(true); // fall back to whatever state exists
          },
        });
      return;
    }

    this.syncStatusService.getSyncResponse().pipe(
      switchMap(before=>before ? this.syncStatusService.triggerSync().pipe(map(result=>({
        ...result, previousRunId:result.status==='started' ? before.fullSync.runId ?? null : undefined,
      }))) : throwError(()=>new Error('Cannot establish pull baseline'))),
    )
      .pipe(take(1))
      .subscribe({
        next: result => {
          this.traceBanking('pull_trigger_response', {status:result.status, previousRunId:result.previousRunId});
          // 'started' or 'running' — either way poll /sync-status until terminal.
          this.startSyncStatusPolling(true,0,result.previousRunId);
        },
        error: (err) => {
          console.error('[MyAccount] post-consent triggerSync failed:', err);
          this.bankingError.set(bankingRequestError(err,'OB-03'));
          // Cancel any background polling so it can't race and override 'failure'.
          this.restartPolling$.next();
          const code = err?.error?.code;
          this.feezbackDialogStatus.set('failure');
          this.feezbackDialogIcon.set('error');
          this.feezbackDialogTitle.set(
            code === 'feezback_unavailable'
              ? 'שירות הבנקאות הפתוחה אינו זמין כעת. אנא נסה שוב בעוד מספר דקות.'
              : 'משהו בטעינת הנתונים השתבש בדרך',
          );
        },
      });
  }

  closeFeezbackDialog(): void {
    this.traceBanking('dialog_close_requested');
    if (this.feezbackDialogStatus() === 'loading') return;
    this.stopWebhookPoll$.next(); // stop the awaiting-webhook poll if active
    this.feezbackDialogVisible.set(false);
    this.feezbackDialogStatus.set(null);
    this.feezbackDialogTitle.set('');
    this.feezbackDialogIcon.set(null);
  }

  /**
   * Single source of truth for the terminal dialog title + icon.
   * Inspects the per-source results and picks one of:
   *   - all-success      → success title + success icon
   *   - any consent gap  → "לא התקבל אישור עבור חלק מהחשבונות" + warning icon
   *   - sync errors only → "משהו בטעינת הנתונים השתבש בדרך" + error icon
   *   - no sources       → generic success ("הפעולה הסתיימה בהצלחה")
   */
  private applyTerminalDialogState(): void {
    // A persistence failure can exist even when provider source reads succeeded.
    const issue = this.bankingError();
    if (issue) {
      this.feezbackDialogStatus.set('failure');
      this.feezbackDialogTitle.set(issue.message);
      this.feezbackDialogIcon.set(issue.partial === false ? 'error' : 'warning');
      return;
    }
    const rows = this.syncSourceResults();
    if (rows.length === 0) {
      this.feezbackDialogStatus.set('success');
      this.feezbackDialogTitle.set('הפעולה הסתיימה בהצלחה');
      this.feezbackDialogIcon.set('success');
      return;
    }
    // skipped_direct counts as success: a Direct card is intentionally not
    // pulled from the card feed (its transactions arrive via the bank feed) —
    // it must never make the dialog look like something went wrong.
    const allSuccess = rows.every(r => r.status === 'success' || r.status === 'skipped_direct');
    if (allSuccess) {
      this.feezbackDialogStatus.set('success');
      this.feezbackDialogTitle.set('הנתונים שלך נטענו בהצלחה!');
      this.feezbackDialogIcon.set('success');
      return;
    }
    const errorType = this.dialogErrorType();
    this.feezbackDialogStatus.set('failure');
    if (errorType === 'consent') {
      this.feezbackDialogTitle.set('לא התקבל אישור עבור חלק מהחשבונות');
      this.feezbackDialogIcon.set('warning');
    } else {
      this.feezbackDialogTitle.set('משהו בטעינת הנתונים השתבש בדרך');
      this.feezbackDialogIcon.set('error');
    }
  }

  onRenewConsent(): void {
    if (this.feezbackDialogVisible()) this.closeFeezbackDialog();
    this.connectToOpenBanking();
  }

  tryAgainFromDialog(): void {
    this.feezbackDialogStatus.set('loading');
    this.feezbackDialogTitle.set('שמחים שהצטרפת לבנקאות הפתוחה!');
    this.feezbackDialogIcon.set(null);
    this.syncSourceResults.set([]);
    this.syncStatusService.triggerSync()
      .pipe(take(1))
      .subscribe({
        next: () => this.startSyncStatusPolling(true),
        error: (err) => {
          console.error('[MyAccount] tryAgainFromDialog triggerSync failed:', err);
          this.feezbackDialogStatus.set('failure');
          this.feezbackDialogTitle.set('משהו בטעינת הנתונים השתבש בדרך');
          this.feezbackDialogIcon.set('error');
        },
      });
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
  /**
   * @param requireRunningFirst  When true (explicit sync trigger / feezback return),
   *   ignore 'completed'/'failed' until we have first seen 'running' — avoids acting
   *   on stale terminal state left over from a previous sync.
   *   When false (page load / navigation back), act on whatever the current state is.
   */
  private startSyncStatusPolling(requireRunningFirst = false, timeoutRetryCount = 0, previousRunId?: string | null): void {
    this.traceBanking('sync_poll_started', {requireRunningFirst, timeoutRetryCount, previousRunId});
    // Cancels any previous polling session before starting a new one.
    this.restartPolling$.next();

    let hasFetched = false;
    let seenRunning = false;
    const startGraceMs = 10_000;
    const waitForStartUntil = Date.now() + startGraceMs;
    if (requireRunningFirst) {
      this.waitingForSyncStart.set(true);
      timer(startGraceMs).pipe(
        takeUntil(this.restartPolling$),
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.waitingForSyncStart.set(false)),
      ).subscribe();
    }
    if (!this.transToClassify) this.getTransToClassify();

    // A terminal state whose finishedAt is within 15 min is considered "this session".
    // This handles the case where the webhook sync completes before the user returns
    // from the Feezback portal — we must accept that completed state rather than waiting
    // for a 'running' signal that will never come.
    const isRecentFinish = (finishedAt: string | null): boolean =>
      !!finishedAt && (Date.now() - new Date(finishedAt).getTime()) < 15 * 60_000;

    this.syncStatusService.getSyncStageStream()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        takeUntil(this.restartPolling$),
        takeWhile(
          ({ stageState }) =>
            !stageState ||
            stageState.processStatus === 'running' ||
            (requireRunningFirst && isPreviousPullResult(stageState,previousRunId)) ||
            (requireRunningFirst && !seenRunning && !isRecentFinish(stageState.finishedAt) && Date.now() < waitForStartUntil),
          /* inclusive */ true,
        ),
        catchError(err => {
          // This only fires when the client gives up polling locally (see
          // pollUntilDone's 10-min ceiling) — NOT when the backend reports a
          // genuine processStatus:'failed' (that's handled in the subscribe
          // branch below, untouched by this). A long sync that's still
          // running server-side shouldn't look like a failure, so don't wipe
          // any data here; just quietly restart polling once before giving up.
          if (timeoutRetryCount === 0) {
            console.warn('[MyAccount] Sync status poll timed out — retrying once before giving up', err);
            this.syncProcessStatus.set('running');
            setTimeout(() => this.startSyncStatusPolling(requireRunningFirst, timeoutRetryCount + 1, previousRunId), 3000);
          } else {
            console.warn('[MyAccount] Sync status poll timed out again — giving up without clearing data', err);
            this.messageService.add({
              severity: 'warn',
              summary: 'הסנכרון לוקח זמן רב מהצפוי',
              detail: 'התנועות עשויות להופיע עם רענון הדף בעוד מספר דקות.',
              life: 10_000,
              key: 'br',
            });
            if (this.feezbackDialogVisible() && this.feezbackDialogStatus() === 'loading') {
              this.feezbackDialogStatus.set('failure');
              this.feezbackDialogTitle.set('משהו בדרך השתבש, אנא נסה שנית');
              this.feezbackDialogIcon.set('error');
            }
          }
          return EMPTY;
        }),
      )
      .subscribe(({ stageState, sourceResults }) => {
        this.traceBanking('sync_poll_response', {runId:stageState?.runId, status:stageState?.processStatus,
          resultStatus:stageState?.resultStatus, finishedAt:stageState?.finishedAt, rowsWritten:stageState?.rowsWritten,
          supportCode:stageState?.supportError?.code, errorId:stageState?.supportError?.errorId, sourceCount:sourceResults.length,
          requireRunningFirst, seenRunning, previousRunId,
          ignoredPreviousRun:requireRunningFirst && isPreviousPullResult(stageState,previousRunId),
          terminalDialogEligible:this.feezbackDialogStatus()==='loading'||this.feezbackDialogStatus()==='failure'});
        if (requireRunningFirst && isPreviousPullResult(stageState,previousRunId)) {
          this.syncSourceResults.set([]);
          return;
        }
        this.syncSourceResults.set(sourceResults);
        if (!stageState) {
          // null = transient HTTP error during polling — keep current state, don't fail
          return;
        }

        const status = stageState.processStatus;
        this.bankingError.set(stageState.supportError ?? null);
        console.log(`[MyAccount] poll status=${status} skipReason=${stageState.skipReason} hasFetched=${hasFetched}`);

        if (status === 'running') {
          this.waitingForSyncStart.set(false);
          seenRunning = true;
          hasFetched = false; // reset so refetch happens after sync completes
          this.syncProcessStatus.set('running');
          this.syncSourceResults.set([]);
          this.syncRanThisSession.set(true);
        } else if (status === 'completed') {
          if (requireRunningFirst && !seenRunning && !isRecentFinish(stageState.finishedAt) && Date.now() < waitForStartUntil) return;
          this.waitingForSyncStart.set(false);
          this.syncProcessStatus.set(null);
          if (this.feezbackDialogVisible() &&
              (this.feezbackDialogStatus() === 'loading' || this.feezbackDialogStatus() === 'failure')) {
            this.applyTerminalDialogState();
          }
          if (!hasFetched) {
            hasFetched = true;
            this.getTransToClassify();
          }
          if (stageState.failureReason && !(this.isMobile() && stageState.supportError)) {
            this.messageService.add({
              severity: 'warn',
              summary: 'סנכרון חלקי',
              detail: this.buildPartialSyncMessage(stageState.failureReason),
              life: 10_000,
              key: 'br',
            });
          }
        } else if (status === 'failed') {
          if (requireRunningFirst && !seenRunning && !isRecentFinish(stageState.finishedAt) && Date.now() < waitForStartUntil) return;
          this.waitingForSyncStart.set(false);
          this.syncProcessStatus.set('failed');
          // Retain the last readable data while the failed refresh is reported separately.
          if (this.feezbackDialogVisible() && this.feezbackDialogStatus() === 'loading') {
            this.applyTerminalDialogState();
            // Restart polling (without requireRunningFirst) to catch the subsequent login sync
            if (requireRunningFirst) {
              setTimeout(() => this.startSyncStatusPolling(false), 3000);
            }
          }
        } else if (status === 'skipped') {
          // 'cache_exists' → data already in DB → fetch it.
          // 'no_access'    → user has no open banking → show empty state.
          this.syncProcessStatus.set(null);
          if (stageState.skipReason === 'no_access') this.waitingForSyncStart.set(false);
          if (stageState.skipReason === 'cache_exists' && !hasFetched) {
            hasFetched = true;
            this.getTransToClassify();
          }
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
    this.syncProcessStatus.set('running');
    this.syncStatusService.triggerSync()
      .pipe(take(1))
      .subscribe({
        next: () => this.startSyncStatusPolling(true),
        error: (err) => {
          console.error('[MyAccount] triggerSync failed during retry:', err);
          this.syncProcessStatus.set('failed');
          // A failed refresh must not erase the last readable rows.
        },
      });
  }
  onRetrySource(type: 'bank' | 'card', sourceId: string, sourceRecordId?: number): void {
    this.isRetryingSource.set(String(sourceRecordId ?? sourceId));
    this.syncStatusService.retrySource(type, sourceId, sourceRecordId)
      .pipe(
        catchError(err => {
          console.error('[MyAccount] retrySource failed:', err);
          // Backend returns 409 when a full sync is in progress — the retry
          // wasn't a failure, just deferred. Use a softer 'warn' tone and a
          // clearer message so the user knows to wait, not panic.
          const isAlreadyRunning = err?.status === 409;
          this.messageService.add({
            severity: isAlreadyRunning ? 'warn' : 'error',
            summary: isAlreadyRunning ? 'התראה' : 'שגיאה',
            detail: isAlreadyRunning
              ? 'סנכרון כבר פועל — המתן לסיומו'
              : 'הניסיון לסנכרן מחדש נכשל',
            life: 5000,
            key: 'br',
          });
          return EMPTY;
        }),
        finalize(() => this.isRetryingSource.set(null)),
      )
      .subscribe(result => {
        this.syncSourceResults.update(results =>
          results.map(r => (sourceRecordId ? r.sourceRecordId === sourceRecordId : r.sourceId === sourceId) ? result : r)
        );
        if (this.feezbackDialogVisible() && this.feezbackDialogStatus() === 'failure') {
          // Re-classify after the retry — may flip to success, or stay failure with
          // a different error type (e.g. consent gap that wasn't addressed).
          this.applyTerminalDialogState();
        }
        if (result.status === 'success' && !result.error) {
          this.getTransToClassify();
        }
      });
  }

  // ─── Row-action handlers ──────────────────────────────────────────────────

  onAssociateAccount(row: IRowDataTable): void {
    this.visibleAccountAssociationDialog.set(true);
    this.leftPanelData.set(row);
  }

  onClassifyTransaction(row: IRowDataTable): void {
    const rawBn = row?.['__businessNumberRaw'];
    if (rawBn != null && String(rawBn).trim() !== '') {
      this.authService.setActiveBusinessNumber(String(rawBn));
    } else {
      this.authService.setActiveBusinessNumberByName(row.businessNumber as string);
    }
    this.visibleClassifyTran.set(true);
    this.leftPanelData.set(row);
    // Positive sum is income; zero/negative is expense.
    const sumNumeric =
      typeof row?.['__sumNumeric'] === 'number'
        ? row['__sumNumeric']
        : Number(row?.sum ?? 0);
    this.incomeMode.set(sumNumeric > 0);
  }

  onQuickClassify(row: IRowDataTable): void {
    this.quickClassification?.open(row);
  }

  // ─── Dialog close handlers ────────────────────────────────────────────────

  closeAccountAssociation(event: { visible: boolean; data: boolean }): void {
    this.visibleAccountAssociationDialog.set(event.visible);
    if (event.data) { this.getTransToClassify(); }
  }

  openAddBill(event: any): void {
    this.visibleAddBill.set(event);
  }

  closeAddBill(event: { visible: boolean; data?: boolean }): void {
    this.visibleAddBill.set(event.visible);
  }

  closeClassifyTran(event: { visible: boolean; data: boolean }): void {
    this.visibleClassifyTran.set(event.visible);
    if (event.data) { this.getTransToClassify(); }
  }

  readonly categoryRow = signal<IRowDataTable | undefined>(undefined);

  openAddCategory(event: { state: boolean; subCategoryMode: boolean; data: IRowDataTable; category?: string }): void {
    this.visibleAddCategory.set(event.state);
    this.subCategoryMode.set(event.subCategoryMode);
    this.categoryRow.set(event.data);
    this.categoryName.set(event.category ?? '');
  }

  closeAddCategory(event: { visible: boolean; data?: boolean }): void {
    this.visibleAddCategory.set(event.visible);
    if (event.data) {
      this.transactionService.categoryListRefreshTrigger.update(value => value + 1);
    }
  }


  getTransToClassify(): void {
    this.betaRefresh?.update(n => n + 1);
    console.log("Fetching transactions to classify...");
    if (!this.transToClassify) this.transToClassify = this.transactionRows.asObservable();
    this.transactionRead?.unsubscribe();
    if (this.hasOpenBanking() === false) {
      this.lastTransactionRows = undefined;
      this.transactionRows.next([]);
      this.isLoadingDataTable.set(false);
      return;
    }
    this.isLoadingDataTable.set(true);
    this.transactionRead = this.transactionService
      .getTransToClassify()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        tap(rows => {
          // A cached empty result can precede a fresh response in the same read.
          if (rows.length) this.isLoadingDataTable.set(false);
        }),
        filter(rows => {
          if (isEqual(this.lastTransactionRows, rows)) return false;
          this.lastTransactionRows = rows;
          return true;
        }),
        catchError(err => {
          this.quickClassification?.onRefreshError();
          console.error('Error in getTransToClassify:', err);
          return EMPTY;
        }),
        finalize(() => this.isLoadingDataTable.set(false)),
        map(data =>
          data
            .map(row => {
              const n = Number(row.sum);
              const rawBn = row?.businessNumber;
              const currencySymbol = this.getCurrencySymbol((row as any).currency);
              return {
                ...row,
                __businessNumberRaw:
                  rawBn != null && rawBn !== '' ? String(rawBn) : undefined,
                sum: `${currencySymbol}${this.genericService.addComma(Math.abs(n))}`,
                __sumNumeric: n,
                businessNumber:
                  rawBn === this.userData?.businessNumber
                    ? this.userData?.businessName
                    : this.userData?.spouseBusinessName,
              };
            }) as unknown as ITransactionData[]
        )
      ).subscribe(rows => this.transactionRows.next(rows));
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

  openAddExpensesPage(): void {

  }

  goToArchive(): void {
    this.router.navigate(['/book-keeping/archived-documents']);
  }

  private consentOwner?: string;

  connectToOpenBanking(): void {
    if (isWebinarOwner(this.userData?.firebaseId)) {
      void this.router.navigateByUrl('/settings?section=banking');
      return;
    }
    const result = this.accessHandlerService.handleFeatureAccess(AppFeature.OPEN_BANKING_CONNECT);
    if (!result.allowed) return;
    this.consentOwner = this.authService.getCurrentAuthUser()?.uid;
    this.consentChecked.set(false);
    this.consentDialogVisible.set(true);
  }

  confirmConsentAndConnect(): void {
    const owner = this.consentOwner;
    if (!this.consentDialogVisible() || !this.consentChecked() || !owner || owner !== this.authService.getCurrentAuthUser()?.uid) return;
    this.consentDialogVisible.set(false);
    if (isWebinarOwner(this.userData?.firebaseId)) void this.router.navigateByUrl('/settings?section=banking');
    else this.router.navigate(['/billing/open-banking'], { info: new BankingConsentNavigation(owner) });
  }

  private doConnectToOpenBanking(): void {
    this.isLoadingFeezback.set(true);

    this.feezbackService.createConsentLink()
      .pipe(
        catchError(err => {
          console.error('Error creating Feezback consent link:', err);
          this.messageService.add({
            severity: 'error',
            summary: 'שגיאה',
            detail: 'לא הצלחנו ליצור קישור לחיבור. אנא נסה שוב מאוחר יותר.',
            life: 5000,
            key: 'br'
          });
          return EMPTY;
        }),
        finalize(() => this.isLoadingFeezback.set(false))
      )
      .subscribe(response => {
        // The response should contain a link property
        const link = response?.link || response?.url || response;

        if (link && typeof link === 'string') {
          window.location.assign(link);
        } else {
          console.error('Unexpected response format:', response);
          this.messageService.add({
            severity: 'error',
            summary: 'שגיאה',
            detail: 'תגובה לא צפויה מהשרת. אנא נסה שוב.',
            life: 5000,
            key: 'br'
          });
        }
      });
  }

  fetchUserAccounts(): void {
    this.isLoadingUserAccounts.set(true);

    this.feezbackService.getUserAccounts()
      .pipe(
        catchError(err => {
          console.error('Error fetching user accounts:', err);
          this.messageService.add({
            severity: 'error',
            summary: 'שגיאה',
            detail: 'לא הצלחנו לטעון את נתוני החשבונות. אנא נסה שוב מאוחר יותר.',
            life: 5000,
            key: 'br'
          });
          return EMPTY;
        }),
        finalize(() => this.isLoadingUserAccounts.set(false))
      )
      .subscribe(response => {
        console.log('User accounts data:', response);

        if (response?.accounts && Array.isArray(response.accounts)) {
          this.messageService.add({
            severity: 'success',
            summary: 'הצלחה',
            detail: `נטענו ${response.accounts.length} חשבונות בהצלחה`,
            life: 3000,
            key: 'br'
          });

          // כאן תוכל לעשות משהו עם הנתונים - למשל לשמור ב-DB או להציג בטבלה
          // TODO: Process and store the accounts data
        } else {
          this.messageService.add({
            severity: 'warn',
            summary: 'התראה',
            detail: 'לא נמצאו חשבונות או שהפורמט לא צפוי',
            life: 5000,
            key: 'br'
          });
        }
      });
  }

  private buildPartialSyncMessage(failureReason: string): string {
    const parts: string[] = [];
    if (failureReason.includes('card_errors')) {
      const match = failureReason.match(/card_errors:(\d+)/);
      const count = match?.[1] ?? '';
      parts.push(`${count ? count + ' ' : ''}כרטיסי אשראי לא סונכרנו בהצלחה`);
    }
    if (failureReason.includes('bank_accounts_failed')) {
      const match = failureReason.match(/bank_accounts_failed:(\d+)/);
      const count = match?.[1] ?? '';
      parts.push(`${count ? count + ' ' : ''}חשבונות בנק לא סונכרנו בהצלחה`);
    }
    if (failureReason.includes('bank_consent_required')) {
      parts.push('לא נמצאה הרשאה לחשבונות בנק');
    }
    return parts.length > 0
      ? parts.join(', ') + '. שאר הנתונים נטענו בהצלחה.'
      : 'חלק מהנתונים לא נטענו בהצלחה.';
  }

  // openModalAddExpenses(): void {
  //   this.expenseService.openModalAddExpense().subscribe()
  // }
  // openMobileMenu(): void {
  //   this.mobileMenuOpen.set(true);
  // }

  // closeMobileMenu(): void {
  //   this.mobileMenuOpen.set(false);
  // }


  @ViewChild('expenseCameraInput') private expenseCameraInput?: ElementRef<HTMLInputElement>;

  /** Home CTA menu includes direct camera capture on mobile. */
  readonly addExpenseMenuItems = computed<MenuButtonItem[]>(() => [
    {
      type: 'action',
      id: 'manual-expense',
      label: 'הוצאה ידנית',
      icon: 'pi pi-pencil',
      action: () => this.openMannualExpenses(),
    },
    {
      type: 'action',
      id: 'quick-upload',
      label: this.isMobile() && this.hasOpenBanking() ? 'העלאת מסמך' : 'העלאה מהירה ל-Drive',
      icon: 'pi pi-cloud-upload',
      action: () => {
        const business = this.isMobile() && this.home?.data()?.banking ? this.home.business() : null;
        this.openQuickUploadToDrive(undefined, business ? {
          businessNumber: business.businessNumber, businessName: business.businessName,
        } : undefined);
      },
    },
    ...(this.isMobile() ? [{
      type: 'action' as const,
      id: 'camera-upload',
      label: 'צילום והעלאה ל-Drive',
      icon: 'pi pi-camera',
      action: () => this.openExpenseCamera(),
    }] : []),
  ]);

  readonly addExpenseMenuPositions: ConnectedPosition[] = [
    { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 8 },
    { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 8 },
    { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom', offsetY: -8 },
  ];

  openMannualExpenses(): void {
    const result = this.accessHandlerService.handleFeatureAccess(AppFeature.ADD_EXPENSE_BUTTON);
    if (!result.allowed) return;
    this.dialogService.open(MannualExpenseComponent, {
      header: 'הוספת הוצאה ידנית',
      width: '480px',
      style: { maxWidth: '95vw' },
      rtl: true,
      closable: true,
      dismissableMask: true,
      modal: true,
      // Prevent DynamicDialog from focusing the first field on open — that
      // focus was opening the datepicker overlay via showOnFocus=true.
      focusOnShow: false,
    });
  }

  private canUploadToDrive(): boolean {
    const result = this.accessHandlerService.handleFeatureAccess(AppFeature.ADD_EXPENSE_BUTTON);
    if (!result.allowed) return false;
    if (!this.genericService.businessSelectItems().length) {
      this.messageService.add({
        severity: 'warn',
        summary: 'אין עסק',
        detail: 'יש להגדיר עסק לפני העלאת מסמכים ל-Drive.',
        life: 3500,
        key: 'br',
      });
      return false;
    }
    return true;
  }

  openExpenseCamera(): void {
    if (!this.isMobile() || !this.canUploadToDrive()) return;
    const input = this.expenseCameraInput?.nativeElement;
    if (!input) return;
    input.value = '';
    // Keep the native picker inside the menu click's user activation.
    input.click();
  }

  onExpensePhotoCaptured(event: Event): void {
    const input = event.target as HTMLInputElement;
    const photo = input.files?.[0];
    input.value = '';
    if (photo) this.openQuickUploadToDrive(photo);
  }

  openQuickUploadToDrive(capturedFile?: File, business?: {businessNumber: string; businessName?: string}): void {
    if (!this.canUploadToDrive()) return;
    const ref = this.dialogService.open(QuickUploadDriveDialogComponent, {
      header: 'העלאה מהירה ל-Drive',
      width: '480px',
      style: { maxWidth: '95vw' },
      rtl: true,
      closable: true,
      dismissableMask: true,
      modal: true,
      focusOnShow: false,
      data: business ?? (capturedFile ? { capturedFile } : undefined),
    });
    ref?.onClose.pipe(take(1), takeUntilDestroyed(this.destroyRef)).subscribe(result => {
      if (result?.uploaded) this.betaRefresh.update(n => n + 1);
    });
  }
}
