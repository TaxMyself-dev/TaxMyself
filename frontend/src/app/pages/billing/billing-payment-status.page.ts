import { SubscriptionHistoryNoticeComponent } from '../../components/subscription-history-notice.component';
import { paymentProgressMessage } from './payment-progress-message';
import { ScreenLoaderComponent } from 'src/app/components/screen-loader/screen-loader.component';
import { Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { BillingStateService, CheckoutResolutionStatus, PaymentProgress } from '../../services/billing-state.service';

import { ButtonComponent } from '../../components/button/button.component';
import { ButtonColor } from '../../components/button/button.enum';

@Component({
  imports: [ScreenLoaderComponent, SubscriptionHistoryNoticeComponent, ButtonComponent, RouterLink],
  standalone: true,
  selector: 'app-billing-payment-status',
  templateUrl: './billing-payment-status.page.html',
  styleUrl: './billing-payment-status.page.scss',
})
export class BillingPaymentStatusPage implements OnInit {
  readonly progressMessage = () => this.progress() ? paymentProgressMessage(this.progress()!) : null;
  readonly buttonColor = ButtonColor;
  readonly checking = signal(true);
  readonly paymentPending = signal(false);
  readonly delayed = signal(false);
  readonly terminal = signal<'UNPAID' | 'UNAVAILABLE' | 'REVIEW' | 'SUCCESS_BLOCKED' | 'ACTIVE_RECEIPT_PENDING' | 'ACTIVATION_PENDING' | 'NOT_FOUND' | null>(null);
  readonly progress = signal<PaymentProgress | null>(null);
  readonly flow = signal<'PLANS' | 'RECOVERY'>('PLANS');
  private readonly billing = inject(BillingStateService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private startedAt = Date.now();
  private lowProfileId: string | null = null;
  private stopped = false;
  private inFlight = false;

  ngOnInit(): void {
    const params = this.route.snapshot.queryParamMap;
    this.lowProfileId = params.get('lowProfileId') ?? params.get('lowprofilecode') ??
      params.get('LowProfileCode') ?? sessionStorage.getItem('tm.checkoutLowProfileId');
    if (this.lowProfileId) sessionStorage.setItem('tm.checkoutLowProfileId', this.lowProfileId);
    this.destroyRef.onDestroy(() => {
      this.stopped = true;
      if (this.timer) clearTimeout(this.timer);
    });
    void this.checkNow();
  }

  async checkNow(): Promise<void> {
    if (this.stopped || this.inFlight) return;
    this.inFlight = true;
    if (this.timer) clearTimeout(this.timer);
    this.terminal.set(null);
    this.checking.set(true);
    try {
      const result = await this.billing.getCheckoutResolution(this.lowProfileId);
      await this.applyResult(result);
    } catch {
      this.terminal.set('UNAVAILABLE');
    } finally {
      this.inFlight = false;
      this.checking.set(false);
    }
  }

  private async applyResult(result: CheckoutResolutionStatus): Promise<void> {
    this.progress.set(result.progress ?? null);
    this.paymentPending.set(result.status === 'PENDING');
    this.flow.set(result.flow);
    if (result.lowProfileId) {
      this.lowProfileId = result.lowProfileId;
      sessionStorage.setItem('tm.checkoutLowProfileId', result.lowProfileId);
    }
    if (result.progress?.paymentConfirmed && result.progress.stage !== 'REVIEW' &&
        result.progress.stage !== 'COMPLETED') {
      await this.billing.refreshBillingState().catch(() => undefined);
      this.terminal.set(result.progress.subscriptionActive ? 'ACTIVE_RECEIPT_PENDING' : 'ACTIVATION_PENDING');
      return;
    }
    if (result.status === 'COMPLETED') {
      sessionStorage.removeItem('tm.checkoutLowProfileId');
      this.billing.setCheckoutReturnContext(null);
      await this.billing.refreshBillingState();
      if (!this.billing.isPaymentRequired()) {
        await this.router.navigate(['/my-account'], { replaceUrl: true });
      } else {
        this.terminal.set('SUCCESS_BLOCKED');
      }
      return;
    }
    if (result.status === 'UNPAID' || result.status === 'NONE') {
      sessionStorage.removeItem('tm.checkoutLowProfileId');
      await this.billing.refreshBillingState();
      this.terminal.set(result.status === 'NONE' ? 'NOT_FOUND' : 'UNPAID');
      return;
    }
    if (result.status === 'UNAVAILABLE') {
      this.terminal.set('UNAVAILABLE');
      return;
    }
    if (result.status === 'REVIEW') {
      this.terminal.set('REVIEW');
      return;
    }
    if (Date.now() - this.startedAt >= 90_000) this.delayed.set(true);
    this.scheduleNext();
  }

  private scheduleNext(): void {
    if (this.stopped || this.terminal() || this.delayed()) return;
    const delay = 3_000;
    this.timer = setTimeout(() => void this.checkNow(), delay);
  }

  goHome(): void {
    if (!this.progress()?.subscriptionActive) return;
    sessionStorage.removeItem('tm.checkoutLowProfileId');
    this.billing.setCheckoutReturnContext(null);
    void this.router.navigate(['/my-account'], {replaceUrl:true});
  }

  continueToPayment(): void {
    sessionStorage.removeItem('tm.checkoutLowProfileId');
    this.billing.setCheckoutReturnContext(null);
    void this.router.navigate([this.flow() === 'RECOVERY' ? '/billing/recovery' : '/billing/plans'], {
      replaceUrl: true,
    });
  }
}
