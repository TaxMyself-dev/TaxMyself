'use strict';
const { join } = require('node:path');
const { readFileSync } = require('node:fs');
async function main() {
  require('dotenv').config({ path: join(__dirname, '../.env'), quiet: true });
  const [databaseArg, mode] = process.argv.slice(2);
  if (process.argv.length !== 4 || databaseArg !== '--database=keepintax-dev' ||
      process.env.DB_DATABASE !== 'keepintax-dev' || !['--check', '--apply'].includes(mode)) {
    throw new Error('TRANSACTION_SCHEMA_TARGET_NOT_APPROVED');
  }
  const drops = ['merchantNameSnapshot', 'transactionDateSnapshot', 'amountSnapshot', 'currencySnapshot', 'ilsAmountSnapshot'];
  const expected = ['ALTER TABLE slim_transactions ADD COLUMN isRejected tinyint NOT NULL DEFAULT 0',
    ...drops.map(column => `ALTER TABLE slim_transactions DROP COLUMN ${column}`)];
  const sql = readFileSync(join(__dirname, '../../docs/features/transaction-rejection-and-cache-only.sql'), 'utf8');
  const statements = sql.replace(/^\s*--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean);
  if (JSON.stringify(statements) !== JSON.stringify(expected)) throw new Error('TRANSACTION_SCHEMA_STATEMENT_MISMATCH');
  const conn = await require('mysql2/promise').createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD,
    database: 'keepintax-dev', multipleStatements: false, connectTimeout: 10000,
  });
  try {
    const [identity] = await conn.query('SELECT DATABASE() AS db');
    if (identity[0].db !== 'keepintax-dev') throw new Error('TRANSACTION_SCHEMA_DATABASE_MISMATCH');
    const read = () => conn.query('SELECT COLUMN_NAME, DATA_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM information_schema.columns WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?', ['slim_transactions']);
    let [columns] = await read();
    const has = name => columns.some(c => c.COLUMN_NAME === name);
    if (mode === '--apply') {
      if (!has('isRejected')) await conn.query(statements[0]);
      for (const [i, column] of drops.entries()) if (has(column)) await conn.query(statements[i + 1]);
      [columns] = await read();
    }
    const flag = columns.find(c => c.COLUMN_NAME === 'isRejected');
    const ready = !!flag && flag.DATA_TYPE === 'tinyint' && flag.IS_NULLABLE === 'NO' && String(flag.COLUMN_DEFAULT) === '0' && !drops.some(has);
    console.log(JSON.stringify({ database: identity[0].db, mode, ready, remainingSnapshots: drops.filter(has) }));
    if (!ready) process.exitCode = 2;
  } finally { await conn.end(); }
}
main().catch(error => { console.error(error.code || error.message || 'TRANSACTION_SCHEMA_FAILED'); process.exitCode = 1; });
