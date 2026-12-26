import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { AuthService } from 'src/app/services/auth.service';
import { BillingStateService } from 'src/app/services/billing-state.service';
import { FeezbackService } from 'src/app/services/feezback.service';
import { OpenBankingEnrollmentService } from 'src/app/services/open-banking-enrollment.service';
import { OpenBankingPage } from './open-banking.page';
import { BankingConsentNavigation, OPEN_BANKING_TERMS_VERSION } from 'src/app/services/open-banking-terms';

describe('OpenBankingPage', () => {
  let page: OpenBankingPage, enrollment: any, billing: any, feezback: any, router: any;
  let route: { snapshot: { queryParamMap: ReturnType<typeof convertToParamMap> } };
  let ownerId: string;
  const options = () => ({ plans: [{ id: 5, name: 'Banking', amountAgorot: 6372, quote: 'quote', currency: 'ILS' }],
    nonBankingPlans: [{ id: 4, name: 'Basic' }], trialEnd: '2099-11-07T07:14:48Z', status: 'TRIAL',
    hasSavedCard: false, complimentary: false, enrollment: null });
  const acceptTerms = async () => {
    page.termsChecked.set(true);
    await page.confirmIdentity();
  };
  beforeEach(async () => {
    enrollment = { options: jasmine.createSpy().and.resolveTo(options()), prepare: jasmine.createSpy().and.resolveTo(),
      cancel: jasmine.createSpy().and.resolveTo() };
    billing = { hasBillingOverride: jasmine.createSpy().and.returnValue(false), reloadBillingStateQuietly: jasmine.createSpy().and.resolveTo() };
    feezback = { connectionOptions: jasmine.createSpy().and.returnValue(of({ offerSpouse: false })), createConsentLink: jasmine.createSpy().and.returnValue(of(null)) };
    router = { navigate: jasmine.createSpy().and.resolveTo(true), navigateByUrl: jasmine.createSpy().and.resolveTo(true),
      getCurrentNavigation: () => ({ previousNavigation: { finalUrl: '/transactions?tab=bank' } }), serializeUrl: (url: string) => url };
    route = { snapshot: { queryParamMap: convertToParamMap({}) } };
    ownerId = 'owner';
    sessionStorage.removeItem('tm.openBankingHostedQuote');
    TestBed.configureTestingModule({ providers: [
      { provide: ActivatedRoute, useValue: route },
      { provide: AuthService, useValue: { getCurrentAuthUser: () => ({ uid: ownerId }) } },
      { provide: OpenBankingEnrollmentService, useValue: enrollment }, { provide: BillingStateService, useValue: billing },
      { provide: FeezbackService, useValue: feezback }, { provide: Router, useValue: router },
    ] });
    page = TestBed.runInInjectionContext(() => new OpenBankingPage());
    await page.ngOnInit();
  });
  for (const offerSpouse of [false, true]) {
    it('uses the current owner confirmation once, spouse offered: ' + offerSpouse, async () => {
      router.getCurrentNavigation = () => ({ extras: { info: new BankingConsentNavigation(ownerId) } });
      enrollment.options.and.resolveTo({ ...options(), status: 'ACTIVE' });
      feezback.connectionOptions.and.returnValue(of({ offerSpouse }));
      const redirect = spyOn<any>(page, 'redirectToFeezback').and.resolveTo();
      await page.ngOnInit();
      expect(page.identityDialog()).toBe(offerSpouse);
      expect(page.acceptedBeforeEntry()).toBeTrue();
      if (offerSpouse) {
        expect(redirect).not.toHaveBeenCalled();
        page.spouseConnection.set(true);
        await page.confirmIdentity();
      }
      expect(redirect).toHaveBeenCalledOnceWith(offerSpouse);
    });
  }
  it('rejects confirmation from a different owner', async () => {
    router.getCurrentNavigation = () => ({ extras: { info: new BankingConsentNavigation('other') } });
    enrollment.options.and.resolveTo({ ...options(), status: 'ACTIVE' });
    await page.ngOnInit();
    expect(page.identityDialog()).toBeTrue();
    expect(page.termsChecked()).toBeFalse();
    expect(feezback.createConsentLink).not.toHaveBeenCalled();
  });
  for (const eligible of [
    { status: 'TRIAL', skipTrialEnrollment: true, plans: [] },
    { status: 'TRIAL', skipTrialEnrollment: true, hasSavedCard: true },
    { status: 'ACTIVE', complimentary: false }, { status: 'TRIAL', complimentary: true }]) {
    it(`requires terms on direct init for ${JSON.stringify(eligible)}`, async () => {
      enrollment.options.and.resolveTo({ ...options(), ...eligible });
      const redirect = spyOn<any>(page, 'redirectToFeezback').and.resolveTo();
      await page.ngOnInit();
      expect(page.identityDialog()).toBeTrue();
      expect(page.termsChecked()).toBeFalse();
      expect(redirect).not.toHaveBeenCalled();
      await page.confirmIdentity();
      expect(redirect).not.toHaveBeenCalled();
      await acceptTerms();
      expect(redirect).toHaveBeenCalledOnceWith(false);
      expect(enrollment.prepare).not.toHaveBeenCalled();
      expect(page.cardDialog()).toBeFalse();
    });
  }
  it('never starts a connection after trial expiry', async () => {
    enrollment.options.and.resolveTo({ ...options(), status: 'TRIAL_EXPIRED', skipTrialEnrollment: true });
    await page.ngOnInit();
    await page.continue();
    expect(feezback.connectionOptions).not.toHaveBeenCalled();
    expect(enrollment.prepare).not.toHaveBeenCalled();
    expect(page.cardDialog()).toBeFalse();
  });
  it('preserves the spouse choice during automatic connection', async () => {
    enrollment.options.and.resolveTo({ ...options(), status: 'ACTIVE' });
    feezback.connectionOptions.and.returnValue(of({ offerSpouse: true }));
    await page.ngOnInit();
    expect(page.identityDialog()).toBeTrue();
    expect(feezback.createConsentLink).not.toHaveBeenCalled();
  });
  it('keeps automatic connection failures visible without exposing the provider body', async () => {
    enrollment.options.and.resolveTo({ ...options(), status: 'ACTIVE' });
    feezback.createConsentLink.and.returnValue(throwError(() => ({ status: 403, error: { message: 'secret provider URL/token' } })));
    await page.ngOnInit();
    await acceptTerms();
    expect(feezback.createConsentLink).toHaveBeenCalledWith(false, undefined,
      { accepted: true, version: OPEN_BANKING_TERMS_VERSION });
    expect(router.navigateByUrl).not.toHaveBeenCalled();
    expect(page.error()).toContain('קישור מאובטח'); expect(page.error()).toContain('403');
    expect(page.error()).not.toContain('secret');
    expect(page.busy()).toBeFalse();
  });
  it('returns to the originating route on spouse dialog cancellation without creating a link', async () => {
    page.identityDialog.set(true);
    await page.cancelConnection();
    expect(page.identityDialog()).toBeFalse();
    expect(router.navigateByUrl).toHaveBeenCalledOnceWith('/transactions?tab=bank', { replaceUrl: true });
    expect(feezback.createConsentLink).not.toHaveBeenCalled();
    expect(enrollment.cancel).not.toHaveBeenCalled();
  });
  it('retains an actionable options failure and can retry the active connection', async () => {
    enrollment.options.and.rejectWith(new Error('offline'));
    await page.load();
    expect(router.navigateByUrl).not.toHaveBeenCalled(); expect(page.options()).toBeNull();
    expect(page.error()).toContain('פרטי ההצטרפות'); expect(page.busy()).toBeFalse();
    enrollment.options.and.resolveTo({ ...options(), status: 'ACTIVE' });
    feezback.connectionOptions.and.returnValue(of({ offerSpouse: true }));
    await page.retryLoad(); expect(page.error()).toBe(''); expect(page.identityDialog()).toBeTrue();
  });
  it('returns to the origin on card dismissal without saving an enrollment', async () => {
    await page.choosePlan(5);
    expect(page.cardDialog()).toBeTrue();
    page.onCardDialogChange(false);
    await Promise.resolve();
    expect(router.navigateByUrl).toHaveBeenCalledOnceWith('/transactions?tab=bank', { replaceUrl: true });
    expect(enrollment.prepare).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('tm.openBankingHostedQuote')).toBeNull();
  });
  it('does not treat a successful card save as cancellation', async () => {
    page.onCardDialogChange(false);
    await page.cardSaved();
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });
  it('requires an eligible plan before saving a card or leaving for Feezback', async () => {
    page.selectedPlanId = null; await page.continue(); expect(enrollment.prepare).not.toHaveBeenCalled();
    expect(feezback.createConsentLink).not.toHaveBeenCalled(); expect(page.cardDialog()).toBeFalse();
  });
  it('resumes the same approved quote after a verified hosted card save', async () => {
    const connect = spyOn<any>(page, 'connect').and.resolveTo();
    await page.choosePlan(5);
    page.onHostedCardRedirect();
    expect(enrollment.prepare).not.toHaveBeenCalled();
    route.snapshot.queryParamMap = convertToParamMap({ resumeCard: '1' });
    enrollment.options.and.resolveTo({ ...options(), hasSavedCard: true });
    await page.ngOnInit();
    expect(enrollment.prepare).toHaveBeenCalledOnceWith(5, 'quote');
    expect(connect).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem('tm.openBankingHostedQuote')).toBeNull();
  });
  it('requests a new approval if the quote changed during hosted card collection', async () => {
    await page.choosePlan(5);
    page.onHostedCardRedirect();
    route.snapshot.queryParamMap = convertToParamMap({ resumeCard: '1' });
    const updated = options();
    updated.plans[0].quote = 'new quote';
    enrollment.options.and.resolveTo({ ...updated, hasSavedCard: true });
    await page.ngOnInit();
    expect(enrollment.prepare).not.toHaveBeenCalled();
    expect(feezback.connectionOptions).not.toHaveBeenCalled();
    expect(page.error()).toContain('לאשר את ההצטרפות');
  });
  it('does not reuse an earlier account’s approval after a hosted card return', async () => {
    await page.choosePlan(5);
    page.onHostedCardRedirect();
    ownerId = 'other-owner';
    route.snapshot.queryParamMap = convertToParamMap({ resumeCard: '1' });
    enrollment.options.and.resolveTo({ ...options(), hasSavedCard: true });
    await page.ngOnInit();
    expect(enrollment.prepare).not.toHaveBeenCalled();
    expect(feezback.connectionOptions).not.toHaveBeenCalled();
  });
  it('does not enter Feezback merely because a replacement card was saved', async () => {
    await page.cardSaved(); expect(feezback.createConsentLink).not.toHaveBeenCalled();
  });
  it('opens existing card collection from the plan CTA and continues only after saved confirmation', async () => {
    const connect = spyOn<any>(page, 'connect').and.resolveTo();
    await page.choosePlan(5);
    expect(page.cardDialog()).toBeTrue();
    expect(enrollment.prepare).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
    await page.cardSaved();
    expect(enrollment.prepare).toHaveBeenCalledOnceWith(5, 'quote');
    expect(connect).toHaveBeenCalledTimes(1);
  });
  it('rejects represented-user enrollment', async () => {
    billing.hasBillingOverride.and.returnValue(true);
    await page.continue(); expect(enrollment.prepare).not.toHaveBeenCalled();
  });
  it('suppresses a concurrent prepare', async () => {
    page.options.set({ ...options(), hasSavedCard: true });
    let finish!: () => void;
    enrollment.prepare.and.returnValue(new Promise<void>(resolve => finish = resolve));
    const first = page.continue(); await page.continue();
    expect(enrollment.prepare).toHaveBeenCalledTimes(1); finish(); await first;
  });
  it('cancels the exact enrollment into a non-banking plan and refreshes billing', async () => {
    page.options.set({ ...options(), enrollment: { eventId: 42, planId: 5, status: 'READY', firstBillingAt: '2099-11-07' } });
    await page.cancel(); expect(enrollment.cancel).toHaveBeenCalledOnceWith(42, 4);
    expect(billing.reloadBillingStateQuietly).toHaveBeenCalled(); expect(router.navigate).toHaveBeenCalled();
  });
  it('keeps preparation failure visible when a card is already saved', async () => {
    page.options.set({ ...options(), hasSavedCard: true });
    enrollment.prepare.and.rejectWith({ error: { message: 'quote changed' } });
    await page.continue(); expect(router.navigateByUrl).not.toHaveBeenCalled();
    expect(page.error()).toContain('לאשר את ההצטרפות'); expect(page.error()).not.toContain('quote changed');
    expect(page.cardDialog()).toBeFalse(); expect(feezback.createConsentLink).not.toHaveBeenCalled();
  });
  it('shows an unchecked choice before redirect for an existing or historical connection', async () => {
    feezback.connectionOptions.and.returnValue(of({ offerSpouse: true }));
    page.spouseConnection.set(true);
    await (page as any).connect();
    expect(page.identityDialog()).toBeTrue(); expect(page.spouseConnection()).toBeFalse();
    expect(feezback.createConsentLink).not.toHaveBeenCalled();
  });
  it('requires terms for the first connection without showing the spouse choice', async () => {
    const redirect = spyOn<any>(page, 'redirectToFeezback').and.resolveTo();
    await (page as any).connect();
    expect(page.identityDialog()).toBeTrue(); expect(page.offerSpouse()).toBeFalse();
    expect(redirect).not.toHaveBeenCalled();
    await acceptTerms();
    expect(redirect).toHaveBeenCalledOnceWith(false); expect(page.identityDialog()).toBeFalse();
  });
  it('uses spouse only when checked and never sends anything on cancellation', async () => {
    const redirect = spyOn<any>(page, 'redirectToFeezback').and.resolveTo();
    feezback.connectionOptions.and.returnValue(of({ offerSpouse: true }));
    await (page as any).connect();
    page.termsChecked.set(true);
    page.identityDialog.set(true); page.spouseConnection.set(true);
    await page.confirmIdentity(); expect(redirect).toHaveBeenCalledWith(true);
    page.identityDialog.set(true); page.spouseConnection.set(false);
    await page.confirmIdentity(); expect(redirect).toHaveBeenCalledWith(false);
    redirect.calls.reset(); page.identityDialog.set(false);
    await page.confirmIdentity(); expect(redirect).not.toHaveBeenCalled();
  });
  it('never redirects when connection options fail', async () => {
    feezback.connectionOptions.and.throwError('offline');
    await expectAsync((page as any).connect()).toBeRejected();
    expect(feezback.createConsentLink).not.toHaveBeenCalled();
    expect(page.error()).toContain('אפשרויות החיבור');
  });
  it('keeps the selected identity and retry available on link failure and suppresses double submission', async () => {
    const redirect = spyOn<any>(page, 'redirectToFeezback').and.rejectWith(new Error('offline'));
    feezback.connectionOptions.and.returnValue(of({ offerSpouse: true }));
    await (page as any).connect();
    page.termsChecked.set(true);
    page.identityDialog.set(true); page.spouseConnection.set(true); await page.confirmIdentity();
    expect(page.identityDialog()).toBeTrue(); expect(router.navigateByUrl).not.toHaveBeenCalled();
    expect(page.spouseConnection()).toBeTrue(); expect(page.error()).toContain('קישור מאובטח');
    page.busy.set(true); await page.confirmIdentity(); expect(redirect).toHaveBeenCalledTimes(1);
    page.busy.set(false); redirect.and.resolveTo(); await page.confirmIdentity();
    expect(redirect).toHaveBeenCalledWith(true); expect(page.identityDialog()).toBeFalse(); expect(page.error()).toBe('');
  });
  it('keeps a connection-options failure visible after confirmed card save', async () => {
    await page.choosePlan(5);
    feezback.connectionOptions.and.returnValue(throwError(() => ({ status: 503, error: 'private response' })));
    page.onCardDialogChange(false); await page.cardSaved();
    expect(router.navigateByUrl).not.toHaveBeenCalled(); expect(page.error()).toContain('אפשרויות החיבור');
    expect(page.error()).toContain('503'); expect(page.error()).not.toContain('private'); expect(page.busy()).toBeFalse();
  });
  it('does not carry acceptance across cancellation and another connection', async () => {
    await (page as any).connect();
    page.termsChecked.set(true);
    await page.cancelConnection();
    expect(page.termsChecked()).toBeFalse();
    await (page as any).connect();
    await page.confirmIdentity();
    expect(feezback.createConsentLink).not.toHaveBeenCalled();
  });
  it('rejects acceptance after the signed-in owner changes', async () => {
    await (page as any).connect();
    page.termsChecked.set(true);
    ownerId = 'another-owner';
    await page.confirmIdentity();
    expect(feezback.createConsentLink).not.toHaveBeenCalled();
    expect(page.termsChecked()).toBeFalse();
  });
  it('discards a pending provider link if the signed-in owner changes', async () => {
    const response = new Subject<{ link: string }>();
    feezback.createConsentLink.and.returnValue(response);
    await (page as any).connect();
    page.termsChecked.set(true);
    const pending = page.confirmIdentity();
    ownerId = 'another-owner';
    response.next({ link: 'https://example.test/unused-provider-link' });
    response.complete();
    await pending;
    expect(page.termsChecked()).toBeFalse();
    expect(page.identityDialog()).toBeTrue();
    expect(page.error()).toContain('קישור מאובטח');
  });
  it('does not open consent or request a link for a missing signed-in owner', async () => {
    ownerId = '';
    await (page as any).connect();
    expect(page.identityDialog()).toBeFalse();
    expect(feezback.connectionOptions).not.toHaveBeenCalled();
    expect(feezback.createConsentLink).not.toHaveBeenCalled();
  });
  it('requires fresh terms after a verified hosted-card return', async () => {
    await page.choosePlan(5);
    page.onHostedCardRedirect();
    route.snapshot.queryParamMap = convertToParamMap({ resumeCard: '1' });
    enrollment.options.and.resolveTo({ ...options(), hasSavedCard: true });
    await page.ngOnInit();
    expect(page.identityDialog()).toBeTrue();
    expect(page.termsChecked()).toBeFalse();
    expect(feezback.createConsentLink).not.toHaveBeenCalled();
    expect(enrollment.prepare).toHaveBeenCalledOnceWith(5, 'quote');
  });

});
