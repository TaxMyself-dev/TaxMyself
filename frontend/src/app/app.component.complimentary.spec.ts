import { signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { NEVER } from 'rxjs';
import { AppComponent } from './app.component';
import { BillingStateService } from './services/billing-state.service';
import { GenericService } from './services/generic.service';
import { AccessService } from './services/access.service';
import { AppRefreshService } from './services/pwa/app-refresh.service';
import { NetworkStatusService } from './services/pwa/network-status.service';
import { StartupService } from './services/startup.service';
import { MyAgentService } from './components/my-agent/my-agent.service';

describe('Complimentary billing access in the app shell', () => {
  let app: any;
  let billing: BillingStateService;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [
      BillingStateService,
      { provide: HttpClient, useValue: {} },
      { provide: MyAgentService, useValue: { context: () => null } },
      { provide: GenericService, useValue: { businesses: signal([]) } },
      { provide: AccessService, useValue: { getFeatureState: () => ({ visible: true }) } },
      { provide: NetworkStatusService, useValue: { reconnectedAt: signal(0) } },
      { provide: AppRefreshService, useValue: { refreshSharedState: jasmine.createSpy() } },
      { provide: StartupService, useValue: { releaseStartupLoader: jasmine.createSpy() } },
    ] });
    billing = TestBed.inject(BillingStateService);
    app = TestBed.runInInjectionContext(() => new AppComponent(
      {} as any, { events: NEVER } as any, {} as any, {} as any, {} as any, {} as any,
    ));
    app.currentUrl.set('/my-account');
  });

  for (const status of ['TRIAL_EXPIRED', 'PAST_DUE', 'CANCELED']) {
    it(`does not show the payment dialog for complimentary access with ${status}`, () => {
      billing.billingState.set({
        subscription: { status, billingAccessMode: 'COMPLIMENTARY_FULL' },
        access: { isPaymentRequired: false },
      } as any);
      expect(app.showBillingDialog()).toBeFalse();
    });
  }

  it('shows the expired trial dialog again when complimentary access is revoked', () => {
    billing.billingState.set({
      subscription: { status: 'TRIAL_EXPIRED', billingAccessMode: 'COMPLIMENTARY_FULL' },
      access: { isPaymentRequired: false },
    } as any);
    expect(app.showBillingDialog()).toBeFalse();
    billing.billingState.set({
      subscription: { status: 'TRIAL_EXPIRED', billingAccessMode: 'STANDARD' },
      access: { isPaymentRequired: true },
    } as any);
    expect(app.showBillingDialog()).toBeTrue();
  });

  it('keeps missing subscriptions blocked', () => {
    billing.billingState.set({ status: 'SUBSCRIPTION_MISSING' } as any);
    expect(app.showBillingDialog()).toBeTrue();
  });
});
