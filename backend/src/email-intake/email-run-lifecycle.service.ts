import { DocumentAiStore } from '../document-ai/document-ai.store';
import { savedOutcome } from './document-retry.policy';
import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { createHash } from 'crypto';
import { EntityManager } from 'typeorm';
import { EmailIntakeStore } from './email-intake.store';
import { emailRunScope } from './email-worker-scope';

export const MAIL_STOP_CODES = ['WAIT_TIMEOUT', 'USER_STOPPED'];
const terminalWork = [
  'AWAITING_APPROVAL',
  'PASSWORD_REQUIRED',
  'DELETED',
  'DELETE_BLOCKED',
  'DELETE_UNCONFIRMED',
  'BLOCKED_INVALID',
  'BLOCKED_LIMIT',
  'WORK_BLOCKED',
  'LEGACY',
  'REPLACED',
];
const terminalJobs = [
  'COMPLETED',
  'BLOCKED',
  'UNKNOWN',
  'PASSWORD_REQUIRED',
  'PAUSED',
];
const resumableWork = [
  'STAGING',
  'MOVE_PENDING',
  'READY',
  'AI_PREPARED',
  'AI_QUEUED',
  'RESULT_SAVED',
  'ROUTING_PENDING',
  'MOVE_PROCESSED',
  'DELETE_PENDING',
  'DELETE_RETRY',
];
const parse = (v: any) => (typeof v === 'string' ? JSON.parse(v) : v || {});
export function mailProgressClock(
  previous: any,
  signature: string,
  seed: number,
  now: number,
) {
  const lastProgressAt =
    previous?.signature === signature || previous?.signature === 'resume'
      ? previous.lastProgressAt
      : previous
      ? new Date(now).toISOString()
      : new Date(Math.min(seed, now)).toISOString();
  return { signature, lastProgressAt };
}
export interface MailActivity {
  phase:
    | 'WAITING'
    | 'ACTIVE'
    | 'DELAYED'
    | 'STOPPING'
    | 'STOPPED'
    | 'CANCELLED'
    | 'COMPLETE';
  lastProgressAt: string;
  idleSeconds: number;
  canRetry: boolean;
  canCancel: boolean;
}
/** Durable inactivity clock. Polls/leases/retry counters never count as progress. */
@Injectable()
export class EmailRunLifecycleService {
  private busy = false;
  private readonly logger = new Logger(EmailRunLifecycleService.name);
  constructor(
    private readonly store: EmailIntakeStore,
    @Optional() private readonly analysisQueue?: DocumentAiStore,
  ) {}
  @Cron('*/10 * * * * *', { name: 'emailInactivityWatchdog' })
  async sweep() {
    if (this.busy) return;
    this.busy = true;
    try {
      const scope = emailRunScope(this.store.workerScope);
      const rows = await this.store.query(
        "SELECT id,firebase_id FROM email_import_runs WHERE pull_state NOT LIKE 'DIAGNOSTIC%' AND (pull_state IN ('RUNNING','RETRY') OR processing_state='RUNNING' OR JSON_UNQUOTE(JSON_EXTRACT(summary_json,'$.lifecycle.phase'))='STOPPING')" +
          scope.sql +
          " ORDER BY COALESCE(JSON_UNQUOTE(JSON_EXTRACT(summary_json,'$.lifecycle.lastCheckedAt')),started_at) LIMIT 100",
        scope.params,
      );
      for (const row of rows) {
        try {
          await this.inspect(row.firebase_id, row.id);
        } catch {
          this.logger.warn(
            'One email inactivity check deferred; other runs continue',
          );
        }
      }
    } catch {
      this.logger.warn(
        'Email inactivity check deferred; durable state retained',
      );
    } finally {
      this.busy = false;
    }
  }
  async owned(owner: string, id: string, m?: EntityManager) {
    const scope = emailRunScope(this.store.workerScope);
    const rows = await this.store.query(
      "SELECT *,UTC_TIMESTAMP(3) AS server_now,EXISTS(SELECT 1 FROM onboarding_sessions s WHERE s.owner_uid=email_import_runs.firebase_id AND s.state IN ('setup','running') AND (NOT JSON_CONTAINS(s.run_ids,JSON_QUOTE(email_import_runs.id)) OR (s.state='setup' AND email_import_runs.pull_state='COMPLETE'))) AS onboarding_hold,EXISTS(SELECT 1 FROM email_import_items pending WHERE pending.run_id=email_import_runs.id AND pending.part_path<>'@link-scan' AND pending.part_path NOT LIKE 'link:%' AND (pending.state IN ('DISCOVERED','RETRY') OR pending.error_code IN ('WAIT_TIMEOUT:DISCOVERED','WAIT_TIMEOUT:RETRY','USER_STOPPED:DISCOVERED','USER_STOPPED:RETRY'))) AS has_pending_sources FROM email_import_runs WHERE id=? AND firebase_id=? AND pull_state NOT LIKE 'DIAGNOSTIC%'" +
        scope.sql +
        (m ? ' FOR UPDATE' : ''),
      [id, owner, ...scope.params],
      m,
    );
    if (!rows[0]) throw new NotFoundException('Email run not found');
    return rows[0];
  }
  async inspect(
    owner: string,
    id: string,
    action?: 'cancel' | 'retry',
  ): Promise<MailActivity> {
    const wakeJobs: string[] = [];
    const wakeDocuments: number[] = [];
    const result = await this.store.transaction(async (m) => {
      const run = await this.owned(owner, id, m);
      const q = (sql: string, args: any[] = []) =>
        this.store.query(sql, args, m);
      const docs = await q(
        'SELECT id,email_work_state AS state,email_error_code AS error_code,email_lease_expires_at AS expires,email_result_json,email_ai_state,email_decision,email_deleted_at,drive_file_id,updated_at FROM imported_documents WHERE email_run_id=? AND firebase_id=? ORDER BY id',
        [id, owner],
      );
      const items = await q(
        "SELECT state,error_code,COUNT(*) AS n,MAX(updated_at) AS updated_at FROM email_import_items WHERE run_id=? AND part_path<>'@link-scan' AND part_path NOT LIKE 'link:%' GROUP BY state,error_code ORDER BY state,error_code",
        [id],
      );
      const jobs = await q(
        "SELECT d.id AS source_id,j.id,j.state,j.error_code,j.attempt_id,j.result_json,j.lease_expires_at AS expires,j.updated_at FROM document_processing_jobs j JOIN imported_documents d ON d.id=CAST(JSON_UNQUOTE(JSON_EXTRACT(j.context_json,'$.importId')) AS UNSIGNED) AND d.firebase_id=j.owner AND d.business_number=j.business WHERE d.email_run_id=? AND d.firebase_id=? AND j.purpose='GMAIL' ORDER BY j.id",
        [id, owner],
      );
      // Production tables can use different collations for the same business identifier.
      const claims = await q(
        'SELECT d.id AS source_id,e.status,e.deleted_at,e.confirmed_expense_id,e.matched_transaction_id FROM imported_documents d JOIN user u ON u.firebaseId=d.firebase_id JOIN extracted_document e ON e.user_id=u.`index` AND CAST(e.business_number AS BINARY)=CAST(d.business_number AS BINARY) AND CAST(e.drive_file_id AS BINARY)=CAST(d.drive_file_id AS BINARY) WHERE d.email_run_id=? AND d.firebase_id=?',
        [id, owner],
      );
      const instant = (v: any) =>
        v instanceof Date
          ? v.getTime()
          : Date.parse(String(v).replace(' ', 'T').replace(/Z?$/, 'Z'));
      const now = instant(run.server_now);
      if (!Number.isFinite(now)) throw new Error('Invalid database clock');
      const live = (r: any) => !!r.expires && instant(r.expires) > now;
      const old = parse(run.summary_json).lifecycle;
      const safeDoc = (d: any) =>
        !live(d) &&
        !d.email_deleted_at &&
        d.email_decision !== 'NOT_ACCOUNTING' &&
        !claims.some(
          (c) =>
            c.source_id === d.id &&
            (c.deleted_at ||
              c.confirmed_expense_id ||
              c.matched_transaction_id ||
              [
                'approved',
                'archived',
                'rejected',
                'paired',
                'not_an_expense',
              ].includes(c.status)),
        ) &&
        !['UNKNOWN', 'IN_FLIGHT'].includes(d.email_ai_state) &&
        !jobs.some(
          (j) =>
            j.source_id === d.id &&
            j.attempt_id &&
            !savedOutcome(j.result_json),
        );
      const safeJob = (j: any) =>
        !live(j) &&
        !claims.some(
          (c) =>
            c.source_id === j.source_id &&
            (c.deleted_at ||
              c.confirmed_expense_id ||
              c.matched_transaction_id ||
              [
                'approved',
                'archived',
                'rejected',
                'paired',
                'not_an_expense',
              ].includes(c.status)),
        ) &&
        !docs.some(
          (d) =>
            d.id === j.source_id &&
            (d.email_deleted_at || d.email_decision === 'NOT_ACCOUNTING'),
        ) &&
        (!j.attempt_id ||
          (['RESULT_SAVED', 'COMPLETING'].includes(
            String(j.error_code || '').split(':')[1],
          ) &&
            savedOutcome(j.result_json)));
      let stopped = MAIL_STOP_CODES.includes(run.error_code);
      const pending =
        items.some((r) => ['DISCOVERED', 'RETRY'].includes(r.state)) ||
        docs.some((r) => !terminalWork.includes(r.state)) ||
        jobs.some((r) => !terminalJobs.includes(r.state)) ||
        ['RUNNING', 'RETRY'].includes(run.pull_state);
      const sourceProgress = Object.entries(
        items.reduce((out: any, item: any) => {
          const state = item.state === 'RETRY' ? 'DISCOVERED' : item.state;
          out[state] = (out[state] || 0) + Number(item.n || 1);
          return out;
        }, {}),
      ).sort(([a], [b]) => a.localeCompare(b));
      const signature = createHash('sha256')
        .update(
          JSON.stringify([
            run.scan_state,
            run.page_token,
            sourceProgress,
            docs.map((r) => [r.id, r.state]),
            jobs.map((r) => [
              r.id,
              r.state === 'PREPARING'
                ? 'READY'
                : r.state === 'COMPLETING'
                ? 'RESULT_SAVED'
                : r.state,
            ]),
          ]),
        )
        .digest('hex');
      const seed = [...items, ...docs, ...jobs].reduce((latest, row) => {
        const at = instant(row.updated_at);
        return Number.isFinite(at) ? Math.max(latest, at) : latest;
      }, instant(run.started_at));
      let clock =
        stopped && old
          ? { signature: old.signature, lastProgressAt: old.lastProgressAt }
          : mailProgressClock(
              old,
              signature,
              Number.isFinite(seed) ? seed : now,
              now,
            );
      // An intentionally parked run can wait overnight. Give it a fresh
      // inactivity window once admitted; never charge setup time as work.
      if (!stopped && (Number(run.onboarding_hold) || old?.onboardingHold))
        clock.lastProgressAt = new Date(now).toISOString();
      const idleSeconds = Math.max(
        0,
        Math.floor((now - Date.parse(clock.lastProgressAt)) / 1000),
      );
      if (action === 'cancel' && !pending && !stopped)
        throw new ConflictException(
          'הטיפול כבר הסתיים. אין יתרת עבודה לביטול.',
        );
      if (action === 'retry') {
        if (
          !stopped ||
          old?.phase === 'STOPPING' ||
          live({ expires: run.lease_expires_at }) ||
          docs.some(live) ||
          jobs.some(live)
        )
          throw new ConflictException(
            'הטיפול עדיין פעיל או בתהליך עצירה. אפשר לנסות שוב לאחר העצירה.',
          );
        if (run.scan_state !== 'DONE' && run.pull_state === 'PARTIAL') {
          const [account] = await q(
            "SELECT id FROM user_integrations WHERE id=? AND firebase_id=? AND status='ACTIVE' AND remote_disconnect_pending=0 FOR UPDATE",
            [run.integration_id, owner],
          );
          if (!account)
            throw new ConflictException(
              'יש לחבר מחדש את תיבת המייל לפני ניסיון נוסף.',
            );
        }
        let resumed = 0;
        // Restore only the exact paused stage. Unknown paid outcomes are never replayed.
        for (const doc of docs) {
          const stage = String(doc.error_code || '').split(':')[1];
          if (
            doc.state !== 'WORK_BLOCKED' ||
            !resumableWork.includes(stage) ||
            !/^(WAIT_TIMEOUT|USER_STOPPED):/.test(doc.error_code || '')
          )
            continue;
          if (!safeDoc(doc)) continue;
          const changed = await q(
            "UPDATE imported_documents SET email_work_state=?,email_error_code=NULL,email_next_at=NULL,email_attempts=0 WHERE id=? AND firebase_id=? AND email_work_state='WORK_BLOCKED' AND email_error_code=? AND (email_lease_token IS NULL OR email_lease_expires_at<=UTC_TIMESTAMP(3))",
            [stage, doc.id, owner, doc.error_code],
          );
          resumed += Number(changed.affectedRows || 0);
          if (changed.affectedRows) wakeDocuments.push(doc.id);
        }
        for (const job of jobs) {
          const stage = String(job.error_code || '').split(':')[1];
          if (
            job.state !== 'BLOCKED' ||
            !/^(WAIT_TIMEOUT|USER_STOPPED):/.test(job.error_code || '')
          )
            continue;
          if (
            ![
              'READY',
              'UPLOADING',
              'PREPARING',
              'RESULT_SAVED',
              'COMPLETING',
            ].includes(stage) ||
            !safeJob(job)
          )
            continue;
          const resume =
            stage === 'PREPARING'
              ? 'READY'
              : stage === 'COMPLETING'
              ? 'RESULT_SAVED'
              : stage;
          const changed = await q(
            "UPDATE document_processing_jobs SET state=?,error_code=NULL,next_at=NULL,finished_at=NULL,context_json=JSON_SET(COALESCE(context_json,JSON_OBJECT()),'$.taskEpoch',UUID()),attempts=IF(attempt_id IS NULL,0,attempts),completion_attempts=0 WHERE id=? AND owner=? AND state='BLOCKED' AND error_code=? AND (lease_token IS NULL OR lease_expires_at<=UTC_TIMESTAMP(3))",
            [resume, job.id, owner, job.error_code],
          );
          resumed += Number(changed.affectedRows || 0);
          if (changed.affectedRows) wakeJobs.push(job.id);
        }
        const changedItems = await q(
          "UPDATE email_import_items SET state=SUBSTRING_INDEX(error_code,':',-1),error_code=NULL,next_attempt_at=NULL,attempts=0 WHERE run_id=? AND part_path<>'@link-scan' AND part_path NOT LIKE 'link:%' AND state='BLOCKED' AND error_code IN ('WAIT_TIMEOUT:DISCOVERED','WAIT_TIMEOUT:RETRY','USER_STOPPED:DISCOVERED','USER_STOPPED:RETRY')",
          [id],
        );
        resumed += Number(changedItems.affectedRows || 0);
        if (!resumed && run.scan_state === 'DONE')
          throw new ConflictException(
            'אין שלב שניתן לחדש בבטחה. יש לבדוק את המסמכים שדורשים טיפול.',
          );
        await q(
          "UPDATE email_import_runs SET pull_state=IF(scan_state='DONE' AND NOT EXISTS (SELECT 1 FROM email_import_items i WHERE i.run_id=email_import_runs.id AND i.part_path<>'@link-scan' AND i.part_path NOT LIKE 'link:%' AND i.state IN ('DISCOVERED','RETRY')),'COMPLETE','RUNNING'),processing_state='WAITING',error_code=NULL,next_attempt_at=NULL,attempts=0,processing_finished_at=NULL WHERE id=? AND firebase_id=?",
          [id, owner],
        );
        await q(
          "UPDATE user_integrations SET last_sync_status=NULL,last_sync_error=NULL WHERE id=? AND firebase_id=? AND last_sync_error='EMAIL_WAIT_TIMEOUT'",
          [run.integration_id, owner],
        );
        // Store the post-resume signature on the next observation, but start its five-minute budget now.
        clock = {
          signature: 'resume',
          lastProgressAt: new Date(now).toISOString(),
        };
        const activity: MailActivity = {
          phase: 'WAITING',
          lastProgressAt: clock.lastProgressAt,
          idleSeconds: 0,
          canRetry: false,
          canCancel: true,
        };
        await this.save(q, id, { ...clock, ...activity });
        return activity;
      }
      if (action === 'cancel' || (!stopped && pending && idleSeconds >= 300)) {
        const code = action === 'cancel' ? 'USER_STOPPED' : 'WAIT_TIMEOUT';
        await q(
          "UPDATE email_import_runs SET pull_state='PARTIAL',error_code=?,next_attempt_at=NULL WHERE id=? AND firebase_id=?",
          [code, id, owner],
        );
        run.error_code = code;
        stopped = true;
        await q(
          "UPDATE user_integrations u SET last_sync_status='ERROR',last_sync_error='EMAIL_WAIT_TIMEOUT' WHERE u.id=? AND u.firebase_id=? AND u.last_sync_status='RUNNING' AND NOT EXISTS (SELECT 1 FROM email_import_runs r WHERE r.integration_id=u.id AND r.firebase_id=u.firebase_id AND r.pull_state IN ('RUNNING','RETRY'))",
          [run.integration_id, owner],
        );
      }
      if (stopped) {
        // Do not revoke a live lease: let a submitted request settle, then pause its next step.
        await q(
          "UPDATE imported_documents SET email_error_code=CONCAT(?,':',email_work_state),email_work_state='WORK_BLOCKED',email_next_at=NULL WHERE email_run_id=? AND firebase_id=? AND email_work_state IN ('STAGING','MOVE_PENDING','READY','AI_PREPARED','AI_QUEUED','AI_IN_FLIGHT','RESULT_SAVED','ROUTING_PENDING','MOVE_PROCESSED','DELETE_PENDING','DELETE_RETRY') AND (email_lease_token IS NULL OR email_lease_expires_at<=UTC_TIMESTAMP(3))",
          [run.error_code, id, owner],
        );
        await q(
          "UPDATE document_processing_jobs j JOIN imported_documents d ON d.id=CAST(JSON_UNQUOTE(JSON_EXTRACT(j.context_json,'$.importId')) AS UNSIGNED) AND d.firebase_id=j.owner AND d.business_number=j.business SET j.error_code=CONCAT(?,':',j.state),j.state='BLOCKED',j.next_at=NULL WHERE d.email_run_id=? AND d.firebase_id=? AND j.purpose='GMAIL' AND j.state IN ('READY','UPLOADING','PREPARING','RESULT_SAVED','COMPLETING') AND (j.lease_token IS NULL OR j.lease_expires_at<=UTC_TIMESTAMP(3))",
          [run.error_code, id, owner],
        );
        await q(
          "UPDATE email_import_items SET error_code=CONCAT(?,':',state),state='BLOCKED',next_attempt_at=NULL WHERE run_id=? AND part_path<>'@link-scan' AND part_path NOT LIKE 'link:%' AND state IN ('DISCOVERED','RETRY') AND NOT EXISTS (SELECT 1 FROM email_import_runs r WHERE r.id=? AND r.lease_token IS NOT NULL AND r.lease_expires_at>UTC_TIMESTAMP(3))",
          [run.error_code, id, id],
        );
      }
      const active =
        live({ expires: run.lease_expires_at }) ||
        docs.some(live) ||
        jobs.some(live);
      const recoverable =
        docs.some(
          (d) =>
            safeDoc(d) &&
            (resumableWork.includes(String(d.error_code || '').split(':')[1]) ||
              (!terminalWork.includes(d.state) &&
                resumableWork.includes(d.state))),
        ) ||
        items.some(
          (i) =>
            /^(WAIT_TIMEOUT|USER_STOPPED):/.test(i.error_code || '') ||
            ['DISCOVERED', 'RETRY'].includes(i.state),
        ) ||
        jobs.some(
          (j) =>
            /^(WAIT_TIMEOUT|USER_STOPPED):/.test(j.error_code || '') &&
            safeJob(j),
        );
      const activity: MailActivity = {
        phase: stopped
          ? active
            ? 'STOPPING'
            : run.error_code === 'USER_STOPPED'
            ? 'CANCELLED'
            : 'STOPPED'
          : !pending
          ? 'COMPLETE'
          : idleSeconds >= 60
          ? 'DELAYED'
          : active
          ? 'ACTIVE'
          : 'WAITING',
        lastProgressAt: clock.lastProgressAt,
        idleSeconds,
        canRetry: stopped && !active && recoverable,
        canCancel: (pending || stopped) && run.error_code !== 'USER_STOPPED',
      };
      if (stopped && !active)
        await q(
          "UPDATE email_import_runs SET processing_state='ATTENTION',processing_finished_at=COALESCE(processing_finished_at,UTC_TIMESTAMP(3)) WHERE id=? AND firebase_id=?",
          [id, owner],
        );
      await this.save(q, id, { ...clock, ...activity, onboardingHold: !!Number(run.onboarding_hold) });
      return activity;
    });
    // Queue notifications are outside the committing transaction. SQL admission is still authoritative.
    for (const job of wakeJobs) await this.analysisQueue?.dispatch(job);
    for (const document of wakeDocuments)
      void this.store.processingWake?.notify(document, owner);
    return result;
  }
  private save(q: any, id: string, value: any) {
    return q(
      "UPDATE email_import_runs SET summary_json=JSON_SET(COALESCE(summary_json,JSON_OBJECT()),'$.lifecycle',CAST(? AS JSON)) WHERE id=?",
      [
        JSON.stringify({ ...value, lastCheckedAt: new Date().toISOString() }),
        id,
      ],
    );
  }
}
