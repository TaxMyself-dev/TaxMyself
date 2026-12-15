import { FeezbackController } from './feezback.controller';

describe('Feezback onboarding link', () => {
  let controller: FeezbackController;
  let provider: any;
  let enrollment: any;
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
    controller = new FeezbackController(provider, {} as any, {} as any, {} as any, enrollment);
  });

  it('requires enrollment approval but creates a link without provider discovery', async () => {
    await expect(controller.createConsentLink(request)).resolves.toEqual({ link: 'https://example.test/onboarding' });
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
    })).rejects.toThrow('Complete each introduction');
    expect(provider.assertOnboardingIntroductions).toHaveBeenCalledWith('owner');
    expect(provider.markConsentInitiated).not.toHaveBeenCalled();
    expect(provider.createConsentLink).not.toHaveBeenCalled();
  });
  it('does not send a provider request when the saved-card prerequisite fails', async () => {
    enrollment.assertCanConnect.mockRejectedValue(new Error('Card required'));
    await expect(controller.createConsentLink(request)).rejects.toThrow('Card required');
    expect(provider.markConsentInitiated).not.toHaveBeenCalled();
    expect(provider.createConsentLink).not.toHaveBeenCalled();
  });
  it('passes explicit spouse selection only after the same enrollment check', async () => {
    await controller.createConsentLink(request, { spouse: true });
    expect(enrollment.assertCanConnect).toHaveBeenCalled();
    expect(provider.createConsentLink).toHaveBeenCalledWith('owner', true);
  });
  it('rejects string checkbox values without touching provider state', async () => {
    await expect(controller.createConsentLink(request, { spouse: 'true' } as any)).rejects.toThrow('spouse must be boolean');
    expect(provider.createConsentLink).not.toHaveBeenCalled();
  });

});
