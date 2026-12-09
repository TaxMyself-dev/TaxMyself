import { NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { AdminBillingService } from './admin-billing.service';
import { Subscription } from '../entities/subscription.entity';
import { BillingAttempt } from '../entities/billing-attempt.entity';
import { BillingEvent } from '../entities/billing-event.entity';
import { BillingAccessMode, BillingEventType, BillingAttemptStatus, SubscriptionStatus } from '../enums/billing.enums';
import { User } from 'src/users/user.entity';
import { SubscriptionPlan } from '../entities/subscription-plan.entity';
import { BillingObligation } from '../entities/billing-obligation.entity';
import { PricingService } from './pricing.service';
import { Documents } from '../../documents/documents.entity';
import { BillingAttemptObligation } from '../entities/billing-attempt-obligation.entity';
import { PaymentMethod } from '../entities/payment-method.entity';
import { PaymentMethodUpdateAttempt } from '../entities/payment-method-update-attempt.entity';

describe('Admin subscription catalog', () => {
  it.each([undefined, 1])('rejects a catalog-only switch retaining an incompatible plan (planId=%s)', async planId => {
    const sub = { id: 42, planId: 1, billingCatalog: 'PUBLIC', billingAccessMode: 'STANDARD' };
    const manager = {
      findOne: jest.fn(async entity => entity === Subscription ? sub :
        entity === SubscriptionPlan ? { id: 1, slug: 'small', isPublic: true } : null),
      update: jest.fn(), save: jest.fn(),
    };
    const db = { transaction: async callback => callback(manager) } as unknown as DataSource;
    const service = new AdminBillingService({} as any, {} as any, db, {} as any, {} as any, {} as any, {} as any, {} as any);
    await expect(service.updateSubscriptionCatalog(42, { catalog: 'REFERRAL', planId }, 'admin'))
      .rejects.toThrow('יש לבחור תוכנית מתוך הקטלוג החדש');
    expect(manager.update).not.toHaveBeenCalled();
    expect(manager.save).not.toHaveBeenCalled();
  });

  it.each(['STANDARD', 'COMPLIMENTARY_FULL'])('allows catalog assignment without a plan for %s', async billingAccessMode => {
    const sub = { id: 42, planId: null, billingCatalog: 'PUBLIC', billingAccessMode };
    const manager = {
      findOne: jest.fn(async entity => entity === Subscription ? sub : null),
      find: jest.fn().mockResolvedValue([]), update: jest.fn(),
      create: jest.fn((_entity, value) => value), save: jest.fn(),
    };
    const db = { transaction: async callback => callback(manager) } as unknown as DataSource;
    const service = new AdminBillingService({} as any, {} as any, db, {} as any, {} as any, {} as any, {} as any, {} as any);
    await expect(service.updateSubscriptionCatalog(42, { catalog: 'REFERRAL' }, 'admin'))
      .resolves.toEqual({ effectiveAt: null });
    expect(manager.update).toHaveBeenCalledWith(Subscription, 42, { billingCatalog: 'REFERRAL' });
  });

  it('applies administrator plan and fixed price immediately, deferring only the prorated difference', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-09-16T00:00:00Z'));
    try {
      const end = new Date('2026-10-01T00:00:00Z');
      const sub = { id: 42, firebaseId: 'owner', planId: 1, billingCatalog: 'PUBLIC', billingAccessMode: 'STANDARD',
        status: 'ACTIVE', currentPeriodStart: new Date('2026-09-01T00:00:00Z'), currentPeriodEnd: end,
        nextBillingDate: end, renewalAttempts: 0 };
      const target = { id: 2, name: 'Referral', slug: 'referral-basic', isPublic: false, currency: 'ILS' };
      const manager = {
        findOne: jest.fn(async (entity, options) => entity === Subscription ? sub : entity === SubscriptionPlan ?
          options.where.id === 2 ? target : { id: 1, name: 'Old', isPublic: true } :
          entity === BillingObligation && options.where.status === 'SATISFIED' ?
            { id: 9, amountBeforeVatAgorot: 5000, createdAt: sub.currentPeriodStart } : null),
        find: jest.fn().mockResolvedValue([]), update: jest.fn(), create: jest.fn((_entity, value) => value), save: jest.fn(),
      };
      const db = { transaction: async callback => callback(manager) } as unknown as DataSource;
      const pricing = new PricingService(null, null, null);
      const service = new AdminBillingService({} as any, {} as any, db, {} as any, {} as any, {} as any, {} as any, pricing);
      await expect(service.updateSubscriptionCatalog(42, {
        catalog: 'REFERRAL', planId: 2, fixedPrice: { amountAgorot: 11800, vatBasis: 'INCLUSIVE' },
      }, 'admin')).resolves.toEqual({ effectiveAt: new Date().toISOString() });
      expect(manager.update).toHaveBeenCalledWith(Subscription, 42, expect.objectContaining({
        billingCatalog: 'REFERRAL', planId: 2, customPlanPrices: [{ planId: 2, amountAgorot: 11800,
          vatBasis: 'INCLUSIVE', startDate: null, endDate: null }],
      }));
      expect(manager.save).toHaveBeenCalledWith(BillingEvent, expect.objectContaining({
        eventType: BillingEventType.PLAN_CHANGE_REQUESTED,
        metadata: expect.objectContaining({ command: 'CHANGE', change: expect.objectContaining({
          sourcePlanId: 1, targetPlanId: 2, sourceMonthlyNetAgorot: 5000, targetMonthlyNetAgorot: 10000,
          deltaNetAgorot: 2500,
        }) }),
      }));
      expect(manager.save.mock.calls.every(call => call[0] === BillingEvent)).toBe(true);
    } finally { jest.useRealTimers(); }
  });
});

describe('AdminBillingService.updateSubscriptionTrialEnd', () => {
  let service: AdminBillingService;
  let manager: { findOne: jest.Mock; update: jest.Mock };

  const makeSubscription = (status: SubscriptionStatus): Subscription => ({
    id: 42,
    firebaseId: 'client-42',
    planId: 7,
    paymentMethodId: 9,
    activePaymentMethodUpdateAttemptId: null,
    activePaymentMethodUpdateAttempt: null,
    status,
    billingAccessMode: BillingAccessMode.STANDARD,
    trialStart: new Date('2026-01-01T00:00:00.000Z'),
    trialEnd: new Date('2026-01-15T00:00:00.000Z'),
    currentPeriodStart: new Date('2026-02-01T00:00:00.000Z'),
    currentPeriodEnd: new Date('2026-03-01T00:00:00.000Z'),
    nextBillingDate: new Date('2026-03-01T00:00:00.000Z'),
    billingAnchorDay: 1,
    gracePeriodEndsAt: new Date('2026-03-08T00:00:00.000Z'),
    renewalAttempts: 2,
    canceledAt: new Date('2026-02-10T00:00:00.000Z'),
    endedAt: new Date('2026-02-11T00:00:00.000Z'),
    discountPercent: 10,
    discountAmountAgorot: null,
    discountStartDate: new Date('2026-01-01T00:00:00.000Z'),
    discountEndDate: new Date('2026-12-31T00:00:00.000Z'),
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  });

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-09-04T09:00:00.000Z'));
    manager = {
      findOne: jest.fn(),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const dataSource = {
      transaction: jest.fn(async callback =>
        callback(manager as unknown as EntityManager),
      ),
    } as unknown as DataSource;

    service = new AdminBillingService(
      {} as any,
      {} as any,
      dataSource,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
  });

  afterEach(() => jest.useRealTimers());

  it('atomically restores TRIAL_EXPIRED to TRIAL when trialEnd is in the future', async () => {
    manager.findOne.mockResolvedValue(makeSubscription(SubscriptionStatus.TRIAL_EXPIRED));

    const result = await service.updateSubscriptionTrialEnd(42, {
      trialEnd: '2026-09-10',
    });

    expect(manager.findOne).toHaveBeenCalledWith(Subscription, {
      where: { id: 42 },
      lock: { mode: 'pessimistic_write' },
    });
    expect(manager.update).toHaveBeenCalledWith(Subscription, 42, {
      trialEnd: new Date('2026-09-10'),
      status: SubscriptionStatus.TRIAL,
    });
    expect(result).toEqual({
      subscriptionId: 42,
      trialEnd: new Date('2026-09-10'),
      status: SubscriptionStatus.TRIAL,
    });
  });

  it.each([
    ['a null date on an expired trial', SubscriptionStatus.TRIAL_EXPIRED, null],
    ['a past date on an expired trial', SubscriptionStatus.TRIAL_EXPIRED, '2026-09-03'],
    ['a date equal to now on an expired trial', SubscriptionStatus.TRIAL_EXPIRED, '2026-09-04T09:00:00.000Z'],
    ['ACTIVE', SubscriptionStatus.ACTIVE, '2026-09-10'],
    ['PAST_DUE', SubscriptionStatus.PAST_DUE, '2026-09-10'],
    ['CANCELED', SubscriptionStatus.CANCELED, '2026-09-10'],
    ['an already-TRIAL subscription', SubscriptionStatus.TRIAL, '2026-09-10'],
  ])('updates only trialEnd for %s', async (_case, status, trialEnd) => {
    manager.findOne.mockResolvedValue(makeSubscription(status));

    const result = await service.updateSubscriptionTrialEnd(42, { trialEnd });

    expect(result.status).toBe(status);
    expect(manager.update).toHaveBeenCalledWith(Subscription, 42, {
      trialEnd: trialEnd ? new Date(trialEnd) : null,
    });
  });
});

describe('AdminBillingService.updateSubscriptionBillingAccessMode', () => {
  const makeSubscription = (): Subscription => ({
    activePaymentMethodUpdateAttemptId: null,
    activePaymentMethodUpdateAttempt: null,
    billingAnchorDay: null,
    id: 42,
    firebaseId: 'client-42',
    planId: 7,
    paymentMethodId: 9,
    status: SubscriptionStatus.ACTIVE,
    billingAccessMode: BillingAccessMode.STANDARD,
    trialStart: null,
    trialEnd: null,
    currentPeriodStart: null,
    currentPeriodEnd: null,
    nextBillingDate: new Date('2026-10-01T00:00:00.000Z'),
    gracePeriodEndsAt: null,
    renewalAttempts: 1,
    canceledAt: null,
    endedAt: null,
    discountPercent: null,
    discountAmountAgorot: null,
    discountStartDate: null,
    discountEndDate: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  function createService(subscription: Subscription) {
    const manager = {
      findOne: jest.fn().mockResolvedValue(subscription),
      save: jest.fn(async value => value),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const dataSource = {
      transaction: jest.fn(async callback => callback(manager as unknown as EntityManager)),
    } as unknown as DataSource;
    const billingEventService = { logEvent: jest.fn().mockResolvedValue(null) };
    const service = new AdminBillingService(
      {} as any,
      {} as any,
      dataSource,
      {} as any,
      billingEventService as any,
      {} as any,
      {} as any,
      {} as any,
    );
    return { service, manager, billingEventService };
  }

  it('grants full no-charge access, removes the plan and clears future charging', async () => {
    const sub = makeSubscription();
    const { service, manager, billingEventService } = createService(sub);

    const result = await service.updateSubscriptionBillingAccessMode(
      42,
      { billingAccessMode: BillingAccessMode.COMPLIMENTARY_FULL, reason: 'internal account' },
      'admin-1',
    );

    expect(manager.update).toHaveBeenCalledWith(Subscription, 42, {
      billingAccessMode: BillingAccessMode.COMPLIMENTARY_FULL,
      planId: null,
      nextBillingDate: null,
      gracePeriodEndsAt: null,
      renewalAttempts: 0,
      status: SubscriptionStatus.ACTIVE,
    });
    expect(manager.save).not.toHaveBeenCalled();
    expect(sub.planId).toBeNull();
    expect(sub.nextBillingDate).toBeNull();
    expect(sub.paymentMethodId).toBe(9);
    expect(result.billingAccessMode).toBe(BillingAccessMode.COMPLIMENTARY_FULL);
    expect(billingEventService.logEvent).toHaveBeenCalledWith(expect.objectContaining({
      eventType: BillingEventType.BILLING_EXEMPTION_GRANTED,
      metadata: expect.objectContaining({ actorFirebaseId: 'admin-1' }),
    }));
  });

  it('revokes the exemption into TRIAL_EXPIRED without charging or deleting the card', async () => {
    const sub = makeSubscription();
    sub.billingAccessMode = BillingAccessMode.COMPLIMENTARY_FULL;
    sub.planId = null;
    const { service, billingEventService } = createService(sub);

    const result = await service.updateSubscriptionBillingAccessMode(
      42,
      { billingAccessMode: BillingAccessMode.STANDARD },
      'admin-1',
    );

    expect(result.status).toBe(SubscriptionStatus.TRIAL_EXPIRED);
    expect(sub.paymentMethodId).toBe(9);
    expect(billingEventService.logEvent).toHaveBeenCalledWith(expect.objectContaining({
      eventType: BillingEventType.BILLING_EXEMPTION_REVOKED,
    }));
  });
});

describe('AdminBillingService.findAllSubscriptions', () => {
  const queryBuilder = (rows: any[]) => {
    const builder: any = {
      select: jest.fn(),
      addSelect: jest.fn(),
      from: jest.fn(),
      leftJoin: jest.fn(),
      where: jest.fn(),
      orderBy: jest.fn(),
      getRawMany: jest.fn().mockResolvedValue(rows),
    };
    Object.keys(builder)
      .filter(key => key !== 'getRawMany')
      .forEach(key => builder[key].mockReturnValue(builder));
    return builder;
  };

  it('generates physical MySQL column names inside the multiline last-payment subquery', async () => {
    const source = new DataSource({ type: 'mysql', database: 'metadata_only', entities: [
      Subscription, SubscriptionPlan, PaymentMethod, Documents, BillingObligation,
      BillingAttempt, BillingAttemptObligation, PaymentMethodUpdateAttempt, BillingEvent,
    ] });
    await (source as any).buildMetadatas(); // No database connection or schema writes.
    const paymentQuery = source.createQueryBuilder();
    jest.spyOn(paymentQuery, 'getRawMany').mockResolvedValue([]);
    const db = { createQueryBuilder: jest.fn()
      .mockReturnValueOnce(queryBuilder([{ subscriptionId: 42, firebaseId: 'client-42', nextBillingDate: null }]))
      .mockReturnValueOnce(queryBuilder([{ firebaseId: 'client-42', email: 'test@example.com' }]))
      .mockReturnValueOnce(queryBuilder([])).mockReturnValueOnce(paymentQuery) };
    const service = new AdminBillingService({} as any, {} as any, db as any,
      {} as any, {} as any, {} as any, {} as any, {} as any);
    jest.spyOn(service as any, 'loadUnresolvedAttemptIndicators').mockResolvedValue(new Map());
    await service.findAllSubscriptions();
    const [sql, parameters] = paymentQuery.getQueryAndParameters();
    expect(sql).not.toContain('e.subscriptionId');
    expect(sql.replace(/`/g, '')).toContain('previous.subscription_id = e.subscription_id');
    expect(parameters).toEqual([42, 'PAYMENT_SUCCESS', 'RENEWAL_SUCCESS']);
  });

  it.each([
    ['scheduled fixed price', 'SCHEDULE', false, false, 10000, 11800],
    ['canceled change', 'CANCEL', false, false, 2100, 2478],
    ['stale schedule', 'SCHEDULE', true, false, 2100, 2478],
    ['frozen unpaid period', 'SCHEDULE', false, true, 3000, 3510],
  ])('shows historical payment and %s in the next charge', async (_label, command, stale, debt, net, gross) => {
    const start = new Date('2026-12-01T00:00:00Z');
    const end = new Date('2027-01-01T00:00:00Z');
    const row = { subscriptionId: 42, firebaseId: 'client-42', planId: 1,
      billingCatalog: 'REFERRAL', planIsPublic: 1, planSlug: 'small',
      status: SubscriptionStatus.ACTIVE, billingAccessMode: BillingAccessMode.STANDARD,
      currentPeriodStart: start, currentPeriodEnd: end, nextBillingDate: end, planPriceAgorot: 2100 };
    const events = [{ subscriptionId: 42, metadata: { policy: 'PRORATED_V1', command, snapshot: {
      sourcePlanId: stale ? 3 : 1, targetPlanId: 2, sourcePeriodStart: start.toISOString(), sourcePeriodEnd: end.toISOString(),
      adminChange: { fixedPrice: { planId: 2, amountAgorot: 11800, vatBasis: 'INCLUSIVE' } },
    } } }];
    const manager = { find: jest.fn(async entity => {
      if (entity === BillingEvent) return events;
      if (entity === BillingObligation) return debt ? [{ subscriptionId: 42, kind: 'RECURRING_PERIOD',
        amountBeforeVatAgorot: 3000, vatAmountAgorot: 510, amountAgorot: 3510 }] : [];
      return [{ id: 1, priceMonthlyAgorot: 2100 },
        { id: 2, name: 'Accountant basic', slug: 'referral-basic', priceMonthlyAgorot: 3500 }];
    }) };
    const paidAt = new Date('2026-12-01T09:00:00Z');
    const paymentQuery = queryBuilder([{ subscriptionId: 42, paidAt, net: '2000', gross: '2340' }]);
    const db = { manager, createQueryBuilder: jest.fn()
      .mockReturnValueOnce(queryBuilder([row]))
      .mockReturnValueOnce(queryBuilder([{ firebaseId: 'client-42', email: 'client@example.com' }]))
      .mockReturnValueOnce(queryBuilder([])).mockReturnValueOnce(paymentQuery) };
    const pricing = new PricingService(null, null, null);
    const service = new AdminBillingService({} as any, {} as any, db as any,
      {} as any, {} as any, {} as any, {} as any, pricing);
    jest.spyOn(service as any, 'loadUnresolvedAttemptIndicators').mockResolvedValue(new Map());
    const [result] = await service.findAllSubscriptions();
    expect(result).toMatchObject({ lastBillingDate: paidAt, lastBillingAmountAgorot: 2000,
      lastBillingAmountIncludingVatAgorot: 2340, nextBillingAmountAgorot: net,
      nextBillingAmountIncludingVatAgorot: gross });
    expect(result.planMatchesCatalog).toBe(false);
    expect(result).toMatchObject(command === 'SCHEDULE' && !stale && !debt ? {
      scheduledPlanId: 2, scheduledPlanName: 'Accountant basic',
      scheduledPlanSlug: 'referral-basic', scheduledPlanEffectiveAt: end,
    } : { scheduledPlanId: null, scheduledPlanName: null, scheduledPlanSlug: null, scheduledPlanEffectiveAt: null });
    expect(paymentQuery.where.mock.calls[0][1].successTypes).toEqual(['PAYMENT_SUCCESS', 'RENEWAL_SUCCESS']);
    expect(manager.find).toHaveBeenCalledTimes(3);
  });

  it('includes open-banking and latest-login user details in subscription rows', async () => {
    const lastLoginAt = new Date('2026-09-21T17:45:00.000Z');
    const subscriptionQuery = queryBuilder([{
      subscriptionId: 42,
      firebaseId: 'client-42',
      status: SubscriptionStatus.TRIAL,
      billingAccessMode: BillingAccessMode.STANDARD,
      planId: null,
      nextBillingDate: null,
      createdAt: new Date('2026-09-01T00:00:00.000Z'),
      cardLast4: null,
    }]);
    const userQuery = queryBuilder([{
      firebaseId: 'client-42',
      userId: 7,
      fName: 'Test',
      lName: 'User',
      email: 'test@example.com',
      hasOpenBanking: 1,
      lastLoginAt,
    }]);
    const businessQuery = queryBuilder([]);
    const dataSource = {
      createQueryBuilder: jest.fn()
        .mockReturnValueOnce(subscriptionQuery)
        .mockReturnValueOnce(userQuery)
        .mockReturnValueOnce(businessQuery)
        .mockReturnValue(queryBuilder([])),
    } as unknown as DataSource;
    const service = new AdminBillingService(
      {} as any,
      {} as any,
      dataSource,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const [result] = await service.findAllSubscriptions();

    expect(result.hasOpenBanking).toBe(true);
    expect(result.lastLoginAt).toEqual(lastLoginAt);
    expect(userQuery.addSelect).toHaveBeenCalledWith('u.hasOpenBanking', 'hasOpenBanking');
    expect(userQuery.addSelect).toHaveBeenCalledWith('u.lastLoginAt', 'lastLoginAt');
  });

  it('includes demo subscriptions only when the admin explicitly requests them', async () => {
    const subscriptionQuery = queryBuilder([
      {
        subscriptionId: 41,
        firebaseId: 'real-client',
        status: SubscriptionStatus.ACTIVE,
        billingAccessMode: BillingAccessMode.STANDARD,
        planId: null,
        nextBillingDate: null,
        createdAt: new Date('2026-09-01T00:00:00.000Z'),
        cardLast4: null,
      },
      {
        subscriptionId: 42,
        firebaseId: 'demo-client',
        status: SubscriptionStatus.TRIAL,
        billingAccessMode: BillingAccessMode.STANDARD,
        planId: null,
        nextBillingDate: null,
        createdAt: new Date('2026-09-02T00:00:00.000Z'),
        cardLast4: null,
      },
      {
        subscriptionId: 43,
        firebaseId: 'billing-qa-client',
        status: SubscriptionStatus.ACTIVE,
        billingAccessMode: BillingAccessMode.STANDARD,
        planId: null,
        nextBillingDate: null,
        createdAt: new Date('2026-09-03T00:00:00.000Z'),
        cardLast4: '1234',
      },
      {
        subscriptionId: 44,
        firebaseId: 'orphan-client',
        status: SubscriptionStatus.TRIAL_EXPIRED,
        billingAccessMode: BillingAccessMode.STANDARD,
        planId: null,
        nextBillingDate: null,
        createdAt: new Date('2026-09-04T00:00:00.000Z'),
        cardLast4: null,
      },
    ]);
    const userQuery = queryBuilder([
      {
        firebaseId: 'real-client', userId: 7, fName: 'Real', lName: 'User',
        email: 'real@example.com', hasOpenBanking: 0, lastLoginAt: null,
      },
      {
        firebaseId: 'demo-client', userId: 8, fName: 'Demo', lName: 'User',
        email: 'demo+shaam-allocation@keepintax.local', hasOpenBanking: 0, lastLoginAt: null,
      },
      {
        firebaseId: 'billing-qa-client', userId: 9, fName: 'Billing', lName: 'QA',
        email: 'demo+billing-qa@taxmyself.local', hasOpenBanking: 0, lastLoginAt: null,
      },
    ]);
    const businessQuery = queryBuilder([]);
    const dataSource = {
      createQueryBuilder: jest.fn()
        .mockReturnValueOnce(subscriptionQuery)
        .mockReturnValueOnce(userQuery)
        .mockReturnValueOnce(businessQuery)
        .mockReturnValue(queryBuilder([])),
    } as unknown as DataSource;
    const service = new AdminBillingService(
      {} as any, {} as any, dataSource, {} as any, {} as any, {} as any, {} as any, {} as any,
    );

    const result = await service.findAllSubscriptions(true);

    expect(result.map(subscription => subscription.firebaseId)).toEqual([
      'real-client',
      'demo-client',
      'billing-qa-client',
    ]);
    expect(result.find(subscription => subscription.firebaseId === 'demo-client')).toEqual(
      expect.objectContaining({ isDemo: true, manualBillingActionsAllowed: false }),
    );
    expect(result.find(subscription => subscription.firebaseId === 'billing-qa-client')).toEqual(
      expect.objectContaining({ isDemo: true, manualBillingActionsAllowed: true }),
    );
    expect(result.some(subscription => subscription.firebaseId === 'orphan-client')).toBe(false);
  });
});

describe('AdminBillingService unresolved billing attempts (read-only)', () => {
  /** Chainable query-builder stub that answers by the entity passed to `.from()`. */
  const makeDataSource = (rowsByEntity: Map<unknown, any[]>) => {
    const builders: { entity: unknown; selects: string[]; wheres: unknown[][] }[] = [];
    const createQueryBuilder = jest.fn(() => {
      const record = { entity: undefined as unknown, selects: [] as string[], wheres: [] as unknown[][] };
      builders.push(record);
      const qb: any = {};
      for (const method of ['leftJoin', 'innerJoin', 'orderBy', 'addOrderBy', 'groupBy', 'setParameter', 'limit']) {
        qb[method] = jest.fn(() => qb);
      }
      qb.select = jest.fn((column: string) => (record.selects.push(column), qb));
      qb.addSelect = jest.fn((column: string) => (record.selects.push(column), qb));
      qb.where = jest.fn((...args: unknown[]) => (record.wheres.push(args), qb));
      qb.andWhere = jest.fn((...args: unknown[]) => (record.wheres.push(args), qb));
      qb.from = jest.fn((entity: unknown) => ((record.entity = entity), qb));
      qb.getRawMany = jest.fn(async () => rowsByEntity.get(record.entity) ?? []);
      return qb;
    });
    return { dataSource: { createQueryBuilder } as unknown as DataSource, createQueryBuilder, builders };
  };

  const makeService = (dataSource: DataSource, subscriptionRepo: unknown = {}) =>
    new AdminBillingService({} as any, subscriptionRepo as any, dataSource, {} as any, {} as any, {} as any, {} as any, {} as any);

  const subscriptionRow = (subscriptionId: number) => ({
    subscriptionId,
    firebaseId: `client-${subscriptionId}`,
    status: 'ACTIVE',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    nextBillingDate: null,
  });

  it('adds a compact unresolved indicator to the list with one grouped query', async () => {
    const { dataSource, createQueryBuilder } = makeDataSource(
      new Map<unknown, any[]>([
        [Subscription, [subscriptionRow(1), subscriptionRow(2), subscriptionRow(3)]],
        [User, [1, 2, 3].map(id => ({
          firebaseId: `client-${id}`,
          userId: id,
          fName: 'Client',
          lName: String(id),
          email: `client-${id}@example.com`,
          hasOpenBanking: 0,
          lastLoginAt: null,
        }))],
        [BillingAttempt, [
          { subscriptionId: '1', unresolvedCount: '2', manualReviewCount: '1' },
          { subscriptionId: '2', unresolvedCount: '1', manualReviewCount: '0' },
        ]],
      ]),
    );

    const list = await makeService(dataSource).findAllSubscriptions();

    expect(list.map(s => [s.subscriptionId, s.unresolvedBillingAttemptCount, s.mostSevereUnresolvedAttemptStatus])).toEqual([
      [1, 2, BillingAttemptStatus.MANUAL_REVIEW],
      [2, 1, BillingAttemptStatus.UNKNOWN],
      [3, 0, null],
    ]);
    // subscriptions, users, businesses, ONE grouped indicator query — no per-row lookups.
    expect(createQueryBuilder).toHaveBeenCalledTimes(5);
  });

  it('returns only sanitized unresolved attempts for the selected subscription', async () => {
    const attemptRow = (attemptId: number, status: string, failureCategory: string | null) => ({
      attemptId, status, chargeMode: 'TOKEN_TRANSACTION', amountAgorot: 11700, currency: 'ILS',
      createdAt: new Date('2026-09-01T00:00:00.000Z'), capturedAt: null, unknownSince: null,
      reconciliationAttempts: 5, lastReconciledAt: null, nextActionAt: null, failureCategory,
      cardcomTransactionId: attemptId === 11 ? 'TX-11' : null, cardcomLowProfileId: null,
      // A driver row must never leak these even if a query change ever selected them.
      cardcomToken: 'tok-SECRET', encryptedToken: 'enc-SECRET', cardNumber: '4580000011112222', rawResponse: '{"raw":1}',
      cardcomExternalUniqTranId: 'EXT-KEY', leaseOwner: 'worker-1', providerResponseCode: 500,
    });
    const { dataSource, builders } = makeDataSource(
      new Map<unknown, any[]>([
        [BillingAttempt, [attemptRow(11, 'MANUAL_REVIEW', 'UNVERIFIED_LOOKUP_RESULT'), attemptRow(9, 'UNKNOWN', 'TRANSPORT_ERROR')]],
        [BillingEvent, [{ billingAttemptId: 11, metadata: { cardTokenStored: true, note: 'x' } }]],
      ]),
    );
    const subscriptionRepo = { findOne: jest.fn().mockResolvedValue({ id: 42 }) };

    const result = await makeService(dataSource, subscriptionRepo).findUnresolvedBillingAttempts(42);

    const attemptsQuery = builders.find(b => b.entity === BillingAttempt) as (typeof builders)[number];
    expect(attemptsQuery.wheres[0]).toEqual(["a.operation = 'CHARGE' AND o.subscriptionId = :subscriptionId", { subscriptionId: 42 }]);
    expect(attemptsQuery.wheres).toHaveLength(1); // history includes resolved attempts, scoped to this subscription
    expect(attemptsQuery.selects.join(' ')).not.toMatch(/token|leaseOwner|ExternalUniq|cardNumber|rawResponse/i);
    expect(result.map(a => a.attemptId)).toEqual([11, 9]);
    expect(result[0]).toEqual({
      attemptId: 11, stateVersion: 0, status: 'MANUAL_REVIEW', chargeMode: 'TOKEN_TRANSACTION', amountAgorot: 11700, currency: 'ILS',
      createdAt: new Date('2026-09-01T00:00:00.000Z'), capturedAt: null, unknownSince: null,
      reconciliationAttempts: 5, lastReconciledAt: null, nextActionAt: null,
      providerResponseCode: 500, providerDescription: null,
      failureCategory: 'RECONCILIATION_EXHAUSTED', requiredAction: 'INTERNAL_REVIEW',
      cardcomTransactionId: 'TX-11', cardcomLowProfileId: null, cardTokenRecovered: true,
    });
    expect(result[1]).toEqual(expect.objectContaining({
      failureCategory: 'PROVIDER_OUTCOME_UNKNOWN', requiredAction: 'AUTOMATIC_CHECK', cardTokenRecovered: false,
    }));
    expect(JSON.stringify(result)).not.toMatch(/SECRET|4580000011112222|EXT-KEY|worker-1|TRANSPORT_ERROR|UNVERIFIED/);

    subscriptionRepo.findOne.mockResolvedValue(null);
    await expect(makeService(dataSource, subscriptionRepo).findUnresolvedBillingAttempts(7)).rejects.toThrow(NotFoundException);
  });
});
