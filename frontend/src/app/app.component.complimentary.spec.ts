import { signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { NEVER } from 'rxjs';
import { AiChatService } from './components/ai-chat/ai-chat.service';
import { DocumentRetryMonitor } from './services/document-retry-monitor.service';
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
      { provide: AiChatService, useValue: {} },
      { provide: DocumentRetryMonitor, useValue: {} },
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
      {} as any, { events: NEVER, navigate: jasmine.createSpy() } as any, {} as any, {} as any, {} as any, {} as any,
    ));
    app.currentUrl.set('/my-account');
  });

  it('directs a standard owner to plan selection when the trial ends', () => {
    billing.billingState.set({
      subscription: { status: 'TRIAL', billingAccessMode: 'STANDARD' },
      access: { isPaymentRequired: false },
    } as any);
    expect(app.showBillingDialog()).toBeFalse();
    billing.billingState.set({
      subscription: { status: 'TRIAL_EXPIRED', billingAccessMode: 'STANDARD' },
      access: { isPaymentRequired: true },
    } as any);
    expect(app.showBillingDialog()).toBeTrue();
    expect(app.billingDialogContent().buttonLabel).toBe('בחירת תוכנית');
    app.onBillingDialogAction();
    expect(app.router.navigate).toHaveBeenCalledOnceWith(['/billing/plans']);
  });

  it('keeps an expired owner’s setup route available through the shell', () => {
    billing.billingState.set({
      subscription: { status: 'TRIAL_EXPIRED', billingAccessMode: 'STANDARD' },
      access: { isPaymentRequired: true },
    } as any);
    app.currentUrl.set('/agent/setup?from=home-beta');
    expect(app.showBillingDialog()).toBeFalse();
    app.currentUrl.set('/my-account');
    expect(app.showBillingDialog()).toBeTrue();
    app.currentUrl.set('/agent/setup-other');
    expect(app.showBillingDialog()).toBeTrue();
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
