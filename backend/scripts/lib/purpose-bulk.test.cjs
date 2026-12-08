'use strict';
const { test } = require('node:test'),
  assert = require('node:assert/strict');
const { schemaFor, validateBatch } = require('./purpose-bulk.cjs');
test('batch contract requires complete unique row set and forbids foreign rows', () => {
  assert.throws(
    () =>
      validateBatch({ results: [{ id: 1 }, { id: 1 }] }, [
        { id: 1 },
        { id: 2 },
      ]),
    /ROW_SET/,
  );
  assert.throws(
    () => validateBatch({ results: [{ id: 9 }] }, [{ id: 1 }]),
    /FOREIGN/,
  );
  const schema = schemaFor({ resources: [], activities: [] }, [1, 2]);
  assert.equal(schema.properties.results.minItems, 2);
  assert.equal(schema.properties.results.maxItems, 2);
  assert.deepEqual(schema.properties.results.items.properties.id.enum, [1, 2]);
});
test('row evidence cannot borrow transaction text from a neighbor', () => {
  const input = {
    sources: [{ id: 'transaction', text: 'Own merchant' }],
    amount: -10,
    currency: 'ILS',
    activityMap: { resources: [], activities: [] },
  };
  assert.throws(
    () =>
      validateBatch(
        {
          results: [
            {
              id: 1,
              decision: {
                purpose: 'private',
                reason: 'Private purpose',
                question: null,
                missingInformation: [],
                evidence: [
                  { sourceId: 'transaction', quote: 'Neighbor merchant' },
                ],
                connection: {
                  supplierKind: 'retail',
                  supplierKnowledge: 'unknown',
                  resourceLinks: [],
                  accountInfluence: 'none',
                  decisiveInformation: 'none',
                },
              },
            },
          ],
        },
        [{ id: 1, input }],
      ),
    /EVIDENCE/,
  );
});
test('keeps returned row identity while validating each decision against its own sources', () => {
  const input = {
    sources: [{ id: 'transaction', text: 'Own merchant' }],
    amount: -10,
    currency: 'ILS',
    activityMap: { resources: [], activities: [] },
  };
  const decision = {
    purpose: 'private',
    reason: 'No business context',
    question: null,
    missingInformation: [],
    evidence: [{ sourceId: 'transaction', quote: 'Own merchant' }],
    connection: {
      supplierKind: 'retail',
      supplierKnowledge: 'unknown',
      resourceLinks: [],
      accountInfluence: 'private',
      decisiveInformation: 'No business context',
    },
  };
  const result = validateBatch(
    {
      results: [
        { id: 2, decision },
        { id: 1, decision },
      ],
    },
    [
      { id: 1, input },
      { id: 2, input },
    ],
  );
  assert.deepEqual(
    result.map((r) => r.id),
    [2, 1],
  );
  assert.equal(result[0].decision.purpose, 'private');
});
const { runLoad } = require('./purpose-bulk.cjs');
test('synthetic load is bounded to three requests and preserves 108 unique row identities', async () => {
  const snapshot = { profile: [], businessNumber: '999410012' };
  const entries = Array.from({ length: 18 }, (_, id) => ({
    id,
    input: {
      activityMap: { resources: [], activities: [] },
      sources: [],
      amount: -10,
      currency: 'ILS',
    },
  }));
  const baseline = {
    applicationStateUnchanged: true,
    snapshots: { exempt: snapshot },
    bulk: {
      inputs: [{ demo: 'exempt', entries }],
      jobs: [
        {
          demo: 'exempt',
          stage: 'group:18',
          result: entries.map((e) => ({
            id: e.id,
            decision: { purpose: 'private' },
          })),
        },
      ],
    },
  };
  let active = 0,
    peak = 0;
  const ids = [];
  const model = {
    structured: async (input, live, _owner, settings) => {
      active++;
      peak = Math.max(peak, active);
      await live();
      await new Promise((r) => setImmediate(r));
      active--;
      assert.equal(settings.operation, 'purpose_batch_diagnostic');
      ids.push(...input.transactions.map((t) => t.id));
      return input.transactions.map((t) => ({
        id: t.id,
        decision: { purpose: 'private' },
      }));
    },
  };
  const report = {};
  await runLoad({
    keys: ['exempt'],
    snapshots: { exempt: snapshot },
    users: { exempt: { firebaseId: 'u', actorFirebaseId: 'u' } },
    service: { read: async () => snapshot },
    model,
    report,
    baseline,
    checkpoint: () => {},
  });
  assert.equal(peak, 3);
  assert.equal(new Set(ids).size, 108);
  assert.equal(report.load.owners[0].validatedRows, 108);
  assert.equal(report.load.owners[0].disagreements, 0);
});
test('load rejects changed snapshots before provider work', async () => {
  await assert.rejects(
    () =>
      runLoad({
        keys: ['exempt'],
        snapshots: { exempt: { changed: true } },
        users: {},
        service: {},
        model: {},
        report: {},
        checkpoint: () => {},
        baseline: {
          applicationStateUnchanged: true,
          snapshots: { exempt: {} },
          bulk: {},
        },
      }),
    /SNAPSHOT_CHANGED/,
  );
});
test('load stops future waves after a provider failure without retrying in-flight work', async () => {
  const snapshot = { profile: [], businessNumber: '999410012' },
    entries = Array.from({ length: 18 }, (_, id) => ({
      id,
      input: {
        activityMap: { resources: [], activities: [] },
        sources: [],
        amount: -1,
        currency: 'ILS',
      },
    }));
  const baseline = {
    applicationStateUnchanged: true,
    snapshots: { exempt: snapshot },
    bulk: {
      inputs: [{ demo: 'exempt', entries }],
      jobs: [
        {
          demo: 'exempt',
          stage: 'group:18',
          result: entries.map((e) => ({
            id: e.id,
            decision: { purpose: 'private' },
          })),
        },
      ],
    },
  };
  let calls = 0;
  const report = {};
  await runLoad({
    keys: ['exempt'],
    snapshots: { exempt: snapshot },
    users: { exempt: { firebaseId: 'u' } },
    service: { read: async () => snapshot },
    model: {
      structured: async () => {
        calls++;
        throw Error('PROVIDER_FAILED');
      },
    },
    report,
    baseline,
    checkpoint: () => {},
  });
  assert.equal(calls, 3);
  assert.equal(report.load.jobs.length, 3);
  assert.equal(report.load.owners[0].incomplete, true);
});

test('category-aware bulk schema includes only the supplied catalog IDs', () => {
  const schema = schemaFor(
    { resources: [], activities: [] },
    [1],
    [{ subCategoryId: 40 }],
  );
  assert.ok(
    schema.properties.results.items.properties.decision.required.includes(
      'classification',
    ),
  );
  assert.deepEqual(
    schema.properties.results.items.properties.decision.properties
      .classification.properties.subCategoryId.anyOf[0].enum,
    [40],
  );
});
