'use strict';
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');

async function run() {
  require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });
  const env = process.env;
  if (
    env.DB_DATABASE !== 'keepintax-dev' ||
    env.DB_HOST !== '34.165.27.179' ||
    env.NODE_ENV === 'production' ||
    !['--check', '--apply'].includes(process.argv[2])
  )
    throw new Error('development target not verified');
  const ddl = fs
    .readFileSync(path.join(__dirname, '../../docs/redesign/cutover.sql'), 'utf8')
    .split('-- HOME BETA BEGIN')[1]
    .split('-- HOME BETA END')[0]
    .trim()
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  const expected = {
    home_beta_management: 'owner_uid,business_id,management,updated_at',
    home_beta_estimate_rule: 'owner_uid,business_id,period_key,target,vat_percent,tax_percent,updated_at',
    home_beta_item_override: 'owner_uid,business_number,item_type,item_id,category_name,sub_name,vat_percent,tax_percent,updated_at',
    home_beta_delivery: 'owner_uid,business_id,period_key,snapshot_hash,confirmed_at',
  };
  if (
    ddl.length !== Object.keys(expected).length ||
    !ddl.every(
      (sql, i) =>
        sql.startsWith('CREATE TABLE IF NOT EXISTS ' + Object.keys(expected)[i] + ' (') &&
        sql.endsWith(') ENGINE=InnoDB'),
    )
  )
    throw new Error('unexpected DDL');
  const db = await mysql.createConnection({
    host: env.DB_HOST,
    database: 'keepintax-dev',
    port: Number(env.DB_PORT || 3306),
    user: env.DB_USERNAME,
    password: env.DB_PASSWORD,
    multipleStatements: false,
    connectTimeout: 8000,
  });
  try {
    const [[row]] = await db.query('SELECT DATABASE() AS db');
    if (row.db !== 'keepintax-dev') throw new Error('wrong database');
    for (const [i, name] of Object.keys(expected).entries()) {
      if (process.argv[2] === '--apply') await db.query(ddl[i]);
      const [columns] = await db.execute(
        'SELECT COLUMN_NAME FROM information_schema.columns WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY ORDINAL_POSITION',
        [name],
      );
      if (columns.map((c) => c.COLUMN_NAME).join(',') !== expected[name])
        throw new Error('unexpected columns');
      console.log(row.db, name, 'verified');
    }
  } finally {
    await db.end();
  }
}
run().catch((e) => {
  console.error(e.code || 'HOME_BETA_SCHEMA_NOT_VERIFIED');
  process.exitCode = 1;
});
