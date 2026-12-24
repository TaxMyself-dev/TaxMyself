import { onboardingDemoKey, onboardingEnabled, verifiedDemoOwner } from './access';

describe('webinar actor and database identity', () => {
  const env = process.env;
  beforeEach(() => {
    process.env = { ...env, NODE_ENV: 'production', DB_DATABASE: 'keepintax-prod',
      ONBOARDING_DEMO_ENABLED: 'true', ONBOARDING_DEMO_PRODUCTION_ENABLED: 'true' };
  });
  afterEach(() => { process.env = env; });
  const uid = 'onboarding-demo-exempt-v1';
  const example = {
    db: 'keepintax-prod', generation: 5, role: 'REGULAR', fixture_key: 'exempt',
    payload: { syntheticOpenBanking: true, fixtureVersion: 1, webinarMonth: '2026-12' },
    email: 'demo+onboarding-exempt@keepintax.local', id: '999410012',
    businessNumber: '999410012', businessType: 'EXEMPT', proprietorRole: 'PRIMARY',
  };
  const repo = (...rows: unknown[]) => ({ query: jest.fn().mockResolvedValue(rows) });
  it('uses only the pinned owner and business with the matching persisted capability', async () => {
    const db = repo({ ...example, payload: JSON.stringify(example.payload) });
    await expect(verifiedDemoOwner(db, uid, example.id))
      .resolves.toEqual({ key: 'exempt', generation: 5, webinarMonth: '2026-12' });
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('DATABASE()'), ['owner:' + uid, uid, example.id]);
    const amit = repo({ ...example, fixture_key: 'licensed', id: '999410020', businessNumber: '999410020',
      businessType: 'LICENSED', email: 'demo+onboarding-licensed@keepintax.local' });
    await expect(verifiedDemoOwner(amit, 'onboarding-demo-licensed-v1')).resolves.toMatchObject({ key: 'licensed' });
  });
  it.each([
    { ONBOARDING_DEMO_ENABLED: 'false' }, { ONBOARDING_DEMO_PRODUCTION_ENABLED: 'false' },
    { NODE_ENV: 'test' }, { DB_DATABASE: 'keepintax_prodcopy' }, { DB_DATABASE: '' },
  ])('disables activation without losing provider isolation (%j)', async patch => {
    Object.assign(process.env, patch);
    const db = repo(example);
    expect(onboardingDemoKey(uid)).toBe('exempt');
    await expect(verifiedDemoOwner(db, uid)).rejects.toThrow('SYNTHETIC_DEMO_DISABLED');
    expect(db.query).not.toHaveBeenCalled();
  });
  it.each([
    { db: 'keepintax-dev' }, { db: null }, { id: 'other' }, { businessNumber: 'other' },
    { email: 'other' }, { role: 'REGULAR,ADMIN' }, { businessType: 'LICENSED' },
    { proprietorRole: 'SPOUSE' }, { generation: -1 }, { fixture_key: 'licensed' },
    { payload: {} }, { payload: { syntheticOpenBanking: true, fixtureVersion: 2 } },
  ])('rejects mismatched persisted data (%j)', async patch => {
    await expect(verifiedDemoOwner(repo({ ...example, ...patch }), uid)).rejects.toThrow('SYNTHETIC_DEMO_NOT_ALLOWED');
  });
  it('rejects multiple or missing businesses and does not authorize unrelated owners', async () => {
    await expect(verifiedDemoOwner(repo(example, example), uid)).rejects.toThrow();
    await expect(verifiedDemoOwner(repo(), uid)).rejects.toThrow();
    const db = repo(example);
    await expect(verifiedDemoOwner(db, uid, '999410020')).rejects.toThrow();
    await expect(verifiedDemoOwner(db, 'onboarding-demo-exempt-v1-fake')).resolves.toBeUndefined();
    expect(db.query).not.toHaveBeenCalled();
  });
  it('keeps the existing development switch independent of production', () => {
    process.env.DB_DATABASE = 'keepintax-dev';
    delete process.env.ONBOARDING_DEMO_PRODUCTION_ENABLED;
    expect(onboardingEnabled()).toBe(true);
    expect(onboardingEnabled('keepintax-prod')).toBe(false);
  });
});
