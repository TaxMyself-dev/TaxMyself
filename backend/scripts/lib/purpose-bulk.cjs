'use strict';
// Diagnostic only: uses the existing metered transport, never exposed through HTTP.
const { performance } = require('node:perf_hooks');
const { withPerformanceProbe } = require('../../src/shared/performance-probe');
const {
  PREVIEW_INSTRUCTIONS,
  MAP_PURPOSE_INSTRUCTIONS,
  CONNECTION_INSTRUCTIONS,
  structuredPurposeSchema,
  validatePurpose,
} = require('../../src/classification-preview/preview.domain');
const {
  categorySchema,
  CATEGORY_INSTRUCTIONS,
} = require('../../src/classification-preview/category-preview.domain');
const { hash } = require('./purpose-controlled.cjs');
function schemaFor(map, ids, catalog) {
  const base = structuredPurposeSchema(map);
  const decisionSchema = catalog
    ? {
        ...base,
        required: [...base.required, 'classification'],
        properties: {
          ...base.properties,
          classification: categorySchema(catalog),
        },
      }
    : base;
  return {
    type: 'object',
    additionalProperties: false,
    required: ['results'],
    properties: {
      results: {
        type: 'array',
        minItems: ids.length,
        maxItems: ids.length,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'decision'],
          properties: {
            id: { type: 'integer', enum: ids },
            decision: decisionSchema,
          },
        },
      },
    },
  };
}
function validateBatch(raw, entries) {
  if (
    !raw ||
    !Array.isArray(raw.results) ||
    raw.results.length !== entries.length ||
    new Set(raw.results.map((r) => r.id)).size !== entries.length
  )
    throw Error('BULK_ROW_SET_INVALID');
  return raw.results.map((row) => {
    const entry = entries.find((e) => e.id === row.id);
    if (!entry) throw Error('BULK_FOREIGN_ROW');
    return {
      id: row.id,
      decision: validatePurpose(row.decision, entry.input, true),
    };
  });
}
async function executeBatch(model, snapshot, selected, live) {
  return model.structured(
    {
      activityMap: selected[0].input.activityMap,
      profile: snapshot.profile,
      ...(snapshot.catalog
        ? {
            catalog: snapshot.catalog.map((o) => ({
              subCategoryId: o.subCategoryId,
              label: o.categoryName + '/' + o.subCategoryName,
              isPrivate: o.isPrivate,
              reportScope: o.reportScope,
            })),
          }
        : {}),
      transactions: selected.map((e) => ({
        id: e.id,
        amount: e.input.amount,
        currency: e.input.currency,
        sources: e.input.sources.filter(
          (s) => !snapshot.profile.some((p) => p.id === s.id),
        ),
      })),
    },
    live,
    selected[0].owner,
    {
      instructions:
        PREVIEW_INSTRUCTIONS +
        '\n' +
        MAP_PURPOSE_INSTRUCTIONS +
        '\n' +
        CONNECTION_INSTRUCTIONS +
        (snapshot.catalog ? '\n' + CATEGORY_INSTRUCTIONS : '') +
        '\nClassify each transaction independently using the shared profile and map. Sources belong only to their own transaction. Return exactly one result per id; never borrow account or transaction evidence from another row. Keep explanations concise; retain necessary clarification questions.',
      schema: schemaFor(
        selected[0].input.activityMap,
        selected.map((e) => e.id),
        snapshot.catalog,
      ),
      name: 'diagnostic_purpose_batch',
      operation: 'purpose_batch_diagnostic',
      cap: 8192,
      validate: (raw) => validateBatch(raw, selected),
    },
  );
}
async function runBulk({
  keys,
  snapshots,
  users,
  service,
  model,
  report,
  checkpoint,
  baseline,
}) {
  report.bulk = {
    jobs: [],
    inputs: [],
    note: 'Diagnostic direct transport. No endpoint changes or writes. Same profile/map per owner; original per-row evidence validation.',
  };
  const original = model.decide.bind(model);
  if (!baseline.applicationStateUnchanged || baseline.error)
    throw Error('INVALID_MAP_BASELINE');
  const measure = async (demo, stage, work) => {
    const samples = [],
      start = performance.now();
    let result, error;
    try {
      result = await withPerformanceProbe((s) => samples.push(s), work);
    } catch (e) {
      error = { message: e.message, raw: e.previewOutput };
    }
    const job = {
      demo,
      stage,
      wallMs: performance.now() - start,
      samples,
      result,
      error,
    };
    report.bulk.jobs.push(job);
    checkpoint();
    console.log(
      JSON.stringify({
        demo,
        stage,
        ms: Math.round(job.wallMs),
        ok: !!result,
        error: error?.message,
      }),
    );
    return job;
  };
  for (const key of keys) {
    const snapshot = snapshots[key],
      user = users[key];
    if (hash(snapshot) !== hash(baseline.snapshots[key]))
      throw Error('BULK_BASELINE_CHANGED');
    const replay = baseline.performance.maps.find((m) => m.demo === key);
    if (!replay || replay.profileSnapshotId !== snapshot.profileSnapshotId)
      throw Error('BULK_MAP_CHANGED');
    model.activityMap = async () => JSON.parse(JSON.stringify(replay.map));
    const setup = await measure(key, 'replayed-map', () =>
      service.buildMap(user, {
        businessNumber: snapshot.businessNumber,
        profileSnapshotId: snapshot.profileSnapshotId,
      }),
    );
    if (!setup.result) throw Error('BULK_MAP_FAILED');
    const entries = [];
    // Capture the exact input/live guard produced by the service; deliberately stop before provider.
    model.decide = async (input, live, owner) => {
      entries.push({ id: entries.length, input, live, owner });
      throw Error('DIAGNOSTIC_CAPTURE_ONLY');
    };
    try {
      for (const row of snapshot.rows.filter((r) => r.amount < 0)) {
        const before = entries.length;
        try {
          await service.decide(user, {
            businessNumber: snapshot.businessNumber,
            transactionId: row.id,
            snapshotId: row.snapshotId,
          });
        } catch (error) {
          if (entries.length !== before + 1) throw error;
        }
      }
    } finally {
      model.decide = original;
    }
    if (entries.length !== 18) throw Error('EXPECTED_18_DEMO_EXPENSES');
    report.bulk.inputs.push({
      demo: key,
      hash: hash(entries.map((e) => e.input)),
      entries: entries.map((e) => ({ id: e.id, input: e.input })),
    });
    checkpoint();
    const live = async () => {
      const current = await service.read(user, snapshot.businessNumber);
      if (hash(current) !== hash(snapshot))
        throw Error('BULK_SNAPSHOT_CHANGED');
    };
    const batch = (selected) => executeBatch(model, snapshot, selected, live);
    // Six diverse rows spread across the dataset, not six adjacent easy merchants.
    const sample = [0, 3, 6, 9, 12, 17].map((i) => entries[i]);
    for (const e of sample)
      await measure(key, 'single:' + e.id, () =>
        original(e.input, live, e.owner),
      );
    const grouped = await measure(key, 'group:6', () => batch(sample));
    if (grouped.result) {
      const singles = report.bulk.jobs.filter(
        (j) => j.demo === key && j.stage.startsWith('single:'),
      );
      report.bulk.comparisons ||= [];
      report.bulk.comparisons.push({
        demo: key,
        rows: sample.map((e) => {
          const a = singles.find((j) => j.stage === 'single:' + e.id),
            b = grouped.result.find((r) => r.id === e.id);
          return {
            id: e.id,
            single: a.result?.purpose,
            batch: b?.decision.purpose,
            singleError: a.error?.message,
          };
        }),
      });
      checkpoint();
      await measure(key, 'group:18', () => batch(entries));
    }
  }
}
async function runLoad({
  keys,
  snapshots,
  users,
  service,
  model,
  report,
  checkpoint,
  baseline,
}) {
  if (!baseline.applicationStateUnchanged || baseline.error || !baseline.bulk)
    throw Error('VALID_BULK_BASELINE_REQUIRED');
  report.load = {
    syntheticRepeatedRows: true,
    concurrency: 3,
    rowsPerOwner: 108,
    jobs: [],
    owners: [],
  };
  for (const key of keys) {
    const snapshot = snapshots[key];
    if (hash(snapshot) !== hash(baseline.snapshots[key]))
      throw Error('LOAD_SNAPSHOT_CHANGED');
    const captured = baseline.bulk.inputs.find((i) => i.demo === key);
    const old = baseline.bulk.jobs.find(
      (j) => j.demo === key && j.stage === 'group:18',
    );
    if (!captured || !old?.result || captured.entries.length !== 18)
      throw Error('VALID_FULL_BATCH_REQUIRED');
    const owner = {
      owner: users[key].firebaseId,
      actor: users[key].actorFirebaseId,
      business: snapshot.businessNumber,
    };
    const live = async () => {
      if (
        hash(await service.read(users[key], snapshot.businessNumber)) !==
        hash(snapshot)
      )
        throw Error('LOAD_SNAPSHOT_CHANGED');
    };
    const started = performance.now();
    for (let wave = 0; wave < 2; wave++) {
      const jobs = await Promise.all(
        [0, 1, 2].map(async (slot) => {
          const group = wave * 3 + slot,
            entries = captured.entries.map((e) => ({
              ...e,
              id: group * 18 + e.id,
              owner,
            }));
          const samples = [],
            t = performance.now();
          let result, error;
          try {
            result = await withPerformanceProbe(
              (s) => samples.push(s),
              () => executeBatch(model, snapshot, entries, live),
            );
          } catch (e) {
            error = { message: e.message, raw: e.previewOutput };
          }
          const j = {
            demo: key,
            group,
            wallMs: performance.now() - t,
            result,
            error,
            samples,
          };
          report.load.jobs.push(j);
          checkpoint();
          console.log(
            JSON.stringify({
              demo: key,
              group,
              ms: Math.round(j.wallMs),
              ok: !!result,
              error: error?.message,
            }),
          );
          return j;
        }),
      );
      if (jobs.some((j) => j.error)) {
        report.load.owners.push({
          demo: key,
          wallMs: performance.now() - started,
          incomplete: true,
        });
        checkpoint();
        break;
      }
    }
    const jobs = report.load.jobs.filter((j) => j.demo === key);
    if (jobs.length === 6 && jobs.every((j) => j.result))
      report.load.owners.push({
        demo: key,
        wallMs: performance.now() - started,
        validatedRows: 108,
        disagreements: jobs
          .flatMap((j) => j.result)
          .filter(
            (r) =>
              r.decision.purpose !==
              old.result.find((b) => b.id === r.id % 18).decision.purpose,
          ).length,
      });
    checkpoint();
  }
}
module.exports = { runBulk, runLoad, executeBatch, schemaFor, validateBatch };
