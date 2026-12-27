import { ScreenLoaderComponent } from 'src/app/components/screen-loader/screen-loader.component';
import { PlanCardComponent, PricingCardPlan } from '../plan-card.component';
import { PLAN_CARD_ITEMS } from '../billing-plans.page';
import { A11yModule } from '@angular/cdk/a11y';
import { CommonModule } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BankingConsentNavigation, OPEN_BANKING_TERMS_VERSION, OpenBankingTermsAcceptance } from 'src/app/services/open-banking-terms';
import { CheckboxModule } from 'primeng/checkbox';
import { ButtonComponent } from 'src/app/components/button/button.component';
import { ButtonColor, ButtonSize } from 'src/app/components/button/button.enum';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ChangePaymentMethodDialogComponent } from 'src/app/components/change-payment-method-dialog/change-payment-method-dialog.component';
import { BillingStateService } from 'src/app/services/billing-state.service';
import { OpenBankingNavigationService } from 'src/app/services/open-banking-navigation.service';
import { AuthService } from 'src/app/services/auth.service';
import { clearOwnerSetupReturn, pendingSetupBankAttempt } from 'src/app/services/owner-setup-return';
import { FeezbackService } from 'src/app/services/feezback.service';
import { OpenBankingEnrollmentOptions, OpenBankingEnrollmentService } from 'src/app/services/open-banking-enrollment.service';

@Component({
  standalone: true,
  imports: [ScreenLoaderComponent, A11yModule, CommonModule, FormsModule, CheckboxModule, ButtonComponent, RouterLink, ChangePaymentMethodDialogComponent, PlanCardComponent],
  templateUrl: './open-banking.page.html',
  styleUrls: ['./open-banking.page.scss'],
})
export class OpenBankingPage implements OnInit {
  private readonly navigation = inject(OpenBankingNavigationService);
  private readonly enrollment = inject(OpenBankingEnrollmentService);
  private readonly billing = inject(BillingStateService);
  private readonly feezback = inject(FeezbackService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute, { optional: true });
  private readonly auth = inject(AuthService, { optional: true });
  private entryConsent?: BankingConsentNavigation;
  readonly acceptedBeforeEntry = signal(false);
  private setupAttempt?: string;
  readonly options = signal<OpenBankingEnrollmentOptions | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly cardDialog = signal(false);
  readonly identityDialog = signal(false);
  readonly spouseConnection = signal(false);
  readonly offerSpouse = signal(false);
  readonly termsChecked = signal(false);
  readonly buttonColor = ButtonColor;
  readonly buttonSize = ButtonSize;
  private consentOwnerId: string | null = null;
  selectedPlanId: number | null = null;
  cancelPlanId: number | null = null;
  private continueAfterCard = false;
  private cardSaveHandled = false;


  connectsDirectly(options = this.options()): boolean {
    return !!options && (options.complimentary || options.status === 'ACTIVE' ||
      (options.status === 'TRIAL' && options.skipTrialEnrollment === true));
  }

  async ngOnInit() {
    const resumingCard = this.route?.snapshot.queryParamMap.get('resumeCard') === '1';
    this.setupAttempt = this.route?.snapshot.queryParamMap.get('onboardingAttempt') ??
      (resumingCard ? pendingSetupBankAttempt(this.auth?.getCurrentAuthUser()?.uid) : undefined);
    const navigation = this.router.getCurrentNavigation?.() ?? this.router.lastSuccessfulNavigation;
    const info = navigation?.extras?.info;
    if (!resumingCard && info instanceof BankingConsentNavigation &&
        info.version === OPEN_BANKING_TERMS_VERSION && info.ownerId === this.auth?.getCurrentAuthUser()?.uid) {
      this.entryConsent = info;
    }
    this.navigation.begin(resumingCard);
    await this.load();
    if (this.connectsDirectly()) {
      if (resumingCard) sessionStorage.removeItem('tm.openBankingHostedQuote');
      await this.continue();
      return;
    }
    if (resumingCard) {
      const approvedQuote = sessionStorage.getItem('tm.openBankingHostedQuote');
      sessionStorage.removeItem('tm.openBankingHostedQuote');
      await this.router.navigate([], { queryParams: { resumeCard: null }, queryParamsHandling: 'merge', replaceUrl: true });
      const options = this.options();
      if (options?.status !== 'TRIAL' || !options.hasSavedCard) return;
      const ownerId = this.auth?.getCurrentAuthUser()?.uid;
      const approvedPlan = ownerId && options.plans.find(plan => approvedQuote === ownerId + ':' + plan.quote);
      if (approvedPlan) await this.choosePlan(approvedPlan.id);
      else if (!approvedQuote && options.enrollment) await this.continue();
      else this.showFailure('prepare');
    }
  }
  async load() {
    this.busy.set(true); this.error.set('');
    try {
      const options = await this.enrollment.options();
      this.options.set(options);
      this.selectedPlanId = options.enrollment?.planId ?? options.plans[0]?.id ?? null;
      this.cancelPlanId = options.nonBankingPlans[0]?.id ?? null;
    } catch (error) {
      this.options.set(null);
      this.showFailure('options', error);
    }
    finally { this.busy.set(false); }
  }
  async retryLoad() {
    if (this.busy()) return;
    await this.load();
    if (this.connectsDirectly()) await this.continue();
  }
  private showFailure(step: 'options' | 'prepare' | 'connection-options' | 'consent-link', error?: unknown) {
    const messages = {
      options: 'לא הצלחנו לטעון את פרטי ההצטרפות. אפשר לנסות שוב. אם הבעיה נמשכת, פנו לתמיכה.',
      prepare: 'לא הצלחנו לאשר את ההצטרפות לחיבור. נסו שוב או רעננו את פרטי התוכנית. אם הבעיה נמשכת, פנו לתמיכה.',
      'connection-options': 'לא הצלחנו לבדוק את אפשרויות החיבור לבנקאות פתוחה. נסו שוב. אם הבעיה נמשכת, פנו לתמיכה.',
      'consent-link': 'לא הצלחנו ליצור קישור מאובטח לחיבור הבנק. נסו שוב. אם הבעיה נמשכת, פנו לתמיכה.',
    };
    const status = (error as { status?: unknown } | null)?.status;
    const code = typeof status === 'number' && [400, 401, 403, 404, 409, 422, 429, 500, 502, 503, 504].includes(status)
      ? ` (קוד שגיאה: ${status})` : '';
    this.error.set(messages[step] + code);
  }
  planCard(plan: OpenBankingEnrollmentOptions['plans'][number]): PricingCardPlan {
    return { id: plan.id, name: plan.name, badge: plan.badge ?? null, recommended: !!plan.recommended,
      displayPrice: (plan.amountAgorot / 100).toFixed(2), notes: 'לחודש, כולל מע״מ',
      features: PLAN_CARD_ITEMS.map(item => ({...item, included: item.type === 'module' ? (plan.modules ?? []).includes(item.key) : (plan.features ?? []).includes(item.key)}))
        .filter(item => plan.isPublic !== false || item.type === 'module' || item.included) };
  }
  async choosePlan(planId: number) {
    if (this.busy()) return;
    this.selectedPlanId = planId;
    await this.continue();
  }
  async continue() {
    const options = this.options();
    if (!options || this.busy()) return;
    if (this.billing.hasBillingOverride()) { await this.navigation.returnToOrigin(); return; }
    const plan = options.plans.find(p => p.id === this.selectedPlanId);
    if (!this.connectsDirectly(options)) {
      if (!plan || options.status !== 'TRIAL') return;
      if (!options.hasSavedCard) {
        this.error.set('');
        this.continueAfterCard = true;
        this.cardDialog.set(true);
        return;
      }
    }
    this.busy.set(true); this.error.set('');
    try {
      if (!this.connectsDirectly(options) && plan) {
        await this.enrollment.prepare(plan.id, plan.quote);
      }
      await this.connect();
    } catch (error) {
      if (!this.error()) this.showFailure('prepare', error);
    } finally { this.busy.set(false); }
  }
  onHostedCardRedirect() {
    sessionStorage.removeItem('tm.openBankingHostedQuote');
    if (!this.continueAfterCard) return;
    const plan = this.options()?.plans.find(candidate => candidate.id === this.selectedPlanId);
    const ownerId = this.auth?.getCurrentAuthUser()?.uid;
    if (plan && ownerId) sessionStorage.setItem('tm.openBankingHostedQuote', ownerId + ':' + plan.quote);
  }
  onCardDialogChange(visible: boolean) {
    this.cardDialog.set(visible);
    if (visible) return;
    this.cardSaveHandled = false;
    // The dialog closes immediately before emitting saved in the same turn.
    queueMicrotask(() => {
      if (!this.cardSaveHandled) {
        this.continueAfterCard = false;
        void this.cancelConnection();
      }
    });
  }
  async cardSaved() {
    this.cardSaveHandled = true;
    if (!this.continueAfterCard) { await this.load(); return; }
    this.continueAfterCard = false;
    const options = this.options();
    if (!options) return;
    this.options.set({ ...options, hasSavedCard: true });
    await this.continue();
  }
  private async connect() {
    const ownerId = this.auth?.getCurrentAuthUser()?.uid;
    this.acceptedBeforeEntry.set(false);
    this.identityDialog.set(false);
    this.termsChecked.set(false);
    this.consentOwnerId = null;
    if (!ownerId) { this.showFailure('connection-options'); return; }
    let options: { offerSpouse: boolean };
    try { options = await firstValueFrom(this.feezback.connectionOptions()); }
    catch (error) { this.showFailure('connection-options', error); throw error; }
    if (this.auth?.getCurrentAuthUser()?.uid !== ownerId) {
      this.showFailure('connection-options'); return;
    }
    this.consentOwnerId = ownerId;
    this.offerSpouse.set(options.offerSpouse);
    this.spouseConnection.set(false);
    if (this.entryConsent?.ownerId === ownerId) {
      this.acceptedBeforeEntry.set(true);
      this.termsChecked.set(true);
      if (!options.offerSpouse) {
        await this.redirectToFeezback(false);
        return;
      }
    }
    this.identityDialog.set(true);
  }
  async confirmIdentity() {
    if (this.busy() || !this.identityDialog() || !this.termsChecked()) return;
    if (!this.consentOwnerId || this.auth?.getCurrentAuthUser()?.uid !== this.consentOwnerId) {
      this.termsChecked.set(false); this.consentOwnerId = null;
      this.showFailure('consent-link'); return;
    }
    this.busy.set(true); this.error.set('');
    try { await this.redirectToFeezback(this.offerSpouse() && this.spouseConnection()); this.identityDialog.set(false); }
    catch (error) { if (!this.error()) this.showFailure('consent-link', error); }
    finally { this.busy.set(false); }
  }
  async cancelConnection() {
    if (this.busy()) return;
    this.identityDialog.set(false);
    this.termsChecked.set(false);
    this.consentOwnerId = null;
    this.entryConsent = undefined;
    const owner = this.auth?.getCurrentAuthUser()?.uid;
    if (owner && this.setupAttempt) clearOwnerSetupReturn(owner);
    await this.navigation.returnToOrigin();
  }
  private async redirectToFeezback(spouse: boolean) {
    try {
      if (!this.termsChecked() || !this.consentOwnerId ||
          this.auth?.getCurrentAuthUser()?.uid !== this.consentOwnerId) throw new Error('Terms confirmation required');
      const attempt = this.setupAttempt;
      const acceptance: OpenBankingTermsAcceptance = { accepted: true, version: OPEN_BANKING_TERMS_VERSION };
      const response = await firstValueFrom(this.feezback.createConsentLink(spouse, attempt, acceptance));
      if (this.auth?.getCurrentAuthUser()?.uid !== this.consentOwnerId) {
        this.termsChecked.set(false); this.consentOwnerId = null;
        throw new Error('Connection owner changed');
      }
      const link = response?.link || response?.url || response;
      if (typeof link !== 'string' || !link.startsWith('https://')) throw new Error('Invalid consent URL');
      window.location.replace(link);
    } catch (error) { this.showFailure('consent-link', error); throw error; }
  }
  async cancel() {
    const request = this.options()?.enrollment;
    if (!request || this.busy() || !this.cancelPlanId) return;
    this.busy.set(true); this.error.set('');
    try {
      await this.enrollment.cancel(request.eventId, this.cancelPlanId);
      await this.billing.reloadBillingStateQuietly();
      await this.router.navigate(['/settings'], { queryParams: { tab: 'subscription' } });
    } catch { this.error.set('מצב ההרשמה השתנה. רעננו את הפרטים ונסו שוב.'); }
    finally { this.busy.set(false); }
  }
}
