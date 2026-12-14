'use strict';
// Explicit functional acceptance on one registered DEV demo; never bootstrap AppModule.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {performance}=require('node:perf_hooks');
require('dotenv').config({path:path.join(__dirname,'../.env'),quiet:true});
const mode=process.argv[2],key=process.argv[3];
if(!['--inspect','--run'].includes(mode)||!['exempt','licensed'].includes(key)||process.argv.length!==4||process.env.DB_DATABASE!=='keepintax-dev'||process.env.ONBOARDING_DEMO_ENABLED!=='true') throw Error('EXPLICIT_REGISTERED_DEV_DEMO_REQUIRED');
process.env.NODE_ENV='production';process.env.SKIP_BOOT_SEED='true';
require('ts-node/register/transpile-only');require('tsconfig-paths/register');
const {DataSource}=require('typeorm');
const {guardQuery,restoreDisabled}=require('./lib/initial-classification-guard.cjs');
const load=(p,n)=>require('../src/'+p)[n];
const {ONBOARDING_IDENTITIES}=require('../src/demo-data/onboarding/registration.fixture');
const {assertDemoIdentity}=require('../src/demo-data/onboarding/connection.domain');
const {AutoClassificationService,autoIdentity}=require('../src/auto-classification/auto-classification.service');
const {withPerformanceProbe}=require('../src/shared/performance-probe');
const {closeQuotaPool}=require('../src/ai-quota/quota-mysql');
const owner='onboarding-demo-'+key+'-v1',business=ONBOARDING_IDENTITIES[key].id,user=autoIdentity(owner);
const report={revision:require('node:child_process').execFileSync('git',['rev-parse','HEAD'],{cwd:path.join(__dirname,'../..'),encoding:'utf8'}).trim(),mode,key,startedAt:new Date().toISOString(),phases:{},modelCalls:{map:0,bulk:0},errors:[],workerLocks:0};
const dir=path.join(__dirname,'../../.test-tmp'),runId=crypto.randomUUID(),file=path.join(dir,'initial-classification-flow-'+runId+'.json');
fs.mkdirSync(dir,{recursive:true});
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(v)??'undefined').digest('hex');
const checkpoint=()=>fs.writeFileSync(file,JSON.stringify(report,null,2));
let db,preflightLock,restoreVersion,write=false,phase='inspect';
function fail(message){throw Error(message);}
async function measure(name,work){const start=performance.now();try{return await work();}finally{report.phases[name]=(report.phases[name]||0)+performance.now()-start;checkpoint();}}
function observe(obj,name,label){const original=obj[name].bind(obj);obj[name]=(...args)=>measure(label,async()=>{try{return await original(...args);}catch(e){report.errors.push({phase:label,name:e.name,code:e.code||null,message:String(e.message).slice(0,300)});throw e;}});}
(async()=>{
  try{
    db=new DataSource({type:'mysql',host:process.env.DB_HOST,port:Number(process.env.DB_PORT||3306),username:process.env.DB_USERNAME,password:process.env.DB_PASSWORD,database:process.env.DB_DATABASE,entities:[path.join(__dirname,'../src/**/*.entity.ts')],synchronize:false,migrationsRun:false,timezone:'Z',extra:{connectionLimit:5,connectTimeout:10000},logging:['query'],logger:{
      logQuery(sql,parameters){guardQuery(sql,parameters,{write,owner});},logQueryError(){},logQuerySlow(){},logSchemaBuild(){fail('SCHEMA_WRITE_FORBIDDEN');},logMigration(){fail('MIGRATION_FORBIDDEN');},log(){}
    }});
    const create=db.createQueryRunner.bind(db);
    db.createQueryRunner=(...args)=>{const runner=create(...args),query=runner.query.bind(runner);runner.query=async(...params)=>{const start=performance.now();try{const rows=await query(...params);if(phase==='dispatch'&&/GET_LOCK\(\?,0\)/.test(params[0])&&Number(rows[0]?.acquired)===1)report.workerLocks++;return rows;}finally{const label=phase+'.dbMs';report.phases[label]=(report.phases[label]||0)+performance.now()-start;}};return runner;};
    await db.initialize();
    if((await db.query('SELECT DATABASE() db'))[0].db!=='keepintax-dev')fail('DEV_DATABASE_REQUIRED');
    const repo=n=>db.getRepository(db.entityMetadatas.find(m=>m.name===n)?.target||fail('MISSING_ENTITY_'+n));
    const person=await repo('User').findOne({where:{firebaseId:owner}});
    const [root]=await db.query('SELECT * FROM demo_connection_attempt WHERE id=? AND owner_uid=? AND record_kind=?',['owner:'+owner,owner,'owner']);
    if(!root||!person)fail('DEMO_RECORD_REQUIRED');
    assertDemoIdentity({enabled:process.env.ONBOARDING_DEMO_ENABLED,database:process.env.DB_DATABASE,actualDatabase:'keepintax-dev'},{uid:owner,actorUid:owner},{uid:root.owner_uid,email:person.email,identityNumber:person.id,role:person.role,key:root.fixture_key});
    const capability=typeof root.payload==='string'?JSON.parse(root.payload):root.payload;
    if(root.fixture_key!==key||root.business_number!==business||capability?.syntheticOpenBanking!==true||capability.fixtureVersion!==1)fail('SYNTHETIC_CAPABILITY_REQUIRED');
    const Access=load('billing/services/subscription-access.service','SubscriptionAccessService');
    const Billing=load('billing/services/billing.service','BillingService');
    const billing=new Billing(repo('SubscriptionPlan'),repo('Subscription'),repo('PaymentMethod'),repo('CardcomWebhookLog'),repo('User'),undefined,undefined,undefined,undefined,new Access(),undefined,undefined,undefined);
    const Catalog=load('bookkeeping/catalog.service','CatalogService'),Contexts=load('bookkeeping/catalog-context.service','CatalogContextService');
    const catalog=new Catalog(repo('Category'),repo('SubCategory'),repo('BookingAccount'),repo('AccountingSection'),undefined,db,repo('Expense'),repo('User'),repo('Business'));
    const contexts=new Contexts(repo('Delegation'),repo('User'),repo('Business'));
    const Shared=load('shared/shared.service','SharedService'),shared=new Shared(repo('SettingDocuments'),repo('Delegation'),repo('User'));
    const Expenses=load('expenses/expenses.service','ExpensesService');
    const expenses=new Expenses(shared,repo('Expense'),repo('User'),repo('Supplier'),repo('Business'),repo('ClassifiedTransactions'),repo('ExtractedDocument'),repo('ReportWorkflow'),undefined,db,undefined,undefined,catalog,contexts);
    const Businesses=load('business/business.service','BusinessService'),businesses=new Businesses(repo('Business'),repo('Documents'),undefined,shared);
    const Domain=load('agent-harness/agent-domain.service','AgentDomainService'),domain=new Domain(expenses,businesses,repo('Delegation'),repo('User'),billing);
    await domain.assertOnboardingAccess(user);
    const Processing=load('transactions/transaction-processing.service','TransactionProcessingService');
    const processing=new Processing(repo('SlimTransaction'),repo('FullTransactionCache'),repo('UserTransactionCacheState'),repo('ClassifiedTransactions'),repo('Source'),repo('Bill'),repo('Business'),repo('Expense'),undefined,shared,undefined,db,expenses);
    const Classification=load('agent-harness/agent-classification.service','AgentClassificationService'),classification=new Classification(domain,processing,catalog,contexts,db,billing,shared);
    const Costs=load('ai-costs/ai-costs.service','AiCostsService'),costs=new Costs(db);
    const Model=load('classification-preview/preview.model','PurposePreviewModel'),model=new Model(costs);
    const originalMap=model.activityMap.bind(model),originalBulk=model.decideMany.bind(model);
    model.activityMap=(...args)=>{report.modelCalls.map++;return measure('map.model',()=>originalMap(...args));};
    model.decideMany=(...args)=>{report.modelCalls.bulk++;return measure('bulk.model',()=>originalBulk(...args));};
    const Preview=load('classification-preview/preview.service','ClassificationPreviewService'),PreviewCatalog=load('classification-preview/preview-catalog','PreviewCatalog');
    const preview=new Preview(db,domain,model,new PreviewCatalog(catalog,contexts));
    const automation=new AutoClassificationService(db,domain,classification,processing,catalog,contexts,billing,undefined,preview);
    observe(classification,'prepare','classification.prepare');observe(processing,'classifyPendingForAgent','classification.persist');
    const profile=await automation.profile(owner,business),snapshot=await preview.readForAutomation(user,business);
    const cache=await db.query('SELECT * FROM full_transactions_cache WHERE userId=? ORDER BY id',[owner]);
    const [ruleCount]=await db.query('SELECT COUNT(*) n FROM classified_transactions WHERE userId=?',[owner]);
    const sources=await db.query('SELECT s.id,s.billId,b.usageType,us.consentId FROM source s LEFT JOIN bill b ON b.id=s.billId AND b.userId=s.userId JOIN user_source_sync_state us ON us.sourceRecordId=s.id AND us.userId=s.userId WHERE s.userId=? AND us.consentId IS NOT NULL',[owner]);
    report.preflight={pending:snapshot.rows.length,cached:cache.length,missing:profile.missing.length,rules:Number(ruleCount.n),sources:sources.length,linked:sources.every(s=>s.billId&&s.usageType&&s.usageType!=='unknown'),profileHash:snapshot.profileSnapshotId};checkpoint();
    console.log(JSON.stringify({stage:'inspect',...report.preflight}));
    if(mode==='--inspect')return;
    if(profile.missing.length||!person.hasOpenBanking||!sources.length||!report.preflight.linked||sources.some(s=>!s.consentId.startsWith('synthetic-onboarding:')))fail('DEMO_NOT_READY');
    if(!cache.length||cache.length>20||cache.some(c=>!c.externalTransactionId.startsWith('onboarding-'+key+'-payment-'))||!snapshot.rows.length||snapshot.rows.length>54||Number(ruleCount.n))fail('BOUNDED_PENDING_DEMO_REQUIRED');
    if(!process.env.OPENAI_API_KEY)fail('MODEL_NOT_CONFIGURED');
    preflightLock=db.createQueryRunner();await preflightLock.connect();
    if(Number((await preflightLock.query('SELECT GET_LOCK(?,?) AS acquired',['keepintax:auto-classification:v1',30]))[0]?.acquired)!==1)fail('AUTOMATION_WORKER_BUSY');
    const protectedState=async()=>({
      expenses:await db.query('SELECT * FROM expense WHERE userId=? ORDER BY id',[owner]),
      journals:await db.query('SELECT * FROM journal_entry WHERE firebaseId=? ORDER BY id',[owner]),
      lines:await db.query('SELECT * FROM journal_line WHERE firebaseId=? ORDER BY id',[owner]),
      documents:await db.query('SELECT * FROM documents WHERE issuerBusinessNumber=? ORDER BY id',[business]),
      bills:await db.query('SELECT * FROM bill WHERE userId=? ORDER BY id',[owner]),sources:await db.query('SELECT * FROM source WHERE userId=? ORDER BY id',[owner]),
      rules:await db.query('SELECT * FROM classified_transactions WHERE userId=? ORDER BY id',[owner]),
      profiles:await db.query('SELECT * FROM agent_onboarding_profiles WHERE owner_uid=? ORDER BY id',[owner]),
      facts:await db.query('SELECT f.* FROM agent_onboarding_facts f JOIN agent_onboarding_profiles p ON p.id=f.profile_id WHERE p.owner_uid=? ORDER BY f.id',[owner]),
    });
    const before={protected:await protectedState(),cache,slim:await db.query('SELECT * FROM slim_transactions WHERE userId=? ORDER BY id',[owner]),items:await db.query('SELECT * FROM agent_auto_items WHERE owner_uid=? ORDER BY id',[owner]),preferences:await db.query('SELECT * FROM agent_auto_preferences WHERE owner_uid=?',[owner]),snapshot};
    const backup=path.join(dir,'initial-classification-flow-'+runId+'-before.json');const serialized=JSON.stringify(before,null,2);fs.writeFileSync(backup,serialized,{flag:'wx',mode:0o600});if(hash(fs.readFileSync(backup,'utf8'))!==hash(serialized))fail('BACKUP_VERIFY_FAILED');report.backup=path.basename(backup);
    const allowed=new Set(snapshot.rows.map(row=>row.externalId));
    if(!before.preferences[0]?.enabled) restoreVersion=before.preferences.length?Number(before.preferences[0].version)+1:1;
    write=true;phase='warm';await measure('authorize',()=>automation.authorizeOnboarding(user,business));
    await measure('prewarm',()=>preview.prewarmForOnboarding(user,business));
    await preflightLock.query('SELECT RELEASE_LOCK(?)',['keepintax:auto-classification:v1']);await preflightLock.release();preflightLock=null;
    const dispatches=[],originalTick=automation.tick.bind(automation);
    automation.tick=(...args)=>{const work=originalTick(...args);dispatches.push(work);return work;};
    phase='dispatch';
    await measure('dispatch',async()=>{await automation.start(user);await automation.start(user);await Promise.all(dispatches);});
    if(report.workerLocks!==1)fail('EXACTLY_ONE_OWN_WORKER_REQUIRED');
    phase='verify';report.result=await automation.onboardingResult(user,business);
    const after={slim:await db.query('SELECT * FROM slim_transactions WHERE userId=? ORDER BY id',[owner]),cache:await db.query('SELECT * FROM full_transactions_cache WHERE userId=? ORDER BY id',[owner])};
    const priorSlim=new Map(before.slim.map(row=>[row.externalTransactionId,row]));
    for(const row of after.slim)if(priorSlim.has(row.externalTransactionId)&&hash(row)!==hash(priorSlim.get(row.externalTransactionId)))fail('EXISTING_CLASSIFICATION_CHANGED');
    const saved=after.slim.filter(row=>!priorSlim.has(row.externalTransactionId));
    for(const row of saved){if(!allowed.has(row.externalTransactionId)||row.classificationSource!=='SYSTEM'||row.classificationType!=='ONE_TIME'||!row.sub_category_id||!row.category||!row.subCategory||row.confirmed||row.isLocked)fail('INVALID_PERSISTED_CLASSIFICATION');const mirror=after.cache.find(c=>c.externalTransactionId===row.externalTransactionId);if(!mirror||mirror.sub_category_id!==row.sub_category_id||mirror.category!==row.category||mirror.subCategory!==row.subCategory)fail('CACHE_MIRROR_MISMATCH');}
    for(const row of before.cache){const next=after.cache.find(c=>c.id===row.id);if(!next)fail('CACHE_ROW_REMOVED');if(!allowed.has(row.externalTransactionId)&&hash(row)!==hash(next))fail('UNSELECTED_CACHE_CHANGED');for(const field of ['merchantName','note','amount','currency','transactionDate','sourceRecordId','billId','businessNumber','ilsAmount','fxRate'])if(hash(row[field])!==hash(next[field]))fail('FINANCIAL_INPUT_CHANGED');}
    if(hash(before.protected)!==hash(await protectedState()))fail('PROTECTED_DATA_CHANGED');
    const [pref]=await db.query('SELECT last_error FROM agent_auto_preferences WHERE owner_uid=?',[owner]);
    const items=await db.query('SELECT external_id,state FROM agent_auto_items WHERE owner_uid=?',[owner]);
    report.outcomes={saved:saved.length,pending:report.result.pending,recognized:report.result.rows.length,waiting:items.filter(i=>allowed.has(i.external_id)&&i.state==='waiting').length,blockedOrFailed:items.filter(i=>allowed.has(i.external_id)&&['blocked','failed'].includes(i.state)).length,protectedUnchanged:true,previousClassificationsUnchanged:true};
    if(!saved.length||report.result.pending||report.outcomes.blockedOrFailed||pref?.last_error)fail('PERSISTED_FLOW_INCOMPLETE');
    const savedHash=hash(after.slim),calls=JSON.stringify(report.modelCalls);phase='repeat';await measure('repeat',async()=>{await automation.start(user);await Promise.all(dispatches);});
    report.repeatUnchanged=savedHash===hash(await db.query('SELECT * FROM slim_transactions WHERE userId=? ORDER BY id',[owner]));report.repeatNoModel=JSON.stringify(report.modelCalls)===calls;
    if(!report.repeatUnchanged||!report.repeatNoModel)fail('REPEAT_CHANGED_CLASSIFICATION');
    console.log(JSON.stringify({stage:'verified',...report.outcomes,modelCalls:report.modelCalls,repeatUnchanged:report.repeatUnchanged,repeatNoModel:report.repeatNoModel,phases:report.phases}));
  }catch(error){report.error={name:error.name,code:error.code||null,message:String(error.message).slice(0,300)};process.exitCode=1;console.error(JSON.stringify({stage:'failed',error:report.error}));}
  finally{
    if(restoreVersion){let connection;try{
      connection=await require('mysql2/promise').createConnection({host:process.env.DB_HOST,port:Number(process.env.DB_PORT),user:process.env.DB_USERNAME,password:process.env.DB_PASSWORD,database:process.env.DB_DATABASE,connectTimeout:10000});
      report.consentRestore=await restoreDisabled(connection,owner,restoreVersion);
      if(!report.consentRestore.disabled){report.error??={name:'Error',message:'CONCURRENT_CONSENT_CHANGE_REQUIRES_REVIEW'};process.exitCode=1;}
    }catch(error){report.consentRestore={error:error.code||error.name};report.error??={name:'Error',message:'CONSENT_RESTORE_FAILED'};process.exitCode=1;}
    finally{if(connection)await connection.end().catch(()=>{});}}
    report.finishedAt=new Date().toISOString();checkpoint();if(preflightLock){await preflightLock.query('SELECT RELEASE_LOCK(?)',['keepintax:auto-classification:v1']).catch(()=>{});await preflightLock.release();}if(db?.isInitialized)await db.destroy();await closeQuotaPool();console.log(JSON.stringify({report:path.basename(file),error:report.error||null}));}
})();
