/**
 * Unit test: BillingService.getMyBillingState — professional-access overrides.
 *
 * Confirms GET /billing/me's own response reflects the delegated-access
 * module-access override (not just the SubscriptionGuard authorization
 * path), and that a client's own direct (non-delegated) access is passed
 * through unaffected. resolveModulesAccess itself is mocked here — its
 * override logic is covered by subscription-access.service.spec.ts; this
 * test only verifies BillingService correctly forwards the flag end-to-end.
 */
import { BillingAccessMode, BillingAttemptStatus, SubscriptionStatus } from '../enums/billing.enums';
import { BillingService } from './billing.service';
import { CardcomApiError } from './cardcom.service';
import { ModuleName } from 'src/enum';

describe('BillingService.getMyBillingState — professional-access overrides', () => {
  let service: BillingService;
  let subscriptionRepo: { findOne: jest.Mock; manager: any };
  let subscriptionAccessService: { resolveModulesAccess: jest.Mock; isTrialActive: jest.Mock; isPaymentRequired: jest.Mock; paymentBlockReason: jest.Mock; gracePeriodActive: jest.Mock };
  let pricingService: { resolveUserBillingBusinessType: jest.Mock; resolveSubscriptionDiscount: jest.Mock };
  let billingEventService: { findLatestPaymentResultEvent: jest.Mock; findLatestPaymentMethodUpdateResultEvent: jest.Mock };

  const SUBSCRIPTION = {
    id: 1,
    firebaseId: 'client-1',
    planId: null,
    paymentMethodId: null,
    status: SubscriptionStatus.TRIAL_EXPIRED,
    trialStart: null,
    trialEnd: null,
    currentPeriodStart: null,
    currentPeriodEnd: null,
    nextBillingDate: null,
    gracePeriodEndsAt: null,
    canceledAt: null,
    createdAt: new Date(),
  };

  beforeEach(() => {
    const attemptQuery = {
      innerJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    subscriptionRepo = {
      findOne: jest.fn().mockResolvedValue({ ...SUBSCRIPTION }),
      manager: {
        getRepository: jest.fn().mockReturnValue({
          createQueryBuilder: jest.fn().mockReturnValue(attemptQuery),
        }),
      },
    };
    subscriptionAccessService = {
      resolveModulesAccess: jest.fn().mockReturnValue(['EXPENSES', 'ACCOUNTANT']),
      isTrialActive: jest.fn().mockReturnValue(false),
      isPaymentRequired: jest.fn().mockReturnValue(true),
      paymentBlockReason: jest.fn().mockReturnValue('TRIAL_EXPIRED'),
      gracePeriodActive: jest.fn().mockReturnValue(false),
    };
    pricingService = {
      resolveUserBillingBusinessType: jest.fn().mockResolvedValue('EXEMPT'),
      resolveSubscriptionDiscount: jest.fn().mockReturnValue(null),
    };
    billingEventService = {
      findLatestPaymentResultEvent: jest.fn().mockResolvedValue(null),
      findLatestPaymentMethodUpdateResultEvent: jest.fn().mockResolvedValue(null),
    };
    const webhookLogRepo = { findOne: jest.fn().mockResolvedValue(null) };
    const paymentMethodRepo = { findOne: jest.fn().mockResolvedValue(null) };
    const planRepo = { findOne: jest.fn().mockResolvedValue(null) };
    const userRepo = {};

    service = new BillingService(
      planRepo as any,
      subscriptionRepo as any,
      paymentMethodRepo as any,
      webhookLogRepo as any,
      userRepo as any,
      pricingService as any,
      billingEventService as any,
      {} as any, // billingReceiptService — unused by getMyBillingState
      {} as any, // billingIssuerConfigService — unused by getMyBillingState
      subscriptionAccessService as any,
      {} as any, // cardcomService — unused by getMyBillingState
      {} as any, // documentsService — unused by getMyBillingState
      {} as any, // cardcomWebhookService — unused by getMyBillingState
    );
  });

  it('direct (non-delegated) access: resolveModulesAccess called with isDelegatedAccess=false', async () => {
    await service.getMyBillingState('client-1');
    expect(subscriptionAccessService.resolveModulesAccess).toHaveBeenCalledWith(
      expect.objectContaining({ firebaseId: 'client-1' }),
      null,
      false,
      false,
    );
  });
  it('reports an expired scheduled cancellation as CANCELED even before the renewal sweep', async () => {
    subscriptionRepo.findOne.mockResolvedValue({ ...SUBSCRIPTION, status: SubscriptionStatus.ACTIVE,
      canceledAt: new Date('2000-01-01'), currentPeriodEnd: new Date('2000-01-01') });
    const result = await service.getMyBillingState('client-1');
    expect(result.subscription.status).toBe(SubscriptionStatus.CANCELED);
  });

  it('explicit isDelegatedAccess=false behaves identically to the default', async () => {
    await service.getMyBillingState('client-1', false);
    expect(subscriptionAccessService.resolveModulesAccess).toHaveBeenCalledWith(
      expect.objectContaining({ firebaseId: 'client-1' }),
      null,
      false,
      false,
    );
  });

  it('delegated access: resolveModulesAccess called with isDelegatedAccess=true', async () => {
    await service.getMyBillingState('client-1', true);
    expect(subscriptionAccessService.resolveModulesAccess).toHaveBeenCalledWith(
      expect.objectContaining({ firebaseId: 'client-1' }),
      null,
      true,
      false,
    );
  });

  it('admin impersonation forwards its distinct override to module resolution', async () => {
    await service.getMyBillingState('client-1', false, true);
    expect(subscriptionAccessService.resolveModulesAccess).toHaveBeenCalledWith(
      expect.objectContaining({ firebaseId: 'client-1' }),
      null,
      false,
      true,
    );
  });

  it('the response access.modulesAccess reflects whatever resolveModulesAccess returned', async () => {
    subscriptionAccessService.resolveModulesAccess.mockReturnValue(['EXPENSES', 'ACCOUNTANT']);
    const result = await service.getMyBillingState('client-1', true);
    expect(result.access.modulesAccess).toEqual(['EXPENSES', 'ACCOUNTANT']);
  });

  it('no subscription row (SUBSCRIPTION_MISSING), non-delegated: short-circuits before resolveModulesAccess with no module access', async () => {
    subscriptionRepo.findOne.mockResolvedValue(null);
    const result = await service.getMyBillingState('client-1', false);
    expect(result.hasSubscription).toBe(false);
    expect(result.access.modulesAccess).toEqual([]);
    expect(result.isDelegatedAccess).toBe(false);
    expect(result.isAdminImpersonation).toBe(false);
    expect(subscriptionAccessService.resolveModulesAccess).not.toHaveBeenCalled();
  });

  it('no subscription row (SUBSCRIPTION_MISSING), delegated: still short-circuits before resolveModulesAccess, but grants every module directly', async () => {
    subscriptionRepo.findOne.mockResolvedValue(null);
    const result = await service.getMyBillingState('client-1', true);
    expect(result.hasSubscription).toBe(false);
    expect([...result.access.modulesAccess].sort()).toEqual(Object.values(ModuleName).sort());
    expect(result.isDelegatedAccess).toBe(true);
    expect(result.isAdminImpersonation).toBe(false);
    expect(subscriptionAccessService.resolveModulesAccess).not.toHaveBeenCalled();
  });

  it('no subscription row, admin impersonation: grants every module without creating or extending a subscription', async () => {
    subscriptionRepo.findOne.mockResolvedValue(null);
    const result = await service.getMyBillingState('client-1', false, true);
    expect(result.hasSubscription).toBe(false);
    expect([...result.access.modulesAccess].sort()).toEqual(Object.values(ModuleName).sort());
    expect(result.isDelegatedAccess).toBe(false);
    expect(result.isAdminImpersonation).toBe(true);
    expect(subscriptionAccessService.resolveModulesAccess).not.toHaveBeenCalled();
  });

  it('normal (subscription exists) response surfaces isDelegatedAccess passed through', async () => {
    const directResult = await service.getMyBillingState('client-1', false);
    expect(directResult.isDelegatedAccess).toBe(false);
    expect(directResult.isAdminImpersonation).toBe(false);

    const delegatedResult = await service.getMyBillingState('client-1', true);
    expect(delegatedResult.isDelegatedAccess).toBe(true);
    expect(delegatedResult.isAdminImpersonation).toBe(false);

    const adminResult = await service.getMyBillingState('client-1', false, true);
    expect(adminResult.isDelegatedAccess).toBe(false);
    expect(adminResult.isAdminImpersonation).toBe(true);
  });

  it('module enforcement blocks a direct client with no subscription but permits admin impersonation', async () => {
    subscriptionRepo.findOne.mockResolvedValue(null);

    await expect(
      service.hasModuleAccess('client-1', ModuleName.EXPENSES, false, false),
    ).resolves.toBe(false);
    await expect(
      service.hasModuleAccess('client-1', ModuleName.EXPENSES, false, true),
    ).resolves.toBe(true);
  });

  it('module enforcement preserves delegated access when the client has no subscription', async () => {
    subscriptionRepo.findOne.mockResolvedValue(null);
    await expect(
      service.hasModuleAccess('client-1', ModuleName.EXPENSES, true, false),
    ).resolves.toBe(true);
  });
});

describe('BillingService.getPlans — exclusivity for non-public assigned plans', () => {
  let service: BillingService;
  let planRepo: { find: jest.Mock; findOne: jest.Mock };
  let subscriptionRepo: { findOne: jest.Mock };
  let userRepo: { findOne: jest.Mock };
  let pricingService: { resolveUserBillingBusinessType: jest.Mock; resolveMonthlyPrice: jest.Mock };

  const PUBLIC_PLANS = [
    { id: 1, slug: 'consumer-basic', displayOrder: 0, isPublic: true },
    { id: 2, slug: 'consumer-plus', displayOrder: 1, isPublic: true },
  ];
  const REFERRAL_BASIC = { id: 99, slug: 'referral-basic', displayOrder: 100, isPublic: false, isActive: true };
  const REFERRAL_OPEN_BANKING = { id: 100, slug: 'referral-open-banking', displayOrder: 101, isPublic: false, isActive: true };
  const ALL_PLANS = [...PUBLIC_PLANS, REFERRAL_BASIC, REFERRAL_OPEN_BANKING];

  beforeEach(() => {
    planRepo = {
      find: jest.fn().mockImplementation(({ where }) => Promise.resolve(ALL_PLANS.filter(p => p.isPublic === where.isPublic))),
      findOne: jest.fn().mockImplementation(({ where }: { where: { id?: number; slug?: string } }) => {
        const match = where.id != null
          ? ALL_PLANS.find(p => p.id === where.id)
          : ALL_PLANS.find(p => p.slug === where.slug);
        return Promise.resolve(match ? { ...match } : null);
      }),
    };
    subscriptionRepo = { findOne: jest.fn().mockResolvedValue(null) };
    userRepo = { findOne: jest.fn().mockResolvedValue({ hasOpenBanking: false }) };
    pricingService = {
      resolveUserBillingBusinessType: jest.fn().mockResolvedValue('EXEMPT'),
      resolveMonthlyPrice: jest.fn().mockReturnValue({ baseAmountAgorot: 0 }),
    };

    service = new BillingService(
      planRepo as any,
      subscriptionRepo as any,
      {} as any, // paymentMethodRepo — unused by getPlans
      {} as any, // webhookLogRepo — unused by getPlans
      userRepo as any,
      pricingService as any,
      {} as any, // billingEventService — unused by getPlans
      {} as any, // billingReceiptService — unused by getPlans
      {} as any, // billingIssuerConfigService — unused by getPlans
      {} as any, // subscriptionAccessService — unused by getPlans
      {} as any, // cardcomService — unused by getPlans
      {} as any, // documentsService — unused by getPlans
      {} as any, // cardcomWebhookService — unused by getPlans
    );
  });

  it('user with no subscription row sees the public catalog; never looks up a current plan', async () => {
    const result = await service.getPlans('client-1');
    expect(result.map(p => p.slug)).toEqual(['consumer-basic', 'consumer-plus']);
    expect(planRepo.findOne).not.toHaveBeenCalled();
    expect(userRepo.findOne).not.toHaveBeenCalled();
  });

  it('user whose plan is already public sees the public catalog', async () => {
    subscriptionRepo.findOne.mockResolvedValue({ planId: 1 }); // consumer-basic, already public
    const result = await service.getPlans('client-1');
    expect(result.map(p => p.slug)).toEqual(['consumer-basic', 'consumer-plus']);
    expect(planRepo.findOne).not.toHaveBeenCalled();
    expect(userRepo.findOne).not.toHaveBeenCalled();
  });

  it.each([false, true])('shows both referral plans with hasOpenBanking=%s', async hasOpenBanking => {
    subscriptionRepo.findOne.mockResolvedValue({ planId: null, billingCatalog: 'REFERRAL' });
    userRepo.findOne.mockResolvedValue({ hasOpenBanking });
    expect((await service.getPlans('client-1')).map(p => p.slug)).toEqual(['referral-basic', 'referral-open-banking']);
    expect(userRepo.findOne).not.toHaveBeenCalled();
    expect(planRepo.find).toHaveBeenCalledWith({ where: { isActive: true, isPublic: false }, order: { displayOrder: 'ASC' } });
  });
  it('offers basic to banking subscribers for downgrade', async () => {
    subscriptionRepo.findOne.mockResolvedValue({ planId: 100, billingCatalog: 'REFERRAL' });
    expect((await service.getPlans('client-1')).map(p => p.slug)).toEqual(['referral-basic', 'referral-open-banking']);
  });
  it('keeps the referral catalog when the assigned plan is inactive', async () => {
    subscriptionRepo.findOne.mockResolvedValue({ planId: 99, billingCatalog: 'REFERRAL' });
    planRepo.findOne.mockResolvedValue({ ...REFERRAL_BASIC, isActive: false });
    planRepo.find.mockResolvedValue([REFERRAL_OPEN_BANKING]);
    expect((await service.getPlans('client-1')).map(p => p.slug)).toEqual(['referral-open-banking']);
  });
  it('excludes unrelated private plans', async () => {
    subscriptionRepo.findOne.mockResolvedValue({ planId: 99, billingCatalog: 'REFERRAL' });
    planRepo.find.mockResolvedValue([REFERRAL_BASIC, REFERRAL_OPEN_BANKING, { id: 200, slug: 'custom-private', isPublic: false }]);
    expect((await service.getPlans('client-1')).map(p => p.slug)).toEqual(['referral-basic', 'referral-open-banking']);
  });

});

describe('BillingService.createCheckout — catalog selection', () => {
  let service: BillingService;
  let planRepo: { findOne: jest.Mock };
  let subscriptionRepo: { findOne: jest.Mock; save: jest.Mock; update: jest.Mock };
  let userRepo: { findOne: jest.Mock };
  let pricingService: { calculateCheckoutPrice: jest.Mock };
  let billingEventService: { getUnresolvedReceiptFailure: jest.Mock; logEvent: jest.Mock };
  let cardcomService: { createLowProfileCheckout: jest.Mock };

  const SUBSCRIPTION = {
    id: 500,
    firebaseId: 'client-1',
    planId: 99,
    billingCatalog: 'REFERRAL',
    billingAccessMode: BillingAccessMode.STANDARD,
  };
  const OWNER_ACTOR = { actorFirebaseId: 'client-1', subjectFirebaseId: 'client-1' };
  const PUBLIC_PLAN = { id: 1, slug: 'consumer-basic', name: 'בקטנה', isPublic: true, isActive: true };
  const REFERRAL_BASIC = { id: 99, slug: 'referral-basic', name: 'הפניית רואה חשבון — בסיסי', isPublic: false, isActive: true };
  const REFERRAL_OPEN_BANKING = { id: 100, slug: 'referral-open-banking', name: 'הפניית רואה חשבון — כולל חיבור בנקאי פתוח', isPublic: false, isActive: true };
  const ALL_PLANS = [PUBLIC_PLAN, REFERRAL_BASIC, REFERRAL_OPEN_BANKING];
  const PRICING = { finalAmountAgorot: 5900, currency: 'ILS', amountBeforeVatAgorot: 5000, vatAmountAgorot: 900, billingBusinessType: 'EXEMPT', explanation: 'x' };

  beforeEach(() => {
    planRepo = {
      findOne: jest.fn().mockImplementation(({ where }: { where: { id?: number; slug?: string } }) => {
        const match = where.id != null
          ? ALL_PLANS.find(p => p.id === where.id)
          : ALL_PLANS.find(p => p.slug === where.slug);
        return Promise.resolve(match ? { ...match } : null);
      }),
    };
    subscriptionRepo = {
      findOne: jest.fn().mockResolvedValue({ ...SUBSCRIPTION }),
      save: jest.fn().mockImplementation(s => Promise.resolve(s)),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    userRepo = { findOne: jest.fn().mockResolvedValue({ hasOpenBanking: false, email: 'a@b.com', fName: 'A', lName: 'B', phone: '050' }) };
    pricingService = { calculateCheckoutPrice: jest.fn().mockResolvedValue({ ...PRICING }) };
    billingEventService = {
      getUnresolvedReceiptFailure: jest.fn().mockResolvedValue(null),
      logEvent: jest.fn().mockResolvedValue(undefined),
    };
    cardcomService = {
      createLowProfileCheckout: jest.fn().mockResolvedValue({
        lowProfileId: 'lp-1', paymentUrl: 'https://cardcom.example/pay', rawResponse: {},
      }),
    };

    service = new BillingService(
      planRepo as any,
      subscriptionRepo as any,
      {} as any, // paymentMethodRepo — unused by createCheckout
      {} as any, // webhookLogRepo — unused by createCheckout
      userRepo as any,
      pricingService as any,
      billingEventService as any,
      {} as any, // billingReceiptService — unused by createCheckout
      {} as any, // billingIssuerConfigService — unused by createCheckout
      {} as any, // subscriptionAccessService — unused by createCheckout
      cardcomService as any,
      {} as any, // documentsService — unused by createCheckout
      {} as any, // cardcomWebhookService — unused by createCheckout
    );
  });

  it.each([[99, true], [100, false]])('honors plan %s with hasOpenBanking=%s', async (planId, hasOpenBanking) => {
    userRepo.findOne.mockResolvedValue({ hasOpenBanking, email: 'a@b.com' });
    await service.createCheckout(OWNER_ACTOR, { planId } as any);
    expect(pricingService.calculateCheckoutPrice).toHaveBeenCalledWith('client-1', planId);
    expect(subscriptionRepo.update).not.toHaveBeenCalled();
    const value = JSON.parse(cardcomService.createLowProfileCheckout.mock.calls[0][0].returnValue);
    expect(value.planId).toBe(planId);
  });
  it('allows public checkout for a public subscriber', async () => {
    subscriptionRepo.findOne.mockResolvedValue({ ...SUBSCRIPTION, planId: 1, billingCatalog: 'PUBLIC' });
    await service.createCheckout(OWNER_ACTOR, { planId: 1 } as any);
    expect(pricingService.calculateCheckoutPrice).toHaveBeenCalledWith('client-1', 1);
  });
  it.each([[1, 99], [99, 1]])('rejects switching catalogs from %s to %s', async (currentId, targetId) => {
    subscriptionRepo.findOne.mockResolvedValue({ ...SUBSCRIPTION, planId: currentId, billingCatalog: currentId === 99 ? 'REFERRAL' : 'PUBLIC' });
    await expect(service.createCheckout(OWNER_ACTOR, { planId: targetId } as any)).rejects.toThrow('התוכנית אינה זמינה במסלול שלך.');
    expect(pricingService.calculateCheckoutPrice).not.toHaveBeenCalled();
    expect(cardcomService.createLowProfileCheckout).not.toHaveBeenCalled();
  });
  it('complimentary full access cannot start a charge flow', async () => {
    subscriptionRepo.findOne.mockResolvedValue({
      ...SUBSCRIPTION,
      billingAccessMode: BillingAccessMode.COMPLIMENTARY_FULL,
    });

    await expect(service.createCheckout(OWNER_ACTOR, { planId: 1 } as any))
      .rejects.toThrow('full access without payment');

    expect(pricingService.calculateCheckoutPrice).not.toHaveBeenCalled();
    expect(cardcomService.createLowProfileCheckout).not.toHaveBeenCalled();
  });


});

/**
 * Unit tests: owner-only enforcement for money/state-changing billing
 * mutations (KT-038 Task 2). Closes the bypass where FirebaseAuthGuard
 * rewrites request.user.firebaseId to the selected client's id during
 * accountant delegation or admin impersonation, and a mutation handler
 * compared that rewritten id to itself instead of checking the real actor
 * (request.user.actorFirebaseId, never rewritten).
 */
describe('BillingService — owner-mutation authorization', () => {
  const OWNER = { actorFirebaseId: 'client-1', subjectFirebaseId: 'client-1' };
  const DELEGATED_ACCOUNTANT = {
    actorFirebaseId: 'accountant-1',
    subjectFirebaseId: 'client-1',
    isDelegatedAccess: true,
  };
  const ADMIN_IMPERSONATION = {
    actorFirebaseId: 'admin-1',
    subjectFirebaseId: 'client-1',
    isAdminImpersonation: true,
  };
  // The exact original bug: both slots carry the SAME (rewritten) id, so a
  // naive actor === subject equality check always passed even though the
  // real caller is a delegated agent, not the owner.
  const REWRITTEN_ID_IN_BOTH_SLOTS = {
    actorFirebaseId: 'client-1',
    subjectFirebaseId: 'client-1',
    isDelegatedAccess: true,
  };
  const OWNER_ONLY_MESSAGE =
    'Billing mutations may only be performed by the subscription owner';

  function makeService(overrides: Record<string, any> = {}) {
    const subscriptionRepo = overrides.subscriptionRepo ?? {
      findOne: jest.fn(),
      save: jest.fn(),
    };
    const planRepo = overrides.planRepo ?? { findOne: jest.fn() };
    const userRepo = overrides.userRepo ?? {
      findOne: jest.fn().mockResolvedValue(null),
    };
    const pricingService = overrides.pricingService ?? {
      calculateCheckoutPrice: jest.fn(),
    };
    const billingEventService = overrides.billingEventService ?? {
      getUnresolvedReceiptFailure: jest.fn(),
      logEvent: jest.fn(),
    };
    const cardcomService = overrides.cardcomService ?? {
      createLowProfileCheckout: jest.fn(),
    };
    const billingLifecycleService = overrides.billingLifecycleService ?? {
      inspectPeriod: jest.fn().mockResolvedValue(null),
      openPastDueRecovery: jest.fn(),
      openInitialPurchase: jest.fn().mockResolvedValue({ created: true, attempt: { id: 81, status: 'CREATED' } }),
      openUpgrade: jest.fn().mockResolvedValue({ created: true, attempt: { id: 82, status: 'CREATED' } }),
      recordHostedLowProfileId: jest.fn().mockResolvedValue({
        recorded: true,
      }),
      recordHostedCheckout: jest.fn().mockResolvedValue({
        recorded: true,
      }),
      inspectHostedCheckout: jest.fn(),
      recordHostedCreationFailure: jest.fn().mockResolvedValue(undefined),
    };
    const planChangeService = {
      preview: jest.fn().mockResolvedValue({ policy: 'PRORATED_V1', action: 'UPGRADE', targetPlanId: 1,
        sourcePlanId: 2, sourcePeriodStart: '2026-09-01T00:00:00Z', sourcePeriodEnd: '2026-10-01T00:00:00Z',
        finalAmountAgorot: 11800, amountBeforeVatAgorot: 10000, vatAmountAgorot: 1800, currency: 'ILS',
        quotedAt: '2026-09-15T00:00:00Z', planChangeQuote: 'a'.repeat(64) }),
      applyLocal: jest.fn().mockResolvedValue({ status: 'SCHEDULED', effectiveAt: '2026-10-01T00:00:00Z' }),
    };
    const service = new BillingService(
      planRepo as any,
      subscriptionRepo as any,
      {} as any, // paymentMethodRepo — unused
      {} as any, // webhookLogRepo — unused
      userRepo as any,
      pricingService as any,
      billingEventService as any,
      {} as any, // billingReceiptService — unused
      {} as any, // billingIssuerConfigService — unused
      {} as any, // subscriptionAccessService — unused
      cardcomService as any,
      {} as any, // documentsService — unused
      {} as any, // cardcomWebhookService — unused
      billingLifecycleService as any,
      overrides.debtService,
      planChangeService as any,
    );
    return {
      service,
      subscriptionRepo,
      planRepo,
      userRepo,
      pricingService,
      billingEventService,
      cardcomService,
      billingLifecycleService,
      planChangeService,
    };
  }

  describe('createCheckout', () => {
    it.each([true, false])('uses the same paid upgrade and downgrade paths for public=%s', async isPublic => {
      const f = makeService();
      const prefix = isPublic ? 'consumer' : 'referral';
      f.subscriptionRepo.findOne.mockResolvedValue({ id: 1, firebaseId: 'client-1', status: 'ACTIVE', planId: 2,
        billingCatalog: isPublic ? 'PUBLIC' : 'REFERRAL' });
      f.planRepo.findOne.mockImplementation(async ({ where }) => ({ id: where.id,
        slug: `${prefix}-${where.id}`, name: 'Plan', isPublic, isActive: true }));
      f.cardcomService.createLowProfileCheckout.mockResolvedValue({ lowProfileId: 'lp-upgrade', paymentUrl: 'https://example.test/pay' });
      const dto = { planId: 1, planChangeQuote: 'a'.repeat(64), planChangeQuotedAt: '2026-09-15T00:00:00Z' };
      await f.service.createCheckout(OWNER, dto);
      expect(f.planChangeService.preview).toHaveBeenCalledWith(OWNER, 1, dto.planChangeQuotedAt);
      expect(f.billingLifecycleService.openUpgrade).toHaveBeenCalledWith(expect.objectContaining({ planId: 1,
        planChangeSnapshot: expect.objectContaining({ action: 'UPGRADE' }) }));
      expect(f.cardcomService.createLowProfileCheckout).toHaveBeenCalledTimes(1);

      f.planChangeService.preview.mockResolvedValue({ action: 'DOWNGRADE', targetPlanId: 1,
        finalAmountAgorot: 0, planChangeQuote: dto.planChangeQuote, quotedAt: dto.planChangeQuotedAt } as any);
      f.billingLifecycleService.openUpgrade.mockClear();
      f.cardcomService.createLowProfileCheckout.mockClear();
      expect((await f.service.createCheckout(OWNER, dto)).status).toBe('SCHEDULED');
      expect(f.planChangeService.applyLocal).toHaveBeenCalledWith(OWNER, expect.objectContaining({ action: 'DOWNGRADE', targetPlanId: 1 }));
      expect(f.billingLifecycleService.openUpgrade).not.toHaveBeenCalled();
      expect(f.cardcomService.createLowProfileCheckout).not.toHaveBeenCalled();
    });
    const aggregatePreview = { recoveryQuote: 'a'.repeat(64), obligationIds: [11,12,13], planId: 1,
      finalAmountAgorot: 35400, amountBeforeVatAgorot: 30000, vatAmountAgorot: 5400, currency: 'ILS',
      periods: [{ periodStart: '2026-09-15', periodEnd: '2026-10-15', amountAgorot: 11800 }] };
    function aggregateFixture() {
      const debtService = { preview: jest.fn().mockResolvedValue(aggregatePreview), accrue: jest.fn().mockResolvedValue([{}]) };
      const result = makeService({ debtService });
      result.subscriptionRepo.findOne.mockResolvedValue({ id: 1, firebaseId: 'client-1', planId: 1,
        status: 'PAST_DUE', nextBillingDate: new Date('2026-09-15') });
      result.planRepo.findOne.mockResolvedValue({ id: 1, name: 'Basic', isPublic: true });
      result.billingLifecycleService.openRecoveryCollection = jest.fn().mockResolvedValue({ created: true, attempt: { id: 7, status: 'CREATED' } });
      result.cardcomService.createLowProfileCheckout.mockResolvedValue({ lowProfileId: 'lp-1', paymentUrl: 'https://cardcom.example/pay' });
      return { ...result, debtService };
    }
    it('charges the reviewed aggregate once without calculating a current price', async () => {
      const { service, billingLifecycleService, cardcomService, pricingService } = aggregateFixture();
      await service.createCheckout(OWNER, { planId: 1, recoveryOnly: true, recoveryQuote: aggregatePreview.recoveryQuote });
      expect(billingLifecycleService.openRecoveryCollection).toHaveBeenCalledWith(OWNER, 1, [11,12,13], aggregatePreview.recoveryQuote);
      expect(cardcomService.createLowProfileCheckout).toHaveBeenCalledTimes(1);
      expect(cardcomService.createLowProfileCheckout).toHaveBeenCalledWith(expect.objectContaining({ amountAgorot: 35400, operation: 'ChargeAndCreateToken' }));
      expect(pricingService.calculateCheckoutPrice).not.toHaveBeenCalled();
    });
    it.each([603, 605, undefined])('records hosted creation failure conservatively for code %s', async code => {
      const { service, billingLifecycleService, cardcomService } = aggregateFixture();
      cardcomService.createLowProfileCheckout.mockRejectedValue(new CardcomApiError('Provider rejected creation', code));
      await expect(service.createCheckout(OWNER, { planId: 1, recoveryOnly: true,
        recoveryQuote: aggregatePreview.recoveryQuote })).rejects.toThrow('Payment gateway unavailable');
      expect(billingLifecycleService.recordHostedCreationFailure).toHaveBeenCalledWith(7, code != null);
      expect(cardcomService.createLowProfileCheckout).toHaveBeenCalledTimes(1);
    });

    it('a stale aggregate quote never opens an attempt or provider session', async () => {
      const { service, cardcomService, billingLifecycleService } = aggregateFixture();
      await expect(service.createCheckout(OWNER, { planId: 1, recoveryQuote: 'b'.repeat(64) })).rejects.toThrow('השתנו');
      expect(cardcomService.createLowProfileCheckout).not.toHaveBeenCalled();
      expect(billingLifecycleService.openRecoveryCollection).not.toHaveBeenCalled();
    });
    it('never starts a fresh subscription over unpaid canceled debt', async () => {
      const { service, subscriptionRepo, cardcomService } = aggregateFixture();
      subscriptionRepo.findOne.mockResolvedValue({ id: 1, planId: 1, firebaseId: 'client-1', status: 'CANCELED' });
      await expect(service.createCheckout(OWNER, { planId: 1 })).rejects.toThrow('נותר חוב');
      expect(cardcomService.createLowProfileCheckout).not.toHaveBeenCalled();
    });
    it('rejects a represented actor before debt preview materializes records', async () => {
      const { service, debtService } = aggregateFixture();
      await expect(service.previewCheckout('client-1', { planId: 1 }, DELEGATED_ACCOUNTANT)).rejects.toThrow('owner');
      expect(debtService.preview).not.toHaveBeenCalled();
    });
    it('rejects a stale debt screen instead of creating an ACTIVE checkout', async () => {
      const { service, subscriptionRepo, cardcomService } = makeService();
      subscriptionRepo.findOne.mockResolvedValue({ id: 1, firebaseId: 'client-1', planId: 1, status: 'ACTIVE' });
      await expect(service.createCheckout(OWNER, { planId: 1, recoveryOnly: true })).rejects.toThrow('אינו זמין');
      expect(cardcomService.createLowProfileCheckout).not.toHaveBeenCalled();
    });

    it('previews the frozen debt without re-pricing or contacting the provider', async () => {
      const { service, subscriptionRepo, billingLifecycleService, pricingService, cardcomService } = makeService();
      subscriptionRepo.findOne.mockResolvedValue({ id: 1, status: 'PAST_DUE', nextBillingDate: new Date('2026-09-01') });
      billingLifecycleService.inspectPeriod.mockResolvedValue({ obligation: { planId: 1,
        amountAgorot: 11800, amountBeforeVatAgorot: 10000, vatAmountAgorot: 1800, currency: 'ILS' } });
      const preview = await service.previewCheckout('client-1', { planId: 1 });
      expect(preview.finalAmountAgorot).toBe(11800);
      expect(pricingService.calculateCheckoutPrice).not.toHaveBeenCalled();
      expect(cardcomService.createLowProfileCheckout).not.toHaveBeenCalled();
    });
    it('rejects a delegated accountant before any subscription lookup or CardCom call', async () => {
      const { service, subscriptionRepo, cardcomService } = makeService();
      await expect(
        service.createCheckout(DELEGATED_ACCOUNTANT, { planId: 1 } as any),
      ).rejects.toThrow(OWNER_ONLY_MESSAGE);
      expect(subscriptionRepo.findOne).not.toHaveBeenCalled();
      expect(cardcomService.createLowProfileCheckout).not.toHaveBeenCalled();
    });

    it('rejects an admin impersonating a client before any subscription lookup or CardCom call', async () => {
      const { service, subscriptionRepo, cardcomService } = makeService();
      await expect(
        service.createCheckout(ADMIN_IMPERSONATION, { planId: 1 } as any),
      ).rejects.toThrow(OWNER_ONLY_MESSAGE);
      expect(subscriptionRepo.findOne).not.toHaveBeenCalled();
      expect(cardcomService.createLowProfileCheckout).not.toHaveBeenCalled();
    });

    it('rejects even when the rewritten firebaseId is identical in both actor and subject slots', async () => {
      const { service, subscriptionRepo } = makeService();
      await expect(
        service.createCheckout(REWRITTEN_ID_IN_BOTH_SLOTS, { planId: 1 } as any),
      ).rejects.toThrow(OWNER_ONLY_MESSAGE);
      expect(subscriptionRepo.findOne).not.toHaveBeenCalled();
    });

    it('the rejection message carries no provider/payment details', async () => {
      const { service } = makeService();
      await expect(
        service.createCheckout(DELEGATED_ACCOUNTANT, { planId: 1 } as any),
      ).rejects.toThrow(OWNER_ONLY_MESSAGE);
    });

    it('allows the genuine owner through to the subscription lookup and CardCom call', async () => {
      const { service, subscriptionRepo, planRepo, pricingService, cardcomService } =
        makeService();
      subscriptionRepo.findOne.mockResolvedValue({
        id: 1,
        firebaseId: 'client-1',
        planId: 1,
        status: 'TRIAL',
      });
      planRepo.findOne.mockResolvedValue({
        id: 1,
        slug: 'consumer-basic',
        name: 'plan',
        isPublic: true,
        isActive: true,
      });
      pricingService.calculateCheckoutPrice.mockResolvedValue({
        finalAmountAgorot: 100,
        currency: 'ILS',
        amountBeforeVatAgorot: 85,
        vatAmountAgorot: 15,
        billingBusinessType: 'EXEMPT',
        explanation: 'x',
      });
      cardcomService.createLowProfileCheckout.mockResolvedValue({
        lowProfileId: 'lp-1',
        paymentUrl: 'https://secure.cardcom.solutions/pay',
        rawResponse: {},
      });

      const result = await service.createCheckout(OWNER, { planId: 1 } as any);

      expect(subscriptionRepo.findOne).toHaveBeenCalled();
      expect(result.paymentUrl).toBe('https://secure.cardcom.solutions/pay');
    });

    it('opens the initial canonical attempt before provider I/O and returns its checkout identity', async () => {
      const f = makeService();
      f.subscriptionRepo.findOne.mockResolvedValue({ id: 1, firebaseId: 'client-1', status: 'TRIAL_EXPIRED' });
      f.planRepo.findOne.mockResolvedValue({ id: 1, name: 'Basic', isPublic: true });
      f.pricingService.calculateCheckoutPrice.mockResolvedValue({ finalAmountAgorot: 11800,
        amountBeforeVatAgorot: 10000, vatAmountAgorot: 1800, currency: 'ILS' });
      f.cardcomService.createLowProfileCheckout.mockResolvedValue({ lowProfileId: 'lp-initial', paymentUrl: 'https://example.test/pay' });
      const result = await f.service.createCheckout(OWNER, { planId: 1 });
      expect(f.billingLifecycleService.openInitialPurchase).toHaveBeenCalledWith(expect.objectContaining({
        actor: OWNER, subscriptionId: 1, planId: 1, amountAgorot: 11800,
      }));
      expect(f.billingLifecycleService.openInitialPurchase.mock.invocationCallOrder[0])
        .toBeLessThan(f.cardcomService.createLowProfileCheckout.mock.invocationCallOrder[0]);
      expect(JSON.parse(f.cardcomService.createLowProfileCheckout.mock.calls[0][0].returnValue).billingAttemptId).toBe(81);
      expect(result.lowProfileId).toBe('lp-initial');
    });

    it('routes an ACTIVE plan change through a canonical attempt before provider I/O', async () => {
      const f = makeService();
      f.subscriptionRepo.findOne.mockResolvedValue({ id: 1, firebaseId: 'client-1', status: 'ACTIVE', planId: 2 });
      f.planRepo.findOne.mockResolvedValue({ id: 1, name: 'Basic', isPublic: true });
      f.pricingService.calculateCheckoutPrice.mockResolvedValue({ finalAmountAgorot: 11800,
        amountBeforeVatAgorot: 10000, vatAmountAgorot: 1800, currency: 'ILS' });
      f.cardcomService.createLowProfileCheckout.mockResolvedValue({ lowProfileId: 'lp-upgrade', paymentUrl: 'https://example.test/pay' });
      const result = await f.service.createCheckout(OWNER, { planId: 1, planChangeQuote: 'a'.repeat(64), planChangeQuotedAt: '2026-09-15T00:00:00Z' });
      expect(f.billingLifecycleService.openUpgrade).toHaveBeenCalledWith(expect.objectContaining({ planId: 1, amountAgorot: 11800 }));
      expect(f.billingLifecycleService.openUpgrade.mock.invocationCallOrder[0])
        .toBeLessThan(f.cardcomService.createLowProfileCheckout.mock.invocationCallOrder[0]);
      expect(JSON.parse(f.cardcomService.createLowProfileCheckout.mock.calls[0][0].returnValue).billingAttemptId).toBe(82);
      expect(result.lowProfileId).toBe('lp-upgrade');
    });

    it('rejects checkout while subscription cancellation is scheduled before provider I/O', async () => {
      const f = makeService();
      f.subscriptionRepo.findOne.mockResolvedValue({ id: 1, status: 'ACTIVE', canceledAt: new Date('2099-01-01') });
      await expect(f.service.createCheckout(OWNER, { planId: 1 })).rejects.toThrow('מיועד לביטול');
      expect(f.billingLifecycleService.openUpgrade).not.toHaveBeenCalled();
      expect(f.cardcomService.createLowProfileCheckout).not.toHaveBeenCalled();
    });

    it.each(['missing', 'stale'])('rejects a %s plan-change quote before reservation or provider I/O', async reason => {
      const f = makeService();
      f.subscriptionRepo.findOne.mockResolvedValue({ id: 1, firebaseId: 'client-1', status: 'ACTIVE', planId: 2 });
      f.planRepo.findOne.mockResolvedValue({ id: 1, name: 'Basic', isPublic: true });
      const dto = reason === 'missing' ? { planId: 1 } : { planId: 1, planChangeQuote: 'b'.repeat(64), planChangeQuotedAt: '2026-09-15T00:00:00Z' };
      await expect(f.service.createCheckout(OWNER, dto)).rejects.toThrow();
      expect(f.billingLifecycleService.openUpgrade).not.toHaveBeenCalled();
      expect(f.cardcomService.createLowProfileCheckout).not.toHaveBeenCalled();
    });

    it('routes a reviewed downgrade to scheduling without opening a payment attempt', async () => {
      const f = makeService();
      f.subscriptionRepo.findOne.mockResolvedValue({ id: 1, firebaseId: 'client-1', status: 'ACTIVE', planId: 2 });
      f.planRepo.findOne.mockResolvedValue({ id: 1, name: 'Basic', isPublic: true });
      f.planChangeService.preview.mockResolvedValue({ action: 'DOWNGRADE', targetPlanId: 1,
        finalAmountAgorot: 0, planChangeQuote: 'a'.repeat(64), quotedAt: '2026-09-15T00:00:00Z' } as any);
      const result = await f.service.createCheckout(OWNER, { planId: 1, planChangeQuote: 'a'.repeat(64), planChangeQuotedAt: '2026-09-15T00:00:00Z' });
      expect(result.status).toBe('SCHEDULED');
      expect(f.planChangeService.applyLocal).toHaveBeenCalledWith(OWNER, expect.objectContaining({ action: 'DOWNGRADE' }));
      expect(f.billingLifecycleService.openUpgrade).not.toHaveBeenCalled();
      expect(f.cardcomService.createLowProfileCheckout).not.toHaveBeenCalled();
    });

    it('returns the same hosted page after an abandoned initial checkout remains unknown', async () => {
      const f = makeService();
      f.subscriptionRepo.findOne.mockResolvedValue({ id: 1, firebaseId: 'client-1', status: 'TRIAL' });
      f.planRepo.findOne.mockResolvedValue({ id: 1, isPublic: true });
      f.pricingService.calculateCheckoutPrice.mockResolvedValue({ finalAmountAgorot: 11800,
        amountBeforeVatAgorot: 10000, vatAmountAgorot: 1800, currency: 'ILS' });
      const active = { id: 81, status: BillingAttemptStatus.UNKNOWN, cardcomLowProfileId: 'lp-existing',
        hostedPaymentUrl: 'https://secure.cardcom.solutions/EA/pay/existing' };
      f.billingLifecycleService.openInitialPurchase.mockResolvedValue({ created: false, attempt: active });
      f.billingLifecycleService.inspectHostedCheckout.mockResolvedValue({ kind: 'APPLIED', outcome: { kind: 'UNKNOWN' }, attempt: active });

      await expect(f.service.createCheckout(OWNER, { planId: 1 })).resolves.toEqual(expect.objectContaining({
        status: 'REDIRECT', paymentUrl: active.hostedPaymentUrl, lowProfileId: 'lp-existing',
      }));
      expect(f.billingLifecycleService.inspectHostedCheckout).toHaveBeenCalledWith(OWNER, 81, 1);
      expect(f.billingLifecycleService.openInitialPurchase).toHaveBeenCalledTimes(1);
      expect(f.cardcomService.createLowProfileCheckout).not.toHaveBeenCalled();
    });

    it('opens one replacement page only after CardCom proves the previous initial checkout declined', async () => {
      const f = makeService();
      f.subscriptionRepo.findOne.mockResolvedValue({ id: 1, firebaseId: 'client-1', status: 'TRIAL_EXPIRED' });
      f.planRepo.findOne.mockResolvedValue({ id: 1, name: 'Basic', isPublic: true });
      f.pricingService.calculateCheckoutPrice.mockResolvedValue({ finalAmountAgorot: 11800,
        amountBeforeVatAgorot: 10000, vatAmountAgorot: 1800, currency: 'ILS' });
      const active = { id: 81, status: BillingAttemptStatus.UNKNOWN, cardcomLowProfileId: 'lp-old',
        hostedPaymentUrl: 'https://secure.cardcom.solutions/EA/pay/old' };
      f.billingLifecycleService.openInitialPurchase
        .mockResolvedValueOnce({ created: false, attempt: active })
        .mockResolvedValueOnce({ created: true, attempt: { id: 82, status: BillingAttemptStatus.CREATED } });
      f.billingLifecycleService.inspectHostedCheckout.mockResolvedValue({ kind: 'APPLIED', outcome: { kind: 'DECLINED' },
        attempt: { ...active, status: BillingAttemptStatus.DECLINED } });
      f.cardcomService.createLowProfileCheckout.mockResolvedValue({ lowProfileId: 'lp-new', paymentUrl: 'https://secure.cardcom.solutions/EA/pay/new' });

      await expect(f.service.createCheckout(OWNER, { planId: 1 })).resolves.toEqual(expect.objectContaining({
        paymentUrl: 'https://secure.cardcom.solutions/EA/pay/new', lowProfileId: 'lp-new',
      }));
      expect(f.billingLifecycleService.openInitialPurchase).toHaveBeenCalledTimes(2);
      expect(f.cardcomService.createLowProfileCheckout).toHaveBeenCalledTimes(1);
      expect(JSON.parse(f.cardcomService.createLowProfileCheckout.mock.calls[0][0].returnValue).billingAttemptId).toBe(82);
    });

    it('never opens another page when the existing initial checkout was captured', async () => {
      const f = makeService();
      f.subscriptionRepo.findOne.mockResolvedValue({ id: 1, firebaseId: 'client-1', status: 'TRIAL_EXPIRED' });
      f.planRepo.findOne.mockResolvedValue({ id: 1, isPublic: true });
      f.pricingService.calculateCheckoutPrice.mockResolvedValue({ finalAmountAgorot: 11800,
        amountBeforeVatAgorot: 10000, vatAmountAgorot: 1800, currency: 'ILS' });
      const active = { id: 81, status: BillingAttemptStatus.UNKNOWN, cardcomLowProfileId: 'lp-captured',
        hostedPaymentUrl: 'https://secure.cardcom.solutions/EA/pay/captured' };
      f.billingLifecycleService.openInitialPurchase.mockResolvedValue({ created: false, attempt: active });
      f.billingLifecycleService.inspectHostedCheckout.mockResolvedValue({ kind: 'APPLIED', outcome: { kind: 'CAPTURED' },
        attempt: { ...active, status: BillingAttemptStatus.CAPTURED } });

      await expect(f.service.createCheckout(OWNER, { planId: 1 })).resolves.toEqual(expect.objectContaining({ status: 'PROCESSING' }));
      expect(f.cardcomService.createLowProfileCheckout).not.toHaveBeenCalled();
    });

    it('fails closed when an existing initial checkout lacks a safe durable page', async () => {
      const f = makeService();
      f.subscriptionRepo.findOne.mockResolvedValue({ id: 1, firebaseId: 'client-1', status: 'TRIAL' });
      f.planRepo.findOne.mockResolvedValue({ id: 1, isPublic: true });
      f.pricingService.calculateCheckoutPrice.mockResolvedValue({ finalAmountAgorot: 11800,
        amountBeforeVatAgorot: 10000, vatAmountAgorot: 1800, currency: 'ILS' });
      f.billingLifecycleService.openInitialPurchase.mockResolvedValue({ created: false, attempt: {
        id: 81, status: BillingAttemptStatus.UNKNOWN, cardcomLowProfileId: 'lp-unsafe', hostedPaymentUrl: 'http://example.test/pay',
      } });

      await expect(f.service.createCheckout(OWNER, { planId: 1 })).rejects.toThrow('לא ניתן להמשיך כרגע');
      expect(f.billingLifecycleService.inspectHostedCheckout).not.toHaveBeenCalled();
      expect(f.cardcomService.createLowProfileCheckout).not.toHaveBeenCalled();
    });

    it('does not show an older success for an unknown or foreign checkout identifier', async () => {
      const f = makeService();
      const findOne = jest.fn().mockResolvedValue(null);
      (f.subscriptionRepo as any).manager = { findOne };
      (f.billingEventService as any).findLatestPaymentResultEvent = jest.fn();
      expect(await (f.service as any).buildPaymentResultPayload('client-1', 'lp-other')).toBeNull();
      expect(findOne).toHaveBeenCalledWith(expect.anything(), { where: {
        cardcomLowProfileId: 'lp-other', obligation: { subscription: { firebaseId: 'client-1' } },
      } });
      expect((f.billingEventService as any).findLatestPaymentResultEvent).not.toHaveBeenCalled();
    });

    it('threads the real actor — not a fabricated self-match — into PAST_DUE hosted recovery and records the LowProfile id on that attempt', async () => {
      const {
        service,
        subscriptionRepo,
        planRepo,
        pricingService,
        cardcomService,
        billingLifecycleService,
      } = makeService();
      subscriptionRepo.findOne.mockResolvedValue({
        id: 1,
        firebaseId: 'client-1',
        planId: 1,
        status: 'PAST_DUE',
        currentPeriodStart: new Date('2026-08-01'),
        currentPeriodEnd: new Date('2026-09-01'),
        nextBillingDate: new Date('2026-09-01'),
      });
      planRepo.findOne.mockResolvedValue({
        id: 1,
        slug: 'consumer-basic',
        name: 'plan',
        isPublic: true,
        isActive: true,
      });
      pricingService.calculateCheckoutPrice.mockResolvedValue({
        finalAmountAgorot: 100,
        currency: 'ILS',
        amountBeforeVatAgorot: 85,
        vatAmountAgorot: 15,
        billingBusinessType: 'EXEMPT',
        explanation: 'x',
      });
      billingLifecycleService.openPastDueRecovery.mockResolvedValue({
        created: true,
        attempt: { id: 7 },
      });
      cardcomService.createLowProfileCheckout.mockResolvedValue({
        lowProfileId: 'lp-1',
        paymentUrl: 'https://secure.cardcom.solutions/pay',
        rawResponse: {},
      });

      await service.createCheckout(OWNER, { planId: 1 } as any);

      expect(billingLifecycleService.openPastDueRecovery).toHaveBeenCalledWith(
        expect.objectContaining({ actor: OWNER, periodStart: '2026-09-01', periodEnd: '2026-10-01' }),
        expect.anything(),
      );
      expect(
        billingLifecycleService.recordHostedCheckout,
      ).toHaveBeenCalledWith(OWNER, 7, 'lp-1', 'https://secure.cardcom.solutions/pay');
    });

    // KT-038 Task 3: money was already taken for this period; a second hosted
    // payment would charge the customer twice.
    it('never opens another hosted payment when the PAST_DUE recovery attempt is already CAPTURED', async () => {
      const {
        service,
        subscriptionRepo,
        planRepo,
        pricingService,
        cardcomService,
        billingEventService,
        billingLifecycleService,
      } = makeService();
      subscriptionRepo.findOne.mockResolvedValue({
        id: 1,
        firebaseId: 'client-1',
        planId: 1,
        status: 'PAST_DUE',
        currentPeriodStart: new Date('2026-08-01'),
        currentPeriodEnd: new Date('2026-09-01'),
        nextBillingDate: new Date('2026-09-01'),
      });
      planRepo.findOne.mockResolvedValue({
        id: 1,
        slug: 'consumer-basic',
        name: 'plan',
        isPublic: true,
        isActive: true,
      });
      pricingService.calculateCheckoutPrice.mockResolvedValue({
        finalAmountAgorot: 100,
        currency: 'ILS',
        amountBeforeVatAgorot: 85,
        vatAmountAgorot: 15,
        billingBusinessType: 'EXEMPT',
        explanation: 'x',
      });
      billingLifecycleService.openPastDueRecovery.mockResolvedValue({
        created: false,
        attempt: { id: 7, status: 'CAPTURED' },
      });

      await expect(
        service.createCheckout(OWNER, { planId: 1 } as any),
      ).rejects.toThrow('already received');

      expect(cardcomService.createLowProfileCheckout).not.toHaveBeenCalled();
      expect(billingEventService.logEvent).not.toHaveBeenCalled();
    });

    it.each(['UNKNOWN', 'PROCESSING', 'MANUAL_REVIEW', 'CREATED', 'AWAITING_CUSTOMER', 'COMPLETED'])(
      'does not create a second hosted session for an existing %s attempt', async status => {
        const { service, subscriptionRepo, planRepo, pricingService, billingLifecycleService, cardcomService } = makeService();
        subscriptionRepo.findOne.mockResolvedValue({ id: 1, firebaseId: 'client-1', planId: 1,
          status: 'PAST_DUE', currentPeriodEnd: new Date('2026-09-01'), nextBillingDate: new Date('2026-09-11'), renewalAttempts: 3 });
        planRepo.findOne.mockResolvedValue({ id: 1, isPublic: true, isActive: true });
        pricingService.calculateCheckoutPrice.mockResolvedValue({ finalAmountAgorot: 100, amountBeforeVatAgorot: 85, vatAmountAgorot: 15, currency: 'ILS' });
        billingLifecycleService.openPastDueRecovery.mockResolvedValue({ created: false, attempt: { id: 7, status } });
        await expect(service.createCheckout(OWNER, { planId: 1 })).rejects.toThrow('תהליך תשלום קודם');
        expect(cardcomService.createLowProfileCheckout).not.toHaveBeenCalled();
      },
    );

    it('settles the original renewal period and frozen debt instead of recalculating the price', async () => {
      const { service, subscriptionRepo, planRepo, pricingService, billingLifecycleService, cardcomService } = makeService();
      subscriptionRepo.findOne.mockResolvedValue({ id: 1, firebaseId: 'client-1', planId: 1,
        status: 'PAST_DUE', currentPeriodStart: new Date('2026-08-01'), currentPeriodEnd: new Date('2026-09-01'),
        nextBillingDate: new Date('2026-09-11'), renewalAttempts: 3 });
      planRepo.findOne.mockResolvedValue({ id: 1, name: 'plan', isPublic: true, isActive: true });
      billingLifecycleService.inspectPeriod.mockResolvedValue({ obligation: { planId: 1, periodEnd: '2026-10-01',
        amountAgorot: 11800, amountBeforeVatAgorot: 10000, vatAmountAgorot: 1800, currency: 'ILS' } });
      billingLifecycleService.openPastDueRecovery.mockResolvedValue({ created: true, attempt: { id: 7, status: 'CREATED' } });
      cardcomService.createLowProfileCheckout.mockResolvedValue({ lowProfileId: 'lp-1', paymentUrl: 'https://cardcom.example/pay' });
      await service.createCheckout(OWNER, { planId: 1 });
      expect(pricingService.calculateCheckoutPrice).not.toHaveBeenCalled();
      expect(billingLifecycleService.openPastDueRecovery).toHaveBeenCalledWith(expect.objectContaining({
        periodStart: '2026-09-01', periodEnd: '2026-10-01', amountAgorot: 11800 }), expect.anything());
      expect(cardcomService.createLowProfileCheckout).toHaveBeenCalledWith(expect.objectContaining({ amountAgorot: 11800, operation: 'ChargeAndCreateToken' }));
    });
  });

  describe('continueRecoveryCheckout', () => {
    const url = 'https://secure.cardcom.solutions/EA/pay/lp-7';
    const active = { id: 7, status: BillingAttemptStatus.AWAITING_CUSTOMER,
      cardcomLowProfileId: 'lp-7', hostedPaymentUrl: url };

    it('returns the same durable page while CardCom has no final outcome', async () => {
      const debtService = { findPendingRecoveryAttempt: jest.fn().mockResolvedValue(active) };
      const lifecycle = { inspectPeriod: jest.fn(), recordHostedCheckout: jest.fn(),
        inspectHostedCheckout: jest.fn().mockResolvedValue({ kind: 'APPLIED', outcome: { kind: 'UNKNOWN' },
          attempt: { ...active, status: BillingAttemptStatus.UNKNOWN } }) };
      const f = makeService({ debtService, billingLifecycleService: lifecycle });
      f.subscriptionRepo.findOne.mockResolvedValue({ id: 1, firebaseId: 'client-1', status: SubscriptionStatus.PAST_DUE });

      await expect(f.service.continueRecoveryCheckout(OWNER)).resolves.toEqual({ status: 'REDIRECT', paymentUrl: url });
      expect(lifecycle.inspectHostedCheckout).toHaveBeenCalledWith(OWNER, 7, 1);
    });

    it('creates a new page only after CardCom proves a definitive decline', async () => {
      const debtService = { findPendingRecoveryAttempt: jest.fn().mockResolvedValue(active),
        preview: jest.fn().mockResolvedValue({ planId: 3, recoveryQuote: 'q'.repeat(64) }) };
      const lifecycle = { inspectPeriod: jest.fn(), recordHostedCheckout: jest.fn(),
        inspectHostedCheckout: jest.fn().mockResolvedValue({ kind: 'APPLIED', outcome: { kind: 'DECLINED' },
          attempt: { ...active, status: BillingAttemptStatus.DECLINED } }) };
      const f = makeService({ debtService, billingLifecycleService: lifecycle });
      f.subscriptionRepo.findOne.mockResolvedValue({ id: 1, firebaseId: 'client-1', status: SubscriptionStatus.PAST_DUE });
      jest.spyOn(f.service, 'createCheckout').mockResolvedValue({ paymentUrl: 'https://secure.cardcom.solutions/EA/pay/new' });

      await expect(f.service.continueRecoveryCheckout(OWNER)).resolves.toEqual({
        status: 'REDIRECT', paymentUrl: 'https://secure.cardcom.solutions/EA/pay/new',
      });
      expect(f.service.createCheckout).toHaveBeenCalledWith(OWNER, expect.objectContaining({ recoveryOnly: true }));
    });

    it('never redirects or creates another page after a verified capture', async () => {
      const debtService = { findPendingRecoveryAttempt: jest.fn().mockResolvedValue(active) };
      const lifecycle = { inspectPeriod: jest.fn(), recordHostedCheckout: jest.fn(),
        inspectHostedCheckout: jest.fn().mockResolvedValue({ kind: 'APPLIED', outcome: { kind: 'CAPTURED' },
          attempt: { ...active, status: BillingAttemptStatus.CAPTURED } }) };
      const f = makeService({ debtService, billingLifecycleService: lifecycle });
      f.subscriptionRepo.findOne.mockResolvedValue({ id: 1, firebaseId: 'client-1', status: SubscriptionStatus.PAST_DUE });
      const create = jest.spyOn(f.service, 'createCheckout');

      await expect(f.service.continueRecoveryCheckout(OWNER)).resolves.toEqual({ status: 'PROCESSING' });
      expect(create).not.toHaveBeenCalled();
    });
  });

  describe('changePaymentMethod', () => {
    it('rejects a delegated accountant before any subscription lookup or CardCom call', async () => {
      const { service, subscriptionRepo, cardcomService } = makeService();
      await expect(
        service.changePaymentMethod(DELEGATED_ACCOUNTANT),
      ).rejects.toThrow(OWNER_ONLY_MESSAGE);
      expect(subscriptionRepo.findOne).not.toHaveBeenCalled();
      expect(cardcomService.createLowProfileCheckout).not.toHaveBeenCalled();
    });

    it('rejects an admin impersonating a client before any subscription lookup or CardCom call', async () => {
      const { service, subscriptionRepo, cardcomService } = makeService();
      await expect(
        service.changePaymentMethod(ADMIN_IMPERSONATION),
      ).rejects.toThrow(OWNER_ONLY_MESSAGE);
      expect(subscriptionRepo.findOne).not.toHaveBeenCalled();
      expect(cardcomService.createLowProfileCheckout).not.toHaveBeenCalled();
    });

    it('rejects even when the rewritten firebaseId is identical in both actor and subject slots', async () => {
      const { service, subscriptionRepo } = makeService();
      await expect(
        service.changePaymentMethod(REWRITTEN_ID_IN_BOTH_SLOTS),
      ).rejects.toThrow(OWNER_ONLY_MESSAGE);
      expect(subscriptionRepo.findOne).not.toHaveBeenCalled();
    });

    it('allows the genuine owner through to the subscription lookup and CardCom call', async () => {
      const { service, subscriptionRepo, cardcomService } = makeService();
      subscriptionRepo.findOne.mockResolvedValue({
        id: 1,
        firebaseId: 'client-1',
        status: 'ACTIVE',
      });
      cardcomService.createLowProfileCheckout.mockResolvedValue({
        lowProfileId: 'lp-1',
        paymentUrl: 'https://cardcom.example/pay',
        rawResponse: {},
      });

      const result = await service.changePaymentMethod(OWNER);

      expect(subscriptionRepo.findOne).toHaveBeenCalled();
      expect(result.paymentUrl).toBe('https://cardcom.example/pay');
    });
  });

});

describe('BillingService.expireOverdueTrials — complimentary access concurrency', () => {
  it('activates a verified banking trial without counting it as expired', async () => {
    const trial = { id: 7, status: SubscriptionStatus.TRIAL, billingAccessMode: BillingAccessMode.STANDARD };
    const active = { ...trial, status: SubscriptionStatus.ACTIVE };
    const repository = { find: jest.fn().mockResolvedValue([trial]), findOne: jest.fn().mockResolvedValue(active), update: jest.fn() };
    const enrollment = { activateDue: jest.fn().mockResolvedValue(true) };
    const service = new BillingService({} as any, repository as any,
      {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
      {} as any, {} as any, {} as any, {} as any, {} as any, undefined, undefined,
      undefined, undefined, enrollment as any);
    await expect(service.expireOverdueTrials()).resolves.toBe(0);
    expect(enrollment.activateDue).toHaveBeenCalledWith(7);
    expect(repository.update).not.toHaveBeenCalled();
    expect(trial.status).toBe(SubscriptionStatus.ACTIVE);
  });

  it('uses a conditional partial update so a concurrent complimentary grant wins', async () => {
    const staleSubscription = {
      id: 77,
      status: SubscriptionStatus.TRIAL,
      billingAccessMode: BillingAccessMode.STANDARD,
      trialEnd: new Date('2026-01-01T00:00:00.000Z'),
    };
    const subscriptionRepo = {
      find: jest.fn().mockResolvedValue([staleSubscription]),
      update: jest.fn().mockResolvedValue({ affected: 0 }),
      save: jest.fn(),
    };
    const service = new BillingService(
      {} as any,
      subscriptionRepo as any,
      {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
      {} as any, {} as any, {} as any, {} as any, {} as any,
    );

    await expect(service.expireOverdueTrials()).resolves.toBe(0);

    expect(subscriptionRepo.find).toHaveBeenCalledWith({
      where: expect.objectContaining({
        status: SubscriptionStatus.TRIAL,
        billingAccessMode: BillingAccessMode.STANDARD,
      }),
    });
    expect(subscriptionRepo.update).toHaveBeenCalledWith(
      {
        id: 77,
        status: SubscriptionStatus.TRIAL,
        billingAccessMode: BillingAccessMode.STANDARD,
      },
      { status: SubscriptionStatus.TRIAL_EXPIRED },
    );
    expect(subscriptionRepo.save).not.toHaveBeenCalled();
    expect(staleSubscription.status).toBe(SubscriptionStatus.TRIAL);
  });
});
