import { Subscription } from 'src/billing/entities/subscription.entity';
import { Source } from 'src/transactions/source.entity';
import { UserSourceSyncState } from 'src/transactions/user-source-sync-state.entity';
import { OnboardingDemoConnections } from './connection.service';
import { User } from 'src/users/user.entity';
import { ONBOARDING_IDENTITIES } from './registration.fixture';

describe('server-side synthetic fixture capabilities', () => {
  let environment: NodeJS.ProcessEnv;
  beforeEach(() => {
    environment = { ...process.env };
    delete process.env.ONBOARDING_DEMO_ENABLED;
    process.env.DB_DATABASE = 'keepintax-dev';
  });
  afterEach(() => {
    process.env = environment;
  });
  const req = {
    user: { firebaseId: 'onboarding-demo-exempt-v1', actorFirebaseId: 'onboarding-demo-exempt-v1', role: 'user' },
  } as any;
  function fixture(
    payload: any = { syntheticOpenBanking: true, fixtureVersion: 1 },
    actualDatabase = 'keepintax-dev',
  ) {
    const root = {
      id: 'owner:onboarding-demo-exempt-v1',
      owner_uid: 'onboarding-demo-exempt-v1',
      fixture_key: 'exempt',
      business_number: ONBOARDING_IDENTITIES.exempt.id,
      generation: 1,
      payload,
    };
    const m = {
      query: jest.fn(async (sql: string) =>
        sql.includes('DATABASE()') ? [{ db: actualDatabase }] : [root],
      ),
      findOne: jest.fn(async (entity: any) =>
        entity === User
          ? {
              firebaseId: 'onboarding-demo-exempt-v1',
              email: ONBOARDING_IDENTITIES.exempt.email,
              id: ONBOARDING_IDENTITIES.exempt.id,
              role: ['REGULAR'],
            }
          : { businessNumber: ONBOARDING_IDENTITIES.exempt.id, businessType: 'EXEMPT', proprietorRole: 'PRIMARY' },
      ),
    };
    const ds = { transaction: jest.fn(async (work: any) => work(m)) };
    return { service: new OnboardingDemoConnections(ds as any), ds, m };
  }
  it('accepts the explicit pinned fixture with matching version', async () => {
    const { service } = fixture(),
      work = jest.fn(async () => true);
    await expect(service.withOwner(req, work)).resolves.toBe(true);
    expect(work).toHaveBeenCalledTimes(1);
  });
  it.each([
    {},
    { syntheticOpenBanking: false, fixtureVersion: 1 },
    { syntheticOpenBanking: true, fixtureVersion: 2 },
  ])('rejects missing or unknown persisted capability %j', async (payload) => {
    const { service } = fixture(payload),
      work = jest.fn();
    await expect(service.withOwner(req, work)).rejects.toThrow();
    expect(work).not.toHaveBeenCalled();
  });
  it('accepts a matching production owner without any extra feature setting', async () => {
    process.env.DB_DATABASE = 'keepintax-prod';
    const { service } = fixture(undefined, 'keepintax-prod');
    await expect(service.withOwner(req, async () => true)).resolves.toBe(true);
  });
  it('denies a copy configuration before a transaction', async () => {
    const { service, ds } = fixture();
    process.env.DB_DATABASE = 'keepintax_prodcopy';
    await expect(service.withOwner(req, jest.fn())).rejects.toThrow();
    expect(ds.transaction).not.toHaveBeenCalled();
  });
  it('denies actual database mismatch and impersonation before any mutation', async () => {
    const work = jest.fn(),
      wrong = fixture(undefined, 'keepintax-prodcopy');
    await expect(wrong.service.withOwner(req, work)).rejects.toThrow();
    const { service } = fixture();
    await expect(
      service.withOwner({ ...req, isAdminImpersonation: true }, work),
    ).rejects.toThrow();
    expect(work).not.toHaveBeenCalled();
  });
  it('refuses synthetic bank import when ordinary subscription access expired', async () => {
    const { service } = fixture();
    const m = {
      findOne: jest.fn(async () => ({ status: 'TRIAL_EXPIRED' })),
      insert: jest.fn(),
      save: jest.fn(),
      update: jest.fn(),
    };
    await expect(
      (service as any).activateBank(
        m,
        { owner_uid: 'pinned', fixture_key: 'exempt' },
        { selection: ['99410001'] },
        false,
      ),
    ).rejects.toThrow('OPEN_BANKING_SUBSCRIPTION_REQUIRED');
    expect(m.insert).not.toHaveBeenCalled();
    expect(m.save).not.toHaveBeenCalled();
    expect(m.update).not.toHaveBeenCalled();
  });
  it('discovers onboarding sources without importing any transactions until collection', async () => {
    const {service}=fixture();
    const m:any={
      findOne:jest.fn(async(entity:any)=>entity===Subscription?{status:'TRIAL',trialEnd:new Date('2099-01-01')}:entity===Source?{id:123,userId:'pinned',sourceName:'99410001',bill:null}:null),
      find:jest.fn(async()=>[]),insert:jest.fn(),save:jest.fn(async(_entity:any,row:any)=>row),update:jest.fn(),count:jest.fn(async()=>0),create:jest.fn((_entity:any,row:any)=>row),
    };
    const payload:any={selection:['99410001'],origin:'onboarding',imported:'not_started'};
    await (service as any).activateBank(m,{owner_uid:'pinned',fixture_key:'exempt',generation:1},payload,false,true);
    expect(payload.availability).toBe('available');expect(payload.imported).toBe('not_started');
    expect(m.insert).not.toHaveBeenCalled();
    await (service as any).activateBank(m,{owner_uid:'pinned',fixture_key:'exempt',generation:1},payload,false);
    expect(payload.imported).toBe('running');expect(payload.progress.completed).toBe(15);
    await (service as any).activateBank(m,{owner_uid:'pinned',fixture_key:'exempt',generation:1},payload,false);
    expect(payload.imported).toBe('completed');expect(m.insert).toHaveBeenCalled();
  });
  it('never replaces real source provenance with a synthetic permission', async () => {
    const { service } = fixture();
    const m = {
      find: jest.fn(async () => []),
      findOne: jest.fn(async (entity: any) => {
        if (entity === Subscription)
          return { status: 'TRIAL', trialEnd: new Date('2099-01-01') };
        if (entity === Source)
          return {
            id: 123,
            userId: 'pinned',
            sourceName: '99410001',
            bill: null,
          };
        if (entity === UserSourceSyncState)
          return { consentId: 'real-provider-consent' };
        return null;
      }),
      insert: jest.fn(),
      save: jest.fn(),
      update: jest.fn(),
    };
    await expect(
      (service as any).activateBank(
        m,
        { owner_uid: 'pinned', fixture_key: 'exempt' },
        { selection: ['99410001'] },
        false,
      ),
    ).rejects.toThrow('SYNTHETIC_SOURCE_PROVENANCE_CONFLICT');
    expect(m.insert).not.toHaveBeenCalled();
    expect(m.save).not.toHaveBeenCalled();
    expect(m.update).not.toHaveBeenCalled();
  });
});
