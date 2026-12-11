import { createPool } from 'mysql2/promise';
jest.mock('mysql2/promise', () => ({ createPool: jest.fn() }));
import {
  mysqlQuotaStore,
  runtimeQuotaStore,
  closeQuotaPool,
} from './quota-mysql';
describe('durable quota SQL protocol', () => {
  function fake(fail = false) {
    const query = jest.fn(async (sql: any) => {
      if (sql.sql.includes('FOR UPDATE')) return [[{ state_json: null }]];
      if (sql.sql.includes('now_ms')) return [[{ now_ms: 1234 }]];
      if (fail && sql.sql.startsWith('UPDATE')) throw new Error('write failed');
      return [{}];
    });
    const connection = {
      query,
      beginTransaction: jest.fn(),
      commit: jest.fn(),
      rollback: jest.fn().mockResolvedValue(undefined),
      release: jest.fn(),
    };
    return { connection, pool: { getConnection: async () => connection } };
  }
  it('locks a namespaced existing JSON capacity row, uses DB time and commits before releasing', async () => {
    const { connection, pool } = fake();
    const result = await mysqlQuotaStore(pool as any).update(
      'openai-v1:shared',
      (_old, now) => ({
        state: {
          version: 1,
          at: now,
          requests: 1,
          tokens: 2,
          images: 3,
          burst: 0,
          waiters: [],
        },
        result: now,
      }),
    );
    expect(result).toBe(1234);
    expect(connection.query.mock.calls.map((c) => c[0].sql)).toEqual([
      expect.stringContaining(
        'ON DUPLICATE KEY UPDATE capacity_key=capacity_key',
      ),
      expect.stringContaining('FOR UPDATE'),
      expect.stringContaining('NOW(3)'),
      expect.stringContaining('UPDATE document_ai_capacity'),
    ]);
    expect(connection.commit).toHaveBeenCalledTimes(1);
    expect(connection.release).toHaveBeenCalledTimes(1);
    expect(
      connection.query.mock.calls.every((c) => c[0].timeout === 5000),
    ).toBe(true);
  });
  it('rolls back reservation storage errors and releases the connection without calling a provider', async () => {
    const { connection, pool } = fake(true);
    await expect(
      mysqlQuotaStore(pool as any).update('openai-v1:shared', (_old, now) => ({
        state: {
          version: 1,
          at: now,
          requests: 1,
          tokens: 2,
          images: 3,
          burst: 0,
          waiters: [],
        },
        result: true,
      })),
    ).rejects.toThrow('write failed');
    expect(connection.rollback).toHaveBeenCalledTimes(1);
    expect(connection.commit).not.toHaveBeenCalled();
    expect(connection.release).toHaveBeenCalledTimes(1);
  });
});

it('creates a lazy bounded pool that keeps one warm connection and closes explicitly', async () => {
  const keys = ['DB_HOST', 'DB_PORT', 'DB_USERNAME', 'DB_DATABASE'],
    old = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const pool = { getConnection: jest.fn(), end: jest.fn(async () => {}) };
  Object.assign(process.env, {
    DB_HOST: 'test',
    DB_PORT: '3306',
    DB_USERNAME: 'test',
    DB_DATABASE: 'test',
  });
  (createPool as jest.Mock).mockReturnValue(pool);
  try {
    runtimeQuotaStore();
    runtimeQuotaStore();
    expect(createPool).toHaveBeenCalledTimes(1);
    expect(createPool).toHaveBeenCalledWith(
      expect.objectContaining({
        connectionLimit: 2,
        maxIdle: 1,
        idleTimeout: 30000,
        database: 'test',
      }),
    );
    expect(pool.getConnection).not.toHaveBeenCalled();
    await closeQuotaPool();
    expect(pool.end).toHaveBeenCalledTimes(1);
  } finally {
    for (const k of keys) {
      if (old[k] === undefined) delete process.env[k];
      else process.env[k] = old[k];
    }
  }
});
