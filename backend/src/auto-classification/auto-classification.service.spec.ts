import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ClassificationTelemetry, flushClassificationLogs } from './classification-telemetry';
import { notifyTransactionImport } from '../feezback/transaction-imports';
import * as access from '../demo-data/onboarding/access';
import scenarios = require('../demo-data/onboarding/webinar.json');
import { TransactionProcessingService } from '../transactions/transaction-processing.service';
import { onboardingWindow } from '../shared/onboarding-window';
import { UserSyncState } from '../transactions/user-sync-state.entity';
import { UserSourceSyncState } from '../transactions/user-source-sync-state.entity';
import {
  AutoClassificationService,
  autoIdentity,
} from './auto-classification.service';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';
import { ClassifiedTransactions } from '../transactions/classified-transactions.entity';
import { ModuleName } from '../enum';
import { FIELDS } from '../agent-onboarding/onboarding.domain';
import { emptySetup, setupValues } from '../agent-onboarding/setup.domain';
describe('automatic classifier', () => {
  const old = { ...process.env };
  afterEach(() => {
    process.env = { ...old };
    jest.restoreAllMocks();
  });
  function setup() {
    const cache: any = {
      id: 1,
      userId: 'owner',
      externalTransactionId: 'tx',
      businessNumber: 'biz',
      billId: 2,
      sourceRecordId: 3,
      merchantName: 'Merchant',
      amount: -50,
      transactionDate: new Date('2026-11-01'),
      category: null,
      confirmed: false,
      isLocked: false,
    };
    const fields: any = {};
    for (const f of FIELDS) fields[f.key] = 'known';
    const profiles = ['', 'biz'].map((scope_key) => ({
      scope_key,
      version: 1,
      field_states: fields,
      story: 'explicit context',
      ...Object.fromEntries(FIELDS.map((f) => [f.key, 'known value'])),
      ...setupValues({
        ...emptySetup(),
        activity: 'עיצוב',
        workplace: 'home',
        vehicle: 'no',
        materials: 'no',
        employees: 'no',
      }),
    }));
    const item = { id: 'item', state: 'pending', attempts: 0, answer: null };
    const category: any = {
      id: 5,
      name: 'תוכנה',
      category: { name: 'משרד' },
      isPrivate: false,
      approvalStatus: 'APPROVED',
      account: { vatPercent: 0 },
    };
    const db: any = {
      query: jest.fn(async (sql: string) => {
        if (sql.startsWith('SELECT p.*,b.businessType,b.vatReportingType'))
          return profiles.map(profile => ({ ...profile, businessType: 'LICENSED', vatReportingType: 'MONTHLY_REPORT' }));
        if (sql.startsWith('SELECT businessType,vatReportingType'))
          return [
            { businessType: 'LICENSED', vatReportingType: 'MONTHLY_REPORT' },
          ];
        if (sql.startsWith('SELECT f.id,f.scope_kind'))
          return [
            'paidPremises',
            'businessTravelAbroad',
            'subcontractors',
            'imports',
            'deductedExpenses',
          ].map((key) => ({
            scope_kind: 'business',
            field_key: null,
            status: 'active',
            statement: 'שאלת היכרות נוספת: ' + key + ': תשובה',
            value_text: JSON.stringify({ choice: 'no', detail: '' }),
          }));
        if (sql.includes('agent_onboarding_profiles')) return profiles;
        if (sql.startsWith('SELECT s.id')) return [{ id: 3 }];
        if (sql.startsWith('SELECT * FROM agent_auto_items')) return [item];
        if (sql.startsWith('SELECT * FROM agent_auto_preferences'))
          return [{ version: 1 }];
        if (sql.startsWith('SELECT state')) return [{ state: item.state }];
        if (sql.startsWith("UPDATE agent_auto_items SET state='waiting'") || sql.startsWith("UPDATE agent_auto_items SET state='resolved'")) return { affectedRows: 1 };
        return [];
      }),
      getRepository: jest.fn((entity: any) =>
        entity === FullTransactionCache
          ? { findOne: jest.fn(async () => ({ ...cache })) }
          : entity === ClassifiedTransactions
          ? { find: jest.fn(async () => []) }
          : {
              findOne: jest.fn(async () => ({
                hasOpenBanking: true,
                role: ['ADMIN'],
              })),
            },
      ),
    };
    const locks = new Map<string, { token: symbol; released: Promise<void>; release: () => void }>();
    db.createQueryRunner = () => {
      const token = Symbol();
      return {
        connect: async () => {},
        release: async () => {},
        query: async (sql, [key, timeout]) => {
          if (sql.includes('IS_USED_LOCK')) return [{ acquired: Number(locks.get(key)?.token === token) }];
          if (sql.includes('RELEASE_LOCK')) {
            const held = locks.get(key);
            if (held?.token === token) { locks.delete(key); held.release(); }
            return [];
          }
          while (locks.has(key)) {
            if (!timeout) return [{ acquired: 0 }];
            await locks.get(key)!.released;
          }
          let release!: () => void;
          const released = new Promise<void>(resolve => { release = resolve; });
          locks.set(key, { token, released, release });
          return [{ acquired: 1 }];
        },
      };
    };
    db.transaction = jest.fn(async work => work(db));
    const domain: any = {
      assertAiAccess: jest.fn(async () => undefined),
      resolveBusiness: jest.fn(async () => ({})),
      ownerBusinesses: jest.fn(async () => [{ businessNumber: 'biz' }]),
    };
    const classification: any = {
      prepare: jest.fn(async () => ({
        proposal: JSON.stringify({
          payload: JSON.stringify({
            dto: {
              externalTransactionId: 'tx',
              subCategoryId: 5,
              category: 'משרד',
              subCategory: 'תוכנה',
              businessNumber: 'biz',
            },
          }),
        }),
      })),
    };
    const write = jest.fn();
    const processing: any = {
      automaticRule: jest.fn(() => null),
      classifyPendingForAgent: jest.fn(
        async (
          owner: string,
          tx: string,
          preflight: any,
          single: boolean,
          automatic: any,
        ) => {
          const result = await preflight({ ...cache }, null, db);
          write(result.dto, single, automatic);
          await result.afterClassification?.(single ? undefined : {
            id: automatic.existingRuleId ?? 501,
            action: automatic.existingRuleId ? 'applied' : 'created',
          });
          return result.result;
        },
      ),
    };
    const catalog: any = {
      getMergedExpenseCatalog: jest.fn(async () => [category]),
    };
    const model: any = {
      decide: jest.fn(async () => ({
        kind: 'rule',
        subCategoryId: 5,
        reason: 'מנוי תוכנה עסקי מפורש',
        question: null,
      })),
    };
    const billing: any = {
      hasModuleAccess: jest.fn(async () => true),
      hasModulesAccess: jest.fn(async () => true),
    };
    const service = new AutoClassificationService(
      db,
      domain,
      classification,
      processing,
      catalog,
      { forUser: async () => ({}) } as any,
      billing,
      model,
    );
    return {
      service,
      db,
      domain,
      classification,
      processing,
      catalog,
      model,
      billing,
      write,
      cache,
      profiles,
      item,
    };
  }
  it('does not register a business missing the required reporting period', async () => {
    const f = setup();
    f.domain.ownerBusinesses.mockResolvedValue([
      { businessNumber: 'ready' },
      { businessNumber: 'missing' },
    ]);
    jest
      .spyOn(f.service, 'profile')
      .mockImplementation(async (_owner, business) => ({
        missing:
          business === 'missing'
            ? [{ key: 'vatReportingType', label: 'תקופת דיווח מע״מ' }]
            : [],
        version: 'v',
        context: { personal: '', business: '' },
      }));
    await expect(
      f.service.authorizeOnboarding(autoIdentity('owner'), 'missing'),
    ).rejects.toThrow('פרטי החובה');
    expect(f.db.query).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO agent_auto_preferences'),
      expect.anything(),
    );
  });
  it('creates only permanent classification and atomically records the outcome', async () => {
    const f = setup();
    await f.service.process('owner', 1, 1);
    expect(f.write).toHaveBeenCalledWith(
      expect.objectContaining({ subCategoryId: 5 }),
      false,
      { existingRuleId: undefined },
    );
    expect(f.db.query).toHaveBeenCalledWith(
      expect.stringContaining("state='classified'"),
      expect.arrayContaining(['item', 'owner']),
    );
  });
  it('uncertainty creates a question and never prepares or writes', async () => {
    const f = setup();
    f.model.decide.mockResolvedValue({
      kind: 'clarify',
      subCategoryId: null,
      reason: 'חסר פירוט',
      question: 'מה נרכש?',
    });
    await f.service.process('owner', 1, 1);
    expect(f.classification.prepare).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
    expect(f.db.query).toHaveBeenCalledWith(
      expect.stringContaining("state='waiting'"),
      ['חסר פירוט', 'מה נרכש?', 'item', 'owner'],
    );
    const audit = f.db.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO agent_auto_audit_events'));
    expect(JSON.parse(audit?.[1][8])).toEqual({
      label: 'clarification', source: 'model', reason: 'חסר פירוט', question: 'מה נרכש?',
      modelReason: 'חסר פירוט', modelQuestion: 'מה נרכש?',
    });
  });
  it('does not run a model with missing profile fields', async () => {
    const f = setup();
    f.profiles[1].field_states.vehicle = 'skipped';
    await f.service.process('owner', 1, 1);
    expect(f.model.decide).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
  });
  it('does not infer source ownership from a stale bill ID', async () => {
    const f = setup();
    const query = f.db.query.getMockImplementation();
    f.db.query.mockImplementation(async (sql: string, ...args: any[]) =>
      sql.startsWith('SELECT s.id') ? [] : query(sql, ...args),
    );
    await f.service.process('owner', 1, 1);
    expect(f.model.decide).not.toHaveBeenCalled();
  });
  it('rechecks the schedule version after model work', async () => {
    const f = setup();
    const query = f.db.query.getMockImplementation();
    f.db.query.mockImplementation(async (sql: string, ...args: any[]) =>
      sql.startsWith('SELECT * FROM agent_auto_preferences')
        ? [{ version: 2 }]
        : query(sql, ...args),
    );
    await f.service.process('owner', 1, 1);
    expect(f.write).not.toHaveBeenCalled();
  });
  it('refuses a manually classified transaction that raced model work', async () => {
    const f = setup();
    f.processing.classifyPendingForAgent.mockImplementation(
      async (o: string, t: string, preflight: any) =>
        preflight({ ...f.cache }, { classificationType: 'ONE_TIME' }, f.db),
    );
    await f.service.process('owner', 1, 1);
    expect(f.write).not.toHaveBeenCalled();
    expect(f.db.query).not.toHaveBeenCalledWith(
      expect.stringContaining("state='classified'"),
      expect.anything(),
    );
  });
  it('a changed source or amount invalidates model work', async () => {
    const f = setup();
    f.model.decide.mockImplementation(async () => {
      f.cache.amount = -99;
      return { kind: 'rule', subCategoryId: 5, reason: 'r', question: null };
    });
    await f.service.process('owner', 1, 1);
    expect(f.write).not.toHaveBeenCalled();
  });
  it('denies missing billing access immediately before writes', async () => {
    const f = setup();
    f.billing.hasModuleAccess.mockResolvedValue(false);
    await f.service.process('owner', 1, 1);
    expect(f.write).not.toHaveBeenCalled();
  });
  it('does not call the model if a rule queued for saving vanished', async () => {
    const f = setup();
    await expect(f.service.process('owner', 1, 1, true)).resolves.toBe('skip');
    expect(f.model.decide).not.toHaveBeenCalled();
  });
  it.each(['USER', 'SYSTEM'])('checks latest %s rule provenance for a business bill', async updatedBySource => {
    const f = setup();
    const query = f.db.query.getMockImplementation();
    f.db.query.mockImplementation((sql, args) => sql.startsWith('SELECT s.id')
      ? [{ id: 3, usageType: 'business', sourceType: 'BANK_ACCOUNT' }] : query(sql, args));
    f.processing.automaticRule.mockReturnValue({ id: 22, subCategoryId: 5, privateOverride: true,
      createdBySource: 'SYSTEM', updatedBySource });
    await f.service.process('owner', 1, 1);
    if (updatedBySource === 'USER') {
      expect(f.model.decide).not.toHaveBeenCalled();
      expect(f.write).toHaveBeenCalledWith(expect.objectContaining({ privateOverride: true }), false, { existingRuleId: 22 });
    } else {
      expect(f.model.decide.mock.calls[0][0].businessDefault).toBe(true);
      expect(f.write).toHaveBeenCalledWith(expect.anything(), true, { oneTime: true });
    }
  });
  it('reuses an existing rule without asking the model', async () => {
    const f = setup();
    f.processing.automaticRule.mockReturnValue({
      id: 7,
      subCategoryId: 5,
      businessNumber: 'biz',
    });
    await f.service.process('owner', 1, 1);
    expect(f.model.decide).not.toHaveBeenCalled();
    expect(f.write).toHaveBeenCalledWith(expect.anything(), false, {
      existingRuleId: 7,
    });
  });
  it('leaves a foreign SYSTEM private rule unclassified for a business bill', async () => {
    const f = setup();
    const query = f.db.query.getMockImplementation();
    f.db.query.mockImplementation((sql, args) => sql.startsWith('SELECT s.id')
      ? [{ id: 3, usageType: 'business' }] : query(sql, args));
    f.processing.automaticRule.mockReturnValue({ id: 7, businessNumber: 'other',
      updatedBySource: 'SYSTEM', privateOverride: true });
    await f.service.process('owner', 1, 1);
    expect(f.write).not.toHaveBeenCalled();
    expect(f.model.decide).not.toHaveBeenCalled();
    expect(f.db.query).toHaveBeenCalledWith(expect.stringContaining("SET state='resolved'"),
      expect.arrayContaining(['קיים כלל המשייך את התנועה לעסק אחר']));
  });
  it('does not use a cross-business rule', async () => {
    const f = setup();
    f.processing.automaticRule.mockReturnValue({
      id: 7,
      subCategoryId: 5,
      businessNumber: 'other',
    });
    await f.service.process('owner', 1, 1);
    expect(f.write).not.toHaveBeenCalled();
    expect(f.model.decide).not.toHaveBeenCalled();
  });
  it('a model failure closes silently without choosing a fallback category', async () => {
    const f = setup();
    f.item.attempts = 2;
    f.model.decide.mockRejectedValue(new Error('timeout'));
    await f.service.process('owner', 1, 1);
    expect(f.write).not.toHaveBeenCalled();
    expect(f.db.query).toHaveBeenCalledWith(
      expect.stringContaining("SET state='resolved'"),
      expect.arrayContaining([null, 'item', 'owner']),
    );
  });
  it('exposes only the initial start status and never a consent setting', async () => {
    const f = setup();
    process.env.AGENT_AUTO_CLASSIFICATION_ENABLED = 'false';
    process.env.AGENT_ONBOARDING_ENABLED = 'false';
    const original = f.db.query.getMockImplementation();
    f.db.query.mockImplementation((sql: string) =>
      sql.startsWith('SELECT * FROM agent_auto_preferences')
        ? Promise.resolve([])
        : original(sql),
    );
    const status = await f.service.status(autoIdentity('owner'));
    expect(status.available).toBe(true);
    expect(status).toMatchObject({ classificationStarted: false });
    expect(status).not.toHaveProperty('enabled');
    expect(status).not.toHaveProperty('noticeSeen');
    expect(
      f.db.query.mock.calls.every(([sql]) => sql.trim().startsWith('SELECT')),
    ).toBe(true);
    await expect(
      f.service.status({ ...autoIdentity('owner'), actorFirebaseId: 'agent' }),
    ).rejects.toThrow();
  });
  it('a direct start cannot create or change the initial start receipt', async () => {
    const f = setup();
    f.db.query.mockResolvedValue({ affectedRows: 0 });
    await expect(f.service.start(autoIdentity('owner'))).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(
      f.db.query.mock.calls.every(
        ([sql]: [string]) => !sql.includes('INSERT') && !sql.split(' WHERE ')[0].includes('classification_started=true'),
      ),
    ).toBe(true);
  });
  it('keeps the verified webinar dispatch local until the current worker finishes', async () => {
    const f = setup();
    const owner = 'onboarding-demo-licensed-v1';
    jest.spyOn(access, 'verifiedDemoOwner').mockResolvedValue({key:'licensed',generation:9});
    f.db.query.mockResolvedValue({ affectedRows: 1 });
    const tick = jest.spyOn(f.service, 'tick').mockResolvedValue(undefined);
    f.service['busy'] = true;
    await f.service.start(autoIdentity(owner));
    expect(f.db.query).toHaveBeenCalledWith(expect.stringContaining('INTERVAL 3 MINUTE'), [owner]);
    expect(tick).not.toHaveBeenCalled();
    f.service['busy'] = false;
    f.service['dispatchContinuation']();
    expect(tick).toHaveBeenCalledWith(owner);
  });
  it('dispatches an imported owner immediately and stops listening on shutdown', async () => {
    const f = setup();
    const tick = jest.spyOn(f.service, 'tick').mockResolvedValue(undefined);
    f.service.onModuleInit();
    try {
      notifyTransactionImport('owner');
      expect(tick).toHaveBeenCalledWith('owner');
    } finally {
      f.service.onModuleDestroy();
    }
    notifyTransactionImport('owner');
    expect(tick).toHaveBeenCalledTimes(1);
  });

  it('only one local dispatcher runs even while MySQL lock acquisition is pending', async () => {
    const f = setup();
    let release: () => void;
    const wait = new Promise<void>((r) => (release = r));
    f.db.createQueryRunner = () => ({
      connect: () => wait,
      query: async () => [{ acquired: 0 }],
      release: async () => undefined,
    });
    const first = f.service.tick();
    await f.service.tick();
    release();
    await first;
    expect((f.service as any).busy).toBe(false);
  });
  it('coalesces continuation wake-ups while busy and checks the queue after releasing the advisory lock', async () => {
    const f = setup();
    f.db.query.mockResolvedValue([]);
    let connect!: () => void;
    let released!: () => void;
    const connectGate = new Promise<void>(resolve => { connect = resolve; });
    const nextReleased = new Promise<void>(resolve => { released = resolve; });
    const first = { connect: () => connectGate, query: jest.fn(async (_sql: string) => [{ acquired: 1 }]),
      release: jest.fn(async () => undefined) };
    const second = { connect: jest.fn(async () => undefined),
      query: jest.fn(async () => [{ acquired: 0 }]), release: jest.fn(async () => { released(); }) };
    f.db.createQueryRunner = jest.fn().mockReturnValueOnce(first).mockReturnValue(second);
    const tick = jest.spyOn(f.service, 'tick');
    const active = f.service.tick();
    const wake = () => {
      (f.service as any).continuationWakeups.add('owner');
      (f.service as any).dispatchContinuation();
    };
    wake();
    wake();
    expect(f.db.createQueryRunner).toHaveBeenCalledTimes(1);
    connect();
    await active;
    await nextReleased;
    await tick.mock.results[1].value;
    expect(first.query.mock.calls.map(([sql]) => sql)).toEqual(['SELECT GET_LOCK(?,0) AS acquired', 'SELECT RELEASE_LOCK(?)']);
    expect(first.release).toHaveBeenCalledTimes(1);
    expect(first.release.mock.invocationCallOrder[0]).toBeLessThan(second.connect.mock.invocationCallOrder[0]);
    expect(tick.mock.calls).toEqual([[], ['owner']]);
    expect(f.model.decide).not.toHaveBeenCalled();
  });

  it.each(['manual', 'unclassified', 'technical'])('excludes %s outcomes from direct notices', async clarificationKind => {
    const f = setup();
    f.db.query.mockResolvedValueOnce([{ display_json: { clarificationKind }, answer: 'private' }]);
    await expect(f.service.notice(autoIdentity('owner'), 'old')).rejects.toMatchObject({ status: 404 });
  });
  it.each([false, true])('filters closed outcomes before inbox pagination and counting (unread=%s)', async unread => {
    const f = setup();
    f.db.query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ count: 0 }]);
    expect(await f.service.inbox(autoIdentity('owner'), undefined, unread)).toMatchObject({ items: [], unread: 0 });
    for (const [sql, args] of f.db.query.mock.calls) {
      expect(sql).toContain("NOT IN ('manual','unclassified','technical')");
      expect(args).toEqual(['owner']);
    }
  });
  it('hydrates historical notices from only the same owner cache and source', async () => {
    const f = setup();
    f.db.query.mockResolvedValue([
      {
        externalTransactionId: 'tx',
        paymentIdentifier: '0001',
        sourceName: '9081',
        sourceType: 'CREDIT_CARD',
        connectionRole: 'spouse',
      },
    ]);
    const rows = await (f.service as any).hydrateNotices('owner', [
      { id: 'n', external_id: 'tx', display_json: { merchant: 'חנות' } },
    ]);
    expect(f.db.query).toHaveBeenCalledWith(
      expect.stringContaining('c.userId=?'),
      ['owner', 'tx'],
    );
    expect(f.db.query.mock.calls[0][0]).toContain('s.userId=c.userId');
    expect(rows[0].display).toMatchObject({
      merchant: 'חנות',
      paymentIdentifier: '9081',
      paymentType: 'CREDIT_CARD',
      paymentRole: 'spouse',
    });
  });
  it('retains saved payment details when the source no longer exists', async () => {
    const f = setup();
    const rows = await (f.service as any).hydrateNotices('owner', [
      {
        id: 'n',
        external_id: 'tx',
        display_json: { paymentIdentifier: '9081', paymentType: 'CREDIT_CARD' },
      },
    ]);
    expect(f.db.query).not.toHaveBeenCalled();
    expect(rows[0].display.paymentIdentifier).toBe('9081');
  });
  it('refuses regular owners before model calls or transaction reads', async () => {
    const f = setup();
    f.domain.assertAiAccess.mockRejectedValue(
      new ForbiddenException('Admin access required'),
    );
    await expect(f.service.status(autoIdentity('owner'))).rejects.toThrow(
      'Admin access',
    );
    await expect(f.service.process('owner', 1, 1)).rejects.toThrow(
      'Admin access',
    );
    expect(f.db.query).not.toHaveBeenCalled();
    expect(f.model.decide).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
  });
  it('does not run background classification for a non-admin with a previous start', async () => {
    const f = setup();
    f.domain.assertAiAccess.mockRejectedValue(
      new ForbiddenException('Admin access required'),
    );
    f.db.createQueryRunner = () => ({
      connect: async () => undefined,
      query: async () => [{ acquired: 1 }],
      release: async () => undefined,
    });
    f.db.query.mockImplementation(async (sql: string) =>
      sql.startsWith('SELECT * FROM agent_auto_preferences')
        ? [{ owner_uid: 'owner', version: 1, scan_cursor: 0 }]
        : [],
    );
    await f.service.tick();
    expect(f.model.decide).not.toHaveBeenCalled();
    expect(f.db.query).toHaveBeenCalledWith(
      expect.stringContaining('last_error=?'),
      ['AI_MODULE_REQUIRED', 'owner'],
    );
  });
  it('rechecks AI entitlement before committing a model result', async () => {
    const f = setup();
    f.billing.hasModuleAccess.mockImplementation(
      async (_owner: string, module: string) => module !== 'AI',
    );
    await f.service.process('owner', 1, 1);
    expect(f.write).not.toHaveBeenCalled();
  });
  it('classifies for an entitled regular owner', async () => {
    const f = setup();
    const original = f.db.getRepository.getMockImplementation();
    f.db.getRepository.mockImplementation((entity: any) =>
      entity !== FullTransactionCache && entity !== ClassifiedTransactions
        ? { findOne: async () => ({ hasOpenBanking: true, role: ['REGULAR'] }) }
        : original(entity),
    );
    await f.service.process('owner', 1, 1);
    expect(f.write).toHaveBeenCalled();
    expect(f.billing.hasModuleAccess).toHaveBeenCalledWith(
      'owner',
      'AI',
      false,
      false,
    );
  });
  it('offers a bank retry when verified sources were refreshed but no pull started', async () => {
    const f = setup();
    const now = Date.now();
    const stage = {
      lastConsentInitiatedAt: new Date(now - 180_000),
      lastSourcesRefreshAt: new Date(now - 190_000),
      sourcesRefreshFailureReason: null as string | null,
      fullStartedAt: new Date(now - 200_000),
      fullProcessStatus: 'completed',
    };
    const repository = f.db.getRepository.getMockImplementation();
    f.db.getRepository.mockImplementation((entity: any) =>
      entity === UserSyncState ? { findOne: async () => stage } : repository(entity),
    );
    const readiness = () => f.service.onboardingBankReadiness(autoIdentity('owner'));
    await expect(readiness()).resolves.toEqual({ status: 'waiting' });
    stage.lastSourcesRefreshAt = new Date(now - 10_000);
    await expect(readiness()).resolves.toEqual({ status: 'waiting' });
    stage.lastSourcesRefreshAt = new Date(now - 90_000);
    stage.sourcesRefreshFailureReason = 'partial_source_discovery';
    await expect(readiness()).resolves.toEqual({ status: 'waiting' });
    stage.sourcesRefreshFailureReason = null;
    await expect(readiness()).resolves.toEqual({ status: 'failed' });
    stage.fullProcessStatus = 'running';
    await expect(readiness()).resolves.toEqual({ status: 'waiting' });
  });

  it('blocks onboarding until the pull is terminal and admits a partial pull with persisted transactions', async () => {
    const f = setup(), owner = 'prefetch-dispatch-owner';
    const pin = { from: '2025-10-01', to: '2025-12-31' };
    const stage = { lastConsentInitiatedAt: null as Date | null, fullStartedAt: new Date('2025-12-31T10:00:00Z'), onboardingPull: { ...pin, runId: 'current' }, fullProcessStatus: 'running', fullResultStatus: 'none', fullRunId: 'current',
      fullCoverageRunId: null as string | null, fullCoverageFrom: pin.from, fullCoverageTo: pin.to };
    const rows = [{ consentId: 'verified', status: 'success', resultRunId: 'previous', sourceRecordId: 7 }];
    let available = false;
    const query = f.db.query.getMockImplementation();
    f.db.query.mockImplementation((sql, params) =>
      String(sql).includes('SELECT 1 FROM full_transactions_cache c')
        ? Promise.resolve(available ? [{ 1: 1 }] : [])
        : query(sql, params),
    );
    const readSyncState = jest.fn(async () => stage);
    const repository = f.db.getRepository.getMockImplementation();
    f.db.getRepository.mockImplementation((entity: any) => {
      if (entity === UserSyncState) return { findOne: readSyncState };
      if (entity === UserSourceSyncState) return { find: async () => rows };
      return repository(entity);
    });
    const start = jest.spyOn(f.service, 'start').mockResolvedValue({ queued: true, message: '' });
    const dispatch = () => f.service.startOnboarding(autoIdentity(owner), 'biz', '00000000-0000-4000-8000-000000000001');
    await expect(dispatch()).rejects.toBeInstanceOf(ConflictException);

    stage.fullProcessStatus = 'completed';
    stage.fullResultStatus = 'success';
    stage.fullCoverageRunId = 'current';
    await expect(dispatch()).rejects.toBeInstanceOf(ConflictException);

    rows[0].resultRunId = 'current';
    rows.push({ consentId: 'direct', status: 'skipped_direct', resultRunId: 'current', sourceRecordId: 8 });
    await expect(dispatch()).rejects.toBeInstanceOf(ConflictException);
    expect(start).not.toHaveBeenCalled();

    available = true;
    await expect(dispatch()).resolves.toMatchObject({ queued: true, bankImportIncomplete: false });

    rows[1].status = 'failed';
    stage.fullResultStatus = 'partial_success';
    await expect(dispatch()).resolves.toMatchObject({ queued: true, bankImportIncomplete: true });

    stage.lastConsentInitiatedAt = new Date('2025-12-31T11:00:00Z');
    rows.push({ consentId: 'newly-connected', status: 'not_synced', resultRunId: 'previous', sourceRecordId: 9 });
    await expect(f.service.onboardingBankReadiness(autoIdentity(owner))).resolves.toMatchObject({
      status: 'partial', failedSourceIds: [8], connectionPending: true,
    });
    await expect(dispatch()).resolves.toMatchObject({ queued: true, bankImportIncomplete: true });
    expect(f.db.query).toHaveBeenCalledWith(expect.stringContaining('SELECT 1 FROM full_transactions_cache'),
      [owner, [7], pin.from, pin.to]);

    readSyncState.mockResolvedValueOnce(stage).mockResolvedValueOnce({
      ...stage, onboardingPull: { ...stage.onboardingPull, from: '2025-11-01' },
    });
    await expect(dispatch()).rejects.toBeInstanceOf(ConflictException);
    readSyncState.mockRejectedValueOnce(new Error('sync state unavailable'));
    await expect(dispatch()).rejects.toThrow('sync state unavailable');
    expect(start).toHaveBeenCalledTimes(3);
    expect(start.mock.calls.map(args => args[3])).toEqual([pin, pin, pin]);
    expect(f.db.query).toHaveBeenCalledWith(expect.stringContaining('SELECT 1 FROM full_transactions_cache'),
      [owner, [7, 8], pin.from, pin.to]);
  });

  it('does not dispatch onboarding classification without an active banking connection', async () => {
    const f = setup();
    f.billing.hasModuleAccess.mockImplementation(async (_owner: string, module: string) => module !== 'OPEN_BANKING');
    const start = jest.spyOn(f.service, 'start');
    await expect(f.service.startOnboarding(autoIdentity('owner'), 'biz', '00000000-0000-4000-8000-000000000001')).rejects.toBeInstanceOf(ConflictException);
    expect(start).not.toHaveBeenCalled();
    const audits = f.db.query.mock.calls
      .filter(([sql]) => String(sql).includes('INSERT INTO agent_auto_audit_events'))
      .map(([, params]) => params);
    expect(audits.map(params => params[3])).toEqual(['requested', 'rejected']);
    expect(audits[0][0]).toBe('owner');
    expect(audits[1][1]).toBe(audits[0][1]);
    expect(audits[1][5]).toBe('409');
  });

  it('registers a schedule without changing the initial start, version or any opt-in', async () => {
    const f = setup();
    jest.spyOn(f.service, 'profile').mockResolvedValue({missing: []} as any);
    await f.service.authorizeOnboarding(autoIdentity('owner'), 'biz');
    const insert = f.db.query.mock.calls.find(([sql]) => sql.startsWith('INSERT INTO agent_auto_preferences'));
    expect(insert[1]).toEqual(['owner']);
    expect(insert[0]).not.toMatch(/enabled|notice_seen|classification_started|version=/);
  });
  it('requires an approved profile before registering the schedule', async () => {
    const f = setup();
    // No approved fact supplied by this fixture: a complete old questionnaire alone is insufficient.
    f.db.query.mockImplementation(async () => []);
    await expect(
      f.service.authorizeOnboarding(autoIdentity('owner'), 'biz'),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('blocks automation until all supplemental required answers exist for the business', async () => {
    const f = setup(),
      original = f.db.query.getMockImplementation();
    f.db.query.mockImplementation(async (sql: string, ...args: any[]) =>
      sql.startsWith('SELECT f.id,f.scope_kind') ? [] : original(sql, ...args),
    );
    const profile = await f.service.profile('owner', 'biz');
    expect(profile.missing.map((f) => f.key)).toEqual([
      'paidPremises',
      'businessTravelAbroad',
      'subcontractors',
      'imports',
      'deductedExpenses',
    ]);
    await expect(
      f.service.authorizeOnboarding(autoIdentity('owner'), 'biz'),
    ).rejects.toThrow('פרטי החובה');
    expect(f.model.decide).not.toHaveBeenCalled();
  });

  it('dispatches an explicitly requested owner immediately, only after the initial start', async () => {
    const f = setup();
    const tick = jest.spyOn(f.service, 'tick').mockResolvedValue(undefined);
    f.db.query.mockResolvedValue({ affectedRows: 1 });
    await f.service.start(autoIdentity('owner'));
    expect(tick).toHaveBeenCalledWith('owner');
    tick.mockClear();
    f.db.query.mockResolvedValue({ affectedRows: 0 });
    await expect(f.service.start(autoIdentity('owner'))).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(tick).not.toHaveBeenCalled();
  });
  function dispatcher() {
    const f = setup();
    process.env.DEV_ONBOARDING_TIMING = 'false';
    const release = jest.fn(async () => undefined),
      lock = jest.fn(async () => [{ acquired: 1 }]);
    f.db.createQueryRunner = () => ({
      connect: async () => undefined,
      query: lock,
      release,
    });
    jest.spyOn(f.service as any, 'connected').mockResolvedValue(true);
    (f.service as any).preview = {};
    f.db.query.mockImplementation(async (sql: string) =>
      sql.startsWith('SELECT * FROM agent_auto_preferences')
        ? [{ owner_uid: 'owner', version: 1 }]
        : sql.includes('MAX(f.value_text)')
        ? [{ scope_key: 'biz', value_text: 'approved' }]
        : [],
    );
    const batch = jest.spyOn(f.service, 'processApprovedBatch');
    return { ...f, batch, release, lock };
  }
  it('requires the durable click on scheduled, import and direct starts even after the attempt expires', async () => {
    const f = dispatcher();
    const user = autoIdentity('owner');
    const receipt = 'classification_started=true';
    f.db.query.mockImplementation(async (sql: string) => {
      if (sql.startsWith('SELECT * FROM agent_auto_preferences')) {
        expect(sql).toContain(receipt);
        expect(sql).not.toContain('agent_auto_audit_events');
        return [];
      }
      if (sql.startsWith('UPDATE agent_auto_preferences')) {
        expect(sql).toContain(receipt);
        return { affectedRows: 0 };
      }
      return [];
    });
    await expect(f.service.startOnboarding(user, 'biz')).rejects.toThrow('לחיצה');
    await expect(f.service.start(user)).rejects.toThrow('התחל סיווג');
    await f.service.tick();
    await f.service.tick('owner');
    expect(f.batch).not.toHaveBeenCalled();
    expect(f.model.decide).not.toHaveBeenCalled();
    expect(f.db.query.mock.calls.filter(([sql]) => sql.startsWith('SELECT * FROM agent_auto_preferences'))).toHaveLength(2);
  });

  it('persists an owner click atomically before waking the worker and never dispatches on transaction failure', async () => {
    const f = dispatcher();
    const user = autoIdentity('owner');
    const id = '00000000-0000-4000-8000-000000000001';
    jest.spyOn(f.service as any, 'readOnboardingBankReadiness').mockResolvedValue({ status:'ready', window:onboardingWindow() });
    const wake = jest.spyOn(f.service, 'tick').mockResolvedValue(undefined);
    let fail = true;
    let unassigned = true;
    let approved = false;
    jest.spyOn(f.service, 'profile').mockResolvedValue({ missing: [] } as any);
    const receipts = [];
    f.db.query.mockImplementation(async (sql, args) => {
      if (sql.startsWith('SELECT f.id FROM agent_onboarding_profiles')) {
        expect(sql).toContain('FOR UPDATE');
        expect(args.slice(0, 2)).toEqual(['owner', 'biz']);
        return approved ? [{ id: 'approved' }] : [];
      }
      if (sql.includes('LEFT JOIN bill b ON b.id=s.billId')) return unassigned ? [{ id: 7 }] : [];
      if (sql.startsWith('UPDATE agent_auto_preferences')) {
        expect(sql).toContain('SET scan_cursor=0,next_scan_at=NOW(3),classification_started=true WHERE');
        return { affectedRows: 1 };
      }
      if (sql.includes('INSERT INTO agent_auto_audit_events') && args[3] === 'queued') {
        if (fail) throw Error('audit unavailable');
        receipts.push(args.slice(0, 6));
      }
      return [];
    });
    await expect(f.service.startOnboarding(user, 'biz', id)).rejects.toThrow('לשייך');
    expect(wake).not.toHaveBeenCalled();
    unassigned = false;
    await expect(f.service.startOnboarding(user, 'biz', id)).rejects.toThrow('הבנת העסק');
    expect(wake).not.toHaveBeenCalled();
    approved = true;
    await expect(f.service.startOnboarding(user, 'biz', id)).rejects.toThrow('audit unavailable');
    expect(wake).not.toHaveBeenCalled();
    fail = false;
    await f.service.startOnboarding(user, 'biz', id);
    expect(receipts).toEqual([['owner', id, 'biz', 'queued', null, null]]);
    expect(f.db.transaction).toHaveBeenCalledTimes(4);
    expect(wake).toHaveBeenCalledWith('owner');
  });

  it('recovers only the pinned run after a restart and releases saving after its writes settle', async () => {
    const f = dispatcher();
    const fallback = f.db.query.getMockImplementation();
    const id = '00000000-0000-4000-8000-000000000001';
    const updates: any[] = [];
    f.db.query.mockImplementation(async (sql, args) => {
      if (sql.startsWith('SELECT *, DATE_FORMAT(start_date')) return [{session_key:'key',business_number:'biz',
        live_save:1, saving_run:id, first_day:'2026-10-01',last_day:'2026-12-25',state:'running'}];
      if (sql.startsWith('UPDATE onboarding_sessions')) { updates.push(args); return {affectedRows:1}; }
      return fallback(sql,args);
    });
    let applied = false;
    f.batch.mockImplementationOnce(async (...args) => {
      const analysis = args[5];
      expect(analysis.window).toEqual({from:'2026-10-01',to:'2026-12-25'});
      analysis.writes.push(async () => {
        expect(updates).toHaveLength(0);
        applied = true;
      });
      return false;
    });
    await f.service.tick();
    expect(applied).toBe(true);
    expect(updates).toEqual([[false,null,false,'owner','key',id]]);
  });

  it('continues approved batches without a timer gap and retains the advisory lock', async () => {
    const f = dispatcher();
    f.batch
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true)
      .mockResolvedValue(undefined);
    await f.service.tick('owner');
    expect(f.batch).toHaveBeenCalledTimes(3);
    for (const call of f.batch.mock.calls) {
      expect(call[4]).toEqual({ groupRunner: expect.objectContaining({ query: f.lock, release: f.release }) });
    }
    expect(f.db.query).toHaveBeenCalledWith(
      expect.stringContaining('owner_uid=? LIMIT 1'),
      ['owner'],
    );
    expect(f.lock).toHaveBeenLastCalledWith(
      'SELECT RELEASE_LOCK(?)',
      expect.any(Array),
    );
    expect(f.release).toHaveBeenCalledTimes(1);
  });
  it('bounds a continuous drain and releases after failure', async () => {
    const f = dispatcher();
    f.batch.mockResolvedValue(true);
    await f.service.tick('owner');
    expect(f.batch).toHaveBeenCalledTimes(20);
    f.batch.mockReset().mockRejectedValue(new Error('stop'));
    await f.service.tick('owner');
    expect(f.release).toHaveBeenCalledTimes(2);
    expect((f.service as any).busy).toBe(false);
  });
  it.each(['keepintax-dev', 'keepintax-prod'])('keeps onboarding admission open after two minutes and scopes the measured path to DEV (%s)', async (database) => {
    process.env.DB_DATABASE = database;
    const f = dispatcher();
    jest.spyOn(f.service as any, 'check').mockResolvedValue(undefined);
    const read = f.db.query.getMockImplementation();
    f.db.query.mockImplementation((sql: string) =>
      sql.startsWith('UPDATE agent_auto_preferences SET scan_cursor=0')
        ? Promise.resolve({ affectedRows: 1 })
        : read(sql),
    );
    const startTime = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(startTime);
    try {
      (f.service as any).busy = true;
      await f.service.start(autoIdentity('owner'), 'biz');
      expect(f.batch).not.toHaveBeenCalled();
      (f.service as any).busy = false;
      f.batch.mockImplementationOnce(async () => {
        clock.mockReturnValue(startTime + 125_000);
        return true;
      }).mockResolvedValueOnce(undefined);
      await f.service.tick();
      const groupRunner = expect.objectContaining({ query: f.lock, release: f.release });
      const expectedOptions = database === 'keepintax-dev'
        ? { groundedResponse: true, overlapOutcomeChecks: true, groupRunner }
        : { groupRunner };
      expect(f.batch.mock.calls).toEqual([
        ['owner', 'biz', 1, Infinity, expectedOptions, expect.objectContaining({ status: 'complete' })],
        ['owner', 'biz', 1, Infinity, expectedOptions, expect.objectContaining({ status: 'complete' })],
      ]);
      expect(f.release).toHaveBeenCalledTimes(1);
    } finally {
      clock.mockRestore();
    }
  });
  it('does not classify without the cross-process advisory lock', async () => {
    const f = dispatcher();
    f.lock.mockResolvedValue([{ acquired: 0 }]);
    await f.service.tick('owner');
    expect(f.batch).not.toHaveBeenCalled();
    expect(f.release).toHaveBeenCalled();
  });

  function progressive() {
    const f = setup();
    process.env.DEV_ONBOARDING_TIMING = 'false';
    jest.spyOn(f.service as any, 'check').mockResolvedValue(undefined);
    jest.spyOn(f.service as any, 'connected').mockResolvedValue(true);
    const profile: any = {
      missing: [],
      version: 'v',
      context: { personal: '', business: '' },
    };
    jest
      .spyOn(f.service, 'profile')
      .mockImplementation(async () => ({ ...profile }));
    const category: any = {
      id: 5,
      isPrivate: false,
      approvalStatus: 'APPROVED',
      category: { name: 'office' },
      name: 'software',
      account: { vatPercent: 42, isActive: true, reportScope: 'pnl' },
    };
    let bankConnected = true;
    const modules = new Set([ModuleName.AI, ModuleName.OPEN_BANKING]);
    f.billing.hasModulesAccess.mockImplementation(async (_owner, needed) =>
      needed.every((module) => modules.has(module)),
    );
    let catalog: any[] = [category],
      rules: any[] = [],
      started = true,
      purpose = 'business';
    const catalogFor = jest
      .spyOn(f.service as any, 'catalogFor')
      .mockImplementation(async () => catalog);
    f.catalog.withManager = jest.fn(() => f.catalog);
    f.catalog.getMergedExpenseCatalog.mockImplementation(async () => catalog);
    const caches = [1, 2, 3, 4].map((id) => ({
      ...f.cache,
      id,
      externalTransactionId: 'tx-' + id,
      merchantName: 'Merchant ' + id,
    }));
    const rows = caches.map((c) => ({
      id: c.id,
      externalId: c.externalTransactionId,
      amount: c.amount,
      date: '2026-11-01',
      currentCategory: null,
      accountId: 2,
      accountPurpose: 'business',
      merchant: c.merchantName,
      snapshotId: 'snapshot-' + c.id,
    }));
    const states = new Map(rows.map((r) => [r.externalId, 'pending'])),
      committed: string[] = [],
      effects: any[] = [];
    const baseRepo = f.db.getRepository.getMockImplementation();
    f.db.getRepository.mockImplementation((entity) =>
      entity === FullTransactionCache
        ? { find: async () => caches.map((c) => ({ ...c })) }
        : entity === ClassifiedTransactions
        ? { find: async ({where}) => rules.filter(r => where.billId == null || (r.billId === where.billId && r.transactionName === where.transactionName)) }
        : baseRepo(entity),
    );
    const matcher = Object.create(TransactionProcessingService.prototype) as TransactionProcessingService;
    f.processing.automaticRule.mockImplementation((cache, rules, business) => matcher.automaticRule(cache, rules, business));
    f.db.query.mockImplementation(async (sql: string, args: any[]) => {
      if (sql.includes('AS requestIndex')) {
        return args.flatMap((value, index) => index % 3 === 0
          ? rules.filter(rule => rule.userId === value && rule.billId === args[index + 1] && rule.transactionName === args[index + 2])
              .map(rule => ({ requestIndex: index / 3, ruleId: rule.id }))
          : []);
      }
      if (sql.startsWith('SELECT c.id,i.id AS itemId')) {
        return args[0] === 'owner' && args[1] === 'biz'
          ? rows.flatMap((row) => {
              const state = states.get(row.externalId);
              return state === 'classified' ? [{
                id: row.id, itemId: 'item-' + row.id, state, merchantName: row.merchant,
                modelLabel: 'business', amount: row.amount,
              }] : [];
            })
          : [];
      }
      if (sql.startsWith('SELECT COUNT(*) AS count FROM full_transactions_cache c LEFT JOIN'))
        return [{ count: 3 }];
      if (
        sql.startsWith('SELECT pref.version') ||
        sql.startsWith('SELECT version FROM agent_auto_preferences') ||
        sql.startsWith('SELECT * FROM agent_auto_preferences')
      )
        return started ? [{ version: 1 }] : [];
      if (sql.startsWith('SELECT c.id,t.id'))
        return rows.map((r) => ({ id: r.id }));
      if (sql.startsWith('SELECT s.id')) return [{ id: 3, usageType: purpose }];
      if (sql.startsWith('SELECT state'))
        return [{ state: states.get(args[1]) }];
      return [];
    });
    f.classification.prepare.mockImplementation(async (_user, request) => ({
      proposal: JSON.stringify({
        payload: JSON.stringify({
          dto: {
            externalTransactionId: request.externalTransactionId,
            subCategoryId: 5,
            category: 'office',
            subCategory: 'software',
            businessNumber: 'biz',
          },
        }),
      }),
    }));
    let activeWrites = 0,
      peakWrites = 0;
    let beforeWrite = async (_tx: string) => {};
    f.processing.classifyPendingForAgent.mockImplementation(
      async (_owner, tx, preflight, single, automatic) => {
        peakWrites = Math.max(peakWrites, ++activeWrites);
        try {
          await beforeWrite(tx);
          const cache = caches.find((c) => c.externalTransactionId === tx),
            staged: any[] = [];
          const manager = {
            getRepository: f.db.getRepository,
            query: async (sql, args) => {
              if (sql.startsWith('UPDATE agent_auto_items')) {
                staged.push({ sql, args });
                return { affectedRows: 1 };
              }
              return f.db.query(sql, args);
            },
          };
          const out = await preflight(
            { ...cache },
            committed.includes(tx) ? {} : null,
            manager,
            { firebaseId: _owner, hasOpenBanking: bankConnected },
          );
          for (const effect of staged) {
            effects.push(effect);
            states.set(
              tx,
              effect.sql.includes("state='classified'")
                ? 'classified'
                : effect.args[0],
            );
          }
          if (out.dto) {
            committed.push(tx);
            cache.category = out.dto.category;
            cache.privateOverride = out.dto.privateOverride;
            if (single === false && automatic && !automatic.existingRuleId) {
              const rule = { ...out.dto, id: 501 + rules.length, userId: cache.userId, billId: cache.billId, transactionName: cache.merchantName, updatedBySource: 'SYSTEM' };
              rules = [...rules, rule];
              Object.assign(out.result, { ruleId: rule.id });
            }
          }
          await out.afterClassification?.(single ? undefined : {
            id: automatic.existingRuleId ?? out.result.ruleId,
            action: automatic.existingRuleId ? 'applied' : 'created',
          });
          return out.result;
        } finally {
          activeWrites--;
        }
      },
    );
    const entry = (id: number) => ({
      transactionId: id,
      status: 200,
      result: {
        modelCalled: true,
        decision: {
          purpose: 'business',
          reason: 'software',
          classification: { status: 'selected', subCategoryId: 5 },
        },
      },
    });
    return {
      ...f,
      rows,
      caches,
      committed,
      states,
      effects,
      entry,
      profile,
      catalogFor,
      savedRules: () => rules,
      writesPeak: () => peakWrites,
      hold: (fn) => {
        beforeWrite = fn;
      },
      change: (kind: string) => {
        if (kind === 'schedule reset') started = false;
        if (kind === 'source') purpose = 'home';
        if (kind === 'profile') profile.version = 'changed';
        if (kind === 'catalog') catalog = [];
        if (kind === 'rules') rules = [{ id: 99, billId: caches[0].billId, transactionName: caches[0].merchantName }];
        if (kind === 'manual') Object.assign(caches[0], { classificationSource: 'USER', privateOverride: true });
        if (kind === 'cache') caches[0].amount = -99;
        if (kind === 'lock') caches[0].isLocked = true;
        if (kind === 'item') states.set('tx-1', 'classified');
        if (kind === 'AI') modules.delete(ModuleName.AI);
        if (kind === 'banking module') modules.delete(ModuleName.OPEN_BANKING);
        if (kind === 'banking connection') bankConnected = false;
      },
    };
  }
  it('persists webinar outcomes through owner-locked one-time writes without model or recurring rules', async () => {
    const f = progressive();
    const owner = 'onboarding-demo-exempt-v1', business = '999410012';
    jest.spyOn(access, 'verifiedDemoOwner').mockResolvedValue({ key: 'exempt', generation: 1, webinarMonth: '2026-12' });
    const ids = ['AV1-05', 'AV3-12', 'AV3-13', 'AV3-25'];
    f.caches.forEach((c, i) => {
      const t = scenarios[0].transactions.find(x => x.id === ids[i]);
      Object.assign(c, { externalTransactionId: t.id, merchantName: t.merchant, amount: t.amount,
        paymentIdentifier: t.source, transactionDate: new Date(t.date), currency: 'ILS',
        businessNumber: business, userId: owner });
      Object.assign(f.rows[i], { externalId: t.id, merchant: t.merchant, amount: t.amount, date: t.date });
      f.states.set(t.id, 'pending');
    });
    const template = (await f.catalogFor.getMockImplementation()())[0];
    f.catalogFor.mockResolvedValue([{ ...template, name: 'תוכנות' }, { ...template, id: 6, name: 'הוצאות משרד' }]);
    const bulkForAutomation = jest.fn();
    (f.service as any).preview = { readForAutomation: async () => ({ rows: f.rows }), bulkForAutomation };
    await f.service.processApprovedBatch(owner, business, 1);
    expect(f.committed).toEqual(['AV1-05']);
    expect(f.effects.filter(effect => effect.args.includes('manual'))).toHaveLength(0);
    expect(f.effects.filter(effect => effect.args.includes('question'))).toHaveLength(3);
    expect(f.savedRules()).toHaveLength(0);
    const query = f.db.query.getMockImplementation();
    f.db.query.mockImplementation(async (sql, args) => sql.startsWith('SELECT c.id,t.id')
      ? [{ id: 2, state: 'pending', answer: 'כבל למסך בעמדת העריכה' }] : query(sql, args));
    f.states.set('AV3-12', 'pending');
    await f.service.processApprovedBatch(owner, business, 1);
    expect(f.committed).toEqual(['AV1-05', 'AV3-12']);
    expect(f.savedRules()).toHaveLength(0);
    expect(await f.service.process(owner, 1, 1)).toBe('skip');
    expect(bulkForAutomation).not.toHaveBeenCalled();
    expect(f.model.decide).not.toHaveBeenCalled();
    expect(f.processing.automaticRule).not.toHaveBeenCalled();
  });

  it('handles dismissals and deferrals independently in an ordinary continuation', async () => {
    const f = progressive();
    const template = (await f.catalogFor.getMockImplementation()())[0];
    f.catalogFor.mockResolvedValue([{ ...template, name: 'שונות', category: { name: 'שונות' } }]);
    const query = f.db.query.getMockImplementation();
    f.db.query.mockImplementation(async (sql, args) => sql.startsWith('SELECT c.id,t.id')
      ? ['לא מעניין', 'זה לא רלוונטי.', 'לא קשור לעסק', 'לא יודע'].map((answer, i) =>
          ({ id: i + 1, state: 'pending', answer, question: 'מה נרכש?' })) : query(sql, args));
    const bulkForAutomation = jest.fn();
    (f.service as any).preview = { readForAutomation: async () => ({ rows: f.rows }), bulkForAutomation };
    await f.service.processApprovedBatch('owner', 'biz', 1);
    expect(f.committed).toEqual(['tx-1', 'tx-2', 'tx-3']);
    for (const row of f.caches.slice(0, 3)) expect(row).toMatchObject({ category: 'שונות', privateOverride: true });
    expect(f.states.get('tx-4')).toBe('resolved');
    expect(f.effects.find(e => e.args[0] === 'resolved').args.slice(2, 5)).toEqual([null, null, 'unclassified']);
    expect(f.savedRules()).toHaveLength(0);
    expect(bulkForAutomation).not.toHaveBeenCalled();
  });

  it('uses a one-time private override for an individual dismissal without applying a merchant rule', async () => {
    const f = setup();
    f.item.answer = 'לא רלוונטי לעסק';
    f.catalog.getMergedExpenseCatalog.mockResolvedValue([{ id: 5, category: { name: 'שונות' },
      name: 'שונות', isPrivate: false, approvalStatus: 'APPROVED', account: { isActive: true, reportScope: 'pnl' } }]);
    f.classification.prepare.mockResolvedValue({ proposal: JSON.stringify({ payload: JSON.stringify({
      dto: { subCategoryId: 5, category: 'שונות', subCategory: 'שונות' },
    }) }) });
    await f.service.process('owner', 1, 1);
    expect(f.write).toHaveBeenCalledWith(expect.objectContaining({ subCategory: 'שונות', privateOverride: true }),
      true, { oneTime: true });
    expect(f.model.decide).not.toHaveBeenCalled();
    expect(f.processing.automaticRule).not.toHaveBeenCalled();
  });

  it.each(['לא זוכרת', 'אני לא זוכר', 'לא יודע', 'לא רלוונטי'])('closes uncertainty or unavailable miscellaneous without a new question: %s', async answer => {
    const f = setup();
    f.item.answer = answer;
    await f.service.process('owner', 1, 1);
    expect(f.write).not.toHaveBeenCalled();
    expect(f.model.decide).not.toHaveBeenCalled();
    expect(f.db.query).toHaveBeenCalledWith(expect.stringContaining("state='resolved'"), expect.arrayContaining([null]));
  });

  it('saves a dismissed music question as a one-time private override on miscellaneous', async () => {
    const f = progressive();
    const owner = 'onboarding-demo-licensed-v1', business = '999410020';
    jest.spyOn(access, 'verifiedDemoOwner').mockResolvedValue({ key: 'licensed', generation: 1, webinarMonth: '2026-12' });
    const t = scenarios[1].transactions.find(row => row.id === 'TA3-26');
    Object.assign(f.caches[0], { externalTransactionId: t.id, merchantName: t.merchant, amount: t.amount,
      paymentIdentifier: t.source, transactionDate: new Date(t.date), currency: 'ILS',
      businessNumber: business, userId: owner });
    Object.assign(f.rows[0], { externalId: t.id, merchant: t.merchant, amount: t.amount, date: t.date });
    f.states.set(t.id, 'pending');
    const template = (await f.catalogFor.getMockImplementation()())[0];
    f.catalogFor.mockResolvedValue([{ ...template, name: 'שונות', category: { name: 'שונות' } }]);
    const query = f.db.query.getMockImplementation();
    f.db.query.mockImplementation(async (sql, args) => sql.startsWith('SELECT c.id,t.id')
      ? [{ id: 1, state: 'pending', answer: 'לא מעניין' }] : query(sql, args));
    (f.service as any).preview = { readForAutomation: async () => ({ rows: [f.rows[0]] }) };
    await f.service.processApprovedBatch(owner, business, 1);
    expect(f.committed).toEqual([t.id]);
    expect(f.caches[0].privateOverride).toBe(true);
    expect(f.savedRules()).toHaveLength(0);
  });

  it('returns the same group IDs for onboarding decisions covered by one clarification', async () => {
    const f = progressive();
    const items = [
      { id: 'a', merchant: 'Supplier', progress: null },
      { id: 'b', merchant: ' supplier ', progress: null },
      { id: 'c', merchant: 'Supplier', progress: { previous: 'Different earlier answer' } },
      { id: 'd', merchant: 'Supplier', progress: null, failureKind: 'technical' },
    ].map(item => ({ ...item, state: 'waiting', label: 'clarification', question: 'What was purchased?', eligible: 1 }));
    f.db.query.mockImplementation(async (sql, args) => {
      if (sql.startsWith('SELECT c.id,i.id AS itemId'))
        return items.map((item, index) => ({
          ...item, id: index + 1, itemId: item.id, merchantName: item.merchant, modelLabel: item.label,
        }));
      if (sql.startsWith('SELECT i.id,i.state,i.question,i.reason')) {
        expect(args).toEqual(['owner', 'biz']);
        return items;
      }
      return [{ count: 0 }];
    });
    const result = await f.service.onboardingResult(autoIdentity('owner'), 'biz');
    const groups = new Map(result.decisions.map(row => [row.itemId, row.clarificationGroupId]));
    expect(groups).toEqual(new Map([['a', 'a'], ['b', 'a'], ['c', 'c'], ['d', undefined]]));
  });

  it('keeps repeated clarification previews in one group while results are saved', async () => {
    const f = progressive();
    const base = { transactionDate: '2026-11-01', label: 'clarification', amount: -100, currency: 'ILS' };
    const previews = [
      { ...base, id: 1, merchantName: 'Supplier' },
      { ...base, id: 2, merchantName: ' supplier ' },
      { ...base, id: 3, merchantName: 'Other supplier' },
    ];
    const analysis = { window: { from: '2026-10-01', to: '2026-12-26' }, runId: 'run',
      status: 'running', progress: { total: 3, completed: 3 }, saving: true,
      rows: new Map(previews.map(row => [row.id, row])) };
    (f.service as any).onboardingAnalyses.set(JSON.stringify(['owner', 'biz']), analysis);

    let saved = 0;
    f.db.query.mockImplementation(async sql => {
      if (sql.startsWith('SELECT c.id,i.id AS itemId'))
        return previews.slice(0, saved).map(row => ({
          ...row, itemId: 'saved:' + row.id, modelLabel: row.label, state: 'waiting',
        }));
      if (sql.startsWith('SELECT i.id,i.state,i.question,i.reason'))
        return previews.slice(0, saved).map(row => ({
          id: 'saved:' + row.id, merchant: row.merchantName, label: row.label,
          state: 'waiting', question: 'What was purchased?', eligible: 1, progress: null,
        }));
      return [{ count: 0 }];
    });

    for (saved = 0; saved <= 3; saved++) {
      if (saved === 3) {
        analysis.status = 'complete';
        analysis.saving = false;
      }
      const result = await f.service.onboardingResult(autoIdentity('owner'), 'biz');
      const keys = new Map(result.decisions.map(row => [row.id, row.clarificationGroupId]));
      expect(keys.size).toBe(3);
      expect(keys.get(1)).toBeDefined();
      expect(keys.get(2)).toBe(keys.get(1));
      expect(keys.get(3)).toBeDefined();
      expect(keys.get(3)).not.toBe(keys.get(1));
    }
    expect(previews.every(row => !('clarificationGroupId' in row))).toBe(true);
  });

  it('returns full charged amounts for qualifying saved results and separates pending examples', async () => {
    const f = progressive();
    let resultReads = 0;
    const account = { isActive: true, recognitionType: 'RECOGNIZED', reportScope: 'pnl' };
    f.catalogFor.mockResolvedValue([
      { id: 1, categoryId: 72, approvalStatus: 'APPROVED', account: { ...account, taxPercent: 30, vatPercent: 0 } },
      { id: 2, approvalStatus: 'APPROVED', account: { ...account, taxPercent: 0, vatPercent: 18 } },
      { id: 3, approvalStatus: 'APPROVED', account: { ...account, taxPercent: 0, vatPercent: 0 } },
      { id: 4, approvalStatus: 'APPROVED', account: { ...account, recognitionType: 'NOT_APPLICABLE', reportScope: 'technical' } },
      { id: 6, isPrivate: true },
    ]);
    f.db.query.mockImplementation(async (sql, args) => {
      if (sql.includes('respondedOutgoingCount')) {
        expect(args).toEqual([1, 2, 5, 6, 7, 8, 'owner', 'biz']);
        expect(sql).toContain('c.sourceRecordId IS NOT NULL');
        expect(sql).toContain('manual.userId=c.userId');
        expect(sql).toContain('manual.externalTransactionId=c.externalTransactionId AND manual.businessNumber=c.businessNumber');
        expect(sql.match(/NOT \(manual.classificationSource <=> 'USER'\)/g)).toHaveLength(2);
        return [{ count: '73', outgoingCount: '65', classificationOutgoingCount: '57', respondedOutgoingCount: '4' }];
      }
      expect(args).toEqual(['owner', 'biz']);
      if (sql.startsWith('SELECT c.id,i.id AS itemId')) {
        if (++resultReads === 1) {
          throw Object.assign(new Error('Database connection reset'), {
            driverError: { code: 'ECONNRESET' },
          });
        }
        return [
          { id: 1, state: 'classified', subCategoryId: 1, amount: '-1000.00', paymentSource: 'Card 8742' },
          { id: 2, state: 'classified', subCategoryId: 2, amount: '-700.00' },
          { id: 3, state: 'classified', subCategoryId: 3, amount: '-500.00' },
          { id: 5, state: 'classified', subCategoryId: 4, amount: '-1700.00', reportScope: 'technical', modelLabel: 'private' },
          { id: 6, state: 'classified', subCategoryId: 6, amount: '-15.00' },
          { id: 7, state: 'classified', subCategoryId: 1, amount: '-25.00', privateOverride: true },
          { id: 8, state: 'classified', subCategoryId: 1, amount: '-35.00', modelLabel: 'private' },
        ];
      }
      if (sql.includes('LIMIT 5')) return [{ id: 4, amount: '-50.00' }];
      return [{ count: 1 }];
    });
    const result = await f.service.onboardingResult(autoIdentity('owner'), 'biz');
    expect(resultReads).toBe(2);
    expect(result.rows.map(({amount}) => amount)).toEqual(['-1000.00', '-700.00']);
    expect(result.rows[0].paymentSource).toBe('Card 8742');
    expect(result.rows[0].categoryId).toBe(72);
    expect(result.decisions.find(row => row.id === 8)?.categoryId).toBe(72);
    expect(result.vatRatesByYear).toMatchObject({ 2024: 0.17, 2026: 0.18 });
    expect(result.importedRows).toEqual([{ id: 4, amount: '-50.00' }]);
    expect(result.importedCount).toBe(73);
    expect(result.importedOutgoingCount).toBe(65);
    expect(result.classificationOutgoingCount).toBe(57);
    expect(result.respondedOutgoingCount).toBe(4);
    expect(result.decisions.map(({ id, label, recognized }) => ({ id, label, recognized }))).toEqual(
      [...[8, 7, 6].map(id => ({ id, label: 'private', recognized: false })),
        { id: 5, label: 'technical', recognized: false }],
    );
  });

  it('streams onboarding previews only until saving finishes and falls back to saved rows', async () => {
    const f = progressive();
    const key = JSON.stringify(['owner', 'biz']);
    const preview = { id: 2, transactionDate: '2026-11-01', label: 'business', amount: -100, merchantName: 'Temporary', currency: 'ILS', recognized: true };
    const analysis = { window: { from: '2026-10-01', to: '2026-12-26' }, runId: 'run', status: 'running',
      progress: { total: 18, completed: 18 },
      saving: false, lastRowId: 2, rows: new Map([[2, preview], [3, { ...preview, id: 3, transactionDate: '2026-09-30' }]]) };
    const retained = (f.service as any).onboardingAnalyses;
    retained.set(key, analysis);
    let persisted: unknown[] = [];
    f.catalogFor.mockResolvedValue([{
      id: 1, approvalStatus: 'APPROVED',
      account: { isActive: true, recognitionType: 'RECOGNIZED', reportScope: 'pnl', taxPercent: 100 },
    }]);
    f.db.query.mockImplementation(async sql =>
      sql.startsWith('SELECT c.id,i.id AS itemId') ? persisted : [{ count: 0 }]);
    const read = () => f.service.onboardingResult(autoIdentity('owner'), 'biz');
    expect((await read()).decisions).toEqual([preview]);
    analysis.status = 'complete';
    analysis.saving = true;
    expect((await read()).decisions).toEqual([preview]);

    analysis.saving = false;
    persisted = [{ id: 1, state: 'classified', modelLabel: 'business', subCategoryId: 1, amount: -50 }];
    const saved = await read();
    expect(saved.rows.map(row => row.id)).toEqual([1]);
    expect(saved.decisions.map(row => row.id)).toEqual([1]);
    expect(saved.analysis?.lastRowId).toBeUndefined();

    persisted = [];
    const reset = await read();
    expect(reset.rows).toEqual([]);
    expect(reset.decisions).toEqual([]);
    expect(reset.analysis?.progress).toEqual({ total: 18, completed: 18 });
  });

  it('persists a donation under the annual label without a private override', async () => {
    const f = progressive();
    const category = { id: 5, name: 'תרומות מוכרות', category: { name: 'החזרי מס ודוח שנתי' },
      isPrivate: false, approvalStatus: 'APPROVED', account: { reportScope: 'annual', isActive: true } };
    f.catalogFor.mockResolvedValue([category]);
    const repo = f.db.getRepository.getMockImplementation();
    f.db.getRepository.mockImplementation(entity => entity.name === 'AnnualReport'
      ? { findOne: jest.fn().mockResolvedValue(null) }
      : repo(entity));
    (f.service as any).preview = {
      readForAutomation: async () => ({ rows: f.rows }),
      bulkForAutomation: async (_user, _body, admission) => {
        const entry = f.entry(1);
        entry.result.decision.purpose = 'annual';
        await admission.onGroup([entry], async () => {});
        return { results: [entry] };
      },
    };
    await f.service.processApprovedBatch('owner', 'biz', 1);
    expect(f.committed).toEqual(['tx-1']);
    expect(f.caches[0].privateOverride).toBeUndefined();
    expect(f.effects[0].args).toContain('תרומות מוכרות');
    expect(f.effects[0].args).toContain('annual');
  });

  it('classifies imported history outside the onboarding months through the locked write', async () => {
    const f = progressive();
    f.rows[0].date = '2020-01-01';
    f.caches[0].transactionDate = new Date(f.rows[0].date);
    (f.service as any).preview = {
      readForAutomation: async () => ({ rows: [f.rows[0]] }),
      bulkForAutomation: async () => ({ results: [f.entry(1)] }),
    };
    await f.service.processApprovedBatch('owner', 'biz', 1);
    expect(f.caches[0].category).toBe('office');
  });

  it('saves a permanent private override with an ordinary expense label on a home account', async () => {
    const f = progressive();
    f.change('source');
    f.rows.forEach(row => row.accountPurpose = 'home');
    (f.service as any).preview = {
      readForAutomation: async () => ({ rows: f.rows }),
      bulkForAutomation: async (_user, _body, admission) => {
        const entry = f.entry(1);
        entry.result.decision.purpose = 'private';
        await admission.onGroup([entry], async () => {});
        return { results: [entry] };
      },
    };
    await f.service.processApprovedBatch('owner', 'biz', 1);
    expect(f.caches[0]).toMatchObject({ category: 'office', privateOverride: true });
    expect(f.effects[0].args).toContain('software');
    const audit = f.db.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO agent_auto_audit_events'));
    expect(audit?.[1].slice(4, 7)).toEqual([1, 'classified', 5]);
    expect(JSON.parse(audit?.[1][8])).toEqual({
      label: 'private', source: 'model', reason: 'software', question: null,
      modelPurpose: 'private', modelReason: 'software', rule: { id: 501, action: 'created' },
    });
  });
  it('routes a foreign SYSTEM private rule to individual clarification before bulk inference', async () => {
    const f = progressive();
    const bulk = jest.fn();
    f.processing.automaticRule.mockReturnValue({ id: 7, businessNumber: 'other',
      updatedBySource: 'SYSTEM', privateOverride: true });
    const individual = jest.spyOn(f.service, 'process').mockResolvedValue('skip');
    (f.service as any).preview = {
      readForAutomation: async () => ({ rows: f.rows.slice(0, 1) }), bulkForAutomation: bulk,
    };
    await f.service.processApprovedBatch('owner', 'biz', 1);
    expect(individual).toHaveBeenCalledWith('owner', 1, 1, true, expect.any(Function));
    expect(bulk).not.toHaveBeenCalled();
    expect(f.committed).toEqual([]);
  });
  it('asks for the expense type instead of saving a private model override on a business account', async () => {
    const f = progressive();
    const entry = f.entry(1);
    entry.result.decision.purpose = 'private';
    (f.service as any).preview = {
      readForAutomation: async () => ({ rows: f.rows }),
      bulkForAutomation: async () => ({ results: [entry] }),
    };
    await f.service.processApprovedBatch('owner', 'biz', 1);
    expect(f.committed).toEqual([]);
    expect(f.effects[0].args[2]).toBe('מה נרכש בתשלום הזה?');
  });
  it('saves a validated monthly card settlement with its technical category and no private override', async () => {
    const f = progressive();
    f.catalogFor.mockResolvedValue([{
      id: 5,
      name: 'חיוב אשראי חודשי',
      category: { name: 'בנק, אשראי ותנועות' },
      isPrivate: false,
      approvalStatus: 'APPROVED',
      account: { reportScope: 'technical', isActive: true },
    }]);
    (f.service as any).preview = {
      readForAutomation: async () => ({ rows: f.rows }),
      bulkForAutomation: async (_user, _body, admission) => {
        const entry = f.entry(1);
        entry.result.decision.purpose = 'private';
        await admission.onGroup([entry], async () => {});
        return { results: [entry] };
      },
    };

    await f.service.processApprovedBatch('owner', 'biz', 1);

    expect(f.committed).toEqual(['tx-1']);
    expect(f.caches[0].privateOverride).toBeUndefined();
    expect(f.effects[0].args).toContain('חיוב אשראי חודשי');
    expect(f.effects[0].args).toContain('technical');
    expect(f.states.get('tx-1')).toBe('classified');
  });

  it('saves split recurring transactions individually without creating a shared rule', async () => {
    const f = progressive();
    f.rows[1].merchant = f.rows[0].merchant;
    f.caches[1].merchantName = f.caches[0].merchantName;
    (f.service as any).preview = {
      readForAutomation: async () => ({ rows: f.rows }),
      bulkForAutomation: async (_user, _body, admission) => {
        expect(admission.groupMembers.get(1).map(row => row.transactionId)).toEqual([2]);
        await admission.onOversizedGroup(1, [2]);
        const selected = f.entry(1);
        const clarification = f.entry(2);
        clarification.result.decision.purpose = 'clarify';
        await admission.onGroup([selected, clarification], async () => {});
        return { results: [selected, clarification] };
      },
    };

    await f.service.processApprovedBatch('owner', 'biz', 1);

    expect(f.committed).toEqual(['tx-1']);
    expect(f.states.get('tx-2')).toBe('waiting');
    expect(f.processing.classifyPendingForAgent.mock.calls.find(([, id]) => id === 'tx-1')?.slice(3))
      .toEqual([true, { oneTime: true }]);
  });

  it('saves a provider FX fee on a business credit card at the approved 100% mapping without asking the model', async () => {
    const f = progressive();
    f.rows.splice(1);
    Object.assign(f.rows[0], { merchant: 'עמלת עסקאות מט״ח בחו״ל', sourceType: 'CREDIT_CARD' });
    f.caches[0].merchantName = f.rows[0].merchant;
    f.catalogFor.mockResolvedValue([{
      id: 56, name: 'עמלות ודמי כרטיס', category: { name: 'בנק, אשראי ותנועות' },
      isPrivate: false, approvalStatus: 'APPROVED',
      account: { reportScope: 'pnl', isActive: true, taxPercent: 100, vatPercent: 0 },
    }]);
    const query = f.db.query.getMockImplementation();
    f.db.query.mockImplementation((sql, args) => sql.startsWith('SELECT s.id')
      ? Promise.resolve([{ id: 3, sourceType: 'CREDIT_CARD', usageType: 'business' }])
      : query(sql, args));
    const bulkForAutomation = jest.fn();
    (f.service as any).preview = {
      readForAutomation: async () => ({ rows: f.rows }),
      bulkForAutomation,
    };

    await f.service.processApprovedBatch('owner', 'biz', 1);

    expect(bulkForAutomation).not.toHaveBeenCalled();
    expect(f.committed).toEqual(['tx-1']);
    expect(f.states.get('tx-1')).toBe('classified');
    expect(f.effects[0].args).toContain('עמלות ודמי כרטיס');
    expect(f.effects[0].args).toContain('business');
    const audit = f.db.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO agent_auto_audit_events'));
    expect(JSON.parse(audit[1][8])).toMatchObject({ source: 'system', label: 'business', question: null });
  });

  it.each(['invalid', 'clarify', 'failed'])('leaves answered %s unclassified and skips it in later scans', async failure => {
    const f = progressive();
    const query = f.db.query.getMockImplementation();
    f.db.query.mockImplementation((sql, args) => sql.startsWith('SELECT c.id,t.id')
      ? [{ id: 1, state: f.states.get('tx-1'), answer: 'תשובה', clarificationKind: f.effects[0]?.args[4] }]
      : query(sql, args));
    const entry = failure === 'clarify'
      ? { transactionId: 1, status: 200, result: { modelCalled: true, decision: { purpose: 'clarify', question: 'שוב?' } } }
      : { transactionId: 1, status: 503, invalidModelOutput: failure === 'invalid' };
    const bulkForAutomation = jest.fn(async () => ({ results: [entry] }));
    (f.service as any).preview = { readForAutomation: async () => ({ rows: f.rows }), bulkForAutomation };
    await f.service.processApprovedBatch('owner', 'biz', 1);
    expect(f.committed).toEqual([]);
    expect(f.states.get('tx-1')).toBe('resolved');
    expect(f.effects[0].args.slice(2,5)).toEqual([null, null, 'unclassified']);
    expect(f.effects[0].sql).toContain('read_at=NOW(3)');
    await f.service.processApprovedBatch('owner', 'biz', 1);
    f.states.set('tx-1', 'pending');
    await f.service.processApprovedBatch('owner', 'biz', 1);
    expect(bulkForAutomation).toHaveBeenCalledTimes(1);
  });
  it('closes exhausted invalid output without a question', async () => {
    const f = progressive();
    (f.service as any).preview = {
      readForAutomation: async () => ({ rows: f.rows }),
      bulkForAutomation: async () => ({ results: [{ transactionId: 1, status: 503, invalidModelOutput: true }] }),
    };
    await f.service.processApprovedBatch('owner', 'biz', 1);
    expect(f.effects[0].args.slice(2, 5)).toEqual([
      null, null, 'unclassified',
    ]);
  });
  it('retries an invalid individual decision once and saves a corrected classification', async () => {
    const f = setup();
    f.model.decide.mockRejectedValueOnce(Error('INVALID_DECISION'));
    await f.service.process('owner', 1, 1);
    expect(f.model.decide).toHaveBeenCalledTimes(2);
    expect(f.write).toHaveBeenCalledTimes(1);
  });
  it('closes after two invalid individual responses', async () => {
    const f = setup();
    f.model.decide.mockRejectedValue(Error('INVALID_DECISION'));
    await f.service.process('owner', 1, 1);
    expect(f.model.decide).toHaveBeenCalledTimes(2);
    expect(f.db.query).toHaveBeenCalledWith(
      expect.stringContaining("'$.clarificationKind','unclassified'"),
      [expect.any(String), null, 'item', 'owner'],
    );
    expect(f.write).not.toHaveBeenCalled();
  });
  it('never retries an answered individual decision or a later scan of a manual item', async () => {
    const f = setup();
    f.item.answer = 'תשובה';
    f.model.decide.mockRejectedValue(Error('INVALID_DECISION'));
    await f.service.process('owner', 1, 1);
    expect(f.db.query).toHaveBeenCalledWith(expect.stringContaining("state='resolved'"), [expect.any(String), null, f.item.id, 'owner']);
    Object.assign(f.item, { display_json: { clarificationKind: 'manual' } });
    await f.service.process('owner', 1, 1);
    expect(f.model.decide).toHaveBeenCalledTimes(1);
  });
  it('returns the same committed classification with diagnostics off, enabled and unavailable', async () => {
    const root = await mkdtemp(join(tmpdir(), 'worker-parity-'));
    const info = jest.spyOn(console, 'info').mockImplementation(() => {});
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const run = async (mode: 'off' | 'on' | 'broken') => {
      const f = progressive();
      Object.assign(process.env, { DB_DATABASE: 'keepintax-dev', NODE_ENV: mode === 'off' ? 'test' : 'development',
        LOCALAPPDATA: mode === 'broken' ? join(root, 'file') : root, K_SERVICE: '' });
      (f.service as any).preview = {
        readForAutomation: async () => ({ rows: f.rows }),
        bulkForAutomation: async (_user, _body, admission) => {
          const entry = f.entry(1);
          await admission.onGroup([entry], async () => {});
          return { results: [entry] };
        },
      };
      const trace = new ClassificationTelemetry('explicit');
      await trace.run(() => f.service.processApprovedBatch('owner','biz',1));
      expect(f.committed).toEqual(['tx-1']);
      await flushClassificationLogs();
      return { id: trace.runId, committed: f.committed, states: f.states };
    };
    try {
      const off = await run('off');
      const on = await run('on');
      const { summarize } = require('../../scripts/read-classification-run.cjs');
      const result = await summarize(join(root, 'Keepintax','logs','classification-private-dev'), on.id);
      expect(result.rows.find(r => r.transactionId === 1)).toMatchObject({proposed: 5, saved: 5, outcome: 'classified'});
      await writeFile(join(root, 'file'), 'blocked');
      const broken = await run('broken');
      for (const sample of [on, broken]) {
        expect(sample.committed).toEqual(off.committed);
        expect(sample.states).toEqual(off.states);
      }
      expect(warn).toHaveBeenCalledWith('ONBOARDING_CLASSIFICATION_LOCAL_LOG_UNAVAILABLE');
    } finally {
      await flushClassificationLogs();
      info.mockRestore();
      warn.mockRestore();
      await rm(root, {recursive:true,force:true});
    }
  });
  it('reconstructs worker rejection of an unmapped synthetic proposal from private files', async () => {
    const f = progressive();
    const root = await mkdtemp(join(tmpdir(), 'worker-trace-'));
    Object.assign(process.env, { DB_DATABASE: 'keepintax-dev', NODE_ENV: 'development', LOCALAPPDATA: root, K_SERVICE: '' });
    const trace = new ClassificationTelemetry('explicit');
    const proposal = f.entry(1);
    proposal.result.decision.classification.subCategoryId = 999999;
    (f.service as any).preview = {
      readForAutomation: async () => ({ rows: f.rows }),
      bulkForAutomation: async (_user, _body, admission) => {
        await admission.onGroup([proposal], async () => {});
        return { results: [proposal] };
      },
    };
    try {
      await trace.run(() => f.service.processApprovedBatch('owner', 'biz', 1));
      await flushClassificationLogs();
      expect(f.committed).toEqual([]);
      const { summarize } = require('../../scripts/read-classification-run.cjs');
      const report = await summarize(join(root, 'Keepintax', 'logs', 'classification-private-dev'), trace.runId);
      const row = report.rows.find(item => item.transactionId === 1);
      expect(row).toMatchObject({ proposed: 999999, outcome: 'waiting', reasonCode: 'purpose_or_catalog', catalogContainsId: false,
        evidence: 'unknown', feedback: [] });
      expect(row.stages).toEqual(expect.arrayContaining(['worker.available', 'write.input', 'write.check', 'audit.outcome', 'write.waiting']));
    } finally {
      await flushClassificationLogs();
      await rm(root, { recursive: true, force: true });
    }
  });
  it('journals the model reason and final clarification question for an onboarding outcome', async () => {
    const f = progressive();
    const entry = f.entry(1);
    Object.assign(entry.result.decision, {
      purpose: 'clarify',
      reason: 'מטרת התשלום אינה ידועה',
      classification: { status: 'clarify', reason: 'חסר מה נרכש', question: 'מה נרכש?' },
    });
    (f.service as any).preview = {
      readForAutomation: async () => ({ rows: f.rows }),
      bulkForAutomation: async (_user, _body, admission) => {
        await admission.onGroup([entry], async () => {});
        return { results: [entry] };
      },
    };
    await f.service.processApprovedBatch('owner', 'biz', 1);
    expect(f.committed).toEqual([]);
    const audit = f.db.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO agent_auto_audit_events'));
    expect(audit?.[1].slice(4, 7)).toEqual([1, 'waiting', null]);
    expect(JSON.parse(audit?.[1][8])).toEqual({
      label: 'clarification', source: 'model', reason: 'חסר מה נרכש', question: 'מה נרכש?',
      modelPurpose: 'clarify', modelReason: 'מטרת התשלום אינה ידועה', modelQuestion: 'מה נרכש?',
    });
  });
  it('validates a selected category from the catalog already read for write freshness', async () => {
    const f = progressive();
    (f.service as any).preview = {
      readForAutomation: async () => ({ rows: f.rows }),
      bulkForAutomation: async (_user, _body, admission) => {
        const entry = f.entry(1);
        await admission.onGroup([entry], async () => {});
        return { results: [entry] };
      },
    };
    await f.service.processApprovedBatch('owner', 'biz', 1);
    expect(f.committed).toEqual(['tx-1']);
    expect(f.catalogFor).toHaveBeenCalledTimes(2);
    expect(f.catalog.withManager).not.toHaveBeenCalled();
    expect(f.classification.prepare).not.toHaveBeenCalled();
    expect(f.billing.hasModulesAccess).toHaveBeenCalledTimes(1);
    expect(f.billing.hasModulesAccess).toHaveBeenCalledWith('owner', [
      ModuleName.AI,
      ModuleName.OPEN_BANKING,
    ]);
    expect(f.effects[0].args).toContain('software');
  });
  it('publishes deferred analysis groups with catalog rates before writing results or status rows', async () => {
    const f = progressive();
    f.catalogFor.mockResolvedValue([{
      id: 5, isPrivate: false, approvalStatus: 'APPROVED', category: { name: 'office' }, name: 'software',
      account: { vatPercent: 42, taxPercent: 30, isActive: true, recognitionType: 'RECOGNIZED', reportScope: 'pnl' },
    }]);
    const analysis = {
      window: { from: '2026-10-01', to: '2026-12-26' }, runId: 'sample', status: 'running' as const, saving: false,
      rows: new Map(), visited: new Set<number>(), progress: { total: 0, completed: 0 }, writes: [] as (() => Promise<unknown>)[],
    };
    (f.service as any).preview = {
      readForAutomation: async () => ({ rows: f.rows }),
      bulkForAutomation: async (_user, _body, admission) => {
        await admission.onGroup([f.entry(1)], async () => {});
        expect(analysis.rows.get(1)).toMatchObject({ label: 'business', recognized: true, taxPercent: 30, vatPercent: 42 });
        expect(f.processing.classifyPendingForAgent).not.toHaveBeenCalled();
        expect(f.db.query).not.toHaveBeenCalledWith(expect.stringContaining('INSERT IGNORE INTO agent_auto_items'), expect.anything());
        await admission.onGroup([f.entry(2)], async () => {});
        expect(f.committed).toEqual([]);
        return { results: [f.entry(1), f.entry(2)] };
      },
    };
    await f.service.processApprovedBatch('owner', 'biz', 1, Infinity, undefined, analysis);
    expect(f.committed).toEqual([]);
    expect([...analysis.rows.keys()]).toEqual([1, 2]);
    for (const write of analysis.writes) await write();
    expect(f.committed).toEqual(['tx-1', 'tx-2']);
  });
  it('counts all 18 decisions before any write commits', async () => {
    const f = progressive();
    for (let id = 5; id <= 53; id++) {
      f.rows.push({ ...f.rows[0], id, externalId: 'tx-' + id, snapshotId: 'snapshot-' + id, merchant: 'Merchant ' + id });
      f.caches.push({ ...f.caches[0], id, externalTransactionId: 'tx-' + id, merchantName: 'Merchant ' + id });
      f.states.set('tx-' + id, id <= 18 ? 'pending' : 'classified');
    }
    const query = f.db.query.getMockImplementation();
    f.db.query.mockImplementation(async (sql, params) => sql.startsWith('SELECT c.id,t.id')
      ? f.rows.map(row => ({ id: row.id, slimId: row.id > 18 ? row.id : null }))
      : query(sql, params));
    f.processing.automaticRule.mockImplementation(cache => cache.id <= 5 ? { id: 99 } : undefined);
    const applyExistingRule = jest.spyOn(f.service as any, 'process').mockImplementation(
      async (_owner, _id, _consent, _ruleOnly, onSaved: () => void) => onSaved(),
    );
    const bulkForAutomation = jest.fn(async (_user, body) => ({
      results: body.requests.map(request => f.entry(request.transactionId)),
    }));
    (f.service as any).preview = { readForAutomation: async () => ({ rows: f.rows }), bulkForAutomation };
    const analysis = {
      window: { from: '2026-10-01', to: '2026-12-26' }, runId: 'example', status: 'running' as const,
      saving: false, rows: new Map(), visited: new Set<number>(),
      progress: { total: 0, completed: 0 }, writes: [] as (() => Promise<unknown>)[],
    };
    await f.service.processApprovedBatch('owner', 'biz', 1, Infinity, undefined, analysis);
    expect(analysis.progress).toEqual({ total: 18, completed: 18 });
    expect(applyExistingRule).not.toHaveBeenCalled();
    expect(bulkForAutomation.mock.calls.flatMap(([, body]) => body.requests.map(request => request.transactionId)))
      .toEqual(Array.from({ length: 13 }, (_, index) => index + 6));

    for (const write of analysis.writes.slice(0, 5)) await write();
    expect(applyExistingRule.mock.calls.map(([, id]) => id)).toEqual([1, 2, 3, 4, 5]);
    expect(analysis.progress).toEqual({ total: 18, completed: 18 });
    for (const write of analysis.writes.slice(5)) await write();
    expect(f.committed).toHaveLength(13);
    expect(analysis.progress).toEqual({ total: 18, completed: 18 });
  });
  it('leaves unavailable onboarding proposals unclassified without a live or saved question', async () => {
    const f = progressive();
    const analysis = {
      window: { from: '2026-10-01', to: '2026-12-26' }, runId: 'example', status: 'running' as const,
      saving: false, rows: new Map(), visited: new Set<number>(),
      progress: { total: 0, completed: 0 }, writes: [] as (() => Promise<unknown>)[],
    };
    (f.service as any).preview = {
      readForAutomation: async () => ({ rows: f.rows }),
      bulkForAutomation: async (_user, body) => ({
        results: body.requests.map(({ transactionId }) => ({
          transactionId, status: 200, result: { decision: {
            purpose: 'private', classification: { status: 'unavailable', reason: 'No match' },
          } },
        })),
      }),
    };
    await f.service.processApprovedBatch('owner', 'biz', 1, Infinity, undefined, analysis);
    expect(analysis.progress.completed).toBe(analysis.progress.total);
    expect(analysis.progress.completed).toBeGreaterThan(0);
    for (const write of analysis.writes) await write();
    expect(analysis.rows.size).toBe(0);
    expect(f.effects.some(({ args }) => args.includes('unclassified'))).toBe(true);
  });
  it('excludes history and future rows before inference and rechecks dates at deferred writes', async () => {
    const f = progressive();
    const window = { from: '2026-10-01', to: '2026-12-26' };
    const analysis = { window, runId: 'pinned', status: 'running' as const, saving: false,
      rows: new Map(), visited: new Set<number>(), progress: { total: 0, completed: 0 }, writes: [] as (() => Promise<unknown>)[] };
    ['2026-09-30', window.from, window.to, '2026-12-27'].forEach((date, i) => {
      f.rows[i].date = date;
      f.caches[i].transactionDate = new Date(date);
    });
    const readForAutomation = jest.fn(async () => ({ rows: f.rows }));
    const bulkForAutomation = jest.fn(async (_user, body, admission) => {
      expect(admission.onboardingRange).toEqual(window);
      expect(body.requests.map(r => r.transactionId)).toEqual([2, 3]);
      const results = [f.entry(2), f.entry(3)];
      await admission.onGroup(results, async () => {});
      return { results };
    });
    (f.service as any).preview = { readForAutomation, bulkForAutomation };
    await f.service.processApprovedBatch('owner', 'biz', 1, Infinity, undefined, analysis);
    expect(readForAutomation).toHaveBeenCalledWith(expect.anything(), 'biz', [], window);
    expect([...analysis.rows.keys()]).toEqual([2, 3]);
    f.caches[2].transactionDate = new Date('2026-12-27');
    for (const write of analysis.writes) await write();
    expect(f.committed).toEqual(['tx-2']);
  });

  it('keeps debit card evidence out of a merchant rule group', async () => {
    const f = progressive();
    f.caches.slice(0, 2).forEach(cache => Object.assign(cache, { merchantName: 'MAX', billId: 2 }));
    Object.assign(f.caches[1], { note: 'כרטיס דיירקט' });
    const bulkForAutomation = jest.fn(async (_user, body, admission) => {
      expect(admission.groupMembers.get(1)).toEqual([]);
      expect(body.requests.map(row => row.transactionId)).toEqual([1, 2]);
      return { results: body.requests.map(row => f.entry(row.transactionId)) };
    });
    (f.service as any).preview = {
      readForAutomation: async () => ({ rows: f.rows.slice(0, 2) }),
      bulkForAutomation,
    };
    await f.service.processApprovedBatch('owner', 'biz', 1, Infinity);
    expect(bulkForAutomation).toHaveBeenCalledTimes(1);
    expect(f.savedRules()).toHaveLength(1);
  });
  it.each([[false, false], [true, false], [false, true]])('groups by merchant and bill (separate pages: %s, same month: %s)', async (separate, sameMonth) => {
    const f = progressive();
    const analysis = {
      window: onboardingWindow(), runId: 'merchant-group', status: 'running' as const, saving: false,
      rows: new Map(), visited: new Set<number>(), progress: { total: 0, completed: 0 }, writes: [] as (() => Promise<unknown>)[],
    };
    const { from, to } = onboardingWindow();
    f.caches.forEach((cache, index) => Object.assign(cache, {
      merchantName: index === 2 ? 'אלון חוקוק' : 'אלון צפת',
      billId: index === 3 ? 8 : 2,
      note: 'different-' + index,
      transactionDate: index === 0 || (index === 1 && sameMonth) ? from : to,
      amount: index === 0 ? -255.78 : -299,
    }));
    f.rows[3].accountId = 8;
    let page = separate ? f.rows.slice(0, 1) : f.rows.slice(0, 3);
    const bulk = jest.fn(async (_user, body, admission) => {
      if (!separate && body.requests[0].transactionId === 1)
        expect(admission.groupMembers.get(1).map(r => r.transactionId)).toEqual([2]);
      const results = body.requests.map(({ transactionId }) => f.entry(transactionId));
      await admission.onGroup(results, async () => {});
      return { results };
    });
    (f.service as any).preview = { readForAutomation: async () => ({ rows: page }), bulkForAutomation: bulk };

    await f.service.processApprovedBatch('owner', 'biz', 1, Infinity, undefined, analysis);
    if (separate) {
      page = f.rows.slice(1, 3);
      await f.service.processApprovedBatch('owner', 'biz', 1, Infinity, undefined, analysis);
    }
    page = f.rows.slice(3);
    await f.service.processApprovedBatch('owner', 'biz', 1, Infinity, undefined, analysis);

    expect(bulk.mock.calls.flatMap(([, body]) => body.requests.map(r => r.transactionId))).toEqual([1, 3, 4]);
    expect(f.committed).toEqual([]);
    for (const write of analysis.writes) await write();
    expect(f.committed).toEqual(['tx-1', 'tx-2', 'tx-3', 'tx-4']);
    expect(f.savedRules().map(r => [r.transactionName, r.billId])).toEqual([
      ['אלון צפת', 2], ['אלון חוקוק', 2], ['אלון צפת', 8],
    ]);
    expect(f.savedRules()[0]).not.toHaveProperty('minAbsSum');
    expect(f.savedRules()[0]).not.toHaveProperty('commentPattern');
    const outcomes = f.db.query.mock.calls.filter(([sql, params]) =>
      sql.includes('INSERT INTO agent_auto_audit_events') && params[5] === 'classified',
    );
    const applied = outcomes.find(([, params]) => params[4] === 2);
    expect(JSON.parse(applied?.[1][8]).rule).toEqual({ id: 501, action: 'applied' });
  });

  it.each(['normal', 'once', 'split'])('applies %s scope to model replies without losing exceptions', async mode => {
    const f = progressive();
    f.caches[1].merchantName = f.caches[0].merchantName;
    const rows = f.rows.slice(0, 2);
    rows[1].merchant = rows[0].merchant;
    const query = f.db.query.getMockImplementation();
    const answers = ['תוכנה לעסק', mode === 'split' ? 'הוצאה פרטית' : 'תוכנה לעסק'];
    f.db.query.mockImplementation(async (sql, args) => sql.startsWith('SELECT c.id,t.id')
      ? rows.map(({ id }, i) => ({ id, answer: answers[i], replyOptions: {
          ruleMode: mode === 'normal' ? 'normal' : 'once', answerGroup: 'one',
        } }))
      : query(sql, args));
    const bulk = jest.fn(async (_user, body, admission) => {
      const results = body.requests.map(({ transactionId }) => f.entry(transactionId));
      await admission.onGroup(results, async () => {});
      return { results };
    });
    (f.service as any).preview = { readForAutomation: async () => ({ rows }), bulkForAutomation: bulk };
    await f.service.processApprovedBatch('owner', 'biz', 1);
    expect(bulk.mock.calls[0][1].requests.map(r => r.answer)).toEqual(mode === 'normal' ? [answers[0]] : answers);
    expect(f.committed).toEqual(['tx-1', 'tx-2']);
    expect(f.savedRules()).toHaveLength(mode === 'normal' ? 1 : 0);
  });

  it.each(['normal', 'once'])('respects %s for explicit same-supplier drawer selections', async ruleMode => {
    const f = progressive();
    f.caches[1].merchantName = f.caches[0].merchantName;
    const rows = f.rows.slice(0, 2);
    rows[1].merchant = rows[0].merchant;
    const query = f.db.query.getMockImplementation();
    f.db.query.mockImplementation(async (sql, args) => sql.startsWith('SELECT c.id,t.id')
      ? rows.map(({id}) => ({id, answer:'ציוד', replyOptions: JSON.stringify({ ruleMode, targetId: 5, answerGroup: 'one' })}))
      : query(sql,args));
    const bulk = jest.fn();
    (f.service as any).preview = { readForAutomation: async () => ({ rows }), bulkForAutomation: bulk };
    await f.service.processApprovedBatch('owner','biz',1);
    expect(bulk).not.toHaveBeenCalled();
    expect(f.committed).toEqual(['tx-1','tx-2']);
    expect(f.savedRules()).toHaveLength(ruleMode === 'normal' ? 1 : 0);
  });

  it('sends the continuation answer for each same-supplier transaction and saves each outcome', async () => {
    const f = progressive();
    f.caches[1].merchantName = f.caches[0].merchantName;
    const rows = f.rows.slice(0, 2);
    rows[1].merchant = rows[0].merchant;
    const query = f.db.query.getMockImplementation();
    const answer = 'שני התשלומים עבור תוכנה לעסק';
    f.db.query.mockImplementation(async (sql, args) =>
      sql.startsWith('SELECT c.id,t.id')
        ? rows.map(({ id }) => ({
            id, answer, continuationRun: 'run-1',
            previous: 'שאלת הסוכן: מה נקנה?\nתשובת המשתמש: ' + answer,
          }))
        : query(sql, args),
    );
    const bulk = jest.fn(async (_user, body, admission) => {
      const results = body.requests.map(({ transactionId }) => f.entry(transactionId));
      await admission.onGroup(results, async () => {});
      return { results };
    });
    (f.service as any).preview = { readForAutomation: async () => ({ rows }), bulkForAutomation: bulk };

    await f.service.processApprovedBatch('owner', 'biz', 1);

    expect(bulk.mock.calls[0][1].requests).toEqual(rows.map(({ id, snapshotId }) => ({
      transactionId: id, snapshotId, answer,
    })));
    expect(bulk.mock.calls[0][2].answerContexts.get(2)).toContain('מה נקנה?');
    expect(f.committed).toEqual(['tx-1', 'tx-2']);
    expect(f.savedRules()).toEqual([]);
  });

  it.each(['model', 'save', 'committed'] as const)('coordinates overlapping runs while the first group is %s', async phase => {
    const f = progressive();
    f.caches[1].merchantName = f.caches[0].merchantName;
    let release!: () => void;
    let signalStarted!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    const started = new Promise<void>(resolve => { signalStarted = resolve; });
    const sync = phase === 'save' ? async () => { signalStarted(); await hold; } : async () => {};
    f.hold(sync);
    const read = jest.fn()
      .mockResolvedValueOnce({ rows: f.rows.slice(0, 1) })
      .mockResolvedValueOnce({ rows: f.rows.slice(1, 2) });
    const bulk = jest.fn(async (_user, body, admission) => {
      if (phase === 'model') { signalStarted(); await hold; }
      const result = f.entry(body.requests[0].transactionId);
      await admission.onGroup([result], async () => {});
      return { results: [result] };
    });
    const applyExisting = jest.spyOn(f.service as any, 'process').mockImplementation(async (_owner, id) => {
      expect(f.savedRules()).toHaveLength(1);
      expect(f.savedRules()[0].transactionName).toBe(f.caches[Number(id) - 1].merchantName);
      return 'rule';
    });
    (f.service as any).preview = { readForAutomation: read, bulkForAutomation: bulk };
    const first = f.service.processApprovedBatch('owner', 'biz', 1);
    if (phase === 'committed') await first;
    else await started;
    const second = f.service.processApprovedBatch('owner', 'biz', 1);
    try {
      if (phase !== 'committed') {
        await new Promise(setImmediate);
        expect(bulk).toHaveBeenCalledTimes(1);
        expect(applyExisting).not.toHaveBeenCalled();
      }
    } finally {
      release();
      await Promise.all([first, second]);
    }
    expect(bulk).toHaveBeenCalledTimes(1);
    expect(f.savedRules()).toHaveLength(1);
    expect(applyExisting).toHaveBeenCalledWith('owner', 2, 1, true, expect.any(Function));
  });

  it('leaves matched followers pending when saving the leader fails', async () => {
    const f = progressive();
    f.caches[1].merchantName = f.caches[0].merchantName;
    f.hold(async tx => { if (tx === 'tx-1') throw new ConflictException('locked after model'); });
    (f.service as any).preview = {
      readForAutomation: async () => ({ rows: f.rows.slice(0, 2) }),
      bulkForAutomation: async (_user, _body, admission) => {
        const result = f.entry(1);
        await admission.onGroup([result], async () => {});
        return { results: [result] };
      },
    };
    await f.service.processApprovedBatch('owner', 'biz', 1);
    expect(f.committed).toEqual([]);
    expect(f.savedRules()).toEqual([]);
    expect([...f.states.values()]).toEqual(['pending', 'pending', 'pending', 'pending']);
  });

  it('closes a missing category without inventing a question', async () => {
    const f = progressive();
    const entry = f.entry(1);
    (f.service as any).preview = {
      readForAutomation: async () => ({ rows: f.rows }),
      bulkForAutomation: async () => ({ results: [{
        ...entry, result: { ...entry.result, decision: {
          purpose: 'private', reason: 'private purchase',
          classification: { status: 'unavailable', reason: 'no matching category' },
        } },
      }] }),
    };
    await f.service.processApprovedBatch('owner', 'biz', 1);
    expect(f.committed).toEqual([]);
    expect(f.states.get('tx-1')).toBe('resolved');
    expect(f.effects[0].args.slice(0, 5)).toEqual([
      'resolved', 'no matching category', null, null, 'unclassified',
    ]);
  });

  it('serializes completed-group writes, skips duplicates, and preserves saved neighbors and failures', async () => {
    const f = progressive();
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    f.hold(async (tx) => {
      if (tx === 'tx-1') await hold;
    });
    const bulk = jest.fn(async (_user, _body, admission) => {
      const first = admission.onGroup([f.entry(1)], async () => {});
      const duplicate = admission.onGroup([f.entry(1)], async () => {});
      const second = admission.onGroup(
        [{ transactionId: 2, status: 503 }, f.entry(3)],
        async () => {},
      );
      await new Promise(setImmediate);
      expect(f.committed).toEqual([]);
      expect(f.writesPeak()).toBe(1);
      release();
      await first;
      expect(f.committed[0]).toBe('tx-1');
      await second;
      await duplicate;
      return {
        results: [
          f.entry(1),
          f.entry(2),
          f.entry(3),
          { transactionId: 4, status: 202, deferred: true },
        ],
      };
    });
    (f.service as any).preview = {
      readForAutomation: async () => ({ rows: f.rows }),
      bulkForAutomation: bulk,
    };
    await f.service.processApprovedBatch('owner', 'biz', 1);
    expect(f.committed).toEqual(['tx-1', 'tx-3']);
    expect(f.writesPeak()).toBe(1);
    expect(f.states.get('tx-2')).toBe('resolved');
    expect(f.states.get('tx-4')).toBe('pending');
    expect(f.effects).toHaveLength(3);
    expect(
      f.db.query.mock.calls.filter(([sql]) => sql.includes('FOR UPDATE'))
        .length,
    ).toBeGreaterThan(3);
  });
  it('saves a ready classification ahead of queued outcomes while inference is still active', async () => {
    const f = progressive();
    let releaseFirst!: () => void;
    let releaseSecond!: () => void;
    const firstGate = new Promise<void>((resolve) => (releaseFirst = resolve));
    const secondGate = new Promise<void>(
      (resolve) => (releaseSecond = resolve),
    );
    const started: string[] = [];
    f.hold(async (tx) => {
      started.push(tx);
      if (tx === 'tx-1') await firstGate;
      if (tx === 'tx-2') await secondGate;
    });
    const failed = (transactionId: number) => ({ transactionId, status: 503 });
    const validateFailures = jest.fn(async () => {});
    const validateSelected = jest.fn(async () => {});
    (f.service as any).preview = {
      readForAutomation: async () => ({ rows: f.rows }),
      bulkForAutomation: async (_user, _body, admission) => {
        const failures = admission.onGroup(
          [failed(1), failed(2)],
          validateFailures,
        );
        try {
          await new Promise(setImmediate);
          expect(started).toEqual(['tx-1']);
          const ready = admission.onGroup(
            [failed(4), f.entry(3)],
            validateSelected,
          );
          const read = (owner: string, business: string) => f.service.onboardingResult(autoIdentity(owner), business);
          expect((await read('owner', 'biz')).decisions).toEqual([
            expect.objectContaining({ id: 3, label: 'business', saving: true }),
          ]);
          expect((await read('owner', 'other-business')).decisions).toEqual([]);
          expect((await read('other-owner', 'biz')).decisions).toEqual([]);
          releaseFirst();
          await new Promise(setImmediate);
          // tx-2 is still waiting for the write gate and bulkForAutomation has not returned.
          expect(started).toEqual(['tx-1', 'tx-3', 'tx-2']);
          expect(f.committed).toEqual(['tx-3']);
          expect(f.states.get('tx-2')).toBe('pending');
          expect(f.states.get('tx-4')).toBe('pending');
          expect((await read('owner', 'biz')).decisions).toEqual([
            expect.objectContaining({ id: 3, label: 'business', saving: false, itemId: 'item-3' }),
          ]);
          releaseSecond();
          await Promise.all([failures, ready]);
          return { results: [failed(1), failed(2), f.entry(3), failed(4)] };
        } finally {
          releaseFirst();
          releaseSecond();
        }
      },
    };
    await f.service.processApprovedBatch('owner', 'biz', 1);
    expect(validateFailures).toHaveBeenCalledTimes(1);
    expect(validateSelected).toHaveBeenCalledTimes(1);
    expect(f.writesPeak()).toBe(1);
    expect(f.committed).toEqual(['tx-3']);
    expect([...f.states.values()]).toEqual([
      'resolved',
      'resolved',
      'classified',
      'resolved',
    ]);
  });
  it.each([false, true])('waits for both overlapping outcome checks before any write (catalog changed: %s)', async (changed) => {
    const f = progressive();
    const readCatalog = f.catalogFor.getMockImplementation()!;
    let startCatalog!: () => void;
    let releaseCatalog!: () => void;
    const started = new Promise<void>(resolve => { startCatalog = resolve; });
    const gate = new Promise<void>(resolve => { releaseCatalog = resolve; });
    const outcome = { transactionId: 1, status: 503 };
    (f.service as any).preview = {
      readForAutomation: async () => ({ rows: f.rows }),
      bulkForAutomation: async (_u, _b, admission) => {
        f.catalogFor.mockImplementationOnce(async (...args) => {
          startCatalog();
          await gate;
          return changed ? [] : readCatalog(...args);
        });
        const publication = admission.onGroup([outcome], async () => {});
        try {
          await started;
          await new Promise(setImmediate);
          expect(f.db.query.mock.calls.some(([sql]) =>
            sql.startsWith('SELECT state FROM agent_auto_items') && sql.includes('FOR UPDATE'),
          )).toBe(true);
          expect(f.effects).toHaveLength(0);
        } finally {
          releaseCatalog();
        }
        await publication;
        return { results: [outcome] };
      },
    };
    await f.service.processApprovedBatch('owner', 'biz', 1, Infinity, { overlapOutcomeChecks: true });
    expect(f.states.get('tx-1')).toBe(changed ? 'pending' : 'resolved');
    expect(f.effects).toHaveLength(changed ? 0 : 1);
  });
  it.each([
    'schedule reset',
    'source',
    'profile',
    'catalog',
    'rules',
    'manual',
    'cache',
    'lock',
    'item',
    'AI',
    'banking module',
    'banking connection',
  ])('does not persist after external %s change', async (kind) => {
    const f = progressive();
    (f.service as any).preview = {
      readForAutomation: async () => ({ rows: f.rows }),
      bulkForAutomation: async (_u, _b, admission) => {
        f.change(kind);
        await admission.onGroup([f.entry(1)], async () => {});
        return { results: [f.entry(1)] };
      },
    };
    await f.service.processApprovedBatch('owner', 'biz', 1);
    expect(f.committed).toEqual([]);
    expect(f.effects).toEqual([]);
  });
  it.each([
    { count: 3, longAnswer: false },
    { count: 72, longAnswer: false },
    { count: 301, longAnswer: false },
    { count: 3, longAnswer: true },
  ])(
    'bounds rolling preparation, batches tracking metadata and guards deferred rows: %j',
    async ({ count, longAnswer }) => {
      const f = setup();
      process.env.DEV_ONBOARDING_TIMING = 'false';
      jest.spyOn(f.service as any, 'check').mockResolvedValue(undefined);
      jest.spyOn(f.service as any, 'connected').mockResolvedValue(true);
      jest.spyOn(f.service, 'profile').mockResolvedValue({
        missing: [],
        version: 'v',
        context: { personal: '', business: '' },
      } as any);
      jest.spyOn(f.service as any, 'catalogFor').mockResolvedValue([]);
      const rows = Array.from({ length: count }, (_, i) => i + 1).map((id) => ({
        id,
        externalId: 'tx-' + id,
        amount: -50,
        date: new Date().toISOString().slice(0, 10),
        currentCategory: null,
        accountId: id === 3 ? 8 : 2,
        accountPurpose: 'business',
        merchant: 'same',
        snapshotId: 'snapshot-' + id,
      }));
      const selected = rows.slice(0, 300);
      const caches = rows.map((row) => ({
        ...f.cache,
        id: row.id,
        externalTransactionId: row.externalId,
        merchantName: row.merchant,
        billId: row.accountId,
      }));
      const find = jest.fn().mockResolvedValue(caches),
        rules = jest.fn().mockResolvedValue([]);
      f.db.getRepository.mockImplementation((entity) =>
        entity === FullTransactionCache
          ? { find }
          : entity === ClassifiedTransactions
          ? { find: rules }
          : {},
      );
      f.db.query.mockImplementation(async (sql: string) =>
        sql.startsWith('SELECT pref.version') ||
        sql.startsWith('SELECT version FROM agent_auto_preferences')
          ? [{ version: 1, id: 'approved' }]
          : sql.startsWith('SELECT c.id,t.id')
          ? rows.map((row) => ({
              id: row.id,
              answer: longAnswer && row.id === 2 ? 'x'.repeat(1501) : null,
            }))
          : [],
      );
      const bulk = jest.fn().mockResolvedValue({
        results: [{ transactionId: rows[0].id, status: 202, deferred: true }],
      });
      (f.service as any).preview = {
        readForAutomation: jest.fn().mockResolvedValue({ rows }),
        bulkForAutomation: bulk,
      };
      await f.service.processApprovedBatch('owner', 'biz', 1);
      expect(find).toHaveBeenCalledTimes(1);
      expect(find.mock.calls[0][0].where.userId).toBe('owner');
      expect(find.mock.calls[0][0].where.id.value).toEqual(
        selected.map((r) => r.id),
      );
      // No matching rule IDs: one scoped membership read, no entity hydration.
      const ruleReads = f.db.query.mock.calls.filter(([sql]) =>
        sql.includes('AS requestIndex'),
      );
      expect(ruleReads).toHaveLength(1);
      expect(ruleReads[0][1]).toEqual(['owner', 2, 'same', 'owner', 8, 'same']);
      expect(ruleReads[0][0].match(/LIMIT 1001/g)).toHaveLength(2);
      expect(rules).toHaveBeenCalledTimes(2);
      expect(bulk.mock.calls[0][1].requests).toEqual(
        selected
          .filter((row) => row.id === 1 || row.id === 3)
          .map((row) => ({
            transactionId: row.id,
            snapshotId: row.snapshotId,
          })),
      );
      const inserts = f.db.query.mock.calls.filter(([sql]) =>
        sql.startsWith('INSERT IGNORE INTO agent_auto_items'),
      );
      expect(inserts).toHaveLength(1);
      expect(inserts[0][0].match(/\(\?,\?,\?,\?,\?\)/g)).toHaveLength(
        selected.length,
      );
      expect(inserts[0][1].filter((_, i) => i % 5 === 1)).toEqual(
        selected.map(() => 'owner'),
      );
      expect(inserts[0][1].filter((_, i) => i % 5 === 2)).toEqual(
        selected.map((r) => r.externalId),
      );
      const updates = f.db.query.mock.calls.filter(([sql]) =>
        sql.startsWith('UPDATE agent_auto_items'),
      );
      expect(updates).toHaveLength(longAnswer ? 1 : 0);
      if (longAnswer) {
        expect(updates[0][0]).toContain(
          "state IN ('pending','retry') AND external_id IN (?)",
        );
        expect(updates[0][1]).toEqual(['owner', 'tx-2']);
        expect(updates[0][0]).toContain("state='resolved',question=NULL");
        expect(updates[0][0]).toContain("'$.clarificationKind','unclassified'");
      }
      const admission = bulk.mock.calls[0][2];
      expect(admission.canStart()).toBe(true);
      await expect(admission.beforeSend()).resolves.toBeUndefined();
      const currentQuery = f.db.query.getMockImplementation();
      f.db.query.mockImplementation(async (sql: string, args: any[]) =>
        sql.startsWith('SELECT version FROM agent_auto_preferences')
          ? [{ version: 2 }]
          : currentQuery(sql, args),
      );
      await expect(admission.beforeSend()).rejects.toThrow('CONSENT_CHANGED');
      expect(f.write).not.toHaveBeenCalled();
    },
  );
});
