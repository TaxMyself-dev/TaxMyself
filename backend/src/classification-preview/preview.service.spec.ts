import { ConflictException, ForbiddenException } from '@nestjs/common';
import { bulkInput, MAX_PREVIEW_INPUT_CHARS } from './bulk-preview.domain';
import { ClassificationPreviewService } from './preview.service';
const user = {
  firebaseId: 'preview-test-owner',
  actorFirebaseId: 'preview-test-owner',
  businessNumber: null,
  delegationScopes: [],
  isDelegatedAccess: false,
  isAdminImpersonation: false,
};
const env = { ...process.env };
function fixture() {
  const profile = {
    id: 'profile',
    version: 3,
    activity: 'עריכה לשונית',
    workplace: 'מהבית',
    field_states: { activity: 'known', workplace: 'known' },
  };
  const row: any = {
    id: 7,
    externalTransactionId: 'onboarding-exempt-payment-2',
    merchantName: 'מנוי תוכנת עריכה',
    note: 'סינתטי',
    amount: -118,
    currency: 'ILS',
    date: '2026-11-03',
    sourceId: 1,
    accountId: 2,
    accountName: 'עסק',
    accountPurpose: 'business',
    accountBusiness: '999410012',
    currentCategory: 'CURRENT_NOT_MODEL_INPUT',
    currentSubCategory: null,
  };
  const db: any = {
    query: jest.fn(async (sql: string, args: any[]) => {
      if (!/^SELECT /i.test(sql)) throw Error('WRITE_FORBIDDEN');
      if (sql.startsWith('SELECT DATABASE'))
        return [{ database: 'keepintax-dev' }];
      if (sql.includes('FROM demo_connection_attempt'))
        return [
          {
            owner_uid: user.firebaseId,
            fixture_key: 'exempt',
            business_number: '999410012',
            generation: 1,
            payload: { fixtureVersion: 1, syntheticOpenBanking: true },
            email: 'demo+onboarding-exempt@keepintax.local',
            id: '999410012',
            role: 'REGULAR',
          },
        ];
      if (sql.includes('FROM agent_onboarding_profiles')) return [profile];
      if (sql.includes('FROM agent_onboarding_facts'))
        return [
          {
            id: 'story',
            statement: 'תיאור העסק (אונבורדינג): אני עורכת ספרים',
          },
        ];
      if (sql.includes('FROM full_transactions_cache')) {
        expect(args[0]).toBe(user.firebaseId);
        return [{ ...row }];
      }
      throw Error('UNEXPECTED_QUERY');
    }),
  };
  const domain: any = {
    assertAiAccess: jest.fn(async () => {}),
    ownerBusinesses: jest.fn(async () => [
      { businessNumber: '999410012', businessName: 'דמו עריכה' },
    ]),
  };
  const model: any = {
    activityMap: jest.fn(async () => ({
      summary: 'עריכה',
      offerings: [],
      activities: [],
      operatingContext: [],
      resources: [],
      unknowns: [
        {
          question: 'מה תהליך העבודה?',
          importance: 'refinement',
          limits: 'דיוק תהליך העבודה',
          sourceIds: [],
        },
      ],
    })),
    decide: jest.fn(async (_input, live) => {
      await live();
      return {
        purpose: 'business',
        reason: 'מתאים לתחום העריכה',
        question: null,
        missingInformation: [],
        evidence: [
          { sourceId: 'profile:activity', quote: 'עריכה לשונית' },
          { sourceId: 'transaction', quote: 'מנוי תוכנת עריכה' },
        ],
      };
    }),
  };
  const catalogs: any = { read: jest.fn(async () => [] as any[]) };
  const service = new ClassificationPreviewService(db, domain, model, catalogs);
  return { db, domain, model, service, profile, row, catalogs };
}
const request = (snapshot: any) => ({
  businessNumber: snapshot.businessNumber,
  transactionId: snapshot.rows[0].id,
  snapshotId: snapshot.rows[0].snapshotId,
});
describe('purpose preview isolation', () => {
  it.each(['exempt', 'licensed'])('never calls a live model for %s webinar sessions', async key => {
    const f = fixture();
    const uid = 'onboarding-demo-' + key + '-v1';
    const demo = { ...user, firebaseId: uid, actorFirebaseId: uid };
    await f.service.prewarmForOnboarding(demo, '999410012');
    await expect(f.service.read(demo)).rejects.toThrow('LIVE_PREVIEW_DISABLED_FOR_DEMO');
    await expect(f.service.bulkForAutomation(demo, {})).rejects.toThrow('LIVE_PREVIEW_DISABLED_FOR_DEMO');
    expect(f.model.activityMap).not.toHaveBeenCalled();
    expect(f.model.decide).not.toHaveBeenCalled();
  });
  beforeEach(() => {
    process.env.DB_DATABASE = 'keepintax-dev';
    process.env.ONBOARDING_DEMO_ENABLED = 'true';
  });
  afterEach(() => {
    process.env.DB_DATABASE = env.DB_DATABASE;
    if (env.ONBOARDING_DEMO_ENABLED === undefined)
      delete process.env.ONBOARDING_DEMO_ENABLED;
    else process.env.ONBOARDING_DEMO_ENABLED = env.ONBOARDING_DEMO_ENABLED;
  });
  it('reads owned rows and passes saved story, never existing categories, to the model', async () => {
    const f = fixture(),
      snapshot = await f.service.read(user, '999410012');
    const result = await f.service.decide(user, request(snapshot));
    expect(result.readOnly).toBe(true);
    const input = f.model.decide.mock.calls[0][0];
    expect(JSON.stringify(input)).toContain('אני עורכת ספרים');
    expect(input.activityMap.summary).toBe('עריכה');
    expect(f.db.query).toHaveBeenCalledWith(
      expect.stringContaining('answer_state=?'),
      ['profile', 'business', 'active', 'known'],
    );
    expect(JSON.stringify(input)).not.toContain('CURRENT_NOT_MODEL_INPUT');
    expect(
      f.db.query.mock.calls.every(([sql]) => sql.startsWith('SELECT ')),
    ).toBe(true);
  });
  it('rejects delegates, nonowned businesses, disabled/prod environment and missing AI before model calls', async () => {
    const f = fixture();
    await expect(
      f.service.read({ ...user, isDelegatedAccess: true }, '999410012'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(f.service.read(user, '999410020')).rejects.toThrow();
    process.env.DB_DATABASE = 'keepintax-prod';
    await expect(f.service.read(user, '999410012')).rejects.toThrow();
    process.env.DB_DATABASE = 'keepintax-dev';
    f.domain.assertAiAccess.mockRejectedValueOnce(new ForbiddenException());
    await expect(f.service.read(user, '999410012')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(f.model.decide).not.toHaveBeenCalled();
  });
  it('supports non-demo owners without a demo flag or fixture query and scopes rows to the selected business', async () => {
    delete process.env.ONBOARDING_DEMO_ENABLED;
    const f = fixture();
    const ordinary = {
      ...user,
      firebaseId: 'ordinary-owner',
      actorFirebaseId: 'ordinary-owner',
    };
    f.db.query.mockImplementation(async (sql, args) => {
      if (sql.includes('demo_connection_attempt'))
        throw Error('DEMO_QUERY_FORBIDDEN');
      if (sql.startsWith('SELECT DATABASE'))
        return [{ database: 'keepintax-dev' }];
      if (sql.includes('FROM agent_onboarding_profiles')) return [f.profile];
      if (sql.includes('FROM agent_onboarding_facts')) return [];
      if (sql.includes('FROM full_transactions_cache')) {
        expect(args).toEqual(['ordinary-owner', '999410012']);
        expect(sql).toContain(
          '(b.businessNumber=? OR b.businessNumber IS NULL)',
        );
        expect(sql).toContain(
          'ORDER BY c.transactionDate DESC,c.id DESC LIMIT 300',
        );
        expect(sql).not.toContain('externalTransactionId IN');
        return [f.row];
      }
      throw Error('UNEXPECTED_QUERY');
    });
    expect((await f.service.read(ordinary)).rows).toHaveLength(1);
  });
  it('rejects an actual non-DEV database even if configuration says DEV', async () => {
    const f = fixture(),
      original = f.db.query.getMockImplementation();
    f.db.query.mockImplementation(async (sql, args) =>
      sql.startsWith('SELECT DATABASE')
        ? [{ database: 'other' }]
        : original(sql, args),
    );
    await expect(f.service.read(user)).rejects.toThrow('מסד');
    expect(f.model.decide).not.toHaveBeenCalled();
  });
  it('forwards explicit household/business/mixed account context without changing source or classification', async () => {
    for (const purpose of ['home', 'business', 'mixed']) {
      const f = fixture();
      f.row.accountPurpose = purpose;
      const snapshot = await f.service.read(user);
      await f.service.decide(user, request(snapshot));
      const account = f.model.decide.mock.calls[0][0].sources.find(
        (s) => s.id === 'account',
      );
      expect(!!f.model.decide.mock.calls[0][0].businessDefault).toBe(purpose === 'business');
      expect(account.text).toContain('אופי פעילות שהמשתמש בחר: ' + purpose);
      expect(
        f.db.query.mock.calls.every(([sql]) => sql.startsWith('SELECT ')),
      ).toBe(true);
    }
  });
  it('uses the same business default for bank and card and rejects a late manual decision', async () => {
    const f = fixture();
    for (const [id, sourceType] of ['BANK_ACCOUNT', 'CREDIT_CARD'].entries()) {
      Object.assign(f.row, { sourceId: id + 1, sourceType, classificationSource: 'SYSTEM' });
      const snapshot = await f.service.read(user);
      await f.service.decide(user, request(snapshot));
      expect(f.model.decide.mock.calls[id][0].businessDefault).toBe(true);
    }
    const snapshot = await f.service.read(user);
    f.model.decide.mockImplementationOnce(async () => {
      f.row.classificationSource = 'USER';
      return {};
    });
    await expect(f.service.decide(user, request(snapshot))).rejects.toThrow(ConflictException);
  });
  it('builds a profile-only map without passing merchants, accounts or existing classifications', async () => {
    const f = fixture(),
      snapshot = await f.service.read(user);
    f.model.activityMap = jest.fn(async () => ({
      summary: 'עריכה לשונית',
      offerings: [],
      operatingContext: [],
      activities: [],
      resources: [],
      unknowns: [
        {
          question: 'מה תהליך העבודה?',
          importance: 'essential',
          limits: 'להבנת הפעילות',
          sourceIds: [],
        },
      ],
    }));
    const result = await f.service.buildMap(user, {
      businessNumber: snapshot.businessNumber,
      profileSnapshotId: snapshot.profileSnapshotId,
    });
    expect(result.readOnly).toBe(true);
    expect(f.model.activityMap.mock.calls[0][0]).toEqual(snapshot.profile);
    expect(JSON.stringify(f.model.activityMap.mock.calls[0][0])).not.toContain(
      'מנוי תוכנת עריכה',
    );
    expect(f.model.decide).not.toHaveBeenCalled();
    expect(
      f.db.query.mock.calls.every(([sql]) => sql.startsWith('SELECT ')),
    ).toBe(true);
  });
  it('rejects forged profile content and stale profiles before map calls', async () => {
    const f = fixture(),
      snapshot = await f.service.read(user);
    f.model.activityMap = jest.fn();
    await expect(
      f.service.buildMap(user, {
        businessNumber: snapshot.businessNumber,
        profileSnapshotId: snapshot.profileSnapshotId,
        profile: [],
      }),
    ).rejects.toThrow('לא תקינה');
    f.profile.activity = 'פעילות אחרת';
    await expect(
      f.service.buildMap(user, {
        businessNumber: snapshot.businessNumber,
        profileSnapshotId: snapshot.profileSnapshotId,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(f.model.activityMap).not.toHaveBeenCalled();
  });
  it('discards a map if the profile changes during model generation', async () => {
    const f = fixture(),
      snapshot = await f.service.read(user);
    f.model.activityMap = jest.fn(async (_sources, _missing, live) => {
      f.profile.activity = 'פעילות חדשה';
      await live();
    });
    await expect(
      f.service.buildMap(user, {
        businessNumber: snapshot.businessNumber,
        profileSnapshotId: snapshot.profileSnapshotId,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
  it('rejects revoked AI access after generation and does not return a map', async () => {
    const f = fixture(),
      snapshot = await f.service.read(user);
    f.model.activityMap = jest.fn(async () => {
      f.domain.assertAiAccess.mockRejectedValueOnce(new ForbiddenException());
      return {};
    });
    await expect(
      f.service.buildMap(user, {
        businessNumber: snapshot.businessNumber,
        profileSnapshotId: snapshot.profileSnapshotId,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('reports missing activity without a model call when the saved profile is empty', async () => {
    const f = fixture(),
      original = f.db.query.getMockImplementation();
    f.db.query.mockImplementation((sql, args) =>
      sql.includes('FROM agent_onboarding_profiles') ? [] : original(sql, args),
    );
    f.model.activityMap = jest.fn();
    const snapshot = await f.service.read(user);
    const result = await f.service.buildMap(user, {
      businessNumber: snapshot.businessNumber,
      profileSnapshotId: snapshot.profileSnapshotId,
    });
    expect(result.modelCalled).toBe(false);
    expect(result.map.activities).toEqual([]);
    expect(result.map.unknowns).toHaveLength(1);
    expect(f.model.activityMap).not.toHaveBeenCalled();
  });
  it('shares the owner lock with classification and releases it after map failure', async () => {
    const f = fixture(),
      snapshot = await f.service.read(user);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    f.model.activityMap = jest.fn(async () => {
      await gate;
      throw Error('PROVIDER_FAILED');
    });
    const pending = f.service.buildMap(user, {
      businessNumber: snapshot.businessNumber,
      profileSnapshotId: snapshot.profileSnapshotId,
    });
    await expect(
      f.service.decide(user, request(snapshot)),
    ).rejects.toBeInstanceOf(ConflictException);
    release();
    await expect(pending).rejects.toThrow('מפת הפעילות לא נבנתה');
    f.model.activityMap.mockResolvedValue({
      summary: 'עריכה',
      offerings: [],
      activities: [],
      operatingContext: [],
      resources: [],
      unknowns: [
        {
          question: 'מה תהליך העבודה?',
          importance: 'refinement',
          limits: 'דיוק תהליך העבודה',
          sourceIds: [],
        },
      ],
    });
    await expect(
      f.service.decide(user, request(snapshot)),
    ).resolves.toHaveProperty('readOnly', true);
  });
  it('reuses a server-generated map only for the same profile and rebuilds on change', async () => {
    const f = fixture();
    let snapshot = await f.service.read(user);
    await f.service.decide(user, request(snapshot));
    await f.service.decide(user, request(snapshot));
    expect(f.model.activityMap).toHaveBeenCalledTimes(1);
    f.profile.activity = 'תיקון מחשבים';
    snapshot = await f.service.read(user);
    await f.service.decide(user, request(snapshot));
    expect(f.model.activityMap).toHaveBeenCalledTimes(2);
    expect(f.model.decide.mock.calls[2][0].activityMap).toBeDefined();
    await expect(
      f.service.decide(user, { ...request(snapshot), activityMap: {} }),
    ).rejects.toThrow('לא תקינה');
  });
  it('fails closed when map construction fails instead of silently reverting to profile-only', async () => {
    const f = fixture(),
      snapshot = await f.service.read(user);
    f.model.activityMap.mockRejectedValueOnce(Error('MAP_FAILURE'));
    await expect(f.service.decide(user, request(snapshot))).rejects.toThrow(
      'הבדיקה לא הושלמה',
    );
    expect(f.model.decide).not.toHaveBeenCalled();
  });
  it('refuses stale fingerprints and arbitrary transaction ids', async () => {
    const f = fixture(),
      snapshot = await f.service.read(user);
    await expect(
      f.service.decide(user, {
        ...request(snapshot),
        snapshotId: '0'.repeat(64),
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      f.service.decide(user, { ...request(snapshot), transactionId: 99999 }),
    ).rejects.toThrow();
    expect(f.model.decide).not.toHaveBeenCalled();
  });
  it('does not call a model for unassigned sources or incoming payments', async () => {
    const f = fixture();
    f.row.accountId = null;
    let snapshot = await f.service.read(user);
    expect((await f.service.decide(user, request(snapshot))).modelCalled).toBe(
      false,
    );
    f.row.accountId = 2;
    f.row.amount = 100;
    snapshot = await f.service.read(user);
    await expect(f.service.decide(user, request(snapshot))).rejects.toThrow();
    expect(f.model.decide).not.toHaveBeenCalled();
  });
  it('discards results if profile, assignment or permission changes during the call', async () => {
    const f = fixture(),
      snapshot = await f.service.read(user);
    f.model.decide.mockImplementationOnce(async (_input, live) => {
      f.profile.activity = 'פעילות חדשה';
      await live();
    });
    await expect(
      f.service.decide(user, request(snapshot)),
    ).rejects.toBeInstanceOf(ConflictException);
    const next = await f.service.read(user);
    f.model.decide.mockImplementationOnce(async (_input, live) => {
      f.domain.assertAiAccess.mockRejectedValueOnce(new ForbiddenException());
      await live();
    });
    await expect(f.service.decide(user, request(next))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
  it('returns no label on provider failure and releases the owner lock without retrying', async () => {
    const f = fixture(),
      snapshot = await f.service.read(user);
    f.model.decide.mockRejectedValueOnce(Error('UNKNOWN_PROVIDER_FAILURE'));
    await expect(f.service.decide(user, request(snapshot))).rejects.toThrow(
      'הבדיקה לא הושלמה',
    );
    expect(f.model.decide).toHaveBeenCalledTimes(1);
    f.model.activityMap.mockResolvedValue({
      summary: 'עריכה',
      offerings: [],
      activities: [],
      operatingContext: [],
      resources: [],
      unknowns: [
        {
          question: 'מה תהליך העבודה?',
          importance: 'refinement',
          limits: 'דיוק תהליך העבודה',
          sourceIds: [],
        },
      ],
    });
    await expect(
      f.service.decide(user, request(snapshot)),
    ).resolves.toHaveProperty('readOnly', true);
  });
  it('binds explicit answers to the selected transaction without saving profile facts', async () => {
    const f = fixture(),
      snapshot = await f.service.read(user);
    await f.service.decide(user, {
      ...request(snapshot),
      answer: 'רכשתי תוכנה לעריכת ספרי לקוחות',
    });
    expect(f.model.decide.mock.calls[0][0].sources).toContainEqual({
      id: 'answer',
      text: 'רכשתי תוכנה לעריכת ספרי לקוחות',
    });
    await expect(
      f.service.decide(user, { ...request(snapshot), owner: 'someone-else' }),
    ).rejects.toThrow();
  });
});

describe('bounded preview batch', () => {
  beforeEach(() => {
    process.env.DB_DATABASE = 'keepintax-dev';
  });
  afterEach(() => {
    process.env.DB_DATABASE = env.DB_DATABASE;
  });
  function batchFixture() {
    const f = fixture(),
      original = f.db.query.getMockImplementation();
    f.db.query.mockImplementation(async (sql, args) =>
      sql.includes('FROM full_transactions_cache')
        ? Array.from({ length: 3 }, (_, i) => ({
            ...f.row,
            id: 7 + i,
            externalTransactionId: 'row-' + i,
          }))
        : original(sql, args),
    );
    return f;
  }
  const body = (snapshot: any) => ({
    businessNumber: snapshot.businessNumber,
    requests: snapshot.rows.map((r) => ({
      transactionId: r.id,
      snapshotId: r.snapshotId,
    })),
  });
  it('runs at most three workers, builds one map, retains the owner lock and keeps answers scoped to their row', async () => {
    const f = batchFixture(),
      snapshot = await f.service.read(user);
    let release!: () => void,
      active = 0,
      peak = 0;
    const gate = new Promise<void>((resolve) => (release = resolve)),
      original = f.model.decide.getMockImplementation();
    f.model.decide.mockImplementation(async (input, live) => {
      active++;
      peak = Math.max(peak, active);
      await gate;
      try {
        return await original(input, live);
      } finally {
        active--;
      }
    });
    const payload: any = body(snapshot);
    payload.requests[1].answer = 'לתנועה השנייה בלבד';
    const pending = f.service.batch(user, payload);
    await new Promise(setImmediate);
    expect(peak).toBe(3);
    expect(f.model.activityMap).toHaveBeenCalledTimes(1);
    await expect(
      f.service.decide(user, request(snapshot)),
    ).rejects.toBeInstanceOf(ConflictException);
    release();
    const result = await pending;
    expect(result.results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(f.model.decide).toHaveBeenCalledTimes(3);
    const inputs = f.model.decide.mock.calls.map((c) => c[0]);
    expect(
      inputs.filter((i) => i.sources.some((s) => s.id === 'answer')),
    ).toHaveLength(1);
    expect(inputs[1].sources).toContainEqual({
      id: 'answer',
      text: 'לתנועה השנייה בלבד',
    });
    expect(
      f.db.query.mock.calls.every(([sql]) => sql.startsWith('SELECT ')),
    ).toBe(true);
  });
  it('rejects oversized, duplicate and forged batches before any model call', async () => {
    const f = batchFixture(),
      snapshot = await f.service.read(user),
      payload = body(snapshot);
    await expect(
      f.service.batch(user, {
        ...payload,
        requests: [...payload.requests, payload.requests[0]],
      }),
    ).rejects.toThrow('לא תקינה');
    await expect(
      f.service.batch(user, {
        ...payload,
        requests: [payload.requests[0], payload.requests[0]],
      }),
    ).rejects.toThrow('לא תקינה');
    await expect(
      f.service.batch(user, { ...payload, owner: 'other' }),
    ).rejects.toThrow('לא תקינה');
    expect(f.model.decide).not.toHaveBeenCalled();
  });
  it('keeps valid partial results and sanitizes a failed worker without retrying it', async () => {
    const f = batchFixture(),
      snapshot = await f.service.read(user);
    f.model.decide.mockRejectedValueOnce(
      Object.assign(Error('SECRET_RAW'), {
        previewOutput: { secret: 'SECRET_RAW' },
      }),
    );
    const result = await f.service.batch(user, body(snapshot));
    expect(result.results.map((r) => r.status)).toEqual([503, 200, 200]);
    expect(f.model.decide).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(result)).not.toContain('SECRET_RAW');
  });
  it('does not publish proposals if a profile changes while workers are in flight', async () => {
    const f = batchFixture(),
      snapshot = await f.service.read(user);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve)),
      original = f.model.decide.getMockImplementation();
    f.model.decide.mockImplementation(async (input, live) => {
      await gate;
      return original(input, live);
    });
    const pending = f.service.batch(user, body(snapshot));
    await new Promise(setImmediate);
    f.profile.activity = 'פעילות חדשה';
    release();
    const result = await pending;
    expect(
      result.results.every((r) => r.status === 409 && !('result' in r)),
    ).toBe(true);
  });
  it('rechecks revoked AI permission before returning batch output and releases the owner lock', async () => {
    const f = batchFixture(),
      snapshot = await f.service.read(user);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve)),
      original = f.model.decide.getMockImplementation();
    f.model.decide.mockImplementation(async (input, live) => {
      await gate;
      return original(input, live);
    });
    const pending = f.service.batch(user, body(snapshot));
    await new Promise(setImmediate);
    f.domain.assertAiAccess.mockRejectedValue(new ForbiddenException());
    release();
    await expect(pending).rejects.toBeInstanceOf(ForbiddenException);
    f.domain.assertAiAccess.mockResolvedValue(undefined);
    await expect(f.service.read(user)).resolves.toHaveProperty(
      'readOnly',
      true,
    );
  });
});

describe('catalog snapshot isolation', () => {
  const old = process.env.DB_DATABASE;
  beforeEach(() => {
    process.env.DB_DATABASE = 'keepintax-dev';
  });
  afterEach(() => {
    process.env.DB_DATABASE = old;
  });
  it('passes current catalog into inference and keeps mapping-only changes stale', async () => {
    const f = fixture(),
      option = {
        subCategoryId: 11,
        categoryId: 2,
        categoryName: 'עסק',
        subCategoryName: 'ציוד',
        isPrivate: false,
        mappingStatus: 'ready',
        reportScope: 'pnl',
      };
    f.catalogs.read.mockResolvedValue([option]);
    const snapshot = await f.service.read(user);
    await f.service.decide(user, request(snapshot));
    expect(f.model.decide.mock.calls[0][0].catalog).toEqual([option]);
    f.catalogs.read.mockResolvedValue([
      { ...option, mappingStatus: 'missing_mapping' },
    ]);
    await expect(f.service.decide(user, request(snapshot))).rejects.toThrow(
      ConflictException,
    );
  });
  it('refuses catalog changes during provider work and never publishes stale pair', async () => {
    const f = fixture();
    const snapshot = await f.service.read(user);
    f.model.decide.mockImplementationOnce(async (_input, live) => {
      f.catalogs.read.mockResolvedValue([{ subCategoryId: 11 }]);
      await live();
    });
    await expect(f.service.decide(user, request(snapshot))).rejects.toThrow(
      ConflictException,
    );
  });
});

describe('provider bulk preview', () => {
  beforeEach(() => {
    process.env.DB_DATABASE = 'keepintax-dev';
  });
  afterEach(() => {
    process.env.DB_DATABASE = env.DB_DATABASE;
  });
  const setup = (count = 54) => {
    const f = fixture(),
      original = f.db.query.getMockImplementation();
    f.db.query.mockImplementation(async (sql, args) =>
      sql.includes('FROM full_transactions_cache')
        ? Array.from({ length: count }, (_, i) => ({
            ...f.row,
            id: 7 + i,
            externalTransactionId: 'bulk-' + i,
          }))
        : original(sql, args),
    );
    f.model.decideMany = jest.fn(async (entries, live) => {
      await live();
      return entries.map((e) => ({
        id: e.id,
        decision: {
          purpose: 'business',
          reason: 'עריכה',
          question: null,
          missingInformation: [],
          evidence: [],
        },
      }));
    });
    return f;
  };
  const body = (s: any) => ({
    businessNumber: s.businessNumber,
    requests: s.rows.map((r) => ({
      transactionId: r.id,
      snapshotId: r.snapshotId,
    })),
  });
  it('keeps the pull window on every onboarding model read without narrowing ordinary automation', async () => {
    const f = setup(2);
    const range = { from: '2026-10-01', to: '2026-12-26' };
    const snapshot = await f.service.readForAutomation(user, '999410012', [], range);
    await f.service.bulkForAutomation(user, body(snapshot), { onboardingRange: range });
    const statements = () => f.db.query.mock.calls.map(([sql]) => sql as string)
      .filter(sql => sql.includes('FROM full_transactions_cache'));
    expect(statements().length).toBeGreaterThanOrEqual(3);
    for (const sql of statements()) {
      expect(sql).toContain("c.transactionDate >= '2026-10-01'");
      expect(sql).toContain("c.transactionDate < DATE_ADD('2026-12-26', INTERVAL 1 DAY)");
    }
    f.db.query.mockClear();
    await f.service.readForAutomation(user, '999410012');
    expect(statements()).toHaveLength(1);
    expect(statements()[0]).not.toContain('c.transactionDate >=');
  });

  it('makes three 18-row model calls, builds one map, holds owner lock and scopes row answers', async () => {
    const f = setup(),
      snapshot = await f.service.read(user),
      payload: any = body(snapshot);
    payload.requests[1].answer = 'לתנועה הזאת בלבד';
    let active = 0,
      peak = 0,
      release!: () => void;
    const gate = new Promise<void>((r) => (release = r)),
      original = f.model.decideMany.getMockImplementation();
    f.model.decideMany.mockImplementation(async (...args) => {
      active++;
      peak = Math.max(active, peak);
      await gate;
      try {
        return await original(...args);
      } finally {
        active--;
      }
    });
    const pending = f.service.bulk(user, payload);
    await new Promise(setImmediate);
    expect(peak).toBe(3);
    await expect(f.service.decide(user, request(snapshot))).rejects.toThrow(
      ConflictException,
    );
    release();
    const result = await pending;
    expect(result.results).toHaveLength(54);
    expect(result.results.every((r) => r.status === 200)).toBe(true);
    expect(f.model.decideMany.mock.calls.map((c) => c[0].length)).toEqual([
      18, 18, 18,
    ]);
    expect(f.model.decide).not.toHaveBeenCalled();
    expect(f.model.activityMap).toHaveBeenCalledTimes(1);
    const inputs = f.model.decideMany.mock.calls.flatMap((c) => c[0]);
    expect(
      inputs
        .filter((e) => e.input.sources.some((s) => s.id === 'answer'))
        .map((e) => e.id),
    ).toEqual([8]);
  });
  it('splits bulky input before the provider without dropping sources or row results', async () => {
    const f = setup(18);
    const query = f.db.query.getMockImplementation();
    const note = 'פרטי תנועה "מלאים"\n'.repeat(100);
    f.db.query.mockImplementation(async (sql, args) => {
      const result = await query(sql, args);
      return sql.includes('FROM full_transactions_cache')
        ? result.map((row) => ({ ...row, note }))
        : result;
    });
    const snapshot = await f.service.readForAutomation(user, '999410012');
    const result = await f.service.bulkForAutomation(user, body(snapshot));
    const calls = f.model.decideMany.mock.calls.map(([entries]) => entries);
    expect(calls.length).toBeGreaterThan(1);
    for (const entries of calls) {
      expect(JSON.stringify(bulkInput(entries)).length).toBeLessThanOrEqual(
        MAX_PREVIEW_INPUT_CHARS,
      );
    }
    expect(calls.flat().map((entry) => entry.id)).toEqual(
      snapshot.rows.map((row) => row.id),
    );
    expect(
      calls
        .flat()
        .every((entry) =>
          entry.input.sources.some((source) => source.text.endsWith(note)),
        ),
    ).toBe(true);
    expect(result.results.map((row) => row.status)).toEqual(
      Array(18).fill(200),
    );
  });
  it('uses the grounded response only when the automation worker requests it', async () => {
    const f = setup(2);
    const snapshot = await f.service.readForAutomation(user, '999410012');
    await expect(f.service.bulk(user, body(snapshot), false, { groundedResponse: true }))
      .rejects.toThrow('INTERNAL_HANDOFF_ONLY');
    await f.service.bulkForAutomation(user, body(snapshot), { groundedResponse: true });
    expect(f.model.decideMany).toHaveBeenCalledWith(
      expect.any(Array), expect.any(Function), expect.objectContaining({ owner: user.firebaseId }),
      { compact: 'grounded', references: true },
    );
    f.model.decideMany.mockClear();
    await f.service.bulkForAutomation(user, body(snapshot));
    expect(f.model.decideMany.mock.calls[0][3]).toEqual({ references: true });
  });
  it('refills automation beyond 54 immediately, keeps 18-row calls and waits before unlocking', async () => {
    const f = setup(90),
      s = await f.service.readForAutomation(user, '999410012');
    const gates = Array.from({ length: 5 }, () => {
      let release!: () => void;
      const wait = new Promise<void>((r) => (release = r));
      return { wait, release };
    });
    let active = 0,
      peak = 0,
      index = 0;
    const original = f.model.decideMany.getMockImplementation();
    f.model.decideMany.mockImplementation(async (...args) => {
      const own = index++;
      peak = Math.max(peak, ++active);
      try {
        await gates[own].wait;
        return await original(...args);
      } finally {
        active--;
      }
    });
    const admission = jest.fn(async () => undefined);
    const pending = f.service.bulkForAutomation(user, body(s), {
      beforeSend: admission,
    });
    await new Promise(setImmediate);
    expect(index).toBe(3);
    gates[0].release();
    await new Promise(setImmediate);
    expect(index).toBe(4);
    await expect(f.service.decide(user, request(s))).rejects.toBeInstanceOf(
      ConflictException,
    );
    gates[3].release();
    await new Promise(setImmediate);
    expect(index).toBe(5);
    expect(active).toBe(3);
    gates.forEach((g) => g.release());
    const result = await pending;
    expect(peak).toBe(3);
    expect(result.results.map((r) => r.transactionId)).toEqual(
      s.rows.map((r) => r.id),
    );
    expect(result.results.every((r) => r.status === 200)).toBe(true);
    expect(f.model.decideMany.mock.calls.map((c) => c[0].length)).toEqual([
      18, 18, 18, 18, 18,
    ]);
    expect(f.model.activityMap).toHaveBeenCalledTimes(1);
    expect(admission.mock.calls.length).toBeGreaterThan(3);
  });
  it('keeps non-admitted automation groups pending and avoids map work after the deadline', async () => {
    const f = setup(90),
      s = await f.service.readForAutomation(user, '999410012');
    let allowed = true,
      calls = 0;
    const original = f.model.decideMany.getMockImplementation();
    f.model.decideMany.mockImplementation(async (...args) => {
      if (++calls === 3) allowed = false;
      return original(...args);
    });
    const result = await f.service.bulkForAutomation(user, body(s), {
      canStart: () => allowed,
    });
    expect(f.model.decideMany).toHaveBeenCalledTimes(3);
    expect(result.results.filter((r) => r.deferred)).toHaveLength(36);
    expect(result.results.filter((r) => r.status === 200)).toHaveLength(54);
    f.model.activityMap.mockClear();
    f.model.decideMany.mockClear();
    const later = await f.service.bulkForAutomation(user, body(s), {
      canStart: () => false,
    });
    expect(later.results.every((r) => r.deferred && r.status === 202)).toBe(
      true,
    );
    expect(f.model.activityMap).not.toHaveBeenCalled();
    expect(f.model.decideMany).not.toHaveBeenCalled();
  });
  it('checks admission before sends and refuses publication after consent changes', async () => {
    const f = setup(72),
      s = await f.service.readForAutomation(user, '999410012');
    let allowed = true;
    const original = f.model.decideMany.getMockImplementation();
    f.model.decideMany.mockImplementation(async (...args) => {
      const out = await original(...args);
      allowed = false;
      return out;
    });
    const beforeSend = jest.fn(async () => {
      if (!allowed) throw new ConflictException('CONSENT_CHANGED');
    });
    await expect(
      f.service.bulkForAutomation(user, body(s), { beforeSend }),
    ).rejects.toThrow('CONSENT_CHANGED');
    expect(beforeSend.mock.calls.length).toBeGreaterThan(1);
    await expect(
      f.service.readForAutomation(user, '999410012'),
    ).resolves.toBeDefined();
  });
  it('bounds the internal window to 300 and preserves successful rolling groups after a provider failure', async () => {
    const f = setup(90),
      s = await f.service.readForAutomation(user, '999410012');
    const query = f.db.query.getMockImplementation();
    f.db.query.mockImplementation(async (sql, args) => {
      if (sql.startsWith('SELECT m.map_json')) return [];
      if (sql.startsWith('INSERT INTO agent_onboarding_activity_maps')) return { affectedRows: 1 };
      return query(sql, args);
    });
    const warn = jest.spyOn((f.service as any).logger, 'warn').mockImplementation(() => {});
    f.model.decideMany.mockRejectedValueOnce(Error('RAW_SECRET'));
    const result = await f.service.bulkForAutomation(user, body(s));
    expect(f.model.decideMany).toHaveBeenCalledTimes(5);
    expect(result.results.filter((r) => r.status === 503)).toHaveLength(18);
    expect(result.results.filter((r) => r.status === 200)).toHaveLength(72);
    expect(JSON.stringify(result)).not.toContain('RAW_SECRET');
    expect(warn).toHaveBeenCalledTimes(18);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({
      event: 'ONBOARDING_CLASSIFICATION_NO_PROPOSAL',
      stage: 'model_batch', status: 503, reason: 'UNEXPECTED_ERROR',
    }));
    expect(JSON.stringify(warn.mock.calls)).not.toContain('RAW_SECRET');
    const tooMany = Array.from({ length: 301 }, (_, i) => ({
      ...body(s).requests[0],
      transactionId: i + 1,
    }));
    await expect(
      f.service.bulkForAutomation(user, {
        businessNumber: s.businessNumber,
        requests: tooMany,
      }),
    ).rejects.toThrow();
    expect(f.model.decideMany).toHaveBeenCalledTimes(5);
  });
  it('hands a complete fast group to persistence before slow peers finish and refills even while saving is blocked', async () => {
    const f = setup(90),
      snapshot = await f.service.readForAutomation(user, '999410012');
    const saved = new Set<number>();
    const query = f.db.query.getMockImplementation();
    f.db.query.mockImplementation(async (sql, args) => {
      const result = await query(sql, args);
      return sql.includes('FROM full_transactions_cache')
        ? result.filter((r) => !saved.has(r.id))
        : result;
    });
    const gate = () => {
      let release!: () => void;
      const wait = new Promise<void>((r) => (release = r));
      return { wait, release };
    };
    const gates = Array.from({ length: 5 }, gate),
      writeGate = gate();
    let called = 0,
      active = 0,
      peak = 0,
      finished = false;
    const original = f.model.decideMany.getMockImplementation();
    f.model.decideMany.mockImplementation(async (...args) => {
      const index = called++;
      peak = Math.max(peak, ++active);
      try {
        await gates[index].wait;
        return await original(...args);
      } finally {
        active--;
      }
    });
    const handed: number[] = [];
    const pending = f.service
      .bulkForAutomation(user, body(snapshot), {
        onGroup: async (entries, validate) => {
          handed.push(entries[0].transactionId);
          await writeGate.wait;
          await validate();
          entries
            .filter((e) => e.status === 200 && e.result?.decision)
            .forEach((e) => saved.add(e.transactionId));
        },
      })
      .finally(() => {
        finished = true;
      });
    await new Promise(setImmediate);
    expect(called).toBe(3);
    gates[0].release();
    await new Promise(setImmediate);
    expect(called).toBe(4);
    expect(handed).toHaveLength(1);
    expect(saved.size).toBe(0);
    writeGate.release();
    await new Promise(setImmediate);
    expect(saved.size).toBe(18);
    expect(finished).toBe(false);
    expect(active).toBe(3);
    // These rows disappear from the pending query because this run saved them.
    // Other rows must still be freshly checked, rather than invalidated wholesale.
    gates[3].release();
    await new Promise(setImmediate);
    expect(called).toBe(5);
    gates.forEach((g) => g.release());
    const result = await pending;
    expect(saved.size).toBe(90);
    expect(peak).toBe(3);
    expect(new Set(handed).size).toBe(5);
    expect(result.readOnly).toBe(false);
    expect(result.results.every((r) => r.status === 200)).toBe(true);
  });
  it('provides evidence from matching charges in one model decision', async () => {
    const f = setup(2);
    const snapshot = await f.service.readForAutomation(user, '999410012');
    const { requests, businessNumber } = body(snapshot);
    await f.service.bulkForAutomation(user, { businessNumber, requests: requests.slice(0, 1) }, {
      groupMembers: new Map([[requests[0].transactionId, requests.slice(1)]]),
    });
    expect(f.model.decideMany).toHaveBeenCalledTimes(1);
    const [entries] = f.model.decideMany.mock.calls[0];
    expect(entries.map(entry => entry.id)).toEqual([requests[0].transactionId]);
    expect(entries[0].input.sources.some(source => source.id.startsWith('group:' + requests[1].transactionId + ':'))).toBe(true);
  });
  it('splits oversized recurring evidence into complete individual inputs within the bulk budget', async () => {
    const f = setup(20);
    const query = f.db.query.getMockImplementation();
    const note = 'פרטי תנועה "מלאים" '.repeat(100);
    f.db.query.mockImplementation(async (sql, args) => {
      const result = await query(sql, args);
      return sql.includes('FROM full_transactions_cache')
        ? result.map(row => ({ ...row, note }))
        : result;
    });
    const snapshot = await f.service.readForAutomation(user, '999410012');
    const { requests, businessNumber } = body(snapshot);
    const [leader, ...members] = requests;
    const onOversizedGroup = jest.fn().mockResolvedValue(undefined);

    const result = await f.service.bulkForAutomation(user, { businessNumber, requests: [leader] }, {
      groupMembers: new Map([[leader.transactionId, members]]),
      onOversizedGroup,
    });

    expect(onOversizedGroup).toHaveBeenCalledWith(leader.transactionId, members.map(member => member.transactionId));
    const calls = f.model.decideMany.mock.calls.map(([entries]) => entries);
    expect(calls.length).toBeGreaterThan(1);
    for (const entries of calls) {
      expect(JSON.stringify(bulkInput(entries, true)).length).toBeLessThanOrEqual(MAX_PREVIEW_INPUT_CHARS);
    }
    expect(calls.flat().map(entry => entry.id)).toEqual(requests.map(request => request.transactionId));
    expect(calls.flat().every(entry => entry.input.sources.some(source =>
      source.id === 'transaction' && source.text.endsWith(note),
    ))).toBe(true);
    expect(result.results.map(row => row.status)).toEqual(Array(20).fill(200));
  });
  it('retries only invalid unanswered rows once and keeps the other decisions', async () => {
    const f = setup(4);
    const payload: any = body(await f.service.readForAutomation(user, '999410012'));
    payload.requests[2].answer = 'תשובה';
    const original = f.model.decideMany.getMockImplementation();
    f.model.decideMany.mockImplementationOnce(async (...args) =>
      (await original(...args)).map((row, index) => index === 1 ? row :
        { id: row.id, error: 'UNGROUNDED_PREVIEW_EVIDENCE' }));
    f.model.decideMany.mockImplementationOnce(async (...args) =>
      (await original(...args)).map((row, index) => index === 0 ? row :
        { id: row.id, error: 'INVALID_CATEGORY_PROPOSAL' }));
    const result = await f.service.bulkForAutomation(user, payload);
    expect(f.model.decideMany.mock.calls.map(([rows]) => rows.map(r => r.id)))
      .toEqual([[7, 8, 9, 10], [7, 10]]);
    expect(result.results.map(r => r.status)).toEqual([200, 200, 503, 503]);
  });
  it('retries an unavailable onboarding category exactly once', async () => {
    const f = setup(2);
    const payload = body(await f.service.readForAutomation(user, '999410012'));
    const original = f.model.decideMany.getMockImplementation();
    const unavailable = async (...args: Parameters<typeof original>) =>
      (await original(...args)).map((row, index) => index === 0 ? {
        ...row, decision: { purpose: 'private', classification: { status: 'unavailable', reason: 'No match' } },
      } : row);
    f.model.decideMany.mockImplementation(unavailable);
    const result = await f.service.bulkForAutomation(user, payload, {
      onboardingRange: { from: '2026-01-01', to: '2026-12-31' },
    });
    expect(f.model.decideMany.mock.calls.map(([rows]) => rows.map(row => row.id))).toEqual([[7, 8], [7]]);
    expect(result.results[0].result?.decision.classification?.status).toBe('unavailable');
  });
  it('retries a malformed envelope once without resending answered rows', async () => {
    const f = setup(2);
    const payload: any = body(await f.service.readForAutomation(user, '999410012'));
    payload.requests[0].answer = 'תשובה';
    f.model.decideMany.mockRejectedValue(new SyntaxError('invalid JSON'));
    const result = await f.service.bulkForAutomation(user, payload);
    expect(f.model.decideMany.mock.calls.map(([rows]) => rows.map(r => r.id)))
      .toEqual([[7, 8], [8]]);
    expect(result.results.every(r => r.invalidModelOutput)).toBe(true);
  });
  it('does not undo saved groups after a later provider failure or turn invalid rows into saved classifications', async () => {
    const f = setup(54),
      snapshot = await f.service.readForAutomation(user, '999410012');
    const original = f.model.decideMany.getMockImplementation();
    let release!: () => void;
    const slow = new Promise<void>((r) => (release = r));
    f.model.decideMany.mockImplementation(async (entries, live, owner) => {
      if (entries[0].id !== snapshot.rows[0].id) {
        await slow;
        throw Error('provider failed');
      }
      const results = await original(entries, live, owner);
      results[0] = { id: results[0].id, error: 'UNGROUNDED_PREVIEW_EVIDENCE' };
      return results;
    });
    const saved: number[] = [];
    const pending = f.service.bulkForAutomation(user, body(snapshot), {
      onGroup: async (entries, validate) => {
        await validate();
        entries
          .filter((e) => e.status === 200 && e.result?.decision)
          .forEach((e) => saved.push(e.transactionId));
      },
    });
    await new Promise(setImmediate);
    expect(saved).toHaveLength(17);
    release();
    const result = await pending;
    expect(saved).toHaveLength(17);
    expect(result.results.filter((r) => r.status === 503)).toHaveLength(37);
    expect(result.results.filter(r => r.invalidModelOutput).map(r => r.transactionId))
      .toEqual([snapshot.rows[0].id]);
  });
  it('drains failing persistence before unlocking and rejects externally changed remaining inputs', async () => {
    const f = setup(54),
      snapshot = await f.service.readForAutomation(user, '999410012');
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const saved: number[] = [];
    const pending = f.service.bulkForAutomation(user, body(snapshot), {
      onGroup: async (entries, validate) => {
        if (entries[0].transactionId === snapshot.rows[0].id) {
          await validate();
          saved.push(entries[0].transactionId);
          await held;
          throw new ConflictException('PERSISTENCE_FAILED');
        }
        await held;
        f.profile.activity = 'externally edited';
        await validate();
      },
    });
    await new Promise(setImmediate);
    await expect(
      f.service.decide(user, request(snapshot)),
    ).rejects.toBeInstanceOf(ConflictException);
    release();
    await expect(pending).rejects.toThrow();
    expect(saved).toHaveLength(1);
    await expect(
      f.service.readForAutomation(user, '999410012'),
    ).resolves.toBeDefined();
  });
  it('rejects >54, duplicate and forged requests before provider work', async () => {
    const f = setup(55),
      s = await f.service.read(user),
      payload = body(s);
    await expect(f.service.bulk(user, payload)).rejects.toThrow();
    await expect(
      f.service.bulk(user, {
        ...payload,
        requests: [payload.requests[0], payload.requests[0]],
      }),
    ).rejects.toThrow();
    await expect(
      f.service.bulk(user, {
        ...payload,
        requests: [payload.requests[0]],
        actor: 'forged',
      }),
    ).rejects.toThrow();
    expect(f.model.decideMany).not.toHaveBeenCalled();
  });
  it('retains other successful groups after a failed group and sanitizes without retries', async () => {
    const f = setup(),
      s = await f.service.read(user);
    f.model.decideMany.mockRejectedValueOnce(Error('RAW_PROVIDER_SECRET'));
    const result = await f.service.bulk(user, body(s));
    expect(result.results.filter((r) => r.status === 200)).toHaveLength(36);
    expect(result.results.filter((r) => r.status === 503)).toHaveLength(18);
    expect(JSON.stringify(result)).not.toContain('RAW_PROVIDER_SECRET');
    expect(f.model.decideMany).toHaveBeenCalledTimes(3);
  });
  it('logs the safe provider status for automation while keeping the response generic', async () => {
    const f = setup(18);
    const snapshot = await f.service.readForAutomation(user, '999410012');
    const warn = jest.spyOn((f.service as any).logger, 'warn').mockImplementation(() => {});
    f.model.decideMany.mockRejectedValueOnce(Object.assign(
      Error('PREVIEW_MODEL_UNAVAILABLE'), { providerHttpStatus: 429 },
    ));
    const result = await f.service.bulkForAutomation(user, body(snapshot));
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({
      event: 'ONBOARDING_CLASSIFICATION_NO_PROPOSAL',
      transactionId: snapshot.rows[0].id, stage: 'model_batch',
      status: 503, reason: 'PREVIEW_MODEL_UNAVAILABLE', providerHttpStatus: 429,
    }));
    expect(JSON.stringify(result)).not.toContain('providerHttpStatus');
  });
  it('publishes no stale output after profile/catalog data changes', async () => {
    const f = setup(18),
      s = await f.service.read(user);
    f.model.decideMany.mockImplementationOnce(async (_entries, live) => {
      f.profile.activity = 'פרופיל חדש';
      await live();
      return [];
    });
    const result = await f.service.bulk(user, body(s));
    expect(result.results.every((r) => r.status === 409)).toBe(true);
  });
  it('rechecks AI permission at publication, waits for workers and releases lock', async () => {
    const f = setup(18),
      s = await f.service.read(user);
    f.model.decideMany.mockImplementationOnce(async () => {
      f.domain.assertAiAccess.mockRejectedValue(new ForbiddenException());
      return [];
    });
    await expect(f.service.bulk(user, body(s))).rejects.toThrow(
      ForbiddenException,
    );
    f.domain.assertAiAccess.mockResolvedValue(undefined);
    await expect(f.service.read(user)).resolves.toBeDefined();
  });
  it('does not send incoming, unknown or unassigned rows to the provider', async () => {
    const f = setup(1);
    f.row.accountId = null;
    let s = await f.service.read(user);
    let result = await f.service.bulk(user, body(s));
    expect(result.results[0].result.modelCalled).toBe(false);
    f.row.amount = 10;
    s = await f.service.read(user);
    result = await f.service.bulk(user, body(s));
    expect(result.results[0].status).toBe(400);
    expect(f.model.decideMany).not.toHaveBeenCalled();
    expect(f.model.activityMap).not.toHaveBeenCalled();
  });
  it('does not fall back to single calls when map building fails', async () => {
    const f = setup(18),
      s = await f.service.read(user);
    f.model.activityMap.mockRejectedValue(Error('map failed'));
    const result = await f.service.bulk(user, body(s));
    expect(result.results.every((r) => r.status === 503)).toBe(true);
    expect(f.model.decideMany).not.toHaveBeenCalled();
    expect(f.model.decide).not.toHaveBeenCalled();
  });
  it('keeps validated rows from the same group while marking an invalid row as failed, without a retry', async () => {
    const f = setup(18),
      s = await f.service.read(user),
      original = f.model.decideMany.getMockImplementation();
    f.model.decideMany.mockImplementationOnce(async (...args) => {
      const result = await original(...args);
      result[0] = { id: result[0].id, error: 'BUSINESS_CONTEXT_REQUIRED' };
      return result;
    });
    const result = await f.service.bulk(user, body(s));
    expect(result.results.filter((r) => r.status === 200)).toHaveLength(17);
    expect(result.results[0].status).toBe(503);
    expect(result.results[0].result).toBeUndefined();
    expect(f.model.decideMany).toHaveBeenCalledTimes(1);
  });
});

it('keeps the HTTP preview DEV-only while the internal automation read is owner/AI checked and selects remaining work', async () => {
  const before = process.env.DB_DATABASE;
  process.env.DB_DATABASE = 'keepintax-prod';
  try {
    const f = fixture();
    await expect(f.service.read(user, '999410012')).rejects.toThrow();
    await f.service.readForAutomation(user, '999410012');
    expect(f.domain.assertAiAccess).toHaveBeenCalledWith(user);
    const sql = f.db.query.mock.calls.find((c) =>
      c[0].includes('FROM full_transactions_cache'),
    )[0];
    expect(sql).toContain(
      'NOT EXISTS (SELECT 1 FROM slim_transactions finished',
    );
    expect(sql).toContain("item.state NOT IN ('pending','retry')");
  } finally {
    process.env.DB_DATABASE = before;
  }
});

it('reads all imported dates in normal automation and retains the batch limit', async () => {
  const saved = { ...process.env };
  try {
    process.env.DEV_ONBOARDING_TIMING = 'false';
    const f = fixture();
    await f.service.readForAutomation(user, '999410012');
    const sql = f.db.query.mock.calls.find(c => c[0].includes('FROM full_transactions_cache'))[0];
    expect(sql).not.toMatch(/c\.transactionDate\s*[<>]/);
    expect(sql).toContain('LIMIT 300');
  } finally {
    process.env = saved;
  }
});

it('constrains experiment dates in SQL before the pending-row LIMIT', async () => {
  const saved = { ...process.env };
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DB_DATABASE: 'keepintax-dev',
    DEV_ONBOARDING_TIMING: 'true',
  });
  try {
    const f = fixture();
    await f.service.readForAutomation(user, '999410012');
    const sql = f.db.query.mock.calls.find((c) =>
      c[0].includes('FROM full_transactions_cache'),
    )[0];
    expect(sql).toContain(
      `c.transactionDate >= '${
        require('../shared/onboarding-window').onboardingWindow().from
      }'`,
    );
    expect(
      sql.indexOf(
        `c.transactionDate >= '${
          require('../shared/onboarding-window').onboardingWindow().from
        }'`,
      ),
    ).toBeLessThan(sql.indexOf('LIMIT 300'));
  } finally {
    process.env = saved;
  }
});

describe('approved profile prewarming', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.DB_DATABASE = 'keepintax-dev';
  });
  afterEach(() => {
    process.env = { ...saved };
    jest.restoreAllMocks();
  });
  function approved() {
    const f = fixture(),
      query = f.db.query.getMockImplementation();
    f.db.query.mockImplementation((sql, args) =>
      sql.includes('FROM agent_onboarding_facts')
        ? [
            {
              id: 'approved',
              statement:
                require('../agent-onboarding/setup.domain')
                  .APPROVED_BUSINESS_PREFIX + 'עריכה לשונית והגהה',
            },
          ]
        : query(sql, args),
    );
    return f;
  }
  it('prepares an approved map without loading transactions or catalog and coalesces duplicate requests', async () => {
    const f = approved();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve)),
      original = f.model.activityMap.getMockImplementation();
    f.model.activityMap.mockImplementation(async (...args) => {
      await gate;
      return original(...args);
    });
    const first = f.service.prewarmForOnboarding(user, '999410012');
    const second = f.service.prewarmForOnboarding(user, '999410012');
    expect(second).toBe(first);
    await new Promise(setImmediate);
    expect(f.model.activityMap).toHaveBeenCalledTimes(1);
    expect(f.catalogs.read).not.toHaveBeenCalled();
    expect(
      f.db.query.mock.calls.some(([sql]) =>
        sql.includes('full_transactions_cache'),
      ),
    ).toBe(false);
    release();
    await first;
    await f.service.prewarmForOnboarding(user, '999410012');
    expect(f.model.activityMap).toHaveBeenCalledTimes(1);
  });
  it('rejects stale warmups and rebuilds for the newly approved profile version', async () => {
    const f = approved();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve)),
      original = f.model.activityMap.getMockImplementation();
    f.model.activityMap.mockImplementationOnce(async (...args) => {
      await gate;
      return original(...args);
    });
    const work = f.service.prewarmForOnboarding(user, '999410012');
    await new Promise(setImmediate);
    f.profile.version++;
    release();
    await expect(work).rejects.toBeInstanceOf(ConflictException);
    await f.service.prewarmForOnboarding(user, '999410012');
    expect(f.model.activityMap).toHaveBeenCalledTimes(2);
  });
  it('reuses the approved activity map across service restarts and replaces it after an edit', async () => {
    const f = approved();
    const originalQuery = f.db.query.getMockImplementation();
    let cached: { key: string; map: string; owner: string; business: string; version: number } | undefined;
    f.db.query.mockImplementation(async (sql, args) => {
      if (sql.startsWith('SELECT m.map_json')) {
        const [owner, business, version, key] = args;
        return cached && cached.owner === owner && cached.business === business &&
          cached.version === version && cached.key === key ? [{ map_json: cached.map }] : [];
      }
      if (sql.startsWith('INSERT INTO agent_onboarding_activity_maps')) {
        const [key, map, owner, business, version] = args;
        cached = { key, map, owner, business, version };
        return { affectedRows: 1 };
      }
      return originalQuery(sql, args);
    });
    const createService = () => new ClassificationPreviewService(f.db, f.domain, f.model, f.catalogs);
    await f.service.prewarmForOnboarding(user, '999410012');
    expect(cached?.version).toBe(f.profile.version);
    const initialKey = cached?.key;
    await createService().prewarmForOnboarding(user, '999410012');
    expect(f.model.activityMap).toHaveBeenCalledTimes(1);

    f.profile.version++;
    await createService().prewarmForOnboarding(user, '999410012');
    expect(f.model.activityMap).toHaveBeenCalledTimes(2);
    expect(cached?.key).not.toBe(initialKey);
    expect(cached?.version).toBe(f.profile.version);
  });
  it('requires approved owner context and rechecks AI access after model work', async () => {
    const f = fixture();
    await expect(
      f.service.prewarmForOnboarding(user, '999410012'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(f.model.activityMap).not.toHaveBeenCalled();
    const ready = approved(),
      original = ready.model.activityMap.getMockImplementation();
    ready.model.activityMap.mockImplementation(async (...args) => {
      const map = await original(...args);
      ready.domain.assertAiAccess.mockRejectedValue(new ForbiddenException());
      return map;
    });
    await expect(
      ready.service.prewarmForOnboarding(user, '999410012'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(() =>
      ready.service.prewarmForOnboarding(
        { ...user, isDelegatedAccess: true },
        '999410012',
      ),
    ).toThrow(ForbiddenException);
  });
  it('waits for in-flight warming before automation and reuses its map', async () => {
    const f = approved();
    f.model.decideMany = jest.fn(async (entries, live) => {
      await live();
      return entries.map((e) => ({
        id: e.id,
        decision: {
          purpose: 'business',
          reason: 'עריכה',
          question: null,
          missingInformation: [],
          evidence: [],
        },
      }));
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve)),
      original = f.model.activityMap.getMockImplementation();
    f.model.activityMap.mockImplementation(async (...args) => {
      await gate;
      return original(...args);
    });
    const snapshot = await f.service.readForAutomation(user, '999410012');
    const warm = f.service.prewarmForOnboarding(user, '999410012');
    await new Promise(setImmediate);
    const bulk = f.service.bulkForAutomation(user, {
      businessNumber: '999410012',
      requests: [
        {
          transactionId: snapshot.rows[0].id,
          snapshotId: snapshot.rows[0].snapshotId,
        },
      ],
    });
    await new Promise(setImmediate);
    expect(f.model.decideMany).not.toHaveBeenCalled();
    release();
    await warm;
    const result = await bulk;
    expect(result.results[0].status).toBe(200);
    expect(f.model.activityMap).toHaveBeenCalledTimes(1);
  });
  it('keeps automation freshness reads internal outside DEV while public preview stays closed', async () => {
    process.env.DB_DATABASE = 'keepintax-prod';
    const f = approved();
    process.env.DB_DATABASE = 'keepintax-prod';
    f.model.decideMany = jest.fn(async (entries, live) => {
      await live();
      return entries.map((e) => ({
        id: e.id,
        decision: {
          purpose: 'business',
          reason: 'עריכה',
          question: null,
          missingInformation: [],
          evidence: [],
        },
      }));
    });
    const snapshot = await f.service.readForAutomation(user, '999410012');
    const result = await f.service.bulkForAutomation(user, {
      businessNumber: '999410012',
      requests: [
        {
          transactionId: snapshot.rows[0].id,
          snapshotId: snapshot.rows[0].snapshotId,
        },
      ],
    });
    expect(result.results[0].status).toBe(200);
    await expect(f.service.read(user, '999410012')).rejects.toThrow();
    expect(f.domain.assertAiAccess.mock.calls.length).toBeGreaterThan(3);
  });
});
