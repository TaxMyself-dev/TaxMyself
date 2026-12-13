'use strict';
const test=require('node:test'),assert=require('node:assert/strict');const {groups,selectSample,outputCap,readOnlyQuery}=require('./batch-comparison-lib.cjs');
test('all variants cover the exact same200 unique rows without replication',()=>{
 const rows=Array.from({length:219},(_,id)=>({id,merchant:'merchant'+(id%70),sourceId:id%4,accountPurpose:id%2?'home':'business'})),sample=selectSample(rows);
 assert.equal(new Set(sample.map(x=>x.id)).size,200);
 for(const n of [18,54,200])assert.deepEqual(groups(sample,n).flat().map(x=>x.id),sample.map(x=>x.id));
 assert.deepEqual(groups(sample,18).map(x=>x.length),[18,18,18,18,18,18,18,18,18,18,18,2]);
 assert.deepEqual(groups(sample,54).map(x=>x.length),[54,54,54,38]);assert.equal(outputCap(200),98304);
 assert.throws(()=>outputCap(201));assert.throws(()=>selectSample(rows.slice(0,199)));
});
test('read-only boundary rejects account/schema changes while preserving cost metadata',()=>{for(const sql of ['UPDATE full_transactions_cache SET category=?','DELETE FROM slim_transactions','INSERT INTO expense (id) VALUES (?)','ALTER TABLE user ADD x int'])assert.throws(()=>readOnlyQuery(sql));readOnlyQuery('SELECT * FROM user WHERE email=?');readOnlyQuery('INSERT INTO ai_cost_events(id) VALUES (?)');readOnlyQuery('UPDATE ai_cost_events SET status=?');});
