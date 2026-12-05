'use strict';
// Explicit additive DEV fixture maintenance; never imported by the preview runtime.
const fs = require('fs'),
  path = require('path'),
  crypto = require('crypto');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
require('ts-node/register/transpile-only');
require('tsconfig-paths/register');
const mysql = require('mysql2/promise');
const {
  assertDemoIdentity,
} = require('../src/demo-data/onboarding/connection.domain');
const {
  ONBOARDING_IDENTITIES,
  waitingOnboardingFixture,
} = require('../src/demo-data/onboarding/registration.fixture');
const {
  missingOnboardingPayments,
} = require('../src/demo-data/onboarding/append-payments.domain');
const args = process.argv.slice(2);
if (args.length !== 1 || !['--plan', '--apply', '--verify'].includes(args[0]))
  throw Error('Use --plan, --apply or --verify');
if (
  process.env.DB_DATABASE !== 'keepintax-dev' ||
  process.env.ONBOARDING_DEMO_ENABLED !== 'true'
)
  throw Error('DEV_DEMO_ONLY');
const apply = args[0] === '--apply',
  verify = args[0] === '--verify',
  hash = (v) =>
    crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
(async () => {
  const c = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: +process.env.DB_PORT,
    user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE,
    timezone: 'Z',
  });
  const report = {
    mode: args[0],
    startedAt: new Date().toISOString(),
    owners: [],
    committed: false,
  };
  let inTransaction = false;
  try {
    const query = async (sql, params = []) => {
      const [rows] = await c.query(sql, params);
      return rows;
    };
    if ((await query('SELECT DATABASE() db'))[0].db !== 'keepintax-dev')
      throw Error('ACTUAL_DEV_DATABASE_REQUIRED');
    if (apply) {
      await c.beginTransaction();
      inTransaction = true;
    }
    for (const key of ['exempt', 'licensed']) {
      const identity = ONBOARDING_IDENTITIES[key],
        uid = `onboarding-demo-${key}-v1`;
      const [root] = await query(
        'SELECT d.*,u.email,u.id AS identityNumber,u.role FROM demo_connection_attempt d JOIN user u ON u.firebaseId=d.owner_uid WHERE d.id=? AND d.owner_uid=? AND d.record_kind=?' +
          (apply ? ' FOR UPDATE' : ''),
        [`owner:${uid}`, uid, 'owner'],
      );
      if (!root) throw Error('DEMO_AUTHORITY_MISSING');
      assertDemoIdentity(
        {
          enabled: process.env.ONBOARDING_DEMO_ENABLED,
          database: process.env.DB_DATABASE,
          actualDatabase: 'keepintax-dev',
        },
        { uid, actorUid: uid },
        {
          uid: root.owner_uid,
          email: root.email,
          identityNumber: root.identityNumber,
          role: Array.isArray(root.role)
            ? root.role
            : String(root.role).split(','),
          key: root.fixture_key,
        },
      );
      const capability =
        typeof root.payload === 'string'
          ? JSON.parse(root.payload)
          : root.payload;
      if (
        root.fixture_key !== key ||
        root.business_number !== identity.id ||
        capability.fixtureVersion !== 1 ||
        capability.syntheticOpenBanking !== true
      )
        throw Error('DEMO_CAPABILITY_MISMATCH');
      const [business] = await query(
        'SELECT businessNumber FROM business WHERE firebaseId=? AND businessNumber=?',
        [uid, identity.id],
      );
      if (!business) throw Error('OWNED_BUSINESS_REQUIRED');
      const existing = await query(
        'SELECT * FROM full_transactions_cache WHERE userId=? ORDER BY id' +
          (apply ? ' FOR UPDATE' : ''),
        [uid],
      );
      const missing = missingOnboardingPayments(
        key,
        existing.map((r) => r.externalTransactionId),
      );
      const before = hash(existing);
      const protect = async () => {
        const data = {};
        for (const table of [
          'slim_transactions',
          'classified_transactions',
          'bill',
          'source',
        ])
          data[table] = await query(
            'SELECT * FROM ' + table + ' WHERE userId=? ORDER BY id',
            [uid],
          );
        data.profiles = await query(
          'SELECT * FROM agent_onboarding_profiles WHERE owner_uid=? ORDER BY id',
          [uid],
        );
        data.facts = await query(
          'SELECT f.* FROM agent_onboarding_facts f JOIN agent_onboarding_profiles p ON p.id=f.profile_id WHERE p.owner_uid=? ORDER BY f.id',
          [uid],
        );
        return hash(data);
      };
      const protectedBefore = await protect();
      if (verify && missing.length) throw Error('DEMO_NOT_YET_TWENTY');
      if (apply)
        for (const payment of missing) {
          const fixture = waitingOnboardingFixture(key),
            definition = fixture.sources.find(
              (s) => s.sourceName === payment.paymentIdentifier,
            );
          const matches = await query(
            'SELECT s.id,s.billId,b.billName,b.businessNumber,b.userId AS accountOwner FROM source s LEFT JOIN bill b ON b.id=s.billId WHERE s.userId=? AND s.sourceName=? AND s.sourceType=? AND s.connectionRole=? FOR UPDATE',
            [
              uid,
              definition.sourceName,
              definition.sourceType,
              definition.connectionRole || 'primary',
            ],
          );
          if (matches.length !== 1)
            throw Error('UNIQUE_EXISTING_DEMO_SOURCE_REQUIRED');
          const source = matches[0];
          if (source.billId && source.accountOwner !== uid)
            throw Error('SOURCE_ACCOUNT_OWNER_MISMATCH');
          await query(
            'INSERT INTO full_transactions_cache (userId,externalTransactionId,sourceRecordId,paymentIdentifier,merchantName,note,transactionDate,amount,currency,billId,billName,businessNumber,confirmed,isRecognized,vatPercent,taxPercent,isEquipment,reductionPercent,isLocked,reportScope) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0,0,0,0,0,0,0,?)',
            [
              uid,
              payment.fixtureId,
              source.id,
              payment.paymentIdentifier,
              payment.merchantName,
              'SYNTHETIC ONBOARDING FIXTURE — NOT PROVIDER DATA',
              payment.transactionDate,
              payment.amount,
              payment.currency,
              source.billId || null,
              source.billName || null,
              source.businessNumber || null,
              'PNL',
            ],
          );
        }
      const after = await query(
        'SELECT * FROM full_transactions_cache WHERE userId=? ORDER BY id',
        [uid],
      );
      const oldIds = new Set(existing.map((r) => r.id));
      if (hash(after.filter((r) => oldIds.has(r.id))) !== before)
        throw Error('EXISTING_TRANSACTIONS_CHANGED');
      if ((await protect()) !== protectedBefore)
        throw Error('PROTECTED_USER_STATE_CHANGED');
      if (
        (apply || verify) &&
        (after.length !== 20 ||
          after.filter((r) => +r.amount < 0).length !== 18 ||
          after.filter((r) => +r.amount >= 0).length !== 2)
      )
        throw Error('WRONG_DEMO_PAYMENT_COUNTS');
      const additions = after.filter((r) => !oldIds.has(r.id));
      if (
        additions.some(
          (r) =>
            r.category !== null ||
            r.subCategory !== null ||
            r.sub_category_id !== null ||
            r.classificationType !== null ||
            r.classificationSource !== null ||
            r.confirmed ||
            r.isRecognized,
        )
      )
        throw Error('NEW_ROWS_MUST_BE_UNCLASSIFIED');
      const summary = {
        demo: key,
        before: existing.length,
        missing: missing.length,
        after: after.length,
        inserted: additions.length,
        oldTransactionsUnchanged: true,
        protectedStateUnchanged: true,
      };
      report.owners.push(summary);
      console.log(JSON.stringify(summary));
    }
    if (apply) {
      await c.commit();
      inTransaction = false;
      report.committed = true;
    }
  } catch (error) {
    if (inTransaction) await c.rollback();
    report.error = error.code || error.message;
    process.exitCode = 1;
    console.error('DEMO_EXPANSION_FAILED:' + report.error);
  } finally {
    report.completedAt = new Date().toISOString();
    const dir = path.join(__dirname, '../../.test-tmp');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'demo-twenty-' + Date.now() + '.json'),
      JSON.stringify(report, null, 2),
    );
    await c.end();
  }
})();
