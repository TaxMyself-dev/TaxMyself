'use strict';
// Explicit DEV scenario setup only. No reset, classification, profile, provider or model calls.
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
  onboardingAccountScenario,
} = require('../src/demo-data/onboarding/account-scenario.fixture');
const mode = process.argv[2];
if (
  process.argv.length !== 3 ||
  !['--plan', '--apply', '--verify'].includes(mode)
)
  throw Error('Use --plan / --apply / --verify');
if (
  process.env.DB_DATABASE !== 'keepintax-dev' ||
  process.env.ONBOARDING_DEMO_ENABLED !== 'true'
)
  throw Error('DEV_DEMO_ONLY');
const hash = (x) =>
  crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const omit = (rows, keys) =>
  rows.map((r) =>
    Object.fromEntries(Object.entries(r).filter(([k]) => !keys.includes(k))),
  );
const decode = (x) => (typeof x === 'string' ? JSON.parse(x) : x);
(async () => {
  const c = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: +process.env.DB_PORT,
    user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE,
    timezone: 'Z',
  });
  const q = async (sql, args = []) => {
    const [r] = await c.query(sql, args);
    return r;
  };
  let transaction = false;
  const report = { mode, owners: [], committed: false },
    backups = [];
  try {
    if ((await q('SELECT DATABASE() db'))[0].db !== 'keepintax-dev')
      throw Error('ACTUAL_DEV_DATABASE_REQUIRED');
    if (mode === '--apply') {
      await c.beginTransaction();
      transaction = true;
    }
    for (const key of ['exempt', 'licensed']) {
      const uid = `onboarding-demo-${key}-v1`,
        identity = ONBOARDING_IDENTITIES[key],
        lock = transaction ? ' FOR UPDATE' : '';
      const [root] = await q(
        'SELECT d.*,u.email,u.id AS identityNumber,u.role,u.`index` AS userIndex,u.hasOpenBanking FROM demo_connection_attempt d JOIN user u ON u.firebaseId=d.owner_uid WHERE d.id=? AND d.owner_uid=? AND d.record_kind=?' +
          lock,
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
      const capability = decode(root.payload);
      if (
        root.fixture_key !== key ||
        root.business_number !== identity.id ||
        capability.fixtureVersion !== 1 ||
        !capability.syntheticOpenBanking ||
        !root.hasOpenBanking
      )
        throw Error('DEMO_CAPABILITY_MISMATCH');
      if (
        !(
          await q(
            'SELECT businessNumber FROM business WHERE firebaseId=? AND businessNumber=?',
            [uid, identity.id],
          )
        ).length
      )
        throw Error('OWNED_BUSINESS_REQUIRED');
      const fixture = waitingOnboardingFixture(key),
        plan = onboardingAccountScenario(key);
      const bills = await q(
        'SELECT * FROM bill WHERE userId=? ORDER BY id' + lock,
        [uid],
      );
      const sources = await q(
        'SELECT * FROM source WHERE userId=? ORDER BY id' + lock,
        [uid],
      );
      const rows = await q(
        'SELECT * FROM full_transactions_cache WHERE userId=? ORDER BY id' +
          lock,
        [uid],
      );
      const sync = await q(
        'SELECT * FROM user_source_sync_state WHERE userId=? ORDER BY id' +
          lock,
        [uid],
      );
      const attempts = await q(
        'SELECT * FROM demo_connection_attempt WHERE owner_uid=? ORDER BY created_at,id' +
          lock,
        [uid],
      );
      const payments = new Map(fixture.payments.map((p) => [p.fixtureId, p]));
      if (
        rows.length !== 20 ||
        new Set(rows.map((r) => r.externalTransactionId)).size !== 20 ||
        rows.some((r) => !payments.has(r.externalTransactionId))
      )
        throw Error('EXACT_FIXTURE_ROWS_REQUIRED');
      if (
        sources.some(
          (s) =>
            !fixture.sources.some(
              (d) =>
                d.sourceName === s.sourceName &&
                d.sourceType === s.sourceType &&
                (d.connectionRole || 'primary') === s.connectionRole,
            ),
        )
      )
        throw Error('UNEXPECTED_SOURCE');
      const bank = [...attempts]
        .reverse()
        .find(
          (a) =>
            a.record_kind === 'attempt' &&
            a.generation === root.generation &&
            decode(a.payload).provider === 'bank' &&
            decode(a.payload).authorization === 'verified',
        );
      if (!bank) throw Error('VERIFIED_SYNTHETIC_BANK_REQUIRED');
      const preserve = async () => {
        const out = {};
        for (const table of ['slim_transactions', 'classified_transactions'])
          out[table] = await q(
            'SELECT * FROM ' + table + ' WHERE userId=? ORDER BY id',
            [uid],
          );
        out.profiles = await q(
          'SELECT * FROM agent_onboarding_profiles WHERE owner_uid=? ORDER BY id',
          [uid],
        );
        out.facts = await q(
          'SELECT f.* FROM agent_onboarding_facts f JOIN agent_onboarding_profiles p ON p.id=f.profile_id WHERE p.owner_uid=? ORDER BY f.id',
          [uid],
        );
        out.documents = await q(
          'SELECT * FROM extracted_document WHERE user_id=? ORDER BY id',
          [root.userIndex],
        );
        return hash(out);
      };
      const protectedBefore = await preserve();
      backups.push({ uid, bills, sources, rows, sync, bank });
      if (transaction) {
        const dir = path.join(__dirname, '../../.test-tmp');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(
          path.join(dir, 'account-scenario-backup-' + process.pid + '.json'),
          JSON.stringify(backups, null, 2),
          { mode: 0o600 },
        );
      }
      const accounts = new Map();
      let createdAccounts = 0,
        changedAccountUsage = 0,
        newSources = 0,
        sourceChanges = 0,
        paymentChanges = 0;
      for (const a of plan.accounts) {
        const matches = bills.filter(
          (b) => b.billName === a.name && b.businessNumber === identity.id,
        );
        if (matches.length > 1) throw Error('AMBIGUOUS_ACCOUNT');
        let bill = matches[0];
        if (!bill) {
          createdAccounts++;
          if (transaction) {
            const result = await q(
              'INSERT INTO bill (billName,usageType,userId,businessNumber) VALUES (?,?,?,?)',
              [a.name, a.usage, uid, identity.id],
            );
            bill = {
              id: result.insertId,
              billName: a.name,
              usageType: a.usage,
              businessNumber: identity.id,
            };
          } else
            bill = {
              id: null,
              billName: a.name,
              usageType: a.usage,
              businessNumber: identity.id,
            };
        } else if (bill.usageType !== a.usage) {
          changedAccountUsage++;
          if (transaction)
            await q(
              'UPDATE bill SET usageType=? WHERE id=? AND userId=? AND businessNumber=?',
              [a.usage, bill.id, uid, identity.id],
            );
        }
        accounts.set(a.key, bill);
      }
      const resolved = new Map();
      for (const def of fixture.sources) {
        const account = accounts.get(plan.sourceAccounts[def.sourceName]);
        if (!account) throw Error('ACCOUNT_PLAN_MISSING');
        const matches = sources.filter(
          (s) =>
            s.sourceName === def.sourceName &&
            s.sourceType === def.sourceType &&
            s.connectionRole === (def.connectionRole || 'primary'),
        );
        if (matches.length > 1) throw Error('AMBIGUOUS_SOURCE');
        let source = matches[0];
        if (!source) {
          newSources++;
          if (transaction) {
            const r = await q(
              'INSERT INTO source (userId,sourceName,sourceType,connectionRole,isDirect,metadataVerifiedAt,billId) VALUES (?,?,?,?,?,NOW(3),?)',
              [
                uid,
                def.sourceName,
                def.sourceType,
                def.connectionRole || 'primary',
                def.isDirect ?? null,
                account.id,
              ],
            );
            source = {
              id: r.insertId,
              sourceName: def.sourceName,
              sourceType: def.sourceType,
              billId: account.id,
            };
          } else
            source = {
              id: null,
              sourceName: def.sourceName,
              sourceType: def.sourceType,
              billId: account.id,
            };
        } else if (source.billId !== account.id) {
          sourceChanges++;
          if (transaction)
            await q('UPDATE source SET billId=? WHERE id=? AND userId=?', [
              account.id,
              source.id,
              uid,
            ]);
        }
        resolved.set(def.sourceName, { source, account });
      }
      for (const row of rows) {
        const payment = payments.get(row.externalTransactionId),
          { source, account } = resolved.get(payment.paymentIdentifier);
        if (
          row.sourceRecordId !== source.id ||
          row.paymentIdentifier !== source.sourceName ||
          row.billId !== account.id ||
          row.billName !== account.billName ||
          row.businessNumber !== identity.id
        ) {
          paymentChanges++;
          if (transaction)
            await q(
              'UPDATE full_transactions_cache SET sourceRecordId=?,paymentIdentifier=?,billId=?,billName=?,businessNumber=? WHERE id=? AND userId=? AND externalTransactionId=?',
              [
                source.id,
                source.sourceName,
                account.id,
                account.billName,
                identity.id,
                row.id,
                uid,
                row.externalTransactionId,
              ],
            );
        }
      }
      let syncChanges = 0;
      for (const { source } of resolved.values()) {
        const count = fixture.payments.filter(
          (p) => p.paymentIdentifier === source.sourceName,
        ).length;
        const old = sync.find((s) => s.sourceRecordId === source.id);
        if (
          old &&
          (!old.consentId?.startsWith('synthetic-onboarding:' + uid + ':') ||
            !old.resourceId?.startsWith('synthetic:'))
        )
          throw Error('REAL_SOURCE_STATE_FORBIDDEN');
        if (!old) {
          syncChanges++;
          if (transaction)
            await q(
              'INSERT INTO user_source_sync_state (userId,sourceRecordId,sourceId,type,resourceId,consentId,consentVerifiedAt,status,transactionCount) VALUES (?,?,?,?,?,?,NOW(3),?,?)',
              [
                uid,
                source.id,
                source.sourceName,
                source.sourceType === 'BANK_ACCOUNT' ? 'bank' : 'card',
                'synthetic:' + source.id,
                `synthetic-onboarding:${uid}:${root.generation}`,
                'success',
                count,
              ],
            );
        } else if (old.transactionCount !== count) {
          syncChanges++;
          if (transaction)
            await q(
              'UPDATE user_source_sync_state SET transactionCount=? WHERE id=? AND userId=?',
              [count, old.id, uid],
            );
        }
      }
      const payload = decode(bank.payload),
        selection = [
          ...new Set([
            ...(payload.selection || []),
            ...fixture.sources
              .filter((s) => (s.connectionRole || 'primary') === 'primary')
              .map((s) => s.sourceName),
          ]),
        ];
      const bankChanged = hash(payload.selection) !== hash(selection);
      if (bankChanged && transaction)
        await q(
          'UPDATE demo_connection_attempt SET payload=?,updated_at=updated_at WHERE id=? AND owner_uid=? AND generation=?',
          [
            JSON.stringify({ ...payload, selection }),
            bank.id,
            uid,
            root.generation,
          ],
        );
      const total =
        createdAccounts +
        changedAccountUsage +
        newSources +
        sourceChanges +
        paymentChanges +
        syncChanges +
        (bankChanged ? 1 : 0);
      if (mode === '--verify' && total) throw Error('SCENARIO_NOT_APPLIED');
      const afterBills = await q(
          'SELECT * FROM bill WHERE userId=? ORDER BY id',
          [uid],
        ),
        afterSources = await q(
          'SELECT * FROM source WHERE userId=? ORDER BY id',
          [uid],
        ),
        afterRows = await q(
          'SELECT * FROM full_transactions_cache WHERE userId=? ORDER BY id',
          [uid],
        ),
        afterSync = await q(
          'SELECT * FROM user_source_sync_state WHERE userId=? ORDER BY id',
          [uid],
        ),
        afterAttempts = await q(
          'SELECT * FROM demo_connection_attempt WHERE owner_uid=? ORDER BY created_at,id',
          [uid],
        );
      const existingOnly = (before, after) => {
        const ids = new Set(before.map((x) => x.id));
        return after.filter((x) => ids.has(x.id));
      };
      const normalizeAttempts = (list) =>
        list.map((row) => {
          if (row.id !== bank.id) return row;
          const p = decode(row.payload);
          const { selection, ...rest } = p;
          return { ...row, payload: rest };
        });
      if (
        hash(
          omit(rows, [
            'sourceRecordId',
            'paymentIdentifier',
            'billId',
            'billName',
            'businessNumber',
          ]),
        ) !==
          hash(
            omit(afterRows, [
              'sourceRecordId',
              'paymentIdentifier',
              'billId',
              'billName',
              'businessNumber',
            ]),
          ) ||
        hash(omit(bills, ['usageType'])) !==
          hash(omit(existingOnly(bills, afterBills), ['usageType'])) ||
        hash(omit(sources, ['billId'])) !==
          hash(omit(existingOnly(sources, afterSources), ['billId'])) ||
        hash(omit(sync, ['transactionCount'])) !==
          hash(omit(existingOnly(sync, afterSync), ['transactionCount'])) ||
        hash(normalizeAttempts(attempts)) !==
          hash(normalizeAttempts(afterAttempts)) ||
        (await preserve()) !== protectedBefore
      )
        throw Error('PROTECTED_STATE_CHANGED');
      const summary = {
        demo: key,
        createdAccounts,
        changedAccountUsage,
        newSources,
        sourceChanges,
        paymentChanges,
        syncChanges,
        bankSelectionChanged: bankChanged,
        transactions: afterRows.length,
        protectedStateUnchanged: true,
      };
      report.owners.push(summary);
      console.log(JSON.stringify(summary));
    }
    if (transaction) {
      await c.commit();
      transaction = false;
      report.committed = true;
    }
  } catch (e) {
    if (transaction) await c.rollback();
    report.error = e.code || e.message;
    console.error('ACCOUNT_SCENARIO_FAILED:' + report.error);
    process.exitCode = 1;
  } finally {
    const dir = path.join(__dirname, '../../.test-tmp');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'account-scenario-' + Date.now() + '.json'),
      JSON.stringify(report, null, 2),
    );
    await c.end();
  }
})().catch((e) => {
  console.error('ACCOUNT_SCENARIO_FAILED:' + (e.code || e.message));
  process.exitCode = 1;
});
