import { BillingAttempt } from 'src/billing/entities/billing-attempt.entity';
import { BillingObligation } from 'src/billing/entities/billing-obligation.entity';
import { PaymentMethod } from 'src/billing/entities/payment-method.entity';
import { Subscription } from 'src/billing/entities/subscription.entity';
import { SubscriptionPlan } from 'src/billing/entities/subscription-plan.entity';
import { BillingAttemptStatus, SubscriptionStatus } from 'src/billing/enums/billing.enums';
import { DemoDataService } from './demo-data.service';
import { BILLING_QA_PROFILE } from './profiles/billing-qa.profile';

describe('DemoDataService billing QA scenario', () => {
  const originalKey = process.env.BILLING_TOKEN_ENCRYPTION_KEY;

  beforeAll(() => {
    process.env.BILLING_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 5).toString('base64');
  });

  afterAll(() => {
    if (originalKey === undefined) delete process.env.BILLING_TOKEN_ENCRYPTION_KEY;
    else process.env.BILLING_TOKEN_ENCRYPTION_KEY = originalKey;
  });

  it('creates a declined fixture without invoking a provider dependency', async () => {
    const subscription: any = { id: 41, firebaseId: 'billing-demo' };
    const plan: any = {
      id: 7,
      slug: 'dev-basic-plan-without-a-canonical-slug',
      isActive: true,
      priceMonthlyAgorot: 2950,
      licensedDealerPriceMonthlyAgorot: 5900,
    };
    let nextId = 100;
    const saved: any[] = [];
    const manager = {
      findOne: jest.fn(async (entity: any) => {
        if (entity === Subscription) return subscription;
        if (entity === SubscriptionPlan) return plan;
        return null;
      }),
      query: jest.fn().mockResolvedValue([]),
      create: jest.fn((_entity: any, value: any) => ({ ...value })),
      save: jest.fn(async (entityOrValue: any, maybeValue?: any) => {
        const value = maybeValue ?? entityOrValue;
        if (value.id == null) value.id = nextId++;
        saved.push(value);
        return value;
      }),
    };
    const dataSource = {
      transaction: jest.fn(async (work: any) => work(manager)),
    };
    const service = new DemoDataService(
      dataSource as any,
      null as any,
      null as any,
      null as any,
      null as any,
      null as any,
    );

    const result = await (service as any).applyBillingQaScenarioForUser(
      'billing-demo',
      BILLING_QA_PROFILE,
      'DECLINED',
    );

    expect(result).toMatchObject({
      state: 'DECLINED',
      firebaseId: 'billing-demo',
      subscriptionId: 41,
      providerCalled: false,
    });
    expect(subscription.status).toBe(SubscriptionStatus.PAST_DUE);
    expect(manager.findOne).toHaveBeenCalledWith(
      SubscriptionPlan,
      {
        where: { isActive: true, isPublic: true },
        order: { displayOrder: 'ASC', id: 'ASC' },
      },
    );
    expect(saved.some((row) => row.cardBrand === 'DEMO')).toBe(true);
    expect(saved).toContainEqual(
      expect.objectContaining({
        status: BillingAttemptStatus.DECLINED,
        providerResponseCode: 4,
        failureCategory: 'PROVIDER_DECLINED',
      }),
    );
    expect(manager.create).toHaveBeenCalledWith(
      PaymentMethod,
      expect.objectContaining({ last4: '0000' }),
    );
    expect(manager.create).toHaveBeenCalledWith(
      BillingObligation,
      expect.objectContaining({ subscriptionId: 41 }),
    );
    expect(manager.create).toHaveBeenCalledWith(
      BillingAttempt,
      expect.objectContaining({ status: BillingAttemptStatus.DECLINED }),
    );
  });

  it.each([
    ['PUBLIC_TRIAL_SUCCESS', 'PUBLIC', null],
    ['PUBLIC_TRIAL_DECLINE', 'PUBLIC', 500100],
    ['PUBLIC_TRIAL_ABANDON', 'PUBLIC', null],
    ['REFERRAL_TRIAL_SUCCESS', 'REFERRAL', null],
    ['REFERRAL_TRIAL_DECLINE', 'REFERRAL', 500100],
    ['REFERRAL_TRIAL_ABANDON', 'REFERRAL', null],
  ])('prepares %s with payment required, without creating a CardCom attempt', async (state, catalog, amountAgorot) => {
    const manager = {
      findOne: jest.fn().mockResolvedValue({ id: 41, customPlanPrices: [{ planId: 7, amountAgorot: 500100 }] }),
      find: jest.fn().mockResolvedValue([
        { id: 7, name: 'Public QA', slug: 'public-qa', isPublic: true },
        { id: 9, name: 'Referral QA', slug: 'referral-qa', isPublic: false },
      ]),
      query: jest.fn().mockResolvedValue([]),
      update: jest.fn(),
      save: jest.fn(),
      create: jest.fn((_entity, value) => value),
    };
    const dataSource = { transaction: async work => work(manager) };
    const service = new DemoDataService(dataSource as any, null, null, null, null, null);
    const result = await (service as any).applyBillingQaScenarioForUser('billing-demo', BILLING_QA_PROFILE, state);
    expect(result).toMatchObject({ state, providerCalled: false, checkoutPlan: { amountAgorot } });
    expect(manager.update).toHaveBeenCalledWith(Subscription, 41, expect.objectContaining({
      billingCatalog: catalog, status: SubscriptionStatus.TRIAL_EXPIRED, planId: null,
      currentPeriodEnd: null, nextBillingDate: null, paymentMethodId: null,
      customPlanPrices: amountAgorot == null ? null : [{ planId: catalog === 'PUBLIC' ? 7 : 9, amountAgorot, vatBasis: 'INCLUSIVE', startDate: null, endDate: null }],
    }));
    const [, , subscriptionPatch] = manager.update.mock.calls[0];
    expect(subscriptionPatch.trialEnd.getTime()).toBeLessThan(Date.now());
    expect(subscriptionPatch.trialStart.getTime()).toBeLessThan(subscriptionPatch.trialEnd.getTime());
    expect(manager.create).not.toHaveBeenCalledWith(BillingAttempt, expect.anything());
  });

  it('blocks trial setup outside the test environment before reading or seeding the demo account', async () => {
    const original = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const db = { getRepository: jest.fn() };
      const service = new DemoDataService(db as any, null, null, null, null, null);
      await expect(service.applyBillingQaScenario('billing-qa', 'PUBLIC_TRIAL_DECLINE')).rejects.toThrow('מסד ו־Firebase של הפיתוח');
      await expect(service.applyBillingQaScenario('billing-qa', 'RESET_TRIAL')).rejects.toThrow('סביבת הפיתוח');
      expect(db.getRepository).not.toHaveBeenCalled();
    } finally {
      if (original === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = original;
    }
  });

  it.each(['PUBLIC', 'REFERRAL'])('resets a paid %s demo to an active trial and preserves its catalog', async billingCatalog => {
    const manager = {
      findOne: jest.fn().mockResolvedValue({ id: 41, billingCatalog, status: SubscriptionStatus.ACTIVE }),
      query: jest.fn().mockResolvedValue([]),
      update: jest.fn(),
      save: jest.fn(),
      create: jest.fn((_entity, value) => value),
    };
    const db = { transaction: async work => work(manager) };
    const service = new DemoDataService(db as any, null, null, null, null, null);
    const result = await (service as any).applyBillingQaScenarioForUser('billing-demo', BILLING_QA_PROFILE, 'RESET_TRIAL');
    expect(result).toMatchObject({ state: 'RESET_TRIAL', providerCalled: false, obligationId: null, attemptId: null });
    expect(result.checkoutPlan).toBeUndefined();
    expect(manager.update).toHaveBeenCalledWith(Subscription, 41, expect.objectContaining({
      billingCatalog, status: SubscriptionStatus.TRIAL, planId: null, paymentMethodId: null,
      nextBillingDate: null, currentPeriodEnd: null, customPlanPrices: null,
    }));
    const [, , patch] = manager.update.mock.calls[0];
    expect(patch.trialEnd.getTime() - patch.trialStart.getTime()).toBe(14 * 86400000);
    expect(manager.create).not.toHaveBeenCalledWith(BillingAttempt, expect.anything());
  });
});
