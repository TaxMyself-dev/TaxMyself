'use strict';
// Explicit DEV-only metadata correction. No seed/reset, model, classification or provider calls.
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
  syntheticReceiptPdf,
} = require('../src/demo-data/onboarding/receipt-pdf');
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
  rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).filter(([key]) => !keys.includes(key)),
    ),
  );
(async () => {
  const c = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: +process.env.DB_PORT,
    user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE,
    timezone: 'Z',
  });
  const report = { mode, owners: [], committed: false },
    backup = [];
  let transaction = false;
  const query = async (sql, args = []) => {
    const [rows] = await c.query(sql, args);
    return rows;
  };
  try {
    if ((await query('SELECT DATABASE() db'))[0].db !== 'keepintax-dev')
      throw Error('ACTUAL_DEV_DATABASE_REQUIRED');
    if (mode === '--apply') {
      await c.beginTransaction();
      transaction = true;
    }
    for (const key of ['exempt', 'licensed']) {
      const uid = `onboarding-demo-${key}-v1`,
        identity = ONBOARDING_IDENTITIES[key],
        lock = transaction ? ' FOR UPDATE' : '';
      const [root] = await query(
        'SELECT d.*,u.email,u.id AS identityNumber,u.role,u.`index` AS userIndex FROM demo_connection_attempt d JOIN user u ON u.firebaseId=d.owner_uid WHERE d.id=? AND d.owner_uid=? AND d.record_kind=?' +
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
      if (
        !(
          await query(
            'SELECT businessNumber FROM business WHERE firebaseId=? AND businessNumber=?',
            [uid, identity.id],
          )
        ).length
      )
        throw Error('OWNED_BUSINESS_REQUIRED');
      const fixture = waitingOnboardingFixture(key),
        payments = new Map(fixture.payments.map((p) => [p.fixtureId, p]));
      const rows = await query(
        'SELECT * FROM full_transactions_cache WHERE userId=? ORDER BY id' +
          lock,
        [uid],
      );
      if (
        rows.length !== 20 ||
        new Set(rows.map((r) => r.externalTransactionId)).size !== 20 ||
        rows.some((r) => !payments.has(r.externalTransactionId))
      )
        throw Error('EXACT_TWENTY_FIXTURE_ROWS_REQUIRED');
      const docs = await query(
        'SELECT * FROM extracted_document WHERE user_id=? ORDER BY id' + lock,
        [root.userIndex],
      );
      const docChanges = [];
      for (const doc of docs) {
        const definition = fixture.documents.find(
          (d) =>
            doc.drive_file_id ===
            `synthetic-onboarding:${uid}:${root.generation}:${d.fixtureId}`,
        );
        if (!definition) continue;
        if (
          doc.business_number !== identity.id ||
          doc.invoice_number !== definition.fixtureId
        )
          throw Error('DOCUMENT_PROVENANCE_MISMATCH');
        const bytes = await syntheticReceiptPdf(definition),
          md5 = crypto.createHash('md5').update(bytes).digest('hex');
        docChanges.push({
          id: doc.id,
          supplier: payments.get(definition.paymentFixtureId).merchantName,
          description: definition.description,
          md5,
        });
      }
      const protectedState = async () => {
        const result = {};
        for (const table of [
          'slim_transactions',
          'classified_transactions',
          'bill',
          'source',
        ])
          result[table] = await query(
            'SELECT * FROM ' + table + ' WHERE userId=? ORDER BY id',
            [uid],
          );
        result.profiles = await query(
          'SELECT * FROM agent_onboarding_profiles WHERE owner_uid=? ORDER BY id',
          [uid],
        );
        result.facts = await query(
          'SELECT f.* FROM agent_onboarding_facts f JOIN agent_onboarding_profiles p ON p.id=f.profile_id WHERE p.owner_uid=? ORDER BY f.id',
          [uid],
        );
        return hash(result);
      };
      const protectedBefore = await protectedState();
      const changes = rows.filter(
        (r) =>
          r.merchantName !== payments.get(r.externalTransactionId).merchantName,
      );
      const changedDocs = docChanges.filter((d) => {
        const old = docs.find((x) => x.id === d.id);
        return (
          old.supplier !== d.supplier ||
          old.description !== d.description ||
          old.drive_file_md5 !== d.md5
        );
      });
      if (mode === '--verify' && (changes.length || changedDocs.length))
        throw Error('MERCHANT_METADATA_NOT_UPDATED');
      backup.push({
        uid,
        transactions: changes.map((r) => ({
          id: r.id,
          externalId: r.externalTransactionId,
          merchantName: r.merchantName,
        })),
        documents: changedDocs.map((d) => {
          const row = docs.find((x) => x.id === d.id);
          return {
            id: row.id,
            supplier: row.supplier,
            description: row.description,
            md5: row.drive_file_md5,
          };
        }),
      });
      if (transaction) {
        // Write private pre-change metadata before any UPDATE; never print it.
        const dir = path.join(__dirname, '../../.test-tmp');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(
          path.join(dir, 'merchant-metadata-backup-' + process.pid + '.json'),
          JSON.stringify(backup, null, 2),
          { mode: 0o600 },
        );
        for (const row of changes)
          await query(
            'UPDATE full_transactions_cache SET merchantName=? WHERE id=? AND userId=? AND externalTransactionId=?',
            [
              payments.get(row.externalTransactionId).merchantName,
              row.id,
              uid,
              row.externalTransactionId,
            ],
          );
        for (const doc of changedDocs)
          await query(
            'UPDATE extracted_document SET supplier=?,description=?,drive_file_md5=?,updated_at=updated_at WHERE id=? AND user_id=? AND business_number=?',
            [
              doc.supplier,
              doc.description,
              doc.md5,
              doc.id,
              root.userIndex,
              identity.id,
            ],
          );
      }
      const after = await query(
        'SELECT * FROM full_transactions_cache WHERE userId=? ORDER BY id',
        [uid],
      );
      const afterDocs = await query(
        'SELECT * FROM extracted_document WHERE user_id=? ORDER BY id',
        [root.userIndex],
      );
      if (
        hash(omit(rows, ['merchantName'])) !==
          hash(omit(after, ['merchantName'])) ||
        hash(omit(docs, ['supplier', 'description', 'drive_file_md5'])) !==
          hash(
            omit(afterDocs, ['supplier', 'description', 'drive_file_md5']),
          ) ||
        (await protectedState()) !== protectedBefore
      )
        throw Error('PROTECTED_STATE_CHANGED');
      if (
        transaction &&
        (after.some(
          (r) =>
            r.merchantName !==
            payments.get(r.externalTransactionId).merchantName,
        ) ||
          docChanges.some((d) => {
            const row = afterDocs.find((x) => x.id === d.id);
            return (
              row.supplier !== d.supplier ||
              row.description !== d.description ||
              row.drive_file_md5 !== d.md5
            );
          }))
      )
        throw Error('METADATA_WRITE_NOT_VERIFIED');
      const summary = {
        demo: key,
        transactions: rows.length,
        merchantChanges: changes.length,
        documents: docs.length,
        documentChanges: changedDocs.length,
        protectedStateUnchanged: true,
        notesContainPurposeHints: rows.some((r) =>
          /פרטי|משפח|ללקוח|לעסק|יום נישואין/.test(r.note || ''),
        ),
      };
      if (summary.notesContainPurposeHints)
        throw Error('NOTE_PURPOSE_LEAK_REQUIRES_REVIEW');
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
    console.error('MERCHANT_METADATA_FAILED:' + report.error);
    process.exitCode = 1;
  } finally {
    const dir = path.join(__dirname, '../../.test-tmp');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'merchant-metadata-' + Date.now() + '.json'),
      JSON.stringify(report, null, 2),
    );
    await c.end();
  }
})().catch((e) => {
  console.error('MERCHANT_METADATA_FAILED:' + (e.code || e.message));
  process.exitCode = 1;
});
