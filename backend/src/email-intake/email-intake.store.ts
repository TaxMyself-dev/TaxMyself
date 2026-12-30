import { pipelineTimed } from '../email-intake/email-pipeline.telemetry';
import { EMAIL_SCAN_RUN_LIMIT } from './email-pull-capacity';
import { EmailProcessingWake } from './email-processing-wake';
import { EmailWorkFailure } from './email-work-failure';
import {
  emailWorkerScope,
  emailRunClaimScope,
  emailRunScope,
  emailWorkScope,
  emailWorkAdmission,
  sessionAdmission,
} from './email-worker-scope';
import { EmailProviderError } from '../integrations/providers/email-provider.error';
import {
  ConflictException,
  Injectable,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { randomUUID } from 'crypto';
import { appendRunId, readOnboarding, onboardingBlockSql } from '../shared/onboarding-isolation';
const documentSearchAuthorized = sessionAdmission('email_import_runs.firebase_id','email_import_runs.id',true) +
  ' AND (EXISTS (SELECT 1 FROM `user` u WHERE u.firebaseId=email_import_runs.firebase_id AND u.emailDocumentSearchAuthorized=TRUE)' +
  " OR EXISTS (SELECT 1 FROM onboarding_sessions s WHERE s.owner_uid=email_import_runs.firebase_id AND s.state='setup' AND JSON_CONTAINS(s.run_ids,JSON_QUOTE(email_import_runs.id))))";

export class MailboxBusyError extends ConflictException {}

export interface EmailRun {
  id: string;
  firebase_id: string;
  business_number: string;
  integration_id: number;
  sync_type: string;
  pull_state?: string;
  pull_finished_at?: Date | null;
  processing_state?: string;
  error_code?: string | null;
  query_text: string;
  from_date?: string | Date;
  to_date?: string | Date;
  scan_state: string;
  page_token?: string;
  scan_generation: number;
  attempts?: number;
  lease_token?: string;
  started_at: Date;
}
export interface EmailItem {
  id: string;
  run_id: string;
  message_id: string;
  part_path: string;
  state: string;
  filename: string;
  mime_type: string;
  imported_document_id?: number;
  source_metadata_json?: any;
  attempts: number;
}
export interface EmailWork {
  email_error_code?: string;
  email_routing_json?: any;
  source?: string;
  email_policy_version?: string;
  id: number;
  firebase_id: string;
  business_number: string;
  filename: string;
  mime_type: string;
  content_hash: string;
  drive_file_id: string;
  drive_folder_id: string;
  email_work_state: string;
  email_run_id: string;
  email_lease_token: string;
  email_ai_state: string;
  email_ai_attempt_id: string;
  email_result_json: any;
  email_claim_id: number;
  email_upload_tag: string;
  email_attempts: number;
  email_decision: string;
}
@Injectable()
export class EmailIntakeStore implements OnModuleInit {
  readonly workerScope = emailWorkerScope();
  async onModuleInit() {
    if (!this.workerScope) return;
    const [identity] = await this.db.query('SELECT DATABASE() AS db');
    if (identity?.db !== 'keepintax-dev')
      throw new Error('Email worker routing requires keepintax-dev');
    const columns = await this.db.query(
      "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='email_import_runs' AND COLUMN_NAME='worker_scope'",
    );
    if (columns.length !== 1)
      throw new Error(
        'Email worker routing requires the reviewed worker_scope schema',
      );
  }

  constructor(
    readonly db: DataSource,
    @Optional() readonly processingWake?: EmailProcessingWake,
  ) {}
  enabled() {
    return true;
  }
  async query(
    sql: string,
    params: any[] = [],
    manager?: EntityManager,
  ): Promise<any> {
    if (!this.enabled())
      throw new ServiceUnavailableException('Durable Gmail intake disabled');
    try {
      if (manager) return await manager.query(sql, params);
      return await pipelineTimed('DATABASE_ROUND_TRIP', () => this.db.query(sql, params));
    } catch (cause) {
      throw new ServiceUnavailableException(
        'Durable Gmail storage unavailable', {cause},
      );
    }
  }
  async transaction<T>(fn: (m: EntityManager) => Promise<T>): Promise<T> {
    if (!this.enabled())
      throw new ServiceUnavailableException('Durable Gmail intake disabled');
    return this.db.transaction(fn);
  }
  async createRun(input: {
    requireNew?: boolean;
    onboardingKey?: string;
    owner: string;
    business: string;
    integrationId: number;
    query: string;
    type: string;
    from?: string;
    to?: string;
  }) {
    return this.transaction(async (m) => {
      // Lock the stable connection row so simultaneous initial/manual requests cannot overlap.
      const account = (
        await this.query(
          `SELECT id,firebase_id,status,${onboardingBlockSql('user_integrations.firebase_id')} AS isolated FROM user_integrations WHERE id=? AND firebase_id=? FOR UPDATE`,
          [input.integrationId, input.owner],
          m,
        )
      )[0];
      if (!account || account.status !== 'ACTIVE')
        throw new ServiceUnavailableException('Mailbox unavailable');
      if (Number(account.isolated) && !input.onboardingKey)
        throw new ConflictException('יש להשלים את ההצטרפות לפני משיכה נוספת.');
      if (input.onboardingKey) {
        const session = await readOnboarding(m,input.owner,true);
        if (!session || session.key !== input.onboardingKey ||
            !['setup','running'].includes(session.state) ||
            (session.workerScope ?? null) !== this.workerScope ||
            (session.state === 'running' && !session.expectedMailboxes.includes(input.integrationId)))
          throw new ConflictException('Onboarding changed');
        if (session.runIds.length) {
          const [prior] = await this.query(
            'SELECT id FROM email_import_runs WHERE firebase_id=? AND integration_id=? AND id IN (?)',
            [input.owner,input.integrationId,session.runIds],m);
          if (prior) return prior.id;
        }
      }
      const active = await this.query(
        'SELECT id' +
          (this.workerScope ? ',worker_scope' : '') +
          ",query_text FROM email_import_runs WHERE integration_id=? AND firebase_id=? AND pull_state IN ('RUNNING','RETRY','DIAGNOSTIC')" +
          // Old work is parked at the lease boundary. Never adopt its events
          // even when a previous owner-scoped pull used the very same query.
          (input.onboardingKey ? " AND (pull_state='DIAGNOSTIC' OR lease_expires_at>UTC_TIMESTAMP(3))" : '') +
          ' LIMIT 1',
        [input.integrationId, input.owner],
        m,
      );
      if (active.length) {
        const [diagnostic] = await this.query("SELECT id FROM email_import_runs WHERE id=? AND pull_state='DIAGNOSTIC'", [active[0].id], m);
        if (diagnostic) throw new ConflictException('Mailbox has a staged run; continue or cancel it first');
        if (this.workerScope && active[0].worker_scope !== this.workerScope)
          throw new ConflictException(
            'Mailbox work belongs to another worker scope',
          );
        // The onboarding coverage check ran before this transaction acquired the lock.
        if (input.requireNew) throw new MailboxBusyError('Mailbox changed during onboarding');
        if (input.type === 'MANUAL' && active[0].query_text !== input.query) {
          throw new ConflictException('כבר מתבצעת משיכה מתיבה זו בטווח אחר. לאחר שתסתיים, אפשר לבקש שוב את הטווח שבחרתם.');
        }
        return active[0].id;
      }
      if (input.requireNew || ['INITIAL','NIGHTLY'].includes(input.type)) {
        const previous = await this.query('SELECT error_code FROM email_import_runs WHERE integration_id=? AND firebase_id=? ORDER BY started_at DESC,id DESC LIMIT 1',[input.integrationId,input.owner],m);
        if (['WAIT_TIMEOUT','USER_STOPPED'].includes(previous?.[0]?.error_code))
          throw new ConflictException('הטיפול הקודם נעצר. אפשר לחדש אותו ידנית בהגדרות המייל.');
      }
      const id = randomUUID();
      await this.query(
        'INSERT INTO email_import_runs (id,firebase_id,business_number,integration_id,sync_type,query_text,from_date,to_date' +
          (this.workerScope ? ',worker_scope' : '') +
          ') VALUES (?,?,?,?,?,?,?,?' +
          (this.workerScope ? ',?' : '') +
          ')',
        [
          id,
          input.owner,
          input.business,
          input.integrationId,
          input.type,
          input.query,
          input.from || null,
          input.to || null,
          ...(this.workerScope ? [this.workerScope] : []),
        ],
        m,
      );
      if (input.onboardingKey && !await appendRunId(m,input.owner,input.onboardingKey,id))
        throw new ConflictException('Onboarding changed');
      if (input.onboardingKey && input.type === 'INITIAL')
        await this.query("UPDATE user_integrations SET last_sync_status='RUNNING',last_sync_started_at=UTC_TIMESTAMP(3),last_sync_error=NULL WHERE id=? AND firebase_id=?",
          [input.integrationId,input.owner],m);
      return id;
    });
  }
  async runs(owner?: string, onboardingMailbox?: number): Promise<EmailRun[]> {
    if (!this.enabled()) return [];
    const scope = owner ? emailRunScope(this.workerScope) : emailRunClaimScope(this.workerScope);
    // A middle interval can leave two gaps. Include the earlier successful
    // ranges when re-evaluating after the first gap, without changing status feeds.
    const coverage = onboardingMailbox == null ? '' : `AND r.integration_id=?`;
    const recent = onboardingMailbox == null ? '' :
      "(r.sync_type='MANUAL' AND r.pull_state='COMPLETE' AND r.pull_finished_at >= UTC_TIMESTAMP(3) - INTERVAL 5 MINUTE) OR";
    return this.query(
      owner
        ? `SELECT r.* FROM email_import_runs r WHERE r.pull_state NOT LIKE 'DIAGNOSTIC%' AND r.firebase_id=?${emailRunScope(this.workerScope,'r.worker_scope').sql} ${coverage} AND (
          ${recent} r.pull_state IN ('RUNNING','RETRY') OR r.processing_state='RUNNING' OR r.error_code='WAIT_TIMEOUT' OR
          r.id=(SELECT latest.id FROM email_import_runs latest
            WHERE latest.firebase_id=r.firebase_id AND latest.integration_id=r.integration_id${emailRunScope(this.workerScope,'latest.worker_scope').sql}
            ORDER BY latest.started_at DESC,latest.id DESC LIMIT 1)
        ) ORDER BY r.started_at DESC,r.id DESC`
        : "SELECT * FROM email_import_runs WHERE (pull_state IN ('RUNNING','RETRY') OR (pull_state='COMPLETE' AND sync_type<>'MANUAL' AND integration_finalized_at IS NULL)) AND (error_code IS NULL OR error_code NOT IN ('WAIT_TIMEOUT','USER_STOPPED')) AND (next_attempt_at IS NULL OR next_attempt_at<=UTC_TIMESTAMP(3)) AND (lease_token IS NULL OR lease_expires_at<UTC_TIMESTAMP(3))" + documentSearchAuthorized + scope.sql + ' ORDER BY started_at,id LIMIT ' + EMAIL_SCAN_RUN_LIMIT,
      owner ? [owner,...scope.params,...(onboardingMailbox == null ? [] : [onboardingMailbox]),...scope.params] : scope.params,
    );
  }
  async leaseRun(id: string) {
    const scope = emailRunClaimScope(this.workerScope);
    const token = randomUUID();
    const result = await this.query(
      "UPDATE email_import_runs SET lease_token=?,lease_expires_at=DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 2 MINUTE) WHERE id=? AND (pull_state IN ('RUNNING','RETRY') OR (pull_state='COMPLETE' AND sync_type<>'MANUAL' AND integration_finalized_at IS NULL)) AND (error_code IS NULL OR error_code NOT IN ('WAIT_TIMEOUT','USER_STOPPED')) AND (lease_token IS NULL OR lease_expires_at<UTC_TIMESTAMP(3))" +
        documentSearchAuthorized + scope.sql,
      [token, id, ...scope.params],
    );
    return result.affectedRows === 1 ? token : null;
  }
  async fencedRun(run: EmailRun, token: string, m?: EntityManager) {
    const scope = emailRunScope(this.workerScope);
    const row = (
      await this.query(
        'SELECT * FROM email_import_runs WHERE id=? AND firebase_id=? AND business_number=?' +
          scope.sql +
          ' FOR UPDATE',
        [run.id, run.firebase_id, run.business_number, ...scope.params],
        m,
      )
    )[0];
    if (!row || row.lease_token !== token || ['WAIT_TIMEOUT','USER_STOPPED'].includes(row.error_code))
      throw new ServiceUnavailableException('Gmail run lease changed');
    return row;
  }
  // Priority rows never advance the authoritative cursor. The existing
  // run/message/path unique key also handles replay after a worker restart.
  async seedMessages(run: EmailRun, token: string, ids: string[]) {
    await this.transaction(async m => {
      const current = await this.fencedRun(run, token, m);
      if (current.scan_state !== 'READY' || current.page_token) return;
      await this.insertMessages(run, m, ids);
    });
  }

  private async insertMessages(run: EmailRun, m: EntityManager, ids: string[]) {
    const distinct = [...new Set(ids)];
    for (let offset = 0; offset < distinct.length; offset += 100) {
      const chunk = distinct.slice(offset, offset + 100);
      await this.query(
        'INSERT IGNORE INTO email_import_items (id,run_id,message_id,part_path) VALUES ' +
          chunk.map(() => "(?,?,?,'@message')").join(','),
        chunk.flatMap(id => [randomUUID(), run.id, id]), m,
      );
    }
  }

  async savePage(run: EmailRun, token: string, ids: string[], next?: string) {
    await this.transaction(async (m) => {
      const current = await this.fencedRun(run, token, m);
      const seen =
        typeof current.page_history_json === 'string'
          ? JSON.parse(current.page_history_json)
          : current.page_history_json || [];
      if (next && seen.includes(next)) throw new EmailProviderError('CONTRACT');
      if (next) seen.push(next);
      await this.insertMessages(run, m, ids);
      await this.query(
        'UPDATE email_import_runs SET page_token=?,scan_state=?,page_history_json=? WHERE id=? AND lease_token=?',
        [
          next || null,
          next ? 'PAGING' : 'DONE',
          JSON.stringify(seen),
          run.id,
          token,
        ],
        m,
      );
    });
  }
  async canScanLinks(runId: string): Promise<boolean> {
    const [row] = await this.query(
      `SELECT 1 AS ready FROM email_import_runs r WHERE r.id=? AND r.scan_state='DONE'
        AND NOT EXISTS (SELECT 1 FROM email_import_items i WHERE i.run_id=r.id
          AND i.state IN ('DISCOVERED','RETRY') AND i.part_path<>'@link-scan' AND i.part_path NOT LIKE 'link:%')`,
      [runId],
    );
    return Number(row?.ready) === 1;
  }
  async items(runId: string, kind: 'message' | 'link-scan' | 'part', limit = 2, lane?: 'attachment' | 'link', newestMessages = false): Promise<EmailItem[]> {
    const path = kind === 'message' ? "part_path='@message'"
      : kind === 'link-scan' ? "part_path='@link-scan'"
      : lane === 'link' ? "part_path LIKE 'link:%'"
      : lane === 'attachment' ? "part_path NOT IN ('@message','@link-scan') AND part_path NOT LIKE 'link:%'"
      : "part_path NOT IN ('@message','@link-scan')";
    const order = kind === 'message' && newestMessages ? 'created_at DESC,id DESC' : 'created_at,id';
    const linkOrder = kind === 'part' && lane !== 'attachment'
      ? "(JSON_EXTRACT(source_metadata_json,'$.linkDeferred') IS NOT NULL)," : '';
    const deferLinks = kind === 'part' && lane === 'link'
      ? "AND (JSON_EXTRACT(source_metadata_json,'$.linkDeferred') IS NULL OR NOT EXISTS (SELECT 1 FROM email_import_items pending WHERE pending.run_id=email_import_items.run_id AND pending.part_path='@link-scan' AND pending.state IN ('DISCOVERED','RETRY')))" : '';
    return this.query(
      `SELECT * FROM email_import_items WHERE run_id=? AND ${path}
        AND state IN ('DISCOVERED','RETRY') AND (next_attempt_at IS NULL OR next_attempt_at<=UTC_TIMESTAMP(3)) ${deferLinks}
        ORDER BY ${linkOrder}${order} LIMIT ?`,
      [runId, Math.min(20, Math.max(1, limit))],
    );
  }
  async recordParts(
    run: EmailRun,
    token: string,
    message: EmailItem,
    parts: Array<{
      path: string;
      filename: string;
      mimeType: string;
      skip?: string;
      metadata?: Record<string, any>;
    }>,
    queueLinkScan = false,
  ) {
    await this.transaction(async (m) => {
      await this.fencedRun(run, token, m);
      for (const part of parts) {
        if(part.path.startsWith('link:')){
          // A new date-window run must not repeat paid/ambiguous attempts for the same source.
          const previous=await this.query("SELECT i.id FROM email_import_items i JOIN email_import_runs r ON r.id=i.run_id WHERE r.firebase_id=? AND r.integration_id=? AND i.message_id=? AND i.part_path=? AND i.state<>'FILTERED' AND i.run_id<>? LIMIT 1",[run.firebase_id,run.integration_id,message.message_id,part.path,run.id],m);
          if(previous.length)continue;
        }
        const known = part.skip
          ? []
          : await this.query(
              "SELECT i.imported_document_id FROM email_import_items i JOIN email_import_runs r ON r.id=i.run_id JOIN imported_documents d ON d.id=i.imported_document_id WHERE r.firebase_id=? AND d.firebase_id=r.firebase_id AND r.integration_id=? AND i.message_id=? AND i.part_path=? AND i.state IN ('IMPORTED','DUPLICATE') AND d.email_work_state<>'STAGING' ORDER BY i.created_at DESC LIMIT 1",
              [
                run.firebase_id,
                run.integration_id,
                message.message_id,
                part.path,
              ],
              m,
            );
        await this.query(
          'INSERT IGNORE INTO email_import_items (id,run_id,message_id,part_path,state,filename,mime_type,error_code,imported_document_id,source_metadata_json) VALUES (?,?,?,?,?,?,?,?,?,?)',
          [
            randomUUID(),
            run.id,
            message.message_id,
            part.path,
            part.skip ? 'FILTERED' : known[0] ? 'DUPLICATE' : 'DISCOVERED',
            part.filename,
            part.mimeType,
            part.skip || null,
            known[0]?.imported_document_id || null,
            JSON.stringify(part.metadata || {}),
          ],
          m,
        );
      }
      if (queueLinkScan) {
        await this.query(
          "INSERT IGNORE INTO email_import_items (id,run_id,message_id,part_path) VALUES (?,?,?,'@link-scan')",
          [randomUUID(), run.id, message.message_id],
          m,
        );
      }
      await this.query(
        "UPDATE email_import_items SET state='SCANNED',error_code=NULL WHERE id=? AND run_id=?",
        [message.id, run.id],
        m,
      );
    });
  }
  async finishItem(
    run: EmailRun,
    token: string,
    item: EmailItem,
    state: string,
    importId?: number,
    error?: string,
    overlapPreparation = false,
  ) {
    await this.transaction(async (m) => {
      await this.fencedRun(run, token, m);
      await this.query(
        'UPDATE email_import_items SET state=?,imported_document_id=?,error_code=? WHERE id=? AND run_id=?',
        [state, importId || null, error || null, item.id, run.id],
        m,
      );
    });
    if (importId && ['IMPORTED', 'DUPLICATE'].includes(state))
      await this.processingWake?.notify(importId, run.firebase_id, overlapPreparation);
  }
  async beginLink(run:EmailRun,token:string,item:EmailItem){
    return this.transaction(async m=>{
      await this.fencedRun(run,token,m);
      const result=await this.query("UPDATE email_import_items SET state='BLOCKED',error_code='LINK_ATTEMPT_INTERRUPTED',attempts=attempts+1 WHERE id=? AND run_id=? AND state IN ('DISCOVERED','RETRY') AND part_path LIKE 'link:%'",[item.id,run.id],m);
      return result.affectedRows===1;
    });
  }
  async withLinkLock<T>(id:string,operation:()=>Promise<T>):Promise<T|null>{
    const runner=this.db.createQueryRunner();let held=false;await runner.connect();
    try{
      held=Number((await runner.query('SELECT GET_LOCK(?,0) AS acquired',['email-link-'+id]))[0]?.acquired)===1;
      return held?await operation():null;
    }finally{try{if(held)await runner.query('SELECT RELEASE_LOCK(?)',['email-link-'+id]);}finally{await runner.release();}}
  }
  async linkTelemetry(run:EmailRun,token:string,item:EmailItem,metrics:unknown){
    await this.transaction(async m=>{
      await this.fencedRun(run,token,m);
      await this.query("UPDATE email_import_items SET source_metadata_json=JSON_SET(COALESCE(source_metadata_json,JSON_OBJECT()),'$.linkDownloadMetrics',JSON_MERGE_PATCH(COALESCE(JSON_EXTRACT(source_metadata_json,'$.linkDownloadMetrics'),JSON_OBJECT()),CAST(? AS JSON))) WHERE id=? AND run_id=?",[JSON.stringify(metrics),item.id,run.id],m);
    });
  }
  async retryItem(
    run: EmailRun,
    token: string,
    item: EmailItem,
    code: string,
    workId?: number,
  ) {
    await this.transaction(async (m) => {
      await this.fencedRun(run, token, m);
      if (Number.isSafeInteger(workId) && workId > 0) {
        await this.query(
          'UPDATE email_import_items SET imported_document_id=? WHERE id=? AND run_id=?',
          [workId, item.id, run.id],
          m,
        );
        await this.query(
          "UPDATE imported_documents SET email_work_state='WORK_BLOCKED',email_error_code='STORAGE_RETRY_EXHAUSTED' WHERE id=? AND firebase_id=? AND business_number=? AND email_work_state='STAGING' AND EXISTS (SELECT 1 FROM email_import_items WHERE id=? AND run_id=? AND attempts>=4)",
          [workId, run.firebase_id, run.business_number, item.id, run.id],
          m,
        );
      }
      await this.query(
        "UPDATE email_import_items SET state=IF(attempts>=4,'BLOCKED','RETRY'),attempts=attempts+1,error_code=?,next_attempt_at=DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 1 MINUTE) WHERE id=? AND run_id=?",
        [code, item.id, run.id],
        m,
      );
    });
  }
  async work(
    id: number,
    owner?: string,
    business?: string,
    m?: EntityManager,
  ): Promise<EmailWork> {
    const rows = await this.query(
      'SELECT * FROM imported_documents WHERE id=?' +
        (owner ? ' AND firebase_id=? AND business_number=?' : '') +
        (m ? ' FOR UPDATE' : ''),
      owner ? [id, owner, business] : [id],
      m,
    );
    return rows[0];
  }
  async dueWork(id?: number, owner?: string): Promise<EmailWork[]> {
    if (!this.enabled()) return [];
    const scope = emailWorkScope(this.workerScope);
    return this.query(
      "SELECT * FROM imported_documents WHERE source='GMAIL' AND email_work_state IN ('MOVE_PENDING','READY','AI_PREPARED','AI_IN_FLIGHT','RESULT_SAVED','ROUTING_PENDING','MOVE_PROCESSED','DELETE_PENDING','DELETE_RETRY') AND (email_next_at IS NULL OR email_next_at<=UTC_TIMESTAMP(3)) AND (email_lease_token IS NULL OR email_lease_expires_at<UTC_TIMESTAMP(3)) " +
        scope.sql + emailWorkAdmission() +
        (id === undefined ? '' : ' AND id=? AND firebase_id=?') +
        ' ORDER BY id LIMIT 20',
      [...scope.params, ...(id === undefined ? [] : [id, owner])],
    );
  }
  async claimWork(work: EmailWork) {
    const scope = emailWorkScope(this.workerScope);
    const token = randomUUID();
    const r = await this.query(
      'UPDATE imported_documents SET email_lease_token=?,email_lease_expires_at=DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 3 MINUTE) WHERE id=? AND firebase_id=? AND business_number=? AND email_work_state=? AND (email_next_at IS NULL OR email_next_at<=UTC_TIMESTAMP(3)) AND (email_lease_token IS NULL OR email_lease_expires_at<UTC_TIMESTAMP(3))' +
        scope.sql + emailWorkAdmission('imported_documents',work.email_work_state === 'STAGING'),
      [
        token,
        work.id,
        work.firebase_id,
        work.business_number,
        work.email_work_state,
        ...scope.params,
      ],
    );
    return r.affectedRows === 1 ? token : null;
  }
  async recordWorkFailure(work:EmailWork,token:string,failure:EmailWorkFailure){
    const history="COALESCE(JSON_EXTRACT(i.source_metadata_json,'$.processingFailureHistory'),JSON_ARRAY())";
    const bounded="IF(JSON_LENGTH("+history+")>=5,JSON_REMOVE("+history+",'$[0]'),"+history+")";
    const serialized=JSON.stringify(failure);
    const result=await this.query("UPDATE email_import_items i JOIN email_import_runs r ON r.id=i.run_id JOIN imported_documents d ON d.id=i.imported_document_id AND d.firebase_id=r.firebase_id SET i.source_metadata_json=JSON_SET(COALESCE(i.source_metadata_json,JSON_OBJECT()),'$.processingFailure',CAST(? AS JSON),'$.processingFailureHistory',JSON_ARRAY_APPEND("+bounded+",'$',CAST(? AS JSON))) WHERE d.id=? AND d.firebase_id=? AND d.business_number=? AND d.email_lease_token=?",[serialized,serialized,work.id,work.firebase_id,work.business_number,token]);
    if(!Number.isFinite(Number(result?.affectedRows))||Number(result.affectedRows)<1)throw Object.assign(new Error('Diagnostic source or lease missing'),{code:'WORK_DIAGNOSTIC_NOT_SAVED'});
  }
  async updateWork(
    work: EmailWork,
    token: string,
    changes: Record<string, any>,
  ) {
    const allowed = [
      'email_routing_json',
      'email_work_state',
      'email_ai_state',
      'email_ai_attempt_id',
      'email_result_json',
      'email_claim_id',
      'email_decision',
      'email_policy_version',
      'email_error_code',
      'email_next_at',
      'email_attempts',
      'email_deleted_at',
      'drive_file_id',
      'drive_file_name',
      'drive_folder_id',
      'email_lease_token',
      'email_lease_expires_at',
    ];
    if (Object.keys(changes).some((k) => !allowed.includes(k)))
      throw new Error('Invalid work field');
    const result = await this.query(
      'UPDATE imported_documents SET ' +
        Object.keys(changes)
          .map((k) => k + '=?')
          .join(',') +
        ' WHERE id=? AND firebase_id=? AND business_number=? AND email_lease_token=?',
      [
        ...Object.values(changes),
        work.id,
        work.firebase_id,
        work.business_number,
        token,
      ],
    );
    if (result.affectedRows !== 1)
      throw new ServiceUnavailableException('Gmail work lease changed');
    Object.assign(work, changes);
  }
  async managedFileIds(ids: string[]): Promise<Set<string>> {
    if (!this.enabled() || !ids.length) return new Set();
    const rows = await this.query(
      'SELECT drive_file_id FROM imported_documents WHERE drive_file_id IN (' +
        ids.map(() => '?').join(',') +
        ") AND email_work_state<>'LEGACY'",
      ids,
    );
    return new Set(rows.map((r) => r.drive_file_id));
  }
  async assertRetained(fileId: string, manager?: EntityManager) {
    if (!this.enabled() || !fileId) return;
    const rows = await this.query(
      'SELECT email_work_state,email_decision FROM imported_documents WHERE drive_file_id=? OR email_claim_id IN (SELECT id FROM extracted_document WHERE drive_file_id=?)' +
        (manager ? ' FOR UPDATE' : ''),
      [fileId, fileId],
      manager,
    );
    if (
      rows.some(
        (row) =>
          row.email_decision === 'NOT_ACCOUNTING' ||
          [
            'DELETE_PENDING',
            'DELETE_RETRY',
            'DELETE_UNCONFIRMED',
            'DELETED',
          ].includes(row.email_work_state),
      )
    )
      throw new ServiceUnavailableException(
        'Document is not available for accounting linkage',
      );
  }
  async decorateArchive(
    owner: string,
    business: string,
    items: any[],
    canManage: boolean,
  ) {
    if (!this.enabled()) return items;
    const work = await this.dispositions(owner, business);
    const hidden = new Set(
      work
        .filter(
          (row) =>
            row.email_decision === 'NOT_ACCOUNTING' ||
            ['DELETED','REPLACED'].includes(row.email_work_state),
        )
        .map((row) => row.drive_file_id)
        .filter(Boolean),
    );
    const hiddenClaims = new Set(
      work
        .filter(
          (row) =>
            row.email_decision === 'NOT_ACCOUNTING' ||
            ['DELETED','REPLACED'].includes(row.email_work_state),
        )
        .map((row) => row.email_claim_id)
        .filter(Boolean),
    );
    const result = items.filter(
      (item) =>
        !hidden.has(item.driveFileId) &&
        !(item.itemType === 'DOCUMENT' && hiddenClaims.has(item.id)),
    );
    const sourceRows=work.length?await this.query("SELECT i.id,i.imported_document_id,i.part_path FROM email_import_items i JOIN email_import_runs r ON r.id=i.run_id WHERE r.firebase_id=? AND i.imported_document_id IN ("+work.map(()=>'?').join(',')+") ORDER BY i.created_at",[owner,...work.map(w=>w.id)]):[];
    for (const item of result) {
      const row=work.find(w=>w.drive_file_id===item.driveFileId && (w.email_work_state==='WORK_BLOCKED' || ['USER_RETRY','WORK_RETRY'].includes(w.email_error_code)));
      if(row) { item.status='ERROR'; item.sourceItemId=sourceRows.find(s=>s.imported_document_id===row.id)?.id; item.canRetryProcessing=canManage && row.email_work_state==='WORK_BLOCKED'; item.processingBlocked=row.email_work_state==='WORK_BLOCKED'; item.analysisActive=!item.processingBlocked; item.manualReviewRequired=canManage && item.processingBlocked; item.canResolve=canManage && item.processingBlocked; item.processingIssue='ANALYSIS_FAILED'; }
    }
    for (const row of work) {
      if (
        ['PASSWORD_REQUIRED', 'REPLACED', 'DELETED'].includes(
          row.email_work_state,
        ) ||
        row.email_decision === 'NOT_ACCOUNTING' ||
        !row.drive_file_id ||
        result.some((item) => item.driveFileId === row.drive_file_id)
      )
        continue;
      result.push({
        id: -(2 ** 39 + row.id),
        itemType: 'DOCUMENT',
        documentType: null,
        documentKind: null,
        name: row.filename,
        documentDate: null,
        uploadDate: row.created_at,
        source: 'EMAIL',
        canRetryProcessing: canManage && row.email_work_state === 'WORK_BLOCKED',
        processingBlocked: row.email_work_state === 'WORK_BLOCKED',
        analysisActive: !['WORK_BLOCKED','BLOCKED_INVALID','BLOCKED_LIMIT','AWAITING_APPROVAL'].includes(row.email_work_state),
        status: row.email_work_state === 'WORK_BLOCKED' || row.email_work_state.startsWith('BLOCKED_') || ['USER_RETRY','WORK_RETRY'].includes(row.email_error_code)
          ? 'ERROR'
          : 'PENDING',
        sourceItemId: sourceRows.find(s=>s.imported_document_id===row.id)?.id,
        processingIssue: row.email_work_state==='BLOCKED_LIMIT'?'LIMIT_EXCEEDED':row.email_work_state==='BLOCKED_INVALID'?'INVALID_FILE':'ANALYSIS_FAILED',
        manualReviewRequired: canManage && ['WORK_BLOCKED','BLOCKED_LIMIT'].includes(row.email_work_state),
        canResolve: canManage && ['WORK_BLOCKED','BLOCKED_LIMIT'].includes(row.email_work_state),
        canReclassify: false,
        canManageExpenses: canManage,
        driveFileId: row.drive_file_id,
        rejectionReason: null,
        vatReportPeriod: null,
        annualReportingYear: null,
      });
    }
    return result;
  }
  async archiveSources(owner:string){
    return this.query("SELECT i.*,r.integration_id FROM email_import_items i JOIN email_import_runs r ON r.id=i.run_id WHERE r.firebase_id=? AND i.part_path<>'@message' AND i.part_path<>'@link-scan' AND i.state='BLOCKED' AND i.imported_document_id IS NULL AND r.scan_state='DONE' AND r.pull_state IN ('COMPLETE','PARTIAL') AND (r.processing_finished_at IS NOT NULL OR r.processing_state IN ('COMPLETE','ATTENTION') OR (NOT EXISTS (SELECT 1 FROM imported_documents pending WHERE pending.firebase_id=r.firebase_id AND pending.email_run_id=r.id AND pending.email_work_state NOT IN ('AWAITING_APPROVAL','PASSWORD_REQUIRED','DELETED','DELETE_BLOCKED','DELETE_UNCONFIRMED','BLOCKED_INVALID','BLOCKED_LIMIT','WORK_BLOCKED','LEGACY','REPLACED')) AND NOT EXISTS (SELECT 1 FROM email_import_items waiting WHERE waiting.run_id=r.id AND waiting.state IN ('DISCOVERED','RETRY')))) ORDER BY i.created_at,i.id",[owner]);
  }
  async completedArchive(owner:string,business:string,items:any[]) {
    // Publication barrier belongs to the source run, not to an individual file.
    const work=await this.query("SELECT d.id,d.drive_file_id,d.email_claim_id,d.email_work_state,r.id AS run_id,r.scan_state,r.pull_state,r.processing_state,r.processing_finished_at,(NOT EXISTS (SELECT 1 FROM imported_documents pending WHERE pending.firebase_id=r.firebase_id AND pending.email_run_id=r.id AND pending.email_work_state NOT IN ('AWAITING_APPROVAL','PASSWORD_REQUIRED','DELETED','DELETE_BLOCKED','DELETE_UNCONFIRMED','BLOCKED_INVALID','BLOCKED_LIMIT','WORK_BLOCKED','LEGACY','REPLACED')) AND NOT EXISTS (SELECT 1 FROM email_import_items waiting WHERE waiting.run_id=r.id AND waiting.state IN ('DISCOVERED','RETRY'))) AS run_work_finished FROM imported_documents d JOIN email_import_runs r ON r.id=d.email_run_id AND r.firebase_id=d.firebase_id WHERE d.firebase_id=? AND d.business_number=?",[owner,business]);
    const hidden=work.filter(r=>r.email_work_state==='REPLACED'||r.scan_state!=='DONE'||!['COMPLETE','PARTIAL'].includes(r.pull_state)||(!r.processing_finished_at&&!['COMPLETE','ATTENTION'].includes(r.processing_state)&&Number(r.run_work_finished)!==1));
    return items.filter(item=>!hidden.some(r=>(r.drive_file_id&&(item.driveFileId===r.drive_file_id||item.originalDriveFileId===r.drive_file_id))||(r.email_claim_id&&item.itemType==='DOCUMENT'&&item.id===r.email_claim_id)));
  }
  async dispositions(owner: string, business: string) {
    if (!this.enabled()) return [];
    return this.query(
      "SELECT * FROM imported_documents WHERE firebase_id=? AND business_number=? AND email_work_state<>'LEGACY'",
      [owner, business],
    );
  }
  async summary(run: EmailRun) {
    const parts = await this.query(
      "SELECT state,error_code,CASE WHEN part_path='@link-scan' THEN 'link-scan' WHEN part_path LIKE 'link:%' THEN 'link' ELSE 'attachment' END AS scope,COUNT(*) AS count FROM email_import_items WHERE run_id=? AND part_path<>'@message' GROUP BY state,error_code,scope",
      [run.id],
    );
    const sources = parts.filter(row => row.scope !== 'link-scan');
    const linkScans = parts.filter(row => row.scope === 'link-scan');
    const messages = await this.query(
      "SELECT state,error_code,COUNT(*) AS count FROM email_import_items WHERE run_id=? AND part_path='@message' GROUP BY state,error_code",
      [run.id],
    );
    const work = await this.query(
      "SELECT d.email_work_state AS state,COUNT(DISTINCT d.id) AS count FROM imported_documents d LEFT JOIN email_import_items i ON i.imported_document_id=d.id WHERE (d.email_run_id=? OR i.run_id=?) AND d.email_work_state<>'REPLACED' AND NOT EXISTS (SELECT 1 FROM onboarding_sessions os WHERE os.owner_uid=d.firebase_id AND os.state IN ('setup','running') AND JSON_CONTAINS(os.run_ids,JSON_QUOTE(?)) AND NOT COALESCE(JSON_CONTAINS(os.run_ids,JSON_QUOTE(d.email_run_id)),0)) GROUP BY d.email_work_state",
      [run.id, run.id, run.id],
    );
    const totals = (rows: any[]) => rows.reduce((out: Record<string,number>, row) => {
      out[row.state] = (out[row.state] || 0) + Number(row.count); return out;
    }, {});
    return {
      issues: [...sources, ...[...messages, ...linkScans].map(row => ({...row, scope:'message'}))]
        .filter(row => ['BLOCKED','RETRY'].includes(row.state))
        .map(row => ({scope:row.scope, state:row.state, code:row.error_code || null, count:Number(row.count)})),
      sourceCounts: { links: parts.filter(row=>row.scope==='link').reduce((sum,row)=>sum+Number(row.count),0),
        attachments: parts.filter(row=>row.scope==='attachment').reduce((sum,row)=>sum+Number(row.count),0) },
      pendingSources: { links: parts.filter(row => row.scope === 'link' && ['DISCOVERED','RETRY'].includes(row.state)).reduce((sum,row)=>sum+Number(row.count),0),
        attachments: parts.filter(row => row.scope === 'attachment' && ['DISCOVERED','RETRY'].includes(row.state)).reduce((sum,row)=>sum+Number(row.count),0) },
      messages: totals(messages),
      attachments: totals(sources),
      linkScans: totals(linkScans),
      documents: Object.fromEntries(
        work.map((r) => [r.state, Number(r.count)]),
      ),
    };
  }
  async refreshRun(run: EmailRun, scannerToken?: string) {
    const summary = await this.summary(run);
    const pending =
      (summary.messages.DISCOVERED || 0) +
      (summary.messages.RETRY || 0) +
      (summary.attachments.DISCOVERED || 0) +
      (summary.attachments.RETRY || 0) -
      (summary.pendingSources?.links || 0);
    const blocked =
      (summary.messages.BLOCKED || 0) + (summary.linkScans?.BLOCKED || 0);
    const processing = Object.entries(summary.documents).some(
      ([state, count]) =>
        count > 0 &&
        ![
          'AWAITING_APPROVAL',
          'PASSWORD_REQUIRED',
          'DELETED',
          'DELETE_BLOCKED',
          'DELETE_UNCONFIRMED',
          'BLOCKED_INVALID',
          'BLOCKED_LIMIT',
          'WORK_BLOCKED',
          'LEGACY',
        ].includes(state),
    );
    const attention =
      blocked > 0 || (summary.attachments.BLOCKED || 0) > 0 ||
      [
        'DELETE_BLOCKED',
        'DELETE_UNCONFIRMED',
        'BLOCKED_INVALID',
        'BLOCKED_LIMIT',
        'WORK_BLOCKED',
      ].some((state) => summary.documents[state] > 0);
    const current = (
      await this.query('SELECT scan_state,pull_state,error_code FROM email_import_runs WHERE id=?', [
        run.id,
      ])
    )[0];
    // Status reads must not restart a terminal provider failure or an owner cancellation.
    const stopped = current.pull_state === 'PARTIAL' && !!current.error_code;
    const pull = stopped ? 'PARTIAL' :
      current.scan_state === 'DONE' && !pending
        ? blocked
          ? 'PARTIAL'
          : 'COMPLETE'
        : 'RUNNING';
    await this.query(
      "UPDATE email_import_runs SET summary_json=JSON_MERGE_PATCH(CAST(? AS JSON),JSON_OBJECT('lifecycle',JSON_EXTRACT(summary_json,'$.lifecycle'))),pull_state=IF(pull_state='PARTIAL' AND error_code IS NOT NULL,pull_state,?),processing_state=?,pull_finished_at=IF(?='COMPLETE',COALESCE(pull_finished_at,UTC_TIMESTAMP(3)),pull_finished_at),processing_finished_at=IF(? IN ('COMPLETE','PARTIAL') AND ? IN ('COMPLETE','ATTENTION'),COALESCE(processing_finished_at,UTC_TIMESTAMP(3)),processing_finished_at) WHERE id=? AND (pull_state<>'PARTIAL' OR ?='PARTIAL') AND (? IN ('COMPLETE','PARTIAL') OR pull_state<>'COMPLETE') AND (? NOT IN ('COMPLETE','PARTIAL') OR (scan_state='DONE' AND (lease_token IS NULL OR lease_expires_at<=UTC_TIMESTAMP(3) OR lease_token=?) AND NOT EXISTS (SELECT 1 FROM email_import_items pending WHERE pending.run_id=? AND pending.state IN ('DISCOVERED','RETRY') AND pending.part_path<>'@link-scan' AND pending.part_path NOT LIKE 'link:%')))",
      [JSON.stringify(summary),pull,processing?'RUNNING':attention?'ATTENTION':pending?'WAITING':'COMPLETE',pull,pull,processing?'RUNNING':attention?'ATTENTION':pending?'WAITING':'COMPLETE',run.id,pull,pull,pull,scannerToken || null,run.id],
    );
    // Polling/downstream refreshes cannot finalize a live scanner lease. Return
    // the committed state, rather than a possibly stale multi-query summary.
    const saved = await this.query('SELECT pull_state FROM email_import_runs WHERE id=?',[run.id]);
    return { pull: saved?.[0]?.pull_state || pull, summary };
  }
}
