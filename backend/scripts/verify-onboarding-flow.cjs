'use strict';
// Explicit DEV demo-only acceptance runner. No AppModule, scheduler root, seed, sync or migrations.
const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
if (
  process.env.DB_DATABASE !== 'keepintax-dev' ||
  process.env.ONBOARDING_DEMO_ENABLED !== 'true' ||
  !['--inspect', '--run'].includes(process.argv[2])
)
  throw Error('DEV_DEMO_EXPLICIT_MODE_REQUIRED');
process.env.NODE_ENV = 'production';
process.env.SKIP_BOOT_SEED = 'true';
require('ts-node/register/transpile-only');
require('tsconfig-paths/register');
const { Test } = require('@nestjs/testing'),
  { TypeOrmModule } = require('@nestjs/typeorm'),
  { ConfigModule } = require('@nestjs/config'),
  { DataSource } = require('typeorm');
const {
  AgentHarnessModule,
} = require('../src/agent-harness/agent-harness.module');
const { SetupController } = require('../src/agent-onboarding/setup.controller');
const {
  AutoClassificationService,
  autoIdentity,
} = require('../src/auto-classification/auto-classification.service');
const {
  UnderstandingPreviewService,
} = require('../src/agent-onboarding/understanding-preview.service');
const {
  ONBOARDING_IDENTITIES,
} = require('../src/demo-data/onboarding/registration.fixture');
const { closeQuotaPool } = require('../src/ai-quota/quota-mysql');
const hash = (x) =>
  crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
(async () => {
  let app, db, lock;
  const report = {
    mode: process.argv[2],
    cases: [],
    started: new Date().toISOString(),
  };
  const dir = path.join(__dirname, '../../.test-tmp');
  fs.mkdirSync(dir, { recursive: true });
  const checkpoint = () =>
    fs.writeFileSync(
      path.join(dir, 'persisted-onboarding-' + process.pid + '.json'),
      JSON.stringify(report, null, 2),
    );
  try {
    db = new DataSource({
      type: 'mysql',
      host: process.env.DB_HOST,
      port: +process.env.DB_PORT,
      username: process.env.DB_USERNAME,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_DATABASE,
      entities: [path.join(__dirname, '../src/**/*.entity.ts')],
      synchronize: false,
      migrationsRun: false,
      timezone: 'Z',
      extra: { connectionLimit: 5 },
    });
    await db.initialize();
    if ((await db.query('SELECT DATABASE() db'))[0].db !== 'keepintax-dev')
      throw Error('DEV_DATABASE_REQUIRED');
    const repo = (name) =>
        db.getRepository(
          db.entityMetadatas.find((m) => m.name === name).target,
        ),
      service = (file, name) => require('../src/' + file)[name];
    const {
      SubscriptionAccessService,
    } = require('../src/billing/services/subscription-access.service');
    const access = new SubscriptionAccessService();
    const billing = {
      hasModuleAccess: async (owner, module) => {
        const [s] = await db.query(
          'SELECT status,billing_access_mode AS billingAccessMode,plan_id AS planId,trial_end AS trialEnd,current_period_end AS currentPeriodEnd,next_billing_date AS nextBillingDate,canceled_at AS canceledAt,ended_at AS endedAt FROM subscription WHERE firebase_id=?',
          [owner],
        );
        if (!s) return false;
        const [plan] = s.planId
          ? await db.query('SELECT modules FROM subscription_plan WHERE id=?', [
              s.planId,
            ])
          : [];
        if (plan && typeof plan.modules === 'string')
          plan.modules = JSON.parse(plan.modules);
        return access
          .resolveModulesAccess(s, plan, false, false)
          .includes(module);
      },
    };
    const domain = {
      assertAiAccess: async (user) => {
        if (
          user.firebaseId !== user.actorFirebaseId ||
          !(await billing.hasModuleAccess(user.firebaseId, 'AI'))
        )
          throw Error('AI_PERMISSION_REQUIRED');
      },
      assertAccessStillHolds: async (user) => {
        if (user.firebaseId !== user.actorFirebaseId)
          throw Error('OWNER_REQUIRED');
      },
      ownerBusinesses: async (user) =>
        repo('Business').find({ where: { firebaseId: user.firebaseId } }),
      resolveBusiness: async (user, number) => {
        const business = await repo('Business').findOne({
          where: { firebaseId: user.firebaseId, businessNumber: number },
        });
        if (!business) throw Error('BUSINESS_FORBIDDEN');
        return { business };
      },
    };
    const CatalogService = service(
        'bookkeeping/catalog.service',
        'CatalogService',
      ),
      CatalogContext = service(
        'bookkeeping/catalog-context.service',
        'CatalogContextService',
      );
    const catalog = new CatalogService(
      repo('Category'),
      repo('SubCategory'),
      repo('BookingAccount'),
      repo('AccountingSection'),
      undefined,
      db,
      repo('Expense'),
      repo('User'),
      repo('Business'),
    );
    const contexts = new CatalogContext(
      repo('Delegation'),
      repo('User'),
      repo('Business'),
    );
    const Shared = service('shared/shared.service', 'SharedService'),
      shared = new Shared(
        repo('SettingDocuments'),
        repo('Delegation'),
        repo('User'),
      );
    const Expenses = service('expenses/expenses.service', 'ExpensesService'),
      expenses = new Expenses(
        shared,
        repo('Expense'),
        repo('User'),
        repo('Supplier'),
        repo('Business'),
        repo('ClassifiedTransactions'),
        repo('ExtractedDocument'),
        repo('ReportWorkflow'),
        undefined,
        db,
        undefined,
        undefined,
        catalog,
        contexts,
      );
    const Processing = service(
        'transactions/transaction-processing.service',
        'TransactionProcessingService',
      ),
      processing = new Processing(
        repo('SlimTransaction'),
        repo('FullTransactionCache'),
        repo('UserTransactionCacheState'),
        repo('ClassifiedTransactions'),
        repo('Source'),
        repo('Bill'),
        repo('Business'),
        repo('Expense'),
        undefined,
        shared,
        undefined,
        db,
        expenses,
      );
    const Classification = service(
        'agent-harness/agent-classification.service',
        'AgentClassificationService',
      ),
      classification = new Classification(
        domain,
        processing,
        catalog,
        contexts,
        db,
        billing,
        shared,
      );
    const Profiles = service(
        'agent-onboarding/onboarding.service',
        'OnboardingService',
      ),
      profiles = new Profiles(db, domain);
    const Costs = service('ai-costs/ai-costs.service', 'AiCostsService'),
      costs = new Costs(db);
    const understanding = new UnderstandingPreviewService(
      profiles,
      domain,
      costs,
      db,
    );
    const Preview = service(
        'classification-preview/preview.service',
        'ClassificationPreviewService',
      ),
      Model = service(
        'classification-preview/preview.model',
        'PurposePreviewModel',
      ),
      PreviewCatalog = service(
        'classification-preview/preview-catalog',
        'PreviewCatalog',
      );
    const preview = new Preview(
      db,
      domain,
      new Model(costs),
      new PreviewCatalog(catalog, contexts),
    );
    const setup = new SetupController(
      profiles,
      domain,
      db,
      undefined,
      undefined,
      understanding,
    );
    const automation = new AutoClassificationService(
      db,
      domain,
      classification,
      processing,
      catalog,
      contexts,
      billing,
      undefined,
      preview,
    );
    if (process.argv[2] === '--run') {
      lock = db.createQueryRunner();
      await lock.connect();
      const [got] = await lock.query(
        "SELECT GET_LOCK('keepintax:auto-classification:v1',15) AS acquired",
      );
      if (Number(got.acquired) !== 1) throw Error('AUTOMATION_WORKER_BUSY');
    }
    const owners = ['exempt', 'licensed'].map(
      (k) => 'onboarding-demo-' + k + '-v1',
    );
    const others = () =>
      db.query(
        "SELECT userId,COUNT(*) n,SUM(CRC32(CONCAT_WS('|',externalTransactionId,category,subCategory,sub_category_id,classificationSource))) checksum FROM slim_transactions WHERE userId NOT IN (?,?) GROUP BY userId ORDER BY userId",
        owners,
      );
    report.othersBefore = hash(await others());
    const cases = process.argv[3]
      ? process.argv[3].split(',')
      : ['exempt', 'licensed'];
    if (
      cases.some((k) => !['exempt', 'licensed'].includes(k)) ||
      new Set(cases).size !== cases.length
    )
      throw Error('BOUNDED_DEMO_CASES');
    for (const key of cases) {
      const owner = 'onboarding-demo-' + key + '-v1',
        identity = ONBOARDING_IDENTITIES[key],
        user = autoIdentity(owner),
        req = { user: { firebaseId: owner } };
      const [account] = await db.query(
        'SELECT email,hasOpenBanking FROM user WHERE firebaseId=? AND role=?',
        [owner, 'REGULAR'],
      );
      if (!account || account.email !== identity.email)
        throw Error('DEMO_IDENTITY_REQUIRED');
      const state = await setup.read(req, identity.id);
      const entry = {
        demo: key,
        business: identity.id,
        connected: account.hasOpenBanking,
        missing: state.missing,
        approved: state.businessUnderstood,
        bills: state.bills.map((b) => ({
          id: b.id,
          name: b.name,
          purpose: b.usageType,
        })),
        unassigned: state.unassigned,
      };
      report.cases.push(entry);
      checkpoint();
      console.log(
        JSON.stringify({
          demo: key,
          stage: 'inspect',
          missing: state.missing.length,
          unassigned: state.unassigned.length,
          approved: state.businessUnderstood,
          connected: account.hasOpenBanking,
        }),
      );
      if (process.argv[2] !== '--run') {
        entry.pendingSnapshotCount = (
          await preview.readForAutomation(user, identity.id)
        ).rows.length;
        entry.result = await automation.onboardingResult(user, identity.id);
        const saved = await db.query(
          'SELECT s.sub_category_id AS subCategoryId,s.category,s.subCategory,s.classificationSource,sub.isPrivate,a.recognitionType,a.reportScope FROM slim_transactions s JOIN sub_category sub ON sub.id=s.sub_category_id LEFT JOIN booking_account a ON a.id=sub.accountId WHERE s.userId=?',
          [owner],
        );
        if (
          saved.some((r) => !r.subCategoryId || !r.category || !r.subCategory)
        )
          throw Error('PERSISTED_CATEGORY_MISSING');
        const recognized = saved.filter(
          (r) =>
            !r.isPrivate &&
            r.recognitionType === 'RECOGNIZED' &&
            r.reportScope === 'pnl',
        );
        if (
          entry.result.rows.some(
            (r) =>
              !recognized.some(
                (s) => s.subCategoryId === Number(r.subCategoryId),
              ),
          )
        )
          throw Error('PRIVATE_OR_UNRECOGNIZED_DISPLAYED');
        entry.savedCount = saved.length;
        entry.systemCount = saved.filter(
          (r) => r.classificationSource === 'SYSTEM',
        ).length;
        console.log(
          JSON.stringify({
            demo: key,
            stage: 'verified-results',
            saved: entry.savedCount,
            system: entry.systemCount,
            recognized: entry.result.rows.length,
          }),
        );
        checkpoint();
        continue;
      }
      entry.before = {};
      for (const table of [
        'full_transactions_cache',
        'slim_transactions',
        'bill',
        'source',
      ])
        entry.before[table] = await db.query(
          'SELECT * FROM ' + table + ' WHERE userId=? ORDER BY id',
          [owner],
        );
      checkpoint();
      await setup.defaults(req, { businessNumber: identity.id });
      const second = await setup.defaults(req, { businessNumber: identity.id });
      entry.defaultAccountIds = second.bills.map((b) => b.id);
      if (state.businessUnderstood) {
        const [approved] = await db.query(
          "SELECT ch.proposal_id FROM agent_onboarding_profiles p JOIN agent_onboarding_facts f ON f.profile_id=p.id AND f.status='active' AND f.value_text IS NOT NULL AND f.statement LIKE 'פרופיל עסקי מאושר: %' JOIN agent_onboarding_changes ch ON ch.id=f.change_id WHERE p.owner_uid=? AND p.scope_key=?",
          [owner, identity.id],
        );
        if (!approved) throw Error('APPROVED_PROPOSAL_MISSING');
        await understanding.requeue(owner, identity.id, approved.proposal_id);
        entry.approvalReplayed = true;
      } else {
        let preview = await understanding.preview(user, {
          businessNumber: identity.id,
          version: state.version,
          answers: state.answers,
        });
        entry.understanding = [preview.output];
        checkpoint();
        for (
          let i = 0;
          preview.output.status === 'clarification_needed' && i < 2;
          i++
        ) {
          const reply =
            key === 'exempt'
              ? 'העסק שלי מספק עריכה לשונית והגהה למסמכים. אני עובדת מהבית, לבד, בלי רכב ובלי רכישת חומרי גלם.'
              : 'העסק מספק תחזוקה ותיקון מחשבים ורשתות ללקוחות. אני עובד מהבית ומהמשרד, עם עובדים ורכב עסקי, ורוכש חלקי מחשב וכבלים לתיקוני לקוחות.';
          preview = await understanding.preview(user, {
            businessNumber: identity.id,
            version: state.version,
            continuation: preview.continuation,
            reply,
          });
          entry.understanding.push(preview.output);
          checkpoint();
        }
        if (preview.output.status !== 'ready')
          throw Error('UNDERSTANDING_NOT_READY:' + key);
        await understanding.accept(user, {
          businessNumber: identity.id,
          continuation: preview.continuation,
        });
      }
      const accepted = await setup.read(req, identity.id);
      if (!accepted.businessUnderstood) throw Error('APPROVAL_NOT_SAVED');
      await automation.authorizeOnboarding(user, identity.id);
      const [pref] = await db.query(
        'SELECT version FROM agent_auto_preferences WHERE owner_uid=?',
        [owner],
      );
      const started = Date.now();
      await automation.processApprovedBatch(
        owner,
        identity.id,
        Number(pref.version),
      );
      entry.elapsedMs = Date.now() - started;
      entry.result = await automation.onboardingResult(user, identity.id);
      entry.saved = await db.query(
        'SELECT externalTransactionId,sub_category_id AS subCategoryId,category,subCategory,classificationSource FROM slim_transactions WHERE userId=? ORDER BY id',
        [owner],
      );
      entry.items = await db.query(
        'SELECT state,COUNT(*) count FROM agent_auto_items WHERE owner_uid=? GROUP BY state',
        [owner],
      );
      if (
        entry.saved.some(
          (r) => !r.subCategoryId || !r.category || !r.subCategory,
        )
      )
        throw Error('INVALID_PERSISTED_CATEGORY');
      const before = hash(entry.saved);
      await automation.processApprovedBatch(
        owner,
        identity.id,
        Number(pref.version),
      );
      const after = await db.query(
        'SELECT externalTransactionId,sub_category_id AS subCategoryId,category,subCategory,classificationSource FROM slim_transactions WHERE userId=? ORDER BY id',
        [owner],
      );
      if (hash(after) !== before) throw Error('REPEAT_CHANGED_CLASSIFICATION');
      checkpoint();
      console.log(
        JSON.stringify({
          demo: key,
          stage: 'classified',
          ms: entry.elapsedMs,
          saved: entry.saved.length,
          recognized: entry.result.rows.length,
          items: entry.items,
        }),
      );
    }
    report.othersUnchanged = report.othersBefore === hash(await others());
    if (!report.othersUnchanged) throw Error('OTHER_OWNERS_CHANGED');
  } catch (error) {
    report.error = error.message;
    report.stack = error.stack;
    process.exitCode = 1;
    console.error('ONBOARDING_VERIFICATION_FAILED:' + error.message);
  } finally {
    report.finished = new Date().toISOString();
    checkpoint();
    if (lock) {
      await lock
        .query("SELECT RELEASE_LOCK('keepintax:auto-classification:v1')")
        .catch(() => {});
      await lock.release();
    }
    if (app) await app.close();
    if (db?.isInitialized) await db.destroy();
    await closeQuotaPool();
    console.log(
      JSON.stringify({
        report: 'persisted-onboarding-' + process.pid + '.json',
        error: report.error,
        othersUnchanged: report.othersUnchanged,
      }),
    );
  }
})();
