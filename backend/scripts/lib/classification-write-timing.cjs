'use strict';
const { AsyncLocalStorage } = require('node:async_hooks');
const { performance } = require('node:perf_hooks');

const tables = new Set([
  'user','business','delegation','subscription','subscription_plan',
  'category','sub_category','booking_account','accounting_section',
  'full_transactions_cache','slim_transactions','expense','classified_transactions',
  'agent_onboarding_profiles','agent_onboarding_facts','source','bill',
  'user_source_sync_state','agent_auto_items','agent_auto_preferences',
]);

function sqlKind(sql) {
  const trimmed = sql.trim();
  if (/^START TRANSACTION\b/i.test(trimmed)) return 'tx.begin';
  if (/^COMMIT\b/i.test(trimmed)) return 'tx.commit';
  if (/^ROLLBACK\b/i.test(trimmed)) return 'tx.rollback';
  const verb = /^(SELECT|INSERT|UPDATE|DELETE)\b/i.exec(trimmed)?.[1]?.toLowerCase();
  if (!verb) return 'sql.other';
  const table = /\b(?:FROM|INTO|UPDATE)\s+`?([a-z_]+)`?(?=\s|$)/i.exec(trimmed)?.[1]?.toLowerCase();
  const kind = verb === 'select' && /\bFOR UPDATE\b/i.test(trimmed) ? 'locking_read' : verb;
  return 'sql.' + kind + '.' + (tables.has(table) ? table : 'other');
}

function createWriteTiming() {
  const scopes = new AsyncLocalStorage();
  const events = [];
  let origin = performance.now();
  let nextId = 0;
  async function record(tag, scope, work) {
    const at = performance.now();
    const event = {
      id: ++nextId, parent: scope.parent, row: scope.row, tag,
      atMs: at - origin,
    };
    let ok = false;
    try {
      const value = await scopes.run({ row: scope.row, parent: event.id }, work);
      ok = true;
      return value;
    } finally {
      events.push({ ...event, ms: performance.now() - at, ok });
    }
  }
  function phase(tag, work) {
    const scope = scopes.getStore();
    return scope ? record(tag, scope, work) : work();
  }
  return {
    events,
    start: (at) => { origin = at; },
    mark: (row, tag) => events.push({
      id: ++nextId, parent: null, row, tag, atMs: performance.now() - origin, ms: 0, ok: true,
    }),
    row: (row, tag, work) => row == null ? work() : record('row.' + tag, { row, parent: null }, work),
    phase,
    query: (sql, work) => scopes.getStore() ? phase(sqlKind(sql), work) : work(),
    instrument(object, methods) {
      for (const [name, tag] of Object.entries(methods)) {
        const original = object[name];
        if (typeof original !== 'function') throw Error('MISSING_TIMING_METHOD:' + name);
        object[name] = function (...args) {
          return phase(tag, () => original.apply(this, args));
        };
      }
      return object;
    },
  };
}

module.exports = { createWriteTiming };
