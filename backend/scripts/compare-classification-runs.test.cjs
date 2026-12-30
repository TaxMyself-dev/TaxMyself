const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {compare,load,score}=require('./compare-classification-runs.cjs');
const ids=['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002'];
test('two scoped runs, verified pairs only, gated model and app outcomes',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'comparison-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'2026-12-22.jsonl');
  const labels=[];
  let seq=0;
  for(const [i,runId] of ids.entries()){
    const emit=(phase,data)=>fs.appendFileSync(file,JSON.stringify({version:2,phase,data,workerId:'w',eventId:'w:'+ ++seq,
      seq,runId,at:new Date().toISOString(),ownerKey:'owner',businessKey:'biz'})+'\n');
    const transactionId=10+i;
    emit('write.input',{transactionId,source:'model',entry:{result:{decision:{classification:{subCategoryId:i?2:1}}}}});
    emit('audit.outcome',{transactionId,outcome:i?'waiting':'classified',subCategoryId:i?null:1});
    labels.push({caseId:'example',runId,ownerKey:'owner',businessKey:'biz',transactionId,verified:true,expectedSubCategoryId:2});
    fs.appendFileSync(file,JSON.stringify({runId,event:'finished',origin:'explicit',elapsedMs:120-i*20,
      loggedAt:'2026-12-22T12:00:0'+i+'Z',counts:{eligible:1,classified:i?0:1}})+'\n');
  }
  const {runs}=await load(dir);
  const comparison=await compare(runs,dir,labels);
  assert.equal(comparison.elapsedDeltaMs,-20);
  assert.equal(comparison.runs[1].quality.correctButNotSaved,1);
  assert.equal(comparison.paired.model.improved,1);
  assert.equal(comparison.paired.application.notComparable,1);
  assert.equal((await compare(runs,dir,[])).runs[0].quality.modelAccuracyPct,null);
  assert.equal((await compare(runs,dir,[labels[0],{...labels[1],businessKey:'other'}])).paired.matched,0);
  assert.equal((await compare(runs,dir,[labels[0],{...labels[1],expectedSubCategoryId:7}])).paired.conflicts,1);
  assert.throws(()=>score({},[{...labels[0],verified:false}]),/INVALID_REFERENCE/);
  assert.equal((await compare(runs,path.join(dir,'missing'),[])).paired,null);
});
