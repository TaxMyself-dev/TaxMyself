import { IGenericTableAction } from 'src/app/components/generic-table/table-actions';
import { BillingRefundDialogComponent } from './billing-refund-dialog.component';
import {
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
  TemplateRef,
  viewChild,
} from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { AbstractControl, FormBuilder, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, Subscription, forkJoin, of } from 'rxjs';
import { concatMap, finalize } from 'rxjs/operators';
import { DrawerModule } from 'primeng/drawer';
import { TooltipModule } from 'primeng/tooltip';
import { ConfirmationService, MessageService } from 'primeng/api';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { DialogModule } from 'primeng/dialog';
import { GenericTableComponent } from 'src/app/components/generic-table/generic-table.component';
import { ButtonComponent } from 'src/app/components/button/button.component';
import { ButtonSize } from 'src/app/components/button/button.enum';
import { InputTextComponent } from 'src/app/components/input-text/input-text.component';
import { InputDateComponent } from 'src/app/components/input-date/input-date.component';
import { InputSelectComponent } from 'src/app/components/input-select/input-select.component';
import {
  AdminBillingService,
  AdminDebtSettlementPreview,
  AdminSubscription,
  AdminSubscriptionPricing,
  UpdateSubscriptionPricingPayload,
  AdminUnresolvedBillingAttempt,
  BillingResolutionAction,
  BillingAccessMode,
  RenewalBatchResult,
  RenewalOutcome,
  RenewalResult,
} from 'src/app/services/admin-billing.service';
import { IColumnDataTable, IRowDataTable, ISelectItem } from 'src/app/shared/interface';
import { FormTypes, ICellRenderer } from 'src/app/shared/enums';
import {
  ADMIN_SUBSCRIPTION_SAVE_BUTTON_COLOR,
  BILLING_ACTION_MESSAGES,
  BILLING_CHARGE_MODE_LABELS,
  BILLING_EXCEPTION_STATUS_LABELS,
  BILLING_FAILURE_CATEGORY_LABELS,
  adminPlanDisplayName,
  formatBillingAmount,
  unresolvedAttemptsTooltip,
  isClosedBillingAttempt,
} from './billing-subscriptions.presentation';

export type DiscountKind = 'NONE' | 'PERCENT' | 'AMOUNT';
export type SubscriptionStatusFilter = 'ALL' | 'ACTIVE' | 'TRIAL' | 'TRIAL_EXPIRED';

/** ISelectItem format required by app-input-select (name/value, not label/value). */
const DISCOUNT_KIND_OPTIONS: ISelectItem[] = [
  { name: 'ללא הנחה',     value: 'NONE' },
  { name: 'אחוז הנחה',    value: 'PERCENT' },
  { name: 'סכום קבוע (₪)', value: 'AMOUNT' },
];

const BILLING_ACCESS_MODE_OPTIONS: ISelectItem[] = [
  { name: 'חיוב רגיל', value: 'STANDARD' },
  { name: 'גישה מלאה ללא חיוב', value: 'COMPLIMENTARY_FULL' },
];

/** When both dates are set, start must be <= end. Attached to discountEndDate. */
function discountDateRangeValidator(control: AbstractControl): ValidationErrors | null {
  const end = control.value;
  const start = control.parent?.get('discountStartDate')?.value;
  if (start && end && new Date(start) > new Date(end)) {
    return { dateRange: true };
  }
  return null;
}

export const STATUS_LABELS: Record<string, string> = {
  TRIAL:         'ניסיון',
  ACTIVE:        'פעיל',
  PAST_DUE:      'בפיגור',
  TRIAL_EXPIRED: 'ניסיון פג',
  CANCELED:      'בוטל',
  COMPLIMENTARY_FULL: 'גישה מלאה ללא חיוב',
};

@Component({
  selector: 'app-billing-subscriptions',
  standalone: true,
  templateUrl: './billing-subscriptions.component.html',
  styleUrls: ['./billing-subscriptions.component.scss'],
  imports: [
    BillingRefundDialogComponent,
    CommonModule,
    ReactiveFormsModule,
    DrawerModule,
    TooltipModule,
    ConfirmDialogModule,
    DialogModule,
    GenericTableComponent,
    ButtonComponent,
    InputTextComponent,
    InputDateComponent,
    InputSelectComponent,
  ],
  providers: [DatePipe],
})
export class BillingSubscriptionsComponent implements OnInit {
  private readonly adminBillingService = inject(AdminBillingService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly datePipe = inject(DatePipe);
  private readonly messageService = inject(MessageService);
  private readonly confirmationService = inject(ConfirmationService);
  private readonly fb = inject(FormBuilder);

  readonly buttonSize = ButtonSize;
  readonly saveButtonColor = ADMIN_SUBSCRIPTION_SAVE_BUTTON_COLOR;
  readonly statusLabels = STATUS_LABELS;
  readonly discountKindOptions = DISCOUNT_KIND_OPTIONS;
  readonly exceptionStatusLabels = BILLING_EXCEPTION_STATUS_LABELS;
  readonly isClosedAttempt = isClosedBillingAttempt;
  readonly resolutionActionLabels: Record<string, string> = {
    CHECK_PROVIDER: 'בדיקת מצב בקארדקום', CONFIRM_NO_CHARGE: 'שחרור אחרי אישור שלא נגבה',
    COMPLETE_CAPTURED: 'השלמת תשלום שנגבה',
  };
  readonly chargeModeLabels = BILLING_CHARGE_MODE_LABELS;
  readonly failureCategoryLabels = BILLING_FAILURE_CATEGORY_LABELS;
  readonly actionMessages = BILLING_ACTION_MESSAGES;
  readonly formatBillingAmount = formatBillingAmount;
  readonly billingAccessModeOptions = BILLING_ACCESS_MODE_OPTIONS;

  // Angular 19: signal-based view query — no @ViewChild, no ngAfterViewInit
  private readonly statusTpl = viewChild<TemplateRef<any>>('statusTpl');
  private readonly planTpl = viewChild<TemplateRef<any>>('planTpl');
  private readonly lastBillingTpl = viewChild<TemplateRef<any>>('lastBillingTpl');
  private readonly nextBillingTpl = viewChild<TemplateRef<any>>('nextBillingTpl');

  subscriptions = signal<AdminSubscription[]>([]);
  readonly billingDetailsSubscriptionId = signal<number | null>(null);
  readonly selectedBillingBreakdown = computed(() => this.subscriptions()
    .find(sub => sub.subscriptionId === this.billingDetailsSubscriptionId())?.nextBillingBreakdown);
  readonly showDemoUsers = signal(false);
  readonly statusFilter = signal<SubscriptionStatusFilter>('ALL');
  isLoading = signal(false);
  selectedSub = signal<AdminSubscription | null>(null);
  refundSub = signal<AdminSubscription | null>(null);
  showDrawer = signal(false);
  /** Read-only billing exceptions of the open drawer's subscription, loaded lazily on open. */
  exceptionAttempts = signal<AdminUnresolvedBillingAttempt[]>([]);
  exceptionsLoading = signal(false);
  exceptionsFailed = signal(false);
  resolvingAttempt = signal<number | null>(null);
  resolutionEvidence: Record<number, string> = {};
  recoveredLowProfileIds: Record<number, string> = {};

  resolveAttempt(attempt: AdminUnresolvedBillingAttempt, action: BillingResolutionAction): void {
    const sub = this.selectedSub();
    const evidence = (this.resolutionEvidence[attempt.attemptId] ?? '').trim();
    if (!sub || this.resolvingAttempt() !== null) return;
    if (evidence.length < 10) {
      this.messageService.add({ key: 'br', severity: 'warn', summary: 'נדרש תיעוד', detail: 'יש להזין את הבדיקה שבוצעה ואסמכתה, ללא פרטי כרטיס או סודות.' });
      return;
    }
    const execute = () => {
      this.resolvingAttempt.set(attempt.attemptId);
      this.adminBillingService.resolveBillingAttempt(sub.subscriptionId, attempt.attemptId, {
        action, expectedStateVersion: attempt.stateVersion, evidence,
        confirmedNoChargeAndCheckoutClosed: action === 'CONFIRM_NO_CHARGE',
        ...(this.recoveredLowProfileIds[attempt.attemptId]?.trim()
          ? { lowProfileId: this.recoveredLowProfileIds[attempt.attemptId].trim() } : {}),
      }).pipe(finalize(() => this.resolvingAttempt.set(null)), takeUntilDestroyed(this.destroyRef)).subscribe({
        next: result => {
          this.messageService.add({ key: 'br', severity: 'info', summary: 'מצב ניסיון התשלום עודכן',
            detail: `מצב: ${result.status}${result.completion ? `; השלמה: ${result.completion}` : ''}` });
          this.loadBillingExceptions(sub.subscriptionId);
          this.loadSubscriptions();
        },
        error: err => {
          this.messageService.add({ key: 'br', severity: 'error', summary: 'הטיפול לא הושלם',
            detail: err?.error?.message ?? 'יש לרענן ולבדוק את מצב הניסיון.' });
          this.loadBillingExceptions(sub.subscriptionId);
        },
      });
    };
    if (action === 'CONFIRM_NO_CHARGE') {
      this.confirmationService.confirm({ header: 'אישור שחרור לתשלום חדש',
        message: 'אני מאשר שבדקתי מול קארדקום שלא נגבה תשלום, ושעמוד התשלום הקודם בוטל או פג ואינו ניתן עוד לתשלום. החוב יישאר פתוח והלקוח יוכל לנסות שוב.',
        acceptLabel: 'מאשר את הבדיקה ומשחרר', rejectLabel: 'ביטול', accept: execute });
    } else execute();
  }
  private exceptionsRequest: Subscription | null = null;
  savingEdit = signal(false);
  pricing = signal<AdminSubscriptionPricing | null>(null);
  pricingLoading = signal(false);
  pricingFailed = signal(false);
  private pricingRequest: Subscription | null = null;
  readonly priceSourceLabels = { PLAN: 'מחיר התוכנית', FROZEN: 'מחיר שמור', CUSTOM: 'מחיר אישי', DEBT: 'חיוב קיים', AGREED: 'תנאי הצטרפות מאושרים' };

  /** Plan dropdown options for the edit-dialog "תוכנית" field. */
  readonly vatBasisOptions = [{ name: 'כולל מע״מ', value: 'INCLUSIVE' }, { name: 'לפני מע״מ', value: 'EXCLUSIVE' }];
  readonly planPriceRows = this.fb.array<ReturnType<typeof this.newPlanPriceRow>>([]);

  newPlanPriceRow(planId: number | null = null, amount: number | null = null) {
    return this.fb.group({ planId: [planId], amount: [amount], vatBasis: ['INCLUSIVE' as 'INCLUSIVE' | 'EXCLUSIVE'],
      startDate: [null as Date | null], endDate: [null as Date | null] });
  }

  addPlanPrice(): void { this.planPriceRows.push(this.newPlanPriceRow()); }

  planOptions = signal<ISelectItem[]>([]);
  private readonly catalogPlans = signal<{ name: string; value: number; catalog: 'PUBLIC' | 'REFERRAL' }[]>([]);
  readonly catalogOptions = [{ name: 'ציבורי', value: 'PUBLIC' }, { name: 'מסלולי רו״ח', value: 'REFERRAL' }];
  readonly catalogForm = this.fb.group({
    catalog: this.fb.nonNullable.control<'PUBLIC' | 'REFERRAL'>('PUBLIC'),
    planId: this.fb.control<number | null>(null),
    fixedAmount: this.fb.control<number | null>(null, [Validators.min(0), Validators.max(1000000)]),
    vatBasis: this.fb.nonNullable.control<'INCLUSIVE' | 'EXCLUSIVE'>('INCLUSIVE'),
  });
  readonly pricePolicyOptions = [
    { name: 'עדכון המחיר לפי התוכנית', value: 'LIVE' },
    { name: 'שמירת מחיר התוכנית בעת הפעלת האפשרות', value: 'FROZEN' },
  ];
  readonly plansLoading = signal(true);
  readonly plansFailed = signal(false);

  catalogLabel(catalog: string | undefined): string {
    return catalog === 'REFERRAL' ? 'מסלולי רו״ח' : 'מסלולים ציבוריים';
  }

  planDisplayName(name: string | null | undefined, slug: string | null | undefined): string {
    return adminPlanDisplayName({ name: name ?? null, slug: slug ?? null }) ?? 'ללא תוכנית';
  }

  catalogPlanRequired(): boolean {
    const sub = this.selectedSub();
    return !!sub && sub.billingAccessMode === 'STANDARD' && sub.planId != null &&
      (this.catalogForm.controls.catalog.value !== (sub.billingCatalog ?? 'PUBLIC') ||
        (sub.planMatchesCatalog === false && !sub.scheduledPlanId));
  }

  catalogSaveDisabled(): boolean {
    return this.savingEdit() || this.plansLoading() || this.plansFailed() ||
      this.catalogForm.invalid || (this.catalogPlanRequired() && this.catalogForm.controls.planId.value == null);
  }

  accessModeChanged(): boolean {
    return !!this.selectedSub() && this.editForm.controls.billingAccessMode.value !== this.selectedSub()!.billingAccessMode;
  }

  saveDetailsDisabled(): boolean {
    if (this.savingEdit()) return true;
    if (this.accessModeChanged()) return false;
    return this.editForm.invalid || this.catalogSaveDisabled() ||
      (this.selectedSub()?.billingAccessMode === 'STANDARD' &&
        (this.pricingLoading() || this.pricingFailed() || !this.pricing() || !this.pricingPayload()));
  }

  private catalogChanged(): boolean {
    const sub = this.selectedSub();
    const { catalog, planId, fixedAmount } = this.catalogForm.getRawValue();
    return !!sub && (catalog !== (sub.billingCatalog ?? 'PUBLIC') ||
      (planId != null && planId !== sub.planId) || (fixedAmount != null && String(fixedAmount).trim() !== ''));
  }

  catalogPlanOptions(): ISelectItem[] {
    return this.catalogPlans().filter(plan => plan.catalog === this.catalogForm.controls.catalog.value);
  }

  private catalogPayload(): Parameters<AdminBillingService['updateSubscriptionCatalog']>[1] | null {
    const { catalog, planId, fixedAmount, vatBasis } = this.catalogForm.getRawValue();
    const amount = fixedAmount == null || String(fixedAmount).trim() === '' ? null : Number(fixedAmount);
    if ((planId != null && !this.catalogPlanOptions().some(plan => plan.value === planId)) ||
      (amount != null && (!Number.isFinite(amount) || planId == null))) {
      this.messageService.add({ key: 'br', severity: 'error', summary: 'יש לבחור תוכנית מתאימה למחיר האישי' });
      return null;
    }
    return {
      catalog, ...(planId == null ? {} : { planId }),
      ...(amount == null ? {} : { fixedPrice: { amountAgorot: Math.round(amount * 100), vatBasis } }),
    };
  }
  /** subscriptionId currently being charged, or null. Mirrors the isClearingCache
   *  pattern used elsewhere — disables the "charge now" action across all rows
   *  while any one charge is in flight. */
  chargingSubscriptionId = signal<number | null>(null);
  oneOffSubscriptionId = signal<number | null>(null);
  oneOffAmountShekels = signal('');
  oneOffDescription = signal('');
  oneOffConsentEvidence = signal('');
  oneOffRequestId = signal('');
  /** True while the manual "run cron now" batch request is in flight. */
  runningDueRenewals = signal(false);

  readonly editForm = this.fb.group({
    pricePolicy: ['LIVE' as 'LIVE' | 'FROZEN'],
    billingAccessMode:      ['STANDARD' as BillingAccessMode],
    planId:                 [null as number | null],
    trialEnd:                [null as Date | null],
    discountKind:          ['NONE' as DiscountKind],
    discountPercent:       [null as number | null, [Validators.min(0), Validators.max(100)]],
    discountAmountShekels: [null as number | null, [Validators.min(0)]],
    discountStartDate:     [null as Date | null],
    discountEndDate:       [null as Date | null, [discountDateRangeValidator]],
  });

  constructor() {
    this.catalogForm.controls.catalog.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.catalogForm.controls.planId.reset();
    });
    this.catalogForm.controls.planId.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.catalogForm.controls.fixedAmount.reset();
    });
    this.editForm.get('discountKind')?.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((kind: DiscountKind | null) => {
        if (kind !== 'PERCENT') this.editForm.get('discountPercent')?.setValue(null);
        if (kind !== 'AMOUNT') this.editForm.get('discountAmountShekels')?.setValue(null);
      });

    this.editForm.get('discountStartDate')?.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.editForm.get('discountEndDate')?.updateValueAndValidity());
  }

  // Columns re-derived automatically when statusTpl signal updates after view init
  readonly columnsTitle = computed<IColumnDataTable<string, string>[]>(() => [
    { name: 'userName',           value: 'שם משתמש',        type: FormTypes.TEXT },
    { name: 'businessName',       value: 'שם עסק',          type: FormTypes.TEXT },
    { name: 'hasOpenBanking',     value: 'בנקאות פתוחה',    cellRenderer: ICellRenderer.CHECKBOX },
    { name: 'lastLoginAtDisplay', value: 'כניסה אחרונה',     type: FormTypes.TEXT },
    { name: 'status',             value: 'סטטוס',           cellTemplate: this.statusTpl() },
    { name: 'planName',           value: 'תכנית',          cellTemplate: this.planTpl() },
    { name: 'createdAt',          value: 'תאריך רישום',     type: FormTypes.DATE },
    { name: 'trialEnd',           value: 'תאריך סיום ניסיון', type: FormTypes.DATE },
    { name: 'lastBillingDate',    value: 'חיוב קודם', cellTemplate: this.lastBillingTpl() },
    { name: 'nextBillingDate',    value: 'חיוב הבא', cellTemplate: this.nextBillingTpl() },
    { name: 'discountPercentDisplay', value: 'אחוז הנחה',   type: FormTypes.TEXT },
    { name: 'discountAmountDisplay',  value: 'סכום הנחה',   type: FormTypes.TEXT },
    { name: 'currentPeriodEnd',   value: 'תום תקופה',       type: FormTypes.DATE },
    { name: 'cardTokenExists',    value: 'כרטיס',           cellRenderer: ICellRenderer.CHECKBOX },
  ]);

  readonly rowActions: IGenericTableAction[] = [
    {
      name: 'refund', icon: 'pi pi-undo', title: 'זיכוי',
      action: (_: any, row: IRowDataTable) => this.refundSub.set(
        this.subscriptions().find(s => s.subscriptionId === row['subscriptionId']) ?? null),
    },
    {
      name: 'edit',
      icon: 'pi pi-pencil',
      title: 'עריכה',
      action: (_: any, row: IRowDataTable) => this.openEdit(row['subscriptionId'] as number),
    },
    {
      name: 'chargeNow',
      icon: 'pi pi-credit-card',
      title: 'גביית חוב בכרטיס השמור',
      showWhen: row => row['billingAccessMode'] !== 'COMPLIMENTARY_FULL' &&
        row['manualBillingActionsAllowed'] === true &&
        row['status'] === 'PAST_DUE' && row['cardTokenExists'] === true,
      isLoading: () => this.chargingSubscriptionId() !== null,
      action: (_: any, row: IRowDataTable) => this.confirmChargeNow(row),
    },
    {
      name: 'oneOffCharge',
      icon: 'pi pi-plus-circle',
      title: 'חיוב נוסף חד־פעמי',
      showWhen: row => row['billingAccessMode'] !== 'COMPLIMENTARY_FULL' &&
        row['manualBillingActionsAllowed'] === true &&
        ['ACTIVE', 'PAST_DUE'].includes(String(row['status'])) && row['cardTokenExists'] === true,
      isLoading: () => this.chargingSubscriptionId() !== null,
      action: (_: any, row: IRowDataTable) => this.openOneOffCharge(row['subscriptionId'] as number),
    },
  ];

  readonly filteredSubscriptions = computed(() => {
    const status = this.statusFilter();
    return status === 'ALL'
      ? this.subscriptions()
      : this.subscriptions().filter(subscription =>
          subscription.billingAccessMode !== 'COMPLIMENTARY_FULL' && subscription.status === status);
  });

  readonly nextBillingBreakdowns = computed(() => new Map(
    this.filteredSubscriptions().map(sub => [sub.subscriptionId, sub.nextBillingBreakdown]),
  ));

  readonly tableRows = computed<IRowDataTable[]>(() =>
    this.filteredSubscriptions().map(s => ({
      subscriptionId:          s.subscriptionId,
      userName:                s.userName ?? '—',
      isDemo:                  s.isDemo,
      manualBillingActionsAllowed: s.manualBillingActionsAllowed,
      searchText: [s.userName, s.userEmail, s.businessName].filter(Boolean).join(' '),
      businessName:            s.businessName ?? '—',
      hasOpenBanking:          s.hasOpenBanking,
      lastLoginAtDisplay:      s.lastLoginAt
        ? this.datePipe.transform(s.lastLoginAt, 'dd/MM/yyyy HH:mm') ?? '—'
        : '—',
      status:                  s.billingAccessMode === 'COMPLIMENTARY_FULL' ? 'COMPLIMENTARY_FULL' : s.status,
      billingAccessMode:       s.billingAccessMode,
      planName:                s.billingCatalog === 'REFERRAL' ? 'שיוך רואה חשבון' : s.billingAccessMode === 'COMPLIMENTARY_FULL'
        ? 'ללא תוכנית — פטור מחיוב'
        : adminPlanDisplayName({ name: s.planName, slug: s.planSlug }) ?? 'ללא תוכנית',
      trialEnd:                s.trialEnd,
      nextBillingDate:         s.nextBillingAmountAgorot != null ? s.nextBillingDate : null,
      nextBillingAmountAgorot: s.nextBillingAmountAgorot,
      nextBillingAmountIncludingVatAgorot: s.nextBillingAmountIncludingVatAgorot,
      lastBillingDate:         s.lastBillingDate,
      lastBillingAmountAgorot: s.lastBillingAmountAgorot,
      lastBillingAmountIncludingVatAgorot: s.lastBillingAmountIncludingVatAgorot,
      discountPercentDisplay:  s.discountPercent != null ? `${s.discountPercent}%` : '—',
      discountAmountDisplay:   this.formatAmount(s.discountAmountAgorot),
      currentPeriodEnd:        s.currentPeriodEnd,
      cardTokenExists:         s.cardTokenExists,
      createdAt:               s.createdAt,
      unresolvedBillingAttemptCount: s.unresolvedBillingAttemptCount ?? 0,
      unresolvedTooltip:       unresolvedAttemptsTooltip(
        s.unresolvedBillingAttemptCount ?? 0,
        s.mostSevereUnresolvedAttemptStatus ?? null,
      ),
    }))
  );

  onStatusFilterChange(event: Event): void {
    this.statusFilter.set((event.target as HTMLSelectElement).value as SubscriptionStatusFilter);
  }

  onShowDemoUsersChange(event: Event): void {
    this.showDemoUsers.set((event.target as HTMLInputElement).checked);
    this.loadSubscriptions();
  }

  ngOnInit(): void {
    this.loadSubscriptions();
    this.loadPlans();
  }

  loadSubscriptions(): void {
    this.isLoading.set(true);
    this.adminBillingService.getSubscriptions(this.showDemoUsers())
      .pipe(
        finalize(() => this.isLoading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: subs => this.subscriptions.set(subs),
        error: () => {},
      });
  }

  loadPlans(): void {
    this.plansLoading.set(true);
    this.plansFailed.set(false);
    this.adminBillingService.getPlans()
      .pipe(finalize(() => this.plansLoading.set(false)), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: plans => {
          this.planOptions.set(plans.map(p => ({
          name: adminPlanDisplayName(p) ?? p.name,
          value: p.id,
          })));
          this.catalogPlans.set(plans.filter(p => p.isActive && p.currency === 'ILS' &&
            (p.isPublic || (p.isPublic === false && p.slug.startsWith('referral-'))))
            .map(p => ({ name: adminPlanDisplayName(p) ?? p.name, value: p.id, catalog: p.isPublic ? 'PUBLIC' : 'REFERRAL' })));
        },
        error: () => { this.catalogPlans.set([]); this.plansFailed.set(true); },
      });
  }

  openEdit(subscriptionId: number): void {
    const sub = this.subscriptions().find(s => s.subscriptionId === subscriptionId);
    if (!sub) return;
    this.selectedSub.set(sub);
    this.resetEditForm(sub);
    this.showDrawer.set(true);
    this.loadBillingExceptions(sub.subscriptionId);
    this.loadPricing(sub.subscriptionId);
  }

  onDrawerHide(): void {
    this.pricingRequest?.unsubscribe();
    this.pricingRequest = null;
    this.pricing.set(null);
    this.exceptionsRequest?.unsubscribe();
    this.exceptionsRequest = null;
    this.selectedSub.set(null);
    this.showDrawer.set(false);
  }

  /** Read-only GET; a newer drawer open supersedes any request still in flight. */
  private loadBillingExceptions(subscriptionId: number): void {
    this.exceptionsRequest?.unsubscribe();
    this.exceptionAttempts.set([]);
    this.exceptionsFailed.set(false);
    this.exceptionsLoading.set(true);
    this.exceptionsRequest = this.adminBillingService.getUnresolvedBillingAttempts(subscriptionId)
      .pipe(
        finalize(() => this.exceptionsLoading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: attempts => this.exceptionAttempts.set(attempts),
        error: () => this.exceptionsFailed.set(true),
      });
  }

  loadPricing(subscriptionId: number): void {
    this.pricingRequest?.unsubscribe();
    this.pricing.set(null);
    this.pricingLoading.set(true);
    this.pricingFailed.set(false);
    this.pricingRequest = this.adminBillingService.getSubscriptionPricing(subscriptionId).pipe(
      finalize(() => this.pricingLoading.set(false)), takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: context => {
        if (this.selectedSub()?.subscriptionId !== subscriptionId) return;
        this.pricing.set(context);
        this.planPriceRows.clear();
        for (const price of context.customPlanPrices ?? []) {
          const row = this.newPlanPriceRow(price.planId, price.amountAgorot / 100);
          row.patchValue({ vatBasis: price.vatBasis, startDate: price.startDate ? new Date(price.startDate + 'T12:00:00') : null,
            endDate: price.endDate ? new Date(price.endDate + 'T12:00:00') : null });
          this.planPriceRows.push(row);
        }
        this.editForm.patchValue({ pricePolicy: context.pricePolicy });
      },
      error: () => this.pricingFailed.set(true),
    });
  }

  pricingPayload(): UpdateSubscriptionPricingPayload | null {
    const raw = this.editForm.getRawValue();
    const rows = this.planPriceRows.getRawValue();
    const dateOnly = (value: Date | null) => {
      if (!value || !Number.isFinite(value.getTime())) return null;
      return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
    };
    const customPlanPrices = rows.map(row => ({ planId: Number(row.planId), amountAgorot: Math.round(Number(row.amount) * 100),
      vatBasis: row.vatBasis ?? 'INCLUSIVE', startDate: dateOnly(row.startDate), endDate: dateOnly(row.endDate) }));
    if (rows.some(row => row.planId == null || row.amount == null || row.amount === ('' as any) || !Number.isFinite(Number(row.amount)) || Number(row.amount) < 0 || Number(row.amount) > 1000000 ||
      (row.startDate && !Number.isFinite(row.startDate.getTime())) || (row.endDate && !Number.isFinite(row.endDate.getTime()))) ||
      customPlanPrices.some(row => !Number.isSafeInteger(row.planId) || row.planId < 1 || !['INCLUSIVE', 'EXCLUSIVE'].includes(row.vatBasis) ||
        (row.startDate && row.endDate && row.startDate > row.endDate)) || new Set(customPlanPrices.map(p => p.planId)).size !== rows.length) return null;
    return { pricePolicy: raw.pricePolicy ?? 'LIVE', customPlanPrices };
  }

  pricingChanged(): boolean {
    const context = this.pricing(), payload = this.pricingPayload();
    // MySQL JSON can reorder object keys; compare pricing values in a stable order.
    const values = (prices: UpdateSubscriptionPricingPayload['customPlanPrices']) => prices.map(p =>
      [p.planId, p.amountAgorot, p.vatBasis, p.startDate ?? null, p.endDate ?? null]);
    return !!context && !!payload && (JSON.stringify(values(payload.customPlanPrices)) !== JSON.stringify(values(context.customPlanPrices ?? [])) ||
      payload.pricePolicy !== context.pricePolicy);
  }

  formatDate(value: string | null | undefined): string {
    if (!value) return '—';
    return this.datePipe.transform(value, 'dd/MM/yyyy') ?? '—';
  }

  formatDateTime(value: string | null | undefined): string {
    if (!value) return '—';
    return this.datePipe.transform(value, 'dd/MM/yyyy HH:mm') ?? '—';
  }

  formatAmount(agorot: number | null | undefined): string {
    if (agorot == null) return '—';
    return `₪${(agorot / 100).toFixed(2)}`;
  }

  // ─── Edit dialog (plan / trial end / discount) ──────────────────────────────

  private resetEditForm(sub: AdminSubscription): void {
    this.catalogForm.reset({ catalog: sub.billingCatalog ?? 'PUBLIC', planId: null, fixedAmount: null, vatBasis: 'INCLUSIVE' });
    const discountKind: DiscountKind =
      sub.discountPercent != null ? 'PERCENT' :
      sub.discountAmountAgorot != null ? 'AMOUNT' : 'NONE';

    this.editForm.reset({
      billingAccessMode:      sub.billingAccessMode,
      planId:                 sub.planId,
      trialEnd:                sub.trialEnd ? new Date(sub.trialEnd) : null,
      discountKind,
      discountPercent:       sub.discountPercent,
      discountAmountShekels: sub.discountAmountAgorot != null ? sub.discountAmountAgorot / 100 : null,
      discountStartDate:     sub.discountStartDate ? new Date(sub.discountStartDate) : null,
      discountEndDate:       sub.discountEndDate ? new Date(sub.discountEndDate) : null,
    });
  }

  confirmSaveEdit(): void {
    const sub = this.selectedSub();
    if (!sub || this.saveDetailsDisabled()) return;
    // Access-mode changes already have their own explicit consequence/confirmation.
    if (this.accessModeChanged()) {
      this.saveEdit();
      return;
    }
    this.confirmationService.confirm({
      header: 'אישור שמירת שינויים',
      message: 'האם לשמור את השינויים בפרטי התכניות והחיובים? שינוי התכנית יחול מיד. ההפרש היחסי יתווסף או יקוזז בחיוב הבא, ללא גבייה כעת.',
      acceptLabel: 'שמור שינויים',
      rejectLabel: 'חזרה לעריכה',
      accept: () => {
        if (this.selectedSub()?.subscriptionId === sub.subscriptionId && !this.saveDetailsDisabled()) {
          this.saveEdit();
        }
      },
    });
  }

  saveEdit(): void {
    if (this.savingEdit()) return;
    if (this.editForm.invalid) {
      this.editForm.markAllAsTouched();
      return;
    }
    const sub = this.selectedSub();
    if (!sub) return;

    const raw = this.editForm.getRawValue();
    const nextAccessMode = raw.billingAccessMode ?? 'STANDARD';
    if (nextAccessMode !== sub.billingAccessMode) {
      this.confirmAccessModeChange(sub, nextAccessMode);
      return;
    }
    if (this.catalogSaveDisabled()) return;
    const catalogPayload = this.catalogPayload();
    if (!catalogPayload) return;
    const updateCatalog = this.catalogChanged();
    if (sub.billingAccessMode === 'STANDARD' && (!this.pricing() || !this.pricingPayload())) {
      this.messageService.add({ key: 'br', severity: 'error', summary: 'לא ניתן לשמור',
        detail: this.pricingFailed() ? 'טעינת הגדרות המחיר נכשלה. יש לנסות שוב לפני השמירה.' :
          this.pricingLoading() ? 'יש להמתין לטעינת הגדרות המחיר.' : 'יש להזין מחיר אישי תקין ותאריכי תוקף תקינים.' });
      return;
    }
    let pricingPayload = this.pricingPayload();
    const updatePricing = this.pricingChanged();
    // Business dates are date-only, not timestamps — format using local date
    // parts to avoid the UTC-shift toISOString() would introduce.
    const toLocalDateString = (d: Date | null): string | null => {
      if (!d) return null;
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${dd}`;
    };
    // app-input-text type="number" yields string values (no NumberValueAccessor match), so coerce explicitly.
    const toNumber = (v: unknown): number | null => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      return Number.isNaN(n) ? null : n;
    };
    const percent = toNumber(raw.discountPercent);
    const amountShekels = toNumber(raw.discountAmountShekels);

    const requests: Observable<unknown>[] = sub.billingAccessMode === 'STANDARD' ? [
      this.adminBillingService.updateSubscriptionTrialEnd(sub.subscriptionId, { trialEnd: toLocalDateString(raw.trialEnd) }),
      this.adminBillingService.updateSubscriptionDiscount(sub.subscriptionId, {
        discountPercent: raw.discountKind === 'PERCENT' ? percent : null,
        discountAmountAgorot: raw.discountKind === 'AMOUNT' && amountShekels != null
          ? Math.round(amountShekels * 100)
          : null,
        discountStartDate: toLocalDateString(raw.discountStartDate),
        discountEndDate: toLocalDateString(raw.discountEndDate),
      }),
    ] : [];

    this.savingEdit.set(true);
    (requests.length ? forkJoin(requests) : of([]))
      .pipe(
        concatMap(() => updatePricing && pricingPayload
          ? this.adminBillingService.updateSubscriptionPricing(sub.subscriptionId, pricingPayload) : of(null)),
        // Quote renewal terms only after any discount/price settings have been saved.
        concatMap(() => updateCatalog
          ? this.adminBillingService.updateSubscriptionCatalog(sub.subscriptionId, catalogPayload) : of(null)),
        finalize(() => this.savingEdit.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: result => {
          this.messageService.add({
            key: 'br',
            severity: 'success',
            summary: 'הצלחה',
            detail: result?.effectiveAt
              ? `התוכנית עודכנה מיד. ההפרש היחסי יוסדר בחיוב הבא`
              : 'המנוי עודכן בהצלחה',
            life: 3000,
          });
          this.showDrawer.set(false);
          this.selectedSub.set(null);
          this.loadSubscriptions();
        },
        error: err => {
          this.messageService.add({
            key: 'br',
            severity: 'error',
            summary: 'שגיאה',
            detail: `השמירה לא הושלמה; ייתכן שחלק מהשינויים נשמרו. ${err?.error?.message ?? 'יש לבדוק את הנתונים המעודכנים ולנסות שוב.'}`,
            life: 6000,
          });
          this.onDrawerHide();
          this.loadSubscriptions();
        },
      });
  }

  private confirmAccessModeChange(
    sub: AdminSubscription,
    nextAccessMode: BillingAccessMode,
  ): void {
    const granting = nextAccessMode === 'COMPLIMENTARY_FULL';
    this.confirmationService.confirm({
      header: granting ? 'מתן גישה מלאה ללא חיוב' : 'ביטול גישה ללא חיוב',
      message: granting
        ? 'המשתמש יקבל גישה לכל המודולים, התוכנית תוסר ולא יתבצעו חיובים אוטומטיים.'
        : 'הגישה ללא חיוב תבוטל והמנוי יעבור לסטטוס "תקופת הניסיון הסתיימה". לא יתבצע חיוב אוטומטי.',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'אישור',
      rejectLabel: 'ביטול',
      accept: () => this.saveAccessMode(sub.subscriptionId, nextAccessMode),
    });
  }

  private saveAccessMode(subscriptionId: number, billingAccessMode: BillingAccessMode): void {
    this.savingEdit.set(true);
    this.adminBillingService.updateSubscriptionBillingAccessMode(subscriptionId, { billingAccessMode })
      .pipe(
        finalize(() => this.savingEdit.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.messageService.add({
            key: 'br',
            severity: 'success',
            summary: 'הצלחה',
            detail: billingAccessMode === 'COMPLIMENTARY_FULL'
              ? 'הוגדרה גישה מלאה ללא חיוב'
              : 'הגישה ללא חיוב בוטלה',
            life: 3000,
          });
          this.showDrawer.set(false);
          this.selectedSub.set(null);
          this.loadSubscriptions();
        },
        error: err => this.messageService.add({
          key: 'br',
          severity: 'error',
          summary: 'שגיאה',
          detail: err?.error?.message ?? 'שגיאה בעדכון מצב החיוב',
          life: 4000,
        }),
      });
  }

  // ─── PAST_DUE debt settlement with the saved card ─────────────────────────

  confirmChargeNow(row: IRowDataTable): void {
    const subscriptionId = row['subscriptionId'] as number;
    this.chargingSubscriptionId.set(subscriptionId);
    this.adminBillingService.getDebtSettlementPreview(subscriptionId)
      .pipe(finalize(() => this.chargingSubscriptionId.set(null)), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: preview => this.confirmDebtSettlement(subscriptionId, preview),
        error: err => this.messageService.add({ key: 'br', severity: 'error', summary: 'לא ניתן לטעון את החוב',
          detail: err?.error?.message ?? 'יש לרענן את נתוני המנוי ולנסות שוב.' }),
      });
  }

  private confirmDebtSettlement(subscriptionId: number, preview: AdminDebtSettlementPreview): void {
    const periods = preview.periods.map(period =>
      `${this.formatDate(period.periodStart)}–${this.formatDate(period.periodEnd)}: ${this.formatAmount(period.amountAgorot)}`
    ).join('<br>');
    this.confirmationService.confirm({
      header: 'גביית יתרת חוב',
      message: `${periods}<br><br><strong>סה״כ כולל מע״מ: ${this.formatAmount(preview.finalAmountAgorot)}</strong><br>` +
        'יתבצע ניסיון אחד בכרטיס השמור. רק הצלחה מאומתת תחזיר מנוי PAST_DUE לפעילות.',
      icon: 'pi pi-credit-card',
      acceptLabel: 'חייב את הכרטיס השמור',
      rejectLabel: 'ביטול',
      accept: () => this.runChargeNow(subscriptionId, preview),
    });
  }

  private runChargeNow(subscriptionId: number, preview: AdminDebtSettlementPreview): void {
    this.chargingSubscriptionId.set(subscriptionId);
    this.adminBillingService.settleDebtWithSavedCard(subscriptionId, preview)
      .pipe(
        finalize(() => this.chargingSubscriptionId.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: result => {
          const success = result.status === 'SETTLED';
          const detail = success ? 'החוב נגבה והמנוי הופעל מחדש.'
            : result.status === 'DECLINED' || result.status === 'PAYMENT_METHOD_REQUIRED'
              ? 'הכרטיס השמור לא חויב. יש לבקש מהלקוח לעדכן אמצעי תשלום ולשלם בקישור מאובטח.'
              : 'החיוב אינו סופי. אין לנסות שוב לפני בדיקת מצב הניסיון בפאנל.';
          this.messageService.add({ key: 'br', severity: success ? 'success' : 'warn',
            summary: success ? 'החוב שולם' : 'החיוב לא הושלם', detail, life: 7000 });
          this.loadSubscriptions();
        },
        error: err => {
          this.messageService.add({
            key: 'br',
            severity: 'error',
            summary: 'שגיאה',
            detail: `מנוי #${subscriptionId}: ${err?.error?.message ?? 'שגיאה בביצוע החיוב הידני'}`,
            life: 5000,
          });
        },
      });
  }

  openOneOffCharge(subscriptionId: number): void {
    this.oneOffSubscriptionId.set(subscriptionId);
    this.oneOffAmountShekels.set('');
    this.oneOffDescription.set('');
    this.oneOffConsentEvidence.set('');
    this.oneOffRequestId.set(crypto.randomUUID());
  }

  closeOneOffCharge(): void {
    if (this.chargingSubscriptionId() !== null) return;
    this.oneOffSubscriptionId.set(null);
  }

  submitOneOffCharge(): void {
    const subscriptionId = this.oneOffSubscriptionId();
    const amount = Number(this.oneOffAmountShekels());
    const description = this.oneOffDescription().trim();
    const consentEvidence = this.oneOffConsentEvidence().trim();
    if (!subscriptionId || !Number.isFinite(amount) || amount < 1 ||
      description.length < 3 || consentEvidence.length < 10) {
      this.messageService.add({ key: 'br', severity: 'warn', summary: 'יש למלא סכום, תיאור ואסמכתת הסכמה' });
      return;
    }
    this.chargingSubscriptionId.set(subscriptionId);
    this.adminBillingService.createOneOffCharge(subscriptionId, {
      requestId: this.oneOffRequestId(),
      amountAgorot: Math.round(amount * 100),
      description,
      consentEvidence,
    }).pipe(finalize(() => this.chargingSubscriptionId.set(null)), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: result => {
          const success = result.status === 'CHARGED';
          this.messageService.add({ key: 'br', severity: success ? 'success' : 'warn',
            summary: success ? 'החיוב בוצע' : 'החיוב לא הושלם',
            detail: success ? 'הופקה אסמכתה והחיוב לא שינה את מצב המנוי.'
              : result.status === 'DECLINED' || result.status === 'PAYMENT_METHOD_REQUIRED'
                ? 'הכרטיס השמור לא חויב; יש להשתמש באמצעי תשלום חדש.'
                : 'התוצאה אינה סופית. אין לשלוח ניסיון נוסף עם מזהה בקשה חדש.', life: 7000 });
          if (success) this.oneOffSubscriptionId.set(null);
          this.loadSubscriptions();
        },
        error: err => this.messageService.add({ key: 'br', severity: 'error', summary: 'החיוב לא בוצע',
          detail: err?.error?.message ?? 'יש לרענן ולנסות שוב רק לאחר בירור מצב הניסיון.' }),
      });
  }

  /** Maps the backend's RenewalResult outcome to a toast — the endpoint always
   *  resolves with HTTP 200, so the real success/failure signal is `outcome`. */
  private describeRenewalResult(result: RenewalResult): {
    severity: 'success' | 'warn' | 'info' | 'error';
    summary: string;
    detail: string;
  } {
    const id = result.subscriptionId;
    const outcomeMessages: Record<RenewalOutcome, { severity: 'success' | 'warn' | 'info' | 'error'; summary: string; detail: string }> = {
      success: {
        severity: 'success',
        summary: 'הצלחה',
        detail: `מנוי #${id} חויב בהצלחה`,
      },
      retry_scheduled: {
        severity: 'warn',
        summary: 'החיוב נכשל',
        detail: `מנוי #${id}: החיוב נכשל, ינוסה חיוב חוזר במועד הבא`,
      },
      past_due: {
        severity: 'warn',
        summary: 'המנוי הועבר לפיגור',
        detail: `מנוי #${id}: כל ניסיונות החיוב נכשלו, המנוי הועבר לסטטוס "בפיגור"`,
      },
      skipped: {
        severity: 'info',
        summary: 'לא בוצע חיוב',
        detail: `מנוי #${id}: ${result.message ?? 'המנוי אינו זכאי לחיוב כרגע'}`,
      },
      blocked_pending_receipt: {
        severity: 'warn',
        summary: 'חיוב חסום',
        detail: `מנוי #${id}: קיים תשלום קודם ללא קבלה — יש להפיק אותה בטאב "קבלות חסרות" לפני חיוב נוסף`,
      },
      error: {
        severity: 'error',
        summary: 'שגיאה',
        detail: `מנוי #${id}: ${result.message ?? 'שגיאה בביצוע החיוב הידני'}`,
      },
    };
    return outcomeMessages[result.outcome];
  }

  // ─── Manual batch run ("הרצת קרון חיובים") ─────────────────────────────────

  confirmRunDueRenewals(): void {
    if (this.runningDueRenewals()) return; // guard against double-clicks/double-confirms
    this.confirmationService.confirm({
      header: 'הרצת קרון חיובים',
      message:
        'האם אתה בטוח שברצונך להריץ ידנית את קרון החיובים עבור כל המנויים שמועד החיוב שלהם הגיע?<br><br>' +
        'הפעולה עשויה לבצע חיובים אמיתיים דרך CardCom עבור מנויים פעילים שמועד החיוב שלהם הגיע.',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'אישור',
      rejectLabel: 'ביטול',
      accept: () => this.runDueRenewalsBatch(),
    });
  }

  private runDueRenewalsBatch(): void {
    if (this.runningDueRenewals()) return;
    this.runningDueRenewals.set(true);
    this.adminBillingService.runDueRenewals()
      .pipe(
        finalize(() => this.runningDueRenewals.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: summary => {
          const { severity, detail } = this.describeBatchResult(summary);
          this.messageService.add({
            key: 'br',
            severity,
            summary: 'הקרון הסתיים',
            detail,
            life: 7000,
          });
          this.loadSubscriptions();
        },
        error: err => {
          this.messageService.add({
            key: 'br',
            severity: 'error',
            summary: 'שגיאה',
            detail: err?.error?.message ?? 'שגיאה בהרצת קרון החיובים',
            life: 6000,
          });
        },
      });
  }

  private describeBatchResult(summary: RenewalBatchResult): {
    severity: 'success' | 'warn' | 'info';
    detail: string;
  } {
    if (summary.totalDue === 0) {
      return { severity: 'info', detail: 'לא נמצאו מנויים שמועד החיוב שלהם הגיע.' };
    }
    const detail =
      `נמצאו ${summary.totalDue} מנויים לחיוב, ` +
      `${summary.succeeded} חויבו בהצלחה, ` +
      `${summary.retryScheduled} נקבעו לניסיון חוזר, ` +
      `${summary.pastDue} עברו לפיגור, ` +
      `${summary.skipped} דולגו, ` +
      `${summary.blockedPendingReceipt} חסומים עקב קבלה חסרה, ` +
      `${summary.errors} נכשלו בשגיאה.`;
    const severity = summary.errors > 0 || summary.pastDue > 0 ? 'warn' : 'success';
    return { severity, detail };
  }
}
