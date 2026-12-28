'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {guardQuery}=require('./initial-classification-guard.cjs');
test('inspection rejects all mutations, and financial/schema writes stay forbidden in run mode',()=>{
  guardQuery('SELECT * FROM slim_transactions WHERE userId=?',['demo'],{write:false,owner:'demo'});
  for(const sql of ['UPDATE slim_transactions SET category=? WHERE userId=?','INSERT INTO agent_auto_items(id) VALUES (?)','DELETE FROM slim_transactions','ALTER TABLE source ADD x int','UPDATE expense SET category=?','INSERT INTO journal_entry(id) VALUES (?)'])
    assert.throws(()=>guardQuery(sql,['demo'],{write:false,owner:'demo'}));
  for(const sql of ['DELETE FROM slim_transactions','ALTER TABLE source ADD x int','UPDATE expense SET category=?','INSERT INTO journal_entry(id) VALUES (?)','UPDATE source SET billId=?'])
    assert.throws(()=>guardQuery(sql,['demo'],{write:true,owner:'demo'}));
});
test('approved writes require the exact demo owner parameter',()=>{
  guardQuery('UPDATE `full_transactions_cache` SET category=? WHERE userId=?',['cat','demo'],{write:true,owner:'demo'});
  guardQuery('INSERT INTO `slim_transactions` (`userId`) VALUES (?)',['demo'],{write:true,owner:'demo'});
  assert.throws(()=>guardQuery('UPDATE slim_transactions SET category=? WHERE userId=?',['cat','other'],{write:true,owner:'demo'}));
});

test('diagnostics reject missing, disabled, wrong-owner or stale legacy setup',()=>{
  const {requireStarted}=require('./initial-classification-guard.cjs');
  const row={owner_uid:'demo',version:1,classification_started:1};
  for (const candidate of [undefined,{...row,owner_uid:'other'}, {...row,version:0},
    {...row,classification_started:0,enabled:1},{owner_uid:'demo',version:1,enabled:1}])
    assert.throws(()=>requireStarted(candidate,'demo'),/INITIAL_CLASSIFICATION_START_REQUIRED/);
  assert.doesNotThrow(()=>requireStarted(row,'demo'));
});
