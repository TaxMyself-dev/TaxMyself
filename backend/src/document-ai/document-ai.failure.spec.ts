import { documentAiFailure } from './document-ai.failure';
it('retains safe nested SQL/HTTP diagnostics without raw data', () => {
  const cause = Object.assign(Error('private SQL and token'), {
    code: 'ER_LOCK_DEADLOCK',
    errno: 1213,
    sqlState: '40001',
    sql: 'private',
    parameters: ['secret'],
  });
  const error = Object.assign(Error('private response'), {
    cause,
    response: { status: 503, data: 'secret body' },
  });
  const result = documentAiFailure(error);
  expect(result).toMatchObject([
    { httpStatus: 503 },
    { code: 'ER_LOCK_DEADLOCK', errno: 1213, sqlState: '40001' },
  ]);
  expect(JSON.stringify(result)).not.toMatch(/private|secret|token|body/);
});
it('bounds cyclic chains and rejects unsafe codes', () => {
  const e: any = { code: 'https://private?token=secret' };
  e.cause = e;
  expect(documentAiFailure(e)).toHaveLength(1);
  expect(JSON.stringify(documentAiFailure(e))).not.toMatch(/private|secret/);
});
