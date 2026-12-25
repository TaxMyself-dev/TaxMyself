import { of } from 'rxjs';
import { FeezbackService } from './feezback.service';
import { OPEN_BANKING_TERMS_VERSION } from './open-banking-terms';

describe('Feezback explicit terms request', () => {
  it('never fabricates acceptance for callers that omit it', () => {
    const post = jasmine.createSpy().and.returnValue(of({}));
    const service = new FeezbackService({ post } as any);
    service.createConsentLink();
    expect(post.calls.mostRecent().args[1]).toEqual({});
  });
  it('carries the explicit current version alongside the selected connection context', () => {
    const post = jasmine.createSpy().and.returnValue(of({}));
    const service = new FeezbackService({ post } as any);
    const termsAcceptance = { accepted: true as const, version: OPEN_BANKING_TERMS_VERSION };
    service.createConsentLink(true, 'setup-attempt', termsAcceptance);
    expect(post.calls.mostRecent().args[1]).toEqual({ spouse: true, onboardingAttempt: 'setup-attempt', termsAcceptance });
  });
});
