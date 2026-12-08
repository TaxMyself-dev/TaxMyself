import { assertDemoManifestIdentity } from '../src/demo-data/onboarding/connection.domain';
import { OnboardingService } from '../src/agent-onboarding/onboarding.service';
import { TransactionsService } from '../src/transactions/transactions.service';
import { TransactionProcessingService } from '../src/transactions/transaction-processing.service';
import { UserSourceSyncState } from '../src/transactions/user-source-sync-state.entity';
import { SubscriptionAccessService } from '../src/billing/services/subscription-access.service';
import { ModuleName } from '../src/enum';
/** Guarded DEV-only CLI. No AppModule, application context, schedulers or synchronize. */
import 'reflect-metadata';
import 'dotenv/config';
import { resolve } from 'path';
import { readFile, writeFile, mkdir } from 'fs/promises';
import { randomBytes } from 'crypto';
import { DataSource } from 'typeorm';
import * as admin from 'firebase-admin';
import { Logger } from '@nestjs/common';
import { DemoDataService } from '../src/demo-data/demo-data.service';
import { BillingService } from '../src/billing/services/billing.service';
import { Subscription } from '../src/billing/entities/subscription.entity';
import { User } from '../src/users/user.entity';
import { Business } from '../src/business/business.entity';
import { Bill } from '../src/transactions/bill.entity';
import { Source } from '../src/transactions/source.entity';
import { FullTransactionCache } from '../src/transactions/full-transaction-cache.entity';
import { ExtractedDocument } from '../src/documents/extracted-document.entity';
import {
  onboardingRegistration,
  waitingOnboardingFixture,
  ONBOARDING_IDENTITIES,
  OnboardingDemoKey,
} from '../src/demo-data/onboarding/registration.fixture';
import { OnboardingDemoConnections } from '../src/demo-data/onboarding/connection.service';
import { OnboardingDemoMail } from '../src/demo-data/onboarding/mail.service';

const action = process.argv.filter((v) =>
  ['--schema', '--seed', '--verify', '--reset', '--smoke'].includes(v),
);
if (action.length !== 1)
  throw new Error(
    'Specify exactly one: --schema / --seed / --verify [--initial] / --reset / --smoke',
  );
if (
  process.env.DB_DATABASE !== 'keepintax-dev' ||
  process.env.ONBOARDING_DEMO_ENABLED !== 'true'
)
  throw new Error('Explicit DEV enablement and keepintax-dev required');
const credentialsPath = resolve(
  __dirname,
  '../../.local/onboarding-demo/credentials.json',
);
const ds = new DataSource({
  type: 'mysql',
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 3306),
  username: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD,
  database: 'keepintax-dev',
  entities: [resolve(__dirname, '../src/**/*.entity.ts')],
  synchronize: false,
  logging: false,
  timezone: 'Z',
});
const assert = (condition: unknown, message: string) => {
  if (!condition) throw new Error(message);
};
type Entry = {
  key: OnboardingDemoKey;
  uid: string;
  email: string;
  password: string;
  created: boolean;
};
const request = (uid: string) =>
  ({ user: { firebaseId: uid, actorFirebaseId: uid, role: 'user' } } as any);

async function privateManifest(create: boolean): Promise<Entry[]> {
  try {
    return JSON.parse(await readFile(credentialsPath, 'utf8'));
  } catch (e: any) {
    if (e.code !== 'ENOENT' || !create) throw e;
    const entries = (
      Object.keys(ONBOARDING_IDENTITIES) as OnboardingDemoKey[]
    ).map((key) => ({
      key,
      uid: `onboarding-demo-${key}-v1`,
      email: ONBOARDING_IDENTITIES[key].email,
      password: `${randomBytes(24).toString('base64url')}!aA1`,
      created: false,
    }));
    await mkdir(resolve(credentialsPath, '..'), { recursive: true });
    await writeFile(credentialsPath, JSON.stringify(entries, null, 2), {
      flag: 'wx',
      mode: 0o600,
    });
    return entries;
  }
}
async function owned(entry: Entry) {
  assert(
    ONBOARDING_IDENTITIES[entry.key]?.email === entry.email &&
      entry.uid === `onboarding-demo-${entry.key}-v1`,
    'Invalid private manifest',
  );
  const user = await ds
    .getRepository(User)
    .findOneBy({ firebaseId: entry.uid });
  assert(
    user &&
      user.email === entry.email &&
      user.id === ONBOARDING_IDENTITIES[entry.key].id,
    'Demo registration mismatch',
  );
  const businesses = await ds
    .getRepository(Business)
    .findBy({ firebaseId: entry.uid });
  assert(
    businesses.length === 1 && businesses[0].businessNumber === user.id,
    'Demo business ownership mismatch',
  );
  const expected = onboardingRegistration(entry.key, entry.password);
  assert(
    businesses[0].businessType === expected.businesses[0].businessType &&
      businesses[0].proprietorRole === expected.businesses[0].proprietorRole,
    'Demo registration type/owner mismatch',
  );
  assert(
    user.familyStatus === expected.user.familyStatus &&
      (expected.spouse ? user.spouseId === expected.spouse.id : !user.spouseId),
    'Demo family registration mismatch',
  );
  return user;
}
async function reset(
  entry: Entry,
  connections: OnboardingDemoConnections,
  demo: DemoDataService,
) {
  await owned(entry);
  await connections.withOwner(request(entry.uid), async (m, root, user) => {
    const [{ acquired }] = await m.query('SELECT GET_LOCK(?,0) acquired', [
      'keepintax:auto-classification:v1',
    ]);
    assert(
      Number(acquired) === 1,
      'Classification worker active; retry reset after it finishes',
    );
    try {
      const [{ count }] = await m.query(
        'SELECT COUNT(*) count FROM user_integrations WHERE firebase_id=?',
        [entry.uid],
      );
      assert(
        Number(count) === 0,
        'Unexpected real integration; refusing reset',
      );
      const businesses = await m.find(Business, {
        where: { firebaseId: entry.uid },
      });
      const allowedSources = waitingOnboardingFixture(entry.key).sources;
      const currentSources = await m.find(Source, {
        where: { userId: entry.uid },
      });
      assert(
        currentSources.every((source) =>
          allowedSources.some(
            (allowed) =>
              allowed.sourceName === source.sourceName &&
              allowed.sourceType === source.sourceType &&
              (allowed.connectionRole || 'primary') === source.connectionRole,
          ),
        ),
        'Unexpected source; refusing to delete real/foreign data',
      );
      const syncStates = await m.find(UserSourceSyncState, {
        where: { userId: entry.uid },
      });
      assert(
        syncStates.every(
          (state) =>
            !state.consentId ||
            state.consentId.startsWith('synthetic-onboarding:'),
        ),
        'Real provider evidence present; refusing reset',
      ); // Disable/revoke pending automation before removing any data. A worker must revalidate consent.
      await (OnboardingService.prototype as any).eraseAll(
        m,
        entry.uid,
        '__dedicated_demo_reset__',
      );
      for (const table of [
        'agent_auto_items',
        'agent_auto_preferences',
        'agent_onboarding_profiles',
      ])
        await m.query(`DELETE FROM \`${table}\` WHERE owner_uid=?`, [
          entry.uid,
        ]);
      await m.query('DELETE FROM imported_documents WHERE firebase_id=?', [
        entry.uid,
      ]);
      // Reuse existing graph purge; restore the identical registration primary keys, not auth identities.
      await (demo as any).purgeUserData(m, entry.uid, {});
      await m.save(User, {
        ...user,
        hasOpenBanking: false,
        excludeDirectCardBankTransactionsFromCashflow: false,
      });
      await m.save(Business, businesses);
      await m.query(
        'UPDATE demo_connection_attempt SET generation=generation+1 WHERE id=? AND owner_uid=?',
        [root.id, entry.uid],
      );
      await m.query(
        'DELETE FROM demo_connection_attempt WHERE owner_uid=? AND record_kind=?',
        [entry.uid, 'attempt'],
      );
      await m.query(
        'DELETE FROM demo_connection_attempt WHERE owner_uid=? AND record_kind=?',
        [entry.uid, 'mailbox'],
      );
    } finally {
      await m.query('SELECT RELEASE_LOCK(?)', [
        'keepintax:auto-classification:v1',
      ]);
    }
  });
}
async function counts(entry: Entry) {
  const user = await owned(entry);
  return {
    key: entry.key,
    bills: await ds.getRepository(Bill).countBy({ userId: entry.uid }),
    sources: await ds.getRepository(Source).countBy({ userId: entry.uid }),
    transactions: await ds
      .getRepository(FullTransactionCache)
      .countBy({ userId: entry.uid }),
    documents: await ds
      .getRepository(ExtractedDocument)
      .countBy({ userId: user.index }),
    connected: user.hasOpenBanking,
  };
}
async function smoke(
  entries: Entry[],
  connections: OnboardingDemoConnections,
  mail: OnboardingDemoMail,
  demo: DemoDataService,
) {
  for (const entry of entries) {
    const req = request(entry.uid),
      businessNumber = ONBOARDING_IDENTITIES[entry.key].id;
    const environmentBefore = process.env.ONBOARDING_DEMO_ENABLED;
    let deniedOutside = false;
    process.env.ONBOARDING_DEMO_ENABLED = 'false';
    try {
      await connections.list(req);
    } catch {
      deniedOutside = true;
    } finally {
      process.env.ONBOARDING_DEMO_ENABLED = environmentBefore;
    }
    assert(deniedOutside, 'Disabled simulation allowed');
    let ordinaryDenied = false;
    try {
      await connections.list(request('ordinary-nonfixture-user'));
    } catch {
      ordinaryDenied = true;
    }
    assert(ordinaryDenied, 'Ordinary user simulation allowed');
    const before = await counts(entry);
    assert(
      !before.bills &&
        !before.sources &&
        !before.transactions &&
        !before.documents &&
        !before.connected,
      'Smoke requires initial state; explicitly reset first',
    );
    for (const provider of ['bank', 'gmail', 'outlook'] as const) {
      for (const origin of ['onboarding', 'settings'] as const) {
        for (const outcome of ['cancel', 'failure'] as const) {
          const started = await connections.start(req, {
            provider,
            origin,
            businessNumber,
            requestId: randomBytes(12).toString('hex'),
          });
          const result = await connections.outcome(req, started.id, {
            outcome,
          });
          assert(
            result.returnTarget === `${origin}-connections`,
            'Wrong return target',
          );
        }
      }
    }
    assert(
      JSON.stringify(before) === JSON.stringify(await counts(entry)),
      'Cancel/failure activated data',
    );
    const sources =
      entry.key === 'exempt'
        ? ['99410001', '9411']
        : ['99420001', '9421', '99420002', '9422', '9423'];
    const pending = await connections.start(req, {
      provider: 'bank',
      origin: 'onboarding',
      businessNumber,
      requestId: randomBytes(12).toString('hex'),
    });
    await connections.outcome(req, pending.id, {
      outcome: 'pending',
      selection: sources.slice(0, 1),
    });
    assert(
      (await counts(entry)).sources === 0,
      'Pending authorization exposed sources',
    );
    const parallelRequestId = randomBytes(12).toString('hex');
    const [parallelA, parallelB] = await Promise.all(
      [1, 2].map(() =>
        connections.start(req, {
          provider: 'bank',
          origin: 'settings',
          businessNumber,
          requestId: parallelRequestId,
        }),
      ),
    );
    assert(
      parallelA.id === parallelB.id,
      'Parallel request idempotency failed',
    );
    const settingsPending = await connections.outcome(req, parallelA.id, {
      outcome: 'pending',
      selection: sources.slice(0, 1),
    });
    assert(
      settingsPending.returnTarget === 'settings-connections' &&
        (await connections.status(req, parallelA.id)).authorization ===
          'pending',
      'Settings pending return/status mismatch',
    );
    const duringPending = await connections.start(req, {
      provider: 'gmail',
      origin: 'onboarding',
      businessNumber,
      requestId: randomBytes(12).toString('hex'),
    });
    await connections.outcome(req, duringPending.id, {
      outcome: 'success',
      mailboxKey: 'primary',
    });
    await mail.collect(req, duringPending.id, {
      from: '2026-11-01',
      to: '2026-11-30',
      outcome: 'running',
    });
    assert(
      (await counts(entry)).sources === 0 &&
        (await counts(entry)).documents === 0,
      'Continuing to mail completed bank/data implicitly',
    );
    await connections.completeVerification(req, pending.id, true);
    assert(
      (await counts(entry)).transactions === 0,
      'Failed import exposed transactions',
    );
    await connections.completeVerification(req, pending.id);
    await connections.completeVerification(req, pending.id);
    const initialSourceCount = await ds
      .getRepository(Source)
      .countBy({ userId: entry.uid });
    assert(
      initialSourceCount === 1,
      'Duplicate verification duplicated sources',
    );
    const additional = await connections.start(req, {
      provider: 'bank',
      origin: 'settings',
      businessNumber,
      requestId: randomBytes(12).toString('hex'),
    });
    await connections.outcome(req, additional.id, {
      outcome: 'success',
      selection: sources.slice(1),
    });
    for (const provider of ['gmail', 'outlook'] as const) {
      const started = await connections.start(req, {
        provider,
        origin: 'onboarding',
        businessNumber,
        requestId: randomBytes(12).toString('hex'),
      });
      await connections.outcome(req, started.id, {
        outcome: 'success',
        mailboxKey: 'primary',
      });
      await mail.collect(req, started.id, {
        from: '2026-11-01',
        to: '2026-11-30',
        outcome: 'running',
      });
      await mail.collect(req, started.id, {
        from: '2026-11-01',
        to: '2026-11-30',
        outcome: 'failed',
      });
      await mail.collect(req, started.id, {
        from: '2026-11-01',
        to: '2026-11-30',
        outcome: 'completed',
      });
      await mail.collect(req, started.id, {
        from: '2026-11-01',
        to: '2026-11-30',
        outcome: 'completed',
      });
      const extra = await connections.start(req, {
        provider,
        origin: 'settings',
        businessNumber,
        requestId: randomBytes(12).toString('hex'),
      });
      await connections.outcome(req, extra.id, {
        outcome: 'success',
        mailboxKey: 'additional',
      });
      await mail.collect(req, extra.id, {
        from: '2026-10-01',
        to: '2026-10-31',
        outcome: 'completed',
      });
      await mail.collect(req, extra.id, {
        from: '2026-11-01',
        to: '2026-11-30',
        outcome: 'completed',
      });
    }
    const after = await counts(entry);
    assert(
      (await connections.list(req)).mailboxes.length === 4,
      'Duplicate synthetic mailbox connections',
    );
    assert(
      after.sources === sources.length &&
        after.transactions === (entry.key === 'exempt' ? 8 : 12) &&
        after.documents === (entry.key === 'exempt' ? 3 : 6) &&
        !after.bills,
      'Post-import counts mismatch',
    );
    const assigned = await ds.query(
      'SELECT COUNT(*) count FROM full_transactions_cache WHERE userId=? AND (billId IS NOT NULL OR businessNumber IS NOT NULL OR confirmed=1 OR sub_category_id IS NOT NULL)',
      [entry.uid],
    );
    assert(
      Number(assigned[0].count) === 0,
      'Unexpected classification/association',
    );
    const other = entries.find((e) => e.uid !== entry.uid)!;
    let denied = false;
    try {
      await connections.status(request(other.uid), pending.id);
    } catch {
      denied = true;
    }
    assert(denied, 'Cross-owner attempt accepted');
    // Read through ordinary application services, without AppModule/bootstrap.
    const transactions = Object.assign(
      Object.create(TransactionsService.prototype),
      {
        sourceRepo: ds.getRepository(Source),
        userSourceSyncStateRepo: ds.getRepository(UserSourceSyncState),
        billRepo: ds.getRepository(Bill),
        cacheRepo: ds.getRepository(FullTransactionCache),
      },
    ) as TransactionsService;
    const processing = Object.assign(
      Object.create(TransactionProcessingService.prototype),
      { cacheRepo: ds.getRepository(FullTransactionCache) },
    ) as TransactionProcessingService;
    assert(
      (await transactions.getSourcesWithTypes(entry.uid)).length ===
        sources.length,
      'Ordinary source service cannot see fixture',
    );
    assert(
      (await processing.getTransactionsToClassify(entry.uid)).length ===
        after.transactions,
      'Ordinary pending transaction service cannot see fixture',
    );
    const subscription = await ds
      .getRepository(Subscription)
      .findOneByOrFail({ firebaseId: entry.uid });
    const modules = new SubscriptionAccessService().resolveModulesAccess(
      subscription,
    );
    assert(
      modules.includes(ModuleName.OPEN_BANKING),
      'Normal subscription does not grant banking access',
    );
    // Simulate the owner's explicit free-name account and source association via the existing service.
    const bill = await transactions.addBill(entry.uid, {
      billName: 'חשבון שהבודק בחר — בדיקת שימור',
      businessNumber,
    } as any);
    const source = await ds
      .getRepository(Source)
      .findOneByOrFail({ userId: entry.uid, sourceName: sources[0] });
    await transactions.addSourceToBill(
      bill.id,
      source.sourceName,
      source.sourceType,
      entry.uid,
      source.id,
    );
    await connections.completeVerification(req, pending.id);
    const retained = await ds.getRepository(Source).findOneOrFail({
      where: { id: source.id, userId: entry.uid },
      relations: ['bill'],
    });
    assert(retained.bill?.id === bill.id, 'Reconnect erased user association');
    assert(
      (await ds.getRepository(Source).countBy({ userId: entry.uid })) ===
        sources.length,
      'Reconnect duplicated graph',
    );
    const untouchedOther = await counts(other);
    console.log(
      JSON.stringify({
        before,
        after,
        ordinarySourceRead: true,
        ordinaryPendingRead: true,
        associationPreserved: true,
      }),
    );
    await reset(entry, connections, demo);
    assert(
      JSON.stringify(untouchedOther) === JSON.stringify(await counts(other)),
      'Reset touched the other identity',
    );
    denied = false;
    try {
      await connections.completeVerification(req, pending.id);
    } catch {
      denied = true;
    }
    assert(denied, 'Old event accepted after reset');
    console.log(JSON.stringify({ afterReset: await counts(entry) }));
  }
}
async function main() {
  await ds.initialize();
  try {
    assert(
      (await ds.query('SELECT DATABASE() db'))[0].db === 'keepintax-dev',
      'Wrong DB',
    );
    if (action[0] === '--schema') {
      await ds.query(
        await readFile(
          resolve(__dirname, 'migrations/2026-12-02_onboarding_demo.sql'),
          'utf8',
        ),
      );
      console.log('Applied dedicated DEV demo table only');
      return;
    }
    const entries = await privateManifest(action[0] === '--seed');
    assert(
      entries.length === 2 && new Set(entries.map((e) => e.key)).size === 2,
      'Invalid fixture manifest',
    );
    for (const entry of entries)
      assertDemoManifestIdentity(entry.key, entry.uid, entry.email);
    // Bind the existing trial helper to its repository; no BillingModule boot or provider calls.
    const billing = Object.assign(Object.create(BillingService.prototype), {
      subscriptionRepo: ds.getRepository(Subscription),
      logger: new Logger('OnboardingDemoTrial'),
    }) as BillingService;
    const users = {
      ensureTrialSubscription: (uid: string) =>
        billing.ensureTrialSubscriptionRecord(uid),
    };
    const demo = new DemoDataService(ds, null, null, users as any, null, null);
    const connections = new OnboardingDemoConnections(ds),
      mail = new OnboardingDemoMail(connections);
    if (action[0] === '--seed') {
      admin.initializeApp({
        credential: admin.credential.cert({
          projectId: process.env.FIREBASE_PROJECT_ID,
          clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
          privateKey: (process.env.FIREBASE_PRIVATE_KEY || '')
            .replace(/\\n/g, '\n')
            .replace(/^"|"$/g, ''),
        }),
      });
      // Preflight both identities and all business collisions before creating anything.
      for (const entry of entries) {
        const profile = onboardingRegistration(entry.key, entry.password);
        const existing = await ds
          .getRepository(User)
          .findOneBy({ email: entry.email });
        const business = await ds
          .getRepository(Business)
          .findOneBy({ businessNumber: profile.user.id });
        assert(
          !existing || existing.firebaseId === entry.uid,
          'Existing unrelated demo must not be overwritten',
        );
        assert(
          !business || business.firebaseId === entry.uid,
          'Business collision',
        );
        if (existing) {
          await owned(entry);
          const roots = await ds.query(
            'SELECT id FROM demo_connection_attempt WHERE id=? AND owner_uid=? AND fixture_key=?',
            ['owner:' + entry.uid, entry.uid, entry.key],
          );
          assert(roots.length === 1, 'Missing explicit fixture capability');
        }
        let byUid: any;
        try {
          byUid = await admin.auth().getUser(entry.uid);
        } catch (e: any) {
          if (e.code !== 'auth/user-not-found') throw e;
        }
        assert(
          !byUid || (byUid.email === entry.email && entry.created),
          'UID collision',
        );
        let auth: any;
        try {
          auth = await admin.auth().getUserByEmail(entry.email);
        } catch (e: any) {
          if (e.code !== 'auth/user-not-found') throw e;
        }
        assert(
          !auth || (auth.uid === entry.uid && entry.created),
          'Orphan/unowned Firebase identity',
        );
      }
      for (const entry of entries) {
        const existing = await ds
          .getRepository(User)
          .findOneBy({ firebaseId: entry.uid });
        if (existing) {
          await owned(entry);
          continue;
        }
        // Persist retry receipt before external creation. A matching deterministic UID alone is not adoption authority.
        entry.created = true;
        await writeFile(credentialsPath, JSON.stringify(entries, null, 2), {
          mode: 0o600,
        });
        try {
          await admin.auth().getUser(entry.uid);
        } catch (e: any) {
          if (e.code !== 'auth/user-not-found') throw e;
          await admin.auth().createUser({
            uid: entry.uid,
            email: entry.email,
            password: entry.password,
            emailVerified: true,
            displayName: 'Keepintax synthetic onboarding demo',
          });
        }
        const profile = onboardingRegistration(entry.key, entry.password);
        await ds.transaction(async (m) => {
          await (demo as any).seedUserAndData(m, entry.uid, profile, profile);
          await m.query(
            'INSERT INTO demo_connection_attempt(id,owner_uid,fixture_key,business_number,record_kind,generation,payload) VALUES(?,?,?,?,?,0,?)',
            [
              `owner:${entry.uid}`,
              entry.uid,
              entry.key,
              profile.user.id,
              'owner',
              JSON.stringify({ syntheticOpenBanking: true, fixtureVersion: 1 }),
            ],
          );
        });
      }
      console.log(`Private credentials: ${credentialsPath}`);
    }
    if (action[0] === '--reset')
      for (const entry of entries) await reset(entry, connections, demo);
    if (action[0] === '--smoke') await smoke(entries, connections, mail, demo);
    for (const entry of entries) {
      const result = await counts(entry);
      console.log(JSON.stringify(result));
      await connections.list(request(entry.uid));
      if (process.argv.includes('--initial'))
        assert(
          !result.bills &&
            !result.sources &&
            !result.transactions &&
            !result.documents &&
            !result.connected,
          'Not initial state',
        );
    }
  } finally {
    await ds.destroy();
    if (admin.apps.length) await admin.app().delete();
  }
}
main().catch((error) => {
  console.error(
    `Onboarding demo failed: ${error.code || error.name}: ${String(
      error.message,
    ).replace(/password[^,\n]*/gi, '[redacted]')}`,
  );
  process.exitCode = 1;
});
