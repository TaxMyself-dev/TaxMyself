/* Explicit additive development migration. Does not initialize Nest or TypeORM. */
const fs = require('node:fs');
const path = require('node:path');
const TABLES = ['support_cases', 'support_events', 'support_outbox', 'support_otp_challenges'];
function assertDevelopmentTarget(env, args) {
  if (!args.includes('--apply-dev') || env.DB_DATABASE !== 'keepintax-dev' ||
      env.NODE_ENV === 'production' || args.includes('--production')) {
    throw new Error('Support schema is authorized only with --apply-dev and DB_DATABASE=keepintax-dev outside production');
  }
}
async function migrate(env, args) {
  assertDevelopmentTarget(env, args); // BEFORE importing a driver or making a connection.
  const mysql = require('mysql2/promise');
  const db = await mysql.createConnection({ host: env.DB_HOST, port: Number(env.DB_PORT || 3306),
    user: env.DB_USERNAME, password: env.DB_PASSWORD, database: env.DB_DATABASE,
    multipleStatements: false, timezone: 'Z' });
  try {
    const [[target]] = await db.query('SELECT DATABASE() AS db');
    if (target.db !== 'keepintax-dev') throw new Error('Unexpected database');
    const sql = fs.readFileSync(path.join(__dirname, 'migrations/2026-10-28_support.sql'), 'utf8')
      .replace(/^--.*$/gm, '').replace(/^\uFEFF/, '');
    const statements = sql.split(';').map(s => s.trim()).filter(Boolean);
    if (statements.length !== 4 || statements.some(s => !/^CREATE TABLE IF NOT EXISTS support_/.test(s))) {
      throw new Error('Unexpected migration content');
    }
    for (const statement of statements) await db.query(statement);
    for (let i = 0; i < TABLES.length; i++) {
      const expected = [...statements[i].matchAll(/^  ([a-z_]+) (?:CHAR|VARCHAR|TINYINT|INT|JSON|DATETIME)/gm)].map(m => m[1]).sort();
      const [columns] = await db.query('SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?', [TABLES[i]]);
      if (JSON.stringify(columns.map(c => c.COLUMN_NAME).sort()) !== JSON.stringify(expected)) throw new Error('Schema drift: ' + TABLES[i]);
      const [[engine]] = await db.query('SELECT ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?', [TABLES[i]]);
      if (engine.ENGINE !== 'InnoDB') throw new Error('Transactional engine required');
    }
    console.log('Verified four support tables in keepintax-dev. No application boot, sends or production changes.');
  } finally { await db.end(); }
}
if (require.main === module) {
  require('dotenv').config({ path: path.join(__dirname, '../.env') });
  migrate(process.env, process.argv.slice(2)).catch(e => {
    console.error('Support schema migration failed:', e.code || e.message);
    process.exitCode = 1;
  });
}
module.exports = { assertDevelopmentTarget, migrate };
