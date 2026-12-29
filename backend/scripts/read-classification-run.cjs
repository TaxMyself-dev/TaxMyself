// Offline only. Never imports Nest, .env, a database driver or an AI client.
const fs = require('node:fs');
const { join } = require('node:path');
const { homedir } = require('node:os');
const { createInterface } = require('node:readline');

async function* events(directory, stats) {
  for (const file of (await fs.promises.readdir(directory)).filter(n => /^\d{4}-\d\d-\d\d\.jsonl$/.test(n)).sort()) {
    const lines = createInterface({input: fs.createReadStream(join(directory,file)), crlfDelay: Infinity});
    for await (const line of lines) {
      let event;
      try { event = JSON.parse(line); } catch { stats.invalid++; continue; }
      if (event?.version !== 2) { stats.legacy++; continue; }
      if (!event.eventId || !event.data || typeof event.phase !== 'string' || !event.ownerKey || !event.businessKey ||
          !Number.isSafeInteger(event.seq) || !event.runId || !event.workerId) { stats.invalid++; continue; }
      yield event;
    }
  }
}

async function summarize(directory, runId) {
  const stats = { invalid: 0, legacy: 0, duplicates: 0, sequenceGaps: 0, truncated: 0 };
  const sequences = new Map(), seen = new Set(), transactions = new Map(), attempts = new Map();
  const key = (event, id) => JSON.stringify([event.ownerKey, event.businessKey, id]);
  let matched = 0;
  for await (const e of events(directory, stats)) {
    const last = sequences.get(e.workerId);
    if (last && e.seq > last + 1) stats.sequenceGaps += e.seq - last - 1;
    sequences.set(e.workerId, Math.max(last || 0, e.seq));
    if (e.runId !== runId) continue;
    if (seen.has(e.eventId)) { stats.duplicates++; continue; }
    seen.add(e.eventId);
    matched++;
    if (e.truncated) stats.truncated++;
    const d = e.data;
    if (d.attemptId) {
      const attempt = attempts.get(d.attemptId) || { stages: [], rows: e.rowIds || [], group: e.group };
      attempt.stages.push(e.phase);
      if (d.promptVersion) attempt.promptVersion = d.promptVersion;
      if (d.model) attempt.model = d.model;
      if (d.usage) attempt.usage = d.usage;
      if (d.elapsedMs != null) attempt.elapsedMs = d.elapsedMs;
      attempts.set(d.attemptId, attempt);
    }
    if (!Number.isSafeInteger(d.transactionId)) continue;
    const id = key(e, d.transactionId);
    const row = transactions.get(id) || { first: e.at, stages: [], feedback: [], evidence: 'unknown' };
    row.stages.push(e.phase);
    if (d.externalId) row.link = key(e,d.externalId);
    if (d.source) row.source = d.source;
    if (e.phase.startsWith('feedback.')) row.feedback.push({action:e.phase, at:e.at, subCategoryId:d.final?.subCategoryId ?? d.subCategoryId});
    if (d.reasonCode) row.reasonCode = d.reasonCode;
    if (typeof d.catalogContainsId === 'boolean') row.catalogContainsId = d.catalogContainsId;
    if (d.checks) row.checks = d.checks;
    if (e.phase === 'write.stale_checks') row.stale = true;
    if (d.code) (row.failures ??= []).push(d.code);
    if (d.entry?.result?.decision?.classification) row.proposed = d.entry.result.decision.classification.subCategoryId;
    if (e.phase === 'audit.outcome') {
      row.outcome = d.outcome;
      row.saved = d.subCategoryId;
      row.source ??= d.decision?.source;
    }
    transactions.set(id, row);
  }
  if (!matched) throw Error('RUN_NOT_FOUND');
  const links = new Map();
  for (const row of transactions.values()) if (row.link) {
    const group = links.get(row.link) || [];
    group.push(row);
    links.set(row.link, group);
  }
  for await (const e of events(directory, {invalid:0,legacy:0})) {
    if (!e.phase.startsWith('feedback.') || !e.data.externalId || seen.has(e.eventId)) continue;
    const group = links.get(key(e,e.data.externalId));
    if (!group) continue;
    seen.add(e.eventId);
    for (const row of group) if (e.at >= row.first) row.feedback.push({
      action: e.phase, at: e.at, subCategoryId: e.data.final?.subCategoryId ?? e.data.subCategoryId,
    });
  }
  // Later actions are observations, never labels or proof of causation.
  return { runId, matched, fileHealth: stats, attempts: [...attempts].map(([attemptId,a]) => ({
    attemptId, ...a, incomplete: !a.stages.some(s => ['model.validated','model.failed'].includes(s)),
  })), rows: [...transactions].map(([id,{link, ...row}]) => {
    const [ownerKey, businessKey, transactionId] = JSON.parse(id);
    return {ownerKey,businessKey,transactionId,...row,missingOutcome: !row.outcome};
  }) };
}
module.exports = { summarize };
if (require.main === module) {
  const directory = join(process.env.LOCALAPPDATA || join(homedir(), '.local','state'), 'Keepintax','logs','classification-private-dev');
  summarize(directory, process.argv[2]).then(result => console.log(JSON.stringify(result,null,2)))
    .catch(() => { console.error('Unable to read a matching v2 run. Supply a run UUID and check local log access.'); process.exitCode=1; });
}
