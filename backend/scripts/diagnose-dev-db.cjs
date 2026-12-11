/* Read-only, bounded development diagnostic. Never boots Nest or retries SQL writes. */
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
const env = require('dotenv').parse(fs.readFileSync(path.join(__dirname, '../.env')));
if (env.DB_DATABASE !== 'keepintax-dev') throw new Error('Refusing non-development database');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function main() {
  let failures = 0;
  for (let attempt = 1; attempt <= 3; attempt++) {
    let connection;
    let phase = 'connect';
    const started = Date.now();
    try {
      connection = await mysql.createConnection({
        host: env.DB_HOST, port: Number(env.DB_PORT || 3306),
        user: env.DB_USERNAME, password: env.DB_PASSWORD, database: env.DB_DATABASE,
        connectTimeout: 8000,
      });
      phase = 'read';
      for (let sample = 1; sample <= 3; sample++) {
        const [rows] = await connection.query({ sql: 'SELECT DATABASE() AS db, 1 AS ok', timeout: 5000 });
        if (rows[0].db !== 'keepintax-dev' || rows[0].ok !== 1) throw new Error('Scope mismatch');
        console.log(JSON.stringify({ attempt, sample, result: 'OK', elapsedMs: Date.now() - started }));
        if (sample < 3) await delay(1500);
      }
    } catch (error) {
      failures++;
      // Do not print server messages, credentials, hostnames or raw errors.
      console.log(JSON.stringify({ attempt, phase, code: error.code || 'CHECK_FAILED', elapsedMs: Date.now() - started }));
    } finally {
      if (connection) connection.destroy();
    }
    if (attempt < 3) await delay(500);
  }
  console.log(JSON.stringify({ attempts: 3, failures, stable: failures === 0 }));
  process.exitCode = failures ? 1 : 0;
}
main().catch(() => { console.error('Diagnostic failed'); process.exitCode = 1; });
