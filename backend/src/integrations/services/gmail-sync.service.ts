import { OnboardingMailService } from './onboarding-mail.service';
import { MailboxBusyError } from '../../email-intake/email-intake.store';
import { onboardingWindow } from '../../shared/onboarding-window';
import { billingBoundary } from '../../billing/domain/billing-debt-periods';
import { BillingService } from '../../billing/services/billing.service';
import { DocumentRetryService } from '../../email-intake/document-retry.service';
import { EmailIntakeRunsService } from '../../email-intake/email-intake-runs.service';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { UserIntegration } from '../entities/user-integration.entity';
import {
  IntegrationProvider,
  IntegrationStatus,
  IntegrationSyncStatus,
} from '../enums/integrations.enums';
import {
  describeGmailSyncError,
  getGmailSyncRetryable,
  getGmailSyncStage,
  PdfContentScanAccumulator,
  SkippedAttachmentsAccumulator,
  tagGmailSyncError,
} from '../utils/gmail-sync-logging.util';
import { GmailDriveImportService, GmailImportResult } from './gmail-drive-import.service';
import { UserIntegrationsService } from './user-integrations.service';
import { ProtectedPdfService } from '../../protected-pdf/protected-pdf.service';

/** All user-facing date boundaries are computed on Israel's calendar day. */
const ISRAEL_TIMEZONE = 'Asia/Jerusalem';

/**
 * A RUNNING sync older than this is considered dead (process restarted
 * mid-run) and may be restarted. Generous on purpose: an initial import over
 * a large mailbox legitimately runs for a long time.
 */
const STALE_RUNNING_SYNC_MS = 6 * 60 * 60 * 1000;

// Allow for delayed provider indexing. The mailbox and plan boundaries still apply.
const SYNC_OVERLAP_MS = 24 * 60 * 60 * 1000;
const REUSE_RECENT_MS = 5 * 60 * 1000;

function incrementalAfter(cursor: Date, minimum: string) {
  return Math.floor(Math.max(cursor.getTime() - SYNC_OVERLAP_MS, billingBoundary(minimum).getTime()) / 1000);
}

// Only unfiltered, bounded epoch queries prove coverage across both providers.
function scanRange(query: string) {
  const match = /^after:(\d+) before:(\d+)$/.exec(query);
  if (!match) return null;
  const start = Number(match[1]), end = Number(match[2]);
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start < end ? {start, end} : null;
}

/**
 * Identity of one sync run, threaded through its START/FINISH/FAILED logs so
 * production issues can be traced with a single grep (e.g. "int=12").
 */
interface GmailSyncRunContext {
  syncType: 'INITIAL' | 'NIGHTLY';
  integrationId: number;
  firebaseId: string;
  accountEmail: string | null;
  /** Human-readable sync window: date range (initial) or cursor→now (nightly). */
  window: string;
}

/** Per-connected-mailbox sync state, one entry per Google integration row. */
export interface GmailAccountSyncStatus {
  provider?: IntegrationProvider;
  businessNumber?: string | null;
  canRetryProcessing?: boolean;
  passwordRequiredCount?: number;
  id: number;
  accountEmail: string | null;
  /** Integration status — ACTIVE or EXPIRED (REVOKED accounts are excluded). */
  status: IntegrationStatus;
  connected: boolean;
  remoteDisconnectPending: boolean;
  initialImportCompleted: boolean;
  initialImportCompletedAt: string | null;
  lastSuccessfulSyncAt: string | null;
  lastSyncStatus: IntegrationSyncStatus | null;
  lastSyncError: string | null;
  syncErrorPredatesConnection: boolean;
}

export interface GmailSyncStatusResponse {
  emailDocumentSearchAuthorized: boolean;
  /** Earliest selectable fromDate (YYYY-MM-DD) — Jan 1 of the current year. */
  minFromDate: string;
  /** Latest selectable toDate (YYYY-MM-DD) — today. */
  maxToDate: string;
  /** The user's visible Gmail accounts (ACTIVE + EXPIRED), oldest first. */
  accounts: GmailAccountSyncStatus[];
}

/**
 * Gmail sync orchestration: the user-facing sync status, the initial manual
 * import (date-range validation, RUNNING/completed conflict guards, async
 * execution, sync-state bookkeeping) and — in a later stage — the shared
 * window logic the nightly cron reuses.
 *
 * The actual mailbox work is delegated to GmailDriveImportService; document
 * analysis stays entirely in the existing Drive-inbox flow.
 */
@Injectable()
export class GmailSyncService {
  private readonly logger = new Logger(GmailSyncService.name);

  constructor(
    private readonly userIntegrationsService: UserIntegrationsService,
    private readonly gmailDriveImportService: GmailDriveImportService,
    @Optional() private readonly protectedPdf?: ProtectedPdfService,
    @Optional() private readonly durableRuns?: EmailIntakeRunsService,
    private readonly billing?: BillingService,
    @Optional() private readonly retry?: DocumentRetryService,
    @Optional() private readonly onboarding?: OnboardingMailService,
  ) {}

  // --- Date boundaries -------------------------------------------------------

  /** Today's calendar date in Israel as YYYY-MM-DD (en-CA formats exactly that). */
  private todayInIsrael(): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone: ISRAEL_TIMEZONE }).format(new Date());
  }

  /** Calendar-year fallback for imports without an owner-specific boundary. */
  getMinFromDate(): string {
    const currentYear = Number(this.todayInIsrael().slice(0, 4));
    return `${currentYear}-01-01`;
  }

  /** Latest allowed toDate: today (a toDate in the future is meaningless). */
  getMaxToDate(): string {
    return this.todayInIsrael();
  }

  // --- Sync status (frontend polling target) ----------------------------------

  async ownerQuery(owner: string, from?: string, to?: string, raw?: string) {
    const window = await this.billing?.importWindow(owner);
    if (!window) return from && to ? this.buildDateRangeQuery(from, to) : raw;
    const min = window.mailFrom;
    if (raw || (from && from < min)) {
      throw new BadRequestException((window.trial ? 'בתקופת הניסיון ' : '') +
        'אפשר למשוך מסמכים החל מ־' + min + '. יש לבחור טווח תאריכים.');
    }
    const start = from || min;
    const end = to || this.getMaxToDate();
    this.validateDateRange(start, end, false, min);
    return 'after:' + billingBoundary(start).getTime() / 1000 +
      ' before:' + billingBoundary(this.dayAfter(end)).getTime() / 1000;
  }

  /** The owner clicked Find Documents after verifying a connected mailbox. */
  async startOnboardingImport(owner: string, integrationId: number, retry = false) {
    const account = await this.getConnectedIntegration(owner, integrationId);
    const tracked = await this.onboarding?.launchMailbox(account, retry);
    if (tracked) return tracked;
    await this.userIntegrationsService.authorizeEmailDocumentSearch(owner);
    if (!this.durableRuns?.enabled()) return this.startRecentImport(owner, integrationId);
    const runs = await this.durableRuns.mailboxRuns(owner, integrationId);
    const active = runs.find(run => ['RUNNING', 'RETRY'].includes(run.pull_state || ''));
    const window = onboardingWindow();
    const plan = await this.billing?.importWindow(owner);
    const from = plan?.mailFrom && plan.mailFrom > window.from ? plan.mailFrom : window.from;
    if (from > window.to) throw new BadRequestException('Mailbox range is unavailable');
    const cursor = account.lastSuccessfulSyncAt;
    const now = Date.now();
    const incremental = account.initialImportCompletedAt && cursor && cursor.getTime() <= now &&
      account.initialImportFromDate && account.initialImportFromDate <= from &&
      account.initialImportToDate && cursor.getTime() >= billingBoundary(from).getTime();
    const start = incremental ? incrementalAfter(cursor!, from) : billingBoundary(from).getTime() / 1000;
    const end = billingBoundary(this.dayAfter(window.to)).getTime() / 1000;
    const wait = {started:false, alreadyRunning:true, retryOnboarding:true};
    const fullQuery = await this.ownerQuery(owner, from, window.to);
    const covers = (query: string) => {
      const range = scanRange(query);
      return query === fullQuery || (range && range.start <= start && range.end >= end);
    };
    if (active) {
      if (covers(active.query_text)) return {started:false, alreadyRunning:true, runId:active.id};
      return wait;
    }
    if (this.hasLiveRunningSync(account)) return wait;

    const latest = runs[0];
    const recent = (run: typeof latest) => {
      const finished = run?.pull_finished_at && new Date(run.pull_finished_at).getTime();
      return run?.pull_state === 'COMPLETE' && !run.error_code && finished &&
        finished <= now && now - finished <= REUSE_RECENT_MS;
    };
    if (recent(latest) && (
      (latest.sync_type === 'MANUAL' && covers(latest.query_text)) ||
      (incremental && ['INITIAL','NIGHTLY'].includes(latest.sync_type) &&
        account.lastSyncStatus === IntegrationSyncStatus.SUCCESS &&
        Math.abs(new Date(latest.started_at).getTime() - cursor!.getTime()) < 1000)
    )) return {started:false, reused:true, runId:latest.id, completed:latest.processing_state === 'COMPLETE'};

    // Subtract successful manual pulls from the required half-open interval.
    // Never advance the nightly cursor for a fragment. Recheck between gaps.
    let gaps = [{start, end}];
    for (const run of runs) {
      if (run.sync_type !== 'MANUAL' || !recent(run)) continue;
      const range = scanRange(run.query_text);
      if (!range || range.end <= start || range.start >= end) continue;
      if (run.processing_state !== 'COMPLETE') {
        if (run === latest) return {...wait, runId:run.id};
        continue;
      }
      gaps = gaps.flatMap(gap => {
        if (range.end <= gap.start || range.start >= gap.end) return [gap];
        return [
          ...(gap.start < range.start ? [{start:gap.start, end:range.start}] : []),
          ...(range.end < gap.end ? [{start:range.end, end:gap.end}] : []),
        ];
      });
      if (!gaps.length) return {started:false, reused:true, runId:run.id, completed:true};
    }

    try {
      const gap = gaps[0];
      if (gap.start !== start || gap.end !== end) {
        const runId = await this.durableRuns.start(account, {
          type:'MANUAL', query:'after:' + gap.start + ' before:' + gap.end, requireNew:true,
        });
        return {started:true, runId, retryOnboarding:gaps.length > 1};
      }
      if (!incremental) {
        const runId = await this.durableRuns.start(account, {
          type:'INITIAL', query:fullQuery, from, to:window.to, requireNew:true,
        });
        if (!account.initialImportCompletedAt) await this.userIntegrationsService.markSyncRunning(account.id);
        this.durableRuns.requestWake();
        return {started:true, runId};
      }
      const runId = await this.durableRuns.start(account, {type:'NIGHTLY', query:'after:' + start, requireNew:true});
      return {started:true, runId};
    } catch (error) {
      if (error instanceof MailboxBusyError) return wait;
      throw error;
    }
  }

  /** Connection and settings scans always use the recent calendar window, including paid owners. */
  async startRecentImport(owner: string, integrationId: number) {
    const integration = await this.getConnectedIntegration(owner, integrationId);
    await this.userIntegrationsService.requireEmailDocumentSearchAuthorization(owner);
    if (this.hasLiveRunningSync(integration)) return {started:false,alreadyRunning:true};
    const {from,to} = onboardingWindow();
    if (!integration.initialImportCompletedAt) return this.startInitialImport(owner,integrationId,from,to);
    const query = await this.ownerQuery(owner,from,to);
    if (this.durableRuns?.enabled()) {
      const runId = await this.durableRuns.start(integration,{type:'MANUAL',query,from,to});
      return {started:true,runId};
    }
    await this.userIntegrationsService.markSyncRunning(integration.id);
    void this.runAdminImport(integration,query);
    return {started:true};
  }


  async getSyncStatus(firebaseId: string): Promise<GmailSyncStatusResponse> {
    // Visible accounts only: a REVOKED (user-disconnected) mailbox must not
    // reappear in the UI. EXPIRED accounts stay so the user can reconnect.
    const google = await this.userIntegrationsService.findAllVisibleByUserAndProvider(
      firebaseId,
      IntegrationProvider.GOOGLE,
    );
    const microsoft = await this.userIntegrationsService.findAllVisibleByUserAndProvider(firebaseId, IntegrationProvider.MICROSOFT);
    const integrations = [...google, ...microsoft.filter(row => row.provider === IntegrationProvider.MICROSOFT)].sort((a, b) => a.id - b.id);

    const passwordCounts = this.protectedPdf?.enabled()
      ? await this.protectedPdf.passwordCounts(firebaseId, integrations.map(row => row.id)) : new Map<number, number>();
    const runs = this.durableRuns?.enabled() ? await this.durableRuns.status(firebaseId) : undefined;
    const retryable = new Set<number>();
    for (const account of integrations) {
      const latest = runs?.find(run => run.integrationId === account.id);
      if (account.status !== IntegrationStatus.ACTIVE || !latest?.documents?.WORK_BLOCKED ||
          account.lastSyncStatus === IntegrationSyncStatus.RUNNING ||
          runs.some(run => run.integrationId === account.id &&
            (['RUNNING','RETRY'].includes(run.pull_state) || run.processing_state === 'RUNNING'))) continue;
      try {
        if (await this.retry?.canRetryMailbox(firebaseId, account.id)) retryable.add(account.id);
      } catch {
        this.logger.warn('Mailbox retry eligibility unavailable');
      }
    }
    const supersededError = (integration: UserIntegration) => {
      const latest = runs?.find(run => run.integrationId === integration.id);
      return integration.lastSyncStatus === IntegrationSyncStatus.ERROR && !!integration.lastSyncStartedAt
        && latest?.pull_state === 'COMPLETE'
        && new Date(latest.startedAt).getTime() > integration.lastSyncStartedAt.getTime();
    };
    return {
      ...(runs ? { runs } : {}),
      emailDocumentSearchAuthorized: await this.userIntegrationsService.isEmailDocumentSearchAuthorized(firebaseId),
      minFromDate: (await this.billing?.importWindow(firebaseId))?.mailFrom ?? this.getMinFromDate(),
      maxToDate: this.getMaxToDate(),
      accounts: integrations.map((integration) => ({
        id: integration.id,
        provider: integration.provider,
        businessNumber: integration.emailRouting?.businessNumber ?? null,
        canRetryProcessing: retryable.has(integration.id),
        passwordRequiredCount: passwordCounts.get(integration.id) || 0,
        accountEmail: integration.accountEmail,
        status: integration.status,
        connected: integration.status === IntegrationStatus.ACTIVE,
        remoteDisconnectPending: integration.remoteDisconnectPending === true,
        initialImportCompleted: !!integration.initialImportCompletedAt,
        initialImportCompletedAt: integration.initialImportCompletedAt?.toISOString() ?? null,
        lastSuccessfulSyncAt: integration.lastSuccessfulSyncAt?.toISOString() ?? null,
        lastSyncStatus: supersededError(integration) ? IntegrationSyncStatus.SUCCESS : integration.lastSyncStatus ?? null,
        lastSyncError: supersededError(integration) ? null : integration.lastSyncError ?? null,
        syncErrorPredatesConnection: !supersededError(integration) && integration.status === IntegrationStatus.ACTIVE
          && integration.lastSyncStatus === IntegrationSyncStatus.ERROR
          && !!integration.connectionVerifiedAt && !!integration.lastSyncStartedAt
          && integration.lastSyncStartedAt.getTime() < integration.connectionVerifiedAt.getTime(),
      })),
    };
  }

  // --- Initial manual import ---------------------------------------------------

  /**
   * Validates the requested range, guards against re-runs, marks the sync
   * RUNNING and kicks off the import in the background. Returns immediately —
   * the frontend polls getSyncStatus() until lastSyncStatus leaves RUNNING.
   */
  async startInitialImport(
    firebaseId: string,
    integrationId: number,
    fromDate: string,
    toDate: string,
  ): Promise<{ started: true; runId?: string }> {
    const integration = await this.getConnectedIntegration(firebaseId, integrationId);
    await this.userIntegrationsService.requireEmailDocumentSearchAuthorization(firebaseId);
    const query = await this.ownerQuery(firebaseId, fromDate, toDate);
    this.assertNoConflictingRun(integration);

    if(this.durableRuns?.enabled()) {
      const runId=await this.durableRuns.start(integration,{type:'INITIAL',query,from:fromDate,to:toDate});
      await this.userIntegrationsService.markSyncRunning(integration.id);
      this.durableRuns.requestWake();
      return {started:true,runId};
    }
    await this.userIntegrationsService.markSyncRunning(integration.id);

    const context: GmailSyncRunContext = {
      syncType: 'INITIAL',
      integrationId: integration.id,
      firebaseId,
      accountEmail: integration.accountEmail,
      window: `${fromDate}..${toDate}`,
    };

    // Deliberately not awaited: a range import can take many minutes and must
    // not block (or time out) the HTTP request. runInitialImport never throws.
    void this.runInitialImport(integration, context, fromDate, toDate, query!);

    return { started: true };
  }

  /** Admin-only controller entry: historical pulls never change initial/nightly cursors. */
  async startAdminImport(firebaseId: string, integrationId: number, fromDate: string, toDate: string) {
    const integration = await this.getConnectedIntegration(firebaseId, integrationId);
    await this.userIntegrationsService.requireEmailDocumentSearchAuthorization(firebaseId);
    this.validateDateRange(fromDate, toDate, true);
    if (this.hasLiveRunningSync(integration)) throw new ConflictException('A synchronization is already running');
    const query = this.dateRangeQuery(fromDate, toDate);
    if (this.durableRuns?.enabled()) {
      const runId = await this.durableRuns.start(integration, { type: 'MANUAL', query, from: fromDate, to: toDate });
      return { started: true, runId };
    }
    await this.userIntegrationsService.markSyncRunning(integration.id);
    void this.runAdminImport(integration, query);
    return { started: true };
  }

  private async runAdminImport(integration: UserIntegration, query: string): Promise<void> {
    try {
      const result = await this.gmailDriveImportService.importFromGmail(integration, { query, includeFileDetails: false });
      this.assertCompleteScan(result);
      await this.userIntegrationsService.finishManualSync(integration.id, false);
    } catch (error) {
      await this.persistRunError({ integrationId: integration.id } as GmailSyncRunContext, error);
    }
  }

  /** Loads the user's own integration by id and rejects non-ACTIVE ones. */
  private async getConnectedIntegration(
    firebaseId: string,
    integrationId: number,
  ): Promise<UserIntegration> {
    const integration = await this.userIntegrationsService.findOwnedByIdOrThrow(
      integrationId,
      firebaseId,
    );
    if (![IntegrationProvider.GOOGLE, IntegrationProvider.MICROSOFT].includes(integration.provider)) {
      throw new BadRequestException('Integration is not a Google account.');
    }
    if (integration.status !== IntegrationStatus.ACTIVE || integration.remoteDisconnectPending) {
      throw new BadRequestException(
        `Google integration is ${integration.status} — reconnect the Google account.`,
      );
    }
    return integration;
  }

  private validateDateRange(fromDate: string, toDate: string, historical = false, minFromDate = this.getMinFromDate()): void {
    if (!this.isValidCalendarDate(fromDate)) {
      throw new BadRequestException(`fromDate "${fromDate}" is not a valid calendar date`);
    }
    if (!this.isValidCalendarDate(toDate)) {
      throw new BadRequestException(`toDate "${toDate}" is not a valid calendar date`);
    }

    // All three values are YYYY-MM-DD, so plain string comparison is correct
    // and sidesteps timezone parsing entirely.
    const maxToDate = this.getMaxToDate();
    if (!historical && fromDate < minFromDate) {
      throw new BadRequestException(
        `fromDate cannot be earlier than ${minFromDate}`,
      );
    }
    if (toDate > maxToDate) {
      throw new BadRequestException(`toDate cannot be in the future (today is ${maxToDate})`);
    }
    if (fromDate > toDate) {
      throw new BadRequestException('fromDate must be on or before toDate');
    }
  }

  /** Rejects a second initial import and overlapping runs (409 for both). */
  private assertNoConflictingRun(integration: UserIntegration): void {
    if (integration.initialImportCompletedAt) {
      throw new ConflictException(
        'The initial Gmail import has already been completed for this account.',
      );
    }
    if (this.hasLiveRunningSync(integration)) {
      throw new ConflictException('A Gmail sync is already running for this account.');
    }
  }

  /**
   * True when a RUNNING marker belongs to a sync that is plausibly still
   * alive. A marker older than STALE_RUNNING_SYNC_MS is treated as dead
   * (process restarted mid-run) and logged — callers may start a new run.
   */
  private hasLiveRunningSync(integration: UserIntegration): boolean {
    if (integration.lastSyncStatus !== IntegrationSyncStatus.RUNNING) return false;

    const startedAt = integration.lastSyncStartedAt?.getTime() ?? 0;
    if (Date.now() - startedAt <= STALE_RUNNING_SYNC_MS) return true;

    this.logger.warn(
      `Integration ${integration.id} stuck in RUNNING since ` +
        `${integration.lastSyncStartedAt?.toISOString()} — treating as dead`,
    );
    return false;
  }

  /**
   * The background half of the initial import. Never throws: every outcome is
   * recorded on the integration row, which is the only progress channel the
   * polling frontend sees.
   */
  private async runInitialImport(
    integration: UserIntegration,
    context: GmailSyncRunContext,
    fromDate: string,
    toDate: string,
    query: string,
  ): Promise<void> {
    const runStartedAt = new Date();
    const skipStats = new SkippedAttachmentsAccumulator();
    const pdfStats = new PdfContentScanAccumulator();
    this.logRunStart(context);
    try {
      const result = await this.gmailDriveImportService.importFromGmail(integration, {
        query,
        // No maxMessages: the reader pages through the entire range.
        includeFileDetails: false,
        skipStats,
        pdfStats,
      });

      this.assertCompleteScan(result);

      // Cursor for the nightly sync. End of the imported range is the day
      // AFTER toDate at midnight; but when toDate is today, mail keeps
      // arriving after the scan — so never place the cursor past the moment
      // this run started. (Boundary slop is absorbed by content-hash dedup.)
      const rangeEnd = new Date(`${this.dayAfter(toDate)}T00:00:00Z`);
      const lastSuccessfulSyncAt = runStartedAt < rangeEnd ? runStartedAt : rangeEnd;

      try {
        await this.userIntegrationsService.markSyncSuccess(context.integrationId, {
          lastSuccessfulSyncAt,
          initialImport: { fromDate, toDate },
        });
      } catch (error) {
        throw tagGmailSyncError(error, 'SAVE_SYNC_STATE');
      }
      this.logRunFinish(context, result, Date.now() - runStartedAt.getTime());
      this.logSkippedSummary(context, skipStats);
      this.logPdfContentSummary(context, pdfStats);
    } catch (error: any) {
      // Cursor and initialImportCompletedAt untouched — the user can retry.
      this.logRunFailure(context, error);
      await this.persistRunError(context, error);
    }
  }

  // --- Nightly incremental sync -------------------------------------------------

  /**
   * One user's incremental sync: pull mail received since the cursor
   * (lastSuccessfulSyncAt, minus a dedup-absorbed overlap) until now, through
   * the same import pipeline as the initial import. Called by the nightly
   * cron for each eligible integration.
   *
   * Queued scans finalize asynchronously. For completed scans the cursor advances
   * to the run start only on success, so mail arriving mid-run is caught next night.
   */
  async runIncrementalSync(
    integration: UserIntegration,
  ): Promise<{ outcome: 'queued' | 'success' | 'skipped' | 'error'; detail: string }> {
    if (!(await this.userIntegrationsService.isEmailDocumentSearchAuthorized(integration.firebaseId))) {
      return { outcome: 'skipped', detail: 'Document search is not authorized' };
    }
    if (this.hasLiveRunningSync(integration)) {
      return { outcome: 'skipped', detail: 'a sync is already running' };
    }
    if (!integration.lastSuccessfulSyncAt) {
      // Initial import completed but no cursor — should be impossible; do not
      // guess a window, a human should look at this row.
      this.logger.error(
        `Integration ${integration.id} has initialImportCompletedAt but no ` +
          'lastSuccessfulSyncAt — skipping nightly sync',
      );
      return { outcome: 'skipped', detail: 'no sync cursor' };
    }

    const ownerMinimum = (await this.billing?.importWindow(integration.firebaseId))?.mailFrom;
    const {from} = onboardingWindow();
    const after = incrementalAfter(integration.lastSuccessfulSyncAt, ownerMinimum && ownerMinimum > from ? ownerMinimum : from);
    if(this.durableRuns?.enabled()) {
      await this.durableRuns.start(integration,{type:'NIGHTLY',query:'after:'+after});
      return { outcome: 'queued', detail: 'Durable scan queued; completion tracked separately' };
    }
    const windowEnd = new Date();
    const context: GmailSyncRunContext = {
      syncType: 'NIGHTLY',
      integrationId: integration.id,
      firebaseId: integration.firebaseId,
      accountEmail: integration.accountEmail,
      window: `${integration.lastSuccessfulSyncAt.toISOString()}..${windowEnd.toISOString()}`,
    };

    const skipStats = new SkippedAttachmentsAccumulator();
    const pdfStats = new PdfContentScanAccumulator();
    try { await this.userIntegrationsService.markSyncRunning(integration.id); }
    catch (error) {
      if (error instanceof ConflictException) return { outcome: 'skipped', detail: 'sync claimed by another worker or inactive connection' };
      return { outcome: 'error', detail: 'Unable to claim synchronization' };
    }
    this.logRunStart(context);
    try {
      // Epoch seconds, not a YYYY/MM/DD date: after: with a date is
      // day-granular and timezone-fuzzy; the epoch form is exact.
      const afterEpochSeconds = after;
      const result = await this.gmailDriveImportService.importFromGmail(integration, {
        query: `after:${afterEpochSeconds}`,
        includeFileDetails: false,
        skipStats,
        pdfStats,
      });

      this.assertCompleteScan(result);

      try {
        await this.userIntegrationsService.markSyncSuccess(integration.id, {
          lastSuccessfulSyncAt: windowEnd,
        });
      } catch (error) {
        throw tagGmailSyncError(error, 'SAVE_SYNC_STATE');
      }
      this.logRunFinish(context, result, Date.now() - windowEnd.getTime());
      this.logSkippedSummary(context, skipStats);
      this.logPdfContentSummary(context, pdfStats);
      return {
        outcome: 'success',
        detail: `${result.imported} imported of ${result.attachmentsFound} candidates`,
      };
    } catch (error: any) {
      this.logRunFailure(context, error);
      await this.persistRunError(context, error);
      return { outcome: 'error', detail: error?.message ?? String(error) };
    }
  }

  // --- Run logging (see gmail-sync-logging.util.ts for the stage vocabulary) ----

  private assertCompleteScan(result: GmailImportResult): void {
    if (result.reviewRequired) {
      throw tagGmailSyncError(new Error(`${result.reviewRequired} קבצים דורשים בדיקה; סמן הסנכרון לא התקדם.`), 'LOAD_MESSAGE', false);
    }
    if (result.messagesFailed > 0) {
      throw tagGmailSyncError(new Error('Some messages could not be read; synchronization will retry without advancing its cursor.'), 'LOAD_MESSAGE', true);
    }
  }

  private runPrefix(context: GmailSyncRunContext): string {
    return (
      `[gmail-sync ${context.syncType} int=${context.integrationId} ` +
      `user=${context.firebaseId} account=${context.accountEmail ?? 'unknown'}]`
    );
  }

  private logRunStart(context: GmailSyncRunContext): void {
    this.logger.log(`${this.runPrefix(context)} START window=${context.window}`);
  }

  /**
   * The single success summary of a run. WARN (not error) when some messages
   * failed but the run completed — the cursor advanced, dedup makes a manual
   * re-run safe, and the failed ids are listed for follow-up.
   */
  private logRunFinish(
    context: GmailSyncRunContext,
    result: GmailImportResult,
    durationMs: number,
  ): void {
    const line =
      `${this.runPrefix(context)} FINISH window=${context.window} durationMs=${durationMs} ` +
      `messages=${result.messagesFound} messagesFailed=${result.messagesFailed} ` +
      `attachments=${result.attachmentsFound} matchedByPdfContent=${result.matchedByPdfContent} ` +
      `imported=${result.imported} ` +
      `alreadyImported=${result.alreadyImported} skipped=${result.skipped}` +
      (result.failedMessageIds.length > 0
        ? ` failedMessageIds=${result.failedMessageIds.join(',')}`
        : '');
    if (result.messagesFailed > 0) this.logger.warn(line);
    else this.logger.log(line);
  }

  /**
   * One aggregated DEBUG summary of EXPECTED attachment skips, emitted right
   * after FINISH and only when at least one attachment was skipped. Replaces
   * the old per-attachment DEBUG lines that flooded logs on large imports;
   * actual failures are still logged individually elsewhere.
   */
  private logSkippedSummary(
    context: GmailSyncRunContext,
    skipStats: SkippedAttachmentsAccumulator,
  ): void {
    if (!skipStats.hasSkips()) return;
    this.logger.debug(`${this.runPrefix(context)}\n\n${skipStats.format()}`);
  }

  /**
   * One aggregated DEBUG summary of the PDF-content fallback (how many PDFs
   * were scanned for keywords in their own text, how many that rescued, and
   * how many had no text / could not be read). Emitted only when the fallback
   * actually ran. Contains counts and filenames — never extracted text.
   */
  private logPdfContentSummary(
    context: GmailSyncRunContext,
    pdfStats: PdfContentScanAccumulator,
  ): void {
    if (!pdfStats.hasScans()) return;
    this.logger.debug(`${this.runPrefix(context)}\n\n${pdfStats.format()}`);
  }

  private logRunFailure(context: GmailSyncRunContext, error: any): void {
    const retryable = getGmailSyncRetryable(error);
    this.logger.error(
      `${this.runPrefix(context)} FAILED stage=${getGmailSyncStage(error)} ` +
        `retryable=${retryable ?? 'unknown'} window=${context.window} ` +
        `error=${error?.message ?? error}`,
      error?.stack,
    );
  }

  /** Persists "STAGE: message" into lastSyncError; a persist failure only logs. */
  private async persistRunError(context: GmailSyncRunContext, error: any): Promise<void> {
    await this.userIntegrationsService
      .markSyncError(context.integrationId, describeGmailSyncError(error))
      .catch((persistError) =>
        this.logger.error(
          `${this.runPrefix(context)} stage=SAVE_SYNC_STATE could not persist ` +
            `sync error: ${persistError}`,
        ),
      );
  }

  /**
   * Gmail search for the chosen range. Gmail's `before:` is EXCLUSIVE, so the
   * day after toDate makes toDate itself inclusive. Gmail expects YYYY/MM/DD.
   */
  buildDateRangeQuery(fromDate: string, toDate: string): string {
    this.validateDateRange(fromDate, toDate);
    return this.dateRangeQuery(fromDate, toDate);
  }

  private dateRangeQuery(fromDate: string, toDate: string): string {
    const after = fromDate.replace(/-/g, '/');
    const before = this.dayAfter(toDate).replace(/-/g, '/');
    return `after:${after} before:${before}`;
  }

  /** YYYY-MM-DD → the following day, also YYYY-MM-DD (UTC math, no DST traps). */
  private dayAfter(isoDate: string): string {
    const date = new Date(`${isoDate}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + 1);
    return date.toISOString().slice(0, 10);
  }

  /** True when the YYYY-MM-DD string is a real calendar date (no 2026-02-30). */
  private isValidCalendarDate(isoDate: string): boolean {
    const date = new Date(`${isoDate}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === isoDate;
  }
}
