'use strict';
// One bounded synthetic bakery profile. Never saves an application profile or classifies transactions.
const fs = require('fs'),
  path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
require('ts-node/register/transpile-only');
require('tsconfig-paths/register');
const mysql = require('mysql2/promise');
const {
  PurposePreviewModel,
} = require('../src/classification-preview/preview.model');
const { AiCostsService } = require('../src/ai-costs/ai-costs.service');
const { closeQuotaPool } = require('../src/ai-quota/quota-mysql');
if (process.argv.length !== 3 || process.argv[2] !== '--bakery')
  throw Error('Use --bakery');
if (
  process.env.DB_DATABASE !== 'keepintax-dev' ||
  process.env.ONBOARDING_DEMO_ENABLED !== 'true'
)
  throw Error('DEV_DEMO_ONLY');
const sources = [
  {
    id: 'profile:activity',
    text: 'אפיית עוגות בהזמנה אישית לימי הולדת ולאירועים.',
  },
  { id: 'profile:workplace', text: 'העבודה מתבצעת במטבח ביתי.' },
  { id: 'profile:materials', text: 'קמח, ביצים, חמאה, שוקולד ואריזות לעוגות.' },
  { id: 'profile:employees', text: 'עובדת לבד, ללא עובדים נוספים.' },
  { id: 'profile:vehicle', text: 'אין רכב שמשמש את העסק.' },
  {
    id: 'profile:fact:workflow',
    text: 'תיאום ההזמנות מול הלקוחות, הכנת הבלילה, אפייה, קישוט ואריזה. הלקוחות אוספים את העוגות בעצמם.',
  },
];
(async () => {
  const pool = mysql.createPool({
    host: process.env.DB_HOST,
    port: +process.env.DB_PORT,
    user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE,
    connectionLimit: 1,
  });
  const report = { synthetic: true, case: 'home-bakery', sources, usage: [] };
  try {
    const [[db]] = await pool.query('SELECT DATABASE() db');
    if (db.db !== 'keepintax-dev') throw Error('ACTUAL_DEV_DATABASE_REQUIRED');
    const [[owner]] = await pool.query(
      'SELECT u.email,u.role,d.fixture_key,d.business_number FROM user u JOIN demo_connection_attempt d ON d.owner_uid=u.firebaseId AND d.id=? WHERE u.firebaseId=?',
      ['owner:onboarding-demo-exempt-v1', 'onboarding-demo-exempt-v1'],
    );
    if (
      !owner ||
      owner.email !== 'demo+onboarding-exempt@keepintax.local' ||
      String(owner.role) !== 'REGULAR' ||
      owner.fixture_key !== 'exempt' ||
      owner.business_number !== '999410012'
    )
      throw Error('DEMO_COST_OWNER_MISMATCH');
    const cost = new AiCostsService({
      query: async (sql, args) => {
        if (
          !/^(INSERT INTO ai_cost_events\b|UPDATE ai_cost_events\b)/i.test(
            sql.trim(),
          )
        )
          throw Error('COST_METADATA_ONLY');
        const [rows] = await pool.query(sql, args);
        return rows;
      },
    });
    const measured = {
      measure: (owner, event, work) =>
        cost.measure(owner, event, (reportUsage) =>
          work(async (u) => {
            report.usage.push(u.units);
            await reportUsage(u);
          }),
        ),
    };
    report.map = await new PurposePreviewModel(measured).activityMap(
      sources,
      [],
      async () => {},
      {
        owner: 'onboarding-demo-exempt-v1',
        actor: 'onboarding-demo-exempt-v1',
        business: '999410012',
      },
    );
    console.log(
      JSON.stringify({
        case: report.case,
        map: report.map,
        usage: report.usage,
      }),
    );
  } catch (e) {
    report.error = e.message;
    console.error('BAKERY_MAP_FAILED:' + e.message);
    process.exitCode = 1;
  } finally {
    const dir = path.join(__dirname, '../../.test-tmp');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'activity-map-bakery-' + Date.now() + '.json'),
      JSON.stringify(report, null, 2),
    );
    await pool.end();
    await closeQuotaPool();
  }
})().catch((e) => {
  console.error(e.code || e.message);
  process.exitCode = 1;
});
