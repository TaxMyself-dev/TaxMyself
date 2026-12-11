import { Component, Input, model, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { MessageService } from 'primeng/api';
import { SettingsNewSubscriptionComponent } from './settings-new-subscription.component';
import { GenericTableComponent } from '../../components/generic-table/generic-table.component';
import { BillingStateService } from '../../services/billing-state.service';
import { FilesService } from '../../services/files.service';
import { ChangePaymentMethodDialogComponent } from '../../components/change-payment-method-dialog/change-payment-method-dialog.component';

@Component({ selector: 'app-change-payment-method-dialog', standalone: true, template: '' })
class PaymentMethodDialogStub { visible = model(false); }

@Component({ selector: 'app-generic-table', standalone: true, imports: [NgTemplateOutlet], template: `
  @for (row of dataTable; track row.eventId) { <div class="history-test-row">
    @for (col of columnsTitle; track col.name) { @if (col.cellTemplate) {
      <ng-container *ngTemplateOutlet="col.cellTemplate; context: {$implicit: row}" />
    } }
  </div> }
` })
class HistoryTableStub {
  @Input() dataTable: any[] = []; @Input() columnsTitle: any[] = [];
  @Input() actions: any; @Input() mobileCardConfig: any; @Input() tableHeight: any; @Input() rowActionsWithinTable: any;
}

describe('settings historical charge presentation', () => {
  let fixture: any, page: SettingsNewSubscriptionComponent;
  const row = (id: number, breakdown?: any) => ({ eventId: id, date: '2027-01-08T10:00:00Z', planName: 'עסקי',
    amountAgorot: 5871, status: 'SUCCESS', breakdown });
  const details = { amountBeforeVatAgorot: 4975, vatAmountAgorot: 896, amountIncludingVatAgorot: 5871,
    periods: [{ planName: 'עצמאי', periodStart: '2027-01-08', periodEnd: '2027-02-08', baseNetAgorot: 4237,
      adjustmentNetAgorot: 738, changes: [{ sourcePlanName: 'עסקי', targetPlanName: 'עצמאי', changedAt: '2026-12-08',
        periodEnd: '2027-01-08', unusedSourceNetAgorot: 3495, remainingTargetNetAgorot: 4233 }] }] };
  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [SettingsNewSubscriptionComponent, NoopAnimationsModule],
      providers: [provideRouter([]), MessageService, { provide: FilesService, useValue: {} },
        { provide: BillingStateService, useValue: { billingState: signal(null), isLoading: signal(false), hasBillingOverride: () => false } }],
    }).overrideComponent(SettingsNewSubscriptionComponent, { remove: { imports: [GenericTableComponent, ChangePaymentMethodDialogComponent] },
      add: { imports: [HistoryTableStub, PaymentMethodDialogStub] } }).compileComponents();
    spyOn(SettingsNewSubscriptionComponent.prototype, 'ngOnInit').and.stub();
    fixture = TestBed.createComponent(SettingsNewSubscriptionComponent); page = fixture.componentInstance;
  });
  it('shows the paid plan below every amount and reveals details only for the chosen payment', async () => {
    page.paymentHistory.set([row(1), row(2, details)] as any); fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    const rows = fixture.nativeElement.querySelectorAll('.history-payment-amount');
    expect(rows.length).toBe(2); expect(rows[0].querySelector('small').textContent).toContain('עבור עסקי');
    expect(rows[0].querySelector('button')).toBeNull();
    expect(fixture.nativeElement.querySelector('.history-payment-details')).toBeNull();
    rows[1].querySelector('button').click(); fixture.detectChanges(); await fixture.whenStable();
    const text = fixture.nativeElement.querySelector('.history-payment-details').textContent;
    expect(text).toContain('זיכוי יתרת עסקי'); expect(text).toContain('58.71'); expect(text).toContain('8.96');
    fixture.nativeElement.querySelector('.p-dialog-close-button').click(); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.history-payment-details')).toBeNull();
    rows[1].querySelector('button').click(); fixture.detectChanges(); await fixture.whenStable();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.history-payment-details')).toBeNull();
  });
  it('also provides the details action in mobile row menus and keeps document actions', () => {
    page.paymentHistory.set([row(1), row(2, details)] as any);
    const action = page.detailedHistoryActions.find(a => a.name === 'paymentBreakdown')!;
    expect(action.showWhen!(page.detailedHistoryRows()[0])).toBeFalse();
    expect(action.showWhen!(page.detailedHistoryRows()[1])).toBeTrue();
    action.action(null, page.detailedHistoryRows()[1]); expect(page.selectedHistoryPayment()?.eventId).toBe(2);
    expect(page.detailedHistoryActions.map(a => a.name)).toContain('viewReceipt');
    page.paymentHistory.set([]); expect(page.selectedHistoryPayment()).toBeUndefined();
  });
});
