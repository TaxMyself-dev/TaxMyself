import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { FullTransactionCache } from './full-transaction-cache.entity';

const logger = new Logger('AutomationActivity');
let lastWarning = 0;
// Activity is advisory. A missing migration must never abort an import or financial write.
async function optional<T>(db: DataSource, action: () => Promise<T>): Promise<T | undefined> {
  if (!db?.isInitialized) return;
  try { return await action(); }
  catch {
    if (Date.now() - lastWarning > 60000) {
      lastWarning = Date.now();
      logger.warn('ACTIVITY_STORE_UNAVAILABLE');
    }
  }
}

export async function recordImport(db: DataSource, owner: string,
  rows: Partial<FullTransactionCache>[], previous: ReadonlyMap<string, unknown>) {
  const groups = new Map<string, Map<string, boolean>>();
  for (const row of rows) {
    const key = row.externalTransactionId, business = row.businessNumber;
    if (!key || !business) continue;
    if (!groups.has(business)) groups.set(business, new Map());
    groups.get(business).set(key, !!row.classificationType);
  }
  for (const [business, ids] of groups) {
    const digest = (key: string | null) => createHash('sha256')
      .update(JSON.stringify([owner, business, key])).digest();
    await optional(db, () => db.transaction(async tx => {
      // The first observed import seeds a baseline, including after rollout.
      const baseline = await tx.query('INSERT IGNORE INTO automation_seen(fingerprint) VALUES (?)', [digest(null)]);
      let total = 0, rules = 0;
      for (const classified of [false, true]) {
        const hashes = [...ids].filter(([key, resolved]) => !previous.has(key) && resolved === classified)
          .map(([key]) => digest(key));
        for (let i = 0; i < hashes.length; i += 500) {
          const chunk = hashes.slice(i, i + 500);
          const result = await tx.query('INSERT IGNORE INTO automation_seen(fingerprint) VALUES ' +
            chunk.map(() => '(?)').join(','), chunk);
          total += result.affectedRows;
          if (classified) rules += result.affectedRows;
        }
      }
      if (!baseline.affectedRows && total) await tx.query(
        "INSERT INTO automation_activity(owner_uid,business_number,kind,total,completed,state) VALUES (?,?,'import',?,?,'done')",
        [owner, business, total, rules]);
    }));
  }
}

export async function beginActivity(db: DataSource, owner: string, business: string,
  kind: 'match' | 'classify', total: number) {
  const row = await optional(db, () => db.query(
    "INSERT INTO automation_activity(owner_uid,business_number,kind,total,state) VALUES (?,?,?,?,'running')",
    [owner, business, kind, total]));
  return async (completed: number, failed = false) => {
    if (!row?.insertId) return;
    await optional(db, () => db.query(
      'UPDATE automation_activity SET state=?,completed=?,changed=NOW(3) WHERE owner_uid=? AND id=?',
      [failed ? 'failed' : 'done', completed, owner, row.insertId]));
  };
}

export async function recentActivity(db: DataSource, owner: string) {
  return await optional(db, () => db.query(
    `SELECT id,business_number AS business,kind,total,completed,state
       FROM automation_activity WHERE owner_uid=? AND
       ((state='running' AND changed>NOW(3)-INTERVAL 5 MINUTE)
       OR (state<>'running' AND changed>NOW(3)-INTERVAL 90 SECOND))
       ORDER BY id DESC LIMIT 200`, [owner])) ?? [];
}


export async function clearOldActivity(db: DataSource) {
  await optional(db, () => db.query('DELETE FROM automation_activity WHERE changed<NOW()-INTERVAL 1 DAY'));
}
