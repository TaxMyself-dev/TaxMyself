import { needsPdfRendering } from '../document-ai/pdf-recovery';
import { manualReviewDraft } from '../document-ai/manual-review-draft';
import { reviewOf } from '../document-ai/invalid-response-diagnostic';
import { DocumentAiStore } from '../document-ai/document-ai.store';
import { analysisContext } from '../document-ai/document-ai.types';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Optional,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { createHash } from 'crypto';
import { GoogleDriveService } from '../google-drive/google-drive.service';
import { capacityProfile } from '../document-ai/document-ai.capacity';
import { EmailIntakeStore } from './email-intake.store';
import { EmailRoutingService } from './email-routing.service';
import { emailWorkerScope } from './email-worker-scope';
import { documentRetryPlan, savedOutcome, isLiveLease } from './document-retry.policy';

export interface DocumentRetryResult {
  fileId: string;
  status: string;
  tracking?: { importId?: number; jobId?: string };
}
export interface DocumentRetrySummary {
  results: DocumentRetryResult[];
  retried: number;
  skipped: number;
  nextCursor?: number;
}
@Injectable()
export class DocumentRetryService {
  constructor(
    readonly db: DataSource,
    readonly drive: GoogleDriveService,
    readonly store: EmailIntakeStore,
    readonly routing: EmailRoutingService,
    @Optional() readonly analysisQueue?: DocumentAiStore,
  ) {}

  private configuration() {
    try {
      const profile = capacityProfile();
      const key = profile.provider === 'openai' ? process.env.OPENAI_API_KEY : process.env.ANTHROPIC_API_KEY;
      if (!key?.trim()) throw new Error();
      return profile;
    } catch {
      throw new ServiceUnavailableException(
        'הגדרות ניתוח המסמכים אינן תקינות. יש לתקן אותן לפני ניסיון חוזר.',
      );
    }
  }
  private async business(owner: string, number: string) {
    const [business] = await this.db.query(
      'SELECT * FROM business WHERE firebaseId=? AND businessNumber=?',
      [owner, number],
    );
    if (!business) throw new NotFoundException('Business not found');
    return business;
  }
  async retryFiles(
    owner: string,
    business: string,
    fileIds: unknown,
    freshAnalysis = false,
  ): Promise<DocumentRetrySummary> {
    if (
      typeof business !== 'string' ||
      !business.trim() ||
      business.length > 32 ||
      !Array.isArray(fileIds) ||
      (freshAnalysis && fileIds.length !== 1) ||
      !fileIds.length ||
      fileIds.length > 100 ||
      fileIds.some(
        (id) => typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,255}$/.test(id),
      )
    )
      throw new BadRequestException('Select between 1 and 100 documents');
    await this.business(owner, business);
    return this.retryBatch(
      owner,
      [...new Set(fileIds)].map((fileId) => ({ fileId, business, freshAnalysis })),
    );
  }
  // Read-only preview. The mutation still rechecks routing, leases, claims and Drive under lock.
  async canRetryMailbox(owner: string, integrationId: number): Promise<boolean> {
    try { this.configuration(); } catch { return false; }
    const scope = emailWorkerScope();
    const rows = await this.db.query(
      `SELECT d.id,d.business_number,d.drive_file_id,d.content_hash,d.email_work_state,d.email_decision,
        d.email_deleted_at,d.email_ai_state,d.email_result_json,d.email_error_code,
        (d.email_lease_token IS NOT NULL AND d.email_lease_expires_at>UTC_TIMESTAMP(3)) live_lease
       FROM imported_documents d JOIN email_import_runs r ON r.id=d.email_run_id AND r.firebase_id=d.firebase_id
       WHERE d.firebase_id=? AND r.integration_id=? AND d.email_work_state='WORK_BLOCKED'
       ${scope ? 'AND r.worker_scope=?' : ''} ORDER BY d.id LIMIT 100`,
      scope ? [owner,integrationId,scope] : [owner,integrationId],
    );
    if (!rows.length) return false;
    const ids = rows.map(row => row.id);
    const jobs = await this.db.query(
      `SELECT d.id source_id,j.drive_file_id,j.state,j.attempt_id,j.result_json,
        (j.lease_token IS NOT NULL AND j.lease_expires_at>UTC_TIMESTAMP(3)) live_lease
       FROM imported_documents d JOIN document_processing_jobs j ON j.owner=d.firebase_id
       AND j.business=d.business_number AND (j.drive_file_id=d.drive_file_id OR j.content_hash=d.content_hash)
       WHERE d.firebase_id=? AND d.id IN (?) AND j.purpose<>'FORM_FILL'`, [owner,ids]);
    const claims = await this.db.query(
      `SELECT d.id source_id,e.status,e.deleted_at,e.confirmed_expense_id,e.matched_transaction_id
       FROM imported_documents d JOIN user u ON u.firebaseId=d.firebase_id
       JOIN extracted_document e ON e.user_id=u.\`index\` AND e.business_number=d.business_number
       AND e.drive_file_id=d.drive_file_id WHERE d.firebase_id=? AND d.id IN (?)`, [owner,ids]);
    return rows.some(row => {
      const linked = jobs.filter(job => job.source_id === row.id);
      return linked.every(job => job.drive_file_id === row.drive_file_id) &&
        ['READY','SAVED_RESULT','EXISTING_RESULT'].includes(documentRetryPlan(
          row, linked, claims.filter(claim => claim.source_id === row.id)));
    });
  }

  async retryMailbox(
    owner: string,
    integrationId: number,
    cursor = 0,
  ): Promise<DocumentRetrySummary> {
    if (!Number.isSafeInteger(cursor) || cursor < 0)
      throw new BadRequestException('Invalid retry cursor');
    this.configuration();
    const [account] = await this.db.query(
      'SELECT id FROM user_integrations WHERE id=? AND firebase_id=? AND provider IN (?,?) AND status<>?',
      [integrationId, owner, 'GOOGLE', 'MICROSOFT', 'REVOKED'],
    );
    if (!account) throw new NotFoundException('Email account not found');
    const rows = await this.db.query(
      `SELECT DISTINCT d.id,d.drive_file_id,d.business_number FROM imported_documents d
      JOIN email_import_runs r ON r.id=d.email_run_id AND r.firebase_id=d.firebase_id
      WHERE d.firebase_id=? AND r.integration_id=? AND d.email_work_state='WORK_BLOCKED' AND d.id>?
      ORDER BY d.id LIMIT 101`,
      [owner, integrationId, cursor],
    );
    const page = rows.slice(0, 100);
    const result = await this.retryBatch(
      owner,
      page.map((d) => ({
        fileId: d.drive_file_id,
        business: d.business_number,
      })),
    );
    if (rows.length > 100) result.nextCursor = Number(page[page.length - 1].id);
    return result;
  }
  async prepareManualReview(
    owner: string,
    businessNumber: string,
    fileId: string,
  ) {
    if (
      typeof businessNumber !== 'string' ||
      !businessNumber.trim() ||
      businessNumber.length > 32
    )
      throw new BadRequestException('Invalid business');
    if (typeof fileId !== 'string' || !/^[a-zA-Z0-9_-]{1,255}$/.test(fileId))
      throw new BadRequestException('Invalid file');
    const business = await this.business(owner, businessNumber);
    const runner = this.db.createQueryRunner();
    let locked = false;
    try {
      await runner.connect();
      locked =
        Number(
          (
            await runner.query('SELECT GET_LOCK(?,0) acquired', [
              'inbox-ocr:' +
                createHash('sha256')
                  .update(owner + '\0' + businessNumber)
                  .digest('hex')
                  .slice(0, 48),
            ])
          )[0]?.acquired,
        ) === 1;
      if (!locked) throw new ConflictException('Document is being processed');
      await runner.startTransaction();
      const query = (sql: string, p: any[] = []) =>
        runner.manager.query(sql, p);
      const [work] = await query(
        'SELECT *,email_lease_token IS NOT NULL AND email_lease_expires_at>UTC_TIMESTAMP(3) live_lease FROM imported_documents WHERE firebase_id=? AND business_number=? AND drive_file_id=? FOR UPDATE',
        [owner, businessNumber, fileId],
      );
      const jobs = await query(
        "SELECT *,lease_token IS NOT NULL AND lease_expires_at>UTC_TIMESTAMP(3) live_lease FROM document_processing_jobs WHERE owner=? AND business=? AND drive_file_id=? AND purpose<>'FORM_FILL' FOR UPDATE",
        [owner, businessNumber, fileId],
      );
      if (!work && !jobs.length)
        throw new NotFoundException('Document not found');
      if (
        isLiveLease(work?.live_lease) ||
        jobs.some(
          (j) =>
            isLiveLease(j.live_lease) ||
            [
              'READY',
              'UPLOADING',
              'PREPARING',
              'IN_FLIGHT',
              'RESULT_SAVED',
              'COMPLETING',
            ].includes(j.state),
        )
      )
        throw new ConflictException('Document is being processed');
      if (
        work &&
        (work.email_decision === 'NOT_ACCOUNTING' ||
          work.email_deleted_at ||
          ![
            'LEGACY',
            'WORK_BLOCKED',
            'BLOCKED_LIMIT',
            'BLOCKED_INVALID',
            'AWAITING_APPROVAL',
          ].includes(work.email_work_state))
      )
        throw new BadRequestException('Document cannot be reviewed');
      if (work?.email_run_id) {
        const [run] = await query(
          'SELECT * FROM email_import_runs WHERE id=? AND firebase_id=?',
          [work.email_run_id, owner],
        );
        if (
          !run ||
          (emailWorkerScope() && run.worker_scope !== emailWorkerScope())
        )
          throw new NotFoundException(
            'Document not available in this environment',
          );
        await this.routing.assertImportedAllowed(
          owner,
          work.id,
          runner.manager,
        );
      }
      const meta = await this.drive.getIntakeFileMetadata(fileId);
      if (meta.trashed || meta.parents?.length !== 1)
        throw new NotFoundException('Document file unavailable');
      let owned = [
        business.drive_inbox_folder_id,
        business.drive_processed_folder_id,
        business.drive_folder_id,
      ].includes(meta.parents[0]);
      if (!owned) {
        const parent = await this.drive.getIntakeFileMetadata(meta.parents[0]);
        owned = parent.parents?.includes(business.drive_folder_id);
      }
      if (!owned) throw new NotFoundException('Document file unavailable');
      const bytes = await this.drive.downloadFile(fileId),
        digest = createHash('sha256').update(bytes).digest('hex');
      if (
        (work && work.content_hash !== digest) ||
        jobs.some((j) => j.content_hash !== digest)
      )
        throw new ConflictException('Document content changed');
      const [user] = await query(
        'SELECT `index` FROM user WHERE firebaseId=?',
        [owner],
      );
      if (!user) throw new NotFoundException('User not found');
      const claims = await query(
        'SELECT * FROM extracted_document WHERE drive_file_id=? ORDER BY sub_index FOR UPDATE',
        [fileId],
      );
      if (
        claims.some(
          (c) =>
            c.user_id !== user.index ||
            c.business_number !== businessNumber ||
            c.deleted_at ||
            c.confirmed_expense_id ||
            c.matched_transaction_id ||
            !['error', 'processing', 'pending_review'].includes(c.status),
        )
      )
        throw new BadRequestException('Document was already handled');
      const draft = claims.length === 1 && jobs.length === 1 && ['error','pending_review'].includes(claims[0].status)
        ? manualReviewDraft(jobs[0],Number(claims[0].id)) : undefined;
      let id = claims[0]?.id;
      if (!id) {
        const result = await query(
          "INSERT INTO extracted_document (user_id,business_number,drive_file_id,drive_file_name,drive_file_md5,sub_index,month,status,document_kind,source,upload_date) VALUES (?,?,?,?,?,0,?,'pending_review','UNIDENTIFIED',?,?)",
          [
            user.index,
            businessNumber,
            fileId,
            meta.name || work?.filename || 'document.pdf',
            meta.md5Checksum || null,
            (meta.createdTime || new Date().toISOString()).slice(0, 7),
            work?.source === 'GMAIL' ? 'EMAIL' : 'DRIVE',
            meta.createdTime ? new Date(meta.createdTime) : new Date(),
          ],
        );
        id = result.insertId;
      } else
        await query(
          "UPDATE extracted_document SET status='pending_review',document_kind=IF(?=1,'UNIDENTIFIED',COALESCE(document_kind,'UNIDENTIFIED')) WHERE id=? AND user_id=? AND business_number=?",
          [draft ? 1 : 0, id, user.index, businessNumber],
        );
      if (jobs.length)
        await query(
          "UPDATE document_processing_jobs SET state='BLOCKED',error_code='MANUAL_REVIEW',lease_token=NULL,lease_expires_at=NULL,next_at=NULL WHERE owner=? AND business=? AND drive_file_id=? AND purpose<>'FORM_FILL' AND state<>'COMPLETED'",
          [owner, businessNumber, fileId],
        );
      if (work)
        await query(
          "UPDATE imported_documents SET email_work_state='AWAITING_APPROVAL',email_claim_id=?,email_decision='UNCERTAIN',email_error_code=NULL,email_lease_token=NULL,email_lease_expires_at=NULL,email_next_at=NULL WHERE id=? AND firebase_id=? AND business_number=?",
          [id, work.id, owner, businessNumber],
        );
      await runner.commitTransaction();
      return { documentId: Number(id), ...(draft && {draft}) };
    } finally {
      try {
        if (runner.isTransactionActive) await runner.rollbackTransaction();
      } finally {
        try {
          if (locked)
            await runner.query('SELECT RELEASE_LOCK(?)', [
              'inbox-ocr:' +
                createHash('sha256')
                  .update(owner + '\0' + businessNumber)
                  .digest('hex')
                  .slice(0, 48),
            ]);
        } finally {
          await runner.release();
        }
      }
    }
  }
  async retryStatuses(owner: string, business: string, identities: unknown) {
    if (typeof business !== 'string' || !business.trim() || business.length > 32 || !Array.isArray(identities) || !identities.length || identities.length > 100 || identities.some(t => !t || typeof t !== 'object' || !((Number.isSafeInteger(t.importId) && t.importId > 0 && t.jobId === undefined) || (typeof t.jobId === 'string' && /^[a-f0-9-]{36}$/i.test(t.jobId) && t.importId === undefined))))
      throw new BadRequestException('Invalid retry identities');
    await this.business(owner, business);
    const results = [];
    for (const tracking of identities) {
      let outcome = 'UNAVAILABLE';
      if (tracking.importId) {
        const [work] = await this.db.query('SELECT email_work_state,email_decision FROM imported_documents WHERE id=? AND firebase_id=? AND business_number=?', [tracking.importId, owner, business]);
        if (work) {
          const state = work.email_work_state;
          outcome = state === 'DELETED' && work.email_decision === 'NOT_ACCOUNTING' ? 'NOT_ACCOUNTING'
            : state === 'AWAITING_APPROVAL' ? 'AWAITING_APPROVAL'
            : state === 'PASSWORD_REQUIRED' ? 'PASSWORD_REQUIRED'
            : state === 'BLOCKED_INVALID' ? 'INVALID_FILE'
            : state === 'BLOCKED_LIMIT' ? 'LIMIT_EXCEEDED'
            : ['DELETE_BLOCKED','DELETE_UNCONFIRMED'].includes(state) ? 'CLEANUP_FAILED'
            : state === 'WORK_BLOCKED' ? 'FAILED'
            : ['DELETED','REPLACED','LEGACY'].includes(state) ? 'UNAVAILABLE' : 'RUNNING';
        }
      } else {
        const [job] = await this.db.query("SELECT state FROM document_processing_jobs WHERE id=? AND owner=? AND business=? AND purpose<>'FORM_FILL'", [tracking.jobId, owner, business]);
        if (job) outcome = job.state === 'COMPLETED' ? 'COMPLETED' : job.state === 'PASSWORD_REQUIRED' ? 'PASSWORD_REQUIRED' : ['FAILED','BLOCKED','UNKNOWN'].includes(job.state) ? 'FAILED' : 'RUNNING';
      }
      results.push({tracking, outcome});
    }
    return results;
  }
  private async retryBatch(
    owner: string,
    files: { fileId: string; business: string; freshAnalysis?: boolean }[],
  ): Promise<DocumentRetrySummary> {
    const results: DocumentRetryResult[] = [];
    for (const file of files) {
      try {
        let tracking: DocumentRetryResult['tracking'];
        const status = await this.retryOne(owner, file.business, file.fileId, identity => { tracking = identity; }, file.freshAnalysis);
        results.push({ fileId: file.fileId, status, ...(tracking ? { tracking } : {}) });
      } catch (error) {
        if (error instanceof ServiceUnavailableException) throw error;
        results.push({ fileId: file.fileId, status: 'FAILED' });
      }
    }
    const retried = results.filter((r) =>
      ['REQUEUED', 'RESUMED', 'EXISTING_RESULT'].includes(r.status),
    ).length;
    return { results, retried, skipped: results.length - retried };
  }
  private async retryOne(
    owner: string,
    businessNumber: string,
    fileId: string,
    identify?: (tracking: NonNullable<DocumentRetryResult['tracking']>) => void,
    freshAnalysis = false,
  ): Promise<string> {
    const business = await this.business(owner, businessNumber);
    const runner = this.db.createQueryRunner();
    const lock =
      'inbox-ocr:' +
      createHash('sha256')
        .update(owner + '\0' + businessNumber)
        .digest('hex')
        .slice(0, 48);
    let locked = false;
    let retryJobId: string | undefined;
    try {
      await runner.connect();
      locked =
        Number(
          (await runner.query('SELECT GET_LOCK(?,0) acquired', [lock]))[0]
            ?.acquired,
        ) === 1;
      if (!locked) return 'BUSY';
      await runner.startTransaction();
      const query = (sql: string, params: any[] = []) =>
        runner.manager.query(sql, params);
      const retainedImport = (
        await query(
          'SELECT *, (email_lease_token IS NOT NULL AND email_lease_expires_at>UTC_TIMESTAMP(3)) live_lease FROM imported_documents WHERE firebase_id=? AND business_number=? AND drive_file_id=? FOR UPDATE',
          [owner, businessNumber, fileId],
        )
      )[0];
      const work =
        retainedImport?.email_work_state === 'LEGACY' ? null : retainedImport;
      if (work?.email_run_id) {
        const [run] = await query(
          'SELECT * FROM email_import_runs WHERE id=? AND firebase_id=?',
          [work.email_run_id, owner],
        );
        const scope = emailWorkerScope();
        if (!run || (scope && run.worker_scope !== scope))
          return 'OTHER_WORKER';
        await this.routing.assertImportedAllowed(
          owner,
          work.id,
          runner.manager,
        );
      }
      const jobs = await query(
        `SELECT *, (lease_token IS NOT NULL AND lease_expires_at>UTC_TIMESTAMP(3)) live_lease
        FROM document_processing_jobs WHERE owner=? AND business=? AND (drive_file_id=? ${
          work ? 'OR content_hash=?' : ''
        })
        AND purpose<>'FORM_FILL' ORDER BY sequence FOR UPDATE`,
        [owner, businessNumber, fileId, ...(work ? [work.content_hash] : [])],
      );
      if (!work && !jobs.length) return 'NOT_FOUND';
      identify?.(work ? { importId: Number(work.id) } : { jobId: jobs[0].id });
      if (jobs.some((j) => j.drive_file_id !== fileId)) return 'NOT_RETRYABLE';
      const claims = await query(
        `SELECT e.* FROM extracted_document e JOIN user u ON u.\`index\`=e.user_id
        WHERE u.firebaseId=? AND e.business_number=? AND e.drive_file_id=? ORDER BY e.sub_index FOR UPDATE`,
        [owner, businessNumber, fileId],
      );
      let plan = documentRetryPlan(work, jobs, claims);
      const review = jobs.length === 1 ? reviewOf(jobs[0]) : undefined;
      if (freshAnalysis) {
        // A saved, definitively rejected response only. Never reset a lease,
        // unknown provider outcome, accepted claim, or another file in a batch.
        if (work || plan !== 'SAVED_RESULT' || !review?.freshAnalysis ||
            claims.length !== 1 || claims[0].status !== 'error' ||
            String(claims[0].id) !== String(jobs[0].claim_id) ||
            !jobs[0].content_hash || isLiveLease(retainedImport?.live_lease))
          return 'NOT_RETRYABLE';
        plan = 'READY';
      } else if (!work && review && plan === 'SAVED_RESULT') return 'NOT_RETRYABLE';
      if (!['READY', 'SAVED_RESULT', 'EXISTING_RESULT'].includes(plan))
        return plan;
      if (isLiveLease(work?.live_lease)) return 'BUSY';
      const metadata = await this.drive.getIntakeFileMetadata(fileId);
      if (
        metadata.trashed ||
        metadata.parents?.length !== 1 ||
        ![
          business.drive_inbox_folder_id,
          business.drive_processed_folder_id,
        ].includes(metadata.parents[0])
      )
        return 'FILE_UNAVAILABLE';
      if (freshAnalysis && claims[0].drive_file_md5 && claims[0].drive_file_md5 !== metadata.md5Checksum)
        return 'FILE_UNAVAILABLE';
      const ensureClaim = async () => {
        if (claims.length) return claims[0];
        const [user] = await query(
          'SELECT `index` FROM user WHERE firebaseId=?',
          [owner],
        );
        if (!user) throw new NotFoundException('User not found');
        const result = await query(
          "INSERT INTO extracted_document (user_id,business_number,drive_file_id,drive_file_name,drive_file_md5,sub_index,month,status,source,upload_date) VALUES (?,?,?,?,?,0,?,'processing',?,?)",
          [
            user.index,
            businessNumber,
            fileId,
            metadata.name || work?.filename || 'document.pdf',
            metadata.md5Checksum || null,
            (metadata.createdTime || new Date().toISOString()).slice(0, 7),
            work ? 'EMAIL' : 'DRIVE',
            metadata.createdTime ? new Date(metadata.createdTime) : new Date(),
          ],
        );
        const claim = {
          id: result.insertId,
          status: 'processing',
          drive_file_md5: metadata.md5Checksum,
        };
        claims.push(claim);
        return claim;
      };
      const wasTerminal = !!work && ['AWAITING_APPROVAL','PASSWORD_REQUIRED','DELETED','DELETE_BLOCKED','DELETE_UNCONFIRMED','BLOCKED_INVALID','BLOCKED_LIMIT','WORK_BLOCKED','LEGACY','REPLACED'].includes(work.email_work_state);
      const preservePublication = async () => { if (work?.email_run_id && wasTerminal) await query(
        `UPDATE email_import_runs r SET processing_finished_at=COALESCE(processing_finished_at,UTC_TIMESTAMP(3))
         WHERE r.id=? AND r.firebase_id=? AND r.scan_state='DONE' AND r.pull_state IN ('COMPLETE','PARTIAL')
         AND NOT EXISTS (SELECT 1 FROM imported_documents d WHERE d.email_run_id=r.id AND d.firebase_id=r.firebase_id AND d.id<>?
           AND d.email_work_state NOT IN ('AWAITING_APPROVAL','PASSWORD_REQUIRED','DELETED','DELETE_BLOCKED','DELETE_UNCONFIRMED','BLOCKED_INVALID','BLOCKED_LIMIT','WORK_BLOCKED','LEGACY','REPLACED'))
         AND NOT EXISTS (SELECT 1 FROM email_import_items i WHERE i.run_id=r.id AND i.state IN ('DISCOVERED','RETRY'))`,
        [work.email_run_id, owner, work.id]); };
      if (plan === 'SAVED_RESULT' && !claims.length) await ensureClaim();
      if (plan === 'EXISTING_RESULT') {
        if (
          !work ||
          claims.some(
            (c) =>
              !c.drive_file_md5 || c.drive_file_md5 !== metadata.md5Checksum,
          )
        )
          return 'CONTENT_CHANGED';
        await query(
          `UPDATE imported_documents SET email_work_state='MOVE_PROCESSED',email_ai_state='EXISTING_RESULT',
          email_claim_id=?,email_error_code=NULL,email_attempts=0,email_next_at=NULL,email_lease_token=NULL,email_lease_expires_at=NULL
          WHERE id=? AND firebase_id=? AND business_number=?`,
          [claims[0].id, work.id, owner, businessNumber],
        );
      } else if (
        plan === 'SAVED_RESULT' &&
        savedOutcome(work?.email_result_json)
      ) {
        if (
          !claims.some(
            (c) =>
              c.id === work.email_claim_id &&
              ['processing', 'pending_review'].includes(c.status),
          )
        ) {
          const claim = await ensureClaim();
          work.email_claim_id = claim.id;
          await query(
            'UPDATE imported_documents SET email_claim_id=? WHERE id=? AND firebase_id=? AND business_number=?',
            [claim.id, work.id, owner, businessNumber],
          );
        }
        if (claims.some((c) => c.status === 'error'))
          await query(
            "UPDATE extracted_document SET status='processing' WHERE id=? AND deleted_at IS NULL",
            [work.email_claim_id],
          );
        await query(
          `UPDATE imported_documents SET email_work_state='RESULT_SAVED',email_attempts=0,email_error_code=NULL,
          email_next_at=NULL,email_lease_token=NULL,email_lease_expires_at=NULL WHERE id=? AND firebase_id=? AND business_number=?`,
          [work.id, owner, businessNumber],
        );
      } else {
        if (claims.some((c) => c.status === 'error'))
          await query(
            "UPDATE extracted_document SET status='processing',raw_response=NULL WHERE id IN (" +
              claims
                .filter((c) => c.status === 'error')
                .map(() => '?')
                .join(',') +
              ') AND confirmed_expense_id IS NULL AND matched_transaction_id IS NULL AND deleted_at IS NULL',
            claims.filter((c) => c.status === 'error').map((c) => c.id),
          );
        if (plan === 'READY') this.configuration();
        const job =
          plan === 'SAVED_RESULT'
            ? jobs.find((j) => savedOutcome(j.result_json))
            : jobs.find((j) =>
                [
                  'BLOCKED',
                  'FAILED',
                  'UNKNOWN',
                  'IN_FLIGHT',
                  'PREPARING',
                  'COMPLETING',
                  'COMPLETED',
                ].includes(j.state),
              );
        if (job) {
          const profile =
            plan === 'SAVED_RESULT' ? capacityProfile() : this.configuration();
          if (
            job.provider !== profile.provider ||
            job.model !== profile.model ||
            job.capacity_key !== profile.key
          )
            return 'CONFIGURATION_MISMATCH';
          if (
            work &&
            (job.purpose !== 'GMAIL' ||
              Number(analysisContext(job.context_json).importId) !== work.id)
          )
            return 'NOT_RETRYABLE';
          if (freshAnalysis) {
            await query(
              `UPDATE document_processing_jobs SET context_json=JSON_SET(COALESCE(context_json,JSON_OBJECT()),
                '$.freshAnalysis',JSON_EXTRACT('true','$'),'$.renderPdf',JSON_EXTRACT(?, '$'),
                '$.previousResult',result_json),result_json=NULL,completion_json=NULL,usage_json=NULL
               WHERE id=? AND owner=? AND business=?`,
              [needsPdfRendering(job) ? 'true' : 'false',job.id,owner,businessNumber],
            );
          }
          await query(
            `UPDATE document_processing_jobs SET state=?,attempts=IF(?='READY',0,attempts),completion_attempts=0,context_json=JSON_SET(COALESCE(context_json,JSON_OBJECT()),'$.taskEpoch',UUID()),error_code=NULL,next_at=NULL,
            lease_token=NULL,lease_expires_at=NULL,finished_at=NULL,claim_id=COALESCE(?,claim_id),attempt_id=IF(?='READY',NULL,attempt_id),started_at=IF(?='READY',NULL,started_at),ai_started_at=IF(?='READY',NULL,ai_started_at) WHERE id=? AND owner=? AND business=?`,
            [
              plan === 'SAVED_RESULT' ? 'RESULT_SAVED' : 'READY',
              plan === 'SAVED_RESULT' ? 'RESULT_SAVED' : 'READY',
              claims[0]?.id || null,
              plan === 'SAVED_RESULT' ? 'RESULT_SAVED' : 'READY',
              plan === 'SAVED_RESULT' ? 'RESULT_SAVED' : 'READY',
              plan === 'SAVED_RESULT' ? 'RESULT_SAVED' : 'READY',
              job.id,
              owner,
              businessNumber,
            ],
          );
          retryJobId=job.id;
        }
        if (work)
          await query(
            `UPDATE imported_documents SET email_work_state=?,email_attempts=0,email_error_code='USER_RETRY',email_claim_id=COALESCE(?,email_claim_id),
          email_next_at=NULL,email_lease_token=NULL,email_lease_expires_at=NULL,email_ai_state='NOT_SENT',email_ai_attempt_id=NULL WHERE id=? AND firebase_id=? AND business_number=?`,
            [
              job ? 'AI_QUEUED' : 'READY',
              claims[0]?.id || null,
              work.id,
              owner,
              businessNumber,
            ],
          );
        if (!work && !job) return 'NOT_RETRYABLE';
      }
      await preservePublication();
      await runner.commitTransaction();
      if(retryJobId)await this.analysisQueue?.dispatch(retryJobId);
      if (work?.email_run_id) {
        const [run] = await this.db.query(
          'SELECT * FROM email_import_runs WHERE id=? AND firebase_id=?',
          [work.email_run_id, owner],
        );
        if (run) await this.store.refreshRun(run);
      }
      return plan === 'READY'
        ? 'REQUEUED'
        : plan === 'EXISTING_RESULT'
        ? 'EXISTING_RESULT'
        : 'RESUMED';
    } finally {
      try {
        if (runner.isTransactionActive) await runner.rollbackTransaction();
      } finally {
        try {
          if (locked) await runner.query('SELECT RELEASE_LOCK(?)', [lock]);
        } finally {
          await runner.release();
        }
      }
    }
  }
}
