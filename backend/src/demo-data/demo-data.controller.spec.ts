import { ForbiddenException } from '@nestjs/common';
import { DemoDataController } from './demo-data.controller';

describe('DemoDataController.testReset', () => {
  it.each(['onboarding-demo-licensed-v1','onboarding-demo-exempt-v1','designer','ordinary','admin'])(
    'denies the retired dashboard route for %s without dispatching a reset', async firebaseId => {
      const service = { testReset: jest.fn(), resetOnboardingDemo: jest.fn(), resetProfile: jest.fn() };
      const controller = new DemoDataController(service as any, {} as any);
      await expect(controller.testReset({user:{firebaseId,actorFirebaseId:firebaseId}} as any))
        .rejects.toBeInstanceOf(ForbiddenException);
      expect(service.testReset).not.toHaveBeenCalled();
      expect(service.resetOnboardingDemo).not.toHaveBeenCalled();
      expect(service.resetProfile).not.toHaveBeenCalled();
    });
  it.each(['onboarding-licensed','onboarding-exempt','designer'])('keeps admin reset for %s', async id => {
    const service = {resetProfile:jest.fn().mockResolvedValue({ok:true})};
    const users = {isAdmin:jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)};
    const controller = new DemoDataController(service as any, users as any);
    const request = {user:{firebaseId:'owner',actorFirebaseId:'owner'}} as any;
    await expect(controller.reset(request,id)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.reset(request,id)).resolves.toEqual({ok:true});
    expect(service.resetProfile).toHaveBeenCalledTimes(1);
    expect(service.resetProfile).toHaveBeenCalledWith(id);
  });
});

describe('DemoDataController.billingScenario', () => {
  const request = { user: { firebaseId: 'admin-firebase-id' } } as any;

  it('keeps the scenario admin-only and delegates without provider work', async () => {
    const service = {
      applyBillingQaScenario: jest.fn().mockResolvedValue({
        state: 'DECLINED',
        providerCalled: false,
      }),
    };
    const usersService = { isAdmin: jest.fn().mockResolvedValue(true) };
    const controller = new DemoDataController(service as any, usersService as any);

    await expect(
      controller.billingScenario(request, 'billing-qa', 'DECLINED'),
    ).resolves.toEqual({ state: 'DECLINED', providerCalled: false });
    expect(service.applyBillingQaScenario).toHaveBeenCalledWith(
      'billing-qa',
      'DECLINED',
    );
  });

  it('rejects a non-admin before changing fixture data', async () => {
    const service = { applyBillingQaScenario: jest.fn() };
    const usersService = { isAdmin: jest.fn().mockResolvedValue(false) };
    const controller = new DemoDataController(service as any, usersService as any);

    await expect(
      controller.billingScenario(request, 'billing-qa', 'PAST_DUE'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.applyBillingQaScenario).not.toHaveBeenCalled();
  });
});

describe('DemoDataController.onboardingLogin', () => {
  const user = { firebaseId: 'admin-id', actorFirebaseId: 'admin-id' };
  const service = { createOnboardingOwnerLogin: jest.fn().mockResolvedValue({ token: 'test-token' }) };
  const users = { isAdmin: jest.fn() };
  const controller = new DemoDataController(service as any, users as any);

  beforeEach(() => {
    jest.clearAllMocks();
    users.isAdmin.mockResolvedValue(true);
  });

  it('issues a demo login for a self-authenticated administrator', async () => {
    await expect(controller.onboardingLogin({ user } as any, 'onboarding-exempt')).resolves.toEqual({ token: 'test-token' });
    expect(service.createOnboardingOwnerLogin).toHaveBeenCalledWith('onboarding-exempt');
  });

  it.each([
    { user, isAdminImpersonation: true },
    { user, isDelegatedAccess: true },
    { user: { ...user, actorFirebaseId: 'another-admin' } },
  ])('rejects view-as and delegated callers', async (request) => {
    await expect(controller.onboardingLogin(request as any, 'onboarding-licensed')).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.createOnboardingOwnerLogin).not.toHaveBeenCalled();
  });

  it('rejects a self-authenticated non-admin', async () => {
    users.isAdmin.mockResolvedValue(false);
    await expect(controller.onboardingLogin({ user } as any, 'onboarding-exempt')).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.createOnboardingOwnerLogin).not.toHaveBeenCalled();
  });
});
