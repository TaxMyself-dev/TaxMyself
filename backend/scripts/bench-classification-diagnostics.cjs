'use strict';
// Runs only the telemetry module. No Nest bootstrap, application database or provider.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const assert = require('node:assert/strict');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-bench-'));
Object.assign(process.env, { NODE_ENV:'development', DB_DATABASE:'keepintax-dev', LOCALAPPDATA:root, K_SERVICE:'' });
const {classificationDiagnostic, flushClassificationLogs} = require(process.env.KIT_COMPILED === '1'
  ? '../dist/auto-classification/classification-telemetry.js' : '../src/auto-classification/classification-telemetry.ts');
const dir = path.join(root,'Keepintax/logs/classification-private-dev');
const sample = (id) => ({transactionId:id,externalId:'never-log-'+id,amount: -99, merchant:'private merchant',
  note:'synthetic sample '.repeat(10), rules:[{id:42, category:'category',subCategoryId:4}], accountPurpose:'business'});
const rows = Array.from({length:300},(_,i)=>sample(i+1));
const catalog = Array.from({length:80},(_,i)=>({id:i+1,name:'synthetic-category-'+i}));
const pct = (xs,p)=>[...xs].sort((a,b)=>a-b)[Math.ceil(xs.length*p)-1];
const round = n=>Number(n.toFixed(3));
const samples = [], calls = [];
let count = 0;
async function trial(enabled,n) {
  const timings = [];
  const start = performance.now();
  const log = enabled ? classificationDiagnostic('fake-owner','fake-business') : undefined;
  const send = (phase,data) => {
    const before=performance.now();
    log?.(phase,data);
    timings.push(performance.now()-before);
    if(enabled) count++;
  };
  for(let i=0;i<n;i+=15) {
    const group=rows.slice(i,i+15);
    send('model.input',()=>({input:{rows:group,catalog}}));
    send('model.validated',()=>({validated:group.map(r=>({id:r.transactionId,subCategoryId:4}))}));
    for (const row of group) {
      send('worker.available',()=>row);
      send('write.input',()=>({transactionId:row.transactionId,entry:{result:{decision:{classification:{subCategoryId:4}}}}}));
      send('write.checked',()=>({transactionId:row.transactionId,checks:{sourceMatches:true}}));
      send('audit.outcome',()=>({transactionId:row.transactionId,outcome:'classified',subCategoryId:4}));
      send('write.classified',()=>({transactionId:row.transactionId,subCategoryId:4}));
    }
  }
  const ms=performance.now()-start;
  await flushClassificationLogs();
  const total=performance.now()-start;
  if(enabled && n===300) calls.push(...timings);
  return {ms,total};
}
(async()=>{
  const cold=await trial(true,15);
  for(let i=0;i<5;i++){
    const a=await trial(i%2===0,300), b=await trial(i%2!==0,300);
    const [on,off]=i%2===0?[a,b]:[b,a];
    samples.push({delta:on.ms-off.ms,drained:on.total});
  }
  const lines=fs.readdirSync(dir).filter(f=>f.endsWith('.jsonl')).flatMap(f=>fs.readFileSync(path.join(dir,f),'utf8').trim().split('\n'));
  const ids=new Set();
  for(const l of lines){assert(!/never-log-|private merchant/.test(l)); const e=JSON.parse(l);assert.equal(e.lost,0);ids.add(e.eventId);}
  assert.equal(lines.length,count);assert.equal(ids.size,count);
  const result={events:count,cold15Ms:round(cold.ms),medianAddedMs300:round(pct(samples.map(s=>s.delta),.5)),p95EnqueueMs:round(pct(calls,.95)),p99EnqueueMs:round(pct(calls,.99)),medianDrainedMs300:round(pct(samples.map(s=>s.drained),.5))};
  console.log(JSON.stringify(result));
  if(process.argv.includes('--check')) {assert(result.p95EnqueueMs < .2);assert(result.medianAddedMs300 < 50);}
})().catch(()=>{console.error('Synthetic diagnostic benchmark failed'); process.exitCode=1;}).finally(()=>fs.rmSync(root,{recursive:true,force:true}));
