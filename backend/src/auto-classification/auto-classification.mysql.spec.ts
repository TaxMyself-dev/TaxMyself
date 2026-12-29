import { appendRunId, beginOnboarding, onboardingIsolated, patchOnboarding, readOnboarding } from '../shared/onboarding-isolation';
import { onboardingWindow } from '../shared/onboarding-window';
import { rehearsal, rehearsalSources, businessPurchases, familyPurchases } from './webinar-audit.fixture';
import { webinarSources } from '../demo-data/onboarding/registration.fixture';
import { CHART_ACCOUNTS } from '../bookkeeping/chart.seed';
import { transactionClassification } from '../bookkeeping/pending-classification';
import * as access from '../demo-data/onboarding/access';
import scenarios = require('../demo-data/onboarding/webinar.json');
import { ClassificationPreviewService } from '../classification-preview/preview.service';
import { SYSTEM_SUB_CATEGORIES } from '../bookkeeping/catalog.seed';
import { DataSource, Table } from 'typeorm';
import { join } from 'path';
import { readFileSync } from 'fs';
import { User } from '../users/user.entity';
import { Business } from '../business/business.entity';
import { FullTransactionCache } from '../transactions/full-transaction-cache.entity';
import { SlimTransaction } from '../transactions/slim-transaction.entity';
import { ClassifiedTransactions } from '../transactions/classified-transactions.entity';
import { Source } from '../transactions/source.entity';
import { Bill } from '../transactions/bill.entity';
import { Expense } from '../expenses/expenses.entity';
import { UserSyncState } from '../transactions/user-sync-state.entity';
import { UserSyncStateService } from '../transactions/user-sync-state.service';
import { UserSourceSyncState } from '../transactions/user-source-sync-state.entity';
import { UserTransactionCacheState } from '../transactions/user-transaction-cache-state.entity';
import { TransactionProcessingService } from '../transactions/transaction-processing.service';
import { AgentClassificationService, buildAgentClassificationDto } from '../agent-harness/agent-classification.service';
import {
  AutoClassificationService,
  autoIdentity,
} from './auto-classification.service';
import { FIELDS } from '../agent-onboarding/onboarding.domain';
import { setupMissing, APPROVED_BUSINESS_PREFIX, ADDITIONAL_SETUP_QUESTIONS, emptySetup, setupValues } from '../agent-onboarding/setup.domain';
import { BusinessType, VATReportingType } from '../enum';
import { randomUUID } from 'crypto';

const url = process.env.AUTO_CLASSIFICATION_TEST_MYSQL_URL;
if (url) {
  const u = new URL(url);
  if (
    !['127.0.0.1', 'localhost'].includes(u.hostname) ||
    u.pathname !== '/auto_classification_test'
  )
    throw new Error(
      'Only disposable local auto_classification_test is permitted',
    );
}
const suite = url ? describe : describe.skip;
suite('automatic classifier on disposable real MySQL', () => {
  let db: DataSource,
    processing: TransactionProcessingService,
    service: AutoClassificationService,
    model: any;
  let owner = 'auto-qa-owner', business = 'qa-business';
  let billId: number, sourceId: number;
  const category: any = {
    id: 5,
    name: 'תוכנה',
    category: { name: 'משרד' },
    isPrivate: false,
    approvalStatus: 'APPROVED',
    account: {
      vatPercent: 0,
      taxPercent: 0,
      isEquipment: false,
      reductionPercent: 0,
      recognitionType: 'RECOGNIZED',
    },
  };
  const law = {
    subCategoryId: 5,
    category: 'משרד',
    subCategory: 'תוכנה',
    vatPercent: 0,
    taxPercent: 0,
    isEquipment: false,
    reductionPercent: 0,
    isRecognized: true,
    reportScope: 'pnl',
  };
  async function seed(entity: any, values: any) {
    const m = db.getMetadata(entity);
    const row: any = {};
    for (const c of m.columns) {
      if (
        c.isGenerated ||
        c.isNullable ||
        c.default !== undefined ||
        c.isCreateDate ||
        c.isUpdateDate ||
        values[c.propertyName] !== undefined
      )
        continue;
      row[c.propertyName] =
        c.enum?.[0] ??
        (c.type === Boolean
          ? false
          : c.type === Number ||
            ['int', 'bigint', 'decimal', 'float', 'double', 'tinyint'].includes(
              String(c.type),
            )
          ? 0
          : ['datetime', 'timestamp', 'date'].includes(String(c.type))
          ? new Date('2026-11-19')
          : c.type === 'json'
          ? '{}'
          : 'qa');
    }
    const inserted = await db
      .getRepository(entity)
      .insert({ ...row, ...values });
    return inserted.identifiers[0];
  }
  async function transaction(id: string, extra: any = {}) {
    return seed(FullTransactionCache, {
      userId: owner,
      externalTransactionId: id,
      billId,
      sourceRecordId: sourceId,
      billName: 'חשבון בדיקה',
      businessNumber: business,
      merchantName: 'מנוי תוכנה מפורש',
      amount: -50,
      transactionDate: new Date('2026-11-01'),
      category: null,
      subCategory: null,
      confirmed: false,
      isLocked: false,
      ...extra,
    });
  }
  async function profile(demo?: access.OnboardingDemoKey) {
    const setup = demo ? rehearsal(demo) : undefined;
    if (setup) expect(setupMissing(setup)).toEqual([]);
    for (const scope of ['', business]) {
      const id = randomUUID();
      const answers = setupValues(setup ?? { ...emptySetup(), activity: 'מנוי תוכנה לעבודה', workplace: 'home', vehicle: 'no', materials: 'no', employees: 'no' });
      const fields = Object.fromEntries(FIELDS.map((f) => [f.key, 'known']));
      const cols = FIELDS.filter(
        (f) => f.scope === (scope ? 'business' : 'person'),
      ).map((f) => f.key);
      await db.query(
        `INSERT INTO agent_onboarding_profiles(id,owner_uid,scope_key,field_states,story,${cols.join(
          ',',
        )}) VALUES (?,?,?,?,?,${cols.map(() => '?').join(',')})`,
        [
          id,
          owner,
          scope,
          JSON.stringify(fields),
          setup?.businessStory ?? 'העסק משתמש במנוי תוכנה לעבודה בלבד',
          ...cols.map((key) => answers[key] ?? 'מידע מפורש'),
        ],
      );
      if (scope) {
        for (const { key } of ADDITIONAL_SETUP_QUESTIONS) {
          await db.query(
            "INSERT INTO agent_onboarding_facts(id,profile_id,scope_kind,statement,value_text,answer_state,change_kind,date_precision,evidence,change_id) VALUES (?,?,'business',?,?,'known','assert','unknown','synthetic',?)",
            [randomUUID(), id, 'שאלת היכרות נוספת: ' + key + ': תשובה', JSON.stringify({ choice: setup?.[key] ?? 'no', detail: '' }), randomUUID()],
          );
        }
      }
    }
  }
  beforeAll(async () => {
    db = new DataSource({
      type: 'mysql',
      url,
      socketPath: process.env.AUTO_CLASSIFICATION_TEST_MYSQL_SOCKET,
      entities: [join(__dirname, '../**/*.entity.ts')],
      synchronize: false,
      timezone: 'Z',
      logging: false,
    });
    await db.initialize();
    if (
      (await db.query('SELECT DATABASE() AS db'))[0].db !==
      'auto_classification_test'
    )
      throw new Error('Wrong database');
    const runner = db.createQueryRunner();
    // Only the disposable local database is allowed; no application bootstrap or boot seed.
    for (const entity of [
      User,
      Business,
      Bill,
      Source,
      UserSyncState,
      UserSourceSyncState,
      FullTransactionCache,
      SlimTransaction,
      ClassifiedTransactions,
      Expense,
      UserTransactionCacheState,
    ])
      await runner.createTable(
        Table.create(db.getMetadata(entity), db.driver),
        true,
        false,
        true,
      );
    await runner.release();
    for (const name of [
      '2026-12-29_onboarding_sessions.sql',
      '2026-11-19_agent_onboarding.sql',
      '2026-11-19_auto_classification.sql',
      '2026-12-16_agent_auto_audit.sql',
    ]) {
      const sql = readFileSync(
        join(__dirname, '../../scripts/migrations', name),
        'utf8',
      ).replace(/^\s*--.*$/gm, '');
      // Entities above already include new nullable provenance columns. Test CREATEs here; ALTER coverage below.
      for (const statement of sql
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean))
        if (statement.startsWith('CREATE TABLE')) await db.query(statement);
    }
    const decisionColumns = await db.query(
      "SHOW COLUMNS FROM agent_auto_audit_events LIKE 'decision_json'",
    );
    if (!decisionColumns.length) {
      await db.query(readFileSync(
        join(__dirname, '../../scripts/migrations/2026-12-16_agent_auto_decision_snapshots.sql'),
        'utf8',
      ));
    }
    const setupMigration = db.createQueryRunner();
    try {
      const sql = readFileSync(join(__dirname, '../../scripts/migrations/2026-12-02_onboarding_setup.sql'), 'utf8');
      for (const statement of sql.replace(/^\s*--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean))
        await setupMigration.query(statement);
    } finally {
      await setupMigration.release();
    }
    const shared: any = {
      buildReportPeriodLabel: () => '2026',
      nextOpenPeriodLabels: () => [],
    };
    const expenses: any = {
      resolveTransactionSubCategory: async () => ({}),
      effectiveTransactionClassification: async () => law,
    };
    processing = new TransactionProcessingService(
      db.getRepository(SlimTransaction),
      db.getRepository(FullTransactionCache),
      db.getRepository(UserTransactionCacheState),
      db.getRepository(ClassifiedTransactions),
      db.getRepository(Source),
      db.getRepository(Bill),
      db.getRepository(Business),
      db.getRepository(Expense),
      {} as any,
      shared,
      {} as any,
      db,
      expenses,
    );
    const domain: any = {
      assertAiAccess: async () => undefined,
      assertAccessStillHolds: async () => undefined,
      ownerBusinesses: async () => [{ businessNumber: business }],
      resolveBusiness: async (user: any, bn: string) => {
        if (user.firebaseId !== owner || bn !== business)
          throw new Error('scope');
        return {
          business: { businessNumber: business, businessName: 'עסק בדיקה' },
        };
      },
    };
    const catalog: any = { getMergedExpenseCatalog: async () => [category] },
      context: any = { forUser: async () => ({}) },
      billing: any = { hasModuleAccess: async () => true };
    const classification = new AgentClassificationService(
      domain,
      processing,
      catalog,
      context,
      db,
      billing,
      { isRepresentedByAccountant: async () => false } as any,
    );
    model = {
      decide: jest.fn(async () => ({
        kind: 'rule',
        subCategoryId: 5,
        reason: 'מנוי תוכנה עסקי שנמסר במפורש',
        question: null,
      })),
    };
    createWorker = () => new AutoClassificationService(
      db,
      domain,
      classification,
      processing,
      catalog,
      context,
      billing,
      model,
    );
    service = createWorker();
  }, 60000);
  let createWorker: () => AutoClassificationService;
  async function registerOwner(uid: string, businessNumber: string, demo?: access.OnboardingDemoKey) {
    owner = uid;
    business = businessNumber;
    for (const table of [
      'onboarding_sessions',
      'agent_auto_audit_events',
      'agent_auto_items',
      'agent_auto_preferences',
      'agent_onboarding_facts',
      'agent_onboarding_profiles',
      'slim_transactions',
      'classified_transactions',
      'full_transactions_cache',
      'expense',
      'user_sync_state',
      'user_source_sync_state',
      'source',
      'bill',
      'business',
      'user',
    ])
      await db.query('DELETE FROM `' + table + '`');
    await seed(User, {
      firebaseId: owner,
      hasOpenBanking: true,
      role: [demo ? 'REGULAR' : 'ADMIN'],
    });
    await seed(Business, {
      firebaseId: owner,
      businessNumber: business,
      businessName: 'עסק בדיקה',
      businessType: demo === 'exempt' ? BusinessType.EXEMPT : BusinessType.LICENSED,
      vatReportingType: demo === 'exempt' ? VATReportingType.NOT_REQUIRED :
        demo ? VATReportingType.DUAL_MONTH_REPORT : VATReportingType.MONTHLY_REPORT,
    });
    billId = (
      await seed(Bill, {
        userId: owner,
        businessNumber: business,
        billName: 'חשבון בדיקה',
        usageType: 'business',
      })
    ).id;
    sourceId = (
      await seed(Source, {
        userId: owner,
        sourceName: 'כרטיס בדיקה',
        sourceType: 'CREDIT_CARD',
        connectionRole: 'primary',
        bill: { id: billId },
      })
    ).id;
    await seed(UserSourceSyncState, {
      userId: owner,
      sourceRecordId: sourceId,
      sourceId: '1234',
      type: 'card',
      consentId: 'verified-consent',
      resourceId: 'verified-resource',
    });
    await profile(demo);
    await db.query('INSERT INTO agent_auto_preferences(owner_uid,version) VALUES (?,1)', [owner]);
    expect(Number((await db.query('SELECT classification_started FROM agent_auto_preferences WHERE owner_uid=?', [owner]))[0].classification_started)).toBe(0);
    await db.query('UPDATE agent_auto_preferences SET classification_started=true WHERE owner_uid=?', [owner]);
    model.decide.mockClear();
    model.decide.mockImplementation(async () => ({
      kind: 'rule',
      subCategoryId: 5,
      reason: 'מנוי תוכנה עסקי שנמסר במפורש',
      question: null,
    }));
  }
  beforeEach(async () => registerOwner('auto-qa-owner', 'qa-business'));
  afterAll(async () => {
    if (db?.isInitialized) await db.destroy();
  });
  it('keeps onboarding isolated across workers, preserves staged runs and waits for the exact save', async () => {
    await transaction('ordinary-queue');
    const [first, second] = await Promise.all([beginOnboarding(db, owner, business), beginOnboarding(db, owner, business)]);
    expect(first.key).toBe(second.key);
    expect(await onboardingIsolated(db, 'other')).toBe(false);
    await createWorker().tick(owner);
    expect(model.decide).not.toHaveBeenCalled();
    expect(await db.query('SELECT id FROM agent_auto_items')).toEqual([]);
    expect(await appendRunId(db, owner, first.key, 'scan')).toBe(true);
    await appendRunId(db, owner, first.key, 'scan');
    expect(await beginOnboarding(db, owner, 'different')).toMatchObject({ business, runIds:['scan'] });
    await patchOnboarding(db, owner, first.key, {saving:true,savingRun:'now',state:'running'});
    await patchOnboarding(db, owner, first.key, {state:'completed'}, undefined, 'running');
    expect(await patchOnboarding(db, owner, first.key, {saving:false}, 'old')).toBe(false);
    expect(await onboardingIsolated(db, owner)).toBe(true);
    await patchOnboarding(db, owner, first.key, {saving:false,acknowledged:true}, 'now');
    expect(await onboardingIsolated(db, owner)).toBe(false);
    const next = await beginOnboarding(db, owner, business);
    expect(next.key).not.toBe(first.key);
    expect(await patchOnboarding(db, owner, first.key, {state:'failed'})).toBe(false);
    expect(await appendRunId(db, owner, first.key, 'stale')).toBe(false);
    await patchOnboarding(db, owner, next.key, {saving:true,savingRun:'crashed'});
    await db.query('UPDATE onboarding_sessions SET saving_touched_at=UTC_TIMESTAMP(3)-INTERVAL 31 MINUTE WHERE owner_uid=?',[owner]);
    expect(await readOnboarding(db,owner)).toMatchObject({saving:false,savingFailed:true,state:'setup'});
    expect(await onboardingIsolated(db, owner)).toBe(true);
    await patchOnboarding(db, owner, next.key, {state:'failed'});
    expect(await onboardingIsolated(db, owner)).toBe(false);
  });
  it('does not admit consent, stale queued events or another owner’s click on either worker path', async () => {
    await db.query('UPDATE agent_auto_preferences SET classification_started=false WHERE owner_uid=?', [owner]);
    await db.query("INSERT INTO agent_auto_preferences(owner_uid,classification_started) VALUES ('other',true)");
    await db.query("INSERT INTO agent_auto_audit_events(owner_uid,run_id,event,created_at) VALUES (?,?,'queued',NOW() - INTERVAL 2 HOUR)", [owner, randomUUID()]);
    await transaction('no-start');
    await expect(service.start(autoIdentity(owner))).rejects.toThrow('התחל סיווג');
    await service.tick(owner);
    await service.tick();
    expect(model.decide).not.toHaveBeenCalled();
    expect(await db.getRepository(SlimTransaction).count()).toBe(0);
    expect(await db.query('SELECT id FROM agent_auto_items')).toEqual([]);
    const restarted = createWorker();
    await restarted.tick(owner);
    expect(model.decide).not.toHaveBeenCalled();
    expect((await restarted.status(autoIdentity(owner))).classificationStarted).toBe(false);
    jest.spyOn(restarted as any, 'readOnboardingBankReadiness').mockResolvedValue({ status:'ready', window:onboardingWindow() });
    jest.spyOn(restarted, 'tick').mockResolvedValue(undefined);
    await expect(restarted.startOnboarding(autoIdentity(owner), business, randomUUID())).rejects.toThrow('הבנת העסק');
    await db.query(
      `INSERT INTO agent_onboarding_facts(id,profile_id,scope_kind,statement,value_text,answer_state,change_kind,date_precision,evidence,change_id)
       SELECT ?,id,'business',?,'approved','known','assert','unknown','synthetic',?
       FROM agent_onboarding_profiles WHERE owner_uid=? AND scope_key=?`,
      [randomUUID(), APPROVED_BUSINESS_PREFIX + 'test', randomUUID(), owner, business],
    );
    await restarted.startOnboarding(autoIdentity(owner), business, randomUUID());
    await db.query('UPDATE agent_auto_preferences SET classification_started=false WHERE owner_uid=?', [owner]);
    await db.query('UPDATE agent_auto_preferences SET next_scan_at=NOW(3) WHERE owner_uid=?', [owner]);
    const reset = createWorker();
    expect((await reset.status(autoIdentity(owner))).classificationStarted).toBe(false);
    await reset.tick(owner);
    expect(model.decide).not.toHaveBeenCalled();
    expect(await db.query("SELECT id FROM agent_auto_audit_events WHERE event='queued'")).toHaveLength(2);
    await restarted.startOnboarding(autoIdentity(owner), business, randomUUID());
    await db.query('DELETE FROM agent_auto_audit_events');
    const next = createWorker();
    expect((await next.status(autoIdentity(owner))).classificationStarted).toBe(true);
    await next.tick(owner);
    expect(model.decide).toHaveBeenCalledTimes(1);
  });
  it.each(['exempt', 'licensed'] as const)('webinar %s saves every approved decision, keeps links, resolves replies and never calls AI', async key => {
    const uid = 'onboarding-demo-' + key + '-v1';
    const number = access.ONBOARDING_IDENTITIES[key].id;
    const rows = scenarios[key === 'exempt' ? 0 : 1].transactions;
    // The disposable schema is deliberately outside the admin allowlist. Isolate
    // that boundary while exercising real persistence, worker and preview SQL.
    const gate = jest.spyOn(access, 'verifiedDemoOwner').mockImplementation(async (_db, user, bn) => {
      if (user !== uid || (bn && bn !== number)) throw Error('wrong tenant');
      return { key, generation: 1, webinarMonth: '2026-12' };
    });
    const worker = service as any;
    const saved = { billing: worker.billing, preview: worker.preview, catalog: worker.catalog };
    const expenses = (processing as any).expensesService;
    const original = expenses.effectiveTransactionClassification;
    const preventAutomaticWake = jest.spyOn(worker, 'dispatchContinuation').mockImplementation(() => {});
    const live = jest.fn(() => { throw new Error('model called'); });
    try {
      await registerOwner(uid, number, key);
      const sources = new Map<string, { billId: number; sourceRecordId: number }>();
      const accounts = new Map<string, number>();
      for (const [i, input] of webinarSources(key).entries()) {
        const usageType = rehearsalSources[input.sourceName];
        const account = { userId: uid, businessNumber: number, billName: usageType, usageType };
        if (!i) await db.getRepository(Bill).update(billId, { usageType: key === 'exempt' ? 'mixed' : 'business' });
        const id = accounts.get(usageType) ?? (i ? (await seed(Bill, account)).id : billId);
        accounts.set(usageType, id);
        const data = { userId: uid, sourceName: input.sourceName, sourceType: input.sourceType,
          connectionRole: input.connectionRole ?? 'primary', bill: { id } };
        if (!i) await db.getRepository(Source).update(sourceId, { sourceName: input.sourceName, sourceType: input.sourceType });
        const sid = i ? (await seed(Source, data)).id : sourceId;
        const state = { userId: uid, sourceRecordId: sid, sourceId: input.sourceName,
          type: input.sourceType === 'BANK_ACCOUNT' ? 'bank' : 'card',
          consentId: 'synthetic-onboarding:' + uid + ':1', resourceId: 'synthetic:' + sid };
        if (i) await seed(UserSourceSyncState, state);
        else await db.getRepository(UserSourceSyncState).update({ userId: uid, sourceRecordId: sid }, state as any);
        sources.set(input.sourceName, { billId: id, sourceRecordId: sid });
      }
      await db.query(
        `INSERT INTO agent_onboarding_facts(id,profile_id,scope_kind,statement,value_text,answer_state,change_kind,date_precision,evidence,change_id)
         SELECT ?,id,'business',?,'approved','known','assert','unknown','synthetic',?
         FROM agent_onboarding_profiles WHERE owner_uid=? AND scope_key=?`,
        [randomUUID(), APPROVED_BUSINESS_PREFIX + 'test', randomUUID(), uid, number],
      );
      worker.billing = { ...worker.billing, hasModulesAccess: async () => true };
      const categories = SYSTEM_SUB_CATEGORIES.map((row, i) => ({
        ...category, name: row.name, category: { name: row.category }, id: i + 1,
        isPrivate: !!row.isPrivate, account: row.isPrivate ? undefined : CHART_ACCOUNTS.find(a => a.code === row.accountCode),
      }));
      worker.catalog = { getMergedExpenseCatalog: async () => categories };
      expenses.effectiveTransactionClassification = async (ownerId, bn, dto) => {
        const sub = categories.find(c => c.id === dto.subCategoryId);
        if (ownerId !== uid || bn !== number || !sub || sub.name !== dto.subCategory ||
            sub.category.name !== dto.category) throw Error('Unexpected webinar classification');
        return transactionClassification({ ...sub.account, subCategory: sub, reportScope: sub.account?.reportScope ?? 'pnl' } as any, dto.privateOverride);
      };
      worker.preview = new ClassificationPreviewService(db, worker.domain,
        { activityMap: live, decideMany: live, decide: live } as any, { read: async () => [] } as any);
      for (const row of rows) await transaction(row.id, {
        ...sources.get(row.source), merchantName: row.merchant, paymentIdentifier: row.source, amount: row.amount,
        transactionDate: new Date(row.date), currency: 'ILS',
      });
      const linked = rows.find(row => row.classification === 'אוטומטי' && row.document);
      await seed(SlimTransaction, { userId: uid, externalTransactionId: linked.id, ...sources.get(linked.source),
        classificationType: null, matchedDocumentId: 43, businessNumber: number });
      await service.tick(uid);
      const user = autoIdentity(uid);
      const initial = await service.onboardingResult(user, number);
      expect(initial.importedCount).toBe(rows.length);
      expect(initial.pending).toBe(0);
      expect(initial.respondedOutgoingCount).toBe(rows.filter(row => row.amount < 0).length);
      expect(await db.getRepository(SlimTransaction).count()).toBe(key === 'exempt' ? 112 : 163);
      expect((await db.getRepository(SlimTransaction).findOneBy({userId: uid, externalTransactionId: linked.id})).matchedDocumentId).toBe(43);
      const waiting = await db.query("SELECT id, external_id FROM agent_auto_items WHERE owner_uid=? AND state='waiting'", [uid]);
      expect(waiting).toHaveLength(key === 'exempt' ? 8 : 9);
      for (const item of waiting) {
        const row = rows.find(t => t.id === item.external_id);
        if (row.answer) await service.reply(user, item.id, row.answer);
        else await processing.classifyManually(uid, buildAgentClassificationDto(row.id, number,
          categories.find(c => c.name === 'הוצאות משרד') as any), true);
      }
      await service.tick(uid);
      expect(await db.query("SELECT id FROM agent_auto_items WHERE state='waiting' OR state='pending'")).toEqual([]);
      expect(await db.getRepository(SlimTransaction).count()).toBe(key === 'exempt' ? 120 : 172);
      expect(await db.getRepository(ClassifiedTransactions).count()).toBe(0);
      const stored = await db.getRepository(SlimTransaction).findBy({ userId: uid });
      const cache = await db.getRepository(FullTransactionCache).findBy({ userId: uid });
      expect(cache).toHaveLength(rows.length);
      const mismatches = [];
      const clients = key === 'exempt' ? ['אורן מדיה בע״מ', 'משכורת – אולפני מפרץ בע״מ', 'ברוש הפקות וידאו בע״מ', 'שביל תוכן ודיגיטל'] :
        ['בוני הגליל יזמות בע״מ', 'העברה מנועה ועידו ארז', 'סטודיו קשת עיצוב פנים', 'אופק מרכזים מסחריים בע״מ', 'מרפאת גפן בע״מ'];
      for (const month of ['09','10','11']) {
        expect(rows.filter(t => t.amount > 0 && t.date.slice(5,7) === month)
          .map(t => t.merchant).sort()).toEqual([...clients].sort());
      }
      for (const row of rows) {
        const slim = stored.find(s => s.externalTransactionId === row.id);
        const current = cache.find(c => c.externalTransactionId === row.id);
        const purpose = rehearsalSources[row.source];
        const personal = row.kind === 'פרטי' || row.kind === 'הכנסה פרטית';
        expect(current).toMatchObject({ ...sources.get(row.source), paymentIdentifier: row.source, merchantName: row.merchant });
        expect(Number(current.amount)).toBe(row.amount);
        expect(purpose).toBe(({ 'בית':'home', 'מעורב':'mixed', 'עסקי':'business' })[row.account]);
        if (purpose !== 'mixed') expect(personal).toBe(purpose === 'home');
        if (row.amount > 0) {
          expect(slim).toBeUndefined();
          expect(row.source).toBe(key === 'exempt' ? '99410001' : '99420001');
          if (personal) expect(row.amount).toBe(5300);
          expect(personal).toBe(row.merchant === 'משכורת – אולפני מפרץ בע״מ');
          continue;
        }
        const expected = Object.entries(personal ? familyPurchases : businessPurchases)
          .find(([, merchants]) => merchants.includes(row.merchant))?.[0];
        const sub = categories.find(c => c.id === slim?.subCategoryId);
        if (!expected || expected !== slim?.subCategory || !sub ||
            (sub.isPrivate || slim.privateOverride) !== personal || (personal && slim.isRecognized))
          mismatches.push([row.id, row.merchant, expected, slim?.subCategory, slim?.privateOverride]);
        expect(slim.category).toBe(sub.category.name);
        expect(current).toMatchObject({ category: slim.category, subCategory: slim.subCategory,
          privateOverride: slim.privateOverride, subCategoryId: slim.subCategoryId });
      }
      expect(mismatches).toEqual([]);
      expect(live).not.toHaveBeenCalled();
      expect(model.decide).not.toHaveBeenCalled();
    } finally {
      expenses.effectiveTransactionClassification = original;
      Object.assign(worker, saved);
      worker.continuationWakeups.clear();
      preventAutomaticWake.mockRestore();
      gate.mockRestore();
    }
  }, 120000);
  // Opt-in replay, never connects to a provider. Keep preparation and checks outside the timer.
  if (process.env.SAVE_REPLAY === '1') it.each([
    [24, 0], [381, 0], [881, 0], [24, 14], [24, 56],
  ])('replays identical onboarding decisions (%i rows, %i ms per SQL call)', async (count, latency) => {
    await db.query(
      `INSERT INTO agent_onboarding_facts(id,profile_id,scope_kind,statement,value_text,answer_state,change_kind,date_precision,evidence,change_id)
       SELECT ?,id,'business',?,'approved','known','assert','unknown','synthetic',?
       FROM agent_onboarding_profiles WHERE owner_uid=? AND scope_key=?`,
      [randomUUID(), APPROVED_BUSINESS_PREFIX + 'test', randomUUID(), owner, business],
    );
    const target = { ...category, account: { ...category.account, isActive: true, reportScope: 'pnl' } };
    (service as any).catalog = { getMergedExpenseCatalog: async () => [target] };
    const rows: any[] = [];
    const questions = new Set<number>();
    for (let i = 0; i < count; i++) {
      const merchant = 'Replay merchant ' + i;
      const externalId = 'replay-' + i;
      const { id } = await transaction(externalId, { merchantName: merchant });
      if (i % 3 === 2) questions.add(id);
      rows.push({ id, externalId, merchant, accountId: billId, accountPurpose: 'business',
        sourceType: 'CREDIT_CARD', amount: -50, date: '2026-11-01', snapshotId: externalId });
    }
    (service as any).billing = { ...(service as any).billing, hasModulesAccess: async () => true };
    (service as any).preview = {
      readForAutomation: async (_u, _b, excluded) => ({
        rows: rows.filter(row => !excluded.includes(row.id)).slice(0, 300),
      }),
      bulkForAutomation: async (_user, body, admission) => {
        const results = body.requests.map(({transactionId}) => ({
          transactionId, status: 200, result: { modelCalled: true, decision: questions.has(transactionId)
            ? { purpose: 'clarify', reason: 'review', question: 'Which purchase?' }
            : { purpose: 'business', reason: 'software', classification: { status: 'selected', subCategoryId: 5 } } },
        }));
        for (let i = 0; i < results.length; i += 18) await admission.onGroup(results.slice(i, i + 18));
        return { results };
      },
    };
    const analysis: any = {
      window: { from: '2026-10-01', to: '2026-12-26' }, runId: randomUUID(), status: 'running', saving: false,
      rows: new Map(), visited: new Set(), progress: { total: 0, completed: 0 }, writes: [],
    };
    try {
      do {
        await service.processApprovedBatch(owner, business, 1, Infinity, undefined, analysis);
      } while (analysis.more && analysis.visited.size < count);
      expect(analysis.progress.completed).toBe(count);
      let queries = 0;
      const create = db.createQueryRunner.bind(db);
      const queryKinds = new Map<string, number>();
      const hook = jest.spyOn(db, 'createQueryRunner').mockImplementation(mode => {
        const runner = create(mode);
        const query = runner.query.bind(runner);
        runner.query = async (...args: any[]) => {
          queries++;
          const sql = String(args[0]);
          const key = sql.match(/(?:FROM|INTO|UPDATE) `?([a-z_]+)/i)?.[1] ?? sql.split(' ')[0];
          queryKinds.set(key, (queryKinds.get(key) || 0) + 1);
          if (latency) await new Promise(resolve => setTimeout(resolve, latency));
          return query(...args);
        };
        return runner;
      });
      const started = performance.now();
      const checkpoints: number[] = [];
      try {
        for (const write of analysis.writes) {
          await write();
          checkpoints.push(Math.round(performance.now() - started));
        }
      } finally { hook.mockRestore(); }
      const elapsed = Math.round(performance.now() - started);
      const items = await db.query('SELECT external_id AS id,state FROM agent_auto_items ORDER BY external_id');
      const slims = await db.getRepository(SlimTransaction).find();
      const rules = await db.getRepository(ClassifiedTransactions).find();
      console.log('SAVE_REPLAY', JSON.stringify({ count, latency, elapsed, queries, checkpoints, queryKinds: Object.fromEntries(queryKinds),
        classified: slims.length, rules: rules.length, items: items.length, incomplete: !!analysis.incomplete }));
      expect(analysis.incomplete).toBeFalsy();
      expect(items).toEqual(rows.map(r => ({id:r.externalId,state:questions.has(r.id)?'waiting':'classified'}))
        .sort((a,b) => a.id.localeCompare(b.id)));
      expect(slims.map(s => s.externalTransactionId).sort()).toEqual(rows.filter(r => !questions.has(r.id)).map(r => r.externalId).sort());
      expect(slims.every(s => s.classificationSource === 'SYSTEM' && s.subCategoryId === 5 && !s.confirmed)).toBe(true);
      expect(rules.map(rule => rule.transactionName).sort()).toEqual(rows.filter(r => !questions.has(r.id)).map(r => r.merchant).sort());
      const cache = await db.getRepository(FullTransactionCache).find();
      expect(cache.filter(row => row.category).map(row => row.externalTransactionId).sort())
        .toEqual(slims.map(s => s.externalTransactionId).sort());
      expect(await db.query("SELECT outcome,COUNT(*) n FROM agent_auto_audit_events WHERE event='outcome' GROUP BY outcome ORDER BY outcome")
        .then(rows => rows.map(row => [row.outcome,Number(row.n)]))).toEqual([['classified',count-questions.size],['waiting',questions.size]]);
      expect(await db.getRepository(Expense).count()).toBe(0);
    } finally { await analysis.ruleClaims?.close(); }
  }, 300000);
  it('scopes 881 debits to 287 before pagination and retains history for ordinary automation', async () => {
    await registerOwner('auto-qa-owner', '999410012');
    const range = { from: '2026-10-01', to: '2026-12-26' };
    const states = db.getRepository(UserSyncState);
    const sync = new UserSyncStateService(states, db.getRepository(UserSourceSyncState), db.getRepository(Source));
    const claim = await sync.markSyncRunning(owner, 'webhook', range);
    expect(claim.acquired).toBe(true);
    expect((await sync.markSyncRunning(owner, 'manual', { ...range, from: '2026-12-01' })).acquired).toBe(false);
    await states.update({ userId: owner }, { fullProcessStatus: 'completed', fullResultStatus: 'partial_success' });
    await db.getRepository(UserSourceSyncState).update({ userId: owner }, { resultRunId: claim.runId, status: 'success' });
    await transaction('first', { transactionDate: new Date(range.from) });
    const repo = db.getRepository(FullTransactionCache);
    const { id, ...template } = await repo.findOneByOrFail({ userId: owner });
    for (let offset = 1; offset < 881; offset += 100) {
      await repo.insert(Array.from({ length: Math.min(100, 881 - offset) }, (_, i) => ({
        ...template, externalTransactionId: 'row-' + (offset + i),
        transactionDate: new Date(offset + i < 287 ? range.to : '2026-09-30'),
      })));
    }
    const user = autoIdentity(owner);
    expect(await service.onboardingBankReadiness(user)).toEqual({ status: 'partial' });
    const result = await service.onboardingResult(user, business);
    expect(result.window).toEqual(range);
    expect(result.importedOutgoingCount).toBe(287);
    expect(result.pending).toBe(287);
    const preview = new ClassificationPreviewService(db, (service as any).domain, {} as any, { read: async () => [] } as any);
    const rows = (await preview.readForAutomation(user, business, [], result.window)).rows;
    expect(rows).toHaveLength(287);
    expect(rows.some(row => row.id === id)).toBe(true);
    expect(rows.every(row => row.date >= range.from && row.date <= range.to)).toBe(true);
    expect((await preview.readForAutomation(user, business, rows.map(row => row.id), range)).rows).toHaveLength(0);
    const ordinary = await preview.readForAutomation(user, business, rows.map(row => row.id));
    expect(ordinary.rows).toHaveLength(300);
    expect(ordinary.rows.every(row => row.date === '2026-09-30')).toBe(true);
    await sync.markSyncRunning(owner, 'login');
    expect((await states.findOneByOrFail({ userId: owner })).onboardingPull).toEqual({ ...range, runId: claim.runId });
    expect((await service.onboardingResult(user, business)).window).toEqual(range);
  }, 30000);

  it('home continuation persists private drafts, rolls back stale batches and accepts a double click once', async () => {
    const user = autoIdentity(owner);
    await db.query(
      `INSERT INTO agent_onboarding_facts(id,profile_id,scope_kind,statement,value_text,answer_state,change_kind,date_precision,evidence,change_id)
       SELECT ?,id,'business',?,'approved','known','assert','unknown','synthetic',?
       FROM agent_onboarding_profiles WHERE owner_uid=? AND scope_key=?`,
      [randomUUID(), APPROVED_BUSINESS_PREFIX + 'test', randomUUID(), owner, business],
    );
    await seed(UserSyncState, { userId: owner, onboardingPull: {
      from: '2026-10-01', to: '2026-12-26', runId: 'previous-pull',
    } });
    for (const id of ['a','b','c']) {
      await transaction(id, {
        transactionDate: new Date('2025-11-01'),
        merchantName: id === 'c' ? 'ספק אחר' : 'ספק משותף',
      });
      await db.query(
        `INSERT INTO agent_auto_items(id,owner_uid,external_id,business_number,state,question,display_json)
         VALUES (?,?,?,?,'waiting','מה נקנה?',JSON_OBJECT('onboardingModelLabel','clarification'))`,
        [id, owner, id, business],
      );
    }
    const initial = await service.continuation(user, business, true);
    expect(initial.count).toBe(2);
    const group = initial.items.find(row => row.transactions?.length === 2)!;
    expect(group.transactions.map(row => row.id).sort()).toEqual(['a', 'b']);
    const items = [];
    for (const row of initial.items) {
      const saved = await service.changeContinuation(user, business, 'draft', {
        id:row.id, version:row.version, draft:'תשובה ' + row.merchant, cursor:group.id,
      });
      items.push({id:row.id,version:('version' in saved && saved.version)});
    }
    expect((await service.continuation(user, business, true)).cursor).toBe(group.id);
    expect(JSON.stringify(await service.inbox(user))).not.toContain('תשובה ');
    await expect(service.changeContinuation(user,business,'submit',{
      items:[items[0],{...items[1],version:'0'.repeat(64)}],
    })).rejects.toMatchObject({status:409});
    expect((await service.continuation(user,business,false)).drafts).toBe(2);
    const cache = await db.getRepository(FullTransactionCache).findBy({userId:owner});
    const rows = cache.map(c=>({id:c.id,externalId:c.externalTransactionId,merchant:c.merchantName,
      date:c.transactionDate,amount:Number(c.amount),accountId:billId,accountPurpose:'business',snapshotId:'test'}));
    const bulk = jest.fn(async (_user, body, admission) => {
      await admission.beforeSend();
      return {results:body.requests.map(q=>({transactionId:q.transactionId,status:200,
        result:{modelCalled:true,decision:q.answer.includes('ספק משותף')
          ? {purpose:'business',reason:'ציוד',classification:{status:'selected',subCategoryId:5}}
          : {purpose:'clarify',reason:'פירוט',question:'איזה ציוד?',classification:{status:'clarify'}}}}))};
    });
    const worker = service as any;
    const oldBilling = worker.billing, oldPreview = worker.preview;
    worker.billing = {...oldBilling,hasModulesAccess:async()=>true};
    worker.preview = {readForAutomation:jest.fn().mockResolvedValueOnce({rows}).mockResolvedValue({rows:[]}),bulkForAutomation:bulk};
    // Submission wakes the worker immediately. Hold it until we verify the committed queue.
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const tick = service.tick.bind(service);
    const wake = jest.spyOn(service, 'tick').mockImplementation(async uid => {
      await gate;
      await tick(uid);
    });
    try {
      const outcomes = await Promise.allSettled([1,2].map(() =>
        service.changeContinuation(user,business,'submit',{items})));
      expect(outcomes.filter(r=>r.status==='fulfilled')).toHaveLength(1);
      expect((await service.continuation(user,business,false)).batch.pending).toBe(3);
      expect(model.decide).not.toHaveBeenCalled();
      expect(wake).toHaveBeenCalledTimes(1);
      expect(wake).toHaveBeenCalledWith(owner);
      release();
      await wake.mock.results[0].value;
      expect(bulk).toHaveBeenCalledTimes(1);
      // A shared answer has one model leader. Both charges must still commit.
      const requests = bulk.mock.calls[0][1].requests;
      expect(requests.map(q => q.answer).sort()).toEqual(['תשובה ספק אחר', 'תשובה ספק משותף'].sort());
      for (const request of requests) {
        const row = rows.find(r => r.id === request.transactionId);
        expect(request.answer).toBe('תשובה ' + row?.merchant);
      }
      const finished=await service.continuation(user,business,true);
      expect(finished.batch).toMatchObject({pending:0,waiting:0,business:2});
      expect(finished.items).toEqual([]);
      expect(await db.query("SELECT state,question,answer FROM agent_auto_items WHERE owner_uid=? AND id='c'", [owner]))
        .toEqual([{state:'resolved', question:null, answer:'תשובה ספק אחר'}]);
      expect((await service.inbox(user)).items.some(item => item.id === 'c')).toBe(false);
      const classified = await db.getRepository(SlimTransaction).findBy({ userId: owner });
      expect(classified.map(row => row.externalTransactionId).sort()).toEqual(['a', 'b']);
      expect(classified.every(row => row.classificationSource === 'SYSTEM' && row.subCategoryId === 5)).toBe(true);
      expect(await db.getRepository(ClassifiedTransactions).count()).toBe(1);
    } finally {
      release();
      await wake.mock.results[0]?.value;
      wake.mockRestore();
      worker.billing=oldBilling;
      worker.preview=oldPreview;
    }
  });
  it('creates one durable SYSTEM rule, classifies once and never approves expenses', async () => {
    const row = await transaction('first');
    await service.process(owner, row.id, 1);
    await service.process(owner, row.id, 1);
    expect(await db.getRepository(ClassifiedTransactions).count()).toBe(1);
    expect(
      await db
        .getRepository(SlimTransaction)
        .findOneBy({ userId: owner, externalTransactionId: 'first' }),
    ).toMatchObject({
      classificationSource: 'SYSTEM',
      confirmed: false,
      classificationType: 'RULE',
    });
    expect(
      (await db.getRepository(ClassifiedTransactions).find())[0],
    ).toMatchObject({ createdBySource: 'SYSTEM', updatedBySource: 'SYSTEM' });
    expect(await db.getRepository(Expense).count()).toBe(0);
    expect(
      (await db.query('SELECT state FROM agent_auto_items'))[0].state,
    ).toBe('classified');
    const audit = await db.query('SELECT owner_uid,event,transaction_id,outcome,sub_category_id FROM agent_auto_audit_events');
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ owner_uid: owner, event: 'outcome', outcome: 'classified' });
    expect(Number(audit[0].transaction_id)).toBe(row.id);
    expect(Number(audit[0].sub_category_id)).toBe(category.id);
  });
  it('persists a constrained SYSTEM rule and applies it to a later debit without the model', async () => {
    await transaction('recurring-first', { note: 'Monthly hosting', currency: 'ILS' });
    const saved = await processing.classifyPendingForAgent(
      owner, 'recurring-first', async () => ({
        dto: {
          externalTransactionId: 'recurring-first', businessNumber: business,
          ...law, reportScope: law.reportScope as any,
          commentPattern: 'Monthly hosting', commentMatchType: 'equals', minAbsSum: 50, maxAbsSum: 50,
        },
        result: { ruleId: undefined as number | undefined },
      }), false, {},
    );
    expect(saved.ruleId).toEqual(expect.any(Number));
    expect(await db.getRepository(ClassifiedTransactions).findOneBy({ id: saved.ruleId })).toMatchObject({
      createdBySource: 'SYSTEM', commentPattern: 'Monthly hosting',
    });
    const later = await transaction('recurring-later', { note: 'Monthly hosting', currency: 'USD' });
    await service.process(owner, later.id, 1);
    expect(model.decide).not.toHaveBeenCalled();
    expect(await db.getRepository(SlimTransaction).findOneBy({ userId: owner, externalTransactionId: 'recurring-later' })).toMatchObject({
      classificationRuleId: saved.ruleId, classificationType: 'RULE', classificationSource: 'SYSTEM',
    });
    expect(await db.getRepository(ClassifiedTransactions).count()).toBe(1);
  });

  it('applies the created rule to older history in bounded separate transactions', async () => {
    const first = await transaction('new');
    const old = await transaction('old', {
      transactionDate: new Date('2020-01-01'),
    });
    await service.process(owner, first.id, 1);
    expect(await db.getRepository(SlimTransaction).count()).toBe(1);
    await service.process(owner, old.id, 1);
    expect(await db.getRepository(SlimTransaction).count()).toBe(2);
    expect(await db.getRepository(ClassifiedTransactions).count()).toBe(1);
    expect(model.decide).toHaveBeenCalledTimes(1);
  });
  it('serializes racing workers without duplicate rules or notifications', async () => {
    const row = await transaction('race');
    await Promise.all([
      service.process(owner, row.id, 1),
      service.process(owner, row.id, 1),
    ]);
    expect(await db.getRepository(ClassifiedTransactions).count()).toBe(1);
    expect(await db.getRepository(SlimTransaction).count()).toBe(1);
    expect(
      Number(
        (await db.query('SELECT COUNT(*) AS n FROM agent_auto_items'))[0].n,
      ),
    ).toBe(1);
  });
  it('rolls item/rule/cache/slim back together on an actual database error', async () => {
    const row = await transaction('rollback');
    const original = processing.classifyPendingForAgent.bind(processing);
    const spy = jest
      .spyOn(processing, 'classifyPendingForAgent')
      .mockImplementation((o, t, pre, single, automatic) =>
        original(
          o,
          t,
          async (c, s, m, lockedOwner) => {
            const result = await pre(c, s, m, lockedOwner);
            await m.query(
              "SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='test rollback'",
            );
            return result;
          },
          single,
          automatic,
        ),
      );
    await service.process(owner, row.id, 1);
    spy.mockRestore();
    expect(await db.getRepository(ClassifiedTransactions).count()).toBe(0);
    expect(await db.getRepository(SlimTransaction).count()).toBe(0);
    expect(
      (await db.getRepository(FullTransactionCache).findOneBy({ id: row.id }))
        .category,
    ).toBeNull();
    // The worker reports the failed write as a technical question outside the rolled-back transaction.
    expect(await db.query('SELECT state,reason,question,retry_at FROM agent_auto_items')).toEqual([{
      state: 'waiting', reason: 'הסיווג לא הושלם בגלל תקלה טכנית. לא נבחר סיווג חלופי.',
      question: 'האם התנועה עסקית או פרטית, ואיזו קטגוריה מתאימה לה?', retry_at: null,
    }]);
    expect(await db.query('SELECT id FROM agent_auto_audit_events')).toEqual([]);
  });
  it('blocks an in-flight result when only classification_started is reset', async () => {
    const row = await transaction('reset');
    model.decide.mockImplementation(async () => {
      await db.query('UPDATE agent_auto_preferences SET classification_started=false WHERE owner_uid=?', [owner]);
      return { kind: 'rule', subCategoryId: 5, reason: 'r', question: null };
    });
    await service.process(owner, row.id, 1);
    expect(model.decide).toHaveBeenCalledTimes(1);
    expect(await db.getRepository(ClassifiedTransactions).count()).toBe(0);
    expect(await db.getRepository(SlimTransaction).count()).toBe(0);
  });
  it('a new schedule generation during real model work prevents a write', async () => {
    const row = await transaction('revoke');
    model.decide.mockImplementation(async () => {
      await db.query('UPDATE agent_auto_preferences SET version=version+1 WHERE owner_uid=?', [owner]);
      return { kind: 'rule', subCategoryId: 5, reason: 'r', question: null };
    });
    await service.process(owner, row.id, 1);
    expect(await db.getRepository(ClassifiedTransactions).count()).toBe(0);
    expect(await db.getRepository(SlimTransaction).count()).toBe(0);
  });
  it('does not overwrite an existing one-time decision', async () => {
    const row = await transaction('manual');
    await processing.classifyManually(
      owner,
      { externalTransactionId: 'manual', ...law } as any,
      true,
    );
    await service.process(owner, row.id, 1);
    expect(
      (
        await db
          .getRepository(SlimTransaction)
          .findOneBy({ externalTransactionId: 'manual' })
      ).classificationType,
    ).toBe('ONE_TIME');
    expect(await db.getRepository(ClassifiedTransactions).count()).toBe(0);
  });
  it('keeps old review records out of the inbox, direct links and continuation without losing answers', async () => {
    const user = autoIdentity(owner);
    await transaction('legacy');
    await db.query(
      `INSERT INTO agent_auto_items(id,owner_uid,external_id,business_number,state,question,answer,display_json)
       VALUES ('old',?,'legacy',?,'waiting','old notice','saved',JSON_OBJECT('onboardingModelLabel','clarification','clarificationKind','manual'))`,
      [owner, business],
    );
    expect(await service.inbox(user)).toMatchObject({ unread: 0, items: [] });
    expect(await service.continuation(user, business, true)).toMatchObject({ count: 0, items: [] });
    await expect(service.notice(user, 'old')).rejects.toMatchObject({ status: 404 });
    await expect(service.reply(user, 'old', 'replace')).rejects.toMatchObject({ status: 409 });
    expect(await db.query("SELECT answer FROM agent_auto_items WHERE id='old'")).toEqual([{ answer: 'saved' }]);
  });
  it('preserves a question as read but unresolved and isolates inbox owners', async () => {
    const row = await transaction('question');
    model.decide.mockResolvedValue({
      kind: 'clarify',
      subCategoryId: null,
      reason: 'ספק',
      question: 'מה נרכש?',
    });
    await service.process(owner, row.id, 1);
    const inbox = await service.inbox(autoIdentity(owner));
    expect(inbox.unread).toBe(1);
    await service.read(autoIdentity(owner), inbox.items[0].id);
    expect((await service.inbox(autoIdentity(owner))).unread).toBe(0);
    expect((await service.inbox(autoIdentity(owner))).items[0].state).toBe(
      'waiting',
    );
    expect((await service.inbox(autoIdentity('other'))).items).toEqual([]);
    await expect(
      service.notice(autoIdentity('other'), inbox.items[0].id),
    ).rejects.toThrow();
  });
  it('revisits more than a page and preserves the durable scan cursor', async () => {
    for (let i = 0; i < 12; i++) await transaction('page-' + i);
    await service.tick();
    const [pref] = await db.query(
      'SELECT scan_cursor FROM agent_auto_preferences WHERE owner_uid=?',
      [owner],
    );
    expect(Number(pref.scan_cursor)).toBeGreaterThan(0);
    await db.query(
      'UPDATE agent_auto_preferences SET next_scan_at=NOW(3) WHERE owner_uid=?',
      [owner],
    );
    await service.tick();
    expect(await db.getRepository(SlimTransaction).count()).toBe(12);
  });
  it('implements the global lock on a real dedicated MySQL connection', async () => {
    const r = db.createQueryRunner();
    await r.connect();
    await r.query('SELECT GET_LOCK(?,0)', ['keepintax:auto-classification:v1']);
    await transaction('locked');
    await service.tick();
    expect(model.decide).not.toHaveBeenCalled();
    await r.query('SELECT RELEASE_LOCK(?)', [
      'keepintax:auto-classification:v1',
    ]);
    await r.release();
  });
  it('does not lose identical-timestamp notifications across pages', async () => {
    for (let i = 0; i < 55; i++)
      await db.query(
        "INSERT INTO agent_auto_items(id,owner_uid,external_id,business_number,state,display_json,updated_at) VALUES (?,?,?,?,'waiting',JSON_OBJECT(),'2026-11-19 12:00:00.000')",
        [randomUUID(), owner, 'n-' + i, business],
      );
    const first = await service.inbox(autoIdentity(owner));
    expect(first.items).toHaveLength(50);
    const second = await service.inbox(autoIdentity(owner), first.nextCursor);
    expect(second.items).toHaveLength(5);
    expect(
      new Set([...first.items, ...second.items].map((r) => r.id)).size,
    ).toBe(55);
  });
  it('paginates only the notices included in the unread counter', async () => {
    for (let i = 0; i < 55; i++) {
      await db.query(
        `INSERT INTO agent_auto_items
         (id,owner_uid,external_id,business_number,state,display_json,updated_at,read_at)
         VALUES (?,?,?,?,?,JSON_OBJECT(),'2026-11-19 12:00:00.000',?)`,
        [
          randomUUID(), owner, 'unread-' + i, business,
          i < 54 ? 'waiting' : 'resolved',
          i === 53 ? new Date() : null,
        ],
      );
    }
    const first = await service.inbox(autoIdentity(owner), undefined, true);
    const next = await service.inbox(autoIdentity(owner), first.nextCursor, true);
    const items = [...first.items, ...next.items];
    expect(first.items).toHaveLength(50);
    expect(next.hasMore).toBe(false);
    expect(first.unread).toBe(53);
    expect(new Set(items.map(item => item.id)).size).toBe(first.unread);
    expect(items.every(item => !item.read_at && item.state === 'waiting')).toBe(true);
  });
  it('closes a question after manual classification and removes its unread badge', async () => {
    const row = await transaction('resolved');
    model.decide.mockResolvedValue({
      kind: 'clarify',
      subCategoryId: null,
      reason: 'ספק',
      question: 'מה נרכש?',
    });
    await service.process(owner, row.id, 1);
    await processing.classifyManually(
      owner,
      { externalTransactionId: 'resolved', ...law } as any,
      true,
    );
    await service.tick();
    const inbox = await service.inbox(autoIdentity(owner));
    expect(inbox.unread).toBe(0);
    expect(inbox.items[0]).toMatchObject({ state: 'resolved', question: null });
  });
});
