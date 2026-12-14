'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto'),http=require('http');
const {performance}=require('perf_hooks'),{spawn,execFileSync}=require('child_process');
require('dotenv').config({path:path.join(__dirname,'../.env'),quiet:true});
const mode=process.argv[2],expected=Number(process.argv[4]);
const paired=mode==='--approved-paired-234', variant=process.env.LIVE_CLASSIFICATION_VARIANT;
const overlapOutcomeChecks=process.env.LIVE_CLASSIFICATION_OVERLAP_OUTCOME_CHECKS==='1';
if(process.argv.length!==5||!['--approved-retry-failed','--approved-pending','--approved-reset-previous-saves','--approved-repeat-mixed-replay','--approved-repeat-exact-147','--approved-paired-234'].includes(mode)||!Number.isInteger(expected)||expected<1||(paired ? expected!==234||!['baseline','compact','grounded'].includes(variant) : expected>200)||process.env.DB_DATABASE!=='keepintax-dev')throw Error('EXPLICIT_APPROVED_DEV_SAMPLE_REQUIRED');
const email=process.argv[3].toLowerCase();
const comparison=mode==='--approved-repeat-mixed-replay';
const largeComparison=mode==='--approved-repeat-exact-147';
const replay=paired||comparison||largeComparison||mode==='--approved-reset-previous-saves';
const preflightOnly=process.env.LIVE_CLASSIFICATION_PREFLIGHT_ONLY==='1';
process.env.NODE_ENV='production';process.env.SKIP_BOOT_SEED='true';
require('ts-node/register/transpile-only');require('tsconfig-paths/register');
const {DataSource,In}=require('typeorm');
const {guardQuery,restoreDisabled}=require('./lib/initial-classification-guard.cjs');
const {createWriteTiming}=require('./lib/classification-write-timing.cjs');
const {readReplayIds,readComparisonProof,readLargeComparisonProof,comparisonRows,resetReplay}=require('./lib/classification-replay-reset.cjs');
const {withPerformanceProbe}=require('../src/shared/performance-probe');
const {closeQuotaPool}=require('../src/ai-quota/quota-mysql');
const {AutoClassificationService,autoIdentity}=require('../src/auto-classification/auto-classification.service');
const {onboardingWindow}=require('../src/shared/onboarding-window');
const load=(p,n)=>require('../src/'+p)[n];
const dir=path.resolve(__dirname,'../../.test-tmp');fs.mkdirSync(dir,{recursive:true});
const runId=crypto.randomUUID(),file=path.join(dir,'progressive-live-'+runId+'.json');
const report={runId,revision:execFileSync('git',['rev-parse','HEAD'],{cwd:path.resolve(__dirname,'../..'),encoding:'utf8'}).trim(),startedAt:new Date().toISOString(),mode:'REAL_MODEL_AND_DEV_WRITES_WITH_LIVE_ANGULAR_COMPONENT',phases:{},modelCalls:{map:0,bulk:0},errors:[],groups:[],commits:[],samples:[],scopeCount:expected,admissionMode:mode};
const detailed=process.env.LIVE_CLASSIFICATION_WRITE_TIMING==='1' ? createWriteTiming() : null;
let proof=largeComparison ? readLargeComparisonProof(dir,process.env.LIVE_CLASSIFICATION_REPLAY_RUN,process.env.LIVE_CLASSIFICATION_BASELINE_RUN,process.env.LIVE_CLASSIFICATION_FOLLOWUP_RUN,expected) :
 comparison ? readComparisonProof(dir,process.env.LIVE_CLASSIFICATION_REPLAY_RUN,process.env.LIVE_CLASSIFICATION_BASELINE_RUN,expected) : null;
let replayIds=proof?.ids ?? (replay&&!paired ? readReplayIds(dir,process.env.LIVE_CLASSIFICATION_REPLAY_RUN,expected) : null);
const checkpoint=()=>fs.writeFileSync(file,JSON.stringify(report,null,2),{mode:0o600});
const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)??'undefined').digest('hex');
function fail(message){throw Error(message);}
async function measure(name,work){const start=performance.now();try{return await work();}finally{report.phases[name]=(report.phases[name]||0)+performance.now()-start;checkpoint();}}
function observe(obj,name,label){const original=obj[name].bind(obj);obj[name]=(...args)=>measure(label,()=>original(...args));}
let db,lock,server,owner,business,restoreVersion,write=false,clock,work,child,sessionFile,recoverReplay,deleteScope,connector,quotaPool,diagnostic;
const selected=new Set(),selectedCacheIds=new Set();
const completedWrites=new Set();
let active=0,peak=0,finishRequested=false;
(async()=>{try{
 let sqlOptions={};
 if(paired){
  if(process.env.AI_COST_TRACKING_ENABLED!=='true'||process.env.AI_COST_ENVIRONMENT!=='development')fail('DEV_COST_TRACKING_REQUIRED');
  const {Connector}=require(process.env.KEEPINTAX_DIAGNOSTIC_SQL_CONNECTOR);
  connector=new Connector();
  sqlOptions=await connector.getOptions({instanceConnectionName:process.env.KEEPINTAX_RESET_CONNECTION,ipType:process.env.KEEPINTAX_RESET_IPTYPE});
  quotaPool=require('mysql2/promise').createPool({...sqlOptions,user:process.env.DB_USERNAME,password:process.env.DB_PASSWORD,database:process.env.DB_DATABASE,connectionLimit:2});
  const OpenAiQuotaCoordinator=load('ai-quota/openai-quota','OpenAiQuotaCoordinator');
  diagnostic={compact:variant==='grounded'?'grounded':variant==='compact',coordinator:new OpenAiQuotaCoordinator(load('ai-quota/quota-mysql','mysqlQuotaStore')(quotaPool))};
  report.variant=variant;
  report.overlapOutcomeChecks=overlapOutcomeChecks;
 }
 db=new DataSource({type:'mysql',host:process.env.DB_HOST,port:Number(process.env.DB_PORT||3306),username:process.env.DB_USERNAME,password:process.env.DB_PASSWORD,database:process.env.DB_DATABASE,entities:[path.join(__dirname,'../src/**/*.entity.ts')],synchronize:false,migrationsRun:false,timezone:'Z',extra:{...sqlOptions,connectionLimit:10,maxIdle:paired?8:0,idleTimeout:paired?60000:1000,connectTimeout:10000},logging:['query'],logger:{logQuery(sql,params){if(write&&deleteScope&&sql===deleteScope.sql&&JSON.stringify(params)===JSON.stringify(deleteScope.params))return;guardQuery(sql,params,{write:write||/^(INSERT|UPDATE).*ai_cost_events/i.test(sql),owner});},logQueryError(){},logQuerySlow(){},logSchemaBuild(){fail('SCHEMA_FORBIDDEN');},logMigration(){fail('MIGRATION_FORBIDDEN');},log(){}}});
 // Instrument the existing result SELECT with a diagnostic-only stable row ID.
 // Filtering/order/content remain the real service's; the production UI ignores this extra field.
 const create=db.createQueryRunner.bind(db);db.createQueryRunner=(...args)=>{const runner=create(...args),query=runner.query.bind(runner);runner.query=async(sql,...rest)=>{if(sql.startsWith('SELECT s.sub_category_id AS subCategoryId,c.merchantName'))sql=sql.replace('SELECT s.sub_category_id','SELECT c.id AS measurementRowId,s.sub_category_id');return detailed ? detailed.query(sql,()=>query(sql,...rest)) : query(sql,...rest);};return runner;};
 await db.initialize();if((await db.query('SELECT DATABASE() db'))[0].db!=='keepintax-dev')fail('DEV_ONLY');
 const people=await db.query('SELECT * FROM user WHERE LOWER(email)=?',[email]);if(people.length!==1)fail('EXACT_OWNER_REQUIRED');owner=people[0].firebaseId;
 const bs=await db.query('SELECT * FROM business WHERE firebaseId=?',[owner]);if(bs.length!==1)fail('ONE_BUSINESS_REQUIRED');business=bs[0].businessNumber;
 const user=autoIdentity(owner),repo=n=>db.getRepository(db.entityMetadatas.find(m=>m.name===n)?.target||fail('MISSING_ENTITY'));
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
    if(detailed){
      detailed.instrument(catalog, {getMergedExpenseCatalog:'catalog.merged',resolveSubCategory:'catalog.by_id',resolveByName:'catalog.by_name'});
      const scopedCatalog=catalog.withManager.bind(catalog);
      catalog.withManager=(manager)=>detailed.instrument(scopedCatalog(manager),{getMergedExpenseCatalog:'catalog.merged_transaction'});
      detailed.instrument(contexts,{forUser:'catalog.context'});
      detailed.instrument(domain,{assertAiAccess:'guard.ai',assertAccessStillHolds:'guard.actor',resolveBusiness:'guard.business'});
      detailed.instrument(billing,{hasModulesAccess:'guard.modules'});
      detailed.instrument(automation,{connected:'guard.banking',profile:'guard.profile',rules:'guard.rules',catalogFor:'catalog.freshness'});
      detailed.instrument(expenses,{resolveTransactionSubCategory:'catalog.category_check',effectiveTransactionClassification:'catalog.effective'});
      detailed.instrument(Processing.prototype,{classifyManually:'write.classify',resolveStampPeriod:'guard.period',upsertSlimTransactions:'write.slim'});
    }
    observe(classification,'prepare','classification.prepare');observe(processing,'classifyPendingForAgent','classification.persist');

 const originalRead=preview.readForAutomation.bind(preview);
 preview.readForAutomation=async(...args)=>{const snapshot=await originalRead(...args);return{...snapshot,rows:snapshot.rows.filter(row=>selectedCacheIds.has(row.id))};};
 const profile=await automation.profile(owner,business);if(profile.missing.length||!(await automation.connected(owner)))fail('OWNER_NOT_READY');
 // Read-only mirror of the canonical activation prerequisite, before any retry writes.
 const approval=await db.query("SELECT f.id FROM agent_onboarding_profiles p JOIN agent_onboarding_facts f ON f.profile_id=p.id WHERE p.owner_uid=? AND p.scope_key=? AND f.status='active' AND f.value_text IS NOT NULL AND f.statement LIKE ? LIMIT 1",[owner,business,load('agent-onboarding/setup.domain','APPROVED_BUSINESS_PREFIX')+'%']);
 report.businessApprovalPresent=approval.length>0;if(!approval.length)fail('SIGNED_BUSINESS_UNDERSTANDING_REQUIRED');

 if(!preflightOnly){lock=db.createQueryRunner();await lock.connect();if(Number((await lock.query('SELECT GET_LOCK(?,30) acquired',['keepintax:auto-classification:v1']))[0]?.acquired)!==1)fail('WORKER_BUSY');}
 const window=onboardingWindow();report.window=window;
 if(paired){
  const rows=await db.query("SELECT c.id,i.state FROM full_transactions_cache c JOIN agent_auto_items i ON i.owner_uid=c.userId AND i.external_id=c.externalTransactionId AND i.business_number=c.businessNumber WHERE c.userId=? AND c.businessNumber=? AND c.amount<0 AND c.transactionDate>=? AND c.transactionDate<DATE_ADD(?,INTERVAL 1 DAY) ORDER BY c.id",[owner,business,window.from,window.to]);
  const outcomes=Object.fromEntries(['classified','waiting','blocked','failed'].map(state=>[state,rows.filter(row=>row.state===state).length]));
  if(rows.length!==234||outcomes.classified!==119||outcomes.waiting!==91||outcomes.blocked!==14||outcomes.failed!==10)fail('PAIRED_BASELINE_OUTCOMES_CHANGED');
  replayIds=rows.map(row=>row.id);
  proof={owner,business,outcomes,savedIds:rows.filter(row=>row.state==='classified').map(row=>row.id),unresolvedIds:rows.filter(row=>row.state!=='classified').map(row=>row.id)};
 }
 const candidates=replay ? await comparisonRows(db.query.bind(db),owner,business,replayIds,window,proof) : await db.query("SELECT c.* FROM full_transactions_cache c JOIN agent_auto_items i ON i.owner_uid=c.userId AND i.external_id=c.externalTransactionId LEFT JOIN slim_transactions s ON s.userId=c.userId AND s.externalTransactionId=c.externalTransactionId WHERE c.userId=? AND c.businessNumber=? AND "+(mode==='--approved-pending'?"i.state IN ('pending','retry')":"i.state='failed'")+" AND s.id IS NULL AND c.amount<0 AND c.confirmed=false AND c.isLocked=false AND c.billId IS NOT NULL AND (c.category IS NULL OR c.category='') AND c.transactionDate>=? AND c.transactionDate<DATE_ADD(?,INTERVAL 1 DAY) ORDER BY c.transactionDate DESC,c.id DESC LIMIT "+(expected+1),[owner,business,window.from,window.to]);
 if(candidates.length!==expected)fail('EXACT_SAMPLE_CHANGED');
 candidates.forEach(c=>{selected.add(c.externalTransactionId);selectedCacheIds.add(c.id);});
 const protectedState=async()=>({expenses:await db.query('SELECT * FROM expense WHERE userId=? ORDER BY id',[owner]),journals:await db.query('SELECT * FROM journal_entry WHERE firebaseId=? ORDER BY id',[owner]),lines:await db.query('SELECT * FROM journal_line WHERE firebaseId=? ORDER BY id',[owner]),documents:await db.query('SELECT * FROM documents WHERE issuerBusinessNumber=? ORDER BY id',[business]),bills:await db.query('SELECT * FROM bill WHERE userId=? ORDER BY id',[owner]),sources:await db.query('SELECT * FROM source WHERE userId=? ORDER BY id',[owner]),rules:await db.query('SELECT * FROM classified_transactions WHERE userId=? ORDER BY id',[owner]),profiles:await db.query('SELECT * FROM agent_onboarding_profiles WHERE owner_uid=? ORDER BY id',[owner]),facts:await db.query('SELECT f.* FROM agent_onboarding_facts f JOIN agent_onboarding_profiles p ON p.id=f.profile_id WHERE p.owner_uid=? ORDER BY f.id',[owner])});
 const before={protected:await protectedState(),cache:await db.query('SELECT * FROM full_transactions_cache WHERE userId=? ORDER BY id',[owner]),slim:await db.query('SELECT * FROM slim_transactions WHERE userId=? ORDER BY id',[owner]),items:await db.query('SELECT * FROM agent_auto_items WHERE owner_uid=? ORDER BY id',[owner]),pref:await db.query('SELECT * FROM agent_auto_preferences WHERE owner_uid=?',[owner])};
 const backup=path.join(dir,'progressive-live-'+runId+'-before.json');fs.writeFileSync(backup,JSON.stringify(before,null,2),{mode:0o600,flag:'wx'});if(hash(JSON.parse(fs.readFileSync(backup,'utf8')))!==hash(before))fail('BACKUP_VERIFY_FAILED');report.backup=path.basename(backup);report.protectedBeforeHash=hash(before.protected);
 if(paired){
  const cohort=candidates.sort((a,b)=>a.id-b.id);
  report.cohortHash=hash(cohort);
  if((variant!=='baseline'||process.env.LIVE_CLASSIFICATION_BASELINE_COHORT)&&
      process.env.LIVE_CLASSIFICATION_BASELINE_COHORT!==report.cohortHash)
    fail('PAIRED_COHORT_CHANGED');
  if(!before.pref[0]?.enabled)fail('STANDING_CONSENT_REQUIRED');
 }
 if(paired&&process.env.LIVE_CLASSIFICATION_TARGET_QUALITY==='1'){
  if(variant!=='grounded'||!preflightOnly)fail('TARGET_QUALITY_REQUIRES_READ_ONLY_GROUNDED_MODE');
  const prior=(id)=>{
   if(!/^[0-9a-f-]{36}$/.test(id??''))fail('PAIRED_AUDIT_REQUIRED');
   const old=JSON.parse(fs.readFileSync(path.join(dir,'progressive-live-'+id+'.json'),'utf8'));
   if(old.cohortHash!==report.cohortHash||old.replayRecovery?.restored!==234||
      old.error||old.qualityAudit!=='progressive-live-'+id+'-quality.json')fail('PAIRED_AUDIT_MISMATCH');
   return JSON.parse(fs.readFileSync(path.join(dir,old.qualityAudit),'utf8'));
  };
  const baseline=prior(process.env.LIVE_CLASSIFICATION_BASELINE_RUN);
  const earlier=prior(process.env.LIVE_CLASSIFICATION_COMPACT_RUN);
  const regressions=baseline.filter((row,i)=>row.state==='waiting'&&earlier[i]?.state==='failed');
  const controls=baseline.filter((row,i)=>row.state==='classified'&&earlier[i]?.state==='classified'&&
    row.subcategoryId===earlier[i].subcategoryId)
    .filter((row,i,all)=>all.findIndex(r=>r.subcategoryId===row.subcategoryId)===i).slice(0,6);
  if(regressions.length!==31||controls.length!==6)fail('TARGET_QUALITY_SAMPLE_CHANGED');
  const snapshot=await preview.read(user,business);
  const previewHash=load('classification-preview/preview.domain','previewHash');
  const map=await preview.readStoredActivityMap(user,snapshot,
    previewHash({activityMapFormat:1,profile:snapshot.profileSnapshotId}));
  if(!map)fail('TARGET_QUALITY_NEEDS_EXISTING_MAP');
  preview.rememberMap(snapshot.profileSnapshotId,map);
  const scope=new Map([...regressions,...controls].map(row=>[candidates[row.ordinal-1]?.id,row]));
  const requests=snapshot.rows.filter(row=>scope.has(row.id)).map(row=>({transactionId:row.id,snapshotId:row.snapshotId}));
  if(requests.length!==scope.size||requests.length!==37)fail('TARGET_QUALITY_SCOPE_CHANGED');
  const errors=new Map();
  const decide=model.decideMany.bind(model);
  model.decideMany=async(entries,live,modelOwner)=>{
   if(entries.some(entry=>!scope.has(entry.id)))fail('MODEL_SCOPE_ESCAPE');
   const results=await decide(entries,live,modelOwner,diagnostic);
   for(const item of results)if(item.error)errors.set(item.id,item.error);
   return results;
  };
  const started=performance.now();
  const results=await preview.bulk(user,{businessNumber:business,requests});
  const audit=results.results.map(entry=>{
   const historical=scope.get(entry.transactionId);
   const decision=entry.result?.decision;
   return {ordinal:historical.ordinal,previous:historical.state,merchant:historical.merchant,
    note:historical.note,category:decision?.classification?.subCategoryId,oldCategory:historical.subcategoryId,
    purpose:decision?.purpose,categoryStatus:decision?.classification?.status,reason:decision?.reason,
    question:decision?.question||decision?.classification?.question,error:errors.get(entry.transactionId)||(!decision?entry.status:undefined)};
  });
  if(audit.length!==37)fail('TARGET_QUALITY_RESULT_COUNT');
  const auditFile='progressive-live-'+runId+'-target-quality.json';
  fs.writeFileSync(path.join(dir,auditFile),JSON.stringify(audit,null,2),{mode:0o600,flag:'wx'});
  report.targetQuality={auditFile,elapsedMs:performance.now()-started,
   regainedQuestions:audit.filter(row=>row.previous==='waiting'&&row.question).length,
   selectedFromWaiting:audit.filter(row=>row.previous==='waiting'&&row.categoryStatus==='selected').length,
   controlMatches:audit.filter(row=>row.previous==='classified'&&row.category===row.oldCategory).length,
   rejected:audit.filter(row=>row.error).length,rows:audit.length};
  console.log(JSON.stringify({stage:'target-quality-finished',...report.targetQuality}));
  return;
 }
 let pref;
 if(!preflightOnly){
 write=true;
 if(replay){
  if(before.pref[0]?.enabled&&!paired)fail('PAUSE_STANDING_CONSENT_BEFORE_REPLAY');
  recoverReplay=await resetReplay({db,owner,business,ids:replayIds,window,before,proof,
    authorizeDelete:async(sql,params,run)=>{
      deleteScope={sql,params};
      try{return await run();}finally{deleteScope=undefined;}
    },
  });
  report.resetCount=candidates.length;
  if(proof){report.resetClassified=proof.savedIds.length;report.resetUnresolved=proof.unresolvedIds.length;}
  checkpoint();
 }
 if(mode==='--approved-retry-failed') await db.transaction(async manager=>{
  const rows=await manager.query('SELECT id,externalTransactionId,category,confirmed,isLocked FROM full_transactions_cache WHERE userId=? AND id IN ('+candidates.map(()=>'?').join(',')+') FOR UPDATE',[owner,...candidates.map(c=>c.id)]);
  if(rows.length!==expected||rows.some(r=>r.category||r.confirmed||r.isLocked||!selected.has(r.externalTransactionId)))fail('SAMPLE_STALE');
  const update=await manager.query("UPDATE agent_auto_items SET state='pending',reason=NULL,question=NULL,retry_at=NULL,updated_at=NOW(3) WHERE owner_uid=? AND state='failed' AND external_id IN ("+candidates.map(()=>'?').join(',')+')',[owner,...candidates.map(c=>c.externalTransactionId)]);
  if(update.affectedRows!==expected)fail('RETRY_SCOPE_CHANGED');
 });
 if(!paired){
  if(!before.pref[0]?.enabled)restoreVersion=before.pref.length?Number(before.pref[0].version)+1:1;
  await automation.authorizeOnboarding(user,business);
 }
 [pref]=await db.query('SELECT enabled,version FROM agent_auto_preferences WHERE owner_uid=?',[owner]);if(!pref?.enabled)fail('CONSENT_REQUIRED');
 report.mapPreparationMs=await(async()=>{const t=performance.now();await preview.prewarmForOnboarding(user,business);return performance.now()-t;})();
 }
 if(detailed){
  const ordinalByExternal=new Map(candidates.map((c,i)=>[c.externalTransactionId,i+1]));
  const ordinalById=new Map(candidates.map((c,i)=>[c.id,i+1]));
  const received=new Set();
  const markReady=(entries)=>{
   for(const entry of entries){
    const ordinal=ordinalById.get(entry.transactionId);
    if(!ordinal||entry.deferred||received.has(ordinal))continue;
    received.add(ordinal);
    detailed.mark(ordinal,'row.ready_to_enqueue');
   }
  };
  const bulk=preview.bulkForAutomation.bind(preview);
  preview.bulkForAutomation=async(user,request,admission)=>{
   const result=await bulk(user,request,{...admission,onGroup:(entries,validate)=>{
    markReady(entries);
    return admission.onGroup(entries,validate);
   }});
   markReady(result.results);
   return result;
  };
  const prepare=classification.prepare.bind(classification);
  classification.prepare=(user,input)=>detailed.row(ordinalByExternal.get(input.externalTransactionId),'prepare',()=>prepare(user,input));
  const writeRow=processing.classifyPendingForAgent.bind(processing);
  processing.classifyPendingForAgent=(uid,external,preflight,...args)=>
    detailed.row(ordinalByExternal.get(external),'persist',()=>
      writeRow(uid,external,(...values)=>detailed.phase('guard.preflight',()=>preflight(...values)),...args));
 }
 const decide=model.decideMany.bind(model);model.decideMany=async(entries,...args)=>{
  if(entries.some(e=>!selectedCacheIds.has(e.id)))fail('MODEL_SCOPE_ESCAPE');
  const group={rows:entries.length,startMs:clock?performance.now()-clock:null,samples:[]};report.groups.push(group);peak=Math.max(peak,++active);checkpoint();
  try{const result=await withPerformanceProbe(s=>group.samples.push(s),()=>diagnostic ? decide(entries,args[0],args[1],diagnostic) : decide(entries,...args));group.valid=result.filter(r=>r.decision).length;group.rowErrors=result.filter(r=>r.error).map(r=>r.error);return result;}
  catch(error){group.error={name:error.name,message:String(error.message).slice(0,200)};throw error;}
  finally{active--;group.finishMs=clock?performance.now()-clock:null;checkpoint();console.log(JSON.stringify({stage:'group',rows:group.rows,finishMs:group.finishMs,error:group.error,valid:group.valid}));}
 };
 const persist=processing.classifyPendingForAgent.bind(processing);processing.classifyPendingForAgent=async(uid,external,...args)=>{
  if(uid!==owner||!selected.has(external))fail('WRITE_SCOPE_ESCAPE');
  const result=await persist(uid,external,...args);
  if(result?.classified){completedWrites.add(external);const atMs=performance.now()-clock;report.commits.push({id:candidates.find(c=>c.externalTransactionId===external).id,atMs});report.firstCommittedMs??=atMs;checkpoint();}
  return result;
 };
 const selectedStates=async()=>await db.query('SELECT state,COUNT(*) n FROM agent_auto_items WHERE owner_uid=? AND external_id IN ('+candidates.map(()=>'?').join(',')+') GROUP BY state',[owner,...candidates.map(c=>c.externalTransactionId)]);
 const finish=async()=>{
  report.selectedOutcomes=await selectedStates();report.pendingSelected=report.selectedOutcomes.filter(r=>['pending','retry'].includes(r.state)).reduce((a,r)=>a+Number(r.n),0);
  const after={protected:await protectedState(),cache:await db.query('SELECT * FROM full_transactions_cache WHERE userId=? ORDER BY id',[owner]),slim:await db.query('SELECT * FROM slim_transactions WHERE userId=? ORDER BY id',[owner]),items:await db.query('SELECT * FROM agent_auto_items WHERE owner_uid=? ORDER BY id',[owner])};
  report.protectedUnchanged=hash(before.protected)===hash(after.protected);
  report.previousClassificationsUnchanged=hash(before.slim.filter(r=>!replay||!selected.has(r.externalTransactionId)))===hash(after.slim.filter(r=>!selected.has(r.externalTransactionId)));
  report.unselectedCacheUnchanged=before.cache.filter(r=>!selectedCacheIds.has(r.id)).every(old=>hash(old)===hash(after.cache.find(r=>r.id===old.id)));
  report.unselectedItemsUnchanged=before.items.filter(r=>!selected.has(r.external_id)).every(old=>hash(old)===hash(after.items.find(r=>r.id===old.id)));
  report.financialInputsUnchanged=candidates.every(old=>{const now=after.cache.find(c=>c.id===old.id);return ['merchantName','note','amount','currency','transactionDate','sourceRecordId','billId','businessNumber','ilsAmount','fxRate'].every(k=>hash(old[k])===hash(now?.[k]));});
  report.savedCount=after.slim.filter(r=>!before.slim.some(s=>s.id===r.id)&&selected.has(r.externalTransactionId)).length;
  report.peakProviderMethods=peak;report.providerRequests=report.groups.flatMap(g=>g.samples).filter(s=>s.phase==='provider.headers').length;
  if(paired){
   const outcomes=after.items.filter(item=>selected.has(item.external_id));
   const slim=after.slim.filter(row=>selected.has(row.externalTransactionId));
   const auditFile=path.join(dir,'progressive-live-'+runId+'-quality.json');
   const audit=candidates.map((row,index)=>{
    const item=outcomes.find(i=>i.external_id===row.externalTransactionId);
    const saved=slim.find(i=>i.externalTransactionId===row.externalTransactionId);
    return {ordinal:index+1,merchant:row.merchantName,note:row.note,state:item?.state,
      category:item?.category,subcategory:item?.sub_category,subcategoryId:saved?.sub_category_id,
      reason:item?.reason,question:item?.question};
   });
   fs.writeFileSync(auditFile,JSON.stringify(audit,null,2),{mode:0o600,flag:'wx'});
   report.qualityAudit=path.basename(auditFile);
  }
  if(!report.protectedUnchanged||!report.previousClassificationsUnchanged||!report.unselectedCacheUnchanged||!report.unselectedItemsUnchanged||!report.financialInputsUnchanged)fail('POSTCHECK_CHANGED_PROTECTED_DATA');
 };
 if(!preflightOnly&&(await preview.readForAutomation(user,business)).rows.length!==expected)fail('RETRY_ELIGIBILITY_CHANGED');
 const [person]=people;const state={businessNumber:business,businesses:bs.map(b=>({number:b.businessNumber,name:b.businessName||b.businessNumber,type:b.businessType,vatReportingType:b.vatReportingType})),ownerName:person.firstName||'',spouseName:'',version:{person:0,business:0},answers:{activity:'',workplace:'',vehicle:'',vehicleUse:'',materials:'',employees:''},missing:[],bills:[],sources:[],unassigned:[],businessUnderstood:true,syntheticConnections:false};
 const key=crypto.randomBytes(32).toString('hex');
 server=http.createServer(async(req,res)=>{
  const requestUrl=new URL(req.url||'/', 'http://localhost'),route=requestUrl.pathname;
  const origin=req.headers.origin;if(['http://localhost:9879','http://127.0.0.1:9879'].includes(origin))res.setHeader('Access-Control-Allow-Origin',origin);
  res.setHeader('Access-Control-Allow-Headers','content-type,x-measurement-key');res.setHeader('Access-Control-Allow-Methods','GET,POST,OPTIONS');res.setHeader('Cache-Control','no-store');
  if(req.method==='OPTIONS'){res.writeHead(204);res.end();return;}
  const send=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
  if(req.headers['x-measurement-key']!==key){send(403,{error:'PRIVATE_MEASUREMENT_ONLY'});return;}
  try{
   if(requestUrl.searchParams.has('businessNumber')&&requestUrl.searchParams.get('businessNumber')!==business){send(400,{error:'BUSINESS_SCOPE_MISMATCH'});return;}
   if(route==='/session'){await domain.assertOnboardingAccess(user);send(200,{owner,state,selectedIds:[...selectedCacheIds],runId});}
   else if(route==='/status')send(200,await automation.status(user));
   else if(route==='/result')send(200,await automation.onboardingResult(user,business));
   else if(route==='/progress')send(200,{done:!!report.workFinishedAt,elapsedMs:clock?performance.now()-clock:0,commits:report.commits.length,pendingSelected:report.pendingSelected,error:report.error});
   else if(route==='/observe'&&req.method==='POST'){let body='';for await(const chunk of req){body+=chunk;if(body.length>10000)fail('OBSERVATION_TOO_LARGE');}report.browser=JSON.parse(body);checkpoint();send(200,{ok:true});}
   else if(route==='/start'&&req.method==='POST'){
    if(preflightOnly){send(403,{error:'PREFLIGHT_READ_ONLY'});return;}
    if(work){send(409,{error:'ALREADY_STARTED'});return;}
    clock=performance.now();detailed?.start(clock);report.measurementStartedAt=Date.now();send(200,{startedAt:report.measurementStartedAt});
    work=(async()=>{try{const deadline=paired?Infinity:Date.now()+120000;for(let n=0;n<20&&Date.now()<deadline;n++){if(!(await automation.processApprovedBatch(owner,business,Number(pref.version),deadline,paired?{overlapOutcomeChecks}:undefined)))break;const states=await selectedStates();if(!states.some(r=>['pending','retry'].includes(r.state)&&Number(r.n)>0))break;}report.workerCompletionMs=performance.now()-clock;await finish();if(paired&&report.pendingSelected!==0)fail('PAIRED_WORK_REMAINS');}catch(error){report.error={name:error.name,message:String(error.message).slice(0,240)};}finally{report.workFinishedAt=new Date().toISOString();checkpoint();console.log(JSON.stringify({stage:'worker-complete',ms:report.workerCompletionMs,saved:report.savedCount,outcomes:report.selectedOutcomes,error:report.error}));}})();
   }else send(404,{error:'NOT_FOUND'});
  }catch(error){console.error(JSON.stringify({stage:'bridge-error',route,code:error.code||error.name}));send(503,{error:String(error.code||error.name)});}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+server.address().port;sessionFile=path.join(dir,'progressive-live-session-'+runId+'.json');
 fs.writeFileSync(sessionFile,JSON.stringify({classificationMeasurement:true,url,key,runId,preflightOnly}),{mode:0o600});
 console.log(JSON.stringify({stage:'prepared-live',sample:expected,mapPreparationMs:report.mapPreparationMs,report:path.basename(file)}));
 const frontend=path.resolve(__dirname,'../../frontend'),log=fs.createWriteStream(path.join(dir,'progressive-live-browser-'+runId+'.log'));
 child=spawn(process.execPath,[path.join(frontend,'node_modules/@angular/cli/bin/ng.js'),'test','--watch=false','--karma-config=karma.live-classification.conf.cjs','--ts-config=tsconfig.live-classification-spec.json','--include=src/app/pages/agent-setup/setup.live-measurement.spec.ts'],{cwd:frontend,env:{...process.env,CLASSIFICATION_MEASUREMENT_SESSION:sessionFile},windowsHide:true,stdio:['ignore','pipe','pipe']});child.stdout.pipe(log);child.stderr.pipe(log);
 report.browserExitCode=await new Promise((resolve,reject)=>{child.on('exit',resolve);child.on('error',reject);});log.end();if(work)await work;
 if(!work&&!preflightOnly)fail('BROWSER_DID_NOT_START_MEASUREMENT');if(report.browserExitCode!==0)fail('BROWSER_MEASUREMENT_FAILED');
 }catch(error){report.error??={name:error.name,code:error.code||null,message:String(error.message).slice(0,300)};process.exitCode=1;console.error(JSON.stringify({stage:'measurement-error',error:report.error}));}
 finally{
  if(work)await work.catch(()=>{});
  if(recoverReplay&&(paired||!work)){
   try{report[paired?'replayRecovery':'preStartRecovery']={restored:await recoverReplay(paired&&work?completedWrites:undefined)};}
   catch(error){report.preStartRecovery={error:error.code||error.name,message:error.message};process.exitCode=1;}
  }
  if(mode==='--approved-retry-failed'&&!work&&write&&report.backup&&db?.isInitialized){
   try{const old=JSON.parse(fs.readFileSync(path.join(dir,report.backup),'utf8'));let restored=0;
    for(const item of old.items.filter(item=>selected.has(item.external_id))){const result=await db.query("UPDATE agent_auto_items SET state=?,reason=?,question=?,retry_at=?,updated_at=? WHERE id=? AND owner_uid=? AND state='pending' AND NOT EXISTS (SELECT 1 FROM slim_transactions s WHERE s.userId=? AND s.externalTransactionId=?)",[item.state,item.reason,item.question,item.retry_at?new Date(item.retry_at):null,new Date(item.updated_at),item.id,owner,owner,item.external_id]);restored+=result.affectedRows;}
    report.preStartRecovery={restored};
   }catch(error){report.preStartRecovery={error:error.code||error.name};process.exitCode=1;}
  }
  if(restoreVersion){let connection;try{connection=await require('mysql2/promise').createConnection({host:process.env.DB_HOST,port:Number(process.env.DB_PORT),user:process.env.DB_USERNAME,password:process.env.DB_PASSWORD,database:process.env.DB_DATABASE,connectTimeout:10000});report.consentRestore=await restoreDisabled(connection,owner,restoreVersion);if(!report.consentRestore.disabled){process.exitCode=1;report.error??={message:'CONSENT_RESTORE_REVIEW_REQUIRED'};}}catch(error){report.consentRestore={error:error.code||error.name};process.exitCode=1;}finally{await connection?.end().catch(()=>{});}}
  if(server)await new Promise(r=>server.close(r));if(lock){await lock.query('SELECT RELEASE_LOCK(?)',['keepintax:auto-classification:v1']).catch(()=>{});await lock.release();}
  if(db?.isInitialized)await db.destroy();await quotaPool?.end();connector?.close();await closeQuotaPool();if(sessionFile&&fs.existsSync(sessionFile))fs.unlinkSync(sessionFile);
  if(detailed){const detailFile=path.join(dir,'progressive-live-'+runId+'-write-timing.json');fs.writeFileSync(detailFile,JSON.stringify(detailed.events,null,2),{mode:0o600,flag:'wx'});report.writeTiming={file:path.basename(detailFile),events:detailed.events.length};}
  report.finishedAt=new Date().toISOString();checkpoint();console.log(JSON.stringify({stage:'measurement-finished',report:path.basename(file),firstCommittedMs:report.firstCommittedMs,workerCompletionMs:report.workerCompletionMs,browser:report.browser,outcomes:report.selectedOutcomes,error:report.error,consentRestore:report.consentRestore}));
 }
})();
