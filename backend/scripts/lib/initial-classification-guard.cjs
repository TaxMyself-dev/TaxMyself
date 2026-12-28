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
// Never start classification or change an owner's schedule on behalf of a diagnostic.
function requireStarted(row, owner) {
  if (!owner || row?.owner_uid !== owner || Number(row.classification_started) !== 1 ||
      !Number.isSafeInteger(Number(row.version)) || Number(row.version) < 1)
    throw Error('INITIAL_CLASSIFICATION_START_REQUIRED');
}
module.exports={guardQuery,requireStarted};
