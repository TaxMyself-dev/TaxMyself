const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const sql=fs.readFileSync(path.join(__dirname,'dev-reset-onboarding.sql'),'utf8');
test('reset defaults to a scoped DEV preview and requires explicit destructive confirmations',()=>{
  assert.match(sql,/USE `keepintax-dev`/);
  assert.match(sql,/DATABASE\(\)<>\x27keepintax-dev\x27/);
  assert.match(sql,/COALESCE\(p_execute,0\)<>1 THEN LEAVE main/);
  assert.match(sql,/NOT \(p_confirmation <=> CONCAT/);
  assert.match(sql,/COALESCE\(p_backup_confirmed,0\)<>1/);
  assert.match(sql,/COALESCE\(p_feezback_revoked,0\)<>1/);
  const calls=sql.split('\n').filter(line=>line.trim().startsWith('CALL '));
  assert.equal(calls.length,1);assert.match(calls[0],/FALSE,'',FALSE,FALSE/);
});
test('reset preserves auth/billing/fiscal history and rolls back unexpected dependency failures',()=>{
  assert.match(sql,/ACCOUNTING_HISTORY_EXISTS_STOP_AND_REVIEW/);
  assert.match(sql,/PROTECTED_TRANSACTIONS_EXIST/);
  assert.match(sql,/GET_LOCK\('keepintax:auto-classification:v1',0\)/);
  assert.match(sql,/START TRANSACTION/);assert.match(sql,/ROLLBACK/);assert.match(sql,/RESIGNAL/);
  assert.doesNotMatch(sql,/DELETE FROM (?:`?user`?|business|subscription|payment_method|documents|expense|journal_entry)\b/);
  assert.doesNotMatch(sql,/(?:TRUNCATE|DROP TABLE|SET\s+FOREIGN_KEY_CHECKS\s*=)/i);
  for(const table of ['full_transactions_cache','slim_transactions','source','bill','classified_transactions'])assert.match(sql,new RegExp('DELETE FROM '+table+' WHERE userId=p_uid'));
});
