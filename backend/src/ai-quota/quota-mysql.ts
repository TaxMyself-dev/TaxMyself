import { timed } from '../shared/performance-probe';
import type { Pool } from 'mysql2/promise';
import { createPool } from 'mysql2/promise';
import { required, positive } from './ai-config';
import type { QuotaStore, QuotaState } from './openai-quota';

/** Existing JSON capacity table, separate namespaced rows; no job data is migrated. */
export function mysqlQuotaStore(pool: Pool): QuotaStore {
  return {
    update: async (key, work) => {
      const connection = await timed('quota.connection', () =>
        pool.getConnection(),
      );
      try {
        await connection.beginTransaction();
        await connection.query(
          {
            // Acquire an exclusive row lock directly; INSERT IGNORE can deadlock on lock upgrades.
            sql: 'INSERT INTO document_ai_capacity (capacity_key,state_json) VALUES (?,NULL) ON DUPLICATE KEY UPDATE capacity_key=capacity_key',
            timeout: 5000,
          },
          [key],
        );
        const [rows]: any = await connection.query(
          {
            sql: 'SELECT state_json FROM document_ai_capacity WHERE capacity_key=? FOR UPDATE',
            timeout: 5000,
          },
          [key],
        );
        const [clock]: any = await connection.query({
          sql: 'SELECT ROUND(UNIX_TIMESTAMP(NOW(3))*1000) AS now_ms',
          timeout: 5000,
        });
        const raw = rows[0].state_json;
        const old: QuotaState | null = raw
          ? typeof raw === 'string'
            ? JSON.parse(raw)
            : raw
          : null;
        const { state, result } = work(old, Number(clock[0].now_ms));
        await connection.query(
          {
            sql: 'UPDATE document_ai_capacity SET state_json=? WHERE capacity_key=?',
            timeout: 5000,
          },
          [JSON.stringify(state), key],
        );
        await connection.commit();
        return result;
      } catch (error) {
        await connection.rollback().catch(() => undefined);
        throw error;
      } finally {
        connection.release();
      }
    },
  };
}
let pool: Pool | undefined;
export function runtimeQuotaStore(): QuotaStore {
  // Intentionally DB_* (not AGENT_DB_*): all consumers/replicas must use the SAME quota database.
  // Lazy: importing an agent bundle or an offline test never connects.
  if (!pool)
    pool = createPool({
      host: required('DB_HOST'),
      port: positive('DB_PORT'),
      user: required('DB_USERNAME'),
      password: process.env.DB_PASSWORD,
      database: required('DB_DATABASE'),
      connectionLimit: 2,
      // Keep one warm connection across provider latency; capacity stays bounded at two.
      maxIdle: 1,
      idleTimeout: 30000,
      timezone: 'Z',
      connectTimeout: 5000,
    });
  return mysqlQuotaStore(pool);
}
export async function closeQuotaPool(): Promise<void> {
  const current = pool;
  pool = undefined;
  await current?.end();
}
