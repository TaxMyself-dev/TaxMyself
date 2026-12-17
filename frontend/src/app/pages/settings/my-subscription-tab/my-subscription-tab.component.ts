import { ISRAELI_ID_ERROR, isValidIsraeliId } from 'src/app/shared/israeli-id';
import { IGenericTableAction } from 'src/app/components/generic-table/table-actions';
import { CommonModule } from '@angular/common';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { MessageService } from 'primeng/api';
import { ButtonComponent } from 'src/app/components/button/button.component';
import { ButtonColor, ButtonSize } from 'src/app/components/button/button.enum';
import { ChangePaymentMethodDialogComponent } from 'src/app/components/change-payment-method-dialog/change-payment-method-dialog.component';
import { GenericTableComponent } from 'src/app/components/generic-table/generic-table.component';
import { FilesService } from 'src/app/services/files.service';
import {
  BillingStateService,
  BillingPayerProfileUpdate,
  PaymentHistoryRow,
} from 'src/app/services/billing-state.service';
import {
  IColumnDataTable,
  IMobileCardConfig,
  IRowDataTable,
} from 'src/app/shared/interface';

/** Hebrew labels for each subscription status. */
const STATUS_LABELS: Record<string, string> = {
  TRIAL: 'תקופת ניסיון',
  ACTIVE: 'פעיל',
  PAST_DUE: 'בפיגור תשלום',
  CANCELED: 'בוטל',
  TRIAL_EXPIRED: 'תקופת הניסיון הסתיימה',
};

@Component({
  selector: 'app-my-subscription-tab',
  standalone: true,
  imports: [
    CommonModule,
    GenericTableComponent,
    ButtonComponent,
    ChangePaymentMethodDialogComponent,
    FormsModule,
  ],
  templateUrl: './my-subscription-tab.component.html',
  styleUrls: ['./my-subscription-tab.component.scss'],
})
export class MySubscriptionTabComponent implements OnInit {
  private readonly billingStateService = inject(BillingStateService);
  private readonly filesService = inject(FilesService);
  private readonly messageService = inject(MessageService);
  private readonly router = inject(Router);

  readonly buttonColor = ButtonColor;
  readonly buttonSize = ButtonSize;

  /** Backend billing state (status card + payment-method card). */
  readonly billingState = this.billingStateService.billingState;
  readonly billingLoading = this.billingStateService.isLoading;

  readonly paymentHistory = signal<PaymentHistoryRow[]>([]);
  readonly historyLoading = signal(false);
  /** Event whose authenticated document read is in flight (preview or download). */
  readonly downloadingEventId = signal<number | null>(null);
  /** True while the change-payment-method request is in flight (before redirect). */
  readonly changingPaymentMethod = signal(false);
  /** Open Fields dialog visibility (feature-flagged embedded flow). */
  readonly changePmDialogOpen = signal(false);
  readonly payerProfileLoading = signal(false);
  readonly payerProfileSaving = signal(false);
  readonly payerProfile = signal<BillingPayerProfileUpdate>({
    fullName: '', identityNumber: '', email: '', phone: '', businessNumber: '',
  });

  async loadPayerProfile(): Promise<void> {
    if (this.billingStateService.hasBillingOverride()) return;
    this.payerProfileLoading.set(true);
    try {
      const profile = await this.billingStateService.getPayerProfile();
      this.payerProfile.set({
        fullName: profile.fullName ?? '',
        identityNumber: profile.identityNumber ?? '',
        email: profile.email ?? '',
        phone: profile.phone ?? '',
        businessNumber: profile.businessNumber ?? '',
      });
    } catch {
      this.messageService.add({ key: 'br', severity: 'error', summary: 'לא ניתן לטעון את פרטי המשלם' });
    } finally {
      this.payerProfileLoading.set(false);
    }
  }

  updatePayerField(field: keyof BillingPayerProfileUpdate, value: string): void {
    this.payerProfile.update(profile => ({ ...profile, [field]: value }));
  }

  async savePayerProfile(): Promise<void> {
    if (this.payerProfileSaving() || this.billingStateService.hasBillingOverride()) return;
    const payload = Object.fromEntries(Object.entries(this.payerProfile()).map(([key, value]) =>
      [key, value.trim()])) as BillingPayerProfileUpdate;
    if (Object.values(payload).some(value => !value)) {
      this.messageService.add({ key: 'br', severity: 'warn', summary: 'יש למלא את כל פרטי המשלם' });
      return;
    }
    if (!isValidIsraeliId(this.payerProfile().identityNumber)) {
      this.messageService.add({ key: 'br', severity: 'warn', summary: ISRAELI_ID_ERROR });
      return;
    }
    this.payerProfileSaving.set(true);
    try {
      await this.billingStateService.updatePayerProfile(payload);
      this.payerProfile.set(payload);
      this.messageService.add({ key: 'br', severity: 'success', summary: 'פרטי המשלם נשמרו',
        detail: 'הפרטים ישמשו בחיובים עתידיים בלבד.' });
    } catch (err: any) {
      this.messageService.add({ key: 'br', severity: 'error', summary: 'לא ניתן לשמור את פרטי המשלם',
        detail: err?.error?.message ?? 'יש לבדוק את הפרטים ולנסות שוב.' });
    } finally {
      this.payerProfileSaving.set(false);
    }
  }

  /**
   * Whether replacing the saved card is allowed — only for ACTIVE / PAST_DUE
   * subscriptions (a saved card exists to replace). Mirrors the backend rule.
   */
  readonly canChangePaymentMethod = computed(() => {
    const s = this.status();
    return s === 'ACTIVE' || s === 'PAST_DUE';
  });

  // ─── Status card view model ─────────────────────────────────────────────────

  readonly status = computed(() => this.billingState()?.subscription?.status ?? null);
  readonly isComplimentary = computed(
    () => this.billingState()?.subscription?.billingAccessMode === 'COMPLIMENTARY_FULL',
  );
  readonly canChangePlan = computed(() =>
    this.status() === 'ACTIVE' && !this.pendingCancellation() && !this.isComplimentary() && !this.billingStateService.hasBillingOverride(),
  );
  readonly pendingCancellation = computed(() => this.billingState()?.pendingCancellation ?? null);
  manageBankingEnrollment() { this.router.navigate(['/billing/open-banking']); }
  readonly billingStateServiceOverride = this.billingStateService.hasBillingOverride;
  readonly cancellationDateLabel = computed(() => formatDate(this.pendingCancellation()?.effectiveAt));
  readonly cancellationConfirmation = signal(false);
  readonly changingCancellation = signal(false);
  readonly canCancelSubscription = computed(() => !!this.status() && this.status() !== 'CANCELED' &&
    !this.pendingCancellation() && !this.isComplimentary() && !this.billingStateService.hasBillingOverride());

  async confirmCancellation(): Promise<void> {
    if (!this.cancellationConfirmation() || !this.canCancelSubscription() || this.changingCancellation()) return;
    const sub = this.billingState()?.subscription;
    if (!sub) return;
    this.changingCancellation.set(true);
    try {
      await this.billingStateService.cancelSubscription(sub.status, sub.currentPeriodEnd);
      this.cancellationConfirmation.set(false);
      this.messageService.add({ severity: 'success', summary: 'בקשת הביטול נשמרה', detail: 'מצב המנוי עודכן.', key: 'br' });
    } catch (err: any) {
      this.messageService.add({ severity: 'error', summary: 'לא ניתן לבטל את המנוי', detail: err?.error?.message ?? 'יש לרענן ולנסות שוב.', key: 'br' });
    } finally { this.changingCancellation.set(false); }
  }

  async withdrawCancellation(): Promise<void> {
    const pending = this.pendingCancellation();
    if (!pending || this.billingStateService.hasBillingOverride() || this.changingCancellation()) return;
    this.changingCancellation.set(true);
    try {
      await this.billingStateService.withdrawSubscriptionCancellation(pending.eventId);
      this.messageService.add({ severity: 'success', summary: 'בקשת הביטול בוטלה', detail: 'המנוי ימשיך להתחדש. שנמוך קודם לא משוחזר.', key: 'br' });
    } catch (err: any) {
      this.messageService.add({ severity: 'error', summary: 'לא ניתן לבטל את הבקשה', detail: err?.error?.message ?? 'יש לרענן ולנסות שוב.', key: 'br' });
    } finally { this.changingCancellation.set(false); }
  }
  readonly pendingPlanChange = computed(() => this.billingState()?.pendingPlanChange ?? null);
  readonly pendingPlanChangeDate = computed(() => formatDate(this.pendingPlanChange()?.effectiveAt));
  readonly cancelingPlanChange = signal(false);

  async cancelPlanChange(): Promise<void> {
    const pending = this.pendingPlanChange();
    if (!pending || !this.canChangePlan() || this.cancelingPlanChange()) return;
    this.cancelingPlanChange.set(true);
    try {
      await this.billingStateService.cancelScheduledPlanChange(pending.eventId);
      this.messageService.add({ severity: 'success', summary: 'הבקשה בוטלה', detail: 'התוכנית הנוכחית תמשיך גם בחידוש הבא.', key: 'br' });
    } catch (err: any) {
      this.messageService.add({ severity: 'error', summary: 'לא ניתן לבטל את הבקשה', detail: err?.error?.message ?? 'יש לרענן את מצב המנוי ולנסות שוב.', key: 'br' });
    } finally { this.cancelingPlanChange.set(false); }
  }

  changePlan(): void {
    if (!this.canChangePlan()) return;
    void this.router.navigate(['/billing/plans']);
  }
  readonly statusLabel = computed(() => {
    if (this.isComplimentary()) return 'גישה מלאה ללא חיוב';
    const s = this.status();
    return s ? (STATUS_LABELS[s] ?? s) : '—';
  });

  /** Current plan name, shown inside the status card. Falls back while no plan (trial). */
  readonly planNameLabel = computed(() =>
    this.isComplimentary() ? 'ללא תוכנית — פטור מחיוב' : (this.billingState()?.plan?.name ?? '—'),
  );

  readonly billingBusinessTypeLabel = computed(() => {
    switch (this.billingState()?.billingBusinessType) {
      case 'LICENSED':
        return 'עוסק מורשה';
      case 'EXEMPT':
        return 'עוסק פטור';
      default:
        return '—';
    }
  });

  readonly monthlyPriceLabel = computed(() => {
    if (this.isComplimentary()) return 'ללא חיוב';
    const agorot = this.billingState()?.effectiveMonthlyPriceBeforeVatAgorot;
    return agorot != null ? `${formatShekels(agorot)} ₪ לחודש (לפני מע״מ)` : '—';
  });

  readonly nextBillingDateLabel = computed(() =>
    this.pendingCancellation() || this.isCanceled() ? 'לא מתוכנן חיוב נוסף' : this.isComplimentary()
      ? 'לא נדרש'
      : formatDate(this.billingState()?.subscription?.nextBillingDate),
  );

  readonly isCanceled = computed(() => this.status() === 'CANCELED');
  readonly activeUntilLabel = computed(() =>
    formatDate(this.billingState()?.subscription?.currentPeriodEnd),
  );

  /** Active discount, shown only while it is in effect. */
  readonly activeDiscount = computed(() => {
    const discount = this.billingState()?.discount;
    return discount && discount.isActiveNow ? discount : null;
  });

  readonly discountValueLabel = computed(() => {
    const d = this.activeDiscount();
    if (!d) return '';
    return d.kind === 'AMOUNT' && d.amountAgorot != null
      ? `${formatShekels(d.amountAgorot)} ₪`
      : `${d.percent ?? 0}%`;
  });

  readonly discountRangeLabel = computed(() => {
    const d = this.activeDiscount();
    if (!d || (!d.startDate && !d.endDate)) return '';
    return `${formatDate(d.startDate)} – ${formatDate(d.endDate)}`;
  });

  // ─── Payment-method card view model ─────────────────────────────────────────

  readonly paymentMethod = computed(() => this.billingState()?.paymentMethod ?? null);
  readonly cardExpiryLabel = computed(() => {
    const pm = this.paymentMethod();
    if (!pm?.expiryMonth || !pm?.expiryYear) return '';
    const mm = String(pm.expiryMonth).padStart(2, '0');
    const yy = String(pm.expiryYear).slice(-2);
    return `${mm}/${yy}`;
  });

  // ─── Payment-history table config ───────────────────────────────────────────

  readonly historyColumns: IColumnDataTable<string, string>[] = [
    { name: 'date', value: 'תאריך' },
    { name: 'planName', value: 'תוכנית' },
    { name: 'amount', value: 'סכום' },
    { name: 'statusLabel', value: 'סטטוס' },
  ];

  readonly historyRows = computed<IRowDataTable[]>(() =>
    this.paymentHistory().map((row) => ({
      id: row.eventId,
      eventId: row.eventId,
      date: row.date,
      planName: row.planName ?? 'תוכנית לא ידועה',
      amount: row.amountAgorot != null ? `${formatShekels(row.amountAgorot)} ₪` : '—',
      statusLabel: row.status === 'SUCCESS' ? 'שולם' : 'נכשל',
      receiptAvailable: row.receiptAvailable,
      canRetry: row.canRetry,
    })),
  );

  readonly historyMobileCardConfig: IMobileCardConfig = {
    primaryFields: ['planName'],
    highlightedField: 'amount',
    dateField: 'date',
    highlightedValueFormat: 'plain',
  };

  readonly historyRowActions: IGenericTableAction[] = [
    {
      name: 'viewReceipt',
      icon: 'pi pi-eye',
      title: 'צפייה במסמך',
      isLoading: () => this.downloadingEventId() !== null,
      action: (_, row) => {
        if (row) this.viewReceipt(Number(row['eventId']));
      },
    },
    {
      // Always shown (no showWhen). If the receipt is unavailable the backend
      // returns 404 and we surface a friendly toast — hiding the button would
      // look like a UI bug (see downloadReceipt).
      name: 'downloadReceipt',
      icon: 'pi pi-download',
      title: 'הורד קבלה',
      isLoading: () => this.downloadingEventId() !== null,
      action: (_, row) => {
        if (row) this.downloadReceipt(Number(row['eventId']));
      },
    },
    {
      // Phase 1 placeholder: only rendered for retryable rows (canRetry from
      // backend event type). Real retry-payment flow is wired in Phase 2.
      name: 'retryPayment',
      icon: 'pi pi-refresh',
      title: 'נסה לחייב שוב',
      showWhen: (row) => !!row['canRetry'],
      action: () => {
        // TODO(Phase 2): trigger the real retry-payment flow.
        this.messageService.add({
          severity: 'info',
          summary: 'בקרוב',
          detail: 'אפשרות התשלום החוזר תתווסף בקרוב.',
          life: 4000,
          key: 'br',
        });
      },
    },
  ];

  ngOnInit(): void {
    // Billing state is normally already loaded app-wide; this is a no-op if so.
    this.billingStateService.loadBillingState();
    this.loadPaymentHistory();
    void this.loadPayerProfile();
  }

  private loadPaymentHistory(): void {
    this.historyLoading.set(true);
    this.billingStateService
      .getPaymentHistory()
      .then((rows) => this.paymentHistory.set(rows ?? []))
      .catch(() => this.paymentHistory.set([]))
      .finally(() => this.historyLoading.set(false));
  }

  /**
   * Starts the change-payment-method flow by opening the embedded Open Fields
   * dialog. The dialog owns everything from here: it creates the LowProfile,
   * hosts the CardCom iframes, and waits for the webhook via billing/me polling.
   * This action never redirects the page.
   */
  changePaymentMethod(): void {
    if (this.changingPaymentMethod() || !this.canChangePaymentMethod()) return;

    this.changePmDialogOpen.set(true);
  }

  private viewReceipt(eventId: number): void {
    if (this.downloadingEventId() !== null) return;
    // Reserve the tab during the click, before the authenticated asynchronous fetch.
    const preview = window.open('about:blank', '_blank');
    if (!preview) {
      this.messageService.add({ severity: 'info', summary: 'צפייה במסמך',
        detail: 'יש לאפשר פתיחת חלונות לצפייה במסמך, או לבחור הורדה.', life: 4000, key: 'br' });
      return;
    }
    preview.opener = null;
    this.downloadingEventId.set(eventId);
    this.billingStateService.getReceiptBlob(eventId)
      .then(blob => this.filesService.previewFile3(blob, preview))
      .catch(err => {
        preview.close();
        this.messageService.add({ severity: 'error', summary: 'שגיאה',
          detail: err?.status === 404 ? 'לא קיים מסמך עבור תשלום זה'
            : 'לא ניתן להציג את המסמך. נסה שוב מאוחר יותר.', life: 4000, key: 'br' });
      })
      .finally(() => this.downloadingEventId.set(null));
  }

  private downloadReceipt(eventId: number): void {
    if (this.downloadingEventId() !== null) return;
    this.downloadingEventId.set(eventId);
    this.billingStateService
      .getReceiptBlob(eventId)
      .then((blob) => this.filesService.downloadFile(`קבלה-${eventId}.pdf`, blob))
      .catch((err) =>
        this.messageService.add({
          severity: 'error',
          summary: 'שגיאה',
          detail:
            err?.status === 404
              ? 'לא קיים מסמך עבור תשלום זה'
              : 'לא ניתן להוריד את הקבלה. נסה שוב מאוחר יותר.',
          life: 4000,
          key: 'br',
        }),
      )
      .finally(() => this.downloadingEventId.set(null));
  }
}

/** agorot → shekels display string (no trailing .00 for whole shekels). */
function formatShekels(agorot: number): string {
  const shekels = agorot / 100;
  return shekels % 1 === 0
    ? shekels.toLocaleString('he-IL')
    : shekels.toLocaleString('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** ISO/date string → dd/mm/yyyy, or '—' when empty/invalid. */
function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (isNaN(date.getTime())) return '—';
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${day}/${month}/${date.getFullYear()}`;
}
