'use strict';
// Explicit database selection, private verified backup, additive backfill, then separate contraction.
// Never boots Nest, synchronizes TypeORM or contacts a payment provider.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const LEGACY = ['custom_monthly_price_agorot','custom_monthly_price_including_vat_agorot','custom_price_start_date','custom_price_end_date'];
const CHECKS = ['ck_subscription_custom_price','ck_subscription_custom_gross_price','ck_subscription_custom_window'];
const json = value => typeof value === 'string' ? JSON.parse(value) : value;
const validDate = value => value == null || (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value);
function canonicalPrices(value) {
  const prices = json(value) ?? [];
  if (!Array.isArray(prices) || prices.length > 100) throw Error('REFUSED: invalid price array');
  const result = prices.map(p => {
    if (!p || typeof p !== 'object') throw Error('REFUSED: invalid price entry');
    const oldShape = p.amountAgorot === undefined && p.amountIncludingVatAgorot !== undefined;
    const price = { planId:p.planId, amountAgorot:oldShape ? p.amountIncludingVatAgorot : p.amountAgorot,
      vatBasis:oldShape ? 'INCLUSIVE' : p.vatBasis, startDate:p.startDate ?? null, endDate:p.endDate ?? null };
    if (!Number.isSafeInteger(price.planId) || price.planId < 1 || !Number.isSafeInteger(price.amountAgorot) || price.amountAgorot < 0 || price.amountAgorot > 100000000 ||
      !['INCLUSIVE','EXCLUSIVE'].includes(price.vatBasis) || !validDate(price.startDate) || !validDate(price.endDate) ||
      (price.startDate && price.endDate && price.startDate > price.endDate)) throw Error('REFUSED: invalid price terms');
    return price;
  });
  if (new Set(result.map(p=>p.planId)).size !== result.length) throw Error('REFUSED: duplicate plan prices');
  return result;
}
function migrateRow(row, plans) {
  const existing = json(row.custom_plan_prices);
  const net = row.custom_monthly_price_agorot, gross = row.custom_monthly_price_including_vat_agorot;
  if (net != null && gross != null) throw Error('REFUSED: both legacy price bases set');
  // Non-null array is already authoritative in the first feature revision.
  // Conflicting legacy values must be reviewed, never silently discarded.
  let result = canonicalPrices(existing);
  if (net != null || gross != null) {
    if (!Number.isSafeInteger(row.plan_id) || row.plan_id < 1) throw Error('REFUSED: legacy personal price has no current plan');
    const legacy = canonicalPrices([{ planId:row.plan_id, amountAgorot:gross ?? net, vatBasis:gross != null ? 'INCLUSIVE' : 'EXCLUSIVE',
      startDate:row.custom_price_start_date ?? null, endDate:row.custom_price_end_date ?? null }]);
    if (existing != null && JSON.stringify(result) !== JSON.stringify(legacy)) throw Error('REFUSED: conflicting legacy and per-plan prices');
    result = legacy;
  } else if (row.custom_price_start_date != null || row.custom_price_end_date != null) {
    throw Error('REFUSED: legacy dates without a personal price');
  }
  if (plans && result.some(p => !plans.has(p.planId))) throw Error('REFUSED: price references a missing plan');
  return result;
}
function comparable(rows, removed = []) {
  const omit = new Set(removed);
  return rows.map(row => Object.fromEntries(Object.keys(row).sort().filter(key=>!omit.has(key)).map(key=>[key,key==='custom_plan_prices'?json(row[key]):row[key]])));
}
function writeBackup(dir, name, data) {
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const file=path.join(dir,name), body=JSON.stringify(data,null,2);
  fs.writeFileSync(file,body,{flag:'wx',mode:0o600});
  const digest=crypto.createHash('sha256').update(body).digest('hex');
  fs.writeFileSync(file+'.sha256',digest+'\n',{flag:'wx',mode:0o600});
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),digest);
  return file;
}
function readBackup(file, database) {
  const body=fs.readFileSync(file), expected=fs.readFileSync(file+'.sha256','utf8').trim();
  assert.equal(crypto.createHash('sha256').update(body).digest('hex'),expected,'Backup checksum mismatch');
  const saved=JSON.parse(body);
  if(saved.database!==database || saved.kind!=='subscription-plan-prices-v2')throw Error('REFUSED: backup identity mismatch');
  return saved;
}
async function columns(db) {
  const [rows]=await db.query("SELECT COLUMN_NAME,DATA_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='subscription'");
  return new Map(rows.map(r=>[r.COLUMN_NAME,r.DATA_TYPE]));
}
async function readState(db) {
  const [rows]=await db.query('SELECT * FROM subscription ORDER BY id');
  const [plans]=await db.query('SELECT id FROM subscription_plan');
  const planIds=new Set(plans.map(p=>p.id));
  return { rows, expected:rows.map(row=>({id:row.id, prices:migrateRow(row,planIds)})) };
}
function verifyState(before, after, expected, removed=[]) {
  assert.deepEqual(comparable(after,['custom_plan_prices',...removed]),comparable(before,['custom_plan_prices',...removed]),'Unrelated subscription data changed');
  assert.deepEqual(after.map(row=>({id:row.id,prices:json(row.custom_plan_prices)})),expected,'Canonical price verification failed');
}
async function inspect(db) {
  const [[identity]]=await db.query('SELECT DATABASE() AS db,VERSION() AS version');
  if(!['keepintax-dev','keepintax-prod'].includes(identity.db))throw Error('REFUSED: unexpected database');
  if(!/^8\./.test(identity.version))throw Error('REFUSED: this migration requires MySQL 8 atomic DDL');
  const [triggers]=await db.query("SELECT TRIGGER_NAME FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() AND EVENT_OBJECT_TABLE='subscription'");
  if(triggers.length)throw Error('REFUSED: subscription triggers require separate review');
  const cols=await columns(db);
  if(!cols.has('id') || !cols.has('plan_id'))throw Error('REFUSED: subscription schema missing');
  const legacy=LEGACY.filter(c=>cols.has(c));
  if(legacy.length!==0 && legacy.length!==4)throw Error('REFUSED: partial legacy schema; resolve previous gross-price migration first');
  if(legacy.some((c,i)=>cols.get(c)!==(i<2?'int':'date')))throw Error('REFUSED: legacy column types differ');
  if(cols.has('custom_plan_prices') && cols.get('custom_plan_prices')!=='json')throw Error('REFUSED: target column is not JSON');
  const state=await readState(db);
  const [constraints]=await db.query("SELECT CONSTRAINT_NAME,CHECK_CLAUSE FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE()");
  const affectedChecks=constraints.filter(c=>LEGACY.some(name=>c.CHECK_CLAUSE.includes('`'+name+'`')));
  if(affectedChecks.some(c=>!CHECKS.includes(c.CONSTRAINT_NAME)))throw Error('REFUSED: unexpected dependent CHECK constraint');
  return {database:identity.db,mysqlVersion:identity.version,rows:state.rows.length,
    legacyColumns:legacy,hasTarget:cols.has('custom_plan_prices'),personalPrices:state.expected.reduce((n,r)=>n+r.prices.length,0),
    netPrices:state.expected.reduce((n,r)=>n+r.prices.filter(p=>p.vatBasis==='EXCLUSIVE').length,0),
    datedPrices:state.expected.reduce((n,r)=>n+r.prices.filter(p=>p.startDate||p.endDate).length,0),affectedChecks:affectedChecks.map(c=>c.CONSTRAINT_NAME)};
}
async function apply(db, backupDir) {
  const summary=await inspect(db);
  if(!summary.legacyColumns.length) {
    if(!summary.hasTarget)throw Error('REFUSED: no pricing schema');
    return {...summary,alreadyContracted:true};
  }
  let locked=false;
  try {
    await db.query('LOCK TABLES subscription WRITE, subscription_plan READ');locked=true;
    const state=await readState(db);
    const [[schema]]=await db.query('SHOW CREATE TABLE subscription');
    const stamp=new Date().toISOString().replace(/[:.]/g,'-');
    const backup=writeBackup(backupDir,'subscription-plan-prices-'+stamp+'.json',{
      kind:'subscription-plan-prices-v2',database:summary.database,createdAt:new Date().toISOString(),
      schema:schema['Create Table'],rows:state.rows,expected:state.expected});
    // DDL releases table locks: re-lock and compare the entire original snapshot.
    if(!summary.hasTarget) {
      await db.query('ALTER TABLE subscription ADD COLUMN custom_plan_prices JSON NULL');locked=false;
      await db.query('LOCK TABLES subscription WRITE, subscription_plan READ');locked=true;
    }
    const current=await readState(db);
    assert.deepEqual(comparable(current.rows,['custom_plan_prices']),comparable(state.rows,['custom_plan_prices']),'Concurrent writes detected');
    for(const entry of state.expected)await db.execute('UPDATE subscription SET custom_plan_prices=?, updated_at=updated_at WHERE id=?',[JSON.stringify(entry.prices),entry.id]);
    const [after]=await db.query('SELECT * FROM subscription ORDER BY id');
    verifyState(state.rows,after,state.expected);
    return {...summary,verified:true,backup,rowsCompared:after.length,personalPrices:state.expected.reduce((n,r)=>n+r.prices.length,0)};
  }finally{if(locked)await db.query('UNLOCK TABLES');}
}
async function contract(db, backupFile) {
  const saved=readBackup(backupFile,(await db.query('SELECT DATABASE() db'))[0][0].db);
  const cols=await columns(db);
  if(LEGACY.every(c=>!cols.has(c))) {
    const summary=await inspect(db);return {...summary,alreadyContracted:true};
  }
  const [constraints]=await db.query("SELECT CONSTRAINT_NAME,CHECK_CLAUSE FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE()");
  const drops=constraints.filter(c=>LEGACY.some(name=>c.CHECK_CLAUSE.includes('`'+name+'`')));
  if(drops.some(c=>!CHECKS.includes(c.CONSTRAINT_NAME)))throw Error('REFUSED: unexpected dependent CHECK constraint');
  let locked=false;
  try {
    await db.query('LOCK TABLES subscription WRITE, subscription_plan READ');locked=true;
    const [before]=await db.query('SELECT * FROM subscription ORDER BY id');
    verifyState(saved.rows,before,saved.expected);
    // Separate, verified pre-contraction snapshot. Source backup remains immutable.
    const contractBackup=writeBackup(path.dirname(backupFile),'before-contract-'+Date.now()+'.json',{
      kind:'subscription-plan-prices-v2',database:saved.database,rows:before,expected:saved.expected,schema:saved.schema});
    const quote=v=>v==null?'NULL':db.escape(v);
    const rollback=['-- Private rollback. Stop all writers. Re-add old fields BEFORE deploying old application code.',
      'USE `'+saved.database+'`;', 'ALTER TABLE subscription '+LEGACY.map((c,i)=>'ADD COLUMN `'+c+'` '+(i<2?'INT':'DATE')+' NULL DEFAULT NULL').join(', ')+';',
      ...saved.rows.map(row=>'UPDATE subscription SET '+LEGACY.map(c=>'`'+c+'`='+quote(row[c]??null)).join(', ')+' WHERE id='+Number(row.id)+';'),
      ...drops.map(c=>'ALTER TABLE subscription ADD CONSTRAINT `'+c.CONSTRAINT_NAME+'` CHECK '+c.CHECK_CLAUSE+';')].join('\n');
    const rollbackFile=contractBackup+'.restore-legacy.sql';fs.writeFileSync(rollbackFile,rollback,{flag:'wx',mode:0o600});
    assert.equal(fs.readFileSync(rollbackFile,'utf8'),rollback);
    // MySQL 8 atomic DDL: checks and four columns are removed in one statement.
    await db.query('ALTER TABLE subscription '+[...drops.map(c=>'DROP CHECK `'+c.CONSTRAINT_NAME+'`'),...LEGACY.map(c=>'DROP COLUMN `'+c+'`')].join(', '));locked=false;
    await db.query('LOCK TABLES subscription READ');locked=true;
    const [after]=await db.query('SELECT * FROM subscription ORDER BY id');
    verifyState(before,after,saved.expected,LEGACY);
    const finalCols=await columns(db);
    assert(LEGACY.every(c=>!finalCols.has(c)) && finalCols.get('custom_plan_prices')==='json');
    return {database:saved.database,verified:true,rowsCompared:after.length,removedColumns:LEGACY,removedChecks:drops.map(c=>c.CONSTRAINT_NAME),backup:contractBackup,rollbackFile};
  }finally{if(locked)await db.query('UNLOCK TABLES');}
}
async function main() {
  const args=process.argv.slice(2), options={};
  for(let i=0;i<args.length;i++){
    if(['--inspect','--apply','--contract','--maintenance-confirmed'].includes(args[i]))options[args[i]]=true;
    else if(['--database','--env-file','--backup-dir','--backup'].includes(args[i]) && args[i+1] && !args[i+1].startsWith('--'))options[args[i]]=args[++i];
    else throw Error('REFUSED: unsupported or incomplete argument');
  }
  const mode=['--inspect','--apply','--contract'].filter(key=>options[key]);
  if(mode.length!==1 || !['keepintax-dev','keepintax-prod'].includes(options['--database']))throw Error('REFUSED: select one mode and an explicit supported database');
  if(mode[0]!=='--inspect' && !options['--maintenance-confirmed'])throw Error('REFUSED: stop all API/worker/scheduler/admin writers before mutation');
  if(options['--apply'] && !options['--backup-dir'])throw Error('REFUSED: private backup directory required');
  if(options['--contract'] && !options['--backup'])throw Error('REFUSED: verified additive backup required');
  const cfg=require('dotenv').parse(fs.readFileSync(path.resolve(options['--env-file']||path.join(__dirname,'../.env'))));
  if(cfg.DB_DATABASE!==options['--database'])throw Error('REFUSED: environment database does not match explicit target');
  const db=await require('mysql2/promise').createConnection({host:cfg.DB_HOST,port:Number(cfg.DB_PORT||3306),user:cfg.DB_USERNAME,password:cfg.DB_PASSWORD,database:options['--database'],dateStrings:true,connectTimeout:15000,multipleStatements:false});
  let lock=false;
  try {
    const [[identity]]=await db.query('SELECT DATABASE() db');if(identity.db!==options['--database'])throw Error('REFUSED: runtime target mismatch');
    await db.query('SET SESSION lock_wait_timeout=15');
    if(mode[0]!=='--inspect'){
      const [[result]]=await db.execute('SELECT GET_LOCK(?,15) acquired',[identity.db+':subscription-plan-prices-v2']);
      if(Number(result.acquired)!==1)throw Error('REFUSED: migration lock unavailable');lock=true;
    }
    const result=options['--inspect']?await inspect(db):options['--apply']?await apply(db,path.resolve(options['--backup-dir'])):await contract(db,path.resolve(options['--backup']));
    console.log(JSON.stringify({mode:mode[0].slice(2),...result},null,2));
  }finally{if(lock)await db.execute('SELECT RELEASE_LOCK(?)',[options['--database']+':subscription-plan-prices-v2']).catch(()=>{});await db.end();}
}
function publicFailure(error) {
  // Assertion diffs can contain the backed-up user records. Never print them.
  const message=String(error.message || '').split(/\r?\n/)[0];
  return error.code || (/^(REFUSED:|Backup checksum|Concurrent writes|Unrelated subscription|Canonical price)/.test(message)
    ? message : 'Migration verification failed; inspect private backup and stop before contraction');
}
module.exports={LEGACY,canonicalPrices,migrateRow,verifyState,inspect,apply,contract,readBackup,publicFailure};
if(require.main===module)main().catch(error=>{console.error(publicFailure(error));process.exitCode=1;});
