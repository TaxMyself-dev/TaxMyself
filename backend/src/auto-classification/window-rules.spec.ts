import { loadWindowRules, windowRuleKey } from './window-rules';
import { TransactionProcessingService } from '../transactions/transaction-processing.service';

const rule = (id: number, extra: any = {}) => ({
  id,
  userId: 'owner',
  billId: 2,
  transactionName: 'SHOP',
  updatedAt: new Date('2026-01-01'),
  commentPattern: null,
  commentMatchType: 'equals',
  minAbsSum: null,
  maxAbsSum: null,
  startDate: null,
  endDate: null,
  ...extra,
});
const scope = (billId = 2, merchantName = 'SHOP') => ({ billId, merchantName });
const fixture = (membership: any[], entities: any[]) => {
  const find = jest.fn(async (_options: any) => entities);
  const db = {
    query: jest.fn(async (_sql: string, _params: unknown[]) => membership),
    getRepository: jest.fn(() => ({ find })),
  };
  return { db, find };
};

it('uses SQL memberships, deduplicates scopes/IDs and preserves entity values and membership order', async () => {
  const a = rule(1),
    lower = rule(2, { transactionName: 'shop' }),
    other = rule(3, { billId: 8 });
  const f = fixture(
    [
      { requestIndex: 0, ruleId: 2 },
      { requestIndex: 0, ruleId: 1 },
      { requestIndex: 1, ruleId: 2 },
      { requestIndex: 1, ruleId: 1 },
      { requestIndex: 2, ruleId: 3 },
    ],
    [a, other, lower],
  );
  const result = await loadWindowRules(f.db as any, 'owner', [
    scope(),
    scope(2, 'shop'),
    scope(8),
    scope(),
  ]);
  expect(f.db.query).toHaveBeenCalledTimes(1);
  expect(f.find).toHaveBeenCalledTimes(1);
  expect(f.db.query.mock.calls[0][1]).toEqual([
    'owner',
    2,
    'SHOP',
    'owner',
    2,
    'shop',
    'owner',
    8,
    'SHOP',
  ]);
  expect(result.get(windowRuleKey(scope()))).toEqual([lower, a]);
  expect(result.get(windowRuleKey(scope(2, 'shop')))).toEqual([lower, a]);
  expect(result.get(windowRuleKey(scope(8)))).toEqual([other]);
  expect(result.get(windowRuleKey(scope()))[1]).toBe(a);
  expect(f.find.mock.calls[0][0].where.userId).toBe('owner');
  expect(f.find.mock.calls[0][0].where.id.value).toEqual([2, 1, 3]);
  const sql = f.db.query.mock.calls[0][0];
  expect(sql.match(/LIMIT 1001/g)).toHaveLength(3);
  expect(
    sql.match(/WHERE userId=\? AND billId=\? AND transactionName=\?/g),
  ).toHaveLength(3);
  expect(sql).not.toContain('SHOP');
});

it('returns identical selected rules for exact merchant/account, note, amount, dates and precedence', async () => {
  const original = [
    rule(1),
    rule(2, { transactionName: 'shop' }),
    rule(3, {
      commentPattern: 'client',
      commentMatchType: 'contains',
      updatedAt: new Date('2026-02-01'),
    }),
    rule(4, {
      minAbsSum: 100,
      maxAbsSum: 200,
      updatedAt: new Date('2026-03-01'),
    }),
    rule(5, {
      startDate: new Date('2026-06-01'),
      endDate: new Date('2026-06-30'),
      updatedAt: new Date('2026-04-01'),
    }),
  ];
  const f = fixture(
    original.map((r) => ({ requestIndex: 0, ruleId: r.id })),
    [...original].reverse(),
  );
  const loaded = (await loadWindowRules(f.db as any, 'owner', [scope()])).get(
    windowRuleKey(scope()),
  );
  const processing = Object.create(TransactionProcessingService.prototype);
  for (const changes of [
    {},
    { note: 'client reference' },
    { amount: -150 },
    { transactionDate: '2026-06-15' },
    { billId: 8 },
    { merchantName: 'shop' },
    { amount: -150, note: 'client reference' },
  ]) {
    const tx = {
      billId: 2,
      merchantName: 'SHOP',
      amount: -50,
      note: '',
      transactionDate: '2026-05-01',
      ...changes,
    };
    expect(processing.automaticRule(tx, loaded)?.id).toBe(
      processing.automaticRule(tx, original)?.id,
    );
  }
});

it('chunks 25 scopes into bounded 24+1 memberships with no shared truncation or omitted scopes', async () => {
  const rows = Array.from({ length: 25 }, (_, i) => scope(i + 1));
  const entities = rows.map((r) => rule(r.billId, { billId: r.billId }));
  const find = jest.fn(async (options) =>
    options.where.id.value.map((id) => entities.find((r) => r.id === id)),
  );
  const query = jest.fn(async (_sql, params) =>
    Array.from({ length: params.length / 3 }, (_, i) => ({
      requestIndex: i,
      ruleId: params[i * 3 + 1],
    })),
  );
  const result = await loadWindowRules(
    { query, getRepository: () => ({ find }) } as any,
    'owner',
    rows,
  );
  expect(query).toHaveBeenCalledTimes(2);
  expect(find).toHaveBeenCalledTimes(2);
  expect(
    query.mock.calls.map(([sql]) => sql.match(/LIMIT 1001/g).length),
  ).toEqual([24, 1]);
  expect(result.size).toBe(25);
  rows.forEach((r) =>
    expect(result.get(windowRuleKey(r))).toEqual([entities[r.billId - 1]]),
  );
});

it('keeps the 1001 sentinel per scope, including an overflowing scope next to a normal one', async () => {
  const entities = Array.from({ length: 1002 }, (_, i) => rule(i + 1));
  const f = fixture(
    entities.map((r, i) => ({ requestIndex: i < 1001 ? 0 : 1, ruleId: r.id })),
    entities,
  );
  const result = await loadWindowRules(f.db as any, 'owner', [
    scope(),
    scope(8),
  ]);
  expect(result.get(windowRuleKey(scope()))).toHaveLength(1001);
  expect(result.get(windowRuleKey(scope(8)))).toHaveLength(1);
});

it('skips hydration for empty memberships and does not issue a query for an empty window', async () => {
  const f = fixture([], []);
  expect((await loadWindowRules(f.db as any, 'owner', [])).size).toBe(0);
  expect(f.db.query).not.toHaveBeenCalled();
  expect(
    (await loadWindowRules(f.db as any, 'owner', [scope()])).get(
      windowRuleKey(scope()),
    ),
  ).toEqual([]);
  expect(f.find).not.toHaveBeenCalled();
  await expect(
    loadWindowRules(f.db as any, 'owner', Array(301).fill(scope())),
  ).rejects.toThrow('RULE_WINDOW_TOO_LARGE');
});

it('fails closed when a rule disappears or hydration returns another owner', async () => {
  const missing = fixture([{ requestIndex: 0, ruleId: 1 }], []);
  await expect(
    loadWindowRules(missing.db as any, 'owner', [scope()]),
  ).rejects.toThrow('RULES_CHANGED');
  const foreign = fixture(
    [{ requestIndex: 0, ruleId: 1 }],
    [rule(1, { userId: 'other' })],
  );
  await expect(
    loadWindowRules(foreign.db as any, 'owner', [scope()]),
  ).rejects.toThrow('RULES_CHANGED');
});

it('retains the existing nullable-account query behavior without an unscoped owner lookup', async () => {
  const f = fixture([], []);
  await loadWindowRules(f.db as any, 'owner', [scope(null)]);
  expect(f.db.query.mock.calls[0][1]).toEqual(['owner', 'SHOP']);
  expect(f.db.query.mock.calls[0][0]).toContain(
    'WHERE userId=? AND transactionName=? LIMIT 1001',
  );
});
