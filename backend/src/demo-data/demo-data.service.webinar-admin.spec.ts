import * as admin from 'firebase-admin';
import { DemoDataService } from './demo-data.service';
import { Subscription } from '../billing/entities/subscription.entity';
import { SubscriptionAccessService } from '../billing/services/subscription-access.service';
import { ModuleName } from '../enum';
import { ONBOARDING_IDENTITIES } from './onboarding/access';
import { OnboardingDemoConnections } from './onboarding/connection.service';

describe('admin webinar provisioning with simulated Firebase and database', () => {
  const env = process.env;
  const uid = 'onboarding-demo-exempt-v1';
  const email = ONBOARDING_IDENTITIES.exempt.email;
  const account = { uid, email, disabled: false, emailVerified: true, providerData: [{ providerId: 'password' }] };
  beforeEach(() => {
    process.env = { ...env, DB_DATABASE: 'keepintax-prod' };
    delete process.env.ONBOARDING_DEMO_ENABLED;
  });
  afterEach(() => { process.env = env; jest.restoreAllMocks(); });
  function context(users: any[] = [], hasDemoTable = 1) {
    const auth = {
      getUsers: jest.fn().mockResolvedValue({ users }),
      getUser: jest.fn().mockResolvedValue(users[0]),
      createUser: jest.fn(), deleteUser: jest.fn(), createCustomToken: jest.fn().mockResolvedValue('demo'),
    };
    jest.spyOn(admin, 'auth').mockReturnValue(auth as any);
    const m = {
      findOneBy: jest.fn().mockResolvedValue(null),
      query: jest.fn(async (sql: string, _params?: any[]) =>
        sql.includes('DATABASE()') ? [{ db: 'keepintax-prod' }] : []),
    };
    const repo = { findOne: jest.fn().mockResolvedValue(null), findOneBy: jest.fn().mockResolvedValue(null) };
    const ds = {
      query: jest.fn().mockResolvedValue([{ db: 'keepintax-prod', hasDemoTable }]),
      getRepository: () => repo, transaction: jest.fn(async work => work(m)),
    };
    const service = new DemoDataService(ds as any, null, null, null, null, null);
    const seed = jest.spyOn(service as any, 'seedUserAndData').mockResolvedValue(undefined);
    return { m, service, seed, auth, ds };
  }
  it('seeds the pinned owner with no credentials in the API response', async () => {
    const { service, auth, m } = context();
    await expect(service.seedProfile('onboarding-exempt')).resolves.toEqual({ firebaseId: uid, email, password: '' });
    expect(auth.createUser).toHaveBeenCalledWith(expect.objectContaining({ uid, email, emailVerified: true }));
    expect(m.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO demo_connection_attempt'),
      ['owner:' + uid, uid, 'exempt', ONBOARDING_IDENTITIES.exempt.id, 'owner', JSON.stringify({ syntheticOpenBanking: true, fixtureVersion: 1 })]);
  });
  it('reuses only a verified exact shared identity without replacing credentials or deleting it on rollback', async () => {
    const { service, auth, seed } = context([account, account]);
    seed.mockRejectedValueOnce(new Error('simulated rollback'));
    await expect(service.seedProfile('onboarding-exempt')).rejects.toThrow('simulated rollback');
    expect(auth.createUser).not.toHaveBeenCalled();
    expect(auth.deleteUser).not.toHaveBeenCalled();
  });
  it.each([
    { email: 'other@example.invalid' }, { uid: 'other' }, { disabled: true },
    { emailVerified: false }, { customClaims: { admin: true } }, { providerData: [{ providerId: 'google.com' }] },
  ])('rejects an ambiguous shared identity %j before any provisioning', async patch => {
    const { service, auth, seed } = context([{ ...account, ...patch }]);
    await expect(service.seedProfile('onboarding-exempt')).rejects.toThrow();
    expect(auth.createUser).not.toHaveBeenCalled();
    expect(auth.deleteUser).not.toHaveBeenCalled();
    expect(seed).not.toHaveBeenCalled();
  });
  it('refuses collisions and missing schema before Firebase calls', async () => {
    const { m, auth, service, ds } = context([], 0);
    await expect(service.seedProfile('onboarding-exempt')).rejects.toThrow('SYNTHETIC_DEMO_DISABLED');
    ds.query.mockResolvedValue([{ db: 'keepintax-prod', hasDemoTable: 1 }]);
    m.findOneBy.mockResolvedValueOnce({ firebaseId: 'customer' });
    await expect(service.seedProfile('onboarding-exempt')).rejects.toThrow('DEMO_IDENTITY_COLLISION');
    expect(auth.getUsers).not.toHaveBeenCalled();
  });
  it('uses the existing Firebase login contract only for verified owners', async () => {
    const { service, auth } = context([account]);
    jest.spyOn(OnboardingDemoConnections.prototype, 'withOwner').mockImplementation(
      async (_r, work) => work(null, null, { email, fName: 'עמית' } as any));
    await expect(service.createOnboardingOwnerLogin('onboarding-exempt')).resolves.toEqual({ token: 'demo' });
    expect(auth.createCustomToken).toHaveBeenCalledWith(uid);
    auth.getUser.mockResolvedValue({ ...account, customClaims: { elevated: true } });
    await expect(service.createOnboardingOwnerLogin('onboarding-exempt')).rejects.toThrow('DEMO_AUTH_IDENTITY_MISMATCH');
    expect(auth.createCustomToken).toHaveBeenCalledTimes(1);
  });
  it('provisions non-chargeable AI and banking without converting a customer plan', async () => {
    const { service } = context();
    const manager = { findOne: jest.fn().mockResolvedValue(null), insert: jest.fn(), update: jest.fn() };
    const apply = () => (service as any).ensureOnboardingSubscription(manager, uid);
    await apply();
    expect(manager.insert).toHaveBeenCalledWith(Subscription, expect.objectContaining({ firebaseId: uid }));
    const sub = manager.insert.mock.calls[0][1];
    const access = new SubscriptionAccessService();
    expect(access.isPaymentRequired(sub)).toBe(false);
    expect(access.resolveModulesAccess(sub)).toEqual(expect.arrayContaining([ModuleName.AI, ModuleName.OPEN_BANKING]));
    manager.findOne.mockResolvedValue({ status: 'TRIAL', paymentMethodId: 1 });
    await expect(apply()).rejects.toThrow('DEMO_REAL_BILLING_PRESENT');
    expect(manager.update).not.toHaveBeenCalled();
  });
});
