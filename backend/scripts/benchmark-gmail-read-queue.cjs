// Run from backend after npm run build. Gmail reads and a SELECT against the DEV database only.
require('dotenv').config();
const { createHash } = require('node:crypto');
const { monitorEventLoopDelay, performance } = require('node:perf_hooks');
const matrix = [[4,1],[8,1],[16,1],[20,1],[32,1],[50,1],[1,20],[2,20],[1,50],[2,50]];
const log = data => console.log(JSON.stringify(data));
const p95 = values => values.sort((a,b)=>a-b)[Math.max(0, Math.ceil(values.length * .95) - 1)];
const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

async function main() {
  const env = process.env;
  if (env.DB_DATABASE !== 'keepintax-dev-ob-mail' || env.DB_HOST !== '127.0.0.1' ||
      env.DB_PORT !== '13319' || env.DISABLE_SYNCHRONIZE !== 'true' || env.COMPOSIO_ENVIRONMENT !== 'dev') {
    throw new Error('Expected isolated DEV configuration');
  }
  const { NestFactory } = require('@nestjs/core');
  const { DataSource } = require('typeorm');
  const { AppModule } = require('../dist/app.module');
  const { drainEmailReadQueue } = require('../dist/email-intake/email-read-queue');
  const { pipelineTrace } = require('../dist/email-intake/email-pipeline.telemetry');
  const { GmailReaderService } = require('../dist/integrations/services/gmail-reader.service');
  const { UserIntegrationsService } = require('../dist/integrations/services/user-integrations.service');
  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  const db = app.get(DataSource);
  try {
    const runs = await db.query("SELECT id,owner,integration_id FROM email_pipeline_runs WHERE id LIKE '905e0fdc%' AND state='PAUSED'");
    if (runs.length !== 1) throw new Error('Expected one paused source run');
    const run = runs[0];
    const rows = await db.query("SELECT DISTINCT message_id FROM email_pipeline_artifacts WHERE run_id=? AND kind='message' ORDER BY message_id", [run.id]);
    if (rows.length !== 518) throw new Error('Expected exactly 518 unique messages');
    const integrations = app.get(UserIntegrationsService);
    // Keep even the provider's expired-auth error handling read-only in this benchmark.
    integrations.expireConnectedAccount = async () => undefined;
    const integration = await integrations.findOwnedByIdOrThrow(run.integration_id, run.owner);
    const reader = app.get(GmailReaderService);
    let baseline;
    async function measure(requests, batchSize, repeat = false) {
      const label = batchSize === 1 ? 'singles-' + requests : 'batch-' + batchSize + 'x' + requests;
      log({start:label,repeat,at:new Date().toISOString()});
      const phases = new Map();
      const results = new Map();
      const eventLoop = monitorEventLoopDelay({resolution:20});
      let fallbacks = 0, failures = 0, attachments = 0, links = 0, batchHits = 0;
      function recordTime(phase, ms) {
        if (!phases.has(phase)) phases.set(phase, []);
        phases.get(phase).push(ms);
      }
      const started = performance.now();
      const cpu = process.cpuUsage();
      eventLoop.enable();
      try {
        await pipelineTrace.run({runId:run.id,stage:'READ',record:async (outcome, event) => {
          if (outcome !== 'DEPENDENCY_STARTED' && Number.isFinite(event.elapsedMs)) recordTime(event.reason, event.elapsedMs);
        }}, () => drainEmailReadQueue(rows.map(row=>row.message_id), {requests,batchSize,writes:2,buffered:100}, async (group, request) => {
          let messages;
          if (batchSize > 1 && group.length > 1) {
            const before = performance.now();
            try { messages = await request(() => reader.durableMessageBatch(integration, group)); }
            catch { /* Individual reads recover failed batch calls. */ }
            finally { recordTime('batch', performance.now()-before); }
          }
          return Promise.all(group.map(async id => {
            const prefetched = messages?.get(id);
            if (prefetched) {
              try {
                const parts = await reader.durableParts(integration,id,prefetched);
                batchHits++;
                return parts;
              } catch { /* Re-read malformed messages individually. */ }
            }
            if (batchSize > 1 && group.length > 1) fallbacks++;
            return request(async () => {
              const before = performance.now();
              try { return await reader.durableParts(integration,id); }
              catch { failures++; return null; }
              finally { recordTime('individual', performance.now()-before); }
            });
          }));
        }, async (id, parts) => {
          if (!parts) return;
          const canonical = parts.map(part => {
            const link = part.metadata?.documentLink;
            if (link) links++; else attachments++;
            return JSON.stringify([part.path,part.filename,part.mimeType,part.skip,link,part.metadata?.documentLinkLabel]);
          }).sort();
          results.set(id, fingerprint(canonical));
        }));
      } finally { eventLoop.disable(); }
      if (!baseline && results.size === 518) baseline = results;
      const mismatches = baseline ? [...baseline].filter(([id, hash])=>results.get(id)!==hash).length : null;
      const usage = process.cpuUsage(cpu);
      const result = {label,requests,batchSize,repeat,seconds:+((performance.now()-started)/1000).toFixed(2),
        compared:results.size,mismatches,attachments,links,failures,fallbacks,batchHits,
        eventLoopP95Ms:+(eventLoop.percentile(95)/1e6).toFixed(1),cpuMs:(usage.user+usage.system)/1000,
        rssMiB:Math.round(process.memoryUsage().rss/1048576),
        timings:Object.fromEntries([...phases].map(([name, values])=>[name,{count:values.length,p95Ms:Math.round(p95(values))}]))};
      log(result);
      return result;
    }
    const results = [];
    for (const [requests, batch] of matrix) {
      const result = await measure(requests,batch);
      results.push(result);
      if (results.length === 1 && (result.failures || result.compared !== 518)) throw new Error('Baseline incomplete');
    }
    const ranked = results.filter(r=>r.mismatches === 0 && r.failures === 0).sort((a,b)=>a.seconds-b.seconds);
    for (const finalist of ranked.slice(0,2)) await measure(finalist.requests, finalist.batchSize, true);
  } finally { await db.destroy(); }
}

main().then(()=>process.exit(0)).catch(error=>{
  console.error('Benchmark stopped', error.name, error.code || '', String(error.message).split('\n')[0].slice(0,180));
  process.exit(1);
});
