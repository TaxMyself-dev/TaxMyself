import { emailWorkerLock } from './email-worker-scope';
import { emailBrowserConcurrency } from './email-pull-capacity';
import { drainEmailLanes } from './email-pull-lanes';
import { EmailPullMetrics, emailScanConcurrency, settleEmailPool } from './email-pull-metrics';
import { AttachmentRejectedError } from './attachment-rejected.error';
import { hasEmailMemoryHeadroom } from './email-memory-pressure';
import { emailWorkFailure } from './email-work-failure';
import { linkFailure } from './links/link-failure';
import { Injectable, Logger, Optional, OnModuleDestroy } from '@nestjs/common';
import { EmailRoutingService } from './email-routing.service';
import { Cron } from '@nestjs/schedule';
import { QueryRunner } from 'typeorm';
import { EmailIntakeStore, EmailRun, EmailItem } from './email-intake.store';
import { EmailIntakeStorage } from './email-intake.storage';
import {
  GmailReaderService,
  DEFAULT_GMAIL_QUERY,
} from '../integrations/services/gmail-reader.service';
import { UserIntegrationsService } from '../integrations/services/user-integrations.service';
import { DocumentImportService } from '../document-import/document-import.service';
import {
  IntegrationProvider,
  IntegrationStatus,
} from '../integrations/enums/integrations.enums';
import { UserIntegration } from '../integrations/entities/user-integration.entity';
import { EmailRuleBlockedError, EmailRulesChangedError } from './email-routing.policy';
import { EmailProviderError } from '../integrations/providers/email-provider.error';
import { LinkDownloader } from './links/link-downloader.service';
import { LinkDownloadError } from './links/link-policy';
@Injectable()
export class EmailIntakeRunsService implements OnModuleDestroy {
  private exclusiveRunner?: QueryRunner;
  private running = false;
  private providerLimitedUntil = 0;
  private readonly logger = new Logger(EmailIntakeRunsService.name);
  constructor(
    readonly store: EmailIntakeStore,
    readonly reader: GmailReaderService,
    readonly integrations: UserIntegrationsService,
    readonly importer: DocumentImportService,
    readonly storage: EmailIntakeStorage,
    @Optional() readonly routing?: EmailRoutingService,
    @Optional() readonly links?: LinkDownloader,
  ) {}
  enabled() {
    return this.store.enabled();
  }
  async start(
    integration: UserIntegration,
    options: {
      businessNumber?: string;
      query?: string;
      type?: string;
      from?: string;
      to?: string;
    },
  ) {
    if (!this.enabled()) throw new Error('Durable Gmail disabled');
    if (
      integration.status !== IntegrationStatus.ACTIVE ||
      integration.connectionBackend !== 'COMPOSIO'
    )
      throw new Error('Mailbox unavailable');
    const suppliedQuery = options.query?.trim();
    if (
      suppliedQuery &&
      suppliedQuery !== DEFAULT_GMAIL_QUERY &&
      /(?:newer|older)_than:/.test(suppliedQuery)
    )
      throw new Error('Durable scans require a fixed date range');
    const now = Math.floor(Date.now() / 1000);
    const frozenQuery =
      !suppliedQuery || suppliedQuery === DEFAULT_GMAIL_QUERY
        ? 'after:' + (now - 90 * 86400) + ' before:' + (now + 1)
        : suppliedQuery +
          (options.type === 'NIGHTLY' ? ' before:' + (now + 1) : '');
    const mailboxBusiness = this.routing ? (await this.routing.initial(integration.firebaseId,integration.id)).initialBusiness : options.businessNumber;
    const business = await this.importer.resolveEmailBusiness(
      integration.firebaseId,
      mailboxBusiness,
    );
    return this.store.createRun({
      owner: integration.firebaseId,
      business,
      integrationId: integration.id,
      query: frozenQuery,
      type: options.type || 'MANUAL',
      from: options.from,
      to: options.to,
    });
  }
  async startManual(
    owner: string,
    ids: number[],
    options: { businessNumber?: string; query?: string },
  ) {
    if (!ids.length) throw new Error('Mailbox selection required');
    const rows: UserIntegration[] = [];
    // Validate every account before creating any work.
    for (const id of new Set(ids)) {
      const row = await this.integrations.findOwnedByIdOrThrow(id, owner);
      if (
        row.status !== IntegrationStatus.ACTIVE ||
        row.connectionBackend !== 'COMPOSIO' ||
        !row.initialImportCompletedAt ||
        ![IntegrationProvider.GOOGLE, IntegrationProvider.MICROSOFT].includes(
          row.provider,
        )
      )
        throw new Error('Mailbox unavailable');
      if(this.routing)await this.routing.initial(owner,row.id);
      rows.push(row);
    }
    const runIds = [];
    for (const row of rows) runIds.push(await this.start(row, options));
    return { started: true, runIds };
  }
  async status(owner: string) {
    const runs = await this.store.runs(owner);
    return Promise.all(
      runs.map(async (run) => {
        // Duplicate attachments can make the latest run refer to older imported work.
        // Refresh derived state so explicit retries cannot leave a stale ATTENTION banner.
        const { summary } = await this.store.refreshRun(run);
        return ({
        id: run.id,
        integrationId: run.integration_id,
        businessNumber: run.business_number,
        query: run.query_text,
        startedAt: run.started_at,
        ...summary,
        ...(
          await this.store.query(
            'SELECT pull_state,processing_state,scan_state,error_code FROM email_import_runs WHERE id=? AND firebase_id=?',
            [run.id, owner],
          )
        )[0],
      }); }),
    );
  }
  @Cron('*/10 * * * * *', { name: 'durableGmailScan' })
  async tick() {
    if (!this.enabled() || this.running) return;
    this.running = true;
    const exclusive = process.env.EMAIL_DEV_EXCLUSIVE_SCANNER === 'true';
    if (
      exclusive &&
      (process.env.NODE_ENV === 'production' ||
        process.env.COMPOSIO_ENVIRONMENT !== 'dev' ||
        process.env.DISABLE_SYNCHRONIZE !== 'true')
    ) {
      this.running = false;
      throw new Error(
        'Exclusive email scanner requires explicit safe DEV settings',
      );
    }
    const reused = Boolean(this.exclusiveRunner);
    const runner = this.exclusiveRunner || this.store.db.createQueryRunner();
    let held = false;
    try {
      if (!reused) await runner.connect();
      if (exclusive) {
        const [identity] = await runner.query('SELECT DATABASE() AS db');
        if (identity.db !== 'keepintax-dev')
          throw new Error('Exclusive email scanner requires keepintax-dev');
      }
      if (reused) {
        held =
          Number(
            (
              await runner.query(
                'SELECT IS_USED_LOCK(?) = CONNECTION_ID() AS owned',
                [emailWorkerLock('gmail-durable-scan')],
              )
            )[0]?.owned,
          ) === 1;
      } else {
        held =
          Number(
            (
              await runner.query('SELECT GET_LOCK(?,0) AS acquired', [
                emailWorkerLock('gmail-durable-scan'),
              ])
            )[0]?.acquired,
          ) === 1;
      }
      if (!held) return;
      if (exclusive && !reused) {
        this.exclusiveRunner = runner;
        this.logger.log(
          JSON.stringify({ event: 'email.scanner.dev_exclusive_acquired' }),
        );
      }
      // Drain ready work immediately while retaining the scanner lock. Bound
      // each burst so other workers can acquire the slot between bursts. Every
      // step reacquires its own run lease and re-reads due items from storage.
      const deadline = Date.now() + 30_000;
      let steps = 0;
      while (steps < 100 && Date.now() < deadline) {
        const runs = await this.store.runs();
        let progressed = false;
        for (const run of runs) {
          if (steps >= 100 || Date.now() >= deadline) break;
          steps++;
          try {
            progressed = (await this.step(run)) || progressed;
          } catch {
            this.logger.warn('Durable Gmail scan retained for retry');
          }
        }
        // Future retries and runs leased elsewhere must not produce a busy loop.
        if (!progressed) break;
      }
    } finally {
      try {
        if (held && !exclusive)
          await runner.query('SELECT RELEASE_LOCK(?)', [emailWorkerLock('gmail-durable-scan')]);
      } finally {
        try {
          if (!exclusive || !held) {
            if (this.exclusiveRunner === runner)
              this.exclusiveRunner = undefined;
            await runner.release();
          }
        } finally {
          this.running = false;
        }
      }
    }
  }
  async onModuleDestroy(): Promise<void> {
    const runner = this.exclusiveRunner;
    this.exclusiveRunner = undefined;
    if (!runner) return;
    try {
      await runner.query('SELECT RELEASE_LOCK(?)', [emailWorkerLock('gmail-durable-scan')]);
    } finally {
      await runner.release();
    }
  }
  async step(run: EmailRun): Promise<boolean> {
    if (!this.enabled() || !hasEmailMemoryHeadroom()) return false;
    const token = await this.store.leaseRun(run.id);
    if (!token) return false;
    let leaseError: unknown;
    let renewal: Promise<void> | undefined;
    const heartbeat = setInterval(() => {
      if (renewal || leaseError) return;
      renewal = this.store.query('UPDATE email_import_runs SET lease_expires_at=DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 2 MINUTE) WHERE id=? AND lease_token=? AND lease_expires_at>UTC_TIMESTAMP(3)',[run.id,token])
        .then(result => { if (result?.affectedRows !== 1) throw new Error('Run lease renewal lost'); })
        .catch(error => { leaseError = error; })
        .finally(() => { renewal = undefined; });
    },30_000);
    heartbeat.unref();
    let progressed = false;
    let stage = 'load_integration';
    const metrics = new EmailPullMetrics();
    let laneStats: Awaited<ReturnType<typeof drainEmailLanes>> | undefined;
    const admissionDeadline = Date.now() + 30_000;
    const concurrency = Date.now() < this.providerLimitedUntil ? 1 : emailScanConcurrency();
    try {
      const integration = await this.integrations.findOwnedByIdOrThrow(
        run.integration_id,
        run.firebase_id,
      );
      if (integration.status !== IntegrationStatus.ACTIVE)
        throw new EmailProviderError('ACCESS', {
          providerCode: 'LOCAL_CONNECTION_UNVERIFIED',
        });
      if (integration.lastSyncStatus === 'ERROR')
        await this.integrations.markSyncRunning(integration.id);
      const canAdmit = () => !leaseError && Date.now() < admissionDeadline && hasEmailMemoryHeadroom()
        && (concurrency === 1 || Date.now() >= this.providerLimitedUntil);
      let metadataFailureStage = 'load_message';
      const processMessage = async (item: EmailItem) => {
        metadataFailureStage = 'load_message';
        if (!hasEmailMemoryHeadroom()) return;
        progressed = true;
        try {
          const parts = await metrics.measure('read_message', () => this.reader.durableParts(integration, item.message_id));
          await metrics.measure('persist_parts', () => this.store.recordParts(run, token, item, parts));
        } catch (error) {
          if (error instanceof EmailRuleBlockedError) {
            await this.store.finishItem(run,token,item,'FILTERED');
            return;
          }
          if (
            error instanceof EmailProviderError &&
            ['AUTH', 'ACCESS', 'CONFIG'].includes(error.category)
          )
            throw error;
          if (error instanceof EmailProviderError && error.category === 'RATE_LIMIT') this.providerLimitedUntil = Date.now() + 60_000;
          this.logFailure(run, 'load_message', error, item);
          await this.store.retryItem(run, token, item, 'MESSAGE_RETRY');
        }

      };
      const processPart = async (item: EmailItem) => {
          if (!hasEmailMemoryHeadroom()) return;
          if(item.part_path.startsWith('link:')){
            return this.store.withLinkLock(item.id,async()=>{
            if(!await this.store.beginLink(run,token,item))return;
            progressed = true;
            try{
              if(!this.links)throw new LinkDownloadError('LINK_DOWNLOAD_UNAVAILABLE');
              const url=await metrics.measure('read_link_source', () => this.reader.assertLinkedSource(integration,item.message_id,item.part_path));
              const assertAllowed=async()=>{
                if(this.routing){const metadata=typeof item.source_metadata_json==='string'?JSON.parse(item.source_metadata_json):item.source_metadata_json||{};await this.routing.assertAllowed(run.firebase_id,run.integration_id,metadata.gmailFrom);}
                const current=await this.integrations.findOwnedByIdOrThrow(run.integration_id,run.firebase_id);
                if(current.status!==IntegrationStatus.ACTIVE)throw new LinkDownloadError('LINK_ACCESS_REQUIRED');
              };
              const downloaded=await metrics.measure('download_link', () => this.links.download(url,{costOwner:{owner:run.firebase_id,actor:run.firebase_id},costParentId:String(item.id),assertAllowed,reserveModel:async()=>{
                await assertAllowed();
                await this.store.linkTelemetry(run,token,item,{paidAttemptReserved:true});
              }}));
              await this.store.linkTelemetry(run,token,item,{...downloaded.metrics,ms:downloaded.ms});
              const result=await metrics.measure('store_link', () => this.storage.accept(run,item,downloaded.bytes));
              await this.store.finishItem(run,token,item,result.duplicate?'DUPLICATE':'IMPORTED',result.id);
            }catch(error){
              if(error instanceof EmailRuleBlockedError){await this.store.finishItem(run,token,item,'FILTERED');return;}
              await this.store.linkTelemetry(run, token, item, {
                ...(error?.metrics || {}),
                ...(Number.isFinite(error?.ms) ? { ms: error.ms } : {}),
                failure: linkFailure('unknown', error),
              });
              // Never replay a possibly paid browser/model attempt after a crash or failure.
              await this.store.finishItem(run,token,item,'BLOCKED',error?.intakeWorkId,error instanceof LinkDownloadError?error.code:'LINK_DOWNLOAD_UNAVAILABLE');
            }
            return;
            });
          }
          progressed = true;
          let itemStage = 'download_attachment';
          try {
            const bytes = await metrics.measure('download_attachment', () => this.reader.durableDownload(
              integration, item.message_id, item.part_path,
            ));
            itemStage = 'store_attachment';
            const result = await metrics.measure('store_attachment', () => this.storage.accept(run, item, bytes));
            itemStage = 'finish_attachment';
            await this.store.finishItem(
              run, token, item, result.duplicate ? 'DUPLICATE' : 'IMPORTED', result.id,
            );
          } catch (error) {
            if (error instanceof EmailRuleBlockedError) {
              await this.store.finishItem(run,token,item,'FILTERED');
              return;
            }
            if (
              error instanceof EmailProviderError &&
              ['AUTH', 'ACCESS', 'CONFIG'].includes(error.category)
            ) {
              throw error;
            }
            if (error instanceof EmailProviderError && error.category === 'RATE_LIMIT') this.providerLimitedUntil = Date.now() + 60_000;
            this.logFailure(run, itemStage, error, item);
            if (error instanceof AttachmentRejectedError) {
              await this.store.finishItem(run, token, item, 'BLOCKED', undefined, error.code);
              return;
            }
            await this.store.retryItem(
              run,
              token,
              item,
              'ATTACHMENT_RETRY',
              error?.intakeWorkId,
            );
          }

      };
      if (concurrency >= 3) {
        stage = 'scan_lanes';
        const initialMessages = await this.store.items(run.id, 'message', 1);
        const needsMetadata = initialMessages.length > 0 || run.scan_state !== 'DONE';
        const initialFiles = await this.store.items(run.id, 'part', 1, 'attachment');
        const initialLinks = await this.store.items(run.id, 'part', 1, 'link');
        const hasFiles = needsMetadata || initialFiles.some(item => !item.part_path.startsWith('link:'));
        const hasLinks = needsMetadata || initialLinks.some(item => item.part_path.startsWith('link:'));
        const metadataSlots = needsMetadata ? (concurrency >= 5 ? 2 : 1) : 0;
        const linkSlots = hasLinks ? (hasFiles ? Math.min(emailBrowserConcurrency(),concurrency-metadataSlots-1) : Math.min(2, concurrency-metadataSlots)) : 0;
        const fileSlots = hasFiles ? concurrency - metadataSlots - linkSlots : 0;
        let pageInFlight: Promise<void> | undefined;
        const nextMessage = async (started: ReadonlySet<string>): Promise<EmailItem | undefined> => {
          while (canAdmit()) {
            const items = await this.store.items(run.id, 'message', 20);
            const item = items.find(item => !started.has(item.id));
            if (item) return item;
            if (items.length) return;
            if (!pageInFlight) { const pendingPage = (async () => {
            const [current] = await this.store.query('SELECT * FROM email_import_runs WHERE id=? AND lease_token=?',[run.id,token]);
            if (!current) throw new Error('Run lease changed');
            if (current.scan_state === 'DONE') return;
            metadataFailureStage = 'list_messages';
            const page = await metrics.measure('list_messages', () => this.reader.durablePage(integration,run.query_text,current.page_token || undefined));
            if (page.nextPageToken && page.nextPageToken === current.page_token) throw new EmailProviderError('CONTRACT');
            await this.store.savePage(run,token,page.ids,page.nextPageToken);progressed = true;
            })(); pageInFlight = pendingPage;
              try { await pendingPage; } finally { if (pageInFlight === pendingPage) pageInFlight = undefined; }
            } else await pageInFlight;
            const [fresh] = await this.store.query('SELECT * FROM email_import_runs WHERE id=? AND lease_token=?',[run.id,token]);
            if (fresh?.scan_state === 'DONE' && !(await this.store.items(run.id,'message',1)).length) return;
          }
        };
        const nextPart = async (lane: 'attachment' | 'link', started: ReadonlySet<string>) =>
          (await this.store.items(run.id,'part',20,lane)).find(item =>
            !started.has(item.id) && item.part_path.startsWith('link:') === (lane === 'link'));
        laneStats = await drainEmailLanes([
          {name:'metadata',slots:metadataSlots,producer:true,next:nextMessage,process:processMessage},
          {name:'attachment',slots:fileSlots,next:started=>nextPart('attachment',started),process:processPart},
          {name:'link',slots:linkSlots,next:started=>nextPart('link',started),process:processPart},
        ],canAdmit);
        if (laneStats.errors.length) { stage = laneStats.errors[0].lane === 'metadata' ? metadataFailureStage : 'lane_' + laneStats.errors[0].lane; throw laneStats.errors[0].error; }
      } else {
        // A low configured cap or provider backoff retains the serial fallback.
        const messageBatch = await this.store.items(run.id,'message',16);
        const messages = await settleEmailPool(messageBatch,concurrency,processMessage,canAdmit);
        const messageFailure = messages.find(result=>result.status==='rejected');
        if (messageFailure?.status==='rejected') throw messageFailure.reason;
        const ordinary = (await this.store.items(run.id,'part',20,'attachment')).filter(item=>!item.part_path.startsWith('link:'));
        const selected = ordinary.length ? ordinary : messageBatch.length===0 && run.scan_state==='DONE'
          ? await this.store.items(run.id,'part',2,'link') : [];
        const parts = await settleEmailPool(selected,concurrency,processPart,canAdmit);
        const partFailure = parts.find(result=>result.status==='rejected');
        if (partFailure?.status==='rejected') throw partFailure.reason;
      }
      if (leaseError) throw leaseError;
      const summary = await metrics.measure('summarize_sources', () => this.store.summary(run));
      const current = (
        await this.store.query(
          'SELECT * FROM email_import_runs WHERE id=? AND lease_token=?',
          [run.id, token],
        )
      )[0];
      if (!current) throw new Error('Run lease changed');
      if (concurrency < 3 && canAdmit() && !(summary.messages.DISCOVERED || 0) && current.scan_state !== 'DONE') {
        stage = 'list_messages';
        const page = await metrics.measure('list_messages', () => this.reader.durablePage(
          integration,
          run.query_text,
          current.page_token || undefined,
        ));
        if (page.nextPageToken && page.nextPageToken === current.page_token)
          throw new EmailProviderError('CONTRACT');
        await this.store.savePage(run, token, page.ids, page.nextPageToken);
        progressed = true;
      }
      stage = 'refresh_run';
      const status = await metrics.measure('refresh_run', () => this.store.refreshRun(run, token));
      stage = 'finalize_sync';
      if (status.pull === 'COMPLETE' && run.sync_type !== 'MANUAL') {
        let cursor = new Date(run.started_at);
        const from =
          run.from_date instanceof Date
            ? run.from_date.toISOString().slice(0, 10)
            : String(run.from_date || '').slice(0, 10);
        const to =
          run.to_date instanceof Date
            ? run.to_date.toISOString().slice(0, 10)
            : String(run.to_date || '').slice(0, 10);
        if (run.sync_type === 'INITIAL' && to) {
          const rangeEnd = new Date(to + 'T00:00:00Z');
          rangeEnd.setUTCDate(rangeEnd.getUTCDate() + 1);
          if (rangeEnd < cursor) cursor = rangeEnd;
        }
        await this.integrations.markSyncSuccess(run.integration_id, {
          lastSuccessfulSyncAt: cursor,
          ...(run.sync_type === 'INITIAL'
            ? { initialImport: { fromDate: from, toDate: to } }
            : {}),
        });
        await this.store.query(
          'UPDATE email_import_runs SET integration_finalized_at=UTC_TIMESTAMP(3) WHERE id=? AND lease_token=?',
          [run.id, token],
        );
      }
      if (status.pull === 'COMPLETE' && run.sync_type === 'MANUAL') {
        await this.integrations.finishManualSync(run.integration_id, false, undefined, run.started_at);
      }
      if (status.pull === 'PARTIAL')
        await this.integrations.markSyncError(
          run.integration_id,
          'Documents retained for manual handling; the mail cursor was not advanced.',
        );
      return progressed || status.pull === 'COMPLETE' || status.pull === 'PARTIAL';
    } catch (error) {
      if (error instanceof EmailRulesChangedError) {
        await this.store.query("UPDATE email_import_runs SET query_text=?,page_token=NULL,page_history_json=NULL,scan_state='READY',error_code='RULES_CHANGED' WHERE id=? AND lease_token=?",[error.query,run.id,token]);
        return false;
      }
      if (error instanceof EmailProviderError && error.category === 'RATE_LIMIT') this.providerLimitedUntil = Date.now() + 60_000;
      const category =
        error instanceof EmailProviderError ? error.category : 'TRANSIENT';
      this.logFailure(run, stage, error);
      const terminal =
        ['AUTH', 'ACCESS', 'CONFIG'].includes(category) ||
        (run.attempts || 0) >= 4;
      const messageCode =
        error instanceof EmailProviderError &&
        error.details.providerCode === 'LOCAL_CONNECTION_UNVERIFIED'
          ? 'EMAIL_CONNECTION_UNVERIFIED'
          : category === 'AUTH'
          ? 'EMAIL_RECONNECT_REQUIRED'
          : category === 'ACCESS'
          ? 'EMAIL_ACCESS_DENIED'
          : category === 'CONFIG'
          ? 'EMAIL_CONFIGURATION'
          : terminal
          ? 'EMAIL_RETRY_EXHAUSTED'
          : 'EMAIL_RETRY_PENDING';
      // Expired cursor: restart the frozen query; durable item identities/hash dedup survive.
      if (category === 'CONTRACT' && run.page_token) {
        const transition = await this.store.query(
          "UPDATE email_import_runs SET page_token=NULL,page_history_json=NULL,scan_state='READY',pull_state=IF(scan_generation>=2,'PARTIAL','RETRY'),scan_generation=scan_generation+1,error_code='CURSOR_RESTART' WHERE id=? AND lease_token=?",
          [run.id, token],
        );
        if (transition?.affectedRows === 1)
          await this.integrations.markSyncError(
            run.integration_id,
            (run.scan_generation || 0) >= 2
              ? 'EMAIL_RETRY_EXHAUSTED'
              : 'EMAIL_RETRY_PENDING',
          );
      } else {
        const transition = await this.store.query(
          "UPDATE email_import_runs SET pull_state=?,attempts=attempts+1,error_code=?,next_attempt_at=IF(?='RETRY',DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 1 MINUTE),NULL) WHERE id=? AND lease_token=?",
          [
            terminal ? 'PARTIAL' : 'RETRY',
            category,
            terminal ? 'PARTIAL' : 'RETRY',
            run.id,
            token,
          ],
        );
        if (transition?.affectedRows === 1)
          await this.integrations.markSyncError(
            run.integration_id,
            messageCode,
          );
      }
      return false;
    } finally {
      clearInterval(heartbeat);
      if (renewal) await renewal;
      this.logger.log(JSON.stringify({ event: 'email.pull.step', runId: run.id, concurrency, progressed, lanes: laneStats && { admitted: laneStats.admitted, counts: laneStats.counts, peakActive: laneStats.peakActive }, ...metrics.snapshot() }));
      await this.store.query(
        'UPDATE email_import_runs SET lease_token=NULL,lease_expires_at=NULL WHERE id=? AND lease_token=?',
        [run.id, token],
      );
    }
  }
  private logFailure(run: EmailRun, stage: string, error: unknown, item?: EmailItem): void {
    const failure =
      error instanceof EmailProviderError
        ? error
        : new EmailProviderError('TRANSIENT');
    this.logger.warn(
      JSON.stringify({
        event: 'email.intake.failure',
        runId: run.id,
        integrationId: run.integration_id,
        stage,
        itemId: item?.id,
        attempt: item ? (item.attempts || 0) + 1 : undefined,
        category: error instanceof AttachmentRejectedError ? 'PERMANENT' : failure.category,
        causes: emailWorkFailure({id:run.id,email_run_id:run.id}, stage, error).causes,
        httpStatus: failure.details.httpStatus,
        providerCode: failure.details.providerCode,
      }),
    );
  }
}
