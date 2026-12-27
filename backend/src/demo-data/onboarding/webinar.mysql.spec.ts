import { prepareAccounts } from '../../agent-onboarding/setup-accounts';
import { rehearsalSources } from '../../auto-classification/webinar-audit.fixture';
import { EmploymentType } from '../../enum';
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
  webinarSources,
} from './registration.fixture';
import { DemoDataService } from '../demo-data.service';
import { webinar } from './webinar-scenario';
import { randomUUID } from 'crypto';
import * as admin from 'firebase-admin';
import { DemoDataController } from '../demo-data.controller';
import { verifiedDemoOwner } from './access';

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
      ONBOARDING_DEMO_ENABLED: undefined,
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
        if (
          q.startsWith('CREATE TABLE') ||
          file === '2026-11-05_agent_actor_owner_scope'
        )
          await db.query(q);
    }
    // Isolated equivalent of the guarded 2026-12-02 setup script.
    await db.query(
      'ALTER TABLE agent_onboarding_profiles ADD COLUMN materials TEXT NULL',
    );
    bank = new OnboardingDemoConnections(db);
    mail = new OnboardingDemoMail(bank);
  }, 60000);
  afterAll(async () => {
    process.env = env;
    if (db?.isInitialized) await db.destroy();
  });
  afterEach(() => jest.restoreAllMocks());
  it.each(['exempt', 'licensed'] as const)(
    '%s connects, resumes, matches and resets twice',
    async (key) => {
      const a = key === 'licensed',
        uid = 'onboarding-demo-' + key + '-v1',
        identity = ONBOARDING_IDENTITIES[key],
        businessNumber = identity.id;
      const req: any = { user: { firebaseId: uid, actorFirebaseId: uid } };
      const actor: any = {
        user: { firebaseId: 'presenter', actorFirebaseId: 'presenter' },
      };
      const service = new DemoDataService(db, null, null, null, null, null);
      const controller = new DemoDataController(service, {
        isAdmin: async (id: string) => id === 'presenter',
      } as any);
      const profile = 'onboarding-' + key;
      const account = {
        uid,
        email: identity.email,
        disabled: false,
        emailVerified: true,
        providerData: [{ providerId: 'password' }],
      };
      const auth = {
        getUsers: jest.fn(async () => ({ users: a ? [account, account] : [] })),
        createUser: jest.fn(),
        deleteUser: jest.fn(),
        getUser: jest.fn(async () => account),
        createCustomToken: jest.fn(async () => 'synthetic-test-token'),
      };
      jest.spyOn(admin, 'auth').mockReturnValue(auth as any);
      await expect(controller.seed(req, profile)).rejects.toThrow();
      await expect(
        controller.onboardingLogin(
          { ...actor, isDelegatedAccess: true },
          profile,
        ),
      ).rejects.toThrow();
      expect(
        (await controller.listProfiles(actor)).find((p) => p.id === profile)
          ?.exists,
      ).toBe(false);
      expect((await controller.seed(actor, profile)).firebaseId).toBe(uid);
      await controller.seed(actor, profile);
      expect(auth.createUser).toHaveBeenCalledTimes(a ? 0 : 1);
      expect(
        (await controller.listProfiles(actor)).find((p) => p.id === profile)
          ?.exists,
      ).toBe(true);
      expect((await controller.onboardingLogin(actor, profile)).token).toBe(
        'synthetic-test-token',
      );
      expect(await verifiedDemoOwner(db, uid, businessNumber)).toMatchObject({
        key,
        generation: 0,
      });
      const chatOwner = randomUUID();
      await db.query(
        'INSERT INTO agent_users (id,firebase_id,data_owner_firebase_id) VALUES(?,?,?)',
        [chatOwner, uid, uid],
      );
      const connect = (provider: string) =>
        bank.start(req, {
          businessNumber,
          provider: provider as any,
          origin: 'onboarding',
          requestId: randomUUID(),
        });
      const selection = webinarSources(key).map(
        (s) => s.sourceName,
      );
      const count = () =>
        db.getRepository(FullTransactionCache).countBy({ userId: uid });
      for (let generation = 0; generation < 2; generation++) {
        expect(await count()).toBe(0);
        expect((await mail.list(req)).documents).toEqual([]);
        await db.query(
          'INSERT INTO agent_chat_conversations (id,user_id,business_number) VALUES(?,?,?)',
          [randomUUID(), chatOwner, businessNumber],
        );
        const canceled = await connect('bank');
        await bank.outcome(req, canceled.id, { outcome: 'cancel' });
        await expect(bank.collectBank(req, canceled.id)).rejects.toThrow();
        const inbox = await connect('gmail');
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
          expect(run.progress.total).toBe(a ? 52 : 40);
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
        const user = await db.getRepository(User).findOneByOrFail({ firebaseId: uid });
        expect(user).toMatchObject({ fName: a ? 'תמר' : 'עמית', lName: a ? 'כהן' : 'ברמן', spouseId: null,
          employmentStatus: a ? EmploymentType.SELF_EMPLOYED : EmploymentType.BOTH });
        const business = await db.getRepository(Business).findOneByOrFail({ firebaseId: uid });
        expect(business.businessName).toContain(a ? 'אדריכלות' : 'עריכת וידאו');
        await db.transaction(m => prepareAccounts(m, uid, [business], user.fName));
        const bills = await db.getRepository(Bill).findBy({userId: uid});
        expect(bills.map(b => b.usageType).sort()).toEqual(a ? ['business','mixed'] : ['mixed']);
        const sources = await db.getRepository(Source).findBy({ userId: uid });
        expect(sources).toHaveLength(a ? 4 : 2);
        for (const source of sources) {
          expect(source.connectionRole).toBe('primary');
          const bill = bills.find(b => b.usageType === rehearsalSources[source.sourceName]);
          expect(bill).toBeDefined();
          await db.getRepository(Source).update({userId: uid, id: source.id}, {bill});
        }
        let run = await bank.collectBank(req, b.id);
        expect(run.progress.completed).toBe(15);
        expect((await bank.status(req, b.id)).progress).toEqual(run.progress);
        for (let n = 0; n < 16 && run.imported === 'running'; n++)
          run = await bank.collectBank(req, b.id);
        expect(run.imported).toBe('completed');
        await bank.collectBank(req, b.id);
        expect(await count()).toBe(a ? 186 : 132);
        if (!generation) await collectMail();
        const review = await mail.list(req);
        expect(review.documents.filter((d) => d.matched)).toHaveLength(
          a ? 48 : 37,
        );
        const fuel = review.documents.filter(d => d.supplier === 'פז');
        expect(fuel).toHaveLength(6);
        expect(new Set(fuel.map(d => d.matched)).size).toBe(6);
        expect(fuel.every(d => d.status === 'matched' && !!d.matched)).toBe(true);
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
        const second = await connect('gmail');
        await expect(bank.outcome(req, second.id, {
          outcome: 'success', mailboxKey: 'additional',
        })).rejects.toThrow('SELECT_SYNTHETIC_MAILBOX');
        await bank.outcome(req, second.id, {
          outcome: 'success', mailboxKey: 'primary',
        });
        expect((await bank.list(req)).mailboxes).toHaveLength(1);
        for (let i = 0; i < 16; i++)
          if ((await mail.collect(req, second.id, {})).imported === 'completed')
            break;
        const final = await mail.list(req);
        expect(final.documents).toHaveLength(a ? 52 : 40);
        expect(final.documents.filter((d) => d.matched)).toHaveLength(
          a ? 51 : 39,
        );
        expect(
          (await mail.document(req, ambiguous.id)).subarray(0, 4).toString(),
        ).toBe('%PDF');
        await expect(controller.reset(req, profile)).rejects.toThrow();
        if (!generation) {
          await db.getRepository(User).update({ firebaseId: uid }, {
            fName: a ? 'עמית' : 'תמר', spouseId: a ? '999410038' : null,
          });
          await expect(controller.onboardingLogin(actor, profile)).rejects.toThrow('אפס משתמש');
          if (a) await db.getRepository(Source).update({userId: uid, sourceName: '99420002'}, {connectionRole: 'spouse'});
        }
        await controller.reset(actor, profile);
        expect(
          await db.query(
            'SELECT id FROM agent_chat_conversations WHERE user_id=?',
            [chatOwner],
          ),
        ).toEqual([]);
        expect(
          (await verifiedDemoOwner(db, uid, businessNumber)).generation,
        ).toBe(generation + 1);
        expect((await controller.onboardingLogin(actor, profile)).token).toBe(
          'synthetic-test-token',
        );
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
