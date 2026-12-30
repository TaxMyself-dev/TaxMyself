import { gmailScan, InitialGmailReads } from '../integrations/providers/gmail-initial-scan';
import { emailImageAssetReason } from '../integrations/utils/email-image-asset';
import { LinkDownloader } from './links/link-downloader.service';
import { EmailRunLifecycleService } from './email-run-lifecycle.service';
import { emailWorkerLock } from './email-worker-scope';
import { EMAIL_SCAN_RUN_LIMIT, EMAIL_SCAN_SOURCE_LIMIT } from './email-pull-capacity';
import { drainEmailLanes } from './email-pull-lanes';
import { EmailPullMetrics, emailScanConcurrency, settleEmailPool } from './email-pull-metrics';
import { AttachmentRejectedError } from './attachment-rejected.error';
import { hasEmailMemoryHeadroom } from './email-memory-pressure';
import { emailWorkFailure } from './email-work-failure';
import { Injectable, Logger, Optional, OnModuleDestroy } from '@nestjs/common';
import { EmailRoutingService } from './email-routing.service';
import { Cron } from '@nestjs/schedule';
import { devCompletionScheduleOptions } from '../billing/domain/dev-completion-mode';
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
import { emailAccessErrorFields, emailAccessScope, recordEmailAccess, traceEmailStage } from '../integrations/services/email-access-audit';
import { EmailProviderError } from '../integrations/providers/email-provider.error';
@Injectable()
export class EmailIntakeRunsService implements OnModuleDestroy {
  private readonly gmailReads = new Map<string, InitialGmailReads>();
  private running = false;
  private wakePending = false;
  private stopping = false;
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
    @Optional() readonly lifecycle?: EmailRunLifecycleService,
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
      requireNew?: boolean;
      onboardingKey?: string;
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
    // The scanner still requires either explicit search authorization or an
    // exact member of this owner's locked, verified setup session.
    if (!options.onboardingKey) await this.integrations.requireEmailDocumentSearchAuthorization(integration.firebaseId);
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
    const runId = await this.store.createRun({
      ...(options.onboardingKey ? {onboardingKey: options.onboardingKey} : {}),
      ...(options.requireNew ? {requireNew: true} : {}),
      owner: integration.firebaseId,
      business,
      integrationId: integration.id,
      query: frozenQuery,
      type: options.type || 'MANUAL',
      from: options.from,
      to: options.to,
    });
    recordEmailAccess(this.logger, { event: 'email.scan.created', runId, integrationId: integration.id, syncType: options.type || 'MANUAL' });
    // Initial onboarding records the integration's running status before waking the scanner.
    if (options.type !== 'INITIAL') this.requestWake();
    return runId;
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
  async mailboxRuns(owner: string, integrationId: number) {
    return this.store.runs(owner, integrationId);
  }
  async status(owner: string) {
    const runs = await this.store.runs(owner);
    return Promise.all(
      runs.map(async (run) => {
        // Duplicate attachments can make the latest run refer to older imported work.
        // Refresh derived state so explicit retries cannot leave a stale ATTENTION banner.
        const activity = await this.lifecycle?.inspect(owner,run.id);
        const { summary } = await this.store.refreshRun(run);
        return ({
        activity,
        id: run.id,
        integrationId: run.integration_id,
        businessNumber: run.business_number,
        startedAt: run.started_at,
        ...summary,
        ...(
          await this.store.query(
            'SELECT pull_state,processing_state,scan_state,error_code,processing_finished_at AS finishedAt FROM email_import_runs WHERE id=? AND firebase_id=?',
            [run.id, owner],
          )
        )[0],
      }); }),
    );
  }
  requestWake(): void {
    if (this.stopping || (devCompletionScheduleOptions().cronJobs === false && process.env.LOCAL_EMAIL_JOBS !== 'true')) return;
    if (this.running) {
      this.wakePending = true;
      return;
    }
    void this.tick().catch(() => this.logger.warn('Immediate Gmail scan failed; scheduled retry remains enabled'));
  }
  @Cron('*/10 * * * * *', { name: 'durableGmailScan' })
  async tick() {
    if (this.stopping || !this.enabled() || this.running) return;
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
    try {
      const deadline = Date.now() + 30_000;
      let steps = 0;
      while (!this.stopping && steps < 100 && Date.now() < deadline) {
        const runs = (await this.store.runs()).slice(0, Math.min(EMAIL_SCAN_RUN_LIMIT, 100 - steps));
        if (!runs.length || Date.now() >= deadline) break;
        steps += runs.length;
        // Await all siblings before unlocking this tick, including on an I/O failure.
        const results = await Promise.allSettled(runs.map(run => this.stepWithCapacity(run, deadline, exclusive)));
        const failure = results.find(result => result.status === 'rejected');
        if (failure?.status === 'rejected') throw failure.reason;
        if (!results.some(result => result.status === 'fulfilled' && result.value)) break;
      }
    } finally {
      this.running = false;
      if (this.wakePending) {
        this.wakePending = false;
        this.requestWake();
      }
    }
  }

  private async stepWithCapacity(run: EmailRun, deadline: number, exclusive: boolean): Promise<boolean> {
    const runner = this.store.db.createQueryRunner();
    let capacityLock: string | undefined;
    let connection: { destroy?: () => void } | undefined;
    try {
      connection = await runner.connect();
      if (exclusive) {
        const [identity] = await runner.query('SELECT DATABASE() AS db');
        if (identity.db !== 'keepintax-dev')
          throw new Error('Exclusive email scanner requires keepintax-dev');
      }
      for (let slot = 0; slot < EMAIL_SCAN_RUN_LIMIT; slot++) {
        const lock = emailWorkerLock('gmail-durable-capacity-' + slot);
        const [result] = await runner.query('SELECT GET_LOCK(?,0) AS acquired', [lock]);
        if (Number(result?.acquired) === 1) {
          capacityLock = lock;
          break;
        }
      }
      if (!capacityLock || this.stopping || Date.now() >= deadline) return false;
      // A capacity slot limits load. The atomic, renewable run lease in step() determines ownership.
      try {
        return await this.step(run, EMAIL_SCAN_SOURCE_LIMIT / EMAIL_SCAN_RUN_LIMIT);
      } catch {
        this.logger.warn('Durable Gmail scan retained for retry');
        return false;
      }
    } finally {
      try {
        if (capacityLock) {
          try {
            await runner.query('SELECT RELEASE_LOCK(?)', [capacityLock]);
          } catch (error) {
            // Do not return a connection with an unconfirmed advisory unlock to the pool.
            connection?.destroy?.();
            throw error;
          }
        }
      } finally {
        await runner.release();
      }
    }
  }
  onModuleDestroy(): void {
    this.stopping = true;
  }
  async step(run: EmailRun, maxConcurrency = emailScanConcurrency()): Promise<boolean> {
    const execute = () => emailAccessScope.run({ runId: run.id, integrationId: run.integration_id }, () => this.runStep(run, maxConcurrency));
    if (run.sync_type !== 'INITIAL') return execute();
    for (const [id, prior] of this.gmailReads) {
      if (!prior.budget.paused && Date.now() - prior.lastUsed > 600000) this.gmailReads.delete(id);
    }
    const reads = this.gmailReads.get(run.id) ?? new InitialGmailReads(run.id);
    if (reads.budget.paused) return false;
    this.gmailReads.set(run.id, reads);
    reads.lastUsed = Date.now();
    return gmailScan.run({ reads, textOnly: new Map() }, execute);
  }

  private async runStep(run: EmailRun, maxConcurrency: number): Promise<boolean> {
    if (!this.enabled() || !hasEmailMemoryHeadroom()) return false;
    const token = await traceEmailStage(this.logger, 'email.scan.step', 'claim_run', () => this.store.leaseRun(run.id));
    if (!token) {
      recordEmailAccess(this.logger, { event: 'email.scan.step', stage: 'claim_run', outcome: 'not_claimed' });
      return false;
    }
    recordEmailAccess(this.logger, { event: 'email.scan.step', outcome: 'claimed', scanState: run.scan_state, attempt: (run.attempts || 0) + 1 });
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
    const concurrency = Date.now() < this.providerLimitedUntil ? 1 : Math.min(maxConcurrency, emailScanConcurrency());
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
      const readPage = async (cursor?: string, query = run.query_text) => emailAccessScope.run(
        { ...emailAccessScope.getStore(), page: cursor ? 'next' : 'first' }, async () => {
          recordEmailAccess(this.logger, { event: 'email.scan.page', outcome: 'started' });
          try {
            const page = await metrics.measure('list_messages', () => this.reader.durablePage(integration, query, cursor));
            recordEmailAccess(this.logger, { event: 'email.scan.page', outcome: 'completed', messageCount: page.ids.length, hasNextPage: !!page.nextPageToken });
            return page;
          } catch (error) {
            recordEmailAccess(this.logger, { event: 'email.scan.page', outcome: 'failed', ...emailAccessErrorFields(error) }, true);
            throw error;
          }
        },
      );
      const inItem = <T>(item: EmailItem, runItem: () => Promise<T>) =>
        emailAccessScope.run({ ...emailAccessScope.getStore(), itemId: item.id }, runItem);
      const scanStage = <T>(name: string, action: () => Promise<T>) =>
        traceEmailStage(this.logger, 'email.scan.item', name, action);
      const initialGmail = run.sync_type === 'INITIAL' && integration.provider === IntegrationProvider.GOOGLE;
      // One lease only. A retry must rediscover the folder for upload recovery.
      const staging = initialGmail ? new Map<string, Promise<string>>() : undefined;
      const reads = initialGmail ? gmailScan.getStore()?.reads : undefined;
      const useBatch = reads?.batch && concurrency >= 3;
      // Only derived descriptors live here, for this lease only. On resume,
      // any previously fetched MIME goes through the normal access guard.
      const discovered = new Map<string, Awaited<ReturnType<GmailReaderService['durableParts']>>>();
      const processMessage = (item: EmailItem) => inItem(item, async () => {
        metadataFailureStage = 'load_message';
        if (!hasEmailMemoryHeadroom()) return;
        reads?.prefetched.delete(item.message_id);
        progressed = true;
        try {
          const prepared = discovered.get(item.message_id);
          discovered.delete(item.message_id);
          const parts = prepared ?? await metrics.measure('read_message', () => scanStage('read_message', () => this.reader.durableParts(integration, item.message_id, undefined, 'attachments')));
          if (reads && (!reads.batch || !useBatch)) reads.budget.recordRead(true);
          await metrics.measure('persist_parts', () => scanStage('persist_parts', () => this.store.recordParts(run, token, item, parts)));
        } catch (error) {
          if (error instanceof EmailRuleBlockedError) {
            await this.store.finishItem(run,token,item,'FILTERED');
            return;
          }
          if (
            error instanceof EmailProviderError &&
            ['AUTH', 'CONFIG'].includes(error.category)
          )
            throw error;
          if (error instanceof EmailProviderError && error.category === 'RATE_LIMIT') this.providerLimitedUntil = Date.now() + 60_000;
          this.logFailure(run, 'load_message', error, item);
          await this.store.retryItem(run, token, item, 'MESSAGE_RETRY');
        }

      });
      const processPart = (item: EmailItem) => inItem(item, async () => {
          if (!hasEmailMemoryHeadroom()) return;
          progressed = true;
          let itemStage = 'download_attachment';
          try {
            const bytes = await metrics.measure('download_attachment', () => scanStage('download_attachment', () => this.reader.durableDownload(
              integration, item.message_id, item.part_path,
            )));
            // A retry may already own a Drive file. Never interrupt recovery.
            if (item.state === 'DISCOVERED' && !item.imported_document_id && item.mime_type?.startsWith('image/')) {
              itemStage = 'inspect_image';
              const metadata = typeof item.source_metadata_json === 'string'
                ? JSON.parse(item.source_metadata_json) : item.source_metadata_json;
              const reason = await emailImageAssetReason(
                bytes, item.filename, item.mime_type, metadata?.accountingContext !== false,
              );
              if (reason) {
                itemStage = 'finish_attachment';
                await this.store.finishItem(run, token, item, 'FILTERED', undefined, reason);
                return;
              }
            }
            itemStage = 'store_attachment';
            const result = await metrics.measure('store_attachment', () => scanStage('store_attachment', () => this.storage.accept(run, item, bytes, { staging })));
            itemStage = 'finish_attachment';
            await metrics.measure('finish_attachment', () => this.store.finishItem(
              run, token, item, result.duplicate ? 'DUPLICATE' : 'IMPORTED', result.id, undefined, initialGmail,
            ));
          } catch (error) {
            if (error instanceof EmailRuleBlockedError) {
              await this.store.finishItem(run,token,item,'FILTERED');
              return;
            }
            if (
              error instanceof EmailProviderError &&
              ['AUTH', 'CONFIG'].includes(error.category)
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

      });
      if (concurrency >= 3) {
        stage = 'scan_lanes';
        const initialMessages = await this.store.items(run.id, 'message', 1);
        const needsMetadata = initialMessages.length > 0 || run.scan_state !== 'DONE';
        const backlog = initialGmail && needsMetadata && concurrency >= 4
          ? await this.store.items(run.id, 'part', 4, 'attachment') : [];
        const parallelReads = (concurrency >= 5 ||
          (initialGmail && concurrency >= 4 && backlog.length < 4));
        // After the attachment-rich prefix, a third simultaneous reader can
        // join the in-flight account check. Keep one dedicated file slot and
        // return capacity to downloads at the next lease if work accumulated.
        const priorities = ['filename:pdf', 'has:attachment'];
        if (reads && /^after:\d+ before:\d+$/.test(run.query_text)) reads.budget.reserveDispatchMargin();
        const spareReader = useBatch && run.scan_state !== 'READY' && reads?.priorityPages === priorities.length &&
          concurrency >= 4 && backlog.length === 0;
        const metadataSlots = !needsMetadata ? 0 : spareReader ? 3 : parallelReads ? 2 : 1;
        // IDs only, across the lease boundary. Cache misses still take the
        // authorized single path, including entries absent from a partial batch.
        const attempted = reads?.prefetched ?? new Set<string>();
        let batchEnabled = useBatch;
        // Multiple readers may select the same durable row. Join the pending
        // fetch and its post-fetch verification before admitting a result.
        let recoveringBatch = false;
        let batchInFlight: Promise<void> | undefined;
        const fileSlots = concurrency - metadataSlots;
        let pageInFlight: Promise<void> | undefined;
        let listed = run.scan_state !== 'READY';
        let newest = false;
        const fillPage = async () => {
          if (pageInFlight) return pageInFlight;
          const pending = (async () => {
            const [current] = await this.store.query('SELECT * FROM email_import_runs WHERE id=? AND lease_token=?',[run.id,token]);
            if (!current) throw new Error('Run lease changed');
            if (current.scan_state === 'DONE') { listed = true; return; }
            metadataFailureStage = 'list_messages';
            // Only narrow a simple frozen date window. Never use a hint
            // cursor for coverage, or treat an empty hint as completion.
            if (reads && current.scan_state === 'READY' && !current.page_token &&
                /^after:\d+ before:\d+$/.test(run.query_text) &&
                reads.priorityPages < priorities.length) {
              const filter = priorities[reads.priorityPages++];
              let hint: { ids: string[] } | undefined;
              try {
                hint = await readPage(undefined, run.query_text + ' ' + filter);
              } catch (error) {
                if (!(error instanceof EmailProviderError) ||
                    !['CONTRACT', 'TRANSIENT'].includes(error.category)) throw error;
                // An unsupported hint cannot prevent a complete ordinary scan.
                reads.priorityPages = priorities.length;
                if (!canAdmit()) return;
              }
              if (hint) {
                await this.store.seedMessages(run, token, hint.ids.slice(0, 500));
                progressed = true;
                return;
              }
            }
            const page = await readPage(current.page_token || undefined);
            if (page.nextPageToken && page.nextPageToken === current.page_token) throw new EmailProviderError('CONTRACT');
            await this.store.savePage(run,token,page.ids,page.nextPageToken);progressed = true;
            listed = true;
          })();
          pageInFlight = pending;
          try { await pending; } finally { pageInFlight = undefined; }
        };
        const nextMessage = async (started: ReadonlySet<string>): Promise<EmailItem | undefined> => {
          while (canAdmit()) {
            // During the dense priority phase let readers help drain the
            // oldest files before short-lived attachment locators expire.
            if (reads?.priorityPages && !batchInFlight && !discovered.size) {
              const files = await this.store.items(run.id, 'part', 20, 'attachment');
              // With one reader and three or more file slots, use the other
              // end of the same durable queue during bursts. The ordinary
              // page comes after the seeds and is less attachment-heavy.
              // Complete a selected group before switching ends.
              if (!attempted.size) newest = metadataSlots === 1 && files.length >= 12;
              if (newest && !listed) {
                await fillPage();
                continue;
              }
              if (files.length >= 16 && (!newest || files.length >= 20)) {
                const oldest = files.find(row => !started.has(row.id));
                // Only lend a slot to valid MIME paths. Other rows stay
                // with the normal download lane and its validation.
                if (oldest && /^root(?:\.\d+)*$/.test(oldest.part_path)) return oldest;
              }
            }
            const items = await this.store.items(run.id, 'message', 20, undefined, newest);
            // A partial reply requires individual fetches. Avoid competing with
            // recovery for quota until the next complete group.
            if (recoveringBatch && items.some(row => started.has(row.id))) return;
            const available = items.filter(item => !started.has(item.id));
            const item = available[0];
            // Spend one of the existing metadata slots on the next group while
            // its sibling verifies the last cached messages. Never start a
            // detached promise or reserve a second group during recovery.
            const warm = item && attempted.has(item.message_id);
            const overlap = warm && metadataSlots > 1 && !recoveringBatch && !batchInFlight &&
              available.filter(row => attempted.has(row.message_id)).length <= 2 &&
              reads?.budget.canPrefetch && admissionDeadline - Date.now() > 2000;
            if (item && batchEnabled && (!warm || overlap)) {
              if (batchInFlight) {
                await batchInFlight;
                continue;
              }
              // Pay the same per-message cost through budget.take. Groups of
              // five amortize both ownership checks after the first response.
              const group = reads?.priorityPages && reads.warmed ? 5 : reads?.budget.readyGroupSize ?? 5;
              const ids = available.map(row => row.message_id)
                .filter(id => !attempted.has(id)).slice(0, group);
              if (ids.length > 1) {
                if (!canAdmit()) return;
                batchInFlight = (async () => {
                  const fetched = await metrics.measure('batch_messages', async () => {
                    if (!reads?.priorityPages) return this.reader.durableMessageBatch(integration, ids);
                    const parts = await this.reader.initialAttachmentBatch(integration, ids);
                    for (const [id, descriptors] of parts) discovered.set(id, descriptors);
                    return parts;
                  });
                  recoveringBatch = !ids.every(id => fetched.has(id));
                  reads?.budget.recordRead(!recoveringBatch);
                  ids.forEach(id => attempted.add(id));
                  if (!fetched.size && reads) reads.batch = batchEnabled = false;
                })();
                try { await batchInFlight; }
                finally { batchInFlight = undefined; }
                // The sibling may have completed or claimed the selected row.
                if (overlap) continue;
              }
            }
            if (item) return item;
            if (items.length) return;
            await fillPage();
            const [fresh] = await this.store.query('SELECT * FROM email_import_runs WHERE id=? AND lease_token=?',[run.id,token]);
            if (fresh?.scan_state === 'DONE' && !(await this.store.items(run.id,'message',1)).length) return;
          }
        };
        const nextAttachment = async (started: ReadonlySet<string>) =>
          (await this.store.items(run.id, 'part', 20, 'attachment')).find(item => !started.has(item.id));
        laneStats = await drainEmailLanes([
          {name:'metadata',slots:metadataSlots,producer:true,next:nextMessage,
            process:item => item.part_path?.startsWith('root') ? processPart(item) : processMessage(item)},
          {name:'attachment',slots:fileSlots,next:nextAttachment,process:processPart},
        ],canAdmit);
        if (laneStats.errors.length) { stage = laneStats.errors[0].lane === 'metadata' ? metadataFailureStage : 'lane_' + laneStats.errors[0].lane; throw laneStats.errors[0].error; }
      } else {
        // A low configured cap or provider backoff retains the serial fallback.
        const messageBatch = await this.store.items(run.id, 'message', 16);
        const messages = await settleEmailPool(messageBatch,concurrency,processMessage,canAdmit);
        const messageFailure = messages.find(result=>result.status==='rejected');
        if (messageFailure?.status==='rejected') throw messageFailure.reason;
        const selected = await this.store.items(run.id, 'part', 20, 'attachment');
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
        const page = await readPage(current.page_token || undefined);
        if (page.nextPageToken && page.nextPageToken === current.page_token)
          throw new EmailProviderError('CONTRACT');
        await this.store.savePage(run, token, page.ids, page.nextPageToken);
        progressed = true;
      }
      stage = 'refresh_run';
      const status = await metrics.measure('refresh_run', () => this.store.refreshRun(run, token));
      recordEmailAccess(this.logger, { event: 'email.scan.step', stage, outcome: 'completed', pull: status.pull, progressed });
      if (status.pull === 'COMPLETE' || status.pull === 'PARTIAL') this.gmailReads.delete(run.id);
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
      // A normal time slice may end just after a cron tick. Schedule a fresh
      // fair selection after lease and capacity release, never bypass backoff.
      if (this.running && initialGmail && progressed && status.pull === 'RUNNING' &&
          Date.now() >= admissionDeadline && Date.now() >= this.providerLimitedUntil &&
          !reads?.budget.paused && hasEmailMemoryHeadroom() &&
          (current.scan_state !== 'DONE' || summary.messages.DISCOVERED ||
            summary.pendingSources?.attachments)) {
        this.wakePending = true;
      }
      return progressed || status.pull === 'COMPLETE' || status.pull === 'PARTIAL';
    } catch (error) {
      if (error instanceof EmailRulesChangedError) {
        await this.store.query("UPDATE email_import_runs SET query_text=?,page_token=NULL,page_history_json=NULL,scan_state='READY',error_code='RULES_CHANGED' WHERE id=? AND lease_token=? AND (error_code IS NULL OR error_code NOT IN ('WAIT_TIMEOUT','USER_STOPPED'))",[error.query,run.id,token]);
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
      recordEmailAccess(this.logger, { event: 'email.scan.transition', stage, messageCode,
        nextState: category === 'CONTRACT' && run.page_token ? 'CURSOR_RESTART' : terminal ? 'PARTIAL' : 'RETRY',
        ...emailAccessErrorFields(error), category }, true);
      // Expired cursor: restart the frozen query; durable item identities/hash dedup survive.
      if (category === 'CONTRACT' && run.page_token) {
        const transition = await this.store.query(
          "UPDATE email_import_runs SET page_token=NULL,page_history_json=NULL,scan_state='READY',pull_state=IF(scan_generation>=2,'PARTIAL','RETRY'),scan_generation=scan_generation+1,error_code='CURSOR_RESTART' WHERE id=? AND lease_token=? AND (error_code IS NULL OR error_code NOT IN ('WAIT_TIMEOUT','USER_STOPPED'))",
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
          "UPDATE email_import_runs SET pull_state=?,attempts=attempts+1,error_code=?,next_attempt_at=IF(?='RETRY',DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 1 MINUTE),NULL) WHERE id=? AND lease_token=? AND (error_code IS NULL OR error_code NOT IN ('WAIT_TIMEOUT','USER_STOPPED'))",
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
      this.logger.log(JSON.stringify({ event: 'email.pull.step', runId: run.id, source: 'attachments', concurrency, progressed, lanes: laneStats && { admitted: laneStats.admitted, counts: laneStats.counts, peakActive: laneStats.peakActive }, ...metrics.snapshot() }));
      await traceEmailStage(this.logger, 'email.scan.step', 'release_run', () => this.store.query(
        'UPDATE email_import_runs SET lease_token=NULL,lease_expires_at=NULL WHERE id=? AND lease_token=?',
        [run.id, token],
      ));
    }
  }
  private logFailure(run: EmailRun, stage: string, error: unknown, item?: EmailItem): void {
    const failure =
      error instanceof EmailProviderError
        ? error
        : new EmailProviderError('TRANSIENT');
    if (error instanceof EmailProviderError) {
      recordEmailAccess(this.logger, { event: 'email.scan.provider_failure', stage, category: error.category,
        httpStatus: error.details.httpStatus, providerCode: error.details.providerCode }, true);
    }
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
