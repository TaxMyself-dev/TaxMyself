import { DataSource, Table } from 'typeorm';
import { join } from 'path';
import { readFileSync } from 'fs';
import { User } from 'src/users/user.entity';
import { Business } from 'src/business/business.entity';
import { Subscription } from 'src/billing/entities/subscription.entity';
import { Source } from 'src/transactions/source.entity';
import { Bill } from 'src/transactions/bill.entity';
import { FullTransactionCache } from 'src/transactions/full-transaction-cache.entity';
import { SlimTransaction } from 'src/transactions/slim-transaction.entity';
import { ExtractedDocument } from 'src/documents/extracted-document.entity';
import { OnboardingDemoConnections } from './connection.service';
import { OnboardingDemoMail } from './mail.service';
import {
  ONBOARDING_IDENTITIES,
  waitingOnboardingFixture,
} from './registration.fixture';
import { DemoDataService } from '../demo-data.service';
import { webinar } from './webinar-scenario';
import { randomUUID } from 'crypto';

const socketPath = process.env.WEBINAR_TEST_SOCKET;
const suite = socketPath ? describe : describe.skip;
suite('webinar on isolated, socket-only MySQL', () => {
  let db: DataSource, bank: OnboardingDemoConnections, mail: OnboardingDemoMail;
  const env = process.env;
  beforeAll(async () => {
    if (!/^\/tmp\/wb-mysql-[\w-]+\/private\/test\.sock$/.test(socketPath))
      throw Error('Disposable socket required');
    process.env = {
      ...env,
      DB_DATABASE: 'keepintax-dev',
      ONBOARDING_DEMO_ENABLED: 'true',
    };
    const config = {
      type: 'mysql' as const,
      username: 'root',
      extra: { socketPath },
      timezone: 'Z',
      synchronize: false,
    };
    const bootstrap = await new DataSource({
      ...config,
      database: 'mysql',
    }).initialize();
    try {
      const [server] = await bootstrap.query(
        'SELECT @@datadir AS dir, @@skip_networking AS isolated',
      );
      if (
        !server.isolated ||
        server.dir !== socketPath.replace('test.sock', '')
      )
        throw Error('Unexpected server');
      // Never reuse an existing app database. Start with a fresh private datadir.
      await bootstrap.query('CREATE DATABASE `keepintax-dev`');
    } finally {
      await bootstrap.destroy();
    }
    db = await new DataSource({
      ...config,
      database: 'keepintax-dev',
      entities: [join(__dirname, '../../**/*.entity.ts')],
    }).initialize();
    const runner = db.createQueryRunner();
    try {
      for (const md of db.entityMetadatas.filter(
        (m) =>
          [
            User,
            Business,
            Subscription,
            Source,
            Bill,
            FullTransactionCache,
            SlimTransaction,
            ExtractedDocument,
          ].includes(m.target as any) ||
          [
            'user_integrations',
            'imported_documents',
            'annual_report',
            'annual_report_file',
            'user_source_sync_state',
            'user_sync_state',
            'user_transaction_cache_state',
            'user_module_subscription',
            'subscription_plan',
          ].includes(m.tableName),
      ))
        await runner.createTable(
          Table.create(md, db.driver),
          true,
          false,
          true,
        );
    } finally {
      await runner.release();
    }
    for (const file of [
      '2026-10-22_agent_harness_schema',
      '2026-11-05_agent_actor_owner_scope',
      '2026-11-19_agent_onboarding',
      '2026-12-01_profile_memory_summaries',
      '2026-11-19_auto_classification',
      '2026-12-02_onboarding_demo',
    ]) {
      const sql = readFileSync(
        join(__dirname, '../../../scripts/migrations/' + file + '.sql'),
        'utf8',
      ).replace(/^\s*--.*$/gm, '');
      for (const q of sql
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean))
        if (q.startsWith('CREATE TABLE') || file==='2026-11-05_agent_actor_owner_scope') await db.query(q);
    }
    // Isolated equivalent of the guarded 2026-12-02 setup script.
    await db.query('ALTER TABLE agent_onboarding_profiles ADD COLUMN materials TEXT NULL');
    bank = new OnboardingDemoConnections(db);
    mail = new OnboardingDemoMail(bank);
  }, 60000);
  afterAll(async () => {
    process.env = env;
    if (db?.isInitialized) await db.destroy();
  });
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
  it.each(['exempt', 'licensed'] as const)(
    '%s connects, resumes, matches and resets twice',
    async (key) => {
      const a = key === 'licensed',
        uid = 'onboarding-demo-' + key + '-v1',
        identity = ONBOARDING_IDENTITIES[key],
        businessNumber = identity.id;
      const req: any = { user: { firebaseId: uid, actorFirebaseId: uid } };
      await seed(User, {
        firebaseId: uid,
        email: identity.email,
        id: identity.id,
        role: ['REGULAR'],
        phone: a ? '0500000042' : '0500000041',
      });
      await seed(Business, {
        firebaseId: uid,
        businessNumber,
        businessType: key.toUpperCase(),
        proprietorRole: 'PRIMARY',
      });
      await seed(Subscription, {
        firebaseId: uid,
        status: 'TRIAL',
        trialEnd: new Date('2099-01-01'),
      });
      await db.query(
        'INSERT INTO demo_connection_attempt(id,owner_uid,fixture_key,business_number,record_kind,generation,payload) VALUES(?,?,?,?,?,0,?)',
        [
          'owner:' + uid,
          uid,
          key,
          businessNumber,
          'owner',
          JSON.stringify({ syntheticOpenBanking: true, fixtureVersion: 1 }),
        ],
      );
      const connect = (provider: string) =>
        bank.start(req, {
          businessNumber,
          provider: provider as any,
          origin: 'onboarding',
          requestId: randomUUID(),
        });
      const selection = waitingOnboardingFixture(key).sources.map(
        (s) => s.sourceName,
      );
      const count = () =>
        db.getRepository(FullTransactionCache).countBy({ userId: uid });
      for (let generation = 0; generation < 2; generation++) {
        expect(await count()).toBe(0);
        expect((await mail.list(req)).documents).toEqual([]);
        const canceled = await connect('bank');
        await bank.outcome(req, canceled.id, { outcome: 'cancel' });
        await expect(bank.collectBank(req, canceled.id)).rejects.toThrow();
        const inbox = await connect(a ? 'outlook' : 'gmail');
        await expect(mail.collect(req, inbox.id, {})).rejects.toThrow();
        await bank.outcome(req, inbox.id, {
          outcome: 'success',
          mailboxKey: 'primary',
        });
        const collectMail = async () => {
          let run = await mail.collect(req, inbox.id, {});
          expect(run.progress.completed).toBe(4);
          for (let n = 0; n < 16 && run.imported === 'running'; n++)
            run = await mail.collect(req, inbox.id, {});
          expect(run.imported).toBe('completed');
          expect(run.progress.total).toBe(a ? 45 : 30);
          expect((await mail.collect(req, inbox.id, {})).progress).toEqual(
            run.progress,
          );
        };
        if (generation === 1) {
          await collectMail();
          expect(
            (await mail.list(req)).documents.every((d) => !d.candidates.length),
          ).toBe(true);
        }
        const b = await connect('bank');
        await bank.outcome(req, b.id, { outcome: 'pending', selection });
        await bank.completeVerification(req, b.id);
        expect(await count()).toBe(0);
        const bill = await db
          .getRepository(Bill)
          .save({
            userId: uid,
            businessNumber,
            billName: 'demo',
            usageType: 'mixed',
          });
        await db.getRepository(Source).update({ userId: uid }, { bill });
        let run = await bank.collectBank(req, b.id);
        expect(run.progress.completed).toBe(15);
        expect((await bank.status(req, b.id)).progress).toEqual(run.progress);
        for (let n = 0; n < 16 && run.imported === 'running'; n++)
          run = await bank.collectBank(req, b.id);
        expect(run.imported).toBe('completed');
        await bank.collectBank(req, b.id);
        expect(await count()).toBe(a ? 180 : 120);
        if (!generation) await collectMail();
        const review = await mail.list(req);
        expect(review.documents.filter((d) => d.matched)).toHaveLength(
          a ? 41 : 27,
        );
        const ambiguous = review.documents.find(
          (d) => d.candidates.length === 2,
        );
        expect(ambiguous).toBeDefined();
        await expect(
          mail.match(req, ambiguous.id, { externalId: 'unknown', generation }),
        ).rejects.toThrow();
        await expect(
          mail.match(req, ambiguous.id, {
            externalId: ambiguous.candidates[0].id,
            generation: generation + 1,
          }),
        ).rejects.toThrow();
        for (const d of review.documents.filter((d) => d.status === 'review')) {
          const externalId = webinar({
            fixture_key: key,
          } as any).documents.find(
            (f) => f.fixtureId === d.id,
          ).paymentFixtureId;
          await mail.match(req, d.id, { externalId, generation });
        }
        const second = await connect(a ? 'gmail' : 'outlook');
        await bank.outcome(req, second.id, {
          outcome: 'success',
          mailboxKey: 'additional',
        });
        for (let i = 0; i < 16; i++)
          if ((await mail.collect(req, second.id, {})).imported === 'completed')
            break;
        const final = await mail.list(req);
        expect(final.documents).toHaveLength(a ? 45 : 30);
        expect(final.documents.filter((d) => d.matched)).toHaveLength(
          a ? 44 : 29,
        );
        expect(
          (await mail.document(req, ambiguous.id)).subarray(0, 4).toString(),
        ).toBe('%PDF');
        await new DemoDataService(
          db,
          null,
          null,
          null,
          null,
          null,
        ).resetOnboardingDemo(req);
        await expect(bank.collectBank(req, b.id)).rejects.toThrow();
        expect(await count()).toBe(0);
        expect(
          await db.getRepository(ExtractedDocument).countBy({ businessNumber }),
        ).toBe(0);
      }
    },
    120000,
  );
});
