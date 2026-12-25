import { of } from 'rxjs';
import { OnboardingDemoProviderFence } from './provider-fence';

describe('onboarding synthetic provider egress fence', () => {
  const fence = new OnboardingDemoProviderFence();
  const context = (uid: string, path: string) =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({ user: { firebaseId: uid }, route: { path } }),
      }),
    } as any);
  it.each(['exempt', 'licensed'])(
    'blocks real provider connect for the pinned %s identity',
    (key) => {
      for (const path of [
        '/integrations/google/connect',
        '/integrations/outlook/connect',
        '/feezback/connection-options',
        '/feezback/consent-link',
        '/feezback/pull-source',
        '/transactions/post-consent-sync',
        '/documents/me/ocr-file',
        '/documents/me/process-inbox',
        '/users/me/drive-folder',
        '/shaam/invoices/allocation',
        '/billing/open-banking/enrollment',
        '/inbound-email/me/addresses/:businessNumber',
        '/integrations/google/123/import',
      ]) {
        const next = { handle: jest.fn(() => of(true)) };
        expect(() =>
          fence.intercept(context(`onboarding-demo-${key}-v1`, path), next),
        ).toThrow();
        expect(next.handle).not.toHaveBeenCalled();
      }
    },
  );
  it('preserves the ordinary provider path for other identities', () => {
    const next = { handle: jest.fn(() => of(true)) };
    fence.intercept(
      context('ordinary-demo-named-admin', '/integrations/google/connect'),
      next,
    );
    expect(next.handle).toHaveBeenCalledTimes(1);
  });
  it('allows the separate protected simulation and ordinary read paths', () => {
    for (const path of [
      '/demo-data/onboarding/connections',
      '/integrations/google/status',
      '/transactions',
    ]) {
      const next = { handle: jest.fn(() => of(true)) };
      fence.intercept(context('onboarding-demo-exempt-v1', path), next);
      expect(next.handle).toHaveBeenCalledTimes(1);
    }
  });
});
