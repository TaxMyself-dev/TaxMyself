import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AgentDomainService } from '../agent-harness/agent-domain.service';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import { ModuleName } from '../enum';
import { DEMO_PROFILES } from '../demo-data/profiles';
import { SetupController } from './setup.controller';
import { AutoClassificationController } from '../auto-classification/auto-classification.controller';
import { OnboardingAiGuard, OnboardingController } from './onboarding.controller';
describe('onboarding admin/demo rollout', () => {
  const user: any = { actorFirebaseId: 'owner', firebaseId: 'owner' };
  it.each(['authorizeOnboarding', 'startOnboarding', 'onboardingResult', 'resetDemo'])('guards onboarding automation handler %s', handler => {
    expect(Reflect.getMetadata(GUARDS_METADATA, AutoClassificationController.prototype[handler])).toEqual([OnboardingAiGuard]);
    expect(Reflect.getMetadata(GUARDS_METADATA, AutoClassificationController.prototype.status)).toBeUndefined();
  });
  function setup(actor: any, ai = true) {
    const findOne = jest.fn().mockResolvedValue(actor);
    const hasModuleAccess = jest.fn().mockResolvedValue(ai);
    const domain = new AgentDomainService({} as any, {} as any, {} as any, { findOne } as any, { hasModuleAccess } as any);
    return { domain, hasModuleAccess };
  }
  it.each([OnboardingController, SetupController])('guards the HTTP controller %p', controller => {
    expect(Reflect.getMetadata(GUARDS_METADATA, controller)).toEqual([FirebaseAuthGuard, OnboardingAiGuard]);
  });
  it.each([
    { role: ['ADMIN'], email: 'admin@example.test' },
    { role: ['REGULAR'], email: DEMO_PROFILES[0].email.toUpperCase() },
  ])('allows eligible owners while preserving AI entitlement: %p', async actor => {
    const { domain, hasModuleAccess } = setup(actor);
    await domain.assertOnboardingAccess(user);
    expect(hasModuleAccess).toHaveBeenCalledWith('owner', ModuleName.AI, false, false);
    hasModuleAccess.mockResolvedValue(false);
    await expect(domain.assertOnboardingAccess(user)).rejects.toThrow('AI module access');
  });
  it.each([
    { role: ['REGULAR'], email: 'customer@example.test' },
    { role: ['ACCOUNTANT'], email: 'accountant@example.test' },
    { role: ['REGULAR'], email: 'demo+not-registered@example.test', isDemo: true },
  ])('rejects ordinary or unregistered demo-looking owners: %p', async actor => {
    const { domain } = setup(actor);
    await expect(domain.assertOnboardingAccess(user)).rejects.toThrow('limited to administrators');
    await expect(domain.assertAiAccess(user)).resolves.toBeUndefined();
  });
  it('allows an ordinary entitled owner in dev and still requires AI access', async () => {
    const { domain, hasModuleAccess } = setup({ role: ['REGULAR'], email: 'customer@example.test' });
    const previous = process.env.DB_DATABASE;
    process.env.DB_DATABASE = 'keepintax-dev';
    try {
      await expect(domain.assertOnboardingAccess(user)).resolves.toBeUndefined();
      hasModuleAccess.mockResolvedValue(false);
      await expect(domain.assertOnboardingAccess(user)).rejects.toThrow('AI module access');
      await expect(domain.assertOnboardingAccess({ ...user, isDelegatedAccess: true }))
        .rejects.toThrow('account owner');
    } finally {
      if (previous === undefined) delete process.env.DB_DATABASE;
      else process.env.DB_DATABASE = previous;
    }
  });
  it.each([
    { isDelegatedAccess: true }, { isAdminImpersonation: true }, { firebaseId: 'represented' },
  ])('never borrows represented-client privileges: %p', async changes => {
    const { domain, hasModuleAccess } = setup({ role: ['ADMIN'] });
    await expect(domain.assertOnboardingAccess({ ...user, ...changes })).rejects.toThrow('account owner');
    expect(hasModuleAccess).not.toHaveBeenCalled();
  });
  it('refuses an unknown actor', async () => {
    await expect(setup(null).domain.assertOnboardingAccess(user)).rejects.toThrow('AI module access');
  });
  it('passes verified request identity and representation flags through the guard', async () => {
    const domain = { assertOnboardingAccess: jest.fn().mockResolvedValue(undefined) };
    await new OnboardingAiGuard(domain as any).canActivate({ switchToHttp: () => ({ getRequest: () => ({
      user: { actorFirebaseId: 'actor', firebaseId: 'represented' }, isAdminImpersonation: true,
    }) }) } as any);
    expect(domain.assertOnboardingAccess).toHaveBeenCalledWith(expect.objectContaining({
      actorFirebaseId: 'actor', firebaseId: 'represented', isAdminImpersonation: true,
    }));
  });
});
