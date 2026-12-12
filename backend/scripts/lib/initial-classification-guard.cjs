'use strict';
const writable = new Set(['agent_auto_preferences','agent_auto_items','slim_transactions','full_transactions_cache','ai_cost_events']);
function guardQuery(sql, parameters, { write, owner }) {
  const text=sql.trim();
  if (/^(SELECT|SHOW|START TRANSACTION|COMMIT|ROLLBACK|SAVEPOINT|RELEASE SAVEPOINT)\b/i.test(text)) return;
  if (/^SET (?:NAMES|SESSION|TRANSACTION|time_zone)\b/i.test(text)) return;
  const match=text.match(/^(?:INSERT\s+(?:IGNORE\s+)?INTO|UPDATE)\s+`?([a-z_]+)`?\b/i);
  if (!write || !match || !writable.has(match[1].toLowerCase())) throw Error('FLOW_WRITE_FORBIDDEN');
  if (match[1].toLowerCase() !== 'ai_cost_events' && !parameters?.includes(owner)) throw Error('FLOW_OWNER_SCOPE_REQUIRED');
}
async function restoreDisabled(connection,owner,expectedVersion) {
  if (!owner || !Number.isInteger(expectedVersion) || expectedVersion<1) throw Error('RESTORE_SCOPE_REQUIRED');
  const sql='UPDATE agent_auto_preferences SET enabled=false,version=version+1 WHERE owner_uid=? AND enabled=true AND version=?';
  const args=[owner,expectedVersion];guardQuery(sql,args,{write:true,owner});
  const [result]=await connection.query(sql,args);
  const [rows]=await connection.query('SELECT enabled,version FROM agent_auto_preferences WHERE owner_uid=?',[owner]);
  return {changed:result.affectedRows===1,disabled:rows.length===1&&!rows[0].enabled,version:rows[0]?.version};
}
module.exports={guardQuery,restoreDisabled};
