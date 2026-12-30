'use strict';
// Offline by default. --audit-dev enables only scoped aggregate SELECTs.
const fs = require('node:fs'), path = require('node:path'), readline = require('node:readline');
const {summarize} = require('./read-classification-run.cjs');
const root = path.join(process.env.LOCALAPPDATA || path.join(require('node:os').homedir(),'.local','state'),'Keepintax','logs');
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const ratio = (a,b) => b ? Math.round(a/b*10000)/100 : null;
async function load(directory) {
  const runs = new Map();
  let malformed = 0;
  for(const file of (await fs.promises.readdir(directory)).sort().filter(x=>/^\d{4}-\d\d-\d\d\.jsonl$/.test(x))){
    const lines=readline.createInterface({input:fs.createReadStream(path.join(directory,file)),crlfDelay:Infinity});
    for await(const line of lines){
      let e;
      try{e=JSON.parse(line);}catch{malformed++; continue;}
      if(!uuid.test(e?.runId) || !['finished','browser'].includes(e.event))continue;
      const r=runs.get(e.runId) || {runId:e.runId,browser:{}};
      if(e.event==='finished'){
        if(r.finished && JSON.stringify(r.finished)!==JSON.stringify(e))r.ambiguous=true;
        r.finished=e;
      } else if(['completed_rendered','first_model_label_rendered','saved_counter_rendered','first_expense_row_rendered'].includes(e.milestone)
        && Number.isFinite(e.elapsedMs)) r.browser[e.milestone]=Math.min(r.browser[e.milestone]??Infinity,e.elapsedMs);
      runs.set(e.runId,r);
    }
  }
  return {malformed,runs:[...runs.values()].filter(r=>r.finished).sort((a,b)=>a.finished.loggedAt.localeCompare(b.finished.loggedAt))};
}

async function auditDev(runs){
  const env=require('dotenv').parse(fs.readFileSync(path.join(__dirname,'../.env')));
  if(env.DB_DATABASE!=='keepintax-dev'||env.NODE_ENV!=='development'||process.env.K_SERVICE||env.K_SERVICE||
    process.env.NODE_ENV==='production'||!runs.length||runs.length>500)throw Error('DEV_SCOPE_REQUIRED');
  const db=await require('mysql2/promise').createConnection({host:env.DB_HOST,port:Number(env.DB_PORT||3306),
    user:env.DB_USERNAME,password:env.DB_PASSWORD,database:env.DB_DATABASE,connectTimeout:8000});
  try{
    await db.query('START TRANSACTION READ ONLY');
    if((await db.query('SELECT DATABASE() db'))[0][0].db!=='keepintax-dev')throw Error('SCOPE');
    const [rows]=await db.query({timeout:10000,sql:`SELECT run_id, COUNT(*) n,
      COUNT(DISTINCT owner_uid,business_number,transaction_id) uniqueRows,
      SUM(outcome='classified') classified, SUM(outcome='waiting') waiting, SUM(outcome='unclassified') unclassified
      FROM agent_auto_audit_events WHERE run_id IN (?) AND event='outcome' GROUP BY run_id`},[runs.map(r=>r.runId)]);
    for(const r of runs){
      const row=rows.find(x=>x.run_id===r.runId);
      if(!row)continue;
      const counts=r.finished.counts||{};
      r.audit={outcomes:row.n,uniqueRows:row.uniqueRows,classified:+row.classified,waiting:+row.waiting,unclassified:+row.unclassified,
        repeated:row.n-row.uniqueRows, matches:['classified','waiting','unclassified'].every(k=>+row[k]===(counts[k]||0))};
    }
    await db.rollback();
  }finally{await db.end();}
}
function overview(r){
  const f=r.finished,c=f.counts||{};
  const input=c.model_input_tokens,output=c.model_output_tokens;
  return {runId:r.runId,at:f.loggedAt,origin:f.origin,error:f.error,ambiguous:!!r.ambiguous,
    elapsedMs:f.elapsedMs,firstSavedMs:f.firstSavedMs??null,browser:r.browser,eligible:c.eligible??null,
    classified:c.eligible?c.classified||0:c.classified??null,waiting:c.eligible?c.waiting||0:c.waiting??null,unclassified:c.eligible?c.unclassified||0:c.unclassified??null,
    classifiedPer100Eligible:ratio(c.classified||0,c.eligible),
    tokens:Number.isFinite(input)&&Number.isFinite(output)?input+output:null,
    audit:r.audit??null};
}
function score(detail, labels=[]){
  const expected=new Map();
  for(const l of labels){
    if(l.verified!==true||!Number.isSafeInteger(l.expectedSubCategoryId)||!Number.isSafeInteger(l.transactionId)||
        !l.businessKey||!l.ownerKey||!uuid.test(l.runId)) throw Error('INVALID_REFERENCE');
    if(l.runId!==detail.runId)continue;
    const k=JSON.stringify([l.ownerKey,l.businessKey,l.transactionId]);
    if(expected.has(k)) throw Error('DUPLICATE_REFERENCE');
    expected.set(k,l.expectedSubCategoryId);
  }
  let reviewed=0,proposals=0,modelCorrect=0,saved=0,appCorrect=0,correctButNotSaved=0,observedFeedback=0;
  for(const row of detail.rows){
    if(row.feedback.length)observedFeedback++;
    const truth=expected.get(JSON.stringify([row.ownerKey,row.businessKey,row.transactionId]));
    if(truth==null)continue;
    reviewed++;
    if(row.source==='model'&&Number.isInteger(row.proposed)){
      proposals++;
      if(row.proposed===truth){
        modelCorrect++;
        if(row.outcome && row.saved!==truth)correctButNotSaved++;
      }
    }
    if(row.outcome==='classified'&&Number.isInteger(row.saved)){saved++;if(row.saved===truth)appCorrect++;}
  }
  return {rows:detail.rows.length,reviewed,unmatchedReferences:expected.size-reviewed,observedFeedback,
    proposals,modelCorrect,modelAccuracyPct:ratio(modelCorrect,proposals),saved,appCorrect,appAccuracyPct:ratio(appCorrect,saved),
    correctButNotSaved,missingOutcomes:detail.rows.filter(r=>r.missingOutcome).length,
    incompleteAttempts:detail.attempts.filter(a=>a.incomplete).length,
    promptVersions:[...new Set(detail.attempts.map(a=>a.promptVersion).filter(Boolean))],
    models:[...new Set(detail.attempts.map(a=>a.model).filter(x=>typeof x==='string'))],
    fileHealth:detail.fileHealth};
}
function paired(a,b,labels){
  if(!a || !b)return null;
  function cases(detail){
    const rows=new Map(detail.rows.map(r=>[JSON.stringify([r.ownerKey,r.businessKey,r.transactionId]),r]));
    const byCase=new Map();
    for(const l of labels){
      if(l.runId!==detail.runId || !l.caseId)continue;
      const key=JSON.stringify([l.ownerKey,l.businessKey,l.caseId]);
      if(byCase.has(key))throw Error('DUPLICATE_CASE');
      const r=rows.get(JSON.stringify([l.ownerKey,l.businessKey,l.transactionId]));
      if(r)byCase.set(key,{row:r,truth:l.expectedSubCategoryId});
    }
    return byCase;
  }
  const left=cases(a),right=cases(b);
  const result={matched:0,conflicts:0,model:{},application:{}};
  for(const field of ['model','application'])result[field]={bothCorrect:0,bothWrong:0,improved:0,regressed:0,notComparable:0};
  for(const [id,x] of left){
    const y=right.get(id);
    if(!y)continue;
    if(x.truth!==y.truth){result.conflicts++;continue;}
    result.matched++;
    for(const field of ['model','application']){
      const choice=r=>field==='model'?(r.source==='model'?r.proposed:null):(r.outcome==='classified'?r.saved:null);
      const old=choice(x.row),current=choice(y.row);
      const key=!Number.isInteger(old)||!Number.isInteger(current)?'notComparable':
        old===x.truth?(current===x.truth?'bothCorrect':'regressed'):(current===x.truth?'improved':'bothWrong');
      result[field][key]++;
    }
  }
  return result;
}
async function compare(runs,dir,labels){
  const details=[];
  const summaries=[];
  for(const r of runs){
    const summary=overview(r);
    try{
      const detail=await summarize(dir,r.runId);
      summary.quality=score(detail,labels);
      details.push(detail);
    }
    catch(err){if(err.code!=='ENOENT'&&err.message!=='RUN_NOT_FOUND')throw err;summary.quality=null;}
    summaries.push(summary);
  }
  const [a,b]=summaries;
  const delta=(x,y)=>Number.isFinite(x)&&Number.isFinite(y)?Math.round((y-x)*100)/100:null;
  return {runs:summaries,paired:paired(details[0],details[1],labels),sameOrigin:a.origin===b.origin,equalVolume:a.eligible!=null&&a.eligible===b.eligible,
    elapsedDeltaMs:delta(a.elapsedMs,b.elapsedMs),firstLabelDeltaMs:delta(a.browser.first_model_label_rendered,b.browser.first_model_label_rendered),
    classifiedRateDeltaPoints:delta(a.classifiedPer100Eligible,b.classifiedPer100Eligible),tokensDelta:delta(a.tokens,b.tokens),
    interpretation:'Descriptive only. Different workloads, rules and labels can change these values.'};
}
module.exports={load,score,overview,compare,auditDev};
async function main(args){
  const {runs,malformed}=await load(path.join(root,'classification-dev'));
  if(args.includes('--audit-dev'))await auditDev(runs);
  if(args.includes('--list'))return {malformed,runs:runs.map(overview)};
  const labelFile=args.find(x=>x.startsWith('--labels='));
  const labels=labelFile?JSON.parse(fs.readFileSync(labelFile.slice(9),'utf8')):[];
  const ids=args.filter(x=>uuid.test(x));
  if(ids.length!==2||ids[0]===ids[1])throw Error('TWO_RUNS_REQUIRED');
  const selected=ids.map(id=>runs.find(r=>r.runId===id));
  if(selected.some(r=>!r||r.ambiguous))throw Error('RUN_NOT_UNIQUE');
  return {malformed,...await compare(selected,path.join(root,'classification-private-dev'),labels)};
}
if(require.main===module)main(process.argv.slice(2)).then(v=>console.log(JSON.stringify(v,null,2))).catch(e=>{
  console.error('Unable to compare. Check local logs, run IDs, reference labels and DEV access.',e.code==='ETIMEDOUT'?'timeout':'');
  process.exitCode=1;
});
