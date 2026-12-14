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

test('restores only the exact consent version and preserves concurrent changes',async()=>{
  const {restoreDisabled}=require('./initial-classification-guard.cjs');
  const calls=[];let n=0;
  const connection={query:async(...args)=>{calls.push(args);return n++===0?[{affectedRows:1}]:[[{enabled:0,version:15}]];}};
  assert.deepEqual(await restoreDisabled(connection,'demo',14),{changed:true,disabled:true,version:15});
  assert.match(calls[0][0],/owner_uid=\? AND enabled=true AND version=\?/);assert.deepEqual(calls[0][1],['demo',14]);
  let i=0;const changed={query:async()=>i++===0?[{affectedRows:0}]:[[{enabled:1,version:16}]]};
  assert.deepEqual(await restoreDisabled(changed,'demo',14),{changed:false,disabled:false,version:16});
});
