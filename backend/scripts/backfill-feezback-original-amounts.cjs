/* Restore purchase amounts from saved Feezback card responses for one account. */
const fs = require('node:fs/promises');
const path = require('node:path');
const mysql = require('mysql2/promise');
const dotenv = require('dotenv');

function money(value) {
  if (!value || !/^[A-Z]{3}$/i.test(value.currency ?? '') || value.currency.toUpperCase() === 'XXX') return null;
  const amount = Number(String(value.amount ?? '').replace(/,/g, ''));
  if (!(Math.abs(amount) > 0 && Math.abs(amount) < 10_000_000_000)) return null;
  return { amount: Math.round(Math.abs(amount) * 100) / 100, currency: value.currency.toUpperCase() };
}

async function loadPurchases(directory, userId) {
  const purchases = new Map();
  const conflicts = new Set();
  const snapshotOwners = new Set([userId, userId + '_sub', userId + '_sub_spouse']);
  for (const file of await fs.readdir(directory)) {
    if (!/^card-full-.*\.json$/.test(file)) continue;
    const snapshot = JSON.parse(await fs.readFile(path.join(directory, file), 'utf8'));
    if (!snapshotOwners.has(snapshot.metadata?.firebaseId)) continue;
    for (const transaction of snapshot.transactions ?? []) {
      // A fee row may repeat the purchase amount carried by a different transaction.
      if ([transaction.cardAcceptorName, transaction.cardAcceptorId, transaction.transactionDetails].some(
        label => typeof label === 'string' && /^עמלת\s+עסקאות\s+מט["״']?ח\s+בחו["״']?ל$/u.test(label.trim()),
      )) continue;
      const id = transaction.cardTransactionId;
      const billed = money(transaction.transactionAmount);
      const original = money(transaction.originalAmount);
      if (typeof id !== 'string' || !id || !billed || !original) continue;
      const purchase = { billed, original };
      if (purchases.has(id) && JSON.stringify(purchases.get(id)) !== JSON.stringify(purchase)) conflicts.add(id);
      purchases.set(id, purchase);
    }
  }
  for (const id of conflicts) purchases.delete(id);
  return { purchases, conflicts: conflicts.size };
}

async function run() {
  const [directory, email, expectedDatabase, flag, ...rest] = process.argv.slice(2);
  if (!directory || !email || !expectedDatabase || (flag && flag !== '--apply') || rest.length) {
    throw new Error('Usage: node scripts/backfill-feezback-original-amounts.cjs <snapshot-dir> <account-email> <database> [--apply]');
  }
  const backend = path.resolve(__dirname, '..');
  const env = { ...dotenv.parse(await fs.readFile(path.join(backend, '.env'))), ...process.env };
  if (env.DB_DATABASE !== expectedDatabase) throw new Error('Configured database does not match the requested database');
  const db = await mysql.createConnection({
    host: env.DB_HOST, port: Number(env.DB_PORT), user: env.DB_USERNAME,
    password: env.DB_PASSWORD, database: env.DB_DATABASE, connectTimeout: 10000,
  });
  try {
    const [users] = await db.execute('SELECT firebaseId FROM user WHERE LOWER(email) = LOWER(?)', [email]);
    if (users.length !== 1) throw new Error('Account email did not resolve uniquely');
    const { firebaseId } = users[0];
    const { purchases, conflicts } = await loadPurchases(directory, firebaseId);
    const apply = flag === '--apply';
    await db.query(apply ? 'START TRANSACTION' : 'START TRANSACTION READ ONLY');
    const metrics = { purchases: purchases.size, conflicts, unavailable: 0, billedMismatch: 0,
      alreadyRecorded: 0, recordedMismatch: 0, eligible: 0, updated: 0, eligibleByCurrency: {} };
    for (const [id, { billed, original }] of [...purchases].sort(([a], [b]) => a.localeCompare(b))) {
      const [rows] = await db.execute(
        'SELECT id, externalTransactionId, amount, currency, originalAmount, originalCurrency FROM full_transactions_cache ' +
        'WHERE userId = ? AND externalTransactionId IN (?, ?) ORDER BY id' + (apply ? ' FOR UPDATE' : ''),
        [firebaseId, id, id + '_spouse'],
      );
      if (rows.length !== 1 || ![id, id + '_spouse'].includes(rows[0].externalTransactionId)) {
        metrics.unavailable++;
        continue;
      }
      const row = rows[0];
      if (Math.abs(Number(row.amount)) !== billed.amount || row.currency !== billed.currency) {
        metrics.billedMismatch++;
        continue;
      }
      if (row.originalAmount != null || row.originalCurrency != null) {
        if (row.originalAmount != null && Number(row.originalAmount) === original.amount &&
            row.originalCurrency === original.currency) metrics.alreadyRecorded++;
        else metrics.recordedMismatch++;
        continue;
      }
      metrics.eligible++;
      metrics.eligibleByCurrency[original.currency] = (metrics.eligibleByCurrency[original.currency] ?? 0) + 1;
      if (apply) {
        const [result] = await db.execute(
          'UPDATE full_transactions_cache SET originalAmount = ?, originalCurrency = ? ' +
          'WHERE id = ? AND userId = ? AND originalAmount IS NULL AND originalCurrency IS NULL',
          [original.amount, original.currency, row.id, firebaseId],
        );
        metrics.updated += result.affectedRows;
      }
    }
    if (apply) await db.commit();
    else await db.rollback();
    console.log(JSON.stringify({ database: expectedDatabase, mode: apply ? 'apply' : 'preview', ...metrics }));
  } catch (error) {
    await db.rollback();
    throw error;
  } finally {
    await db.end();
  }
}

run().catch(error => {
  console.error(error.code ?? (error.constructor === Error ? error.message : error.name));
  process.exitCode = 1;
});
