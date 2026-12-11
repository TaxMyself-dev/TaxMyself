import { Component, Input, NO_ERRORS_SCHEMA } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ConfirmationService, MessageService } from 'primeng/api';
import { of, Subject, throwError } from 'rxjs';
import { ButtonComponent } from 'src/app/components/button/button.component';
import { GenericTableComponent } from 'src/app/components/generic-table/generic-table.component';
import { InputDateComponent } from 'src/app/components/input-date/input-date.component';
import { InputSelectComponent } from 'src/app/components/input-select/input-select.component';
import { InputTextComponent } from 'src/app/components/input-text/input-text.component';
import {
  AdminBillingService,
  AdminSubscription,
  AdminSubscriptionPricing,
  AdminUnresolvedBillingAttempt,
} from 'src/app/services/admin-billing.service';
import { BillingSubscriptionsComponent } from './billing-subscriptions.component';

/** Renders only the cell templates, so the real status cell (and its indicator) is exercised. */
@Component({
  selector: 'app-generic-table',
  standalone: true,
  imports: [NgTemplateOutlet],
  template: `
    @for (row of dataTable; track row['subscriptionId']) {
    <div class="stub-row">
      @for (col of columnsTitle; track col.name) { @if (col.cellTemplate) {
      <ng-container *ngTemplateOutlet="col.cellTemplate; context: { $implicit: row, row: row }"></ng-container>
      } }
    </div>
    }
  `,
})
class GenericTableStubComponent {
  @Input() columnsTitle: any[] = [];
  @Input() dataTable: any[] = [];
}

const subscription = (id: number, overrides: Partial<AdminSubscription> = {}): AdminSubscription => ({
  subscriptionId: id,
  firebaseId: `client-${id}`,
  billingAccessMode: 'STANDARD',
  status: 'ACTIVE',
  userId: id,
  userName: `לקוח ${id}`,
  userEmail: null,
  isDemo: false,
  manualBillingActionsAllowed: true,
  hasOpenBanking: false,
  lastLoginAt: null,
  businessId: null,
  businessName: null,
  planId: null,
  planName: null,
  planSlug: null,
  planPriceAgorot: 11700,
  nextBillingAmountAgorot: null,
  trialEnd: null,
  currentPeriodStart: null,
  currentPeriodEnd: null,
  nextBillingDate: null,
  gracePeriodEndsAt: null,
  canceledAt: null,
  endedAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  cardTokenExists: false,
  cardLast4: null,
  cardBrand: null,
  cardExpiryMonth: null,
  cardExpiryYear: null,
  discountPercent: null,
  discountAmountAgorot: null,
  discountStartDate: null,
  discountEndDate: null,
  unresolvedBillingAttemptCount: 0,
  mostSevereUnresolvedAttemptStatus: null,
  ...overrides,
});

const attempt = (
  attemptId: number,
  overrides: Partial<AdminUnresolvedBillingAttempt> = {},
): AdminUnresolvedBillingAttempt => ({
  attemptId,
  stateVersion: 0,
  status: 'MANUAL_REVIEW',
  chargeMode: 'TOKEN_TRANSACTION',
  amountAgorot: 11700,
  currency: 'ILS',
  createdAt: '2026-09-01T08:00:00.000Z',
  capturedAt: null,
  unknownSince: '2026-09-01T08:05:00.000Z',
  reconciliationAttempts: 5,
  lastReconciledAt: '2026-09-02T08:05:00.000Z',
  nextActionAt: null,
  providerResponseCode: null,
  providerDescription: null,
  failureCategory: 'RECONCILIATION_EXHAUSTED',
  requiredAction: 'INTERNAL_REVIEW',
  cardcomTransactionId: null,
  cardcomLowProfileId: null,
  cardTokenRecovered: false,
  ...overrides,
});

describe('BillingSubscriptionsComponent billing exceptions', () => {
  let api: jasmine.SpyObj<AdminBillingService>;
  let fixture: ComponentFixture<BillingSubscriptionsComponent>;
  let component: BillingSubscriptionsComponent;

  const render = async (subscriptions: AdminSubscription[], attempts: unknown[] = []) => {
    api.getSubscriptions.and.returnValue(of(subscriptions));
    api.getPlans.and.returnValue(of([]));
    api.getUnresolvedBillingAttempts.and.returnValue(of(attempts as AdminUnresolvedBillingAttempt[]));
    fixture = TestBed.createComponent(BillingSubscriptionsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges(); // the status column template resolves after the first view pass
  };

  beforeEach(async () => {
    api = jasmine.createSpyObj<AdminBillingService>('AdminBillingService', [
      'getSubscriptionPricing',
      'updateSubscriptionPricing',
      'updateSubscriptionCatalog',
      'getSubscriptions',
      'getPlans',
      'getUnresolvedBillingAttempts',
      'resolveBillingAttempt',
      'triggerSubscriptionRenewal',
      'runDueRenewals',
      'updateSubscriptionPlan',
      'updateSubscriptionTrialEnd',
      'updateSubscriptionDiscount',
    ]);
    api.getSubscriptionPricing.and.callFake(id => of(pricingContext(id)));
    api.updateSubscriptionTrialEnd.and.returnValue(of({} as any));
    api.updateSubscriptionDiscount.and.returnValue(of({} as any));
    await TestBed.configureTestingModule({
      imports: [BillingSubscriptionsComponent, NoopAnimationsModule],
      providers: [{ provide: AdminBillingService, useValue: api }, MessageService, ConfirmationService],
    })
      .overrideComponent(BillingSubscriptionsComponent, {
        remove: {
          imports: [
            GenericTableComponent,
            ButtonComponent,
            InputTextComponent,
            InputDateComponent,
            InputSelectComponent,
          ],
        },
        add: { imports: [GenericTableStubComponent], schemas: [NO_ERRORS_SCHEMA] },
      })
      .compileComponents();
  });

  it('requires a compatible plan when switching catalogs and submits the explicit selection', async () => {
    await render([subscription(7, { planId: 1, billingCatalog: 'PUBLIC', planMatchesCatalog: true })]);
    api.getPlans.and.returnValue(of([
      { id: 1, name: 'בקטנה', slug: 'small', isActive: true, isPublic: true, currency: 'ILS' },
      { id: 2, name: 'Referral', slug: 'referral-basic', isActive: true, isPublic: false, currency: 'ILS' },
      { id: 3, name: 'Old', slug: 'referral-old', isActive: false, isPublic: false, currency: 'ILS' },
      { id: 4, name: 'Private', slug: 'private', isActive: true, isPublic: false, currency: 'ILS' },
      { id: 5, name: 'Foreign', slug: 'referral-usd', isActive: true, isPublic: false, currency: 'USD' },
    ] as any));
    component.loadPlans();
    component.openEdit(7);
    component.catalogForm.controls.catalog.setValue('REFERRAL');
    expect(component.catalogPlanOptions().map(p => p.value)).toEqual([2]);
    expect(component.catalogPlanRequired()).toBeTrue();
    expect(component.catalogSaveDisabled()).toBeTrue();
    component.saveEdit();
    expect(api.updateSubscriptionCatalog).not.toHaveBeenCalled();
    component.catalogForm.controls.planId.setValue(1);
    component.saveEdit();
    expect(api.updateSubscriptionTrialEnd).not.toHaveBeenCalled();
    expect(api.updateSubscriptionDiscount).not.toHaveBeenCalled();
    component.catalogForm.controls.planId.setValue(2);
    expect(component.catalogSaveDisabled()).toBeFalse();
    api.updateSubscriptionCatalog.and.returnValue(of({ effectiveAt: '2027-01-08T00:00:00Z' }));
    component.saveEdit();
    expect(api.updateSubscriptionCatalog).toHaveBeenCalledOnceWith(7, { catalog: 'REFERRAL', planId: 2 });
  });

  it('clears a plan and its fixed price when switching catalogs', async () => {
    await render([subscription(7)]);
    component.openEdit(7);
    component.catalogForm.patchValue({ planId: 2, fixedAmount: 25 });
    component.catalogForm.controls.catalog.setValue('REFERRAL');
    expect(component.catalogForm.controls.planId.value).toBeNull();
    expect(component.catalogForm.controls.fixedAmount.value).toBeNull();
  });

  it('shows only the accountant assignment label in the table and keeps repair details in the drawer', async () => {
    await render([subscription(7, { billingCatalog: 'REFERRAL', planId: 1, planName: 'בקטנה', planMatchesCatalog: false })]);
    const row = fixture.nativeElement.querySelector('.billing-plan-cell').textContent;
    expect(row.trim()).toBe('שיוך רואה חשבון');
    expect(component.columnsTitle().find(column => column.name === 'planName')?.value).toBe('תכנית');
    component.openEdit(7);
    fixture.detectChanges();
    expect(component.catalogPlanRequired()).toBeTrue();
    expect(component.catalogSaveDisabled()).toBeTrue();
    const selector = fixture.nativeElement.querySelector('app-input-select[controlName="planId"]');
    expect(selector.getAttribute('placeholder')).toBe('בחר תוכנית מהקטלוג');
  });

  it('keeps scheduled plan details in the drawer without adding them to the table cell', async () => {
    await render([subscription(7, { billingCatalog: 'REFERRAL', planId: 1, planName: 'בקטנה',
      planMatchesCatalog: false, scheduledPlanId: 2, scheduledPlanName: 'Legacy name',
      scheduledPlanSlug: 'referral-basic', scheduledPlanEffectiveAt: '2027-01-08T00:00:00Z' })]);
    const row = fixture.nativeElement.querySelector('.billing-plan-cell').textContent;
    expect(row.trim()).toBe('שיוך רואה חשבון');
    component.openEdit(7);
    fixture.detectChanges();
    expect(component.catalogPlanRequired()).toBeFalse();
    expect(component.catalogForm.controls.planId.value).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('תוכנית בחידוש הבא');
    expect(fixture.nativeElement.textContent).toContain('08/01/2027');
    component.saveEdit();
    expect(api.updateSubscriptionCatalog).not.toHaveBeenCalled();
  });

  it('blocks saving on plan-load failure and recovers after reloading', async () => {
    await render([subscription(7)]);
    component.openEdit(7);
    api.getPlans.and.returnValue(throwError(() => new Error('network')));
    component.loadPlans();
    expect(component.catalogSaveDisabled()).toBeTrue();
    component.saveEdit();
    expect(api.updateSubscriptionCatalog).not.toHaveBeenCalled();
    api.getPlans.and.returnValue(of([]));
    component.loadPlans();
    expect(component.plansFailed()).toBeFalse();
    expect(component.catalogSaveDisabled()).toBeFalse();
  });

  it('edits separate plan prices, accepts zero and rejects duplicate plans', async () => {
    await render([subscription(7)]);
    component.openEdit(7);
    component.editForm.patchValue({ pricePolicy: 'LIVE' });
    component.planPriceRows.push(component.newPlanPriceRow(7, 79));
    component.planPriceRows.push(component.newPlanPriceRow(8, 0));
    expect(component.pricingPayload()).toEqual({ pricePolicy: 'LIVE', customPlanPrices: [
      { planId: 7, amountAgorot: 7900, vatBasis: 'INCLUSIVE', startDate: null, endDate: null }, { planId: 8, amountAgorot: 0, vatBasis: 'INCLUSIVE', startDate: null, endDate: null }] });
    component.planPriceRows.at(1).patchValue({ planId: 7 });
    expect(component.pricingPayload()).toBeNull();
    component.planPriceRows.at(1).patchValue({ planId: 8, amount: null });
    expect(component.pricingPayload()).toBeNull();
    component.planPriceRows.clear();
    expect(component.pricingPayload()?.customPlanPrices).toEqual([]);
  });
  it('loads saved plan prices and saves an edited amount without changing the other plan', async () => {
    await render([subscription(7)]);
    api.getSubscriptionPricing.and.returnValue(of({ ...pricingContext(7), customPlanPrices: [
      { planId: 7, amountAgorot: 7900, vatBasis: 'INCLUSIVE', startDate: null, endDate: null }, { planId: 8, amountAgorot: 9900, vatBasis: 'INCLUSIVE', startDate: null, endDate: null }] }));
    component.openEdit(7);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-p-button[buttonText="הוספת מחיר לתוכנית"]')).not.toBeNull();
    expect(component.pricingChanged()).toBeFalse();
    component.planPriceRows.at(0).patchValue({ amount: 80.03 });
    api.updateSubscriptionPlan.and.returnValue(of({} as any));
    api.updateSubscriptionTrialEnd.and.returnValue(of({} as any));
    api.updateSubscriptionDiscount.and.returnValue(of({} as any));
    api.updateSubscriptionPricing.and.returnValue(of(pricingContext(7)));
    component.saveEdit();
    expect(api.updateSubscriptionPricing).toHaveBeenCalledWith(7, jasmine.objectContaining({ customPlanPrices: [
      { planId: 7, amountAgorot: 8003, vatBasis: 'INCLUSIVE', startDate: null, endDate: null }, { planId: 8, amountAgorot: 9900, vatBasis: 'INCLUSIVE', startDate: null, endDate: null }] }));
  });
  it('renders one editor with the requested field order and one save action', async () => {
    await render([subscription(7)]);
    component.openEdit(7);
    component.catalogForm.controls.planId.setValue(2);
    fixture.detectChanges();
    const editor = fixture.nativeElement.querySelector('.subscription-editor') as HTMLElement;
    expect(editor.querySelector('h3')?.textContent).toBe('פרטי תכניות וחיובים');
    const fields = Array.from(editor.querySelectorAll('[controlName]')).map(node => node.getAttribute('controlName'));
    expect(fields).toEqual(['billingAccessMode', 'trialEnd', 'catalog', 'planId', 'fixedAmount', 'vatBasis',
      'discountKind', 'discountStartDate', 'discountEndDate', 'pricePolicy']);
    expect(editor.textContent).not.toContain('ללא שינוי תוכנית');
    expect(editor.querySelectorAll('app-p-button[buttonText="שמור שינויים"]').length).toBe(1);
    expect(editor.textContent).not.toContain('הגדרות מחיר נוספות');
    expect(editor.querySelector('app-input-select[controlName="pricePolicy"]')).not.toBeNull();
  });

  it('keeps totals compact and opens the selected row breakdown only on demand', async () => {
    await render([subscription(7, { nextBillingAmountAgorot: 12500, nextBillingAmountIncludingVatAgorot: 14750,
      nextBillingBreakdown: { base: { amountBeforeVatAgorot: 10000 }, appliedNetAgorot: 2500, carryNetAgorot: 0,
        changes: [{ sourcePlanName: 'Old plan', targetPlanName: 'New plan', changedAt: '2026-12-15', periodEnd: '2027-01-01',
          unusedSourceNetAgorot: 2500, remainingTargetNetAgorot: 5000 }] } }), subscription(8)]);
    expect(fixture.nativeElement.querySelector('.next-billing-breakdown')).toBeNull();
    const buttons = fixture.nativeElement.querySelectorAll('app-p-button[buttonText="פירוט"]');
    expect(buttons.length).toBe(1);
    const rowText = fixture.nativeElement.querySelector('.stub-row').textContent;
    expect(rowText).toContain('125.00');
    expect(rowText).toContain('147.50');
    buttons[0].dispatchEvent(new Event('onButtonClicked'));
    fixture.detectChanges();
    const text = fixture.nativeElement.querySelector('.next-billing-breakdown').textContent;
    expect(text).toContain('זיכוי יתרת Old plan');
    expect(text).toContain('עלות יתרת New plan');
    expect(text).toContain('סה״כ הפרש בחיוב הבא');
    expect(text).not.toContain('שולם');
    await fixture.whenStable();
    fixture.nativeElement.querySelector('p-dialog[header="פירוט החיוב הבא"] .p-dialog-close-button').click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.next-billing-breakdown')).toBeNull();
    buttons[0].dispatchEvent(new Event('onButtonClicked'));
    fixture.detectChanges();
    await fixture.whenStable();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.next-billing-breakdown')).toBeNull();
  });

  it('shows only the current public plan name even when a renewal change is scheduled', async () => {
    await render([subscription(7, { billingCatalog: 'PUBLIC', planName: 'בקטנה',
      scheduledPlanId: 2, scheduledPlanName: 'New plan', scheduledPlanEffectiveAt: '2027-01-08' })]);
    expect(fixture.nativeElement.querySelector('.billing-plan-cell').textContent.trim()).toBe('בקטנה');
  });

  it('requires confirmation from the save button and writes only after acceptance', async () => {
    await render([subscription(7)]);
    component.openEdit(7);
    fixture.detectChanges();
    const confirm = spyOn(TestBed.inject(ConfirmationService), 'confirm');
    const button = fixture.nativeElement.querySelector('app-p-button[buttonText="שמור שינויים"]');
    button.dispatchEvent(new Event('onButtonClicked'));
    expect(confirm).toHaveBeenCalledTimes(1);
    const dialog = confirm.calls.mostRecent().args[0];
    expect(dialog.header).toBe('אישור שמירת שינויים');
    expect(dialog.rejectLabel).toBe('חזרה לעריכה');
    dialog.reject?.();
    expect(api.updateSubscriptionTrialEnd).not.toHaveBeenCalled();
    expect(api.updateSubscriptionDiscount).not.toHaveBeenCalled();
    expect(api.updateSubscriptionCatalog).not.toHaveBeenCalled();
    expect(component.showDrawer()).toBeTrue();
    dialog.accept?.();
    expect(api.updateSubscriptionTrialEnd).toHaveBeenCalledTimes(1);
    expect(api.updateSubscriptionDiscount).toHaveBeenCalledTimes(1);
  });

  it('does not apply a stale confirmation to a different subscription', async () => {
    await render([subscription(7), subscription(8)]);
    component.openEdit(7);
    const confirm = spyOn(TestBed.inject(ConfirmationService), 'confirm');
    component.confirmSaveEdit();
    const dialog = confirm.calls.mostRecent().args[0];
    component.openEdit(8);
    dialog.accept?.();
    expect(api.updateSubscriptionTrialEnd).not.toHaveBeenCalled();
    expect(api.updateSubscriptionDiscount).not.toHaveBeenCalled();
  });

  it('saves a catalog target only after discount changes finish', async () => {
    await render([subscription(7, { planId: 1, billingCatalog: 'PUBLIC', planMatchesCatalog: true })]);
    api.getPlans.and.returnValue(of([{ id: 2, name: 'Referral', slug: 'referral-basic', isActive: true,
      isPublic: false, currency: 'ILS' }] as any));
    component.loadPlans();
    component.openEdit(7);
    component.catalogForm.patchValue({ catalog: 'REFERRAL', planId: 2, fixedAmount: 25 });
    component.editForm.patchValue({ discountKind: 'PERCENT', discountPercent: 10 });
    const discountSaved = new Subject<any>();
    api.updateSubscriptionDiscount.and.returnValue(discountSaved);
    api.updateSubscriptionCatalog.and.returnValue(of({ effectiveAt: '2027-01-08T00:00:00Z' }));
    component.saveEdit();
    expect(api.updateSubscriptionCatalog).not.toHaveBeenCalled();
    discountSaved.next({}); discountSaved.complete();
    expect(api.updateSubscriptionCatalog).toHaveBeenCalledOnceWith(7, {
      catalog: 'REFERRAL', planId: 2, fixedPrice: { amountAgorot: 2500, vatBasis: 'INCLUSIVE' },
    });
    expect(component.showDrawer()).toBeFalse();
  });

  it('keeps access-mode confirmation separate and hides other edits until it is saved', async () => {
    await render([subscription(7)]);
    component.openEdit(7);
    component.editForm.controls.billingAccessMode.setValue('COMPLIMENTARY_FULL');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.subscription-editor [controlName="catalog"]')).toBeNull();
    const confirm = spyOn(TestBed.inject(ConfirmationService), 'confirm');
    component.confirmSaveEdit();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(api.updateSubscriptionCatalog).not.toHaveBeenCalled();
    expect(api.updateSubscriptionTrialEnd).not.toHaveBeenCalled();
    expect(api.updateSubscriptionDiscount).not.toHaveBeenCalled();
  });

  it('requests demo subscriptions only after the admin enables the checkbox', async () => {
    await render([]);
    expect(api.getSubscriptions).toHaveBeenCalledWith(false);

    const checkbox = fixture.nativeElement.querySelector('#showDemoUsers') as HTMLInputElement;
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change'));

    expect(api.getSubscriptions).toHaveBeenCalledWith(true);
  });

  it('renders saved net/gross charges, including a free next period and missing history', async () => {
    await render([
      subscription(1, {
        lastBillingDate: '2026-12-01T09:00:00Z', lastBillingAmountAgorot: 2000,
        lastBillingAmountIncludingVatAgorot: 2340,
        nextBillingDate: '2027-01-01T09:00:00Z', nextBillingAmountAgorot: 0,
        nextBillingAmountIncludingVatAgorot: 0,
      }),
      subscription(2),
    ]);
    const rows: HTMLElement[] = Array.from(fixture.nativeElement.querySelectorAll('.stub-row'));
    const cells = rows[0].querySelectorAll('.billing-charge-cell');
    expect(cells[0].textContent).toContain('01/12/2026');
    expect(cells[0].textContent).toContain('₪20.00 לפני מע״מ');
    expect(cells[0].textContent).toContain('(₪23.40 כולל מע״מ)');
    expect(cells[1].textContent).toContain('01/01/2027');
    expect(cells[1].textContent).toContain('(₪0.00 כולל מע״מ)');
    expect(rows[1].querySelectorAll('.billing-charge-cell small').length).toBe(0);
  });

  it('keeps manual charge actions hidden for ordinary demo profiles', async () => {
    await render([]);
    const charge = component.rowActions.find(action => action.name === 'chargeNow')!;
    const oneOff = component.rowActions.find(action => action.name === 'oneOffCharge')!;
    const demoRow = subscription(7, {
      isDemo: true,
      manualBillingActionsAllowed: false,
      status: 'PAST_DUE',
      cardTokenExists: true,
    }) as any;

    expect(charge.showWhen?.(demoRow)).toBeFalse();
    expect(oneOff.showWhen?.(demoRow)).toBeFalse();
  });

  it('shows the warning indicator only for subscriptions with unresolved attempts', async () => {
    await render([
      subscription(1, { unresolvedBillingAttemptCount: 2, mostSevereUnresolvedAttemptStatus: 'MANUAL_REVIEW' }),
      subscription(2),
    ]);

    const rows: HTMLElement[] = Array.from(fixture.nativeElement.querySelectorAll('.stub-row'));
    expect(rows.length).toBe(2);
    const flag = rows[0].querySelector('.billing-exception-flag');
    expect(flag).not.toBeNull();
    expect(flag!.getAttribute('aria-label')).toContain('2 ניסיונות חיוב לא סגורים');
    expect(flag!.getAttribute('aria-label')).toContain('נדרשת בדיקה ידנית');
    expect(rows[1].querySelector('.billing-exception-flag')).toBeNull();
  });

  it('filters the table by active, trial, and expired-trial status', async () => {
    await render([
      subscription(1, { status: 'ACTIVE' }),
      subscription(2, { status: 'TRIAL' }),
      subscription(3, { status: 'TRIAL_EXPIRED' }),
      subscription(4, { status: 'CANCELED' }),
      subscription(5, { status: 'TRIAL_EXPIRED', billingAccessMode: 'COMPLIMENTARY_FULL' }),
    ]);

    expect(component.tableRows().map(row => row['subscriptionId'])).toEqual([1, 2, 3, 4, 5]);

    const select: HTMLSelectElement = fixture.nativeElement.querySelector('[aria-label="סינון מנויים לפי סטטוס"]');
    select.value = 'TRIAL';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(component.tableRows().map(row => row['subscriptionId'])).toEqual([2]);

    select.value = 'TRIAL_EXPIRED';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(component.tableRows().map(row => row['subscriptionId'])).toEqual([3]);

    select.value = 'ACTIVE';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(component.tableRows().map(row => row['subscriptionId'])).toEqual([1]);
  });

  it('lazily loads and renders UNKNOWN / MANUAL_REVIEW details in Hebrew, read-only', async () => {
    await render(
      [subscription(7)],
      [
        attempt(12, {
          failureCategory: 'TOKEN_DECRYPTION_FAILED',
          cardcomTransactionId: 'TX-12',
          cardcomLowProfileId: 'LP-12',
          cardTokenRecovered: true,
          capturedAt: '2026-09-01T08:03:00.000Z',
        }),
        attempt(10, {
          failureCategory: 'MISSING_OR_EXPIRED_PAYMENT_METHOD',
          requiredAction: 'CUSTOMER_PAYMENT_METHOD',
        }),
        attempt(9, {
          status: 'UNKNOWN',
          chargeMode: 'LOW_PROFILE_HOSTED',
          failureCategory: 'PROVIDER_OUTCOME_UNKNOWN',
          requiredAction: 'AUTOMATIC_CHECK',
          reconciliationAttempts: 2,
          nextActionAt: '2026-09-03T10:30:00.000Z',
        }),
      ],
    );
    expect(api.getUnresolvedBillingAttempts).not.toHaveBeenCalled(); // nothing loaded until the drawer opens

    component.openEdit(7);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(api.getUnresolvedBillingAttempts).toHaveBeenCalledOnceWith(7);
    const section: HTMLElement = document.querySelector('[data-testid="billing-exceptions"]')!;
    const cards = Array.from(section.querySelectorAll('[data-testid="billing-exception"]')) as HTMLElement[];
    expect(cards.map((c) => c.querySelector('.exception-card-id')!.textContent!.trim())).toEqual([
      'ניסיון #12',
      'ניסיון #10',
      'ניסיון #9',
    ]); // API order (newest first) is preserved
    const text = section.textContent!.replace(/\s+/g, ' ');
    for (const expected of [
      'נדרשת בדיקה ידנית',
      'תוצאת החיוב עדיין בבירור',
      'חידוש בכרטיס שמור',
      'Hosted Checkout',
      '₪117.00',
      'TX-12',
      'LP-12',
      'כשל בפענוח אמצעי התשלום השמור',
      'אמצעי תשלום חסר או שפג תוקפו',
      'תוצאת החיוב אצל הספק עדיין נבדקת',
      'נדרשת פעולת לקוח: עדכון אמצעי תשלום.',
      'בדיקה פנימית של המערכת',
      'לא מתוכננת',
    ]) {
      expect(text).toContain(expected);
    }
    expect(cards[0].textContent).toMatch(/כרטיס שוחזר\s*כן/);
    expect(cards[1].textContent).toMatch(/כרטיס שוחזר\s*לא/);
    expect(section.textContent).toContain('בדיקת מצב מול קארדקום');
    expect(section.textContent).toContain('השלמת תשלום שנגבה');
    expect(api.triggerSubscriptionRenewal).not.toHaveBeenCalled();
  });

  it('shows closed attempts as history without unresolved problem text or actions', async () => {
    await render([subscription(7)], ['COMPLETED', 'CANCELED', 'DECLINED', 'EXPIRED'].map((status, index) =>
      attempt(index + 1, { status: status as any, lastResolution: {
        action: 'COMPLETE_CAPTURED', evidence: 'תיעוד בדיקה קודמת', actorFirebaseId: 'admin',
        createdAt: '2026-10-06T10:00:00Z',
      } })));
    component.openEdit(7);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const cards: HTMLElement[] = Array.from(document.body.querySelectorAll('[data-testid="billing-exception"]'));
    expect(cards.length).toBe(4);
    expect(cards[0].textContent).toContain('התשלום הושלם והחובות נסגרו');
    for (const card of cards) {
      expect(card.querySelector('.exception-action')).toBeNull();
      expect(card.querySelector('button, textarea, input')).toBeNull();
      expect(card.textContent).not.toContain('תוצאת החיוב אצל הספק עדיין נבדקת');
      expect(card.textContent).not.toContain('בדיקה הבאה');
      expect((card.querySelector('details') as HTMLDetailsElement).open).toBeFalse();
    }
  });

  it('requires documented evidence before attempting resolution', async () => {
    await render([subscription(7)], [attempt(10)]);
    component.openEdit(7);
    component.resolveAttempt(attempt(10), 'CHECK_PROVIDER');
    expect(api.resolveBillingAttempt).not.toHaveBeenCalled();
  });

  it('checks the existing attempt with its state version and reloads status', async () => {
    await render([subscription(7)], [attempt(10, { stateVersion: 4 })]);
    component.openEdit(7);
    component.resolutionEvidence[10] = 'בדיקה לפי אסמכתה בקארדקום';
    api.resolveBillingAttempt.and.returnValue(of({ status: 'UNKNOWN', completion: null }));
    component.resolveAttempt(attempt(10, { stateVersion: 4 }), 'CHECK_PROVIDER');
    expect(api.resolveBillingAttempt).toHaveBeenCalledWith(7, 10, jasmine.objectContaining({
      action: 'CHECK_PROVIDER', expectedStateVersion: 4, evidence: 'בדיקה לפי אסמכתה בקארדקום',
    }));
    expect(api.triggerSubscriptionRenewal).not.toHaveBeenCalled();
  });

  it('never renders sensitive or raw provider data, even if the API response carried it', async () => {
    const leaky = {
      ...attempt(5, {
        status: 'UNKNOWN',
        failureCategory: 'PROVIDER_OUTCOME_UNKNOWN',
        requiredAction: 'AUTOMATIC_CHECK',
      }),
      cardcomToken: 'tok-SECRET-1',
      encryptedToken: 'enc-SECRET-2',
      cardNumber: '4580000011112222',
      rawResponse: '{"ResponseCode":"SECRET-3"}',
      errorMessage: 'ECONNRESET SECRET-4',
      cardcomExternalUniqTranId: 'EXT-SECRET-5',
    };
    await render([subscription(7)], [leaky]);

    component.openEdit(7);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const rendered = document.body.textContent!;
    expect(rendered).toContain('ניסיון #5');
    expect(rendered).not.toMatch(/SECRET|4580000011112222|ECONNRESET|ResponseCode/);
  });
  const pricingContext = (id = 7): AdminSubscriptionPricing => ({
    subscriptionId: id, planId: null, pricePolicy: 'LIVE', frozenPlanId: null,
    frozenMonthlyPriceAgorot: null, customPlanPrices: [], nextBillingDate: null,
    current: { source: 'PLAN', baseAmountAgorot: 10000, amountBeforeVatAgorot: 10000,
      amountIncludingVatAgorot: 11800, vatAmountAgorot: 1800, vatRate: 18 }, next: null,
  });

  it('preserves net basis and date-only boundaries when loading and saving', async () => {
    await render([subscription(7)]);
    // MySQL JSON returns object keys in its own order.
    const saved = { amountAgorot: 0, endDate: '2026-12-31', planId: 7, startDate: '2026-12-20', vatBasis: 'EXCLUSIVE' as const };
    api.getSubscriptionPricing.and.returnValue(of({ ...pricingContext(7), customPlanPrices: [saved] }));
    component.openEdit(7);
    expect(component.pricingPayload()).toEqual({ pricePolicy: 'LIVE', customPlanPrices: [saved] });
    expect(component.pricingChanged()).toBeFalse();
    component.planPriceRows.at(0).patchValue({ endDate: null });
    expect(component.pricingPayload()?.customPlanPrices[0].endDate).toBeNull();
  });

  it('rejects missing amount and reversed dates, accepts inclusive same-day window', async () => {
    await render([subscription(7)]);
    component.openEdit(7);
    const row = component.newPlanPriceRow(7);
    component.planPriceRows.push(row);
    expect(component.pricingPayload()).toBeNull();
    row.patchValue({ amount: 79, startDate: new Date(2026, 11, 20), endDate: new Date(2026, 11, 10) });
    expect(component.pricingPayload()).toBeNull();
    row.patchValue({ endDate: new Date(2026, 11, 20) });
    expect(component.pricingPayload()?.customPlanPrices[0]).toEqual({ planId: 7, amountAgorot: 7900, vatBasis: 'INCLUSIVE', startDate: '2026-12-20', endDate: '2026-12-20' });
  });

  it('blocks all ordinary writes if authoritative pricing failed to load', async () => {
    await render([subscription(7)]);
    api.getSubscriptionPricing.and.returnValue(throwError(() => new Error('offline')));
    component.openEdit(7);
    component.saveEdit();
    expect(component.pricingFailed()).toBeTrue();
    expect(api.updateSubscriptionPlan).not.toHaveBeenCalled();
    expect(api.updateSubscriptionPricing).not.toHaveBeenCalled();
  });

  it('saves pricing only after trial and discount writes finish, without changing the plan', async () => {
    await render([subscription(7)]);
    component.openEdit(7);
    component.planPriceRows.push(component.newPlanPriceRow(3, 100.03));
    const trialSaved = new Subject<any>();
    const discountSaved = new Subject<any>();
    api.updateSubscriptionTrialEnd.and.returnValue(trialSaved);
    api.updateSubscriptionDiscount.and.returnValue(discountSaved);
    api.updateSubscriptionPricing.and.returnValue(of(pricingContext()));
    component.saveEdit();
    expect(api.updateSubscriptionPricing).not.toHaveBeenCalled();
    trialSaved.next({}); trialSaved.complete();
    expect(api.updateSubscriptionPricing).not.toHaveBeenCalled();
    discountSaved.next({}); discountSaved.complete();
    expect(api.updateSubscriptionPlan).not.toHaveBeenCalled();
    expect(api.updateSubscriptionPricing).toHaveBeenCalledWith(7, {
      pricePolicy: 'LIVE', customPlanPrices: [{ planId: 3, amountAgorot: 10003, vatBasis: 'INCLUSIVE', startDate: null, endDate: null }],
    });
  });

  it('cancels stale pricing requests when switching or closing the drawer', async () => {
    await render([subscription(7), subscription(8)]);
    const old = new Subject<AdminSubscriptionPricing>();
    api.getSubscriptionPricing.and.returnValue(old);
    component.openEdit(7);
    api.getSubscriptionPricing.and.returnValue(of(pricingContext(8)));
    component.openEdit(8);
    old.next({ ...pricingContext(7), customPlanPrices: [] });
    expect(component.pricing()?.subscriptionId).toBe(8);
    component.onDrawerHide();
    expect(component.pricing()).toBeNull();
  });

  it('closes stale drawer state and reports partial writes when the pricing save fails', async () => {
    await render([subscription(7)]);
    component.openEdit(7);
    component.planPriceRows.push(component.newPlanPriceRow(7, 79));
    api.updateSubscriptionPlan.and.returnValue(of({} as any));
    api.updateSubscriptionTrialEnd.and.returnValue(of({} as any));
    api.updateSubscriptionDiscount.and.returnValue(of({} as any));
    api.updateSubscriptionPricing.and.returnValue(throwError(() => new Error('offline')));
    const toast = spyOn(TestBed.inject(MessageService), 'add');
    component.saveEdit();
    expect(component.showDrawer()).toBeFalse();
    expect(component.selectedSub()).toBeNull();
    expect(toast).toHaveBeenCalledWith(jasmine.objectContaining({ detail: jasmine.stringMatching('ייתכן שחלק מהשינויים נשמרו') }));
  });

});
