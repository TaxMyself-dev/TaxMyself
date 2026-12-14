// Run from backend with node -r ts-node/register/transpile-only -r tsconfig-paths/register.
require('reflect-metadata');
require('dotenv').config({ override: true });
const { performance } = require('node:perf_hooks');
const { createPool } = require('mysql2/promise');
const { AiCostsService } = require('../src/ai-costs/ai-costs.service');
const { agentModel } = require('../src/ai-quota/ai-config');
const { OpenAiQuotaCoordinator } = require('../src/ai-quota/openai-quota');
const { mysqlQuotaStore } = require('../src/ai-quota/quota-mysql');
const { PurposePreviewModel } = require('../src/classification-preview/preview.model');
const { withPerformanceProbe } = require('../src/shared/performance-probe');

const catalog = [
  [11, 'עסק', 'תוכנה ומנויים'],
  [12, 'עסק', 'ציוד משרדי והדפסות'],
  [13, 'עסק', 'שירותי תרגום מקבלני משנה'],
  [21, 'פרטי', 'מצרכים למשק הבית'],
  [22, 'פרטי', 'ספורט ופנאי'],
].map(([subCategoryId, categoryName, subCategoryName]) => ({
  subCategoryId, categoryId: subCategoryId < 20 ? 1 : 2, categoryName,
  subCategoryName, isPrivate: subCategoryId >= 20,
  mappingStatus: subCategoryId >= 20 ? 'private' : 'ready',
  reportScope: subCategoryId >= 20 ? null : 'pnl',
}));

// Synthetic reference labels based on explicit facts or a deliberately missing fact.
const cases = [
  ['מנוי לתוכנת תרגום של הסטודיו', 'business', 11],
  ['הדפסת חוברות מתורגמות למסירה ללקוח הסטודיו', 'business', 12],
  ['מתרגם עצמאי לתרגום מסמך בפרויקט לקוח', 'business', 13],
  ['קניות מזון לארוחות המשפחה בבית', 'private', 21],
  ['מנוי חדר כושר אישי לשעות הפנאי', 'private', 22],
  ['חיוב בכרטיס ללא פרטי ספק או מוצר', 'clarify'],
  ['רישיון לתוכנת ניהול זיכרון תרגום להזמנות הסטודיו', 'business', 11],
  ['רכישת נייר ומחסניות דיו למדפסת של משרד התרגום', 'business', 12],
  ['תשלום למתרגמת פרילנס שתירגמה חוזה עבור לקוח', 'business', 13],
  ['פירות וירקות לשימוש פרטי של בני הבית', 'private', 21],
  ['כרטיסים לבריכת השחייה לבילוי משפחתי פרטי', 'private', 22],
  ['אמזון — אין פירוט על המוצר או השימוש', 'clarify'],
  ['מנוי עסקי לתוכנה לחילוץ טקסט ממסמכי תרגום של לקוחות', 'business', 11],
  ['הדפסת מסמכים לתיקי פרויקטי תרגום במשרד', 'business', 12],
  ['שירות תרגום משפטי מקבלן משנה להזמנה של לקוח', 'business', 13],
  ['קניות מזון לארוחת חג בבית המשפחה', 'private', 21],
  ['רכישת כרטיס אישי למשחק כדורסל לצורך בילוי', 'private', 22],
  ['ספק רב תחומי — התיאור מכיל רק מספר הזמנה', 'clarify'],
];
const story = 'סטודיו לתרגום מסמכים עבור לקוחות עסקיים';
const edgeCases = [
  ['הוצאה עסקית של הסטודיו. בהזמנה חסר אם נרכש מנוי תוכנה או ציוד משרדי', 'business', null, 'clarify'],
  ['עסקה אחת כוללת נייר למשרד התרגום ומצרכי מזון למשפחה, ללא פירוט הסכומים', 'mixed', null, 'clarify'],
  ['פרמיה לביטוח רכב פרטי משפחתי שאינו משמש לעבודה', 'private', null, 'unavailable'],
  ['חשבון ביתי; שירות קבלן משנה לתרגום תעודה עבור לקוח שמשלם לסטודיו', 'business', 13],
  ['תשלום של הסטודיו עבור פרסום העסק ברדיו', 'business', null, 'unavailable'],
  ['חנות כלבו; ההזמנה עשויה להיות מצרכים לבית או מדפסת לסטודיו ואין פירוט', 'clarify', null, 'clarify'],
];
const entriesFor = (fixture) => fixture.map(([description], id) => ({
  id,
  input: {
    amount: -(id + 3) * 17, currency: 'ILS', catalog,
    activityMap: {
      summary: story, offerings: [], activities: [],
      operatingContext: [], resources: [], unknowns: [],
    },
    sources: [{ id: 'profile:activity', text: story }, { id: 'transaction', text: description }],
  },
}));
const elapsed = (start) => Math.round(performance.now() - start);

function score(rows, fixture) {
  return rows.map(({ id, decision, error }) => {
    if (!decision) return { id, error };
    const [, purpose, categoryId, expectedStatus] = fixture[id];
    const question = decision.question || decision.classification?.question;
    const needsQuestion = purpose === 'clarify' || expectedStatus === 'clarify';
    return {
      id,
      purposeCorrect: decision.purpose === purpose,
      categoryCorrect: categoryId == null
        ? decision.classification?.subCategoryId == null &&
          (!expectedStatus || decision.classification?.status === expectedStatus)
        : decision.classification?.status === 'selected' &&
          decision.classification?.subCategoryId === categoryId,
      clarificationCorrect: Boolean(question) === needsQuestion,
      purpose: decision.purpose,
      subCategoryId: decision.classification?.subCategoryId,
      categoryStatus: decision.classification?.status,
      question,
    };
  });
}

async function main() {
  const env = process.env;
  if (env.DB_DATABASE !== 'keepintax-dev' || !env.OPENAI_API_KEY ||
      env.AI_COST_ENVIRONMENT !== 'development' || env.AI_COST_TRACKING_ENABLED !== 'true')
    throw Error('DEV_MODEL_OR_COST_TRACKING_NOT_CONFIGURED');
  const { Connector } = require(env.KEEPINTAX_DIAGNOSTIC_SQL_CONNECTOR);
  const connector = new Connector();
  let pool;
  try {
    const options = await connector.getOptions({
      instanceConnectionName: env.KEEPINTAX_RESET_CONNECTION,
      ipType: env.KEEPINTAX_RESET_IPTYPE,
    });
    pool = createPool({
      ...options, user: env.DB_USERNAME, password: env.DB_PASSWORD,
      database: env.DB_DATABASE, connectionLimit: 2, connectTimeout: 12000,
    });
    const query = async (sql, params) => (await pool.query(sql, params))[0];
    if ((await query('SELECT DATABASE() AS db'))[0].db !== 'keepintax-dev')
      throw Error('DEV_DATABASE_REQUIRED');
    const coordinator = new OpenAiQuotaCoordinator(mysqlQuotaStore(pool));
    const costs = new AiCostsService({ query });
    const plan = [
      ['original', false], ['original', true], ['original', true], ['original', false],
      ['edge', true], ['edge', false],
    ];
    console.info(JSON.stringify({ model: agentModel(), plan }));
    for (const [index, [cohort, compact]] of plan.entries()) {
      const fixture = cohort === 'edge' ? edgeCases : cases;
      const entries = entriesFor(fixture);
      const phases = {};
      let units;
      const model = new PurposePreviewModel({
        measure: (owner, call, work) => costs.measure(owner, call, (report) =>
          work((usage) => {
            units = usage.units;
            return report(usage);
          })),
      });
      const start = performance.now();
      const run = { run: index + 1, cohort, rows: entries.length, variant: compact ? 'compact' : 'baseline' };
      try {
        const rows = await withPerformanceProbe(({ phase, ms }) => {
          phases[phase] = (phases[phase] || 0) + ms;
        }, () => model.decideMany(entries, async () => {}, {}, { compact, coordinator }));
        const scores = score(rows, fixture);
        Object.assign(run, {
          purposeCorrect: scores.filter(row => row.purposeCorrect).length,
          categoryCorrect: scores.filter(row => row.categoryCorrect).length,
          clarificationCorrect: scores.filter(row => row.clarificationCorrect).length,
          validRows: scores.filter(row => !row.error).length,
          questions: scores.filter(row => row.question).map(row => [row.id, row.question]),
          mismatches: scores.filter(row =>
            !row.purposeCorrect || !row.categoryCorrect || !row.clarificationCorrect),
        });
      } catch (error) {
        Object.assign(run, {
          failure: /^[A-Z0-9_]+$/.test(error.message) ? error.message : error.code || error.name,
          httpStatus: error.providerHttpStatus,
          providerOutcome: error.providerOutcome,
        });
      }
      console.info(JSON.stringify({ ...run, elapsedMs: elapsed(start), phases, units }));
      if (run.failure && !phases['provider.headers']) {
        process.exitCode = 1;
        break;
      }
    }
  } finally {
    await pool?.end();
    connector.close();
  }
}

main().catch(error => {
  console.error(/^[A-Z0-9_]+$/.test(error.message) ? error.message : error.code || error.name);
  process.exitCode = 1;
});
