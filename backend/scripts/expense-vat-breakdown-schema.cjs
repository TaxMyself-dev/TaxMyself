'use strict';
const { join } = require('node:path');
async function main() {
  require('dotenv').config({ path: join(__dirname, '../.env'), quiet: true });
  if (process.argv[2] !== '--apply' || process.env.DB_DATABASE !== 'keepintax-dev') throw new Error('DEV_TARGET_REQUIRED');
  const connection = await require('mysql2/promise').createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD,
    database: 'keepintax-dev', connectTimeout: 10000,
  });
  try {
    const [[identity]] = await connection.query('SELECT DATABASE() AS db');
    if (identity.db !== 'keepintax-dev') throw new Error('DEV_TARGET_REQUIRED');
    const targets = [['extracted_document', 'vatTaxableBase'], ['extracted_document', 'vatExemptAmount'],
      ['expense', 'documentVatAmount'], ['expense', 'vatTaxableBase'], ['expense', 'vatExemptAmount']];
    for (const [table, column] of targets) {
      const read = () => connection.query('SELECT COLUMN_TYPE,IS_NULLABLE FROM information_schema.columns WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?', [table, column]);
      let [rows] = await read();
      if (!rows.length) {
        await connection.query(`ALTER TABLE ${table} ADD COLUMN ${column} decimal(12,2) NULL DEFAULT NULL`);
        [rows] = await read();
      }
      if (rows[0]?.COLUMN_TYPE !== 'decimal(12,2)' || rows[0]?.IS_NULLABLE !== 'YES') throw new Error('SCHEMA_MISMATCH');
    }
    console.log(JSON.stringify({database: identity.db, verifiedColumns: targets.length, historicalRowsChanged: false}));
  } finally { await connection.end(); }
}
main().catch(error => { console.error(error.code || error.message); process.exitCode = 1; });
