'use strict';
const { join } = require('node:path');
const { readFileSync } = require('node:fs');
async function main() {
  require('dotenv').config({ path: join(__dirname, '../.env'), quiet: true });
  const [databaseArg, mode] = process.argv.slice(2);
  if (process.argv.length !== 4 || databaseArg !== '--database=keepintax-dev' ||
      process.env.DB_DATABASE !== 'keepintax-dev' || !['--check', '--apply'].includes(mode)) {
    throw new Error('PHYSICAL_DOCUMENT_SCHEMA_TARGET_NOT_APPROVED');
  }
  const sql = readFileSync(join(__dirname, '../../docs/features/physical-document-declaration.sql'), 'utf8');
  const statements = sql.replace(/^\s*--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean);
  const targets = [['slim_transactions', 'hasPhysicalDocument'], ['expense', 'hasPhysicalDocumentSnapshot']];
  if (statements.length !== targets.length || statements.some((s, i) =>
      s !== `ALTER TABLE ${targets[i][0]} ADD COLUMN ${targets[i][1]} tinyint NOT NULL DEFAULT 0`)) {
    throw new Error('PHYSICAL_DOCUMENT_SCHEMA_STATEMENT_MISMATCH');
  }
  const conn = await require('mysql2/promise').createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD,
    database: 'keepintax-dev', multipleStatements: false, connectTimeout: 10000,
  });
  try {
    const [identity] = await conn.query('SELECT DATABASE() AS db');
    if (identity[0].db !== 'keepintax-dev') throw new Error('PHYSICAL_DOCUMENT_SCHEMA_DATABASE_MISMATCH');
    const missing = [];
    for (const [i, [table, column]] of targets.entries()) {
      const read = () => conn.query('SELECT DATA_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM information_schema.columns WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?', [table, column]);
      let [rows] = await read();
      if (!rows.length && mode === '--apply') { await conn.query(statements[i]); [rows] = await read(); }
      if (!rows.length) missing.push(`${table}.${column}`);
      else if (rows[0].DATA_TYPE !== 'tinyint' || rows[0].IS_NULLABLE !== 'NO' || String(rows[0].COLUMN_DEFAULT) !== '0') {
        throw new Error('PHYSICAL_DOCUMENT_SCHEMA_COLUMN_MISMATCH');
      }
    }
    console.log(JSON.stringify({ database: identity[0].db, mode, missing }));
    if (missing.length) process.exitCode = 2;
  } finally { await conn.end(); }
}
main().catch(error => { console.error(error.code || 'PHYSICAL_DOCUMENT_SCHEMA_FAILED'); process.exitCode = 1; });
