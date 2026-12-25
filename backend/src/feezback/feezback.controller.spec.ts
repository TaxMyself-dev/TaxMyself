import { FeezbackController } from './feezback.controller';
import { OPEN_BANKING_TERMS_VERSION } from './open-banking-terms.service';

describe('Feezback onboarding link', () => {
  let controller: FeezbackController;
  let provider: any;
  let enrollment: any;
  let terms: any;
  const termsAcceptance = { accepted: true, version: OPEN_BANKING_TERMS_VERSION };
  const request: any = { user: { firebaseId: 'owner' } };

  beforeEach(() => {
    provider = {
      refreshUserSources: jest.fn(),
      getUserSyncState: jest.fn().mockResolvedValue(null),
      markConsentInitiated: jest.fn().mockResolvedValue(undefined),
      createConsentLink: jest.fn().mockResolvedValue({ link: 'https://example.test/onboarding' }),
      assertOnboardingIntroductions: jest.fn().mockResolvedValue(undefined),
    };
    enrollment = {
      assertCanConnect: jest.fn().mockResolvedValue(undefined),
      options: jest.fn().mockResolvedValue({ enrollment: { status: 'PREPARE' } }),
    };
    terms = { record: jest.fn().mockResolvedValue(undefined) };
    controller = new FeezbackController(provider, {} as any, {} as any, {} as any, enrollment, undefined, terms);
  });

  it('requires enrollment approval but creates a link without provider discovery', async () => {
    await expect(controller.createConsentLink(request, { termsAcceptance })).resolves.toEqual({ link: 'https://example.test/onboarding' });
    expect(terms.record).toHaveBeenCalledWith('owner', termsAcceptance, false);
    expect(terms.record.mock.invocationCallOrder[0]).toBeLessThan(provider.markConsentInitiated.mock.invocationCallOrder[0]);
    expect(enrollment.assertCanConnect).toHaveBeenCalledWith(expect.objectContaining({ subjectFirebaseId: 'owner' }));
    expect(provider.refreshUserSources).not.toHaveBeenCalled();
    expect(provider.assertOnboardingIntroductions).not.toHaveBeenCalled();
    expect(provider.markConsentInitiated).toHaveBeenCalledWith('owner');
    expect(provider.createConsentLink).toHaveBeenCalledWith('owner');
  });

  it('blocks onboarding before a consent stamp when a business introduction is incomplete', async () => {
    provider.assertOnboardingIntroductions.mockRejectedValue(new Error('Complete each introduction'));
    const onboardingOwner = { user: { firebaseId: 'owner', actorFirebaseId: 'owner' } };
    await expect(controller.createConsentLink(onboardingOwner as any, {
      onboardingAttempt: 'd7857622-314e-481b-9719-e88d811a042d',
      termsAcceptance,
    })).rejects.toThrow('Complete each introduction');
    expect(provider.assertOnboardingIntroductions).toHaveBeenCalledWith('owner');
    expect(provider.markConsentInitiated).not.toHaveBeenCalled();
    expect(provider.createConsentLink).not.toHaveBeenCalled();
  });
  it('does not send a provider request when the saved-card prerequisite fails', async () => {
    enrollment.assertCanConnect.mockRejectedValue(new Error('Card required'));
    await expect(controller.createConsentLink(request, { termsAcceptance })).rejects.toThrow('Card required');
    expect(terms.record).not.toHaveBeenCalled();
    expect(provider.markConsentInitiated).not.toHaveBeenCalled();
    expect(provider.createConsentLink).not.toHaveBeenCalled();
  });
  it('passes explicit spouse selection only after the same enrollment check', async () => {
    await controller.createConsentLink(request, { spouse: true, termsAcceptance });
    expect(terms.record).toHaveBeenCalledWith('owner', termsAcceptance, true);
    expect(enrollment.assertCanConnect).toHaveBeenCalled();
    expect(provider.createConsentLink).toHaveBeenCalledWith('owner', true);
  });
  it('rejects string checkbox values without touching provider state', async () => {
    await expect(controller.createConsentLink(request, { spouse: 'true' } as any)).rejects.toThrow('spouse must be boolean');
    expect(provider.createConsentLink).not.toHaveBeenCalled();
  });
  it('does not stamp or create a link when acceptance cannot be recorded', async () => {
    terms.record.mockRejectedValue(new Error('Acceptance unavailable'));
    await expect(controller.createConsentLink(request, { termsAcceptance })).rejects.toThrow('Acceptance unavailable');
    expect(provider.markConsentInitiated).not.toHaveBeenCalled();
    expect(provider.createConsentLink).not.toHaveBeenCalled();
  });
  it('cannot accept on behalf of another owner even if enrollment permits the call', async () => {
    await expect(controller.createConsentLink({ user: { firebaseId: 'owner', actorFirebaseId: 'delegate' } } as any,
      { termsAcceptance })).rejects.toThrow('Only the account owner');
    expect(terms.record).not.toHaveBeenCalled();
    expect(provider.createConsentLink).not.toHaveBeenCalled();
  });
  it('keeps the recorded acceptance when the subsequent provider call fails', async () => {
    provider.createConsentLink.mockRejectedValue(new Error('Provider unavailable'));
    await expect(controller.createConsentLink(request, { termsAcceptance })).rejects.toThrow('Provider unavailable');
    expect(terms.record).toHaveBeenCalledTimes(1);
  });

});
