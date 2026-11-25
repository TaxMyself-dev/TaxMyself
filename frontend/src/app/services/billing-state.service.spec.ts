import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { BillingStateService } from './billing-state.service';
import { of, Subject } from 'rxjs';

describe('BillingStateService professional-access override', () => {
  let service: BillingStateService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        BillingStateService,
        { provide: HttpClient, useValue: {} },
      ],
    });
    service = TestBed.inject(BillingStateService);
  });

  function setAccessState(isDelegatedAccess: boolean, isAdminImpersonation: boolean): void {
    service.billingState.set({
      isDelegatedAccess,
      isAdminImpersonation,
    } as any);
  }

  it('recognizes complimentary access independently of trial status and clears it on revocation', () => {
    service.billingState.set({ subscription: { status: 'TRIAL_EXPIRED', billingAccessMode: 'COMPLIMENTARY_FULL' } } as any);
    expect(service.isComplimentaryAccess()).toBeTrue();
    expect(service.effectiveStatus()).toBe('TRIAL_EXPIRED');
    expect(service.hasBillingOverride()).toBeFalse();
    service.billingState.set({ subscription: { status: 'TRIAL_EXPIRED', billingAccessMode: 'STANDARD' } } as any);
    expect(service.isComplimentaryAccess()).toBeFalse();
    service.billingState.set(null);
    expect(service.isComplimentaryAccess()).toBeFalse();
  });

  it('recognizes the explicit server-provided admin impersonation state', () => {
    setAccessState(false, true);
    expect(service.isAdminImpersonation()).toBeTrue();
    expect(service.hasBillingOverride()).toBeTrue();
  });

  it('does not bypass billing for a direct expired client', () => {
    setAccessState(false, false);
    expect(service.hasBillingOverride()).toBeFalse();
  });

  it('preserves the existing delegated accountant override', () => {
    setAccessState(true, false);
    expect(service.isDelegatedAccess()).toBeTrue();
    expect(service.hasBillingOverride()).toBeTrue();
  });

  it('keeps existing billing UI mounted while refreshing the returned checkout only', async () => {
    TestBed.resetTestingModule();
    const response = new Subject<any>();
    const get = jasmine.createSpy('get').and.returnValue(response);
    TestBed.configureTestingModule({ providers: [BillingStateService, { provide: HttpClient, useValue: { get } }] });
    const billing = TestBed.inject(BillingStateService);
    expect(billing.hasCheckoutReturnContext()).toBeFalse();
    billing.billingState.set({ subscription: { status: 'TRIAL_EXPIRED' }, billingPaymentResult: { paymentStatus: 'SUCCESS' } } as any);
    billing.setCheckoutReturnContext('lp-current');
    expect(billing.hasCheckoutReturnContext()).toBeTrue();
    expect(billing.billingPaymentResult()).toBeNull();
    const refresh = billing.refreshBillingState();
    expect(billing.isLoading()).toBeFalse();
    expect(get.calls.mostRecent().args[1]).toEqual({ params: { checkoutLowProfileId: 'lp-current' } });
    response.next({ subscription: { status: 'ACTIVE' } });
    response.complete();
    await refresh;
    expect(billing.billingState()?.subscription?.status).toBe('ACTIVE');
    billing.setCheckoutReturnContext(null);
    expect(billing.hasCheckoutReturnContext()).toBeFalse();
  });

  it('prepares overdue debt and refreshes billing state before recovery navigation', async () => {
    TestBed.resetTestingModule();
    const post = jasmine.createSpy('post').and.returnValue(of({ providerCalled: false }));
    const get = jasmine.createSpy('get').and.returnValue(of({
      subscription: { status: 'PAST_DUE' },
      access: { isPaymentRequired: true, paymentBlockReason: 'PAST_DUE' },
    }));
    TestBed.configureTestingModule({
      providers: [BillingStateService, { provide: HttpClient, useValue: { post, get } }],
    });
    const billing = TestBed.inject(BillingStateService);

    await expectAsync(billing.prepareOverdueRecovery()).toBeResolvedTo({ prepared: true });
    expect(post.calls.mostRecent().args[0]).toContain('billing/overdue/prepare');
    expect(get).toHaveBeenCalled();
    expect(billing.billingState()?.subscription?.status).toBe('PAST_DUE');
  });
});
