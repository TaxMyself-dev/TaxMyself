'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  changedProfile,
  inputFor,
  runControlled,
  hash,
} = require('./purpose-controlled.cjs');
const clone = (x) => JSON.parse(JSON.stringify(x));
function fixture(key = 'exempt') {
  const snapshot = {
    businessNumber: '999410012',
    profileSnapshotId: 'saved-hash',
    profile: [
      {
        id: 'profile:activity',
        text: key === 'exempt' ? 'עריכה לשונית' : 'תיקון מחשבים',
      },
      {
        id: 'profile:vehicle',
        text: key === 'exempt' ? 'אין רכב' : 'יש רכב לעסק',
      },
    ],
    missingProfile: [],
    rows: (key === 'exempt' ? [15, 14, 7] : [8, 13, 15]).map((i) => ({
      id: i,
      externalId: `onboarding-${key}-payment-${i}`,
      merchant: 'merchant' + i,
      note: 'synthetic',
      amount: -100,
      currency: 'ILS',
      accountId: 1,
      accountName: 'חשבון',
      accountPurpose: i === 15 ? 'home' : 'business',
      currentCategory: 'DO_NOT_SEND',
    })),
    readOnly: true,
  };
  let current = clone(snapshot);
  const calls = [];
  const service = { read: async () => clone(current) };
  const model = {
    activityMap: async (sources, missing, live) => {
      await live();
      calls.push({ kind: 'map', sources: clone(sources) });
      return { summary: sources[0].text, activities: [], resources: [] };
    },
    decide: async (input, live) => {
      await live();
      calls.push({ kind: 'decision', input: clone(input) });
      const merchant = input.sources.find((s) => s.id === 'transaction').text;
      const answer = input.sources.some((s) => s.id === 'answer');
      const activity = input.sources.find(
        (s) => s.id === 'profile:activity',
      ).text;
      if (key === 'licensed') {
        const vehicle = input.sources.find(
          (s) => s.id === 'profile:vehicle',
        ).text;
        return {
          purpose: merchant.startsWith('merchant8')
            ? vehicle.includes('פרטי בלבד')
              ? 'private'
              : 'business'
            : merchant.startsWith('merchant15') && answer
            ? 'private'
            : 'business',
        };
      }
      return {
        purpose: merchant.startsWith('merchant14')
          ? 'private'
          : merchant.startsWith('merchant7')
          ? answer
            ? 'business'
            : 'clarify'
          : activity.includes('מחשבים')
          ? 'business'
          : 'private',
      };
    },
  };
  const report = { results: [] };
  const args = {
    keys: [key],
    snapshots: { [key]: snapshot },
    users: { [key]: { firebaseId: 'owner', actorFirebaseId: 'owner' } },
    service,
    model,
    report,
    checkpoint: () => {},
  };
  return {
    snapshot,
    calls,
    service,
    model,
    report,
    args,
    changeSaved: () => {
      current.profile[0].text = 'changed';
    },
  };
}
test('profile intervention replaces exactly one existing source without mutating the original', () => {
  const profile = [
      { id: 'a', text: 'one' },
      { id: 'b', text: 'two' },
    ],
    before = hash(profile);
  const result = changedProfile(profile, 'b', 'three');
  assert.equal(hash(profile), before);
  assert.deepEqual(result, [profile[0], { id: 'b', text: 'three' }]);
  assert.throws(() => changedProfile(profile, 'missing', 'x'), /ONE_EXISTING/);
  assert.throws(() => changedProfile(profile, 'a', 'one'), /EXACTLY_ONE/);
});
test('input construction preserves transaction/account context, isolates answers, and omits current labels and expectations', () => {
  const f = fixture(),
    map = { resources: [] };
  const before = hash(f.snapshot);
  const input = inputFor(
    f.snapshot.profile,
    f.snapshot.rows[0],
    map,
    'only this row',
  );
  assert.equal(
    input.sources.find((s) => s.id === 'transaction').text,
    'merchant15\nsynthetic',
  );
  assert.match(input.sources.find((s) => s.id === 'account').text, /home/);
  assert.equal(input.sources.filter((s) => s.id === 'answer').length, 1);
  assert.ok(!JSON.stringify(input).includes('DO_NOT_SEND'));
  assert.ok(!('expected' in input));
  input.activityMap.resources.push('new');
  input.sources[0].text = 'changed';
  assert.deepEqual(map, { resources: [] });
  assert.equal(hash(f.snapshot), before);
  assert.throws(
    () =>
      inputFor(
        f.snapshot.profile,
        { ...f.snapshot.rows[0], accountId: null },
        map,
      ),
    /ASSIGNED_OUTGOING/,
  );
});
test('controlled protocol runs A/A baselines and independent interventions with unchanged answer-control input', async () => {
  const f = fixture(),
    before = hash(f.snapshot);
  await runControlled(f.args);
  assert.equal(hash(f.snapshot), before);
  assert.equal(f.calls.filter((c) => c.kind === 'map').length, 2);
  assert.equal(f.calls.filter((c) => c.kind === 'decision').length, 10);
  assert.deepEqual(f.report.controlled.findings, {
    rejectedOutputs: 0,
    expectedTargets: 2,
    totalScenarios: 2,
    unchangedControls: 2,
    changedControls: 0,
    inconclusiveControls: 0,
    unstableBaselines: 0,
  });
  const answer = f.report.results.find(
    (r) => r.stage === 'professional-course-answer:target',
  );
  const control = f.report.results.find(
    (r) => r.stage === 'professional-course-answer:control',
  );
  assert.ok(answer.input.sources.some((s) => s.id === 'answer'));
  assert.ok(!control.input.sources.some((s) => s.id === 'answer'));
  assert.equal(
    f.report.controlled.checks.find((c) => c.kind === 'answer').control
      .inputIdenticalToBaseline,
    true,
  );
  assert.ok(
    !f.calls.some(
      (c) =>
        c.kind === 'map' &&
        c.sources.some((s) =>
          ['transaction', 'account', 'answer'].includes(s.id),
        ),
    ),
  );
});
test('a saved profile change aborts the experiment instead of returning an outcome against stale data', async () => {
  const f = fixture();
  f.model.decide = async (_input, live) => {
    f.changeSaved();
    await live();
    return { purpose: 'private' };
  };
  await assert.rejects(runControlled(f.args), /CONTROLLED_SAVED_INPUT_CHANGED/);
  assert.equal(f.report.results.length, 0);
});
test('unstable A/A controls remain inconclusive rather than counted as unchanged', async () => {
  const f = fixture(),
    decide = f.model.decide;
  let n = 0;
  f.model.decide = async (input, live) => {
    const d = await decide(input, live);
    if (
      input.sources
        .find((s) => s.id === 'transaction')
        .text.startsWith('merchant14')
    )
      d.purpose = ++n === 2 ? 'business' : 'private';
    return d;
  };
  await runControlled(f.args);
  assert.equal(f.report.controlled.findings.unstableBaselines, 1);
  assert.equal(f.report.controlled.findings.inconclusiveControls, 2);
  assert.equal(f.report.controlled.findings.unchangedControls, 0);
});

test('licensed profile and private-use answer scenarios preserve the unrelated computing control', async () => {
  const f = fixture('licensed');
  await runControlled(f.args);
  assert.equal(f.report.controlled.findings.expectedTargets, 2);
  assert.equal(f.report.controlled.findings.unchangedControls, 2);
  const profile = f.report.controlled.checks.find((c) => c.kind === 'profile');
  assert.equal(profile.change.sourceId, 'profile:vehicle');
  assert.equal(profile.control.index, 13);
  const answer = f.report.controlled.checks.find((c) => c.kind === 'answer');
  assert.equal(answer.target.actual, 'private');
  assert.equal(answer.control.inputIdenticalToBaseline, true);
});

test('a rejected model output remains null and inconclusive while subsequent scenarios still execute without retries', async () => {
  const f = fixture(),
    original = f.model.decide;
  let failed = false;
  f.model.decide = async (input, live) => {
    if (
      !failed &&
      input.sources
        .find((s) => s.id === 'transaction')
        .text.startsWith('merchant14')
    ) {
      failed = true;
      await live();
      throw Object.assign(new Error('INVALID_MAP_RESOURCE_REFERENCE'), {
        previewOutput: { purpose: 'business', badReference: true },
      });
    }
    return original(input, live);
  };
  await runControlled(f.args);
  assert.equal(f.report.controlled.findings.rejectedOutputs, 1);
  assert.equal(f.report.controlled.findings.totalScenarios, 2);
  assert.equal(f.report.controlled.findings.inconclusiveControls, 2);
  assert.equal(f.report.controlled.findings.unchangedControls, 0);
  const rejected = f.report.results.filter((r) => r.rejected);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].decision, null);
  assert.equal(rejected[0].rejected.invalidOutput.purpose, 'business');
  assert.equal(f.report.results.length, 10);
});
