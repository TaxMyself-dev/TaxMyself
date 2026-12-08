'use strict';
// DEV-only diagnostic: no server bootstrap, no seeding, no classification/profile writes.
const fs = require('fs'),
  path = require('path'),
  crypto = require('crypto');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
require('ts-node/register/transpile-only');
require('tsconfig-paths/register');
const {
  ClassificationPreviewService,
} = require('../src/classification-preview/preview.service');
const {
  PurposePreviewModel,
} = require('../src/classification-preview/preview.model');
const {
  SubscriptionAccessService,
} = require('../src/billing/services/subscription-access.service');
const { AiCostsService } = require('../src/ai-costs/ai-costs.service');
const {
  ONBOARDING_IDENTITIES,
  waitingOnboardingFixture,
} = require('../src/demo-data/onboarding/registration.fixture');
const { closeQuotaPool } = require('../src/ai-quota/quota-mysql');
const mysql = require('mysql2/promise');
const { DataSource } = require('typeorm');
const {
  PreviewCatalog,
} = require('../src/classification-preview/preview-catalog');
const { CatalogService } = require('../src/bookkeeping/catalog.service');
const {
  CatalogContextService,
} = require('../src/bookkeeping/catalog-context.service');
const { Category } = require('../src/bookkeeping/category.entity');
const { SubCategory } = require('../src/bookkeeping/sub-category.entity');
const { BookingAccount } = require('../src/bookkeeping/account.entity');
const {
  AccountingSection,
} = require('../src/bookkeeping/accounting-section.entity');
const args = process.argv.slice(2);
const mapMode = args[0] === '--map';
const controlledMode = args[0] === '--controlled';
const bulkUi = args[0] === '--bulk-ui';
const bulkLoad = args[0] === '--bulk-load';
const bulkMode = args[0] === '--bulk' || bulkLoad;
const performanceAfter = args[0] === '--performance-after';
const performanceMode = args[0] === '--performance' || performanceAfter;
const { timed } = require('../src/shared/performance-probe');
const compareMode = args[0] === '--compare';
const repeat = compareMode && args[3] === '--repeat' ? Number(args[4]) : 1;
if (!Number.isInteger(repeat) || repeat < 1 || repeat > 3)
  throw Error('BOUNDED_REPETITIONS_REQUIRED');
const run =
    args[0] === '--run' ||
    mapMode ||
    compareMode ||
    controlledMode ||
    performanceMode ||
    bulkMode ||
    bulkUi,
  prepare = args[0] === '--prepare';
if (
  (!run && !prepare) ||
  ((bulkUi ||
    mapMode ||
    controlledMode ||
    (performanceMode && !performanceAfter)) &&
    args.length !== 3) ||
  ((performanceAfter || bulkMode) &&
    (args.length !== 5 || args[3] !== '--baseline-file')) ||
  (prepare && args.length !== 1) ||
  (run &&
    (![3, 5].includes(args.length) ||
      args[1] !== '--cases' ||
      (args.length === 5 &&
        args[3] !== '--answer-file' &&
        !((performanceAfter || bulkMode) && args[3] === '--baseline-file') &&
        !(compareMode && args[3] === '--repeat'))))
)
  throw Error(
    'Use --bulk/--bulk-load --cases exempt,licensed --baseline-file ../.test-tmp/report.json; --prepare, --run --cases exempt:2,licensed:3 or --map --cases exempt,licensed or --compare --cases exempt:5,licensed:13 or --controlled --cases exempt,licensed',
  );
const cases = run ? args[2].split(',') : [];
if (
  run &&
  (!cases.length ||
    cases.length > (compareMode ? 12 : 3) ||
    new Set(cases).size !== cases.length ||
    cases.some((x) =>
      bulkUi || bulkMode || mapMode || controlledMode || performanceMode
        ? !/^(exempt|licensed)$/.test(x)
        : !/^(exempt|licensed):([1-9]|1[0-9]|20)$/.test(x),
    ))
)
  throw Error('BOUNDED_DEMO_CASES_REQUIRED');
if (
  process.env.DB_DATABASE !== 'keepintax-dev' ||
  process.env.ONBOARDING_DEMO_ENABLED !== 'true'
)
  throw Error('DEV_DEMO_ONLY');
let performanceBaseline;
if (performanceAfter || bulkMode) {
  const file = path.resolve(args[4]),
    root = path.resolve(__dirname, '../../.test-tmp') + path.sep;
  if (
    !file.startsWith(root) ||
    path.extname(file) !== '.json' ||
    fs.lstatSync(file).isSymbolicLink()
  )
    throw Error('PRIVATE_BASELINE_REQUIRED');
  performanceBaseline = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (
    (!bulkMode && performanceBaseline.mode !== 'purpose-performance-serial') ||
    !performanceBaseline.applicationStateUnchanged ||
    performanceBaseline.error
  )
    throw Error('VALID_BASELINE_REQUIRED');
}
let reply;
if (args.length === 5 && args[3] === '--answer-file') {
  if (cases.length !== 1) throw Error('ONE_REPLY_CASE_REQUIRED');
  const file = path.resolve(args[4]),
    root = path.resolve(__dirname, '../../.test-tmp') + path.sep;
  if (
    !file.startsWith(root) ||
    path.extname(file) !== '.txt' ||
    fs.lstatSync(file).isSymbolicLink()
  )
    throw Error('PRIVATE_DEMO_REPLY_FILE_REQUIRED');
  reply = fs.readFileSync(file, 'utf8').trim();
  if (!reply || reply.length > 1500) throw Error('INVALID_DEMO_REPLY');
}
const hash = (v) =>
  crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
(async () => {
  const pool = mysql.createPool({
    host: process.env.DB_HOST,
    port: +process.env.DB_PORT,
    user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE,
    connectionLimit: 2,
    timezone: 'Z',
  });
  const report = {
    startedAt: new Date().toISOString(),
    comparison: compareMode
      ? 'legacy-mapped-vs-structured-same-map'
      : undefined,
    mode: bulkMode
      ? 'bulk-diagnostic'
      : performanceMode
      ? performanceAfter
        ? 'purpose-performance-optimized'
        : 'purpose-performance-serial'
      : controlledMode
      ? 'controlled-one-change-diagnostic'
      : mapMode
      ? 'bounded-activity-map-diagnostic'
      : run
      ? 'bounded-model-diagnostic'
      : 'prepare',
    results: [],
    usage: [],
  };
  let fingerprint, catalogDb;
  try {
    const query = async (sql, params = []) => {
      if (!/^SELECT\b/i.test(sql)) throw Error('APPLICATION_WRITE_FORBIDDEN');
      const [rows] = await timed('db.application', () =>
        pool.query(sql, params),
      );
      return rows;
    };
    if ((await query('SELECT DATABASE() db'))[0].db !== 'keepintax-dev')
      throw Error('DEV_DATABASE_REQUIRED');
    const access = new SubscriptionAccessService();
    const domain = {
      assertAiAccess: async (user) => {
        const [s] = await query(
          'SELECT status,billing_access_mode AS billingAccessMode,plan_id AS planId,trial_end AS trialEnd,current_period_end AS currentPeriodEnd,next_billing_date AS nextBillingDate,canceled_at AS canceledAt,ended_at AS endedAt FROM subscription WHERE firebase_id=?',
          [user.actorFirebaseId],
        );
        if (!s) throw Error('AI_PERMISSION_REQUIRED');
        const plan = s.planId
          ? (
              await query('SELECT modules FROM subscription_plan WHERE id=?', [
                s.planId,
              ])
            )[0]
          : null;
        if (plan && typeof plan.modules === 'string')
          plan.modules = JSON.parse(plan.modules);
        if (!access.resolveModulesAccess(s, plan, false, false).includes('AI'))
          throw Error('AI_PERMISSION_REQUIRED');
      },
      ownerBusinesses: (user) =>
        query(
          'SELECT businessNumber,businessName FROM business WHERE firebaseId=? ORDER BY businessNumber',
          [user.firebaseId],
        ),
    };
    const costs = new AiCostsService({
      query: async (sql, params) => {
        if (
          !/^(INSERT INTO ai_cost_events\b|UPDATE ai_cost_events\b)/i.test(
            sql.trim(),
          )
        )
          throw Error('COST_METADATA_ONLY');
        const [rows] = await timed('db.cost', () => pool.query(sql, params));
        return rows;
      },
    });
    const measured = {
      measure: (owner, call, work) =>
        costs.measure(owner, call, (reportUsage) =>
          work(async (usage) => {
            report.usage.push(usage.units);
            await reportUsage(usage);
          }),
        ),
    };
    const model = new PurposePreviewModel(measured);
    if (compareMode) {
      const decide = model.decide.bind(model);
      model.decide = async (input, live, owner) => {
        // Same map and original sources; compare prior mapped output to structured connection.
        let baseline, mapped;
        try {
          report.modelStage = 'legacy-mapped';
          baseline = await model.decideLegacy(input, live, owner);
          report.modelStage = 'structured-mapped';
          mapped = await decide(input, live, owner);
        } catch (error) {
          report.modelError = error.message;
          report.invalidOutput = error.previewOutput;
          report.failedPair = {
            baseline,
            transaction: input.sources.find((s) => s.id === 'transaction'),
          };
          throw error;
        }
        report.comparisons ||= [];
        report.comparisons.push({
          transaction: input.sources.find((s) => s.id === 'transaction'),
          account: input.sources.find((s) => s.id === 'account'),
          baseline,
          mapped,
        });
        console.log(
          JSON.stringify({
            comparison: report.comparisons.length,
            merchant: input.sources.find((s) => s.id === 'transaction').text,
            baseline: baseline.purpose,
            mapped: mapped.purpose,
          }),
        );
        const checkpoint = path.join(
          __dirname,
          `../../.test-tmp/activity-map-comparison-checkpoint-${process.pid}.json`,
        );
        fs.writeFileSync(checkpoint, JSON.stringify(report, null, 2));
        return mapped;
      };
    }
    // Repository metadata only: no Nest bootstrap, seed, synchronization or migrations.
    catalogDb = new DataSource({
      type: 'mysql',
      host: process.env.DB_HOST,
      port: +process.env.DB_PORT,
      username: process.env.DB_USERNAME,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_DATABASE,
      entities: [Category, SubCategory, BookingAccount, AccountingSection],
      synchronize: false,
      migrationsRun: false,
      timezone: 'Z',
      extra: { connectionLimit: 2 },
      logging: ['query'],
      logger: {
        logQuery(sql) {
          if (!/^SELECT\b/i.test(sql.trim()))
            throw Error('CATALOG_WRITE_FORBIDDEN');
        },
        logQueryError() {},
        logQuerySlow() {},
        logSchemaBuild() {
          throw Error('SCHEMA_WRITE_FORBIDDEN');
        },
        logMigration() {
          throw Error('MIGRATION_FORBIDDEN');
        },
        log() {},
      },
    });
    await catalogDb.initialize();
    const catalogService = new CatalogService(
      catalogDb.getRepository(Category),
      catalogDb.getRepository(SubCategory),
      catalogDb.getRepository(BookingAccount),
      catalogDb.getRepository(AccountingSection),
      undefined,
      catalogDb,
      undefined,
      undefined,
      undefined,
    );
    const contexts = new CatalogContextService(
      {
        find: ({ where }) =>
          query(
            'SELECT agentId FROM delegation WHERE userId=? AND status=? ORDER BY id',
            [where.userId, where.status],
          ),
      },
      {},
      {
        findOne: async ({ where }) =>
          (
            await query(
              'SELECT businessNumber,businessField FROM business WHERE firebaseId=? AND businessNumber=?',
              [where.firebaseId, where.businessNumber],
            )
          )[0],
      },
    );
    const service = new ClassificationPreviewService(
      { query },
      domain,
      model,
      new PreviewCatalog(catalogService, contexts),
    );
    const users = Object.fromEntries(
      Object.keys(ONBOARDING_IDENTITIES).map((key) => [
        key,
        {
          firebaseId: 'onboarding-demo-' + key + '-v1',
          actorFirebaseId: 'onboarding-demo-' + key + '-v1',
          businessNumber: null,
          delegationScopes: [],
          isDelegatedAccess: false,
          isAdminImpersonation: false,
        },
      ]),
    );
    fingerprint = async () => {
      const data = {};
      for (const [key, user] of Object.entries(users)) {
        data[key] = {};
        for (const table of [
          'full_transactions_cache',
          'slim_transactions',
          'classified_transactions',
          'bill',
          'source',
        ])
          data[key][table] = await query(
            'SELECT * FROM ' + table + ' WHERE userId=? ORDER BY id',
            [user.firebaseId],
          );
        data[key].profiles = await query(
          'SELECT * FROM agent_onboarding_profiles WHERE owner_uid=? ORDER BY id',
          [user.firebaseId],
        );
        data[key].facts = await query(
          'SELECT f.* FROM agent_onboarding_facts f JOIN agent_onboarding_profiles p ON p.id=f.profile_id WHERE p.owner_uid=? ORDER BY f.id',
          [user.firebaseId],
        );
      }
      data.catalog = {};
      for (const table of [
        'category',
        'sub_category',
        'booking_account',
        'accounting_section',
      ])
        data.catalog[table] = await query(
          'SELECT * FROM ' + table + ' ORDER BY id',
        );
      return hash(data);
    };
    report.phase = 'fingerprint-before';
    report.before = await fingerprint();
    const snapshots = {};
    for (const key of Object.keys(users)) {
      report.phase = 'read-demo:' + key;
      snapshots[key] = await service.read(
        users[key],
        ONBOARDING_IDENTITIES[key].id,
      );
      console.log(
        JSON.stringify({
          demo: key,
          profileSources: snapshots[key].profile.length,
          rows: snapshots[key].rows.length,
          unassigned: snapshots[key].rows.filter(
            (r) => !r.accountId || r.accountPurpose === 'unknown',
          ).length,
        }),
      );
    }
    report.snapshots = snapshots;
    if (bulkUi) {
      const {
        withPerformanceProbe,
      } = require('../src/shared/performance-probe');
      const { performance } = require('node:perf_hooks');
      report.bulkUi = { jobs: [] };
      const decideMany = model.decideMany.bind(model);
      model.decideMany = async (...params) => {
        try {
          const result = await decideMany(...params);
          for (const row of result)
            if (row.error)
              (report.bulkUi.rowErrors ||= []).push({
                id: row.id,
                error: row.error,
              });
          return result;
        } catch (error) {
          (report.bulkUi.modelErrors ||= []).push({
            message: error.message,
            raw: error.previewOutput,
          });
          throw error;
        }
      };
      for (const key of cases) {
        const snapshot = snapshots[key];
        if (
          snapshot.rows.length !== 20 ||
          snapshot.rows.some(
            (r) => !r.externalId.startsWith('onboarding-' + key + '-payment-'),
          )
        )
          throw Error('BOUNDED_DEMO_DATA_REQUIRED');
        const stages = [
          [
            'map',
            () =>
              service.buildMap(users[key], {
                businessNumber: snapshot.businessNumber,
                profileSnapshotId: snapshot.profileSnapshotId,
              }),
          ],
          [
            'bulk',
            () =>
              service.bulk(users[key], {
                businessNumber: snapshot.businessNumber,
                requests: snapshot.rows
                  .filter((r) => r.amount < 0)
                  .map((r) => ({
                    transactionId: r.id,
                    snapshotId: r.snapshotId,
                  })),
              }),
          ],
        ];
        for (const [stage, work] of stages) {
          const samples = [],
            start = performance.now();
          let result, error;
          try {
            result = await withPerformanceProbe((s) => samples.push(s), work);
          } catch (e) {
            error = e.message;
          }
          const job = {
            demo: key,
            stage,
            wallMs: performance.now() - start,
            samples,
            result,
            error,
          };
          report.bulkUi.jobs.push(job);
          console.log(
            JSON.stringify({
              demo: key,
              stage,
              ms: Math.round(job.wallMs),
              statuses: result?.results?.map((r) => r.status),
              error,
            }),
          );
          fs.mkdirSync(path.join(__dirname, '../../.test-tmp'), {
            recursive: true,
          });
          fs.writeFileSync(
            path.join(
              __dirname,
              '../../.test-tmp/bulk-ui-checkpoint-' + process.pid + '.json',
            ),
            JSON.stringify(report, null, 2),
          );
          if (error) break;
        }
      }
    } else if (bulkMode) {
      fs.mkdirSync(path.join(__dirname, '../../.test-tmp'), {
        recursive: true,
      });
      await require('./lib/purpose-bulk.cjs')[bulkLoad ? 'runLoad' : 'runBulk'](
        {
          baseline: performanceBaseline,
          keys: cases,
          snapshots,
          users,
          service,
          model,
          report,
          checkpoint: () =>
            fs.writeFileSync(
              path.join(
                __dirname,
                '../../.test-tmp/bulk-checkpoint-' + process.pid + '.json',
              ),
              JSON.stringify(report, null, 2),
            ),
        },
      );
    } else if (performanceMode) {
      const dir = path.join(__dirname, '../../.test-tmp');
      fs.mkdirSync(dir, { recursive: true });
      await require('./lib/purpose-performance.cjs').runPerformance({
        baseline: performanceBaseline,
        keys: cases,
        snapshots,
        users,
        service,
        model,
        report,
        checkpoint: () =>
          fs.writeFileSync(
            path.join(dir, `performance-checkpoint-${process.pid}.json`),
            JSON.stringify(report, null, 2),
          ),
      });
    } else if (controlledMode) {
      const dir = path.join(__dirname, '../../.test-tmp');
      fs.mkdirSync(dir, { recursive: true });
      await require('./lib/purpose-controlled.cjs').runControlled({
        keys: cases,
        snapshots,
        users,
        service,
        model,
        report,
        checkpoint: () =>
          fs.writeFileSync(
            path.join(dir, `controlled-preview-checkpoint-${process.pid}.json`),
            JSON.stringify(report, null, 2),
          ),
      });
    } else if (run)
      for (const selected of cases.flatMap((c) => Array(repeat).fill(c))) {
        const [key, index] = selected.split(':');
        if (mapMode) {
          report.phase = 'activity-map:' + key;
          const result = await service.buildMap(users[key], {
            businessNumber: snapshots[key].businessNumber,
            profileSnapshotId: snapshots[key].profileSnapshotId,
          });
          report.results.push({ case: selected, ...result });
          console.log(
            JSON.stringify({
              case: selected,
              modelCalled: result.modelCalled,
              summary: result.map.summary,
              activities: result.map.activities.map((a) => ({
                label: a.label,
                basis: a.basis,
              })),
              resources: result.map.resources.map((r) => r.label),
              unknowns: result.map.unknowns.map((u) => u.question),
            }),
          );
          continue;
        }

        const payment = waitingOnboardingFixture(key).payments[+index - 1];
        if (!payment) throw Error('UNKNOWN_CASE');
        const row = snapshots[key].rows.find(
          (r) => r.externalId === payment.fixtureId,
        );
        if (!row) throw Error('DEMO_TRANSACTION_NOT_COLLECTED');
        if (compareMode && row.amount >= 0) {
          report.results.push({
            case: selected,
            merchant: row.merchant,
            skipped: 'incoming-not-an-expense',
          });
          continue;
        }
        report.phase = 'model:' + selected;
        const result = await service.decide(users[key], {
          businessNumber: snapshots[key].businessNumber,
          transactionId: row.id,
          snapshotId: row.snapshotId,
          ...(reply ? { answer: reply } : {}),
        });
        report.results.push({
          case: selected,
          merchant: row.merchant,
          ...result,
        });
        console.log(
          JSON.stringify({
            case: selected,
            modelCalled: result.modelCalled,
            purpose: result.decision.purpose,
            reason: result.decision.reason,
            question: result.decision.question,
          }),
        );
      }
    report.phase = 'fingerprint-after';
    report.after = await fingerprint();
    report.applicationStateUnchanged = report.before === report.after;
    if (!report.applicationStateUnchanged)
      throw Error('APPLICATION_STATE_CHANGED');
  } catch (error) {
    report.error = error.message;
    report.invalidOutput = error.previewOutput;
    process.exitCode = 1;
    console.error('DIAGNOSTIC_FAILED:' + error.message);
  } finally {
    if (report.before && !report.after && fingerprint) {
      try {
        report.after = await fingerprint();
        report.applicationStateUnchanged = report.before === report.after;
        if (!report.applicationStateUnchanged) process.exitCode = 1;
      } catch (error) {
        report.fingerprintError = error.message;
        process.exitCode = 1;
      }
    }
    report.completedAt = new Date().toISOString();
    const dir = path.join(__dirname, '../../.test-tmp');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'preview-diagnostic-' + Date.now() + '.json');
    fs.writeFileSync(file, JSON.stringify(report, null, 2));
    console.log(
      JSON.stringify({
        report: path.basename(file),
        applicationStateUnchanged: report.applicationStateUnchanged,
        completedCases: report.results.length,
        usageEvents: report.usage.length,
      }),
    );
    if (catalogDb?.isInitialized) await catalogDb.destroy();
    await pool.end();
    await closeQuotaPool();
  }
})();
