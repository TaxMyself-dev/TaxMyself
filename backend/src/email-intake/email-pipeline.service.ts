import { inspectEdition } from './links/link-edition';
import { setTimeout as wait } from 'node:timers/promises';
import { drainEmailReadQueue, permits, validateEmailReadLimits } from './email-read-queue';
import { pipelineTimed, pipelineTrace } from './email-pipeline.telemetry';
import { EmailPipelineRuntime } from './email-pipeline-runtime';
import { EmailPipelineResetService } from './email-pipeline-reset.service';
import { Optional } from '@nestjs/common';
import { Injectable, ConflictException, BadRequestException, Logger, OnModuleDestroy } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { randomUUID, createHash } from 'crypto';
import { EntityManager } from 'typeorm';
import { EmailPipelineStore, PipelineRun, PipelineEventInput, BufferedPipelineEvent, jsonValue } from './email-pipeline.store';
import { EMAIL_STAGES, EmailStage, pipelineOptions, pipelinePool, progressiveStageSlots, selectedSource, validatePipelineDates, safePipelineError } from './email-pipeline.policy';
import { IntegrationProvider } from '../integrations/enums/integrations.enums';
import { UserIntegration } from '../integrations/entities/user-integration.entity';
import { GmailReaderService } from '../integrations/services/gmail-reader.service';
import { UserIntegrationsService } from '../integrations/services/user-integrations.service';
import { EmailRoutingService } from './email-routing.service';
import { EmailIntakeStorage } from './email-intake.storage';
import { EmailIntakeStore, EmailRun, EmailItem } from './email-intake.store';
import { DocumentAiStore } from '../document-ai/document-ai.store';
import { capacityProfile } from '../document-ai/document-ai.capacity';
import { PdfInspectionService } from '../protected-pdf/pdf-inspection.service';
import { LinkDownloader } from './links/link-downloader.service';
import { GMAIL_POLICY_VERSION } from '../documents/gmail-document-policy';

@Injectable()
export class EmailPipelineService implements OnModuleDestroy {
  private readonly runtime = new EmailPipelineRuntime();

  onModuleDestroy() { this.runtime.stop(); }
  private ticking = false;
  private readonly logger = new Logger(EmailPipelineService.name);
  constructor(readonly store: EmailPipelineStore, readonly reader: GmailReaderService,
    readonly integrations: UserIntegrationsService, readonly routing: EmailRoutingService,
    readonly storage: EmailIntakeStorage, readonly intake: EmailIntakeStore,
    readonly ai: DocumentAiStore, readonly pdf: PdfInspectionService, readonly links: LinkDownloader, @Optional() readonly resetter?: EmailPipelineResetService) {}

  async start(owner: string, integrationId: number, body: any) {
    await this.store.requireAvailable();
    const options = pipelineOptions(body?.options);
    if (process.env.LOCAL_EMAIL_JOBS === 'true' && options.stopAfter === 'COMPLETE') {
      options.progressive = true;
      options.stageSlots = progressiveStageSlots();
    }
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    validatePipelineDates(body?.fromDate, body?.toDate, today);
    const integration = await this.integrations.findOwnedByIdOrThrow(integrationId, owner);
    if (integration.status !== 'ACTIVE' || integration.connectionBackend !== 'COMPOSIO') throw new BadRequestException('Mailbox unavailable');
    await this.integrations.requireEmailDocumentSearchAuthorization(owner);
    const { initialBusiness: business } = await this.routing.initial(owner, integrationId);
    const end = new Date(body.toDate + 'T00:00:00Z'); end.setUTCDate(end.getUTCDate() + 1);
    const query = `after:${body.fromDate.replace(/-/g, '/')} before:${end.toISOString().slice(0, 10).replace(/-/g, '/')}`;
    const id = randomUUID();
    await this.store.db.transaction(async manager => {
      await this.store.query('SELECT id FROM user_integrations WHERE id=? AND firebase_id=? FOR UPDATE', [integrationId, owner], manager);
      const previous = await this.store.query("SELECT id FROM email_pipeline_runs WHERE owner=? AND integration_id=? AND state<>'RESET' LIMIT 1", [owner, integrationId], manager);
      if (previous.length) throw new ConflictException('RESET_PREVIOUS_TEST_REQUIRED');
      const active = await this.store.query("SELECT id FROM email_import_runs WHERE integration_id=? AND firebase_id=? AND pull_state IN ('RUNNING','RETRY','DIAGNOSTIC') LIMIT 1", [integrationId, owner], manager);
      if (active.length) throw new ConflictException('Mailbox has an active or paused run');
      // Legacy workers cannot select DIAGNOSTIC. No ordinary cursor is advanced by these runs.
      const scope = this.intake.workerScope;
      await this.store.query("INSERT INTO email_import_runs (id,firebase_id,business_number,integration_id,sync_type,query_text,from_date,to_date,scan_state,pull_state,processing_state,integration_finalized_at" + (scope ? ',worker_scope' : '') + ") VALUES (?,?,?,?,'MANUAL',?,?,?,'DONE','DIAGNOSTIC','WAITING',UTC_TIMESTAMP(3)" + (scope ? ',?' : '') + ')', [id, owner, business, integrationId, query, body.fromDate, body.toDate, ...(scope ? [scope] : [])], manager);
      await this.store.query("INSERT INTO email_pipeline_runs (id,owner,integration_id,business,query_text,options_json,worker_scope,state,expires_at) VALUES (?,?,?,?,?,?,?,'RUNNING',DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 24 HOUR))", [id, owner, integrationId, business, query, JSON.stringify(options), scope || null], manager);
    });
    return { id };
  }
  async resume(_owner: string, _id: string, _body: any) {
    throw new BadRequestException('CUMULATIVE_TEST_START_NEW_RUN');
  }
  async reset(owner: string, id: string, body: any) {
    await this.store.requireAvailable();
    if (!this.resetter) throw new BadRequestException('RESET_UNAVAILABLE');
    return this.resetter.reset(owner, id, body);
  }
  async cancel(owner: string, id: string) {
    await this.store.owned(id, owner);
    await this.store.db.transaction(async manager => {
      await this.store.query("UPDATE email_pipeline_runs SET state='CANCELLED' WHERE id=? AND owner=? AND state IN ('RUNNING','PAUSED','FAILED','EXPIRED')", [id, owner], manager);
      await this.store.query("UPDATE email_import_runs SET pull_state='DIAGNOSTIC_END',processing_state='ATTENTION',error_code='USER_CANCELLED',pull_finished_at=COALESCE(pull_finished_at,UTC_TIMESTAMP(3)),processing_finished_at=UTC_TIMESTAMP(3) WHERE id=? AND firebase_id=? AND pull_state='DIAGNOSTIC'", [id, owner], manager);
      await this.store.query("UPDATE document_processing_jobs j JOIN email_pipeline_runs r ON r.id=? AND r.owner=j.owner SET j.state='BLOCKED',j.error_code='USER_CANCELLED' WHERE j.owner=? AND r.options_json->>'$.progressive'='true' AND j.state='READY' AND j.lease_token IS NULL AND j.context_json->>'$.pipelineRunId'=r.id", [id, owner]);
      // Paid in-flight work is never deleted/replayed. Only unreleased, explicitly held work is cancelled.
      await this.store.query("UPDATE document_processing_jobs SET state='BLOCKED',error_code='USER_CANCELLED' WHERE owner=? AND state='PAUSED' AND JSON_UNQUOTE(JSON_EXTRACT(context_json,'$.pipelineRunId'))=?", [owner, id], manager);
    });
    return { id };
  }
  @Cron('*/2 * * * * *', { name: 'emailPipelineStages' })
  async tick() {
    if (this.ticking || !this.store.enabled()) return;
    this.ticking = true;
    try {
      this.runtime.start();
      if (!(await this.store.available())) return;
      await this.store.query("UPDATE email_pipeline_runs SET state='EXPIRED' WHERE expires_at<=UTC_TIMESTAMP(3) AND state IN ('RUNNING','PAUSED')");
      const runs = await this.store.query("SELECT id,owner,TIMESTAMPDIFF(MICROSECOND,updated_at,UTC_TIMESTAMP(3))/1000 dispatchWaitMs FROM email_pipeline_runs WHERE state='RUNNING' AND expires_at>UTC_TIMESTAMP(3) AND worker_scope<=>? ORDER BY updated_at LIMIT 4", [this.intake.workerScope || null]);
      for (const row of runs) {
        const token = await this.store.lease(row.id); if (!token) continue;
        const run = await this.store.owned(row.id, row.owner); run.lease_token = token;
        const sampledStage = EMAIL_STAGES[run.stage_index];
        const sampleFrom = Date.now() - Number(row.dispatchWaitMs || 0);
        await this.store.event(run, sampledStage, 'WAIT_FINISHED', { reason: 'WORKER_DISPATCH_OR_LEASE_WAIT', waitMs: Number(row.dispatchWaitMs || 0) });
        let leaseError: unknown;
        let heartbeat: Promise<unknown> | undefined;
        const timer = setInterval(() => {
          if (heartbeat) return;
          heartbeat = this.store.query("UPDATE email_pipeline_runs SET lease_expires_at=DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 2 MINUTE) WHERE id=? AND lease_token=? AND state='RUNNING'", [run.id, token])
            .then(r => { if (r.affectedRows !== 1) throw new Error('PIPELINE_LEASE_LOST'); }).catch(e => { leaseError = e; }).finally(() => { heartbeat = undefined; });
        }, 20000); timer.unref();
        try {
          await this.recoverLinkAttempts(run);
          await this.step(run); if (leaseError) throw leaseError;
        }
        catch (error) {
          await this.store.event(run, EMAIL_STAGES[run.stage_index], 'FAILED', safePipelineError(error));
          await this.store.query("UPDATE email_pipeline_runs SET state='FAILED' WHERE id=? AND lease_token=?", [run.id, token]);
          this.logger.warn(JSON.stringify({ event: 'email.pipeline.failure', runId: run.id, stage: EMAIL_STAGES[run.stage_index], ...safePipelineError(error) }));
        } finally {
          clearInterval(timer); if (heartbeat) await heartbeat;
          await this.store.query('UPDATE email_pipeline_runs SET lease_token=NULL,lease_expires_at=NULL WHERE id=? AND lease_token=?', [run.id, token]);
          try {
            const samples = this.runtime.collect(sampleFrom);
            await this.store.recordBatch(run, 'RUNTIME', samples.map(({ at, runtime }) => ({
              at, outcome: 'RUNTIME_SAMPLE', input: { reason: sampledStage, runtime },
            })));
          } catch (error) {
            this.logger.warn(JSON.stringify({ event: 'email.pipeline.runtime_sample_failure', ...safePipelineError(error) }));
          }
        }
      }
    } catch (error) { this.logger.warn(JSON.stringify({ event: 'email.pipeline.dispatch_failure', ...safePipelineError(error) })); }
    finally { this.ticking = false; }
  }
  private async advance(run: PipelineRun) {
    await this.store.fence(run);
    const next = run.stage_index + 1;
    const [errors] = next >= EMAIL_STAGES.length ? await this.store.query("SELECT COUNT(*) n FROM email_pipeline_artifacts WHERE run_id=? AND state IN ('FAILED','INVALID','PASSWORD_REQUIRED','PASSWORD_REQUIRED_STORED')", [run.id]) : [];
    const state = next >= EMAIL_STAGES.length ? Number(errors?.n || 0) ? 'ATTENTION' : 'COMPLETE' : next > EMAIL_STAGES.indexOf(run.options_json.stopAfter) ? 'PAUSED' : 'RUNNING';
    await this.store.event(run, EMAIL_STAGES[run.stage_index], 'STAGE_FINISHED');
    const updated = await this.store.query("UPDATE email_pipeline_runs SET stage_index=?,state=?,`cursor`=NULL WHERE id=? AND lease_token=? AND state='RUNNING'", [next, state, run.id, run.lease_token]);
    if (updated.affectedRows === 0) throw new Error('PIPELINE_LEASE_LOST');
    return state === 'RUNNING' ? EMAIL_STAGES[next] : undefined;
  }
  private async rows(run: PipelineRun, state: string, kind?: string, limit = 20, includeDeferred = true) {
    const inspected = state === 'INSPECTED';
    const order = kind === 'link' && state === 'SELECTED'
      ? `(JSON_EXTRACT(metadata_json,'$.linkDeferred') IS NOT NULL),
         CASE WHEN JSON_UNQUOTE(JSON_EXTRACT(metadata_json,'$.linkEdition'))='original'
         THEN IF(LOCATE('https://www.jgive.com/download_invoice/',JSON_UNQUOTE(JSON_EXTRACT(metadata_json,'$.documentLink')))=1,0,1)
         ELSE 2 END,`
      : inspected ? "IF(JSON_UNQUOTE(JSON_EXTRACT(inspection_json,'$.edition.kind'))='copy',1,0)," : '';
    return this.store.query('SELECT id,message_id,part_path,kind,state,metadata_json,filename,mime_type,content_hash,import_id,job_id,created_at' +
      (inspected ? ',inspection_json' : '') + ' FROM email_pipeline_artifacts WHERE run_id=? AND state=?' +
      (kind ? ' AND kind=?' : '') + (!includeDeferred && kind === 'link' ? " AND JSON_EXTRACT(metadata_json,'$.linkDeferred') IS NULL" : '') +
      ' ORDER BY ' + order + 'created_at,id LIMIT ?', kind ? [run.id, state, kind, limit] : [run.id, state, limit]);
  }
  private async change(run: PipelineRun, id: string, state: string) {
    await this.store.fence(run);
    await this.store.query('UPDATE email_pipeline_artifacts SET state=? WHERE id=? AND run_id=?', [state, id, run.id]);
  }
  private async recoverLinkAttempts(run: PipelineRun) {
    const outcomes = await this.store.db.transaction(async manager => {
      await this.store.fence(run, manager);
      const interrupted = await this.store.query(
        "SELECT id,state,JSON_EXTRACT(metadata_json,'$.linkRecoveryRetried') retried FROM email_pipeline_artifacts WHERE run_id=? AND state IN ('LINK_PREFLIGHT','LINK_ATTEMPT_RESERVED') FOR UPDATE",
        [run.id], manager);
      for (const item of interrupted) {
        const retry = item.state === 'LINK_PREFLIGHT' && item.retried == null;
        await this.store.query(
          "UPDATE email_pipeline_artifacts SET state=?,metadata_json=IF(?='SELECTED',JSON_SET(COALESCE(metadata_json,JSON_OBJECT()),'$.linkRecoveryRetried',1),metadata_json) WHERE id=? AND run_id=?",
          [retry ? 'SELECTED' : 'FAILED', retry ? 'SELECTED' : 'FAILED', item.id, run.id], manager);
        item.retry = retry;
      }
      return interrupted;
    });
    for (const item of outcomes) {
      await this.store.event(run, 'LINKS', item.retry ? 'RETRY' : 'FAILED', {
        itemId: item.id,
        ...(item.retry ? {} : { code: 'LINK_ATTEMPT_INTERRUPTED' }),
        reason: item.retry ? 'LINK_PREFLIGHT_INTERRUPTED_REQUEUED'
          : item.state === 'LINK_PREFLIGHT' ? 'LINK_RECOVERY_RETRY_EXHAUSTED' : 'NO_SAVED_RESULT_AFTER_WORKER_INTERRUPTION',
      });
    }
  }

  private async itemOperations(run: PipelineRun, rows: any[], operation: (row: any) => Promise<void>, stage = EMAIL_STAGES[run.stage_index], slots = run.options_json.stageSlots?.[stage] ?? run.options_json.concurrency) {
    const admitted = performance.now();
    const events: BufferedPipelineEvent[] | undefined = stage === 'READ' ? [] : undefined;
    try {
      await pipelinePool(rows, slots, async row => {
        const record = async (outcome: string, input: PipelineEventInput) => {
          const event = { ...input, itemId: row.id };
          if (events) events.push({ outcome, input: event, at: new Date() });
          else await this.store.event(run, stage, outcome, event);
        };
        await record('WAIT_FINISHED', { waitMs: performance.now() - admitted, reason: 'LOCAL_CONCURRENCY_SLOT' });
        try { await this.store.measured(run, stage, () => operation(row), row.id, undefined, record); }
        catch (error) { await this.change(run, row.id, 'FAILED'); }
      });
    } finally {
      if (events?.length) await this.store.recordBatch(run, stage, events);
    }
  }
  private async listPages(run: PipelineRun, integration: UserIntegration) {
    const deadline = performance.now() + 30_000;
    const maxPages = 20;
    let cursor = run.cursor || undefined;
    const fetchPage = async (token?: string) => {
      // Event inserts reference the run row, so defer them while a page transaction holds its lock.
      const events: { outcome: string; input: PipelineEventInput; at: Date }[] = [];
      try {
        const page = await this.store.measured(run, 'LIST',
          () => this.reader.durablePage(integration, run.query_text, token), undefined, 'MAIL_PROVIDER_REQUEST',
          async (outcome, input) => { events.push({ outcome, input, at: new Date() }); });
        return { status: 'fulfilled' as const, page, events };
      } catch (error) {
        return { status: 'rejected' as const, error, events };
      }
    };

    let incoming: Awaited<ReturnType<typeof fetchPage>> | undefined = await fetchPage(cursor);
    for (let index = 0; incoming; index++) {
      const current = incoming;
      const flushEvents = async () => {
        for (const { outcome, input, at } of current.events) {
          await this.store.event(run, 'LIST', outcome, input, at);
        }
      };
      if (current.status === 'rejected') {
        await flushEvents();
        throw current.error;
      }
      const { page } = current;
      const next = page.nextPageToken;
      if (next && next === cursor) throw new Error('REPEATED_PAGE_CURSOR');
      const prefetched = next && index + 1 < maxPages && performance.now() < deadline
        ? fetchPage(next) : undefined;
      const timings: BufferedPipelineEvent[] = [];
      const measure = async (reason: string, operation: () => Promise<void>) => {
        const started = performance.now();
        await operation();
        timings.push({ outcome: 'DEPENDENCY_SUCCEEDED', input: { reason, elapsedMs: performance.now() - started }, at: new Date() });
      };
      try {
        await this.store.db.transaction(async manager => {
          await this.store.fence(run, manager);
          await measure('LIST_MESSAGE_WRITES', async () => {
            if (!page.ids.length) return;
            const values = page.ids.map(() => "(?,?,?,'@message','message','DISCOVERED')").join(',');
            const params = page.ids.flatMap(messageId => [randomUUID(), run.id, messageId]);
            await this.store.query('INSERT IGNORE INTO email_pipeline_artifacts (id,run_id,message_id,part_path,kind,state) VALUES ' + values, params, manager);
          });
          // Commit IDs and the resume cursor together. The final page keeps its cursor until advance succeeds.
          if (next) await measure('LIST_CURSOR_UPDATE', async () => {
            await this.store.query('UPDATE email_pipeline_runs SET `cursor`=? WHERE id=? AND lease_token=?', [next, run.id, run.lease_token], manager);
          });
        });
        const savedAt = new Date();
        await measure('LIST_REPORT_WRITES', async () => {
          await flushEvents();
          await this.store.event(run, 'LIST', 'COUNT', { count: page.ids.length }, savedAt);
        });
        await this.store.recordBatch(run, 'LIST', timings);
        if (!next) await this.advance(run);
      } finally {
        // Drain the speculative read before releasing the lease. A failed save still throws.
        incoming = await prefetched;
      }
      cursor = next;
    }
  }

  private readLimits(concurrency: number) {
    if (process.env.LOCAL_EMAIL_JOBS !== 'true') return {requests:concurrency,batchSize:1,writes:concurrency,buffered:20};
    return validateEmailReadLimits({
      requests: Number(process.env.EMAIL_READ_REQUESTS || concurrency),
      batchSize: Number(process.env.EMAIL_READ_BATCH_SIZE || 1),
      writes: Number(process.env.EMAIL_READ_WRITE_SLOTS || 2),
      buffered: Number(process.env.EMAIL_READ_BUFFERED || 100),
    });
  }

  async step(run: PipelineRun) {
    const stage = EMAIL_STAGES[run.stage_index];
    const integration = await this.integrations.findOwnedByIdOrThrow(run.integration_id, run.owner);
    if (integration.status !== 'ACTIVE') throw new Error('MAILBOX_INACTIVE');
    if (stage === 'LIST') return this.listPages(run, integration);
    // The existing run lease covers both lanes. Always drain them before releasing it.
    if (!run.options_json.progressive || run.stage_index < EMAIL_STAGES.indexOf('ATTACHMENTS') || stage === 'COMPLETE') {
      return this.processStage(run, integration, stage);
    }
    const downstream = EMAIL_STAGES.slice(Math.max(EMAIL_STAGES.indexOf('INSPECT'), run.stage_index + 1));
    const stop = new AbortController();
    const pump = async (lane: EmailStage) => {
      try {
        while (!stop.signal.aborted) {
          await this.processStage(run, integration, lane, false);
          await wait(500, undefined, {signal: stop.signal});
        }
      } catch (error) {
        if (stop.signal.aborted && error.name === 'AbortError') return;
        stop.abort();
        throw error;
      }
    };
    let drainStarted: number;
    let drainStage = stage;
    const processPrimary = async () => {
      if (stage === 'LINKS' && run.options_json.sources === 'both') return this.processLinkPass(run, integration, stop);
      const next = await this.processStage(run, integration, stage);
      if (stage === 'ATTACHMENTS' && next === 'LINKS' && run.options_json.sources === 'both' && !stop.signal.aborted) {
        // The attachment stage is durably finished. Reuse its lease while the document stages keep working.
        const linksRun = { ...run, stage_index: EMAIL_STAGES.indexOf('LINKS'), cursor: null };
        drainStage = 'LINKS';
        await this.processLinkPass(linksRun, integration, stop);
      }
    };
    const tasks = await Promise.allSettled([
      processPrimary().finally(() => {
        drainStarted = performance.now();
        stop.abort();
      }),
      ...downstream.map(pump),
    ]);
    for (const result of tasks) if (result.status === 'rejected') throw result.reason;
    await this.store.event(run, drainStage, 'WAIT_FINISHED', { reason: 'IN_FLIGHT_DOWNSTREAM_DRAIN', waitMs: performance.now() - drainStarted });
  }

  private async scanMessages(run: PipelineRun, integration: UserIntegration, stage: 'READ' | 'LINKS', signal?: AbortSignal) {
    const linkPass = stage === 'LINKS';
    // Discover both kinds from the same verified Gmail response. Only the LINKS
    // stage may contact a supplier. Unmarked rows still use the recovery pass.
    const combined = !linkPass && integration.provider === IntegrationProvider.GOOGLE &&
      run.options_json.progressive && run.options_json.sources === 'both' &&
      EMAIL_STAGES.indexOf(run.options_json.stopAfter) >= EMAIL_STAGES.indexOf('LINKS');
    const scanSource = linkPass || (run.options_json.progressive && run.options_json.sources === 'links')
      ? 'links' : run.options_json.progressive ? 'attachments' : 'both';
    const deadline = performance.now() + 30_000;
    for (let batch = 0; batch < 4 && !signal?.aborted && performance.now() < deadline; batch++) {
      const rows: { id: string; message_id: string }[] = linkPass
        ? await this.store.query("SELECT id,message_id FROM email_pipeline_artifacts WHERE run_id=? AND kind='message' AND state IN ('READ','FAILED') AND JSON_EXTRACT(metadata_json,'$.linkPassCompleted') IS NULL ORDER BY created_at,id LIMIT 200", [run.id])
        : await this.rows(run, 'DISCOVERED', 'message', process.env.LOCAL_EMAIL_JOBS === 'true' ? 200 : 20);
      if (!rows.length) return true;
      const limits = this.readLimits(run.options_json.concurrency);
      const events: BufferedPipelineEvent[] = [];
      const admitted = performance.now();
      const trace = async <T>(itemId: string | undefined, reason: string | undefined, action: () => Promise<T>) => {
        const record = async (kind: string, input: PipelineEventInput) => {
          events.push({ at: new Date(), outcome: kind, input: {...input, itemId} });
        };
        return pipelineTrace.run({runId: run.id, stage, itemId, record},
          () => reason ? pipelineTimed(reason, action) : action());
      };
      try {
        await drainEmailReadQueue(rows, limits, async (group, request) => {
          await this.store.fence(run);
          const started = performance.now();
          for (const row of group) {
            events.push({at:new Date(),outcome:'WAIT_FINISHED',input:{itemId:row.id,waitMs:started-admitted,reason:'LOCAL_CONCURRENCY_SLOT'}});
          }
          const prefetched = group.length > 1 ? await request(() =>
            trace(undefined, 'GMAIL_BATCH_REQUEST', () => this.reader.durableMessageBatch(integration, group.map(row => row.message_id)))) : undefined;
          return Promise.all(group.map(async row => {
            const message = prefetched?.get(row.message_id);
            let retryLinks = false;
            const partsFor = (prefetched?: Parameters<GmailReaderService['durableParts']>[2]) =>
              combined
                ? this.reader.durableParts(integration, row.message_id, prefetched, 'both', () => { retryLinks = true; })
                : scanSource === 'both'
                ? (prefetched ? this.reader.durableParts(integration, row.message_id, prefetched) : this.reader.durableParts(integration, row.message_id))
                : this.reader.durableParts(integration, row.message_id, prefetched, scanSource);
            const individual = () => request(() => trace(row.id, linkPass ? 'GMAIL_LINK_PASS_READ' : 'GMAIL_INDIVIDUAL_READ', () => partsFor()));
            try {
              const parts = message
                ? await trace(row.id, undefined, () => partsFor(message)).catch(individual)
                : await individual();
              return {parts, started, retryLinks};
            } catch (error) { return {error, started}; }
          }));
        }, {
          size: 20,
          save: async entries => {
            const readIds: string[] = [], failedIds: string[] = [], combinedIds: string[] = [];
            const artifacts: (string | undefined)[][] = [];
            for (const { item, result } of entries) {
              if ('error' in result) {
                failedIds.push(item.id);
              } else {
                (combined && !result.retryLinks ? combinedIds : readIds).push(item.id);
                for (const part of result.parts) {
                  artifacts.push([randomUUID(), run.id, item.message_id, part.path,
                    part.path.startsWith('link:') ? 'link' : 'attachment', ...(linkPass ? [part.skip ? 'SKIPPED' : 'SELECTED'] : []), part.filename, part.mimeType,
                    JSON.stringify({ ...part.metadata, skip: part.skip })]);
                }
              }
            }
            await trace(undefined, 'EMAIL_READ_DB_WRITE', () => this.store.db.transaction(async manager => {
              await this.store.fence(run, manager);
              for (let offset = 0; offset < artifacts.length; offset += 100) {
                const chunk = artifacts.slice(offset, offset + 100);
                const values = chunk.map(() => linkPass ? '(?,?,?,?,?,?,?,?,?)' : "(?,?,?,?,?,'FOUND',?,?,?)").join(',');
                await this.store.query("INSERT IGNORE INTO email_pipeline_artifacts (id,run_id,message_id,part_path,kind,state,filename,mime_type,metadata_json) VALUES " + values, chunk.flat(), manager);
              }
              if (combinedIds.length) {
                // Commit the marker with the parts, including messages with no links.
                const placeholders = combinedIds.map(() => '?').join(',');
                await this.store.query("UPDATE email_pipeline_artifacts SET state='READ',metadata_json=JSON_SET(COALESCE(metadata_json,JSON_OBJECT()),'$.linkPassCompleted',TRUE) WHERE run_id=? AND state='DISCOVERED' AND id IN (" + placeholders + ")", [run.id, ...combinedIds], manager);
              }
              for (const [state, ids] of [['READ', readIds], ['FAILED', failedIds]] as const) {
                if (!ids.length) continue;
                const placeholders = ids.map(() => '?').join(',');
                if (linkPass) {
                  const stateUpdate = state === 'FAILED' ? "state='FAILED'," : '';
                  await this.store.query("UPDATE email_pipeline_artifacts SET " + stateUpdate + "metadata_json=JSON_SET(COALESCE(metadata_json,JSON_OBJECT()),'$.linkPassCompleted',TRUE) WHERE run_id=? AND id IN (" + placeholders + ")", [run.id, ...ids], manager);
                } else {
                  await this.store.query("UPDATE email_pipeline_artifacts SET state=? WHERE run_id=? AND state='DISCOVERED' AND id IN (" + placeholders + ")", [state, run.id, ...ids], manager);
                }
              }
            }));
            const at = new Date();
            if (linkPass) for (const row of artifacts) {
              const metadata = JSON.parse(row[8] || '{}');
              if (metadata.skip || metadata.linkDeferred) events.push({at, outcome:metadata.skip ? 'SKIPPED' : 'DEFERRED', input:{itemId:row[0], reason:metadata.skip || metadata.linkDeferred}});
            }
            for (const { item, result } of entries) {
              events.push('error' in result
                ? {at,outcome:'FAILED',input:{itemId:item.id,...safePipelineError(result.error)}}
                : {at,outcome:linkPass ? 'LINK_MESSAGE_SCANNED' : 'SUCCEEDED',input:{itemId:item.id,elapsedMs:performance.now()-result.started}});
            }
          },
        });
      } finally {
        if (events.length) await this.store.recordBatch(run, stage, events);
      }
    }
    return false;
  }

  private async processLinkPass(run: PipelineRun, integration: UserIntegration, stop: AbortController) {
    const { signal } = stop;
    let scanComplete = false;
    const scan = async () => {
      while (!signal.aborted && !scanComplete) {
        scanComplete = await this.scanMessages(run, integration, 'LINKS', signal);
      }
    };
    // Keep the same four direct permits and four browser admissions across
    // SELECT pages. A slow Chromium job must not block the next page of PDFs.
    const direct = permits(4), browser = permits(4);
    const busy = new Set<string>();
    let queue: {id: string; message_id: string; part_path: string}[] = [];
    let refill: Promise<void> | undefined;
    let exhausted = false;
    const readPage = async () => {
      // A row can still be SELECTED while its preflight event is being written.
      // Snapshot before the query, even if that worker finishes during the read.
      const exclude = new Set(busy);
      const scanWasComplete = scanComplete;
      const page = await this.rows(run, 'SELECTED', 'link', 20, scanWasComplete);
      queue = page.filter(row => !exclude.has(row.id));
      if (queue.length) return;
      // Fewer active workers than the page size, so no eligible row can be hidden.
      if (scanWasComplete) exhausted = true;
      else await wait(250, undefined, { signal }).catch(error => {
        if (!signal.aborted || error.name !== 'AbortError') throw error;
      });
    };
    const download = async () => {
      while (!signal.aborted && !exhausted) {
        const row = queue.shift();
        if (!row) {
          refill ??= readPage().finally(() => { refill = undefined; });
          await refill;
          continue;
        }
        busy.add(row.id);
        try {
          await this.downloadRows(run, integration, 'LINKS', [row], 1, direct, browser);
        } finally {
          busy.delete(row.id);
        }
      }
    };
    const stopOnError = async (work: () => Promise<void>) => {
      try { await work(); }
      catch (error) { stop.abort(); throw error; }
    };
    const tasks = await Promise.allSettled([stopOnError(scan), ...Array.from({ length: 8 }, () => stopOnError(download))]);
    for (const result of tasks) if (result.status === 'rejected') throw result.reason;
    if (!signal.aborted) return this.advance(run);
  }

  private async downloadBatch(run: PipelineRun, integration: UserIntegration, stage: 'ATTACHMENTS' | 'LINKS') {
    const rows = await this.rows(run, 'SELECTED', stage === 'LINKS' ? 'link' : 'attachment');
    if (!rows.length) return false;
    if (stage === 'ATTACHMENTS' && run.options_json.progressive) {
      await this.downloadAttachments(run, integration, rows);
      return true;
    }
    await this.downloadRows(run, integration, stage, rows);
    return true;
  }

  private async downloadRows(
    run: PipelineRun, integration: UserIntegration, stage: 'ATTACHMENTS' | 'LINKS',
    rows: {id: string; message_id: string; part_path: string}[], slots?: number,
    directSlot?: ReturnType<typeof permits>, browserAdmission?: ReturnType<typeof permits>,
  ) {
    await this.itemOperations(run, rows, async row => {
      let bytes: Buffer;
      let cleanupDiagnostic: PipelineEventInput['linkDiagnostic'];
      if (stage === 'LINKS') {
        // Only preflight can be retried after interruption. Fence before model calls and browser actions.
        await this.change(run, row.id, 'LINK_PREFLIGHT');
        const verifySource = () => pipelineTimed('GMAIL_LINK_SOURCE_VALIDATION',
          () => this.reader.assertLinkedSource(integration, row.message_id, row.part_path));
        const assertAllowed = async () => {
          await this.store.fence(run);
          return verifySource();
        };
        const waiting = performance.now();
        let releaseDirect = directSlot ? await directSlot() : undefined;
        const leaveDirect = () => { releaseDirect?.(); releaseDirect = undefined; };
        let releaseBrowser: (() => void) | undefined;
        const reserveExternalAction = async () => {
          await this.store.db.transaction(async manager => {
            await this.store.fence(run, manager);
            const result = await this.store.query(
              "UPDATE email_pipeline_artifacts SET state='LINK_ATTEMPT_RESERVED' WHERE id=? AND run_id=? AND state IN ('LINK_PREFLIGHT','LINK_ATTEMPT_RESERVED')",
              [row.id, run.id], manager);
            if (!result.affectedRows) throw Error('LINK_ATTEMPT_RESERVATION_LOST');
          });
        };
        try {
          if (directSlot) await pipelineTrace.getStore()?.record('WAIT_FINISHED', { reason: 'LINK_DIRECT_QUEUE', waitMs: performance.now() - waiting });
          const url = await assertAllowed();
          // The downloader invokes its entry guard synchronously. Let that call
          // consume this preflight exactly once. Any later call must revalidate.
          let entering = true;
          const guard = async () => {
            if (!entering) await assertAllowed();
            entering = false;
          };
          const downloading = this.links.download(url, { assertAllowed: guard, reserveModel: reserveExternalAction,
            reserveBrowserAction: reserveExternalAction,
            onBrowserFallback: browserAdmission && (async signal => {
              const waiting = performance.now();
              try {
                releaseBrowser = await browserAdmission(1, signal);
                leaveDirect();
              } finally {
                await pipelineTrace.getStore()?.record('WAIT_FINISHED', { reason: 'LINK_BROWSER_ADMISSION', waitMs: performance.now() - waiting });
              }
            }),
            costOwner: { owner: run.owner, actor: run.owner }, costParentId: row.id });
          entering = false;
          const result = await downloading;
          bytes = result.bytes;
          cleanupDiagnostic = result.diagnostic as PipelineEventInput['linkDiagnostic'];
        } finally {
          leaveDirect();
          releaseBrowser?.();
        }
      } else bytes = await pipelineTimed('ATTACHMENT_DOWNLOAD', () => this.reader.durableDownload(integration, row.message_id, row.part_path));
      if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw new Error('ATTACHMENT_SIZE_LIMIT');
      await pipelineTimed('DOWNLOADED_FILE_DB_WRITE', () => this.store.db.transaction(async manager => {
        await this.store.fence(run, manager);
        await this.writeDownloaded(run, row.id, bytes, manager);
      }));
      if (cleanupDiagnostic?.cleanupFailed) {
        await this.store.event(run, stage, 'WARNING', { itemId: row.id, linkDiagnostic: cleanupDiagnostic });
      }
      await this.store.event(run, stage, 'BYTES', { itemId: row.id, bytes: bytes.length });
    }, stage, slots);
  }

  private async writeDownloaded(run: PipelineRun, id: string, bytes: Buffer, manager: EntityManager) {
    const [used] = await this.store.query('SELECT COALESCE(SUM(size_bytes),0) bytes FROM email_pipeline_artifacts WHERE run_id=?', [run.id], manager);
    if (Number(used.bytes) + bytes.length > 128 * 1024 * 1024) throw new Error('TEMPORARY_RUN_STORAGE_LIMIT');
    await this.store.query("UPDATE email_pipeline_artifacts SET content=?,size_bytes=?,content_hash=?,state='DOWNLOADED' WHERE id=? AND run_id=?", [bytes, bytes.length, createHash('sha256').update(bytes).digest('hex'), id, run.id], manager);
  }

  private async downloadAttachments(run: PipelineRun, integration: UserIntegration, rows: { id: string; message_id: string; part_path: string }[]) {
    const admitted = performance.now();
    const slots = run.options_json.stageSlots?.ATTACHMENTS ?? run.options_json.concurrency;
    await drainEmailReadQueue(rows, { requests: slots, batchSize: 1, writes: 1, buffered: slots + 2 },
      async ([row], request) => request(async () => {
        const events: BufferedPipelineEvent[] = [];
        const record = async (outcome: string, input: PipelineEventInput) => {
          events.push({ outcome, input: { ...input, itemId: row.id }, at: new Date() });
        };
        await this.store.fence(run);
        const started = performance.now();
        await record('WAIT_FINISHED', { reason: 'LOCAL_CONCURRENCY_SLOT', waitMs: started - admitted });
        await record('STARTED', {});
        return pipelineTrace.run({ runId: run.id, stage: 'ATTACHMENTS', itemId: row.id, record }, async () => {
          try {
            const bytes = await pipelineTimed('ATTACHMENT_DOWNLOAD', () => this.reader.durableDownload(integration, row.message_id, row.part_path));
            if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw new Error('ATTACHMENT_SIZE_LIMIT');
            return [{ bytes, readyAt: performance.now(), started, events, record }];
          } catch (error) {
            await record('FAILED', { reason: 'ATTACHMENT_FETCH', ...safePipelineError(error), elapsedMs: performance.now() - started });
            return [{ bytes: undefined, readyAt: performance.now(), started, events, record }];
          }
        });
      }),
      async (row, result) => {
        const { bytes, readyAt, started, events, record } = result;
        try {
          if (!bytes) {
            await this.change(run, row.id, 'FAILED');
            return;
          }
          await record('WAIT_FINISHED', { reason: 'ATTACHMENT_WRITE_QUEUE', waitMs: performance.now() - readyAt });
          await pipelineTrace.run({ runId: run.id, stage: 'ATTACHMENTS', itemId: row.id, record },
            () => pipelineTimed('DOWNLOADED_FILE_DB_WRITE', () => this.store.downloadTransaction(run,
              manager => this.writeDownloaded(run, row.id, bytes, manager))));
          await record('BYTES', { bytes: bytes.length });
          await record('SUCCEEDED', { elapsedMs: performance.now() - started });
        } catch (error) {
          const failure = safePipelineError(error);
          await record('FAILED', { reason: 'ATTACHMENT_PERSIST', ...failure });
          if (failure.code !== 'TEMPORARY_RUN_STORAGE_LIMIT') throw error;
          await this.change(run, row.id, 'FAILED');
        } finally {
          await this.store.recordBatch(run, 'ATTACHMENTS', events);
        }
      });
  }

  private async processStage(run: PipelineRun, integration: UserIntegration, stage: EmailStage, primary = true) {
    const advance = () => primary ? this.advance(run) : Promise.resolve();
    if (stage === 'READ') {
      if (await this.scanMessages(run, integration, stage)) return advance();
      return;
    }
    if (stage === 'FILTER') {
      const rows = await this.rows(run, 'FOUND'); if (!rows.length) return advance();
      await this.itemOperations(run, rows, async row => {
        const metadata = jsonValue(row.metadata_json) || {};
        const skip = metadata.skip || (!selectedSource(run.options_json, row.part_path) ? 'SOURCE_DISABLED' : null);
        if (skip) { await this.change(run, row.id, 'SKIPPED'); await this.store.event(run, stage, 'SKIPPED', { itemId: row.id, reason: /^[A-Z_]{1,80}$/.test(skip) ? skip : 'SOURCE_FILTER' }); }
        else {
          await this.change(run, row.id, 'SELECTED');
          if (metadata.linkDeferred === 'LINK_AMBIGUOUS_ACTION' || metadata.linkDeferred === 'LINK_BACKUP_ACTION' || metadata.linkDeferred === 'LINK_COPY_FALLBACK') await this.store.event(run, stage, 'DEFERRED', { itemId: row.id, reason: metadata.linkDeferred });
        }
      }, stage); return;
    }
    if (stage === 'ATTACHMENTS' || stage === 'LINKS') {
      if (!(await this.downloadBatch(run, integration, stage))) return advance();
      if (stage === 'ATTACHMENTS' && run.options_json.progressive && run.options_json.sources === 'both'
        && !(await this.rows(run, 'SELECTED', 'attachment', 1)).length) return advance();
      return;
    }
    if (stage === 'INSPECT') {
      const rows = await this.rows(run, 'DOWNLOADED'); if (!rows.length) return advance();
      await this.itemOperations(run, rows, async row => {
        const [file] = await this.store.query('SELECT content FROM email_pipeline_artifacts WHERE id=? AND run_id=?', [row.id, run.id]);
        const result = row.mime_type === 'application/pdf' ? await pipelineTimed('FILE_PDF_INSPECTION', () => this.pdf.inspect(file.content)) : { kind: 'readable' };
        const edition = row.kind === 'link' && row.mime_type === 'application/pdf' && result.kind === 'readable'
          ? await inspectEdition(file.content, jsonValue(row.metadata_json)?.linkEdition) : undefined;
        await this.store.query('UPDATE email_pipeline_artifacts SET inspection_json=? WHERE id=? AND run_id=?', [JSON.stringify({ hash: createHash('sha256').update(file.content).digest('hex'), result, edition }), row.id, run.id]);
        await this.change(run, row.id, result.kind === 'readable' ? 'INSPECTED' : result.kind === 'password_required' ? 'PASSWORD_REQUIRED' : 'INVALID');
        if (result.kind !== 'readable') await this.store.event(run, stage, 'SKIPPED', { itemId: row.id, reason: result.kind.toUpperCase() });
      }, stage); return;
    }
    if (stage === 'STORE') {
      const rows = [...await this.rows(run, 'INSPECTED'), ...await this.rows(run, 'PASSWORD_REQUIRED')]; if (!rows.length) return advance();
      // A progressive lane may still be downloading the original. Finish all
      // ordinary storage batches before deciding what to do with verified copies.
      const ready = rows.filter(row => jsonValue(row.inspection_json)?.edition?.kind !== 'copy');
      if (!ready.length && !primary) return;
      const byHash = new Map<string, Promise<void>>();
      const save = async (row: typeof rows[number]) => {
        const [file] = await this.store.query('SELECT content,inspection_json FROM email_pipeline_artifacts WHERE id=? AND run_id=?', [row.id, run.id]);
        const edition = jsonValue(file.inspection_json)?.edition;
        if (row.kind === 'link' && edition?.kind === 'copy' && edition.fingerprint) {
          const matched = await this.store.db.transaction(async manager => {
            await this.store.fence(run, manager);
            const [original] = await this.store.query(
              `SELECT a.import_id FROM email_pipeline_artifacts a
               JOIN imported_documents d ON d.id=a.import_id AND d.firebase_id=? AND d.drive_file_id IS NOT NULL
               WHERE a.run_id=? AND a.message_id=? AND a.kind='link'
               AND a.state IN ('STORED','QUEUED','ANALYZING','ANALYZED')
               AND JSON_UNQUOTE(JSON_EXTRACT(a.inspection_json,'$.edition.kind'))='original'
               AND JSON_UNQUOTE(JSON_EXTRACT(a.inspection_json,'$.edition.fingerprint'))=? LIMIT 1 FOR UPDATE`,
              [run.owner, run.id, row.message_id, edition.fingerprint], manager);
            if (!original) return false;
            await this.store.query('UPDATE email_pipeline_artifacts SET import_id=?,state=? WHERE id=? AND run_id=?',
              [original.import_id, 'DUPLICATE', row.id, run.id], manager);
            return true;
          });
          if (matched) return;
        }
        const [legacy] = await this.intake.query('SELECT * FROM email_import_runs WHERE id=? AND firebase_id=?', [run.id, run.owner]);
        const item = { id: row.id, run_id: run.id, message_id: row.message_id, part_path: row.part_path, filename: row.filename, mime_type: row.mime_type, source_metadata_json: jsonValue(row.metadata_json) } as EmailItem;
        const result = await pipelineTimed('FILE_STORAGE_ACCEPT', () => this.storage.accept(legacy as EmailRun, item, file.content, { hold: true, ...(file.inspection_json ? { inspection: jsonValue(file.inspection_json) } : {}) }));
        await this.store.db.transaction(async manager => {
          await this.store.fence(run, manager);
          const [retained] = await this.store.query('SELECT email_work_state FROM imported_documents WHERE id=? AND firebase_id=?', [result.id, run.owner], manager);
          const [canonical] = run.options_json.progressive && !result.duplicate
            ? await this.store.query("SELECT id FROM email_pipeline_artifacts WHERE run_id=? AND import_id=? AND id<>? AND state NOT IN ('DUPLICATE','FAILED') LIMIT 1", [run.id, result.id, row.id], manager)
            : [];
          const state = result.duplicate || canonical ? 'DUPLICATE' : retained?.email_work_state === 'PASSWORD_REQUIRED' ? 'PASSWORD_REQUIRED_STORED' : 'STORED';
          await this.store.query('UPDATE email_pipeline_artifacts SET import_id=?,state=? WHERE id=? AND run_id=?', [result.id, state, row.id, run.id], manager);
        });
      };
      await this.itemOperations(run, ready.length ? ready : rows, async row => {
        if (!run.options_json.progressive) return save(row);
        const key = row.content_hash || row.id;
        const previous = byHash.get(key) ?? Promise.resolve();
        const pending = previous.catch(() => {}).then(() => save(row));
        byHash.set(key, pending);
        try { await pending; } finally { if (byHash.get(key) === pending) byHash.delete(key); }
      }, stage); return;
    }
    if (stage === 'QUEUE') {
      const rows = await this.rows(run, 'STORED'); if (!rows.length) return advance();
      const profile = capacityProfile();
      await this.itemOperations(run, rows, async row => {
        await this.routing.assertImportedAllowed(run.owner, row.import_id);
        await pipelineTimed('DOCUMENT_AI_QUEUE_WRITE', () => this.store.db.transaction(async manager => {
          await this.store.fence(run, manager);
          const [work] = await this.store.query("SELECT * FROM imported_documents WHERE id=? AND firebase_id=? AND email_run_id=? AND email_work_state='PIPELINE_HELD' FOR UPDATE", [row.import_id, run.owner, run.id], manager);
          if (!work) throw new Error('PIPELINE_IMPORT_UNAVAILABLE');
          const job = await this.ai.enqueue({ owner: run.owner, business: work.business_number, purpose: 'GMAIL', source: 'GMAIL', hash: work.content_hash, filename: work.filename, mimeType: work.mime_type, size: work.size, policy: GMAIL_POLICY_VERSION, context: { importId: work.id, pipelineRunId: run.id }, contextKey: String(work.id), fileId: work.drive_file_id, folderId: work.drive_folder_id, paused: true }, profile, manager);
          await this.store.query("UPDATE email_pipeline_artifacts SET job_id=?,state='QUEUED' WHERE id=? AND run_id=?", [job.id, row.id, run.id], manager);
        }));
      }, stage); return;
    }
    if (stage === 'ANALYZE') {
      const queued = await this.rows(run, 'QUEUED');
      for (const row of queued) {
        await this.store.db.transaction(async manager => {
          await this.store.fence(run, manager);
          await this.store.query("UPDATE imported_documents SET email_work_state='AI_QUEUED',email_ai_state='NOT_SENT',email_policy_version=? WHERE id=? AND firebase_id=? AND email_run_id=? AND email_work_state='PIPELINE_HELD'", [GMAIL_POLICY_VERSION, row.import_id, run.owner, run.id], manager);
          await this.store.query("UPDATE document_processing_jobs SET state='READY' WHERE id=? AND owner=? AND state='PAUSED'", [row.job_id, run.owner], manager);
          await this.store.query("UPDATE email_pipeline_artifacts SET state='ANALYZING' WHERE id=? AND run_id=?", [row.id, run.id], manager);
        });
        await this.ai.dispatch(row.job_id);
      }
      const jobs = await this.store.query("SELECT a.id,j.state,j.error_code,j.timings_json,j.created_at,j.started_at,j.finished_at FROM email_pipeline_artifacts a JOIN document_processing_jobs j ON j.id=a.job_id AND j.owner=? WHERE a.run_id=? AND a.state='ANALYZING'", [run.owner, run.id]);
      for (const job of jobs) {
        if (['COMPLETED','BLOCKED','UNKNOWN','FAILED','PASSWORD_REQUIRED'].includes(job.state)) {
          const timings = jsonValue(job.timings_json) || {};
          const at = job.finished_at ? new Date(job.finished_at) : undefined;
          const telemetry: BufferedPipelineEvent[] = [];
          const trackedAt = at ?? new Date();
          if (job.started_at) telemetry.push({at:new Date(job.started_at),outcome:'WAIT_FINISHED',input:{itemId:job.id,
            reason:'DOCUMENT_AI_QUEUE_WAIT',waitMs:Math.max(0,new Date(job.started_at).getTime()-new Date(job.created_at).getTime())}});
          for (const [field, reason] of [
            ['preparationMs','DOCUMENT_AI_FILE_PREPARATION'], ['providerCallMs','DOCUMENT_AI_PROVIDER_CALL'],
            ['saveResultMs','DOCUMENT_AI_RESULT_WRITE'], ['completionMs','DOCUMENT_AI_JOB_COMPLETION'],
          ]) {
            if (typeof timings[field] !== 'number' || !Number.isFinite(timings[field]) || timings[field] < 0) continue;
            telemetry.push({at:trackedAt,outcome:'TIMING',input:{itemId:job.id,reason,elapsedMs:timings[field]}});
          }
          if (telemetry.length) await this.store.recordBatch(run, stage, telemetry);
          await this.change(run, job.id, job.state === 'COMPLETED' ? 'ANALYZED' : 'FAILED');
          await this.store.event(run, stage, job.state === 'COMPLETED' ? 'SUCCEEDED' : 'FAILED', { itemId: job.id, code: job.error_code || undefined, elapsedMs: at && job.started_at ? Math.max(0, at.getTime() - new Date(job.started_at).getTime()) : 0, reason: 'DOCUMENT_AI_JOB_TOTAL' });
        }
      }
      if (!primary) return;
      const [pending] = await this.store.query("SELECT COUNT(*) n FROM email_pipeline_artifacts WHERE run_id=? AND state IN ('QUEUED','ANALYZING')", [run.id]);
      if (!Number(pending.n)) await advance();
      else await this.store.event(run, stage, 'WAITING', { reason: 'DOCUMENT_AI_QUEUE_OR_PROVIDER', count: Number(pending.n) });
      return;
    }
    if (stage === 'COMPLETE') {
      await this.store.fence(run);
      const held: {artifact_id: string; id: number; business_number: string; drive_file_id: string | null; drive_folder_id: string | null}[] = await this.store.query("SELECT a.id artifact_id,d.* FROM email_pipeline_artifacts a JOIN imported_documents d ON d.id=a.import_id AND d.firebase_id=? WHERE a.run_id=? AND a.state='ANALYZED' AND d.email_run_id=? AND d.email_work_state IN ('PIPELINE_RESULT_HELD','PIPELINE_MOVE_HELD') AND a.id=(SELECT MIN(x.id) FROM email_pipeline_artifacts x WHERE x.run_id=a.run_id AND x.import_id=d.id AND x.state='ANALYZED') ORDER BY d.id LIMIT 20", [run.owner, run.id, run.id]);
      await pipelinePool(held, run.options_json.stageSlots?.COMPLETE ?? 1, async work => {
        let databaseOperation = false;
        try {
          await this.store.measured(run, stage, async () => {
            if (!work.drive_file_id) throw new Error('DOCUMENT_DRIVE_FILE_MISSING');
            databaseOperation = true;
            const business = await pipelineTimed('FINALIZATION_BUSINESS_LOOKUP',
              () => this.storage.businesses.findOneBy({ firebaseId: run.owner, businessNumber: work.business_number }));
            databaseOperation = false;
            if (!business?.driveInboxFolderId || !business.driveProcessedFolderId) throw new Error('BUSINESS_FOLDERS_UNAVAILABLE');
            const metadata = await pipelineTimed('FINALIZATION_DRIVE_METADATA',
              () => this.storage.drive.getIntakeFileMetadata(work.drive_file_id));
            if (metadata.trashed || metadata.parents?.length !== 1 || ![work.drive_folder_id, business.driveInboxFolderId, business.driveProcessedFolderId].includes(metadata.parents[0])) throw new Error('DOCUMENT_LOCATION_CHANGED');
            let folder = metadata.parents[0];
            if (![business.driveInboxFolderId,business.driveProcessedFolderId].includes(folder)) {
              await pipelineTimed('FINALIZATION_DRIVE_MOVE', () => this.storage.drive.moveFile(work.drive_file_id, folder, business.driveInboxFolderId));
              folder = business.driveInboxFolderId;
            }
            databaseOperation = true;
            await this.store.fence(run);
            await pipelineTimed('FINALIZATION_RELEASE_DB_WRITE', () => this.store.query("UPDATE imported_documents SET drive_folder_id=?,email_work_state=IF(email_work_state='PIPELINE_RESULT_HELD','RESULT_SAVED','MOVE_PROCESSED') WHERE id=? AND email_run_id=? AND firebase_id=? AND email_work_state IN ('PIPELINE_RESULT_HELD','PIPELINE_MOVE_HELD')", [folder, work.id, run.id, run.owner]));
          }, work.artifact_id, 'RELEASE_RETAINED_RESULT_FOR_FINALIZATION');
        } catch (error) {
          const {code} = safePipelineError(error);
          if (databaseOperation || code === 'PIPELINE_LEASE_LOST' || /^(ER_|PROTOCOL_|POOL_)/.test(code)) throw error;
          await this.store.fence(run);
          // Leave the saved result and import state intact. All aliases share this disposition.
          await this.store.query("UPDATE email_pipeline_artifacts SET state='FAILED' WHERE run_id=? AND import_id=? AND state='ANALYZED'", [run.id, work.id]);
        }
      });
      const failures = await this.store.query("SELECT a.id,d.email_error_code FROM email_pipeline_artifacts a JOIN imported_documents d ON d.id=a.import_id AND d.firebase_id=? WHERE a.run_id=? AND a.state='ANALYZED' AND d.email_work_state IN ('WORK_BLOCKED','BLOCKED_INVALID','BLOCKED_LIMIT','DELETE_BLOCKED','DELETE_UNCONFIRMED')", [run.owner, run.id]);
      for (const failure of failures) {
        await this.change(run, failure.id, 'FAILED');
        await this.store.event(run, stage, 'FAILED', { itemId: failure.id, ...safePipelineError({ code: failure.email_error_code || 'DOCUMENT_FINALIZATION_FAILED' }) });
      }
      if (!primary) return;
      const [pending] = await this.store.query("SELECT COUNT(*) n FROM imported_documents d WHERE email_run_id=? AND firebase_id=? AND NOT (email_work_state='STAGING' AND COALESCE(email_error_code,'')='STORAGE_RETRY' AND email_lease_token IS NULL AND EXISTS (SELECT 1 FROM email_pipeline_artifacts a WHERE a.run_id=d.email_run_id AND a.content_hash=d.content_hash AND a.state='FAILED')) AND (email_work_state NOT IN ('PIPELINE_RESULT_HELD','PIPELINE_MOVE_HELD') OR NOT EXISTS (SELECT 1 FROM email_pipeline_artifacts a WHERE a.run_id=d.email_run_id AND a.import_id=d.id AND a.state='FAILED')) AND email_work_state NOT IN ('AWAITING_APPROVAL','PASSWORD_REQUIRED','DELETED','WORK_BLOCKED','BLOCKED_INVALID','BLOCKED_LIMIT','DELETE_BLOCKED','DELETE_UNCONFIRMED','REPLACED')", [run.id, run.owner]);
      if (Number(pending.n)) { await this.store.event(run, stage, 'WAITING', { reason: 'DOCUMENT_FINALIZATION', count: Number(pending.n) }); return; }
      const [failed] = await this.store.query("SELECT COUNT(*) n FROM email_pipeline_artifacts WHERE run_id=? AND state IN ('FAILED','INVALID','PASSWORD_REQUIRED','PASSWORD_REQUIRED_STORED')", [run.id]);
      await this.store.query("UPDATE email_import_runs SET pull_state='COMPLETE',processing_state=?,pull_finished_at=COALESCE(pull_finished_at,UTC_TIMESTAMP(3)),processing_finished_at=UTC_TIMESTAMP(3) WHERE id=? AND firebase_id=? AND pull_state='DIAGNOSTIC'", [Number(failed.n) ? 'ATTENTION' : 'COMPLETE', run.id, run.owner]);
      await advance();
    }
  }
}
