'use strict';
const fs = require('node:fs');
const path = require('node:path');

const overlay = {
  category:null, subCategory:null, sub_category_id:null, classificationSource:null,
  classificationType:null, privateOverride:0, isRecognized:0, vatPercent:0, taxPercent:0,
  isEquipment:0, reductionPercent:0, vatReportingDate:null, annualReportingYear:null,
  reportScope:'pnl',
};
const itemState = {state:'pending',reason:null,question:null,retry_at:null,
  category:null,sub_category:null,read_at:null};
const marks = rows => rows.map(() => '?').join(',');
const ident = key => {
  if (!/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(key)) throw Error('INVALID_COLUMN');
  return '`'+key+'`';
};
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

function readPriorReport(dir, id) {
  if (!/^[0-9a-f-]{36}$/.test(id ?? '')) throw Error('REPLAY_REPORT_REQUIRED');
  const prior = JSON.parse(fs.readFileSync(path.join(dir,'progressive-live-'+id+'.json'),'utf8'));
  if (prior.runId !== id || prior.error || prior.browserExitCode !== 0 ||
      !prior.protectedUnchanged || !prior.previousClassificationsUnchanged)
    throw Error('REPLAY_REPORT_INVALID');
  return prior;
}
function readReplayIds(dir, id, expected) {
  const prior = readPriorReport(dir, id);
  const ids = [...new Set(prior.commits.map(row=>Number(row.id)))];
  if (prior.savedCount !== expected || ids.length !== expected || prior.commits.length !== expected ||
      ids.some(id => !Number.isSafeInteger(id) || id < 1))
    throw Error('REPLAY_REPORT_SCOPE_INVALID');
  return ids;
}

function readComparisonProof(dir, sourceRun, baselineRun, size) {
  if (size !== 95) throw Error('EXACT_COMPARISON_SIZE_REQUIRED');
  const ids = readReplayIds(dir,sourceRun,size);
  const baseline = readPriorReport(dir,baselineRun);
  const savedIds = readReplayIds(dir,baselineRun,88);
  const outcomes = Object.fromEntries(baseline.selectedOutcomes.map(row=>[row.state,Number(row.n)]));
  if (baseline.scopeCount!==size || baseline.resetCount!==size ||
      outcomes.classified!==88 || outcomes.waiting!==3 || outcomes.blocked!==4 ||
      Object.keys(outcomes).length!==3 || savedIds.some(id=>!ids.includes(id)))
    throw Error('COMPARISON_BASELINE_INVALID');
  return {savedIds, unresolvedIds:ids.filter(id=>!savedIds.includes(id)), outcomes};
}

function readFailedCohort(dir, runId, size) {
  const run=readPriorReport(dir,runId);
  if(run.scopeCount!==size || run.admissionMode!=='--approved-retry-failed' ||
      run.backup!=='progressive-live-'+runId+'-before.json')
    throw Error('FAILED_COHORT_REPORT_INVALID');
  const before=JSON.parse(fs.readFileSync(path.join(dir,run.backup),'utf8'));
  const owner=before.pref[0]?.owner_uid;
  const business=before.protected.profiles.find(profile=>profile.scope_key)?.scope_key;
  if(!owner || !business)throw Error('FAILED_COHORT_OWNER_REQUIRED');
  const states=new Map(before.items.map(item=>[item.external_id,item.state]));
  const slim=new Set(before.slim.map(row=>row.externalTransactionId));
  const ids=before.cache.filter(row=> {
    const date=row.transactionDate.slice(0,10);
    return row.userId===owner && row.businessNumber===business && row.amount<0 &&
      !row.confirmed && !row.isLocked && row.billId && !row.category &&
      date>=run.window.from && date<=run.window.to &&
      states.get(row.externalTransactionId)==='failed' && !slim.has(row.externalTransactionId);
  }).map(row=>row.id);
  if(ids.length!==size || new Set(ids).size!==size)throw Error('FAILED_COHORT_SIZE_MISMATCH');
  return {run, owner, business, ids};
}

function readLargeComparisonProof(dir, baselineRun, optimized95Run, followup11Run, size) {
  if(size!==147)throw Error('EXACT_LARGE_COMPARISON_SIZE_REQUIRED');
  const baseline=readFailedCohort(dir,baselineRun,147);
  const followup=readFailedCohort(dir,followup11Run,11);
  const previousSaved=readReplayIds(dir,baselineRun,95);
  const followupSaved=readReplayIds(dir,followup11Run,1);
  const optimized=readPriorReport(dir,optimized95Run);
  const optimizedSaved=readReplayIds(dir,optimized95Run,84);
  if(followup.owner!==baseline.owner || followup.business!==baseline.business ||
      optimized.scopeCount!==95 || optimized.resetCount!==95 ||
      optimized.admissionMode!=='--approved-repeat-mixed-replay' ||
      optimizedSaved.some(id=>!previousSaved.includes(id)) ||
      followup.ids.some(id=>previousSaved.includes(id)) ||
      [...followup.ids,...previousSaved].some(id=>!baseline.ids.includes(id)) ||
      followupSaved.some(id=>!followup.ids.includes(id)))throw Error('LARGE_REPLAY_HISTORY_MISMATCH');
  const wave=run=>Object.fromEntries(run.selectedOutcomes.map(row=>[row.state,Number(row.n)]));
  const original=wave(baseline.run), retry=wave(followup.run), recent=wave(optimized);
  if(original.failed!==11 || original.classified!==95)throw Error('LARGE_REPLAY_BASELINE_OUTCOMES');
  const savedIds=[...optimizedSaved,...followupSaved];
  const outcomes={
    classified:savedIds.length,
    waiting:(original.waiting||0)+(retry.waiting||0)+(recent.waiting||0),
    blocked:(original.blocked||0)+(retry.blocked||0)+(recent.blocked||0),
    failed:(retry.failed||0)+(recent.failed||0),
  };
  if(Object.values(outcomes).reduce((a,b)=>a+b,0)!==size)throw Error('LARGE_REPLAY_OUTCOME_SUM');
  return {ids:baseline.ids,owner:baseline.owner,business:baseline.business,
    savedIds,unresolvedIds:baseline.ids.filter(id=>!savedIds.includes(id)),outcomes};
}

const safety = "s.classificationSource='SYSTEM' AND s.classificationType='ONE_TIME' AND s.classificationRuleId IS NULL AND i.state='classified' AND c.confirmed=false AND c.isLocked=false AND s.confirmed=false AND s.isLocked=false AND s.isRejected=false AND s.matched_document_id IS NULL AND COALESCE(s.hasPhysicalDocument,0)=0 AND s.reviewDisposition IS NULL AND s.reviewDispositionDocumentId IS NULL AND NOT EXISTS (SELECT 1 FROM expense e WHERE e.userId=c.userId AND e.externalTransactionId=c.externalTransactionId)";
function selectReplay(query, owner, business, ids, window, lock=false) {
  return query("SELECT c.* FROM full_transactions_cache c JOIN slim_transactions s ON s.userId=c.userId AND s.externalTransactionId=c.externalTransactionId AND s.businessNumber=c.businessNumber JOIN agent_auto_items i ON i.owner_uid=c.userId AND i.external_id=c.externalTransactionId AND i.business_number=c.businessNumber WHERE c.userId=? AND c.businessNumber=? AND c.id IN ("+marks(ids)+") AND c.amount<0 AND c.billId IS NOT NULL AND c.transactionDate>=? AND c.transactionDate<DATE_ADD(?,INTERVAL 1 DAY) AND "+safety+" ORDER BY c.id"+(lock?' FOR UPDATE':''),
    [owner,business,...ids,window.from,window.to]);
}

async function comparisonRows(query,owner,business,ids,window,proof,lock=false) {
  if(!proof) return selectReplay(query,owner,business,ids,window,lock);
  if(proof.owner && (proof.owner!==owner || proof.business!==business))
    throw Error('COMPARISON_SCOPE_OWNER_MISMATCH');
  const saved=await selectReplay(query,owner,business,proof.savedIds,window,lock);
  const unresolved=await query(
    "SELECT c.*,i.state AS measurementState FROM full_transactions_cache c JOIN agent_auto_items i ON i.owner_uid=c.userId AND i.external_id=c.externalTransactionId AND i.business_number=c.businessNumber WHERE c.userId=? AND c.businessNumber=? AND c.id IN ("+marks(proof.unresolvedIds)+") AND c.amount<0 AND c.billId IS NOT NULL AND c.confirmed=false AND c.isLocked=false AND (c.category IS NULL OR c.category='') AND c.transactionDate>=? AND c.transactionDate<DATE_ADD(?,INTERVAL 1 DAY) AND i.state IN ('waiting','blocked','failed') AND NOT EXISTS (SELECT 1 FROM slim_transactions s WHERE s.userId=c.userId AND s.externalTransactionId=c.externalTransactionId) AND NOT EXISTS (SELECT 1 FROM expense e WHERE e.userId=c.userId AND e.externalTransactionId=c.externalTransactionId) ORDER BY c.id"+(lock?' FOR UPDATE':''),
    [owner,business,...proof.unresolvedIds,window.from,window.to],
  );
  if(saved.length!==proof.savedIds.length ||
     unresolved.filter(row=>row.measurementState==='waiting').length!==proof.outcomes.waiting ||
     unresolved.filter(row=>row.measurementState==='blocked').length!==proof.outcomes.blocked ||
     unresolved.filter(row=>row.measurementState==='failed').length!==(proof.outcomes.failed ?? 0))
    throw Error('COMPARISON_CURRENT_OUTCOMES_CHANGED');
  return [...saved,...unresolved.map(({measurementState,...row})=>row)];
}

async function resetReplay({db,owner,business,ids,window,before,proof,authorizeDelete}) {
  const oldCache=before.cache.filter(c=>ids.includes(c.id));
  const external=oldCache.map(c=>c.externalTransactionId);
  const oldSlim=before.slim.filter(s=>external.includes(s.externalTransactionId));
  const oldItems=before.items.filter(i=>external.includes(i.external_id));
  const savedIds=proof?.savedIds ?? ids;
  const savedCache=oldCache.filter(row=>savedIds.includes(row.id));
  if(oldCache.length!==ids.length || oldItems.length!==ids.length ||
     oldSlim.length!==savedIds.length || savedCache.length!==savedIds.length ||
     oldSlim.some(row=>!savedCache.some(cache=>cache.externalTransactionId===row.externalTransactionId)))
    throw Error('BACKUP_SCOPE_MISMATCH');
  const capture = async manager => {
    const cache=await manager.query('SELECT * FROM full_transactions_cache WHERE userId=? AND id IN ('+marks(ids)+') ORDER BY id FOR UPDATE',[owner,...ids]);
    const slim=await manager.query('SELECT * FROM slim_transactions WHERE userId=? AND externalTransactionId IN ('+marks(external)+') ORDER BY id FOR UPDATE',[owner,...external]);
    const items=await manager.query('SELECT * FROM agent_auto_items WHERE owner_uid=? AND external_id IN ('+marks(external)+') ORDER BY id FOR UPDATE',[owner,...external]);
    return {cache,slim,items};
  };
  const lockOwner = manager => manager.query('SELECT firebaseId FROM user WHERE firebaseId=? FOR UPDATE',[owner]);
  const update = async (manager,table,values,where,args) => {
    const result=await manager.query('UPDATE '+table+' SET '+Object.keys(values).map(key=>ident(key)+'=?').join(',')+' WHERE '+where,[...Object.values(values),...args]);
    return result.affectedRows;
  };
  let after;
  await db.transaction(async manager=>{
    await lockOwner(manager);
    const guard=await comparisonRows(manager.query.bind(manager),owner,business,ids,window,proof,true);
    if(guard.length!==ids.length) throw Error('RESET_ELIGIBILITY_CHANGED');
    const locked=await capture(manager);
    if(!same(locked,{cache:oldCache,slim:oldSlim,items:oldItems})) throw Error('RESET_BACKUP_STALE');
    const sql='DELETE FROM slim_transactions WHERE userId=? AND businessNumber=? AND id IN ('+marks(oldSlim)+')';
    const params=[owner,business,...oldSlim.map(s=>s.id)];
    const deleted=await authorizeDelete(sql,params,()=>manager.query(sql,params));
    const cacheOverlay=Object.fromEntries(Object.entries(overlay).filter(([key])=>key in locked.cache[0]));
    const cacheCount=await update(manager,'full_transactions_cache',cacheOverlay,'userId=? AND businessNumber=? AND id IN ('+marks(savedIds)+')',[owner,business,...savedIds]);
    const stateClause=proof ? "state IN ('classified','waiting','blocked','failed')" : "state='classified'";
    const itemCount=await update(manager,'agent_auto_items',{...itemState,updated_at:new Date()}, 'owner_uid=? AND business_number=? AND '+stateClause+' AND external_id IN ('+marks(external)+')',[owner,business,...external]);
    if(deleted.affectedRows!==savedIds.length || cacheCount!==savedIds.length || itemCount!==ids.length)
      throw Error('RESET_CHANGED_ROW_COUNT');
    after=await capture(manager);
  });
  return async (completedWrites) => db.transaction(async manager=>{
    await lockOwner(manager);
    const current = await capture(manager);
    if (completedWrites) {
      const omit = (records, fields) => records.map(row =>
        Object.fromEntries(Object.entries(row).filter(([key]) => !fields.includes(key))));
      if (!same(omit(current.cache, [...Object.keys(overlay), 'updatedAt']),
          omit(oldCache, [...Object.keys(overlay), 'updatedAt'])) ||
          !same(omit(current.items, [...Object.keys(itemState), 'updated_at']),
          omit(oldItems, [...Object.keys(itemState), 'updated_at'])))
        throw Error('RESET_RECOVERY_EXTERNAL_CHANGE');
      const classifiedIds = current.cache.filter(c => completedWrites.has(c.externalTransactionId)).map(c => c.id);
      if (current.slim.length !== classifiedIds.length ||
          current.slim.some(s => !completedWrites.has(s.externalTransactionId)) ||
          (classifiedIds.length && (await selectReplay(manager.query.bind(manager), owner, business, classifiedIds, window, true)).length !== classifiedIds.length))
        throw Error('RESET_RECOVERY_UNSAFE_CLASSIFICATION');
      if (current.slim.length) {
        const sql = 'DELETE FROM slim_transactions WHERE userId=? AND businessNumber=? AND id IN ('+marks(current.slim)+')';
        const params = [owner,business,...current.slim.map(s=>s.id)];
        const deleted = await authorizeDelete(sql,params,()=>manager.query(sql,params));
        if (deleted.affectedRows !== current.slim.length) throw Error('RESET_RECOVERY_DELETE');
      }
    } else if (!same(current,after)) throw Error('RESET_RECOVERY_STALE');
    for(const cache of completedWrites ? oldCache : savedCache){
      const values=Object.fromEntries([...Object.keys(overlay),'updatedAt'].filter(key=>key in cache).map(key=>[key,cache[key]]));
      if(await update(manager,'full_transactions_cache',values,'userId=? AND id=?',[owner,cache.id])!==1)
        throw Error('RESET_RECOVERY_CACHE');
    }
    for(const slim of oldSlim){
      const keys=Object.keys(slim);
      await manager.query('INSERT INTO slim_transactions ('+keys.map(ident).join(',')+') VALUES ('+marks(keys)+')',keys.map(key=>slim[key]));
    }
    for(const item of oldItems){
      const values=Object.fromEntries([...Object.keys(itemState),'updated_at'].map(key=>[key,item[key]]));
      if(await update(manager,'agent_auto_items',values,'owner_uid=? AND id=?',[owner,item.id])!==1)
        throw Error('RESET_RECOVERY_ITEM');
    }
    if(!same(await capture(manager),{cache:oldCache,slim:oldSlim,items:oldItems})) throw Error('RESET_RECOVERY_NOT_EXACT');
    return ids.length;
  });
}

module.exports={readReplayIds,readComparisonProof,readLargeComparisonProof,comparisonRows,resetReplay};
