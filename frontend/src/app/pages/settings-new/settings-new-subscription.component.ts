import { CommonModule } from '@angular/common';
import { Component, computed, output, signal, TemplateRef, viewChild } from '@angular/core';
import { DialogModule } from 'primeng/dialog';
import { FormsModule } from '@angular/forms';
import { ButtonComponent } from '../../components/button/button.component';
import { ChangePaymentMethodDialogComponent } from '../../components/change-payment-method-dialog/change-payment-method-dialog.component';
import { GenericTableComponent } from '../../components/generic-table/generic-table.component';
import { MySubscriptionTabComponent } from '../settings/my-subscription-tab/my-subscription-tab.component';

/** New presentation, existing subscription lifecycle and payment handlers. */
@Component({
  selector: 'app-settings-new-subscription', standalone: true,
  imports: [CommonModule, FormsModule, DialogModule, ButtonComponent, ChangePaymentMethodDialogComponent, GenericTableComponent],
  templateUrl: './settings-new-subscription.component.html',
  styleUrls: ['./settings-new-subscription.component.scss'],
})
export class SettingsNewSubscriptionComponent extends MySubscriptionTabComponent {
  private readonly historyAmountTpl = viewChild<TemplateRef<unknown>>('historyAmountTpl');
  readonly paymentDetailsEventId = signal<number | null>(null);
  readonly selectedHistoryPayment = computed(() => this.paymentHistory().find(p => p.eventId === this.paymentDetailsEventId()));
  readonly historyTableColumns = computed(() => this.historyColumns.map(column =>
    column.name === 'amount' ? { ...column, cellTemplate: this.historyAmountTpl() } : column));
  readonly detailedHistoryRows = computed(() => this.historyRows().map(row => ({ ...row,
    hasBreakdown: !!this.paymentHistory().find(p => p.eventId === row['eventId'])?.breakdown,
  })));
  readonly detailedHistoryActions = [ ...this.historyRowActions, {
    name: 'paymentBreakdown', icon: 'pi pi-list', title: 'פירוט החיוב',
    showWhen: (row: any) => !!row['hasBreakdown'],
    action: (_: any, row: any) => this.paymentDetailsEventId.set(Number(row['eventId'])),
  } ];
  readonly navigateSection = output<'history'>();
  readonly isMastercard = computed(() => /master\s?card/i.test(this.paymentMethod()?.brand ?? ''));

  override changePaymentMethod(): void {
    if (this.billingStateServiceOverride() || this.isComplimentary()) return;
    super.changePaymentMethod();
  }
}
