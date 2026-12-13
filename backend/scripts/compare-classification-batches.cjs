'use strict';
const fs=require('fs'),path=require('path'),{performance}=require('perf_hooks');
require('dotenv').config({path:path.join(__dirname,'../.env'),quiet:true});
if(process.env.DB_DATABASE!=='keepintax-dev')throw Error('DEV_ONLY');
process.env.NODE_ENV='production';process.env.SKIP_BOOT_SEED='true';
require('ts-node/register/transpile-only');require('tsconfig-paths/register');
const {hash,groups,selectSample,outputCap}=require('./lib/batch-comparison-lib.cjs');
const context=require('./lib/classification-readonly-context.cjs');
const {autoIdentity}=require('../src/auto-classification/auto-classification.service');
const {forEachConcurrent}=require('../src/shared/for-each-concurrent');
const {onboardingWindow}=require('../src/shared/onboarding-window');
const {bulkSchema,bulkInstructions,validateMany}=require('../src/classification-preview/bulk-preview.domain');
const {createQuotaFetch}=require('../src/ai-quota/openai-fetch');
const {closeQuotaPool}=require('../src/ai-quota/quota-mysql');
const {getAgentModelId}=require('../src/agent-harness/agent-model.config');
const {openAiUnits}=require('../src/ai-costs/ai-costs.units');
const {withPerformanceProbe}=require('../src/shared/performance-probe');
const dir=path.resolve(__dirname,'../../.test-tmp');fs.mkdirSync(dir,{recursive:true});
const mode=process.argv[2],arg=process.argv[3];if(!['--local','--prepare','--diagnostic','--run'].includes(mode)||!arg||process.argv.length!==4)throw Error('EXPLICIT_PREPARE_EMAIL_OR_PRIVATE_SNAPSHOT_REQUIRED');
let c,report={mode,startedAt:new Date().toISOString(),jobs:[]},file=path.join(dir,'batch-comparison-'+Date.now()+'.json');
const save=()=>fs.writeFileSync(file,JSON.stringify(report,null,2),{mode:0o600});
const error=e=>({name:e.name,code:e.code||null,message:String(e.message).slice(0,300)});
async function appHash(owner){const data={};for(const table of ['full_transactions_cache','slim_transactions','classified_transactions','source','bill'])data[table]=await c.db.query('SELECT * FROM '+table+' WHERE userId=? ORDER BY id',[owner]);data.profiles=await c.db.query('SELECT * FROM agent_onboarding_profiles WHERE owner_uid=? ORDER BY id',[owner]);data.facts=await c.db.query('SELECT f.* FROM agent_onboarding_facts f JOIN agent_onboarding_profiles p ON p.id=f.profile_id WHERE p.owner_uid=? ORDER BY f.id',[owner]);return hash(data);}
function entriesFrom(snapshot,rows,map){return rows.map(row=>{const prepared=c.preview.prepareRow(snapshot,{businessNumber:snapshot.businessNumber,transactionId:row.id,snapshotId:row.snapshotId});if(!prepared.input)throw Error('ROW_NOT_ELIGIBLE');return {id:row.id,input:{...prepared.input,activityMap:map}};});}
function payload(entries){const shared=entries[0].input;return {activityMap:shared.activityMap,profile:shared.sources.filter(s=>s.id.startsWith('profile:')),catalog:shared.catalog.map(o=>({subCategoryId:o.subCategoryId,label:o.categoryName+'/'+o.subCategoryName,isPrivate:o.isPrivate,reportScope:o.reportScope})),transactions:entries.map(e=>({id:e.id,amount:e.input.amount,currency:e.input.currency,sources:e.input.sources.filter(s=>!s.id.startsWith('profile:'))}))};}
async function fresh(frozen){const now=await c.preview.read(autoIdentity(frozen.owner),frozen.business);const ids=new Set([...frozen.entries,...frozen.diagnostic].map(e=>e.id));const rows=now.rows.filter(r=>ids.has(r.id));const prepared=entriesFrom(now,rows,frozen.map);if(rows.length!==ids.size||prepared.some(e=>frozen.inputHashes[e.id]!==hash(e.input)))throw Error('FROZEN_INPUT_CHANGED');}
async function execute(frozen,entries,variant,group){
 const model=getAgentModelId(),input=payload(entries),cap=outputCap(entries.length),samples=[];
 if(JSON.stringify(input).length>500000)throw Error('DIAGNOSTIC_INPUT_TOO_LARGE');
 const job={variant,group,ids:entries.map(e=>e.id),rows:entries.length,inputChars:JSON.stringify(input).length,outputCap:cap,startedAt:new Date().toISOString(),samples};report.jobs.push(job);save();const start=performance.now();
 try{job.results=await withPerformanceProbe(s=>samples.push(s),()=>c.costs.measure({owner:frozen.owner,actor:frozen.owner,business:frozen.business},{feature:'classification_preview',service:'language_model',operation:'batch_size_diagnostic',provider:'openai',model},async usage=>{
   await fresh(frozen);
   const response=await createQuotaFetch('interactive',{beforeSend:()=>fresh(frozen)})('https://api.openai.com/v1/responses',{method:'POST',signal:AbortSignal.timeout(600000),headers:{Authorization:'Bearer '+process.env.OPENAI_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({model,store:false,max_output_tokens:cap,reasoning:{effort:'low'},input:[{role:'system',content:bulkInstructions(entries[0].input)},{role:'user',content:JSON.stringify(input)}],text:{format:{type:'json_schema',name:'transaction_bulk_preview',strict:true,schema:bulkSchema(entries[0].input,entries.map(e=>e.id))}}})});
   const body=await response.json();job.httpStatus=response.status;job.providerStatus=body.status;job.usage=body.usage;job.requestId=body.id;
   if(!response.ok){job.providerError=body.error;throw Error('PROVIDER_HTTP_'+response.status);}
   await usage({units:openAiUnits(body.usage,false,model),requestId:body.id});
   const messages=body.output?.filter(x=>x.type==='message')||[];const text=messages.flatMap(x=>x.content||[]).filter(x=>x.type==='output_text').map(x=>x.text||'').join('');
   job.rawText=text;job.incompleteDetails=body.incomplete_details;
   if(body.status!=='completed'||body.error||!messages.length||messages.some(m=>m.status!=='completed'||m.content.some(x=>x.type==='refusal')))throw Error('PROVIDER_INCOMPLETE');
   const validationStart=performance.now();const result=validateMany(JSON.parse(text),entries);job.validationMs=performance.now()-validationStart;
   await fresh(frozen);return result;
 }));}catch(e){job.error=error(e);}
 finally{job.wallMs=performance.now()-start;job.finishedAt=new Date().toISOString();save();console.log(JSON.stringify({variant,group,rows:entries.length,ms:Math.round(job.wallMs),valid:job.results?.filter(x=>x.decision).length||0,rowErrors:job.results?.filter(x=>x.error).length||0,error:job.error||null,outputTokens:job.usage?.output_tokens}));}
 return job;
}
async function runVariant(frozen,size,name){const start=performance.now(),sets=groups(frozen.entries,size);console.log(JSON.stringify({stage:'variant-start',variant:name,groups:sets.map(x=>x.length),concurrency:3}));
 await forEachConcurrent(sets,3,async(set,i)=>{await execute(frozen,set,name,i);});
 const jobs=report.jobs.filter(j=>j.variant===name),results=jobs.flatMap(j=>j.results||[]),valid=results.filter(r=>r.decision);
 const reference=new Map(frozen.references.map(r=>[r.id,r]));const referenced=valid.filter(r=>reference.has(r.id)&&r.decision.classification?.status==='selected');
 const summary={variant:name,wallMs:performance.now()-start,requests:jobs.length,valid:valid.length,failedGroups:jobs.filter(j=>j.error).length,rowErrors:results.filter(r=>r.error).length,purposes:valid.reduce((a,r)=>(a[r.decision.purpose]=(a[r.decision.purpose]||0)+1,a),{}),categorySelected:valid.filter(r=>r.decision.classification?.status==='selected').length,existingUserReferences:frozen.references.length,manualReferenceDecisions:referenced.length,manualCategoryAgreements:referenced.filter(r=>Number(reference.get(r.id).subCategoryId)===r.decision.classification.subCategoryId).length};report.summaries??=[];report.summaries.push(summary);save();console.log(JSON.stringify({stage:'variant-complete',...summary}));}
(async()=>{try{
 c=await context();report.model=getAgentModelId();report.productionLimits={rows:18,inputChars:18000,outputTokens:Number(process.env.AGENT_MAX_OUTPUT_TOKENS),timeoutMs:60000};report.diagnosticLimits={sample:200,inputChars:500000,outputPer18:8192,timeoutMs:600000,concurrency:3,scheduling:'rolling'};
 if(mode==='--prepare'||mode==='--local'){
  let local;
  if(mode==='--prepare'&&arg.endsWith('.json')){const p=path.resolve(arg);if(!p.startsWith(dir+path.sep)||fs.lstatSync(p).isSymbolicLink())throw Error('PRIVATE_LOCAL_SAMPLE_REQUIRED');local=JSON.parse(fs.readFileSync(p,'utf8'));}
  const users=local?[{firebaseId:local.owner}]:await c.db.query('SELECT firebaseId FROM user WHERE LOWER(email)=?',[arg.toLowerCase()]);if(users.length!==1)throw Error('ONE_EXACT_OWNER_REQUIRED');const owner=users[0].firebaseId,user=autoIdentity(owner);await c.domain.assertOnboardingAccess(user);const businesses=await c.domain.ownerBusinesses(user);if(businesses.length!==1)throw Error('ONE_BUSINESS_REQUIRED');const business=businesses[0].businessNumber;if(local&&local.business!==business)throw Error('LOCAL_BUSINESS_CHANGED');
  const before=await appHash(owner),start=performance.now(),snapshot=await c.preview.read(user,business);report.snapshotReadMs=performance.now()-start;const window=onboardingWindow();
  const eligible=snapshot.rows.filter(r=>r.amount<0&&r.date>=window.from&&r.date<=window.to&&r.accountId&&r.accountPurpose!=='unknown'&&c.preview.prepareRow(snapshot,{businessNumber:business,transactionId:r.id,snapshotId:r.snapshotId}).input);
  const selected=local?local.rows.map(old=>eligible.find(r=>r.id===old.id)):selectSample(eligible,200);if(selected.length!==200||selected.some(r=>!r))throw Error('LOCAL_ROWS_CHANGED');const chosen=new Set(selected.map(r=>r.id));const diagnostic=local?local.diagnostic.map(old=>eligible.find(r=>r.id===old.id)):eligible.filter(r=>!chosen.has(r.id)).slice(0,6);if(diagnostic.length!==6||diagnostic.some(r=>!r))throw Error('SIX_SEPARATE_DIAGNOSTIC_ROWS_REQUIRED');
  if(local&&(local.profileHash!==snapshot.profileSnapshotId||entriesFrom(snapshot,selected,undefined).some((e,i)=>hash(e.input)!==hash(local.entries[i].input))))throw Error('LOCAL_MODEL_INPUT_CHANGED');
  console.log(JSON.stringify({stage:'sample',eligible:eligible.length,selected:200,diagnostic:6,merchants:new Set(selected.map(r=>r.merchant)).size,sources:new Set(selected.map(r=>r.sourceId)).size,purposes:selected.reduce((a,r)=>(a[r.accountPurpose]=(a[r.accountPurpose]||0)+1,a),{}),window}));
  if(mode==='--local'){
   const localFile=path.join(dir,'batch-local-'+Date.now()+'.json');
   fs.writeFileSync(localFile,JSON.stringify({owner,business,window,profile:snapshot.profile,catalog:snapshot.catalog,rows:selected,diagnostic,entries:entriesFrom(snapshot,selected,undefined),profileHash:snapshot.profileSnapshotId},null,2),{mode:0o600});
   report.snapshot=path.basename(localFile);report.applicationUnchanged=before===await appHash(owner);
   console.log(JSON.stringify({stage:'local-only',snapshot:report.snapshot,modelCalls:0,applicationUnchanged:report.applicationUnchanged}));return;
  }
  const mapStart=performance.now(),mapResult=await c.preview.buildMap(user,{businessNumber:business,profileSnapshotId:snapshot.profileSnapshotId});report.mapMs=performance.now()-mapStart;
  const entries=entriesFrom(snapshot,selected,mapResult.map),diag=entriesFrom(snapshot,diagnostic,mapResult.map);
  const rawRefs=await c.db.query('SELECT c.id,s.sub_category_id AS subCategoryId,s.classificationSource FROM full_transactions_cache c JOIN slim_transactions s ON s.userId=c.userId AND s.externalTransactionId=c.externalTransactionId WHERE c.userId=? AND c.id IN ('+selected.map(()=>'?').join(',')+') AND s.classificationSource=?',[owner,...selected.map(r=>r.id),'USER']);
  const frozen={owner,business,window,model:report.model,map:mapResult.map,entries,diagnostic:diag,rows:selected,profile:snapshot.profile,catalog:snapshot.catalog,references:rawRefs,profileHash:snapshot.profileSnapshotId,inputHashes:Object.fromEntries([...entries,...diag].map(e=>[e.id,hash(e.input)])),appBeforeHash:before};frozen.dataHash=hash({entries,diag,map:frozen.map});
  await fresh(frozen);report.applicationUnchanged=before===await appHash(owner);if(!report.applicationUnchanged)throw Error('APPLICATION_CHANGED_DURING_PREPARATION');const frozenFile=path.join(dir,'batch-sample-'+Date.now()+'.json');fs.writeFileSync(frozenFile,JSON.stringify(frozen,null,2),{mode:0o600});report.snapshot=path.basename(frozenFile);report.sample={size:200,uniqueMerchants:new Set(selected.map(r=>r.merchant)).size,manualReferences:rawRefs.length};console.log(JSON.stringify({stage:'prepared',snapshot:report.snapshot,mapMs:Math.round(report.mapMs),...report.sample,applicationUnchanged:true}));
 }else{
  const p=path.resolve(arg);if(!p.startsWith(dir+path.sep)||fs.lstatSync(p).isSymbolicLink())throw Error('PRIVATE_FROZEN_INPUT_REQUIRED');const frozen=JSON.parse(fs.readFileSync(p,'utf8'));if(frozen.entries.length!==200||frozen.diagnostic.length!==6||hash({entries:frozen.entries,diag:frozen.diagnostic,map:frozen.map})!==frozen.dataHash||frozen.model!==report.model)throw Error('FROZEN_INPUT_INVALID');await c.domain.assertOnboardingAccess(autoIdentity(frozen.owner));await fresh(frozen);report.snapshot=path.basename(p);report.dataHash=frozen.dataHash;const before=await appHash(frozen.owner);
  if(mode==='--diagnostic'){await execute(frozen,frozen.diagnostic,'diagnostic',0);if(report.jobs[0].error||report.jobs[0].results.some(r=>r.error))throw Error('DIAGNOSTIC_NOT_VALID');}
  else{for(const [size,name] of [[18,'18'],[54,'54'],[200,'all']])await runVariant(frozen,size,name);const by=new Map(frozen.entries.map(e=>[e.id,{}]));for(const job of report.jobs){for(const id of job.ids)by.get(id)[job.variant]={id,error:job.error?.message||'MISSING_RESULT'};for(const row of job.results||[])by.get(row.id)[job.variant]=row;}
   report.disagreements=[...by].filter(([,v])=>new Set(Object.values(v).map(r=>r.error||JSON.stringify([r.decision.purpose,r.decision.classification?.status,r.decision.classification?.subCategoryId]))).size>1).map(([id,variants])=>({id,variants}));
  }
  await fresh(frozen);report.applicationUnchanged=before===await appHash(frozen.owner);if(!report.applicationUnchanged)throw Error('APPLICATION_CHANGED_DURING_COMPARISON');
 }
}catch(e){report.error=error(e);process.exitCode=1;console.error(JSON.stringify({stage:'failed',error:report.error}));}
finally{report.finishedAt=new Date().toISOString();save();if(c?.db?.isInitialized)await c.db.destroy();await closeQuotaPool();console.log(JSON.stringify({report:path.basename(file),error:report.error||null,applicationUnchanged:report.applicationUnchanged}));}})();
