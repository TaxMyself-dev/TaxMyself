import { VATReportingType } from '../enum';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { FirebaseAuthGuard } from '../guards/firebase-auth.guard';
import { OnboardingAiGuard } from './onboarding.controller';
import { SetupController } from './setup.controller';
import { emptySetup } from './setup.domain';
import { Bill } from '../transactions/bill.entity';
import { Source } from '../transactions/source.entity';

describe('owner setup API', () => {
  const req: any = { user: { firebaseId: 'owner' } };
  function fixture() {
    const scope = {
      owner: 'owner',
      business: 'biz',
      directory: [
        {
          businessNumber: 'biz',
          businessName: 'עסק',
          businessType: 'LICENSED',
        },
      ],
    };
    const snapshot: any = {
      businessNumber: 'biz',
      version: { person: 1, business: 1 },
      fields: [],
      facts: [],
    };
    const profiles: any = {
      scope: jest.fn(async (user) => {
        if (
          user.firebaseId !== user.actorFirebaseId ||
          user.isDelegatedAccess ||
          user.isAdminImpersonation
        )
          throw new Error('OWNER_REQUIRED');
        return scope;
      }),
      readMemory: jest.fn(async () => snapshot),
      prepareChanges: jest.fn(async () => ({ id: 'operation' })),
      commit: jest.fn(),
    };
    const repo: any = {
      findOne: jest.fn(async () => null),
      find: jest.fn(async () => []),
      create: jest.fn((v) => v),
      save: jest.fn(async (v) => ({ id: 42, ...v })),
    };
    const sourceRepo: any = {
      find: jest.fn(async () => []),
      findOne: jest.fn(async () => ({
        id: 7,
        userId: 'owner',
        sourceName: 'card',
        sourceType: 'card',
      })),
    };
    const db: any = {
      query: jest.fn(async () => []),
      getRepository: jest.fn((entity) =>
        entity === Source ? sourceRepo : repo,
      ),
    };
    db.transaction = jest.fn((callback) => callback(db));
    const domain: any = {
      ownerBusinesses: jest.fn(async () => scope.directory),
      assertAiAccess: jest.fn(),
    };
    const transactions: any = {
      addSourceToBill: jest.fn(async () => ({ id: 7 })),
    };
    const businesses = { updateBusiness: jest.fn() };
    const service = new SetupController(
      profiles,
      domain,
      db,
      transactions,
      businesses as any,
    );
    return {
      service,
      scope,
      businesses,
      profiles,
      db,
      repo,
      sourceRepo,
      domain,
      transactions,
      snapshot,
    };
  }
  it('persists deferral on the authenticated owner only, and resumes without touching business approval', async () => {
    const f = fixture();
    f.snapshot.setupDeferred = true;
    expect((await f.service.read(req)).setupDeferred).toBe(true);
    f.db.query.mockResolvedValue({ affectedRows: 1 });
    await f.service.entry(req, { businessNumber:'biz', action:'later' });
    expect(f.db.query).toHaveBeenLastCalledWith(expect.stringContaining("scope_key=''"), ['setup_deferred','owner',true]);
    for (const [step, section] of [[0,-1], [0,0], [0,1], [0,2], [1,0], [3,0], [2,0]]) {
      await f.service.entry(req, { businessNumber:'biz', action:'later', step, section });
      expect(f.db.query).toHaveBeenLastCalledWith(expect.stringContaining('JSON_SET'),
        ['setup_deferred','biz',step,section,'owner',true]);
    }
    await f.service.entry(req, { businessNumber:'biz', action:'resume' });
    expect(f.db.query.mock.calls.at(-1)[0]).toContain('JSON_REMOVE');
    expect(f.db.query).toHaveBeenLastCalledWith(expect.stringContaining("OR invitation='setup_deferred'"), ['started','owner',false]);
  });
  it('forbids delegated deferral and does not report success for a missing profile', async () => {
    const f = fixture();
    const body = {businessNumber:'biz',action:'later' as const};
    await expect(f.service.entry({...req,isDelegatedAccess:true}, body)).rejects.toThrow();
    expect(f.db.query).not.toHaveBeenCalled();
    f.db.query.mockResolvedValue({ affectedRows: 0 });
    await expect(f.service.entry(req,body)).rejects.toThrow();
  });
  it('starts with the designated primary even when registered last and respects explicit returns', async () => {
    const f = fixture();
    f.scope.directory.push({ businessNumber: 'main', businessName: 'ראשי', businessType: 'EXEMPT' });
    Object.assign(f.scope.directory[1], { proprietorRole: 'PRIMARY' });
    const state = await f.service.read(req);
    expect(f.profiles.scope).toHaveBeenCalledWith(expect.anything(), 'main');
    expect(state.businesses.map(b => b.number)).toEqual(['main', 'biz']);
    await f.service.read(req, 'biz');
    expect(f.profiles.scope).toHaveBeenLastCalledWith(expect.anything(), 'biz');
  });
  it('exposes only an authenticated self-owned connection revision', async () => {
    const f = fixture();
    const result = await f.service.connectionUpdates(req);
    expect(result).toEqual({ revision: expect.any(String) });
    expect(f.domain.assertAiAccess).toHaveBeenCalledTimes(2);
    await expect(
      f.service.connectionUpdates({
        user: { firebaseId: 'client', actorFirebaseId: 'owner' },
      } as any),
    ).rejects.toThrow();
    await expect(
      f.service.connectionUpdates(req, 'x'.repeat(81)),
    ).rejects.toThrow();
  });
  it('advertises preview for a non-demo DEV owner independently of synthetic connectors', async () => {
    const prior = process.env.DB_DATABASE;
    try {
      process.env.DB_DATABASE = 'keepintax-dev';
      const result = await fixture().service.read(req, 'biz');
      expect(result.classificationPreviewEnabled).toBe(true);
      expect(result.syntheticConnections).toBe(false);
    } finally {
      if (prior === undefined) delete process.env.DB_DATABASE;
      else process.env.DB_DATABASE = prior;
    }
  });
  it('requires authentication and the admin/demo onboarding AI guard', () =>
    expect(Reflect.getMetadata(GUARDS_METADATA, SetupController)).toEqual([
      FirebaseAuthGuard,
      OnboardingAiGuard,
    ]));
  it('preserves connection identity for equal masked source names', async () => {
    const f = fixture();
    f.sourceRepo.find.mockResolvedValue([
      {
        id: 7,
        sourceName: '1234',
        sourceType: 'CREDIT_CARD',
        aspspCode: null,
        isDirect: false,
        connectionRole: 'primary',
        bill: null,
      },
      {
        id: 8,
        sourceName: '1234',
        sourceType: 'CREDIT_CARD',
        aspspCode: null,
        isDirect: false,
        connectionRole: 'spouse',
        bill: null,
      },
    ]);
    f.db.query.mockResolvedValue([{ id: 7 }]);
    const result = await f.service.read(req, 'biz');
    expect(result.unassigned).toEqual([7]);
    expect(result.sources).toEqual([
      {
        id: 7,
        name: '1234',
        type: 'CREDIT_CARD',
        aspspCode: null,
        isDirect: false,
        connectionRole: 'primary',
        billId: null,
        active: true,
      },
      {
        id: 8,
        name: '1234',
        type: 'CREDIT_CARD',
        aspspCode: null,
        isDirect: false,
        connectionRole: 'spouse',
        billId: null,
        active: false,
      },
    ]);
  });
  it('refuses represented profile reads before querying data', async () => {
    const f = fixture();
    await expect(
      f.service.read({ ...req, isDelegatedAccess: true }),
    ).rejects.toThrow();
    expect(f.db.getRepository).not.toHaveBeenCalled();
  });
  it('persists structured answers through the versioned canonical fact boundary', async () => {
    const f = fixture();
    await f.service.save(req, {
      businessNumber: 'biz',
      version: { person: 1, business: 1 },
      operationId: 'c9116442-f74c-44c9-98a4-359c4eb3c243',
      answers: { ...emptySetup(), activity: 'עיצוב' },
    });
    expect(f.profiles.prepareChanges).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        message: 'עיצוב',
        extraction: expect.objectContaining({
          facts: [
            expect.objectContaining({ field: 'activity', value: 'עיצוב' }),
          ],
        }),
      }),
      f.snapshot,
    );
    expect(f.profiles.commit).toHaveBeenCalled();
  });
  it('saves reporting cadence through the owned business service and rejects exempt reporting', async () => {
    const f = fixture();
    const body: any = {
      businessNumber: 'biz',
      version: { person: 1, business: 1 },
      operationId: 'c9116442-f74c-44c9-98a4-359c4eb3c243',
      answers: emptySetup(),
      vatReportingType: VATReportingType.MONTHLY_REPORT,
    };
    await f.service.save(req, body);
    expect(f.businesses.updateBusiness).toHaveBeenCalledWith('owner', {
      businessNumber: 'biz',
      vatReportingType: VATReportingType.MONTHLY_REPORT,
    });
    f.businesses.updateBusiness.mockClear();
    f.scope.directory[0].businessType = 'EXEMPT';
    await expect(f.service.save(req, body)).rejects.toThrow();
    expect(f.businesses.updateBusiness).not.toHaveBeenCalled();
  });
  it('rejects stale form versions without writing facts', async () => {
    const f = fixture();
    await expect(
      f.service.save(req, {
        businessNumber: 'biz',
        version: { person: 0, business: 0 },
        operationId: 'c9116442-f74c-44c9-98a4-359c4eb3c243',
        answers: emptySetup(),
      }),
    ).rejects.toThrow();
    expect(f.profiles.prepareChanges).not.toHaveBeenCalled();
  });
  it('reuses a previously applied operation even after its profile version advanced', async () => {
    const f = fixture();
    f.db.query.mockResolvedValue([{ applied_at: new Date() }]);
    await f.service.save(req, {
      businessNumber: 'biz',
      version: { person: 0, business: 0 },
      operationId: 'c9116442-f74c-44c9-98a4-359c4eb3c243',
      answers: emptySetup(),
    });
    expect(f.profiles.commit).not.toHaveBeenCalled();
  });
  it('creates a named account for the verified business under the owner lock', async () => {
    const f = fixture();
    await f.service.createAccount(req, {
      businessNumber: 'biz',
      name: ' בית ',
      usageType: 'home',
    });
    expect(f.repo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'owner',
        businessNumber: 'biz',
        billName: 'בית',
        usageType: 'home',
      }),
    );
    expect(f.db.transaction).toHaveBeenCalled();
  });
  it('reconciles an uncertain account retry rather than creating duplicates', async () => {
    const f = fixture();
    f.repo.findOne.mockResolvedValue({
      id: 42,
      businessNumber: 'biz',
      usageType: 'home',
    });
    expect(
      await f.service.createAccount(req, {
        businessNumber: 'biz',
        name: 'בית',
        usageType: 'home',
      }),
    ).toMatchObject({ id: 42 });
    expect(f.repo.save).not.toHaveBeenCalled();
  });
  it('rejects a named account with different existing business scope', async () => {
    const f = fixture();
    f.repo.findOne.mockResolvedValue({
      id: 42,
      businessNumber: 'other',
      usageType: 'home',
    });
    await expect(
      f.service.createAccount(req, {
        businessNumber: 'biz',
        name: 'בית',
        usageType: 'home',
      }),
    ).rejects.toThrow();
  });
  it('verifies the permanent source and target account before association', async () => {
    const f = fixture();
    f.repo.findOne.mockResolvedValue({
      id: 42,
      userId: 'owner',
      businessNumber: 'biz',
    });
    await f.service.assign(req, '7', { businessNumber: 'biz', billId: 42 });
    expect(f.sourceRepo.findOne).toHaveBeenCalledWith({
      where: { id: 7, userId: 'owner' },
    });
    expect(f.repo.findOne).toHaveBeenCalledWith({
      where: { id: 42, userId: 'owner', businessNumber: 'biz' },
    });
    expect(f.transactions.addSourceToBill).toHaveBeenCalledWith(
      42,
      'card',
      'card',
      'owner',
      7,
    );
  });
  it('never associates an account outside the selected owned business', async () => {
    const f = fixture();
    await expect(
      f.service.assign(req, '7', { businessNumber: 'biz', billId: 999 }),
    ).rejects.toThrow();
    expect(f.transactions.addSourceToBill).not.toHaveBeenCalled();
  });
  it('reports introduction readiness separately for each owned business', async () => {
    const f = fixture();
    f.scope.directory.push({ businessNumber: 'second', businessName: 'עסק שני', businessType: 'EXEMPT' });
    f.db.query.mockImplementation(async (sql) => sql.includes('AS understood') ? [
      { businessNumber: 'biz', businessType: 'LICENSED', vatReportingType: 'MONTHLY_REPORT', understood: 1 },
      { businessNumber: 'second', businessType: 'EXEMPT', vatReportingType: null, understood: 0 },
    ] : []);
    const result = await f.service.read(req, 'biz');
    expect(result.businesses.map(b => [b.number, b.introductionReady]))
      .toEqual([['biz', true], ['second', false]]);
  });
  it('creates owner-scoped business/home/mixed defaults idempotently under the owner lock', async () => {
    const f = fixture(),
      saved: any[] = [];
    f.repo.findOne.mockImplementation(
      async (options) =>
        saved.find((b) =>
          Object.entries(options.where).every(([k, v]) => b[k] === v),
        ) || null,
    );
    f.repo.save.mockImplementation(async (row) => {
      const value = { ...row, id: 100 + saved.length };
      saved.push(value);
      return value;
    });
    await f.service.defaults(req, { businessNumber: 'biz' });
    await f.service.defaults(req, { businessNumber: 'biz' });
    expect(saved).toHaveLength(2);
    await f.service.defaults(req, { businessNumber: 'biz', includeMixed: true });
    await f.service.defaults(req, { businessNumber: 'biz', includeMixed: true });
    expect(saved).toHaveLength(3);
    expect(saved.map((s) => s.usageType)).toEqual(['business', 'home', 'mixed']);
    expect(
      saved.every((s) => s.userId === 'owner' && s.businessNumber === 'biz'),
    ).toBe(true);
  });

  it('starts map preparation only after accepted understanding and does not wait for it', async () => {
    const f = fixture(),
      accept = jest.fn().mockResolvedValue({ accepted: true });
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => (finish = resolve));
    const warm = jest.fn(() => pending);
    (f.service as any).understanding = { accept };
    (f.service as any).classificationPreview = { prewarmForOnboarding: warm };
    jest.spyOn(f.service, 'read').mockResolvedValue({ ready: true } as any);
    await expect(
      f.service.acceptUnderstanding(req, {
        businessNumber: 'biz',
        continuation: 'signed',
      }),
    ).resolves.toEqual({ ready: true });
    expect(accept).toHaveBeenCalled();
    expect(warm).toHaveBeenCalledWith(
      expect.objectContaining({
        firebaseId: 'owner',
        actorFirebaseId: 'owner',
      }),
      'biz',
    );
    finish();
    await pending;
  });
  it('does not prewarm rejected confirmations and treats preparation failure as optional', async () => {
    const f = fixture(),
      accept = jest.fn().mockRejectedValue(new Error('invalid signature')),
      warm = jest.fn().mockRejectedValue(new Error('model unavailable'));
    (f.service as any).understanding = { accept };
    (f.service as any).classificationPreview = { prewarmForOnboarding: warm };
    await expect(
      f.service.acceptUnderstanding(req, {
        businessNumber: 'biz',
        continuation: 'invalid',
      }),
    ).rejects.toThrow('invalid signature');
    expect(warm).not.toHaveBeenCalled();
    accept.mockResolvedValue({ accepted: true });
    jest.spyOn(f.service, 'read').mockResolvedValue({ ready: true } as any);
    await expect(
      f.service.acceptUnderstanding(req, {
        businessNumber: 'biz',
        continuation: 'signed',
      }),
    ).resolves.toEqual({ ready: true });
    await new Promise(setImmediate);
  });
});
