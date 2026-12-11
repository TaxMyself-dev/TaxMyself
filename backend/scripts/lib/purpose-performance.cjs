'use strict';
const { performance } = require('node:perf_hooks');
const { hash } = require('./purpose-controlled.cjs');
const {
  withPerformanceProbe,
  timed,
} = require('../../src/shared/performance-probe');
const CASES = { exempt: [19, 14, 7], licensed: [15, 17, 13] };
async function runPerformance({
  keys,
  snapshots,
  users,
  service,
  model,
  report,
  checkpoint,
  baseline,
}) {
  report.performance = {
    kind: baseline ? 'optimized-serial-and-batch' : 'serial',
    jobs: [],
    maps: [],
    owners: [],
    configHash: hash({
      model: process.env.AGENT_MODEL,
      max: process.env.AGENT_MAX_OUTPUT_TOKENS,
      quota: process.env.OPENAI_QUOTA_PROFILES,
      cost: process.env.AI_COST_TRACKING_ENABLED,
    }),
    baselineConfigHashUnavailable:
      !!baseline && !baseline.performance.configHash,
  };
  if (
    baseline &&
    baseline.performance.configHash &&
    baseline.performance.configHash !== report.performance.configHash
  )
    throw Error('PERFORMANCE_CONFIG_CHANGED');
  const decide = model.decide.bind(model);
  model.decide = async (...args) => {
    (report.performance.inputHashes ||= []).push({
      inputHash: hash(args[0]),
      transactionHash: hash(
        args[0].sources.find((s) => s.id === 'transaction'),
      ),
    });
    try {
      return await decide(...args);
    } catch (error) {
      (report.performance.modelErrors ||= []).push({
        message: error.message,
        code: error.code,
        unpaid: error.unpaid,
      });
      checkpoint();
      throw error;
    }
  };
  const map = model.activityMap.bind(model);
  model.activityMap = (...args) => timed('map.total', () => map(...args));
  for (const key of keys) {
    const snapshot = snapshots[key],
      user = users[key];
    if (baseline) {
      if (hash(snapshot) !== hash(baseline.snapshots[key]))
        throw Error('PERFORMANCE_SAVED_INPUT_CHANGED');
      const replay = baseline.performance.maps.find((m) => m.demo === key);
      if (!replay || replay.profileSnapshotId !== snapshot.profileSnapshotId)
        throw Error('PERFORMANCE_MAP_CHANGED');
      model.activityMap = async (sources) => {
        if (hash(sources) !== hash(snapshot.profile))
          throw Error('PERFORMANCE_PROFILE_CHANGED');
        return JSON.parse(JSON.stringify(replay.map));
      };
    }
    const measure = async (stage, work) => {
      const samples = [];
      const start = performance.now();
      let value, error;
      try {
        value = await withPerformanceProbe((s) => samples.push(s), work);
      } catch (e) {
        error = { message: e.message, status: e.status };
      }
      const result = {
        demo: key,
        stage,
        wallMs: performance.now() - start,
        samples,
        ...(error ? { error } : {}),
      };
      report.performance.jobs.push(result);
      checkpoint();
      return { value, result };
    };
    const setup = await measure('map-setup', () =>
      service.buildMap(user, {
        businessNumber: snapshot.businessNumber,
        profileSnapshotId: snapshot.profileSnapshotId,
      }),
    );
    if (!setup.value) throw Error('PERFORMANCE_MAP_SETUP_FAILED');
    report.performance.maps.push({
      demo: key,
      profileSnapshotId: snapshot.profileSnapshotId,
      map: setup.value.map,
    });
    const start = performance.now();
    const requests = [];
    for (const index of CASES[key]) {
      const row = snapshot.rows.find(
        (r) => r.externalId === `onboarding-${key}-payment-${index}`,
      );
      if (!row) throw Error('PERFORMANCE_ROW_MISSING');
      const request = {
        businessNumber: snapshot.businessNumber,
        transactionId: row.id,
        snapshotId: row.snapshotId,
      };
      requests.push({ transactionId: row.id, snapshotId: row.snapshotId });
      const measured = await measure('row:' + index, () =>
        service.decide(user, request),
      );
      report.results.push({
        demo: key,
        index,
        merchant: row.merchant,
        request,
        ...(measured.value || { error: measured.result.error }),
      });
      checkpoint();
      console.log(
        JSON.stringify({
          demo: key,
          index,
          ms: Math.round(measured.result.wallMs),
          error: measured.result.error,
          purpose: measured.value?.decision?.purpose,
        }),
      );
    }
    report.performance.owners.push({
      demo: key,
      wallMs: performance.now() - start,
    });
    checkpoint();
    if (baseline) {
      const batch = await measure('batch:3', () =>
        service.batch(user, {
          businessNumber: snapshot.businessNumber,
          requests,
        }),
      );
      report.performance.owners.push({
        demo: key,
        mode: 'batch',
        wallMs: batch.result.wallMs,
      });
      if (batch.value) report.results.push({ demo: key, batch: batch.value });
      checkpoint();
      console.log(
        JSON.stringify({
          demo: key,
          batchMs: Math.round(batch.result.wallMs),
          error: batch.result.error,
        }),
      );
    }
  }
}
module.exports = { runPerformance, CASES };
