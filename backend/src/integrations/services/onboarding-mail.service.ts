import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { billingBoundary } from '../../billing/domain/billing-debt-periods';
import { BillingService } from '../../billing/services/billing.service';
import { EmailIntakeRunsService } from '../../email-intake/email-intake-runs.service';
import { EmailRun } from '../../email-intake/email-intake.store';
import { emailRunScope } from '../../email-intake/email-worker-scope';
import { MAIL_STOP_CODES } from '../../email-intake/email-run-lifecycle.service';
import {
  OnboardingSession,
  patchOnboarding,
  readOnboarding,
} from '../../shared/onboarding-isolation';
import { UserIntegration } from '../entities/user-integration.entity';
import { UserIntegrationsService } from './user-integrations.service';

const START_BUDGET = 5 * 60_000;
const MAX_SESSION = 2 * 60 * 60_000;

/** Per-file attention is a completed scan. A stopped or failed provider pull is not. */
export function mailOutcome(
  mailboxes: number[],
  runs: EmailRun[],
): 'running' | 'completed' | 'failed' {
  if (!mailboxes.length) return 'failed';
  if (
    mailboxes.some((id) => !runs.some((r) => Number(r.integration_id) === id))
  )
    return 'running';
  if (
    runs.some(
      (r) =>
        !['COMPLETE', 'PARTIAL'].includes(r.pull_state) ||
        (!['COMPLETE', 'ATTENTION'].includes(r.processing_state) &&
          !(r.pull_state === 'PARTIAL' && r.error_code)),
    )
  )
    return 'running';
  return runs.some((r) => r.pull_state === 'PARTIAL' && !!r.error_code)
    ? 'failed'
    : 'completed';
}

/** OAuth prefetch and explicit launch share the exact same persisted mailbox run.
 * The scheduler needs no HTTP client, timer in a tab, or in-memory run list. */
@Injectable()
export class OnboardingMailService {
  private readonly logger = new Logger(OnboardingMailService.name);
  private busy = false;

  constructor(
    private readonly db: DataSource,
    private readonly accounts: UserIntegrationsService,
    private readonly runs: EmailIntakeRunsService,
    private readonly billing: BillingService,
  ) {}

  private get scope() {
    return this.runs.store.workerScope;
  }

  private async members(
    owner: string,
    session: OnboardingSession,
  ): Promise<EmailRun[]> {
    if (!session.runIds.length) return [];
    const scope = emailRunScope(this.scope);
    return this.db.query(
      'SELECT * FROM email_import_runs WHERE firebase_id=? AND id IN (?)' +
        scope.sql,
      [owner, session.runIds, ...scope.params],
    );
  }

  /** Only called by the verified OAuth callback, never by the nightly scanner. */
  async prefetch(owner: string, id: number) {
    const session = await readOnboarding(this.db, owner);
    if (!session || !['setup', 'running'].includes(session.state)) return false;
    if (session.state !== 'setup') return true;
    const account = await this.accounts.findOwnedByIdOrThrow(id, owner);
    if (!account.connectionVerifiedAt || account.remoteDisconnectPending)
      return true;
    // Bind the first connection's worker scope without overwriting another worker.
    await this.db.query(
      "UPDATE onboarding_sessions SET worker_scope=? WHERE owner_uid=? AND session_key=? AND state='setup' AND JSON_LENGTH(run_ids)=0 AND worker_scope IS NULL",
      [this.scope, owner, session.key],
    );
    await this.ensureRun(account, session);
    return true;
  }

  private async ensureRun(
    account: UserIntegration,
    session: OnboardingSession,
  ) {
    const plan = await this.billing.importWindow(account.firebaseId);
    const from =
      plan.mailFrom > session.startDate ? plan.mailFrom : session.startDate;
    const to = session.endDate;
    if (from > to)
      throw new ConflictException('Onboarding range is unavailable');
    const next = new Date(to + 'T00:00:00Z');
    next.setUTCDate(next.getUTCDate() + 1);
    const query =
      'after:' +
      billingBoundary(from).getTime() / 1000 +
      ' before:' +
      billingBoundary(next.toISOString().slice(0, 10)).getTime() / 1000;
    const id = await this.runs.start(account, {
      type: account.initialImportCompletedAt ? 'MANUAL' : 'INITIAL',
      query,
      from,
      to,
      requireNew: true,
      onboardingKey: session.key,
    });
    this.runs.requestWake();
    return id;
  }

  /** Commit the complete mailbox set before the first launch so an interrupted
   * request cannot release isolation early or strand later mailboxes. */
  async launch(owner: string, business: string, retry = false) {
    const session = await readOnboarding(this.db, owner);
    if (!session) return false; // legacy clients without a setup session
    if (session.business !== business)
      throw new ConflictException('Onboarding business changed');
    if (session.state !== 'setup' && !(retry && session.state === 'failed'))
      return true;
    if (
      retry &&
      session.state === 'failed' &&
      session.startDate < (await this.billing.importWindow(owner)).mailFrom
    )
      throw new ConflictException('Mailbox range no longer eligible');
    if (
      (session.runIds.length || session.workerScope) &&
      session.workerScope !== this.scope
    )
      throw new ConflictException('Onboarding belongs to another worker');
    const mailboxes = await this.db.query(
      "SELECT id FROM user_integrations WHERE firebase_id=? AND status='ACTIVE' AND remote_disconnect_pending=0 AND connection_backend='COMPOSIO' AND connection_verified_at IS NOT NULL AND provider IN ('GOOGLE','MICROSOFT') ORDER BY id",
      [owner],
    );
    const ids = mailboxes.map((row) => Number(row.id));
    await this.accounts.authorizeEmailDocumentSearch(owner);
    const changed = await this.db.transaction(async (m) => {
      const locked = await readOnboarding(m, owner, true);
      if (locked?.key !== session.key || locked.state !== session.state)
        return false;
      if (
        (locked.runIds.length || locked.workerScope) &&
        locked.workerScope !== this.scope
      )
        throw new ConflictException('Onboarding belongs to another worker');
      // A completed prefetch may have waited days. Start the inactivity budget
      // now, even if no watchdog ran while this user was signed out.
      if (locked.runIds.length)
        await m.query(
          "UPDATE email_import_runs SET summary_json=JSON_SET(COALESCE(summary_json,JSON_OBJECT()),'$.lifecycle',JSON_OBJECT('signature','resume','lastProgressAt',?)) WHERE firebase_id=? AND id IN (?) AND pull_state='COMPLETE' AND processing_state='RUNNING'",
          [new Date().toISOString(), owner, locked.runIds],
        );
      return patchOnboarding(
        m,
        owner,
        session.key,
        {
          state: ids.length ? 'running' : 'failed',
          expectedMailboxes: ids,
          workerScope: this.scope,
          launchedAt: new Date().toISOString(),
          acknowledged: false,
        },
        undefined,
        session.state,
      );
    });
    if (changed && ids.length) {
      if (retry) {
        try {
          await this.retryFailed(owner, session);
        } catch (error) {
          await patchOnboarding(
            this.db,
            owner,
            session.key,
            { state: 'failed' },
            undefined,
            'running',
          );
          throw error;
        }
      }
      // recovery also runs after a process restart, including before recent POSTs
      await this.reconcile(owner);
    }
    return true;
  }

  async launchMailbox(account: UserIntegration, retry: boolean) {
    const owner = account.firebaseId;
    let session = await readOnboarding(this.db, owner);
    if (!session) return null;
    await this.launch(owner, session.business, retry);
    session = await readOnboarding(this.db, owner);
    if (
      !session ||
      session.workerScope !== this.scope ||
      !session.expectedMailboxes.includes(account.id)
    )
      throw new ConflictException('Mailbox is not in this onboarding session');
    const run = (await this.members(owner, session)).find(
      (r) => Number(r.integration_id) === account.id,
    );
    if (!run && session.state === 'running') {
      const runId = await this.ensureRun(account, session);
      return { started: true, runId };
    }
    return {
      started: false,
      runId: run?.id,
      reused: true,
      completed: session.state === 'completed',
    };
  }

  private async retryFailed(owner: string, session: OnboardingSession) {
    for (const run of await this.members(owner, session)) {
      if (MAIL_STOP_CODES.includes(run.error_code)) {
        // Existing lifecycle enforces safe retries, unknown paid attempts and live leases.
        await this.runs.lifecycle.inspect(owner, run.id, 'retry');
      } else if (run.pull_state === 'PARTIAL' && run.error_code) {
        await this.db.query(
          "UPDATE email_import_runs SET pull_state='RETRY',processing_state='RUNNING',error_code=NULL,attempts=0,next_attempt_at=NULL,processing_finished_at=NULL,summary_json=JSON_SET(COALESCE(summary_json,JSON_OBJECT()),'$.lifecycle',JSON_OBJECT('signature','resume','lastProgressAt',?)) WHERE id=? AND firebase_id=? AND pull_state='PARTIAL' AND (lease_token IS NULL OR lease_expires_at<UTC_TIMESTAMP(3))",
          [new Date().toISOString(), run.id, owner],
        );
      }
    }
    this.runs.requestWake();
  }

  @Cron('*/10 * * * * *', { name: 'onboardingMailRecovery' })
  async recover() {
    if (this.busy) return;
    this.busy = true;
    try {
      const rows = await this.db.query(
        "SELECT owner_uid FROM onboarding_sessions WHERE state='running' AND worker_scope <=> ? ORDER BY updated_at LIMIT 50",
        [this.scope],
      );
      for (const { owner_uid } of rows) {
        try {
          await this.reconcile(owner_uid);
        } catch {
          this.logger.warn('Onboarding recovery deferred');
        }
      }
    } finally {
      this.busy = false;
    }
  }

  private async reconcile(owner: string) {
    const session = await readOnboarding(this.db, owner);
    if (session?.state !== 'running' || session.workerScope !== this.scope)
      return;
    const age = Date.now() - Date.parse(session.launchedAt);
    const ids = session.expectedMailboxes;
    let state: OnboardingSession['state'] = 'running';
    try {
      const rows = await this.members(owner, session);
      for (const id of ids) {
        if (rows.some((r) => Number(r.integration_id) === id)) continue;
        const account = await this.accounts.findOwnedByIdOrThrow(id, owner);
        await this.ensureRun(account, session);
      }
      for (const run of rows) {
        if (
          run.pull_state === 'COMPLETE' ||
          (run.pull_state === 'PARTIAL' && !run.error_code)
        )
          await this.runs.store.refreshRun(run);
      }
      state = mailOutcome(ids, await this.members(owner, session));
    } catch {
      if (age >= START_BUDGET) state = 'failed';
      this.logger.warn('Onboarding mail reconciliation incomplete');
    }
    if (state === 'running' && (!Number.isFinite(age) || age >= MAX_SESSION)) {
      // Stop admitting work before opening the owner gate. A claimed AI call
      // may still settle, but the existing lifecycle never replays it blindly.
      for (const run of await this.members(owner, session)) {
        if (
          ['COMPLETE', 'ATTENTION'].includes(run.processing_state) &&
          ['COMPLETE', 'PARTIAL'].includes(run.pull_state)
        )
          continue;
        try {
          await this.runs.lifecycle.inspect(owner, run.id, 'cancel');
        } catch (error) {
          if (!(error instanceof ConflictException)) throw error;
        }
      }
      state = 'failed';
    }
    await this.db.query(
      "UPDATE onboarding_sessions SET state=?,updated_at=UTC_TIMESTAMP(3) WHERE owner_uid=? AND session_key=? AND state='running' AND launched_at=?",
      [state, owner, session.key, session.launchedAt],
    );
  }
}
