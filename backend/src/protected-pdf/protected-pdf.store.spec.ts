import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { ProtectedPdfStore } from './protected-pdf.store';

describe('ProtectedPdfStore safe diagnostics', () => {
  let log: jest.SpyInstance;
  beforeEach(() => { log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined); });
  afterEach(() => jest.restoreAllMocks());

  it.each([
    { driverError: { code: 'ER_BAD_FIELD_ERROR', errno: 1054, sqlState: '42S22', sqlMessage: 'private file.pdf' } },
    { code: 'ECONNRESET', errno: -4077, sql: 'private SQL', stack: 'private stack' },
  ])('logs driver identifiers and a stable query fingerprint without private payloads', async failure => {
    const query = jest.fn().mockRejectedValue(failure);
    const store = new ProtectedPdfStore({ query } as any);
    const sql = 'SELECT * FROM protected_documents WHERE firebase_id=?';
    const result = await store.query(sql, ['private-owner']).catch(error => error);
    expect(result).toBeInstanceOf(ServiceUnavailableException);
    expect(result.getResponse()).toEqual({
      code: 'PROTECTED_STORE_UNAVAILABLE', message: 'Protected document storage is unavailable',
    });
    const driver = 'driverError' in failure ? failure.driverError : failure;
    expect(log).toHaveBeenCalledWith(expect.objectContaining({
      event: 'protected_store_query_failed', driverCode: driver.code, errno: driver.errno,
      queryId: createHash('sha256').update(sql).digest('hex').slice(0, 12),
    }));
    const output = JSON.stringify(log.mock.calls);
    expect(output).not.toMatch(/private|SELECT|firebase_id|sqlMessage|stack/);
  });

  it.each([null, 'private failure', { code: 'private owner@example.com', sqlState: 'private state' }])(
    'handles unknown failures without logging arbitrary values: %j', async failure => {
      const store = new ProtectedPdfStore({ query: jest.fn().mockRejectedValue(failure) } as any);
      await expect(store.query('SELECT 1')).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(log).toHaveBeenCalledWith(expect.objectContaining({ driverCode: 'UNKNOWN' }));
      expect(JSON.stringify(log.mock.calls)).not.toContain('private');
    },
  );

  it('uses the supplied transaction manager and does not log successful reads', async () => {
    const query = jest.fn();
    const manager = { query: jest.fn().mockResolvedValue([{ id: 1 }]) };
    const store = new ProtectedPdfStore({ query } as any);
    await expect(store.query('SELECT id FROM protected_documents WHERE id=?', [1], manager as any))
      .resolves.toEqual([{ id: 1 }]);
    expect(query).not.toHaveBeenCalled();
    expect(manager.query).toHaveBeenCalledWith('SELECT id FROM protected_documents WHERE id=?', [1]);
    expect(log).not.toHaveBeenCalled();
  });
});
