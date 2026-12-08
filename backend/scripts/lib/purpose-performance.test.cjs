'use strict';
const { test } = require('node:test'),
  assert = require('node:assert/strict');
const { runPerformance } = require('./purpose-performance.cjs');
const clone = (x) => JSON.parse(JSON.stringify(x));
function fixture(baseline) {
  const snapshot = {
    businessNumber: '999410012',
    profileSnapshotId: 'profile',
    profile: [{ id: 'profile:activity', text: 'עריכה' }],
    rows: [19, 14, 7].map((i) => ({
      id: i,
      externalId: `onboarding-exempt-payment-${i}`,
      snapshotId: 'row' + i,
      merchant: 'merchant' + i,
    })),
  };
  const calls = { maps: 0, decide: [], batch: [], setup: 0 },
    model = {
      decide: async () => ({ decision: { purpose: 'private' } }),
      activityMap: async () => {
        calls.maps++;
        return { summary: 'map', resources: [], activities: [] };
      },
    };
  const service = {
    buildMap: async () => {
      calls.setup++;
      return { map: await model.activityMap(snapshot.profile) };
    },
    decide: async (_user, request) => {
      calls.decide.push(request);
      return { decision: { purpose: 'private' } };
    },
    batch: async (_user, body) => {
      calls.batch.push(body);
      return { readOnly: true, results: [] };
    },
  };
  const report = { snapshots: { exempt: clone(snapshot) }, results: [] };
  return {
    snapshot,
    calls,
    report,
    args: {
      keys: ['exempt'],
      snapshots: { exempt: snapshot },
      users: { exempt: {} },
      service,
      model,
      report,
      checkpoint: () => {},
      baseline,
    },
  };
}
test('replays identical maps for a fair warm serial/batch comparison and submits only allowed batch keys', async () => {
  const before = fixture();
  await runPerformance(before.args);
  assert.equal(before.calls.maps, 1);
  const after = fixture(before.report);
  await runPerformance(after.args);
  assert.equal(after.calls.maps, 0);
  assert.deepEqual(
    after.report.performance.maps[0].map,
    before.report.performance.maps[0].map,
  );
  assert.equal(after.calls.decide.length, 3);
  assert.equal(after.calls.batch.length, 1);
  for (const r of after.calls.batch[0].requests)
    assert.deepEqual(Object.keys(r).sort(), ['snapshotId', 'transactionId']);
  assert.equal(after.report.performance.kind, 'optimized-serial-and-batch');
  assert.ok(after.report.performance.owners.some((o) => o.mode === 'batch'));
});
test('refuses changed saved data before running provider work', async () => {
  const before = fixture();
  await runPerformance(before.args);
  const after = fixture(before.report);
  after.snapshot.profile[0].text = 'different';
  await assert.rejects(runPerformance(after.args), /SAVED_INPUT_CHANGED/);
  assert.equal(after.calls.setup, 0);
});
