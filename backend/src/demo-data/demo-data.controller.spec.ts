import { ForbiddenException } from '@nestjs/common';
import { DemoDataController } from './demo-data.controller';
import { DESIGNER_SANDBOX_PROFILE } from './profiles/designer-sandbox.profile';

describe('DemoDataController.testReset', () => {
  const firebaseId = 'designer-firebase-id';
  let service: { testReset: jest.Mock; resetOnboardingDemo: jest.Mock };
  let usersService: { findByFirebaseId: jest.Mock };
  let controller: DemoDataController;

  beforeEach(() => {
    service = {
      testReset: jest.fn().mockResolvedValue({ filesDeleted: 0 }),
      resetOnboardingDemo: jest.fn().mockResolvedValue({ restartOnboarding: true }),
    };
    usersService = { findByFirebaseId: jest.fn() };
    controller = new DemoDataController(service as any, usersService as any);
  });

  const request = { user: { firebaseId } } as any;

  it('allows only the explicitly capable designer profile', async () => {
    usersService.findByFirebaseId.mockResolvedValue({ email: DESIGNER_SANDBOX_PROFILE.email });
    await expect(controller.testReset(request)).resolves.toEqual({ filesDeleted: 0 });
    expect(service.testReset).toHaveBeenCalledWith(firebaseId);
  });

  it('dispatches onboarding demo reset only for its pinned DEV identity', async () => {
    const previous = { enabled: process.env.ONBOARDING_DEMO_ENABLED, db: process.env.DB_DATABASE };
    process.env.ONBOARDING_DEMO_ENABLED = 'true';
    process.env.DB_DATABASE = 'keepintax-dev';
    const ownRequest = { user: { firebaseId: 'onboarding-demo-exempt-v1', actorFirebaseId: 'onboarding-demo-exempt-v1' } } as any;
    const identity = { firebaseId: ownRequest.user.firebaseId, email: 'demo+onboarding-exempt@keepintax.local', id: '999410012' };
    try {
      usersService.findByFirebaseId.mockResolvedValue(identity);
      await expect(controller.testReset(ownRequest)).resolves.toEqual({ restartOnboarding: true });
      expect(service.resetOnboardingDemo).toHaveBeenCalledWith(ownRequest);
      expect(service.testReset).not.toHaveBeenCalled();

      usersService.findByFirebaseId.mockResolvedValue({ ...identity, firebaseId: 'another-account' });
      await expect(controller.testReset(request)).rejects.toBeInstanceOf(ForbiddenException);

      usersService.findByFirebaseId.mockResolvedValue(identity);
      process.env.DB_DATABASE = 'keepintax-prod';
      await expect(controller.testReset(ownRequest)).rejects.toBeInstanceOf(ForbiddenException);
      expect(service.resetOnboardingDemo).toHaveBeenCalledTimes(1);
    } finally {
      if (previous.enabled === undefined) delete process.env.ONBOARDING_DEMO_ENABLED;
      else process.env.ONBOARDING_DEMO_ENABLED = previous.enabled;
      if (previous.db === undefined) delete process.env.DB_DATABASE;
      else process.env.DB_DATABASE = previous.db;
    }
  });

  it('rejects another registered demo profile', async () => {
    usersService.findByFirebaseId.mockResolvedValue({ email: 'demo+ocr-test@taxmyself.local' });
    await expect(controller.testReset(request)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.testReset).not.toHaveBeenCalled();
  });

  it('rejects a regular user and a missing auth context', async () => {
    usersService.findByFirebaseId.mockResolvedValue({ email: 'customer@example.com' });
    await expect(controller.testReset(request)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.testReset({} as any)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.testReset).not.toHaveBeenCalled();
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
