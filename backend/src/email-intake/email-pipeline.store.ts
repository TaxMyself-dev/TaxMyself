import { linkFailure } from './links/link-failure';
import { PipelineRuntimeSample } from './email-pipeline-runtime';
import { Injectable, NotFoundException, ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { randomUUID } from 'crypto';
import { EmailPipelineOptions, EmailStage, safePipelineError } from './email-pipeline.policy';
import { pipelineTrace, pipelineTimed, PipelineTrace } from './email-pipeline.telemetry';

export interface PipelineRun {
  id: string; owner: string; integration_id: number; business: string; query_text: string;
  options_json: EmailPipelineOptions; state: string; stage_index: number; cursor: string | null;
  lease_token: string | null; expires_at: Date; started_at: Date; updated_at: Date;
}
export type PipelineEventInput = { itemId?: string; elapsedMs?: number; waitMs?: number; code?: string; causeCode?: string; httpStatus?: number; reason?: string; count?: number; bytes?: number; runtime?: PipelineRuntimeSample; budgetMs?: number; eligibleCount?: number; documentActionCount?: number; downloadControlCount?: number; linkDiagnostic?: ReturnType<typeof linkFailure> };

export interface BufferedPipelineEvent { outcome: string; input: PipelineEventInput; at: Date }

export const jsonValue = <T = any>(value: any): T => typeof value === 'string' ? JSON.parse(value) : value;
@Injectable()
export class EmailPipelineStore {
  constructor(readonly db: DataSource) {}
  enabled() { return process.env.EMAIL_PIPELINE_ENABLED === 'true'; }
  async query(sql: string, params: any[] = [], manager?: EntityManager) {
    // Never write a telemetry event on a second connection while holding the run's X lock.
    if (manager) return manager.query(sql, params);
    return pipelineTimed('DATABASE_ROUND_TRIP', () => this.db.query(sql, params));
  }
  async available() {
    if (!this.enabled()) return false;
    const rows = await this.query("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('email_pipeline_runs','email_pipeline_artifacts','email_pipeline_events')");
    return rows.length === 3;
  }
  async requireAvailable() { if (!(await this.available())) throw new ServiceUnavailableException('EMAIL_PIPELINE_SCHEMA_OR_CONFIGURATION_REQUIRED'); }
  async owned(id: string, owner: string): Promise<PipelineRun> {
    const [run] = await this.query('SELECT * FROM email_pipeline_runs WHERE id=? AND owner=?', [id, owner]);
    if (!run) throw new NotFoundException('Run unavailable');
    run.options_json = jsonValue(run.options_json); return run;
  }
  async lease(id: string): Promise<string | null> {
    const token = randomUUID();
    const result = await this.query("UPDATE email_pipeline_runs SET lease_token=?,lease_expires_at=DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 2 MINUTE) WHERE id=? AND state='RUNNING' AND expires_at>UTC_TIMESTAMP(3) AND (lease_token IS NULL OR lease_expires_at<UTC_TIMESTAMP(3))", [token, id]);
    return result.affectedRows === 1 ? token : null;
  }
  async fence(run: PipelineRun, manager?: EntityManager) {
    const [current] = await this.query("SELECT id FROM email_pipeline_runs WHERE id=? AND owner=? AND state='RUNNING' AND lease_token=? AND lease_expires_at>UTC_TIMESTAMP(3)" + (manager ? ' FOR UPDATE' : ''), [run.id, run.owner, run.lease_token], manager);
    if (!current) throw new ConflictException('PIPELINE_LEASE_LOST');
  }
  async downloadTransaction(run: PipelineRun, write: (manager: EntityManager) => Promise<void>) {
    const runner = this.db.createQueryRunner();
    try {
      await pipelineTimed('ATTACHMENT_DB_CONNECTION', () => runner.connect());
      await runner.startTransaction();
      try {
        await pipelineTimed('ATTACHMENT_DB_RUN_LOCK', () => this.fence(run, runner.manager));
        await pipelineTimed('ATTACHMENT_DB_WRITE', () => write(runner.manager));
        await pipelineTimed('ATTACHMENT_DB_COMMIT', () => runner.commitTransaction());
      } catch (error) {
        if (runner.isTransactionActive) await runner.rollbackTransaction();
        throw error;
      }
    } finally {
      await runner.release();
    }
  }

  async event(run: PipelineRun, stage: EmailStage, outcome: string, input: PipelineEventInput = {}, at?: Date) {
    await this.db.query("INSERT INTO email_pipeline_events (run_id,stage,item_id,outcome,elapsed_ms,wait_ms,details_json,at) VALUES (?,?,?,?,?,?,?,COALESCE(?,UTC_TIMESTAMP(3)))",
      this.eventValues(run, stage, outcome, input, at));
  }

  async recordBatch(run: PipelineRun, stage: EmailStage | 'RUNTIME', events: BufferedPipelineEvent[]) {
    if (!events.length) return;
    const placeholders = events.map(() => "(?,?,?,?,?,?,?,?)").join(",");
    const params = events.flatMap(({ outcome, input, at }) => this.eventValues(run, stage, outcome, input, at));
    try {
      await this.db.query("INSERT INTO email_pipeline_events (run_id,stage,item_id,outcome,elapsed_ms,wait_ms,details_json,at) VALUES " + placeholders, params);
    } catch (error) {
      throw Object.assign(new Error("PIPELINE_TELEMETRY_WRITE_FAILED"), { cause: error });
    }
  }

  private eventValues(run: PipelineRun, stage: EmailStage | 'RUNTIME', outcome: string, input: PipelineEventInput, at?: Date) {
    // Explicit allowlist: never persist provider messages, SQL, filenames, mail content or URLs.
    const { itemId, elapsedMs = 0, waitMs = 0, code, causeCode, httpStatus, reason, count, bytes, runtime, linkDiagnostic, budgetMs, eligibleCount, documentActionCount, downloadControlCount } = input;
    return [run.id, stage, itemId || null, outcome, Math.max(0, Math.round(elapsedMs)), Math.max(0, Math.round(waitMs)), JSON.stringify({ code, causeCode, httpStatus, reason, count, bytes, runtime, budgetMs, eligibleCount, documentActionCount, downloadControlCount, linkDiagnostic: linkDiagnostic && linkFailure('unknown', { diagnostic: linkDiagnostic }) }), at ?? null];
  }

  private async readProviderTimings(id: string) {
    const rows: { reason: string; at: Date; elapsedMs: number }[] = await this.query(
      "SELECT at,elapsed_ms elapsedMs,JSON_UNQUOTE(JSON_EXTRACT(details_json,'$.reason')) reason FROM email_pipeline_events WHERE run_id=? AND stage='READ' AND outcome IN ('DEPENDENCY_SUCCEEDED','DEPENDENCY_FAILED') AND JSON_UNQUOTE(JSON_EXTRACT(details_json,'$.reason')) IN ('GMAIL_ACCOUNT_CHECK','GMAIL_MESSAGE_FETCH','GMAIL_BATCH_ACCOUNT_CHECK','GMAIL_BATCH_PROXY_HTTP','GMAIL_BATCH_RESPONSE_DOWNLOAD','GMAIL_BATCH_REQUEST','GMAIL_INDIVIDUAL_READ','EMAIL_READ_DB_WRITE')",
      [id],
    );
    if (!rows.length) return undefined;
    return {
      accountCheckMs: this.activeTime(rows.filter(row => row.reason === 'GMAIL_ACCOUNT_CHECK')),
      messageFetchMs: this.activeTime(rows.filter(row => row.reason === 'GMAIL_MESSAGE_FETCH')),
      batchAccountCheckMs: this.activeTime(rows.filter(row => row.reason === 'GMAIL_BATCH_ACCOUNT_CHECK')),
      batchProxyMs: this.activeTime(rows.filter(row => row.reason === 'GMAIL_BATCH_PROXY_HTTP')),
      batchResponseDownloadMs: this.activeTime(rows.filter(row => row.reason === 'GMAIL_BATCH_RESPONSE_DOWNLOAD')),
      batchRequestMs: this.activeTime(rows.filter(row => row.reason === 'GMAIL_BATCH_REQUEST')),
      individualReadMs: this.activeTime(rows.filter(row => row.reason === 'GMAIL_INDIVIDUAL_READ')),
      databaseWriteMs: this.activeTime(rows.filter(row => row.reason === 'EMAIL_READ_DB_WRITE')),
    };
  }

  private activeTime(rows: { at: Date; elapsedMs: number }[]) {
    if (!rows.length) return undefined;
    const intervals = rows.map(row => {
      const end = new Date(row.at).getTime();
      return { start: end - Number(row.elapsedMs), end };
    }).sort((a, b) => a.start - b.start);
    let total = 0;
    let previousEnd = intervals[0].start;
    for (const { start, end } of intervals) {
      total += Math.max(0, end - Math.max(start, previousEnd));
      previousEnd = Math.max(previousEnd, end);
    }
    return total;
  }
  async measured<T>(run: PipelineRun, stage: EmailStage, operation: () => Promise<T>, itemId?: string, reason?: string,
    record: PipelineTrace['record'] = (outcome, input) => this.event(run, stage, outcome, input),
  ): Promise<T> {
    await this.fence(run);
    const start = performance.now();
    await record('STARTED', { itemId, reason });
    try {
      const result = await pipelineTrace.run({ runId: run.id, itemId, stage, record: (outcome, input) => record(outcome, { ...input, itemId }) }, operation);
      await record('SUCCEEDED', { itemId, reason, elapsedMs: performance.now() - start });
      return result;
    } catch (error) {
      await record('FAILED', { itemId, reason, elapsedMs: performance.now() - start, ...safePipelineError(error),
        ...(stage === 'LINKS' && error?.diagnostic ? { linkDiagnostic: linkFailure('unknown', error) } : {}) });
      throw error;
    }
  }
  async report(id: string, owner: string, after?: number) {
    const run = await this.owned(id, owner);
    if (after !== undefined && (!Number.isSafeInteger(after) || after < 0)) throw new ConflictException('Invalid event cursor');
    const [saved] = await this.query("SELECT details_json FROM email_pipeline_events WHERE run_id=? AND outcome='REPORT_SNAPSHOT' ORDER BY id LIMIT 1", [id]);
    const archived = saved ? jsonValue(saved.details_json).report : null;
    const [clock] = await this.query("SELECT TIMESTAMPDIFF(MICROSECOND,p.started_at,IF(p.state='RUNNING',UTC_TIMESTAMP(3),COALESCE((SELECT MAX(e.at) FROM email_pipeline_events e WHERE e.run_id=p.id AND e.stage NOT IN ('RESET','RUNTIME')),p.updated_at)))/1000 elapsedMs,(p.lease_token IS NOT NULL AND p.lease_expires_at>UTC_TIMESTAMP(3)) leaseActive,DATE_FORMAT(r.from_date,'%Y-%m-%d') fromDate,DATE_FORMAT(r.to_date,'%Y-%m-%d') toDate FROM email_pipeline_runs p LEFT JOIN email_import_runs r ON r.id=p.id AND r.firebase_id=p.owner WHERE p.id=? AND p.owner=?", [id, owner]);
    const events = await this.query('SELECT id,stage,item_id itemId,outcome,elapsed_ms elapsedMs,wait_ms waitMs,details_json details,at FROM email_pipeline_events WHERE run_id=? AND stage<>\'RUNTIME\'' + (after === undefined ? ' ORDER BY id DESC LIMIT 100' : ' AND id>? ORDER BY id LIMIT 100'), after === undefined ? [id] : [id, after]);
    if (after === undefined) events.reverse();
    const tail = { events: events.map(e => ({ ...e, details: jsonValue(e.details) })), nextCursor: events.length ? Number(events[events.length - 1].id) : after || 0 };
    const useArchive = archived && ['RESET','RESETTING','RESET_FAILED'].includes(run.state);
    // A stalled worker can leave updated_at behind while operations are still recording progress.
    // Count dispatch waiting only after the latest recorded activity in that stage.
    const stages = await this.query(`SELECT stage,MIN(at) firstAt,MAX(at) lastAt,
      TIMESTAMPDIFF(MICROSECOND,MIN(at),MAX(at))/1000 wallMs,
      SUM(outcome='SUCCEEDED') succeeded,SUM(outcome='FAILED') failed,SUM(outcome='SKIPPED') skipped,
      SUM(CASE WHEN outcome IN ('SUCCEEDED','FAILED') THEN elapsed_ms ELSE 0 END) operationMs,
      SUM(wait_ms) waitMs,
      SUM(CASE WHEN outcome='WAIT_FINISHED' AND JSON_UNQUOTE(JSON_EXTRACT(details_json,'$.reason'))='WORKER_DISPATCH_OR_LEASE_WAIT'
        THEN LEAST(wait_ms,COALESCE(GREATEST(0,TIMESTAMPDIFF(MICROSECOND,previous_at,at)/1000),wait_ms))
        ELSE 0 END) dispatchWaitMs
      FROM (
        SELECT stage,at,outcome,elapsed_ms,wait_ms,details_json,
          LAG(at) OVER (PARTITION BY stage ORDER BY at,id) AS previous_at
        FROM email_pipeline_events WHERE run_id=? AND stage NOT IN ('RESET','RUNTIME')
      ) stage_events GROUP BY stage`, [id]);
    if (useArchive) return {
      ...archived,
      stages: archived.stages.map(stage => ({
        ...stage,
        dispatchWaitMs: stages.find(current => current.stage === stage.stage)?.dispatchWaitMs ?? stage.dispatchWaitMs,
      })),
      run: { ...archived.run, originalState: archived.run.state, state: run.state, resetAt: run.updated_at, leaseActive: !!Number(clock.leaseActive) },
      ...tail,
    };
    const counts = await this.query('SELECT kind,state,COUNT(*) count FROM email_pipeline_artifacts WHERE run_id=? GROUP BY kind,state', [id]);
    const readProviderTimings = stages.some(stage => stage.stage === 'READ') ? await this.readProviderTimings(id) : undefined;
    const runtimeRows = await this.query("SELECT JSON_UNQUOTE(JSON_EXTRACT(details_json,'$.reason')) stage,COUNT(*) samples,MAX(CAST(JSON_UNQUOTE(JSON_EXTRACT(details_json,'$.runtime.hostCpuPct')) AS DECIMAL(8,1))) peakHostCpuPct,MIN(CAST(JSON_UNQUOTE(JSON_EXTRACT(details_json,'$.runtime.hostFreeMiB')) AS DECIMAL(12,1))) minHostFreeMiB,MAX(CAST(JSON_UNQUOTE(JSON_EXTRACT(details_json,'$.runtime.nodeCpuPct')) AS DECIMAL(9,1))) peakNodeCpuPct,MAX(CAST(JSON_UNQUOTE(JSON_EXTRACT(details_json,'$.runtime.nodeRssMiB')) AS DECIMAL(12,1))) peakNodeRssMiB,MAX(CAST(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(details_json,'$.runtime.nodeDelayMaxMs')),'null') AS DECIMAL(12,1))) peakNodeDelayMs FROM email_pipeline_events WHERE run_id=? AND stage='RUNTIME' GROUP BY JSON_UNQUOTE(JSON_EXTRACT(details_json,'$.reason'))", [id]);
    const runtime = runtimeRows.length ? runtimeRows : undefined;
    const [progress] = await this.query("SELECT MAX(at) lastProgressAt FROM email_pipeline_events WHERE run_id=? AND outcome IN ('SUCCEEDED','SKIPPED','STAGE_FINISHED','BYTES')", [id]);
    const [ready] = run.options_json?.progressive
      ? await this.query("SELECT COUNT(*) count FROM imported_documents WHERE email_run_id=? AND firebase_id=? AND email_work_state='AWAITING_APPROVAL'", [id, owner])
      : [];
    return { readyForReview: ready ? Number(ready.count) : undefined, run: { id:run.id,state:run.state,stageIndex:run.stage_index,options:run.options_json,startedAt:run.started_at,updatedAt:run.updated_at,expiresAt:run.expires_at,elapsedMs:Number(clock.elapsedMs),lastProgressAt:progress.lastProgressAt,leaseActive:!!Number(clock.leaseActive),fromDate:clock.fromDate,toDate:clock.toDate },stages,counts,readProviderTimings,runtime,...tail };
  }
  async comparisons(owner: string, integrationId: number) {
    const rows = await this.query('SELECT id FROM email_pipeline_runs WHERE owner=? AND integration_id=? ORDER BY started_at DESC LIMIT 10', [owner,integrationId]);
    const reports = [];
    for (const row of rows) {const {run,stages,counts}=await this.report(row.id,owner);reports.push({run,stages,counts});}
    return reports;
  }

}
