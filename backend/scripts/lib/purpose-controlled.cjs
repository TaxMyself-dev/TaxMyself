'use strict';
// Local DEV diagnostic only. No database/provider clients or expected labels enter model input.
const crypto = require('crypto');
const clone = (value) => JSON.parse(JSON.stringify(value));
const hash = (value) =>
  crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const PLANS = {
  exempt: {
    profile: {
      id: 'activity-to-computing',
      sourceId: 'profile:activity',
      text: 'שירותי תיקון ותחזוקה של מחשבים ורשתות',
      target: 15,
      control: 14,
      expected: 'business',
    },
    answer: {
      id: 'professional-course-answer',
      target: 7,
      control: 14,
      answer:
        'זה קורס בעריכה לשונית ובהגהה שבו אני משתתפת לצורך עבודתי המקצועית בעסק בלבד.',
      expected: 'business',
    },
  },
  licensed: {
    profile: {
      id: 'vehicle-private-only',
      sourceId: 'profile:vehicle',
      text: 'יש רכב; השימוש בו פרטי בלבד, והוא אינו משמש לעסק.',
      target: 8,
      control: 13,
      expected: 'private',
    },
    answer: {
      id: 'remote-access-private-answer',
      target: 15,
      control: 13,
      answer:
        'הרישיון הזה משמש אך ורק לסיוע למחשבים של בני המשפחה, לא ללקוחות ולא לעסק.',
      expected: 'private',
    },
  },
};
function changedProfile(profile, id, text) {
  if (profile.filter((s) => s.id === id).length !== 1)
    throw Error('ONE_EXISTING_PROFILE_SOURCE_REQUIRED');
  const result = profile.map((s) => (s.id === id ? { ...s, text } : clone(s)));
  if (profile.filter((s, i) => hash(s) !== hash(result[i])).length !== 1)
    throw Error('EXACTLY_ONE_PROFILE_CHANGE_REQUIRED');
  return result;
}
function inputFor(profile, row, map, answer) {
  if (
    !row ||
    !(row.amount < 0) ||
    !row.accountId ||
    !['business', 'home', 'mixed'].includes(row.accountPurpose)
  )
    throw Error('ASSIGNED_OUTGOING_DEMO_ROW_REQUIRED');
  const sources = [
    ...clone(profile),
    {
      id: 'transaction',
      text: row.merchant + (row.note ? '\n' + row.note : ''),
    },
    {
      id: 'account',
      text:
        'שם החשבון: ' +
        row.accountName +
        '; אופי פעילות שהמשתמש בחר: ' +
        row.accountPurpose,
    },
  ];
  if (answer) sources.push({ id: 'answer', text: answer });
  return {
    sources,
    amount: row.amount,
    currency: row.currency,
    activityMap: clone(map),
  };
}
async function runControlled({
  keys,
  snapshots,
  users,
  service,
  model,
  report,
  checkpoint,
}) {
  report.controlled = {
    design: 'one-profile-source-or-one-row-answer',
    checks: [],
    maps: [],
    baselines: [],
  };
  for (const key of keys) {
    const plan = PLANS[key],
      snapshot = snapshots[key],
      user = users[key];
    if (
      !plan ||
      !snapshot ||
      snapshot.profile.some((s) => s.id.startsWith('profile:fact:'))
    )
      throw Error('CONTROLLED_PROFILE_REVIEW_REQUIRED');
    const originalHash = hash(snapshot);
    const rowFor = (index) => {
      const row = snapshot.rows.find(
        (r) => r.externalId === `onboarding-${key}-payment-${index}`,
      );
      if (!row) throw Error('CONTROLLED_DEMO_ROW_MISSING');
      return row;
    };
    const live = async () => {
      const current = await service.read(user, snapshot.businessNumber);
      if (hash(current) !== originalHash)
        throw Error('CONTROLLED_SAVED_INPUT_CHANGED');
    };
    const owner = {
      owner: user.firebaseId,
      actor: user.actorFirebaseId,
      business: snapshot.businessNumber,
    };
    const mapFor = async (profile, stage) => {
      report.phase = key + ':map:' + stage;
      const map = await model.activityMap(
        clone(profile),
        clone(snapshot.missingProfile),
        live,
        owner,
      );
      await live();
      report.controlled.maps.push({
        demo: key,
        stage,
        profile: clone(profile),
        map: clone(map),
      });
      checkpoint();
      return map;
    };
    const decide = async (input, stage, index) => {
      report.phase = key + ':' + stage + ':' + index;
      const before = hash(input);
      let decision = null,
        rejected;
      try {
        decision = await model.decide(clone(input), live, owner);
      } catch (error) {
        // Retain an invalid provider output as a rejection, NEVER a label or retry.
        // Transport, access and saved-input failures remain fatal.
        if (!error.previewOutput) throw error;
        rejected = { error: error.message, invalidOutput: error.previewOutput };
      }
      await live();
      if (hash(input) !== before || hash(snapshot) !== originalHash)
        throw Error('CONTROLLED_INPUT_MUTATED');
      report.results.push({
        demo: key,
        stage,
        index,
        merchant: rowFor(index).merchant,
        inputHash: before,
        input: clone(input),
        decision,
        ...(rejected ? { rejected } : {}),
      });
      checkpoint();
      console.log(
        JSON.stringify({
          demo: key,
          stage,
          index,
          merchant: rowFor(index).merchant,
          purpose: decision?.purpose ?? null,
          question: decision?.question ?? null,
          ...(rejected ? { error: rejected.error } : {}),
        }),
      );
      return decision;
    };
    const baseMap = await mapFor(snapshot.profile, 'baseline');
    const indexes = [
      ...new Set([
        plan.profile.target,
        plan.profile.control,
        plan.answer.target,
        plan.answer.control,
      ]),
    ];
    const baseline = {};
    for (const index of indexes) {
      const input = inputFor(snapshot.profile, rowFor(index), baseMap);
      const decisions = [];
      for (let pass = 1; pass <= 2; pass++)
        decisions.push(await decide(input, 'baseline-' + pass, index));
      baseline[index] = {
        inputHash: hash(input),
        purposes: decisions.map((d) => d?.purpose ?? null),
        stable:
          !!decisions[0] &&
          !!decisions[1] &&
          decisions[0].purpose === decisions[1].purpose,
      };
      report.controlled.baselines.push({
        demo: key,
        index,
        ...baseline[index],
      });
      checkpoint();
    }
    for (const kind of ['profile', 'answer']) {
      const scenario = plan[kind];
      const profile =
        kind === 'profile'
          ? changedProfile(snapshot.profile, scenario.sourceId, scenario.text)
          : clone(snapshot.profile);
      const map =
        kind === 'profile' ? await mapFor(profile, scenario.id) : baseMap;
      const targetInput = inputFor(
        profile,
        rowFor(scenario.target),
        map,
        kind === 'answer' ? scenario.answer : undefined,
      );
      const controlInput = inputFor(profile, rowFor(scenario.control), map);
      if (kind === 'answer') {
        const { sources } = targetInput;
        const targetBase = inputFor(
          snapshot.profile,
          rowFor(scenario.target),
          baseMap,
        );
        if (
          hash({
            ...targetInput,
            sources: sources.filter((s) => s.id !== 'answer'),
          }) !== hash({ ...targetBase, sources: targetBase.sources })
        )
          throw Error('ANSWER_SCOPE_BROKEN');
        if (hash(controlInput) !== baseline[scenario.control].inputHash)
          throw Error('CONTROL_ANSWER_LEAK');
      }
      const target = await decide(
        targetInput,
        scenario.id + ':target',
        scenario.target,
      );
      const control = await decide(
        controlInput,
        scenario.id + ':control',
        scenario.control,
      );
      report.controlled.checks.push({
        demo: key,
        id: scenario.id,
        kind,
        change:
          kind === 'profile'
            ? {
                sourceId: scenario.sourceId,
                before: snapshot.profile.find((s) => s.id === scenario.sourceId)
                  .text,
                after: scenario.text,
              }
            : { transactionIndex: scenario.target, answer: scenario.answer },
        target: {
          index: scenario.target,
          baseline: baseline[scenario.target].purposes,
          actual: target?.purpose ?? null,
          expected: scenario.expected,
          expectedObserved: target?.purpose === scenario.expected,
        },
        control: {
          index: scenario.control,
          baseline: baseline[scenario.control].purposes,
          actual: control?.purpose ?? null,
          inputIdenticalToBaseline:
            hash(controlInput) === baseline[scenario.control].inputHash,
          unchanged:
            baseline[scenario.control].stable && !!control
              ? control.purpose === baseline[scenario.control].purposes[0]
              : null,
        },
      });
      checkpoint();
    }
    if (hash(snapshot) !== originalHash)
      throw Error('ORIGINAL_SNAPSHOT_MUTATED');
  }
  report.controlled.findings = {
    rejectedOutputs: report.results.filter((r) => r.rejected).length,
    expectedTargets: report.controlled.checks.filter(
      (c) => c.target.expectedObserved,
    ).length,
    totalScenarios: report.controlled.checks.length,
    unchangedControls: report.controlled.checks.filter(
      (c) => c.control.unchanged === true,
    ).length,
    changedControls: report.controlled.checks.filter(
      (c) => c.control.unchanged === false,
    ).length,
    inconclusiveControls: report.controlled.checks.filter(
      (c) => c.control.unchanged === null,
    ).length,
    unstableBaselines: report.controlled.baselines.filter((b) => !b.stable)
      .length,
  };
  checkpoint();
}
module.exports = { PLANS, changedProfile, inputFor, runControlled, hash };
